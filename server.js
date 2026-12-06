import express from "express";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import dns from "node:dns/promises";
import net from "node:net";
import { Server } from "socket.io";
import { toDiscordId } from "./bridge.js";
import { atalhoHtml } from "./atalho.js";
export { atalhoHtml };

const ROOT = path.dirname(fileURLToPath(import.meta.url));

// opts: { configPath, dataDir, tunnel, cloudflaredBin, onLink(url), log(msg) }
export async function startServer(opts = {}) {
const log = opts.log || console.log;
const configPath = opts.configPath || path.join(ROOT, "config.json");
// primeira vez (ex.: quem baixou o codigo): cria o config.json a partir do modelo, sem senha de ninguem
if (!fs.existsSync(configPath)) fs.copyFileSync(path.join(ROOT, "config.example.json"), configPath);
const config = JSON.parse(fs.readFileSync(configPath, "utf8"));
// codigo fixo do servidor: os amigos usam ele para achar o link novo sempre que voce religa
if (!/^[a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{4}$/.test(config.codigo || "")) {
  const abc = "abcdefghijkmnpqrstuvwxyz23456789";
  const pick = () => Array.from({ length: 4 }, () => abc[crypto.randomInt(abc.length)]).join("");
  config.codigo = `${pick()}-${pick()}-${pick()}`;
  fs.writeFileSync(configPath, JSON.stringify(config, null, 2));
}
const NTFY_TOPIC = "https://ntfy.sh/lobby-" + config.codigo.replace(/-/g, "");
let PORT = Number(process.env.PORT || config.porta || 3000);
let inviteLink = null;
let linkFixo = false; // true no VPS (PUBLIC_URL https)
let publishTimer = null; // reaviso do link no ntfy (tunel ou endereco fixo)
const DATA_DIR = opts.dataDir || path.join(ROOT, "data");
const UPLOAD_DIR = path.join(DATA_DIR, "uploads");
const DB_FILE = path.join(DATA_DIR, "db.json");
const MAX_MESSAGES_PER_CHANNEL = 500;
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const MAX_GIF_BYTES = 15 * 1024 * 1024; // GIF animado (foto, capa, foto/capa do servidor, imagem no chat)

fs.mkdirSync(UPLOAD_DIR, { recursive: true });

// ---------- persistencia simples em JSON ----------
function defaultDb() {
  return {
    channels: [
      { id: "geral", name: "geral", type: "text" },
      { id: "memes", name: "memes", type: "text" },
      { id: "jogos", name: "jogos", type: "text" },
      { id: "voz-1", name: "Sala de Voz", type: "voice" },
      { id: "voz-2", name: "Jogatina", type: "voice" },
    ],
    messages: {},
  };
}
let db;
try {
  db = JSON.parse(fs.readFileSync(DB_FILE, "utf8"));
} catch {
  db = defaultDb();
}
// Salvar (04-12-2026):
//  - grava num temporario e so depois troca pelo db.json: se o PC desligar no meio, o arquivo antigo continua inteiro
//    (antes ficava pela metade e o servidor voltava sem nenhuma mensagem);
//  - espera 0,5 s para juntar varias mudancas, mas no maximo ~3 s: com o chat sem parar o salvamento nao fica adiado
//    para sempre (antes cada mensagem empurrava o salvamento de novo).
let saveTimer = null, saveFirst = 0, saving = false, saveAgain = false;
const DB_TMP = DB_FILE + ".tmp";
// troca o temporario pelo db.json; no Windows a troca falha se alguem estiver lendo o arquivo naquele instante: tenta de novo
function swapDb(left, done) {
  fs.rename(DB_TMP, DB_FILE, (err) => {
    if (!err) return done();
    if (left > 0) return setTimeout(() => swapDb(left - 1, done), 40);
    // nao deu para trocar: grava direto como antes (melhor do que nao salvar)
    fs.writeFile(DB_FILE, fs.readFileSync(DB_TMP), (e) => { e && console.error("Erro ao salvar:", e); fs.rm(DB_TMP, { force: true }, () => done()); });
  });
}
function writeDbNow() {
  if (saving) { saveAgain = true; return; }
  saving = true;
  const done = () => { saving = false; if (saveAgain) { saveAgain = false; saveDb(); } };
  fs.writeFile(DB_TMP, JSON.stringify(db), (err) => {
    if (err) { console.error("Erro ao salvar:", err); return done(); }
    swapDb(50, done);
  });
}
function saveDb() {
  const now = Date.now();
  if (!saveTimer) saveFirst = now;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => { saveTimer = null; writeDbNow(); }, Math.max(0, Math.min(500, saveFirst + 3000 - now)));
}
// salvar ja (ao desligar o servidor), do mesmo jeito seguro
function saveDbSync() {
  clearTimeout(saveTimer); saveTimer = null;
  try { fs.writeFileSync(DB_TMP, JSON.stringify(db)); fs.renameSync(DB_TMP, DB_FILE); }
  catch { try { fs.writeFileSync(DB_FILE, JSON.stringify(db)); fs.rmSync(DB_TMP, { force: true }); } catch {} }
}

// ---------- estado em memoria ----------
const online = new Map(); // socketId -> { id, name, color }
const voice = new Map(); // socketId -> { channelId, mic, deaf, cam, screen, camId, screenId }

// KittyBot (DJ): cada sala de voz pode ter uma fila. Ninguem baixa a musica: cada pessoa toca
// o mesmo link no player oficial (YouTube/SoundCloud/arquivo), sincronizado pelo horario do servidor.
const KITTY = { id: "kittybot", uid: "bot:kitty", name: "KittyBot", avatar: "/kittybot.svg", color: "pink", bot: true };
// desenhos em cima das transmissoes: chave "socketId:screen" -> Map(idDoTraco -> traco)
const drawings = new Map();
const LOBBYBOT = { uid: "bot:lobby", name: "Lobby", avatar: "/lobbybot.svg", color: "mauve" };
// bot "Ofertas" (beta-ui item 4): promocoes da Steam em cartao de ticket + lista de desejos do grupo (?quero)
const OFERTAS = { uid: "bot:ofertas", name: "Ofertas", avatar: "/ofertas.svg", color: "green" };
const music = new Map(); // channelId -> { queue: [item], current: item|null, startedAt, pausedAt }
function voiceSnapshot() {
  const out = {};
  for (const [id, v] of voice) {
    const u = online.get(id);
    if (!u) continue;
    (out[v.channelId] ||= []).push({ ...u, ...v });
  }
  for (const [ch, m] of music) {
    if (!m.current || !out[ch]) continue;
    out[ch].push({ ...KITTY, channelId: ch, mic: true, deaf: false, cam: false, screen: false, playing: m.current.title });
  }
  return out;
}

const clean = (s, max) => String(s ?? "").replace(/[\u0000-\u001f]/g, " ").trim().slice(0, max);
const slug = (s) =>
  clean(s, 40)
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

function saveAudio(dataUrl, maxBytes = 1.5 * 1024 * 1024) {
  const m = /^data:audio\/(mpeg|mp3|ogg|wav|x-wav|wave|webm|mp4|x-m4a|aac);base64,(.+)$/.exec(String(dataUrl || ""));
  if (!m) return null;
  const buf = Buffer.from(m[2], "base64");
  if (buf.length > maxBytes) return null;
  const ext = { mpeg: "mp3", mp3: "mp3", ogg: "ogg", wav: "wav", "x-wav": "wav", wave: "wav", webm: "webm", mp4: "m4a", "x-m4a": "m4a", aac: "aac" }[m[1]];
  const name = crypto.createHash("sha256").update(buf).digest("hex").slice(0, 32) + "." + ext;
  const file = path.join(UPLOAD_DIR, name);
  if (!fs.existsSync(file)) fs.writeFileSync(file, buf);
  return "/uploads/" + name;
}

// qualquer arquivo no chat (PDF, zip, audio...): guardado fora da pasta de imagens e sempre entregue como download
const FILE_DIR = path.join(DATA_DIR, "arquivos");
const MAX_FILE_BYTES = 25 * 1024 * 1024;
function saveFile(dataUrl, name) {
  const m = /^data:[^,]*;base64,(.+)$/.exec(String(dataUrl || ""));
  if (!m) return null;
  const buf = Buffer.from(m[1], "base64");
  if (!buf.length || buf.length > MAX_FILE_BYTES) return null;
  const id = crypto.createHash("sha256").update(buf).digest("hex").slice(0, 32);
  fs.mkdirSync(FILE_DIR, { recursive: true });
  const f = path.join(FILE_DIR, id);
  if (!fs.existsSync(f)) fs.writeFileSync(f, buf);
  const safe = clean(name, 120).replace(/[\\/:*?"<>|]+/g, "_").replace(/^\.+/, "") || "arquivo";
  return { url: `/arquivos/${id}/${encodeURIComponent(safe)}`, file: safe, size: buf.length };
}
// video curto no chat (MP4 ou WebM)
const MAX_VIDEO_BYTES = 25 * 1024 * 1024;
function saveVideo(dataUrl) {
  const m = /^data:video\/(mp4|webm);base64,(.+)$/.exec(String(dataUrl || ""));
  if (!m) return null;
  const buf = Buffer.from(m[2], "base64");
  if (buf.length > MAX_VIDEO_BYTES) return null;
  const name = crypto.createHash("sha256").update(buf).digest("hex").slice(0, 32) + "." + m[1];
  const file = path.join(UPLOAD_DIR, name);
  if (!fs.existsSync(file)) fs.writeFileSync(file, buf);
  return "/uploads/" + name;
}

// ---------- previa de link (titulo, descricao e imagem da pagina) ----------
// O servidor roda no PC de quem hospeda: so busca enderecos publicos da internet (nunca a rede de casa ou o proprio PC)
const privateIp = (ip) => {
  if (net.isIPv4(ip)) { const [a, b] = ip.split(".").map(Number); return a === 10 || a === 127 || a === 0 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127) || a >= 224; }
  const x = ip.toLowerCase();
  return x === "::1" || x === "::" || x.startsWith("fc") || x.startsWith("fd") || x.startsWith("fe80") || x.startsWith("::ffff:");
};
async function publicUrl(raw) {
  let u;
  try { u = new URL(raw); } catch { return null; }
  if (!/^https?:$/.test(u.protocol) || u.username || u.password) return null;
  if (u.port && !["80", "443"].includes(u.port)) return null;
  const host = u.hostname.replace(/^\[|\]$/g, "");
  if (net.isIP(host)) return privateIp(host) ? null : u;
  if (!host.includes(".") || /\.(local|lan|internal|home|localhost)$/i.test(host)) return null;
  try { const all = await dns.lookup(host, { all: true }); if (!all.length || all.some((a) => privateIp(a.address))) return null; } catch { return null; }
  return u;
}
const previewCache = new Map(); // url -> previa (ou null)
const decodeEnt = (t) => String(t || "").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&#(\d+);/g, (_m, n) => String.fromCodePoint(Number(n) || 32)).replace(/\s+/g, " ").trim();
async function linkPreview(raw) {
  if (previewCache.has(raw)) return previewCache.get(raw);
  let out = null;
  try {
    let u = await publicUrl(raw), res = null;
    for (let i = 0; u && i < 4; i++) {
      res = await fetch(u, { redirect: "manual", signal: AbortSignal.timeout(6000), headers: { "user-agent": "Mozilla/5.0 (compatible; LobbyPreview/1.0)", accept: "text/html,*/*;q=0.5", "accept-language": "pt-BR,pt;q=0.9,en;q=0.5" } });
      const loc = res.status >= 300 && res.status < 400 && res.headers.get("location");
      if (!loc) break;
      u = await publicUrl(new URL(loc, u).href); res = null;
    }
    if (u && res?.ok && /text\/html/i.test(res.headers.get("content-type") || "")) {
      // so o comeco da pagina (as informacoes ficam no cabecalho)
      const reader = res.body.getReader(); const chunks = []; let size = 0;
      while (size < 400000) { const { done, value } = await reader.read(); if (done) break; chunks.push(value); size += value.length; }
      reader.cancel().catch(() => {});
      const html = Buffer.concat(chunks).toString("utf8");
      const meta = (...names) => { for (const n of names) { const m = new RegExp(`<meta[^>]+(?:property|name)=["']${n}["'][^>]*content=["']([^"']*)["']`, "i").exec(html) || new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]*(?:property|name)=["']${n}["']`, "i").exec(html); if (m && m[1].trim()) return decodeEnt(m[1]); } return ""; };
      const title = meta("og:title", "twitter:title") || decodeEnt((/<title[^>]*>([^<]{1,300})/i.exec(html) || [])[1]);
      let image = meta("og:image", "og:image:secure_url", "twitter:image");
      try { image = image ? new URL(image, u).href : ""; if (image && !/^https:/.test(image)) image = ""; } catch { image = ""; }
      if (title) out = { url: raw, title: title.slice(0, 140), desc: meta("og:description", "description", "twitter:description").slice(0, 220), site: (meta("og:site_name") || u.hostname.replace(/^www\./, "")).slice(0, 60), image: image.slice(0, 600) || null };
    }
  } catch {}
  if (previewCache.size > 300) previewCache.clear();
  previewCache.set(raw, out);
  return out;
}

function saveImage(dataUrl, maxBytes = MAX_IMAGE_BYTES, gifBytes = maxBytes) {
  const m = /^data:image\/(png|jpeg|gif|webp);base64,(.+)$/.exec(String(dataUrl || ""));
  if (!m) return null;
  const buf = Buffer.from(m[2], "base64");
  if (buf.length > (m[1] === "gif" ? gifBytes : maxBytes)) return null;
  const ext = m[1] === "jpeg" ? "jpg" : m[1];
  // nome pelo conteudo: a mesma foto/GIF nao e salva duas vezes
  const name = crypto.createHash("sha256").update(buf).digest("hex").slice(0, 32) + "." + ext;
  const file = path.join(UPLOAD_DIR, name);
  if (!fs.existsSync(file)) fs.writeFileSync(file, buf);
  return "/uploads/" + name;
}

// foto de perfil em video curto (mp4/webm ate 8 MB): salva o video e, com o mesmo nome, a imagem parada dele (.webp)
// a imagem parada vai onde video nao funciona (notificacoes, Discord, cor da call)
const MAX_VIDEO_AVATAR = 8 * 1024 * 1024;
function saveVideoAvatar(dataUrl, posterUrl) {
  const m = /^data:video\/(mp4|webm);base64,(.+)$/.exec(String(dataUrl || ""));
  const p = /^data:image\/(webp|png|jpeg);base64,(.+)$/.exec(String(posterUrl || ""));
  if (!m || !p) return null;
  const buf = Buffer.from(m[2], "base64"), pb = Buffer.from(p[2], "base64");
  if (buf.length > MAX_VIDEO_AVATAR || pb.length > 2 * 1024 * 1024) return null;
  const hash = crypto.createHash("sha256").update(buf).digest("hex").slice(0, 32);
  const file = path.join(UPLOAD_DIR, hash + "." + m[1]);
  if (!fs.existsSync(file)) fs.writeFileSync(file, buf);
  fs.writeFileSync(path.join(UPLOAD_DIR, hash + ".webp"), pb);
  return "/uploads/" + hash + "." + m[1];
}
const stillAvatar = (u) => (typeof u === "string" ? u.replace(/\.(mp4|webm)$/, ".webp") : u);

// cartao do perfil: bio, status, cor de fundo e fotos (ate 6 imagens)
function cleanPerfil(p, prev = {}) {
  if (!p || typeof p !== "object") return prev || null;
  const txt = (v, n) => String(v ?? "").replace(/[\u0000-\u0009\u000b-\u001f]/g, "").slice(0, n).trim();
  const hex = (v) => (/^#[0-9a-f]{6}$/i.test(v || "") ? v : null);
  const mural = [];
  for (const it of Array.isArray(p.mural) ? p.mural.slice(0, 6) : []) {
    if (typeof it === "string" && /^\/uploads\/[a-f0-9]{32}\.(png|jpg|gif|webp)$/.test(it)) mural.push(it);
    else if (typeof it === "string" && it.startsWith("data:")) { const u = saveImage(it, 4 * 1024 * 1024); if (u) mural.push(u); }
  }
  return {
    bio: txt(p.bio, 190).replace(/\n{3,}/g, "\n\n"),
    sub: txt(p.sub, 60), // subnick: frase ao lado do nome (estilo MSN)
    subAte: Number.isFinite(Number(p.subAte)) && Number(p.subAte) > 0 ? Math.min(Number(p.subAte), Date.now() + 31 * 86400e3) : 0, // a frase some sozinha nessa hora (0 = nunca; hora que ja passou = ja sumiu)
    bg: hex(p.bg),
    mural,
    capaAscii: !!p.capaAscii, // capa (foto/GIF) mostrada em letrinhas na cor da pessoa
    // jogos favoritos (beta-ui item 6): ate 3, na ordem escolhida; a capa vem da Steam pelo appid
    favs: (Array.isArray(p.favs) ? p.favs : []).map((g) => ({ appid: Math.trunc(Number(g?.appid)), nome: txt(g?.nome, 60) }))
      .filter((g, i, a) => g.appid > 0 && g.appid < 1e8 && g.nome && a.findIndex((x) => x.appid === g.appid) === i).slice(0, 3),
  };
}

// cores dos usuarios: nome de uma cor do Catppuccin (cada um ve no tema que escolheu) ou #hex
const ACCENTS = ["rosewater", "flamingo", "pink", "mauve", "red", "maroon", "peach", "yellow", "green", "teal", "sky", "sapphire", "blue", "lavender"];
const NAME_ANIMS = ["none", "shimmer", "rainbow", "glow", "wave", "breathe", "flow", "sparkle"];
function cleanStyle(st) {
  if (!st || typeof st !== "object") return null;
  const hex = (v) => /^#[0-9a-f]{6}$/i.test(v || "");
  const gradient = Array.isArray(st.gradient) ? st.gradient.filter(hex).slice(0, 3) : [];
  const anim = NAME_ANIMS.includes(st.anim) ? st.anim : "none";
  // emotes: ate 3 emojis curtos (sem texto comum nem tags)
  const emotes = Array.isArray(st.emotes)
    ? st.emotes.map((e) => String(e || "").trim()).filter((e) => e && e.length <= 12 && !/[<>\w]/.test(e)).slice(0, 3)
    : [];
  const out = { gradient: gradient.length >= 2 ? gradient : [], anim, emotes };
  return out.gradient.length || out.anim !== "none" || out.emotes.length ? out : null;
}
const cleanColor = (c) => (ACCENTS.includes(c) || /^#[0-9a-f]{6}$/i.test(c || "") ? c : "mauve");

// ---------- KittyBot: reconhecer links e buscar o titulo ----------
function parseMusicLink(raw) {
  let u;
  try { u = new URL(String(raw).trim()); } catch { return null; }
  if (!/^https?:$/.test(u.protocol)) return null;
  const host = u.hostname.replace(/^www\.|^m\./, "");
  if (host === "youtu.be") return { kind: "yt", vid: u.pathname.slice(1).split("/")[0], url: u.href };
  if (/(^|\.)youtube\.com$/.test(host)) {
    const v = u.searchParams.get("v") || (u.pathname.match(/^\/(shorts|live|embed)\/([\w-]{6,})/) || [])[2];
    if (v) return { kind: "yt", vid: v, url: u.href };
  }
  if (/(^|\.)soundcloud\.com$/.test(host)) return { kind: "sc", url: u.href };
  if (/(^|\.)spotify\.com$/.test(host)) return { kind: "spotify", url: u.href };
  if (/\.(mp3|ogg|oga|wav|m4a|aac|flac|opus|webm)(\?|$)/i.test(u.pathname)) return { kind: "file", url: u.href };
  return { kind: "unknown", url: u.href };
}
async function musicTitle(item) {
  try {
    if (item.kind === "yt") {
      const j = await (await fetch("https://www.youtube.com/oembed?format=json&url=" + encodeURIComponent("https://www.youtube.com/watch?v=" + item.vid), { signal: AbortSignal.timeout(6000) })).json();
      return { title: j.title, author: j.author_name, thumb: `https://i.ytimg.com/vi/${item.vid}/mqdefault.jpg` };
    }
    if (item.kind === "sc") {
      const j = await (await fetch("https://soundcloud.com/oembed?format=json&url=" + encodeURIComponent(item.url), { signal: AbortSignal.timeout(6000) })).json();
      return { title: j.title, author: j.author_name, thumb: j.thumbnail_url };
    }
  } catch {}
  return { title: decodeURIComponent(new URL(item.url).pathname.split("/").pop() || "música").replace(/\.[a-z0-9]+$/i, ""), author: "" };
}

// ---------- http ----------
const app = express();
app.set("trust proxy", true);
app.disable("x-powered-by");
app.use((req, res, next) => {
  res.set({ "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer", "X-Frame-Options": "DENY", "Cross-Origin-Opener-Policy": "same-origin" });
  next();
});
app.use(express.static(path.join(ROOT, "public")));

// ---------- login com Discord (OAuth2, opcional) ----------
const discordOn = () => !!(config.discordClientId && config.discordClientSecret);
const allowlist = () => (config.amigosDiscordPermitidos || []).map((s) => String(s).toLowerCase());
const oauthStates = new Map(); // state -> expira em
db.sessions ||= {}; // token -> { discordId, name, avatar }
db.profiles ||= {}; // uid -> { name, color, avatar } (perfil atual de cada pessoa)
db.roles ||= [];
db.bans ||= {};      // uid -> { name, by, at }
db.timeouts ||= {};  // uid -> ate quando (ms)
db.serverMutes ||= {}; // uid -> true (silenciado na voz pelo servidor)
db.nicks ||= {};     // uid -> apelido no servidor (definido por moderador ou pela propria pessoa)
db.sounds ||= null;  // soundboard (null = ainda nao criou os sons padrao)
db.emojis ||= [];
db.events ||= [];
db.steam ||= {}; // Steam: cache nome->app, canal dos avisos, noticias e promocoes ja postadas
db.steam.cache ||= {}; db.steam.newsSeen ||= {}; db.steam.salesSeen ||= {};
db.steam.wish ||= {};     // lista de desejos do grupo: appid -> { name, uids: [quem pediu] }
db.steam.playedBy ||= {}; // nome do jogo -> { uid: quando jogou } (o "quem do grupo joga" do cartao)
// ---------- Steam (loja e noticias publicas; nada de chave nem login) ----------
const steamUrl = (u) => fetch(u, { headers: { "User-Agent": "Lobby", "Accept-Language": "pt-BR" }, signal: AbortSignal.timeout(10000) });
async function steamLookup(name) {
  const key = String(name || "").toLowerCase().trim();
  if (key.length < 2) return null;
  const hit = db.steam.cache[key];
  if (hit && Date.now() - hit.at < 30 * 864e5) return hit.appid ? hit : null;
  const r = await steamUrl(`https://store.steampowered.com/api/storesearch/?term=${encodeURIComponent(key)}&l=portuguese&cc=BR`);
  const j = r.ok ? await r.json() : null;
  const norm = (t) => String(t).toLowerCase().replace(/[^a-z0-9]+/g, "");
  const items = j?.items || [];
  const best = items.find((x) => norm(x.name) === norm(key)) || items.find((x) => norm(x.name).startsWith(norm(key))) || null;
  db.steam.cache[key] = best ? { appid: best.id, name: best.name, at: Date.now() } : { appid: null, at: Date.now() };
  saveDb();
  return best ? db.steam.cache[key] : null;
}
function steamPost(text, steam) {
  const ch = db.channels.find((c) => c.id === db.steam.channel && c.type === "text");
  if (!ch) return;
  const msg = { id: crypto.randomUUID(), channelId: ch.id, authorKey: LOBBYBOT.uid, author: LOBBYBOT.name, avatar: LOBBYBOT.avatar, color: LOBBYBOT.color, bot: true, at: Date.now(), text, steam };
  (db.messages[ch.id] ||= []).push(msg);
  saveDb();
  emitChan("message", ch.id, msg);
}
// jogos que a galera joga agora + os que alguem jogou nos ultimos 30 dias
async function steamGames() {
  const names = new Set();
  for (const u of online.values()) if (u.activity?.type !== "listening" && u.activity?.name) names.add(String(u.activity.name));
  db.steam.played ||= {};
  for (const [n, t] of Object.entries(db.steam.played)) { if (Date.now() - t > 30 * 864e5) delete db.steam.played[n]; else names.add(n); }
  const out = new Map();
  for (const n of [...names].slice(0, 30)) { const g = await steamLookup(n).catch(() => null); if (g?.appid) out.set(g.appid, g.name); }
  for (const [appid, w] of Object.entries(db.steam.wish)) if (w.uids?.length) out.set(Number(appid), w.name);
  return out;
}
async function steamWatch() {
  if (!db.steam.channel) return;
  let posted = 0;
  // noticias oficiais (atualizacoes e anuncios) dos ultimos 2 dias
  for (const [appid, name] of await steamGames()) {
    if (posted >= 3) break;
    const r = await steamUrl(`https://api.steampowered.com/ISteamNews/GetNewsForApp/v2/?appid=${appid}&count=3&maxlength=280&feeds=steam_community_announcements`).catch(() => null);
    const j = r?.ok ? await r.json().catch(() => null) : null;
    for (const n of j?.appnews?.newsitems || []) {
      if (db.steam.newsSeen[n.gid] || n.date * 1000 < Date.now() - 2 * 864e5) { db.steam.newsSeen[n.gid] ||= Date.now(); continue; }
      db.steam.newsSeen[n.gid] = Date.now();
      if (!/^https:\/\/(store\.steampowered\.com|steamcommunity\.com|steamstore-a\.akamaihd\.net)\//.test(n.url || "")) continue;
      steamPost(`Novidade em ${name}: ${n.title}`, { kind: "news", appid, title: n.title, url: n.url, game: name });
      if (++posted >= 3) break;
    }
  }
  // promocoes dos jogos que a galera joga (e da lista de desejos)
  await steamSales([...(await steamGames()).entries()].slice(0, 30));
  // limpa o que ja passou ha mais de 30 dias
  for (const o of [db.steam.newsSeen, db.steam.salesSeen]) for (const [k, t] of Object.entries(o)) if (Date.now() - t > 30 * 864e5) delete o[k];
  saveDb();
}
const steamJson = (u) => steamUrl(u).then((r) => (r.ok ? r.json() : null)).catch(() => null);
// a ficha do jogo para o cartao: generos, analises, lancamento, nota e quando a promocao acaba (tudo da Steam; sem dado, nao aparece)
async function steamDealInfo(appid) {
  const out = {};
  const d = await steamJson(`https://store.steampowered.com/api/appdetails?appids=${appid}&cc=br&l=portuguese`);
  const g = d?.[appid]?.data;
  if (g) {
    out.genres = (g.genres || []).map((x) => clean(x.description, 24)).filter(Boolean).slice(0, 3);
    out.year = (String(g.release_date?.date || "").match(/\d{4}/) || [])[0] || null;
    out.metacritic = Number(g.metacritic?.score) || null;
  }
  const rv = await steamJson(`https://store.steampowered.com/appreviews/${appid}?json=1&language=all&purchase_type=all&num_per_page=0`);
  const q = rv?.query_summary;
  if (q?.total_reviews >= 10) out.reviews = Math.round((q.total_positive / q.total_reviews) * 100);
  const sb = await steamJson(`https://api.steampowered.com/IStoreBrowseService/GetItems/v1/?input_json=${encodeURIComponent(JSON.stringify({ ids: [{ appid: Number(appid) }], context: { language: "brazilian", country_code: "BR" }, data_request: { include_all_purchase_options: true } }))}`);
  const end = Number(sb?.response?.store_items?.[0]?.best_purchase_option?.active_discounts?.[0]?.discount_end_date);
  if (end > Date.now() / 1000) out.ends = end * 1000;
  return out;
}
// quem do grupo joga (ou jogou nos ultimos 30 dias)
function whoPlays(name) {
  const k = String(name || "").toLowerCase();
  const uids = new Set();
  for (const [n, by] of Object.entries(db.steam.playedBy)) if (n.toLowerCase() === k) for (const [uid, t] of Object.entries(by)) if (Date.now() - t < 30 * 864e5) uids.add(uid);
  for (const u of online.values()) if (String(u.activity?.name || "").toLowerCase() === k && u.uid) uids.add(u.uid);
  return [...uids].filter((u) => !u.startsWith("bot:") && db.profiles[u]).slice(0, 8);
}
const profName = (uid) => db.nicks[uid] || db.profiles[uid]?.name || "alguém";
function ofertasPost(text, steam, mentions) {
  const ch = db.channels.find((c) => c.id === db.steam.channel && c.type === "text");
  if (!ch) return false;
  const msg = { id: crypto.randomUUID(), channelId: ch.id, authorKey: OFERTAS.uid, author: OFERTAS.name, avatar: OFERTAS.avatar, color: OFERTAS.color, bot: true, at: Date.now(), text, steam };
  if (mentions?.length) msg.mentions = mentions;
  (db.messages[ch.id] ||= []).push(msg);
  saveDb();
  emitChan("message", ch.id, msg);
  return true;
}
// confere o preco desses jogos e posta o cartao de cada promocao nova (o link vai direto para a loja)
async function steamSales(apps) {
  if (!db.steam.channel || !apps.length) return 0;
  const j = await steamJson(`https://store.steampowered.com/api/appdetails?appids=${apps.map(([a]) => a).join(",")}&cc=br&filters=price_overview`);
  let n = 0;
  for (const [appid, name] of apps) {
    const po = j?.[appid]?.data?.price_overview;
    if (!po || !(po.discount_percent > 0)) continue;
    const key = `${appid}:${po.discount_percent}:${po.final}`;
    if (db.steam.salesSeen[key]) continue;
    db.steam.salesSeen[key] = Date.now();
    const info = await steamDealInfo(appid);
    const wish = (db.steam.wish[appid]?.uids || []).filter((u) => db.profiles[u]);
    const text = wish.length ? `${wish.map((u) => "@" + profName(u)).join(" ")} o jogo da sua lista entrou em promoção!` : `${name}: -${po.discount_percent}% na Steam, ${po.final_formatted} (era ${po.initial_formatted})`;
    ofertasPost(text, { kind: "sale", v: 2, store: "steam", appid: Number(appid), title: name, url: `https://store.steampowered.com/app/${appid}/`, price: po.final_formatted, was: po.initial_formatted, off: po.discount_percent, game: name, ping: wish.length > 0, players: whoPlays(name), ...info }, wish);
    n++;
  }
  return n;
}
setTimeout(() => steamWatch().catch(() => {}), 60e3);
setInterval(() => steamWatch().catch(() => {}), 2 * 3600e3);
const screenThumbs = new Map(); // uid -> { url, at }: foto pequena de quem esta transmitindo // eventos marcados: { id, title, desc, at, by, going: [uid] }
db.stickers ||= []; // figurinhas: imagens grandes (sem fundo) que vao sozinhas na mensagem
db.dmRead ||= {};   // conversa privada -> { uid: ate quando ja leu } (o "visto")
db.murals ||= {};   // mural de recados de cada perfil: { uid: [{ id, from, fromName, text, at }] }    // emojis do servidor (:nome:), alem do pacote que vem no app
const PERMS = ["admin", "manageServer", "manageChannels", "manageRoles", "kick", "ban", "mute", "manageNicknames"];
const isOwner = (uid) => uid === db.ownerUid;
const rolesOfUid = (uid) => db.roles.filter((r) => (db.memberRoles[uid] || []).includes(r.id));
function hasPerm(uid, p, ownerHere = false) {
  if (ownerHere || isOwner(uid)) return true;
  return rolesOfUid(uid).some((r) => r.admin || r.perms?.admin || r.perms?.[p]);
}
// posicao do cargo mais alto (0 = topo); sem cargo = fim da lista
const topPos = (uid) => { const idx = rolesOfUid(uid).map((r) => db.roles.indexOf(r)); return idx.length ? Math.min(...idx) : db.roles.length; };
// so age em quem esta abaixo de voce (e nunca na dona do servidor)
const canActOn = (actorUid, targetUid, actorOwner = false) =>
  actorUid !== targetUid && !isOwner(targetUid) && (actorOwner || isOwner(actorUid) || topPos(actorUid) < topPos(targetUid)); // [{ id, name, color, admin, hoist }] - o primeiro da lista e o mais alto
db.memberRoles ||= {}; // uid -> [roleId]
db.bridgeAuthors ||= {}; // id da mensagem no Discord -> uid de quem mandou pelo Lobby (so isso fica no PC)

// ---------- ponte com o Discord ----------
let bridge = null;
let bridgeError = null;
let io = null;
const rolesPayload = () => ({ roles: db.roles, members: db.memberRoles, owner: db.ownerUid || null, timeouts: db.timeouts, serverMutes: db.serverMutes, bans: Object.fromEntries(Object.entries(db.bans).map(([k, v]) => [k, { name: v.name, at: v.at }])) });
const channelList = () =>
  bridge ? [...bridge.channels(), ...db.channels.filter((c) => c.type === "voice")] : db.channels;
// canal privado: so quem tem um dos cargos escolhidos (e a dona / quem e admin) ve, le e entra
const chById = (id) => db.channels.find((c) => c.id === id);
// ---------- categorias e permissoes por canal (beta-ui item 7, estilo Discord) ----------
// db.categories: [{ id, name, perms? }] na ordem da lista. Canal: cat (id da categoria) + group (o nome dela, que o app ja usa).
// perms: { "@all": { ver: -1 }, "r:<cargo>": {...}, "u:<uid>": {...} }  -1 = negar, 1 = permitir, sem a chave = herdar.
// Canal sem perms proprias segue as da categoria ("sincronizado"). Dona e admin podem tudo.
const CH_PERMS = ["ver", "gerenciar", "perm", "enviar", "arquivos", "reagir", "todos", "conectar", "falar"];
const catById = (id) => (id && db.categories?.find((k) => k.id === id)) || null;
const permsOf = (ch) => ch?.perms || catById(ch?.cat)?.perms || null;
function resolvePerm(uid, ow, key) {
  if (isOwner(uid)) return true;
  const rs = rolesOfUid(uid);
  if (rs.some((r) => r.admin || r.perms?.admin)) return true;
  // sem regra: gerenciar o canal e as permissoes dele = quem gerencia canais no servidor; o resto = todo mundo
  let v = key === "gerenciar" || key === "perm" ? rs.some((r) => r.perms?.manageChannels) : true;
  if (!ow) return v;
  const all = ow["@all"]?.[key];
  if (all === -1) v = false; else if (all === 1) v = true;
  const rv = rs.map((r) => ow["r:" + r.id]?.[key]);
  if (rv.includes(1)) v = true; else if (rv.includes(-1)) v = false; // entre cargos, permitir ganha (como no Discord)
  const u = ow["u:" + uid]?.[key];
  if (u === -1) v = false; else if (u === 1) v = true;
  return v;
}
function chAllowed(uid, ch, key) {
  if (!ch) return false;
  if (ch.discord) return true; // canais do Discord seguem as regras de la
  const ow = permsOf(ch);
  if (key !== "ver" && !resolvePerm(uid, ow, "ver")) return false;
  return resolvePerm(uid, ow, key);
}
// canal que nao existe aqui (ex.: do Discord) continua liberado, como antes
const canSeeCh = (uid, ch) => !ch || chAllowed(uid, ch, "ver");
const viewLimited = (ch) => { const ow = permsOf(ch); return !!ow && Object.values(ow).some((x) => x?.ver === -1); };
const isPrivateOw = (ow) => ow?.["@all"]?.ver === -1;
const visibleChannels = (uid) => channelList().filter((c) => canSeeCh(uid, c));
// o que vai para o app: o canal + se e privado + se segue a categoria + o que esta pessoa pode fazer nele
function chPayload(uid, c) {
  if (c.discord) return c;
  const my = {};
  for (const k of CH_PERMS) my[k] = chAllowed(uid, c, k);
  return { ...c, private: isPrivateOw(permsOf(c)), synced: !c.perms, my };
}
const chansFor = (uid) => visibleChannels(uid).map((c) => chPayload(uid, c));
const catsFor = (uid) => (db.categories || [])
  // categoria vazia (para a pessoa) so aparece para quem arruma os canais, como no Discord quando ainda nao tem canal dentro
  .filter((k) => db.channels.some((c) => c.cat === k.id && canSeeCh(uid, c)) || (hasPerm(uid, "manageChannels") && resolvePerm(uid, k.perms, "ver")))
  .map((k) => ({ ...k, private: isPrivateOw(k.perms), my: { gerenciar: resolvePerm(uid, k.perms, "gerenciar"), perm: resolvePerm(uid, k.perms, "perm") } }));
// limpa as permissoes que vieram do app: so @todos, cargos e pessoas que existem, so as chaves conhecidas
function cleanPerms(p) {
  if (!p || typeof p !== "object") return null;
  const out = {};
  for (const [who, v] of Object.entries(p).slice(0, 60)) {
    const okWho = who === "@all" || (who.startsWith("r:") && db.roles.some((r) => "r:" + r.id === who)) || (who.startsWith("u:") && db.profiles[who.slice(2)]);
    if (!okWho || !v || typeof v !== "object") continue;
    const row = {};
    for (const k of CH_PERMS) if (v[k] === 1 || v[k] === -1) row[k] = v[k];
    if (Object.keys(row).length) out[who] = row;
  }
  return Object.keys(out).length ? out : null;
}
const newCatId = () => { let id; do id = "k-" + crypto.randomBytes(4).toString("hex"); while (catById(id)); return id; };
// a lista de canais fica na ordem das categorias (sem categoria = no topo); dentro dela, na ordem em que estao
function sortChannels() {
  const pos = (c) => (c.cat ? db.categories.findIndex((k) => k.id === c.cat) : -1);
  db.channels = db.channels.map((c, i) => [c, i]).sort((a, b) => pos(a[0]) - pos(b[0]) || a[1] - b[1]).map((x) => x[0]);
}
// servidor antigo: as categorias viram de verdade (na mesma ordem de antes) e o canal privado por cargos vira permissao
function ensureCategories() {
  if (!Array.isArray(db.categories)) {
    db.categories = [];
    for (const c of db.channels) {
      const name = c.group || (c.type === "voice" ? "Canais de voz" : "Canais de texto");
      let k = db.categories.find((x) => x.name === name);
      if (!k) db.categories.push((k = { id: newCatId(), name }));
      c.cat = k.id;
    }
  }
  for (const c of db.channels) {
    if (Array.isArray(c.roles)) {
      if (c.roles.length) c.perms = { "@all": { ver: -1 }, ...Object.fromEntries(c.roles.map((r) => ["r:" + r, { ver: 1 }])) };
      delete c.roles;
    }
    if (c.cat && !catById(c.cat)) delete c.cat;
    const k = catById(c.cat);
    if (k) c.group = k.name; else delete c.group;
  }
  sortChannels();
}
ensureCategories();
// nao lidas (beta-ui item 5): ate onde cada pessoa leu cada canal fica salvo aqui, por canal e pessoa
// (sobrevive a reiniciar e conta o que chegou com o app fechado). Canal novo para a pessoa: comeca lido.
db.chRead ||= {};   // canal -> { uid: ate quando ja leu }
function unreadFor(uid) {
  const out = {};
  for (const ch of visibleChannels(uid)) {
    if (ch.type !== "text") continue;
    const list = db.messages?.[ch.id] || [];
    const r = (db.chRead[ch.id] ||= {});
    if (!(uid in r)) { r[uid] = list.length ? list[list.length - 1].at : Date.now(); saveDb(); continue; }
    let n = 0, m = 0;
    for (let i = list.length - 1; i >= 0 && list[i].at > r[uid]; i--) {
      const x = list[i];
      if (x.authorKey === uid || x.deleted || x.update) continue;
      n++;
      if (Array.isArray(x.mentions) && (x.mentions.includes(uid) || x.mentions.includes("*"))) m++;
    }
    if (n) out[ch.id] = { n, m, desde: r[uid] };
  }
  return out;
}
function setChRead(uid, channelId, at, force) {
  const ch = chById(channelId);
  if (!ch || ch.type !== "text" || !canSeeCh(uid, ch)) return false;
  const t = Math.min(Number(at) || 0, Date.now());
  if (!(t > 0)) return false;
  const r = (db.chRead[channelId] ||= {});
  if (!force && !(t > (r[uid] || 0))) return false;
  r[uid] = t;
  saveDb();
  return true;
}
function emitChannels() { for (const [sid, u] of online) { io.to(sid).emit("categories", catsFor(u.uid)); io.to(sid).emit("channels", chansFor(u.uid)); } }
// manda um evento de mensagem so para quem pode ver o canal (conversa privada: so as duas pessoas)
function emitChan(ev, channelId, data, exceptSid = null) {
  const dm = typeof channelId === "string" && channelId.startsWith("dm:");
  const ch = dm ? null : chById(channelId);
  if (!dm && !viewLimited(ch)) { (exceptSid ? io.except(exceptSid) : io).emit(ev, data); return; }
  const pair = dm ? channelId.slice(3).split("|") : null;
  for (const [sid, u] of online) if (sid !== exceptSid && (pair ? pair.includes(u.uid) : canSeeCh(u.uid, ch))) io.to(sid).emit(ev, data);
}
// quem esta em cada sala de voz, sem as salas privadas que a pessoa nao pode ver
function voiceFor(uid) { const snap = voiceSnapshot(); for (const id of Object.keys(snap)) if (!canSeeCh(uid, chById(id))) delete snap[id]; return snap; }
function emitVoice() { for (const [sid, u] of online) io.to(sid).emit("voice", voiceFor(u.uid)); }
const bridgeStatus = () => ({ on: !!bridge, guild: bridge?.guildName || null, erro: bridgeError });
const absoluteUrl = (u) => (!u ? null : /^https?:\/\//.test(u) ? u : inviteLink ? inviteLink + u : null);

// Le nome/artista no Spotify e acha a mesma musica no YouTube. O som sempre vem do player do YouTube.
db.ytCache ||= {}; // id da musica no Spotify -> id do video no YouTube (economiza a cota)
let spToken = null;
// confere as chaves antes de salvar (Configuracoes do servidor → Bots)
async function testKittyKeys({ youtubeKey, spotifyId, spotifySecret }) {
  const out = { youtube: null, spotify: null };
  if (youtubeKey) {
    // videos.list custa 1 ponto da cota (a busca custa 100): so confere se a chave vale
    const r = await fetch(`https://www.googleapis.com/youtube/v3/videos?part=id&id=dQw4w9WgXcQ&key=${encodeURIComponent(youtubeKey)}`, { signal: AbortSignal.timeout(8000) }).catch(() => null);
    out.youtube = !!r?.ok;
  }
  if (spotifyId && spotifySecret) {
    const r = await fetch("https://accounts.spotify.com/api/token", {
      method: "POST",
      headers: { Authorization: "Basic " + Buffer.from(spotifyId + ":" + spotifySecret).toString("base64"), "Content-Type": "application/x-www-form-urlencoded" },
      body: "grant_type=client_credentials", signal: AbortSignal.timeout(8000),
    }).catch(() => null);
    out.spotify = !!r?.ok;
  }
  return out;
}
async function spotifyApi(path) {
  if (!config.spotifyClientId || !config.spotifyClientSecret) throw new Error("sem-spotify");
  if (!spToken || spToken.ate < Date.now()) {
    const auth = Buffer.from(config.spotifyClientId + ":" + config.spotifyClientSecret).toString("base64");
    const t = await fetch("https://accounts.spotify.com/api/token", {
      method: "POST", headers: { Authorization: "Basic " + auth, "Content-Type": "application/x-www-form-urlencoded" },
      body: "grant_type=client_credentials", signal: AbortSignal.timeout(8000),
    });
    if (!t.ok) throw new Error("spotify-chave");
    const j = await t.json();
    spToken = { token: j.access_token, ate: Date.now() + (j.expires_in - 60) * 1000 };
  }
  const r = await fetch("https://api.spotify.com/v1" + path, { headers: { Authorization: "Bearer " + spToken.token }, signal: AbortSignal.timeout(10000) });
  if (r.status === 404) throw new Error("spotify-404");
  if (!r.ok) throw new Error("spotify-" + r.status);
  return r.json();
}
function parseSpotify(url) {
  const m = /open\.spotify\.com\/(?:intl-[a-z-]+\/)?(track|playlist|album)\/([A-Za-z0-9]+)/.exec(url) || /spotify:(track|playlist|album):([A-Za-z0-9]+)/.exec(url);
  return m ? { type: m[1], id: m[2] } : null;
}
const spItem = (t, by) => ({
  id: crypto.randomUUID(), kind: "spotify", spId: t.id, title: t.name, author: (t.artists || []).map((a) => a.name).join(", "),
  durationMs: t.duration_ms || 0, url: "https://open.spotify.com/track/" + t.id, src: "spotify", by,
  cover: t.album?.images?.[1]?.url || t.album?.images?.[0]?.url || "",
});
// sem chave: le a pagina publica de "incorporar" do Spotify (nome, artistas, duracao e a lista de faixas)
const WEB_UA = { "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36", "accept-language": "pt-BR,pt;q=0.9,en;q=0.8" };
// capa na pagina publica: playlist e musica mandam em coverArt; album so manda em visualIdentity.image (a maior)
const spEmbedCover = (e) => e?.coverArt?.sources?.[0]?.url || [...(e?.visualIdentity?.image || [])].sort((a, b) => (b.maxWidth || 0) - (a.maxWidth || 0))[0]?.url || "";
async function spotifyEmbed(type, id) {
  const r = await fetch(`https://open.spotify.com/embed/${type}/${id}`, { headers: WEB_UA, signal: AbortSignal.timeout(10000) });
  if (r.status === 404) throw new Error("spotify-404");
  const m = /<script id="__NEXT_DATA__" type="application\/json">(.+?)<\/script>/s.exec(await r.text());
  const e = m ? JSON.parse(m[1])?.props?.pageProps?.state?.data?.entity : null;
  if (!e) throw new Error("spotify-404");
  return e;
}
// musica solta: com a chave do Spotify usa a API; sem ela, a pagina publica
async function spotifyTrack(id, by) {
  try { return spItem(await spotifyApi("/tracks/" + id), by); }
  catch (e) {
    if (e.message !== "sem-spotify") throw e;
    const e2 = await spotifyEmbed("track", id);
    return { id: crypto.randomUUID(), kind: "spotify", spId: id, title: e2.name || e2.title, author: (e2.artists || []).map((a) => a.name).join(", "), durationMs: e2.duration || 0, url: "https://open.spotify.com/track/" + id, src: "spotify", by, cover: spEmbedCover(e2) };
  }
}
async function spotifyList(type, id, by) {
  if (!config.spotifyClientId || !config.spotifyClientSecret) {
    const e = await spotifyEmbed(type, id);
    const items = (e.trackList || []).slice(0, 300).map((t) => {
      const tid = String(t.uri || "").split(":").pop();
      return { id: crypto.randomUUID(), kind: "spotify", spId: tid, title: t.title, author: t.subtitle || "", durationMs: t.duration || 0, url: "https://open.spotify.com/track/" + tid, src: "spotify", by };
    }).filter((t) => t.spId && t.title);
    return { name: e.name || e.title || "Spotify", owner: e.subtitle || "", cover: spEmbedCover(e), items };
  }
  const head = await spotifyApi(type === "playlist" ? `/playlists/${id}?fields=name,owner(display_name),images` : `/albums/${id}`);
  const items = [];
  let next = type === "playlist" ? `/playlists/${id}/tracks?limit=100&fields=items(track(id,name,duration_ms,artists(name),is_local)),next` : `/albums/${id}/tracks?limit=50`;
  while (next && items.length < 300) {
    const page = await spotifyApi(next);
    for (const it of page.items || []) {
      const t = type === "playlist" ? it.track : it;
      if (t && t.id && !t.is_local) items.push(spItem(t, by));
    }
    next = page.next ? page.next.replace("https://api.spotify.com/v1", "") : null;
  }
  return { name: head.name, owner: head.owner?.display_name || (head.artists || []).map((a) => a.name).join(", "), cover: head.images?.[0]?.url || "", items };
}
const BAD = /\b(live|ao vivo|en vivo|cover|karaok[eê]|instrumental|sped ?up|slowed|reverb|8d|nightcore|remix|acoustic|ac[uú]stic[oa])\b/i;
// busca no YouTube sem chave: le os resultados da pagina de busca (mesmo jeito de pontuar da busca com chave)
async function ytSearchWeb(q) {
  const r = await fetch("https://www.youtube.com/results?search_query=" + encodeURIComponent(q), { headers: WEB_UA, signal: AbortSignal.timeout(10000) });
  if (!r.ok) throw new Error("youtube-" + r.status);
  const m = /var ytInitialData = (\{.+?\});<\/script>/s.exec(await r.text());
  if (!m) return [];
  const out = [];
  (function walk(o) { if (!o || typeof o !== "object" || out.length >= 8) return; if (o.videoRenderer?.videoId) { out.push(o.videoRenderer); return; } for (const k in o) walk(o[k]); })(JSON.parse(m[1]));
  const secs = (t) => String(t || "").split(":").reduce((a, v) => a * 60 + (+v || 0), 0);
  return out.map((v) => ({ vid: v.videoId, title: v.title?.runs?.map((x) => x.text).join("") || "", channel: v.ownerText?.runs?.[0]?.text || "", durMs: secs(v.lengthText?.simpleText) * 1000, thumb: `https://i.ytimg.com/vi/${v.videoId}/mqdefault.jpg` }));
}
// Spotify no perfil (beta-ui item 12, 04-12-2026): o app do PC so sabe "Artista - Musica" (titulo da janela do Spotify).
// Capa, album e duracao vem da busca publica do iTunes (gratis, sem chave); so o nome da musica e do artista sai daqui.
const songCache = new Map();
async function lookupSong(artist, title) {
  const k = (artist + "|" + title).toLowerCase();
  if (songCache.has(k)) return songCache.get(k);
  let out = { album: "", cover: null, durationMs: 0 };
  if (!process.env.LOBBY_SEM_BUSCA_MUSICA) {
    try {
      const r = await fetch("https://itunes.apple.com/search?" + new URLSearchParams({ term: `${artist} ${title}`, entity: "song", limit: "5", country: "BR" }), { signal: AbortSignal.timeout(6000) });
      const list = (await r.json())?.results || [];
      const norm = (s) => String(s || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
      const hit = list.find((x) => norm(x.artistName).includes(norm(artist).split(",")[0].trim())) || list[0];
      if (hit) out = { album: String(hit.collectionName || "").slice(0, 120), cover: /^https:\/\/[a-z0-9.-]+\.mzstatic\.com\//.test(hit.artworkUrl100 || "") ? hit.artworkUrl100.replace(/100x100bb/, "300x300bb") : null, durationMs: Number(hit.trackTimeMillis) || 0 };
    } catch {}
  }
  if (songCache.size > 500) songCache.delete(songCache.keys().next().value);
  songCache.set(k, out);
  return out;
}
async function findOnYouTube(item) {
  if (item.spId && db.ytCache[item.spId]) return db.ytCache[item.spId];
  const q = `${item.author ? item.author.split(",")[0] + " - " : ""}${item.title}`;
  if (!config.youtubeKey) return pickYt(item, await ytSearchWeb(q));
  const u = new URL("https://www.googleapis.com/youtube/v3/search");
  Object.entries({ part: "snippet", type: "video", maxResults: "6", videoEmbeddable: "true", q, key: config.youtubeKey }).forEach(([k, v]) => u.searchParams.set(k, v));
  const res = await fetch(u, { signal: AbortSignal.timeout(10000) });
  if (res.status === 403) return pickYt(item, await ytSearchWeb(q));
  if (!res.ok) throw new Error("youtube-" + res.status);
  const found = (await res.json()).items || [];
  if (!found.length) return null;
  // duracoes (custa 1 ponto da cota, a busca custa 100)
  const ids = found.map((x) => x.id.videoId).join(",");
  const d = await (await fetch(`https://www.googleapis.com/youtube/v3/videos?part=contentDetails&id=${ids}&key=${config.youtubeKey}`, { signal: AbortSignal.timeout(10000) })).json();
  const dur = Object.fromEntries((d.items || []).map((v) => {
    const m = /PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/.exec(v.contentDetails.duration) || [];
    return [v.id, ((+m[1] || 0) * 3600 + (+m[2] || 0) * 60 + (+m[3] || 0)) * 1000];
  }));
  return pickYt(item, found.map((x) => ({ vid: x.id.videoId, title: x.snippet.title, channel: x.snippet.channelTitle, durMs: dur[x.id.videoId] || 0, thumb: x.snippet.thumbnails?.medium?.url })));
}
// escolhe o melhor video: audio oficial, sem ao vivo/cover (a nao ser que a musica seja), duracao parecida
function pickYt(item, found) {
  if (!found.length) return null;
  const wantBad = BAD.test(item.title);
  const scored = found.map((x, i) => {
    const t = x.title + " " + x.channel;
    let score = -i * 2;
    if (!wantBad && BAD.test(x.title)) score -= 40;
    if (/ - Topic$/.test(x.channel) || /official (audio|music video|video)|audio oficial|clipe oficial/i.test(t)) score += 15;
    if (/lyric|letra/i.test(t)) score -= 3;
    if (item.durationMs && x.durMs) score -= Math.min(40, Math.abs(x.durMs - item.durationMs) / 1000);
    return { vid: x.vid, score, thumb: x.thumb };
  }).sort((a, b) => b.score - a.score);
  const best = scored[0];
  if (item.spId) { db.ytCache[item.spId] = best; saveDb(); }
  return best;
}
const spotifyErr = (e) => ({
  "sem-youtube": "Para tocar links do Spotify, o dono do servidor precisa adicionar a chave do YouTube (Configurações do servidor → Bots).",
  "sem-spotify": "Para playlists e álbuns do Spotify, o dono do servidor precisa configurar o app do Spotify (Configurações do servidor → Bots).",
  "spotify-chave": "A chave do Spotify não funcionou. Verifique o Client ID e o Secret em Configurações do servidor → Bots.",
  "spotify-404": "Não foi possível abrir este link do Spotify. Playlists precisam ser públicas (playlists privadas e as criadas pelo Spotify, como \"Daily Mix\", não funcionam).",
  "youtube-cota": "A cota gratuita do YouTube de hoje acabou e volta amanhã. Enquanto isso, links diretos do YouTube funcionam.",
}[e.message] || "Ocorreu um erro ao falar com o Spotify/YouTube (" + e.message + "). Tente novamente em alguns minutos.");

// Sala do DJ: canal de texto com a opcao ligada. Quem esta com o canal aberto ouve junto.
const isDj = (ch) => !!db.channels.find((c) => c.id === ch && c.type === "text" && c.dj);
const djWatch = new Map(); // socket.id -> { ch, uid }
const djListeners = (ch) => new Set([...djWatch.values()].filter((w) => w.ch === ch).map((w) => w.uid));
const djNeed = (ch) => Math.max(1, Math.ceil(djListeners(ch).size / 2)); // metade de quem esta ouvindo
// aviso da KittyBot: na Sala do DJ vira mensagem no chat; na sala de voz, aviso flutuante
function musicNotice(ch, text, extra = {}) {
  if (isDj(ch)) {
    emitChan("message", ch, { id: "kitty-" + crypto.randomUUID(), channelId: ch, authorKey: KITTY.uid, author: KITTY.name, avatar: KITTY.avatar,
      color: KITTY.color, text, at: Date.now(), bot: true, ephemeral: true, ...extra });
  } else io.to("voice:" + ch).emit("music-toast", text);
}
// Sala do DJ (beta-ui item 1): cada musica que comeca vira um card de toca-discos no chat. So o mais novo fica vivo
// (o app liga ele ao estado da musica); os anteriores viram a linha "tocou X". O id e o da musica: o card que o
// historico manda e o que chegou ao vivo sao o mesmo.
const djCardItem = (it) => ({ id: it.id, title: it.title, author: it.author || "", by: it.by || "", byUid: it.byUid || "", src: it.src || it.kind || "",
  kind: it.kind || "", vid: it.vid || "", cover: it.cover || it.thumb || "", durationMs: it.durationMs || 0, pl: it.pl || null });
function djCardMsg(ch, item, at = Date.now()) {
  return { id: "kitty-np-" + item.id, channelId: ch, authorKey: KITTY.uid, author: KITTY.name, avatar: KITTY.avatar, color: KITTY.color,
    text: `Tocando agora: **${item.title}**${item.author ? " — " + item.author : ""} (pedido por ${item.by})`, at, bot: true, ephemeral: true, npDj: ch, npItem: djCardItem(item) };
}
function musicPayload(ch) {
  const m = music.get(ch);
  return { channelId: ch, now: Date.now(), current: m?.current || null, startedAt: m?.startedAt || 0, pausedAt: m?.pausedAt || null, queue: m?.queue || [],
    dj: isDj(ch), votes: [...(m?.votes || [])], need: isDj(ch) ? djNeed(ch) : 0 };
}
function broadcastMusic(ch) {
  io.emit("music", musicPayload(ch));
  emitVoice();
}
async function startItem(ch, item) {
  const m = music.get(ch);
  if (!m) return;
  if (item.kind === "spotify") {
    // procura no YouTube so na hora de tocar (pular musica nao gasta cota)
    m.loading = item;
    let hit = null;
    try { hit = await findOnYouTube(item); }
    catch (e) {
      if (music.get(ch) !== m) return;
      m.loading = null;
      musicNotice(ch, spotifyErr(e));
      return e.message === "youtube-cota" ? stopMusic(ch) : nextItem(ch);
    }
    if (music.get(ch) !== m) return; // pararam enquanto procurava
    m.loading = null;
    if (!hit) { musicNotice(ch, `Não foi possível encontrar **${item.title}** no YouTube. Pulando para a próxima.`); return nextItem(ch); }
    item = { ...item, kind: "yt", vid: hit.vid, thumb: hit.thumb };
  }
  const auto = !!m.current || m.queueStarted;
  m.queueStarted = true;
  m.current = item;
  m.startedAt = Date.now() + 1500; // um respiro para todo mundo carregar o player
  m.pausedAt = null;
  m.votes = new Set();
  broadcastMusic(ch);
  if (isDj(ch)) { m.cardAt = Date.now(); emitChan("message", ch, djCardMsg(ch, item, m.cardAt)); }
  else if (auto) musicNotice(ch, `Tocando agora: **${item.title}**${item.author ? " — " + item.author : ""}`);
}
function nextItem(ch) {
  const m = music.get(ch);
  if (!m) return;
  const next = m.queue.shift();
  if (next) startItem(ch, next);
  else {
    stopMusic(ch);
    if (isDj(ch)) musicNotice(ch, "A fila acabou. Cola um link do YouTube, Spotify ou SoundCloud pra continuar.", { djEnd: true });
  }
}
function stopMusic(ch) {
  music.delete(ch);
  broadcastMusic(ch);
}

async function startBridgeFromConfig() {
  const cfg = config.discordBot || {};
  if (bridge) { bridge.stop(); bridge = null; }
  bridgeError = null;
  if (cfg.token && cfg.guildId) {
    try {
      const { startBridge } = await import("./bridge.js");
      bridge = await startBridge({
        token: cfg.token,
        guildId: cfg.guildId,
        log,
        authorOf: (id) => db.bridgeAuthors[id] || null,
        rememberAuthor: (id, uid) => {
          db.bridgeAuthors[id] = uid;
          const keys = Object.keys(db.bridgeAuthors);
          if (keys.length > 5000) for (const k of keys.slice(0, keys.length - 5000)) delete db.bridgeAuthors[k];
          saveDb();
        },
        onMessage: (m) => io.emit("message", m),
        onUpdate: (m) => io.emit("message-updated", m),
        onDelete: (d) => io.emit("message-deleted", d),
        onTyping: (t) => io.emit("typing", t),
        onChannels: () => emitChannels(),
      });
    } catch (e) {
      bridgeError = /disallowed intents/i.test(e.message)
        ? "Ligue o 'Message Content Intent' do bot no Discord Developer Portal."
        : /invalid token/i.test(e.message) ? "Token do bot inválido." : e.message;
      log("Ponte com o Discord falhou: " + bridgeError);
    }
  }
  if (io) emitChannels();
  io?.emit("bridge", bridgeStatus());
}
const redirectUri = (req) => `${req.protocol}://${req.get("host")}/auth/discord/callback`;

// atalho do navegador: baixa um .html que sempre acha este servidor
app.get("/atalho.html", (req, res) => {
  const nome = String(config.nomeDoServidor || "Lobby").replace(/[\/:*?"<>|]/g, "").slice(0, 40) || "Lobby";
  res.set("Content-Disposition", `attachment; filename*=UTF-8''${encodeURIComponent(`Lobby - ${nome}.html`)}`);
  res.type("html").send(atalhoHtml(config.codigo, config.nomeDoServidor));
});

// atualizacao: os amigos conferem a versao do app do dono e baixam o .exe novo daqui
app.get("/app/versao", (req, res) => {
  const exe = opts.exeFile && fs.existsSync(opts.exeFile);
  res.json({ build: Number(opts.appBuild) || 0, download: exe ? "/app/Lobby.exe" : null });
});
app.get("/app/Lobby.exe", (req, res) => {
  if (!opts.exeFile || !fs.existsSync(opts.exeFile)) return res.sendStatus(404);
  res.download(opts.exeFile, "Lobby.exe");
});

// feedback (02-12-2026): o app e a janela de erro mandam para ca (o servidor do Lobby no VPS); a dona le em
// Configuracoes do servidor > Feedbacks. Ate 6 envios a cada 10 minutos por endereco; arquivo gira em 5 MB.
const FEEDBACK_FILE = path.join(DATA_DIR, "feedback.jsonl");
const fbHits = new Map();
app.post("/app/feedback", express.json({ limit: "32kb" }), (req, res) => {
  const now = Date.now(), ip = req.ip || "?";
  if (fbHits.size > 2000) fbHits.clear();
  const hits = (fbHits.get(ip) || []).filter((t) => now - t < 10 * 60 * 1000);
  if (hits.length >= 6) return res.status(429).json({ ok: false, erro: "Muitos envios seguidos. Tente novamente em alguns minutos." });
  const b = req.body && typeof req.body === "object" ? req.body : {};
  const item = {
    id: crypto.randomBytes(6).toString("hex"), em: now,
    tipo: ["erro", "bug", "ideia"].includes(b.tipo) ? b.tipo : "bug",
    texto: String(b.texto || "").slice(0, 2000), detalhes: String(b.detalhes || "").slice(0, 8000),
    nome: clean(b.nome || "", 40), build: Number(b.build) || 0, so: String(b.so || "").slice(0, 80), origem: b.origem === "web" ? "web" : "app",
  };
  if (!item.texto.trim() && !item.detalhes.trim()) return res.status(400).json({ ok: false, erro: "Escreve alguma coisa antes de enviar." });
  hits.push(now);
  fbHits.set(ip, hits);
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    if (fs.existsSync(FEEDBACK_FILE) && fs.statSync(FEEDBACK_FILE).size > 5 * 1024 * 1024) fs.renameSync(FEEDBACK_FILE, FEEDBACK_FILE + ".1");
    fs.appendFileSync(FEEDBACK_FILE, JSON.stringify(item) + "\n");
  } catch { return res.status(500).json({ ok: false, erro: "Não foi possível salvar agora. Tente novamente em alguns minutos." }); }
  res.json({ ok: true });
});
function feedbackList() {
  let linhas = [];
  try { linhas = fs.readFileSync(FEEDBACK_FILE, "utf8").split("\n").filter(Boolean).slice(-300); } catch {}
  const feitos = new Set(db.feedbackFeitos || []);
  return linhas.map((l) => { try { const x = JSON.parse(l); return { ...x, feito: feitos.has(x.id) }; } catch { return null; } }).filter(Boolean).reverse();
}

// ---------- quem assume quando o dono sai ----------
// os apps (desktop) conectados guardam uma copia do servidor; o primeiro da fila liga um substituto com o mesmo codigo
const backupTokens = new Map(); // token -> validade
const hostable = new Map(); // socket.id -> { uid, name, at }
function successionList() {
  const seen = new Set(), out = [];
  for (const h of [...hostable.values()].sort((a, b) => a.at - b.at)) {
    if (h.uid === db.ownerUid || seen.has(h.uid)) continue;
    seen.add(h.uid); out.push({ uid: h.uid, name: h.name });
  }
  return out;
}
const broadcastSuccession = () => io.emit("succession", successionList());
function backupPayload() {
  const { sessions, ...rest } = db; // sessoes de login do Discord nao saem daqui (dariam para se passar pela pessoa)
  let uploads = [];
  try { uploads = fs.readdirSync(UPLOAD_DIR).filter((f) => /^[a-f0-9]{32}\.(png|jpe?g|gif|webp|mp3|ogg|wav|webm|m4a|aac)$/i.test(f)); } catch {}
  return { at: Date.now(), codigo: config.codigo, nome: config.nomeDoServidor || "Lobby", db: rest, uploads };
}
app.get("/app/backup", (req, res) => {
  const t = String(req.query.t || "");
  const k = String(req.query.k || "");
  const okToken = t && (backupTokens.get(t) || 0) > Date.now();
  // o dono voltando: prova com a chave dele (a mesma que o app usa para entrar)
  const okOwner = k.length >= 16 && db.ownerUid === "u:" + crypto.createHash("sha256").update(k).digest("hex").slice(0, 20);
  if (!okToken && !okOwner) return res.sendStatus(403);
  res.json(backupPayload());
});

// resumo para a tela inicial do app (so para quem ja e membro, provando com a chave dele, que vai no cabecalho):
// quem esta em call e jogando, mensagens novas e mencoes desde a ultima visita, e as conversas privadas
app.get("/app/resumo", (req, res) => {
  const k = String(req.get("x-lobby-chave") || "");
  if (k.length < 16) return res.sendStatus(403);
  const uid = "u:" + crypto.createHash("sha256").update(k).digest("hex").slice(0, 20);
  if (!db.profiles?.[uid] || db.bans?.[uid]) return res.sendStatus(403);
  const desde = Math.max(0, Number(req.query.desde) || 0);
  const pub = (u) => ({ uid: u.uid, name: u.name, avatar: u.avatar || null, color: u.color || null });
  const seen = new Set();
  const gente = [...online.values()].filter((u) => u.status !== "invisible" && u.uid !== uid && !seen.has(u.uid) && seen.add(u.uid));
  const voz = [];
  for (const [chId, list] of Object.entries(voiceSnapshot())) {
    const ch = chById(chId);
    if (!ch || !canSeeCh(uid, ch)) continue;
    const ppl = list.filter((u) => u.uid !== uid && u.status !== "invisible" && !String(u.uid).startsWith("bot:")).map((u) => ({ ...pub(u), tela: !!u.screen }));
    if (ppl.length) voz.push({ channelId: chId, canal: ch.name, pessoas: ppl });
  }
  const jogando = gente.filter((u) => u.activity?.name).map((u) => ({ ...pub(u), jogo: String(u.activity.name).slice(0, 60), ouvindo: u.activity.type === "listening" }));
  let novas = 0, mencoes = 0;
  for (const ch of visibleChannels(uid)) {
    if (ch.type !== "text") continue;
    for (const m of db.messages?.[ch.id] || []) {
      if (m.at <= (db.chRead?.[ch.id]?.[uid] ?? desde) || m.authorKey === uid || m.deleted || m.update) continue;
      novas++;
      if (Array.isArray(m.mentions) && (m.mentions.includes(uid) || m.mentions.includes("*"))) mencoes++;
    }
  }
  const dms = [];
  for (const [id, list] of Object.entries(db.messages || {})) {
    if (!id.startsWith("dm:") || !list.length) continue;
    const pair = id.slice(3).split("|");
    if (!pair.includes(uid)) continue;
    const other = pair.find((x) => x !== uid) || uid;
    const prof = db.profiles?.[other] || {};
    const last = list[list.length - 1];
    const lido = db.dmRead?.[id]?.[uid] || 0;
    dms.push({
      id, outro: { uid: other, name: db.nicks?.[other] || prof.name || "Alguém", avatar: prof.avatar || null, color: prof.color || null, online: gente.some((u) => u.uid === other) },
      ultima: { text: String(last.text || (last.image || last.media ? "anexo" : "")).slice(0, 80), at: last.at, minha: last.authorKey === uid },
      naoLidas: list.filter((m) => m.authorKey !== uid && m.at > lido).length,
    });
  }
  dms.sort((a, b) => b.ultima.at - a.ultima.at);
  // Inicio aprovado (01-12-2026), "Acontecendo agora": as 3 ultimas mensagens dos canais que a pessoa ve e os proximos eventos
  const ultimas = [];
  for (const ch of visibleChannels(uid)) {
    if (ch.type !== "text") continue;
    const list = db.messages?.[ch.id] || [];
    for (let i = list.length - 1; i >= 0 && i >= list.length - 3; i--) {
      const m = list[i];
      if (m.deleted) continue;
      ultimas.push({ autor: db.nicks?.[m.authorKey] || m.author || "Alguém", avatar: m.avatar || null, color: m.color || null, canal: ch.name, channelId: ch.id,
        text: String(m.text || (m.image || m.media || m.sticker ? "mandou um anexo" : "")).slice(0, 90), at: m.at, minha: m.authorKey === uid });
    }
  }
  ultimas.sort((a, b) => b.at - a.at);
  const eventos = (db.events || []).filter((e) => e.at > Date.now() - 3600e3).sort((a, b) => a.at - b.at).slice(0, 2)
    .map((e) => ({ id: e.id, title: e.title, at: e.at, vao: (e.going || []).length }));
  res.json({ ok: true, nome: config.nomeDoServidor || "Lobby", icone: db.serverIcon || null, capa: db.serverBanner || null, online: gente.length, voz, jogando, novas, mencoes,
    dms: dms.slice(0, 20), ultimas: ultimas.slice(0, 3), eventos });
});

app.get("/auth/config", (req, res) => {
  res.set("Access-Control-Allow-Origin", "*"); // o atalho do navegador confere o codigo daqui
  res.json({
    app: "lobby",
    standIn: !!opts.standIn,
    nome: config.nomeDoServidor || "Lobby",
    codigo: config.codigo,
    icone: db.serverIcon || null,
    capa: db.serverBanner || null,
    online: new Set([...online.values()].filter((u) => u.status !== "invisible").map((u) => u.uid)).size,
    discord: discordOn(),
    senha: !!config.senha,
    redirectUri: redirectUri(req),
    convite: inviteLink,
    fixo: linkFixo, // endereco que nao muda (VPS): o convite nao precisa de atalho
    bridge: bridgeStatus(),
    discordApp: config.discordBot?.appId || null,
  });
});

app.get("/auth/discord", (req, res) => {
  if (!discordOn()) return res.status(404).send("Login com Discord não configurado.");
  const state = crypto.randomBytes(16).toString("hex");
  oauthStates.set(state, Date.now() + 10 * 60 * 1000);
  const q = new URLSearchParams({
    client_id: config.discordClientId,
    response_type: "code",
    redirect_uri: redirectUri(req),
    scope: "identify",
    state,
    prompt: "none",
  });
  res.redirect("https://discord.com/oauth2/authorize?" + q);
});

app.get("/auth/discord/callback", async (req, res) => {
  const { code, state } = req.query;
  const exp = oauthStates.get(state);
  oauthStates.delete(state);
  if (!code || !exp || exp < Date.now()) return res.redirect("/#erro=login");
  try {
    const tokenRes = await fetch("https://discord.com/api/oauth2/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: config.discordClientId,
        client_secret: config.discordClientSecret,
        grant_type: "authorization_code",
        code: String(code),
        redirect_uri: redirectUri(req),
      }),
    });
    if (!tokenRes.ok) throw new Error("token " + tokenRes.status);
    const { access_token } = await tokenRes.json();
    const userRes = await fetch("https://discord.com/api/users/@me", {
      headers: { Authorization: "Bearer " + access_token },
    });
    if (!userRes.ok) throw new Error("user " + userRes.status);
    const u = await userRes.json();
    const avatar = u.avatar
      ? `https://cdn.discordapp.com/avatars/${u.id}/${u.avatar}.png?size=128`
      : `https://cdn.discordapp.com/embed/avatars/${(BigInt(u.id) >> 22n) % 6n}.png`;
    const token = crypto.randomBytes(24).toString("hex");
    db.sessions[token] = {
      discordId: u.id,
      username: u.username,
      name: clean(u.global_name || u.username, 32),
      avatar,
      trusted: allowlist().includes(u.id) || allowlist().includes(String(u.username).toLowerCase()),
    };
    saveDb();
    res.redirect("/#sessao=" + token);
  } catch (err) {
    console.error("Falha no login com Discord:", err.message);
    res.redirect("/#erro=login");
  }
});
app.use("/uploads", express.static(UPLOAD_DIR, { maxAge: "7d" }));
app.get("/arquivos/:id/:name", (req, res) => {
  if (!/^[a-f0-9]{32}$/.test(req.params.id)) return res.sendStatus(404);
  const f = path.join(FILE_DIR, req.params.id);
  if (!fs.existsSync(f)) return res.sendStatus(404);
  // baixa como arquivo: um .html enviado nunca roda dentro do Lobby
  // o "attachment" escolhe o tipo pelo nome do arquivo (.html viraria pagina): o tipo neutro vem DEPOIS
  res.attachment(String(req.params.name).slice(0, 120));
  res.set({ "Content-Type": "application/octet-stream", "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "sandbox", "Cache-Control": "private, max-age=604800" });
  res.sendFile(f);
});
const server = http.createServer(app);
io = new Server(server, { maxHttpBufferSize: 48 * 1024 * 1024, pingTimeout: 120000 });

const discordTokens = new Map(); // token -> { user, ate }
async function discordUserFromToken(token) {
  const hit = discordTokens.get(token);
  if (hit && hit.ate > Date.now()) return hit.user;
  const r = await fetch("https://discord.com/api/v10/users/@me", { headers: { Authorization: "Bearer " + token }, signal: AbortSignal.timeout(8000) });
  if (!r.ok) return null;
  const u = await r.json();
  const avatar = u.avatar
    ? `https://cdn.discordapp.com/avatars/${u.id}/${u.avatar}.${u.avatar.startsWith("a_") ? "gif" : "png"}?size=128`
    : `https://cdn.discordapp.com/embed/avatars/${(BigInt(u.id) >> 22n) % 6n}.png`;
  const user = {
    discordId: u.id,
    username: u.username,
    name: clean(u.global_name || u.username, 32),
    avatar,
    trusted: allowlist().includes(u.id) || allowlist().includes(String(u.username).toLowerCase()),
  };
  discordTokens.set(token, { user, ate: Date.now() + 60 * 60 * 1000 });
  return user;
}

// tentativas de senha errada: 8 erros em 10 minutos bloqueiam aquele endereco por 15 minutos
const authFails = new Map(); // ip -> { n, first, until }
// IP de quem conecta (para o limite de senhas erradas). No VPS todo mundo chega pelo Caddy (127.0.0.1):
// vale o X-Forwarded-For que o proprio Caddy escreve; o cabecalho do Cloudflare so vale no tunel
const clientIp = (socket) => {
  const h = socket.handshake.headers;
  if (process.env.PUBLIC_URL) return String(String(h["x-forwarded-for"] || "").split(",")[0].trim() || socket.handshake.address || "?");
  return String(h["cf-connecting-ip"] || socket.handshake.address || "?");
};
const sameSecret = (a, b) => {
  const x = crypto.createHash("sha256").update(String(a ?? "")).digest(), y = crypto.createHash("sha256").update(String(b ?? "")).digest();
  return crypto.timingSafeEqual(x, y);
};
io.use(async (socket, next) => {
  const { senha, nome, sessao, discordToken } = socket.handshake.auth || {};
  const ip = clientIp(socket);
  const fail = authFails.get(ip);
  if (fail?.until && fail.until > Date.now()) return next(new Error("tentativas"));
  let s = sessao ? db.sessions[sessao] : null;
  if (sessao && !s) return next(new Error("sessao"));
  if (discordToken) {
    s = await discordUserFromToken(String(discordToken)).catch(() => null);
    if (!s) return next(new Error("discord"));
  }
  // a dona entra sem a senha do servidor: o app dela manda a chave secreta que so ela tem (a mesma que a faz dona)
  const { chave: chaveDona } = socket.handshake.auth || {};
  const ehDona = !!db.ownerUid && !!chaveDona && String(chaveDona).length >= 16
    && "u:" + crypto.createHash("sha256").update(String(chaveDona)).digest("hex").slice(0, 20) === db.ownerUid;
  // amigo da lista de permitidos entra so com o Discord; os demais tambem precisam da senha
  if (config.senha && !ehDona && !(s && s.trusted) && !sameSecret(senha, config.senha)) {
    const f = authFails.get(ip) && Date.now() - authFails.get(ip).first < 10 * 60e3 ? authFails.get(ip) : { n: 0, first: Date.now() };
    f.n++;
    if (f.n >= 8) f.until = Date.now() + 15 * 60e3;
    authFails.set(ip, f);
    return next(new Error("senha"));
  }
  authFails.delete(ip);
  if (!s && !clean(nome, 32)) return next(new Error("nome"));
  socket.data.session = s;
  const { chave } = socket.handshake.auth || {};
  const uidTry = s ? "d:" + s.discordId : chave && String(chave).length >= 16 ? "u:" + crypto.createHash("sha256").update(String(chave)).digest("hex").slice(0, 20) : "n:" + clean(nome, 32);
  if (db.bans[uidTry]) return next(new Error("banido"));
  next();
});

io.on("connection", (socket) => {
  const { nome, cor, chave } = socket.handshake.auth;
  const s = socket.data.session;
  // identidade fixa: conta do Discord, ou uma chave secreta guardada no app/navegador de cada um
  const uid = s
    ? "d:" + s.discordId
    : chave && String(chave).length >= 16
      ? "u:" + crypto.createHash("sha256").update(String(chave)).digest("hex").slice(0, 20)
      : "n:" + clean(nome, 32);
  const saved = db.profiles[uid] || {};
  const me = {
    id: socket.id,
    uid,
    name: db.nicks[uid] || saved.baseName || saved.name || (s ? s.name : clean(nome, 32)),
    baseName: saved.baseName || saved.name || (s ? s.name : clean(nome, 32)),
    color: cleanColor(saved.color || cor),
    avatar: saved.avatar || (s ? s.avatar : null),
    style: saved.style || null,
    banner: saved.banner || null,
    perfil: saved.perfil || null,
    discord: s ? s.username : null,
    // status como na Steam: online, ausente ou invisivel (aparece offline para os outros)
    status: ["online", "away", "invisible"].includes(socket.handshake.auth?.status) ? socket.handshake.auth.status : "online",
    // identidade publica no Lobby central (conversas privadas fora dos servidores): so o app tem a chave dela
    guid: /^g:[0-9a-f]{20}$/.test(String(socket.handshake.auth?.guid || "")) ? socket.handshake.auth.guid : saved.guid || null,
  };
  // dona do servidor: quem abre pelo proprio PC (nao veio pelo tunel)
  const h = socket.handshake;
  // no VPS (endereco fixo) todo mundo chega pelo Caddy, que esta na mesma maquina: ninguem "abre pelo proprio PC";
  // a dona continua dona pela identidade dela (db.ownerUid)
  const fromThisPc = !process.env.PUBLIC_URL && !h.headers["cf-connecting-ip"] && /^(::1|127\.0\.0\.1|::ffff:127\.0\.0\.1)$/.test(h.address);
  const local = fromThisPc && !opts.standIn; // servidor substituto: quem segura nao vira dono
  if (local && !db.ownerUid) { db.ownerUid = uid; saveDb(); }
  me.owner = local || uid === db.ownerUid;
  me.host = fromThisPc; // o servidor roda no PC dessa pessoa (dono ou substituto)
  online.set(socket.id, me);
  const publicProfile = () => ({ name: me.name, baseName: me.baseName, color: me.color, avatar: me.avatar, style: me.style || null, banner: me.banner || null, perfil: me.perfil || null, guid: me.guid || null });
  if (!db.profiles[uid]) { db.profiles[uid] = publicProfile(); saveDb(); }
  else if (me.guid && db.profiles[uid].guid !== me.guid) { db.profiles[uid].guid = me.guid; saveDb(); }
  // "membro desde": a primeira mensagem dessa pessoa (ou hoje, para quem chegou agora)
  if (!db.profiles[uid].desde) {
    let first = Date.now();
    for (const list of Object.values(db.messages || {})) for (const m of list) if (m.authorKey === uid && m.at < first) first = m.at;
    db.profiles[uid].desde = first;
    saveDb();
  }

  socket.emit("init", {
    serverName: config.nomeDoServidor || "Lobby",
    serverIcon: db.serverIcon || null,
    serverBanner: db.serverBanner || null,
    me,
    channels: chansFor(uid),
    categories: catsFor(uid),
    bridge: bridgeStatus(),
    users: [...online.values()],
    profiles: db.profiles,
    roles: rolesPayload(),
    sounds: db.sounds,
    emojis: db.emojis,
    voice: voiceFor(uid),
    stickers: db.stickers,
    events: db.events,
    steamChannel: db.steam.channel || null,
    thumbs: Object.fromEntries([...screenThumbs.entries()].map(([k, x]) => [k, x.url])),
    unread: unreadFor(uid),
    lido: Object.fromEntries(Object.entries(db.chRead).filter(([, r]) => uid in r).map(([c, r]) => [c, r[uid]])),
  });
  socket.broadcast.emit("users", [...online.values()]);

  // ---------- cargos ----------
  const can = (p) => hasPerm(uid, p, me.owner);
  const canManage = () => can("admin");
  const rolesChanged = () => { saveDb(); io.emit("roles", rolesPayload()); emitChannels(); emitVoice(); };
  const cleanRole = (r = {}) => ({
    name: clean(r.name, 32) || "novo cargo",
    color: /^#[0-9a-f]{6}$/i.test(r.color || "") ? r.color : null,
    admin: !!(r.admin || r.perms?.admin),
    hoist: !!r.hoist,
    perms: Object.fromEntries(PERMS.map((p) => [p, !!(r.perms?.[p] || (p === "admin" && r.admin))])),
  });
  socket.on("server-icon", (dataUrl, ack) => {
    const reply = (x) => typeof ack === "function" && ack(x);
    if (!can("manageServer")) return reply({ ok: false, erro: "Você não tem permissão para trocar a foto do servidor." });
    if (dataUrl === null) db.serverIcon = null;
    else {
      const url = saveImage(dataUrl, 6 * 1024 * 1024, MAX_GIF_BYTES);
      if (!url) return reply({ ok: false, erro: "Imagem inválida ou grande demais (GIF até 15 MB)." });
      db.serverIcon = url;
    }
    saveDb();
    io.emit("server", serverInfo());
    reply({ ok: true });
  });

  const roleBelowMe = (id) => me.owner || isOwner(uid) || db.roles.findIndex((r) => r.id === id) > topPos(uid);
  socket.on("role-create", (data, ack) => {
    if (!can("manageRoles")) return;
    const role = { id: crypto.randomBytes(6).toString("hex"), ...cleanRole(data) };
    db.roles.push(role);
    rolesChanged();
    typeof ack === "function" && ack(role);
  });
  socket.on("role-update", ({ id, ...data } = {}) => {
    const i = db.roles.findIndex((r) => r.id === id);
    if (!can("manageRoles") || i < 0 || !roleBelowMe(id)) return;
    db.roles[i] = { id, ...cleanRole({ ...db.roles[i], ...data, perms: { ...(db.roles[i].perms || {}), ...(data.perms || {}) } }) };
    rolesChanged();
  });
  socket.on("role-delete", (id) => {
    if (!can("manageRoles") || !roleBelowMe(id)) return;
    db.roles = db.roles.filter((r) => r.id !== id);
    for (const k of Object.keys(db.memberRoles)) db.memberRoles[k] = db.memberRoles[k].filter((x) => x !== id);
    // canal que so esse cargo via: some dele (se nao sobrar nenhum cargo, o canal volta a ser de todos)
    for (const o of [...db.channels, ...db.categories]) {
      if (!o.perms) continue;
      delete o.perms["r:" + id];
      if (o.perms["@all"]?.ver === -1 && !Object.values(o.perms).some((x) => x.ver === 1)) { delete o.perms["@all"].ver; if (!Object.keys(o.perms["@all"]).length) delete o.perms["@all"]; }
      if (!Object.keys(o.perms).length) delete o.perms;
    }
    rolesChanged();
  });
  socket.on("role-move", ({ id, dir } = {}) => {
    const i = db.roles.findIndex((r) => r.id === id);
    const j = i + (dir < 0 ? -1 : 1);
    if (!can("manageRoles") || i < 0 || j < 0 || j >= db.roles.length || !roleBelowMe(db.roles[i].id) || !roleBelowMe(db.roles[j].id)) return;
    [db.roles[i], db.roles[j]] = [db.roles[j], db.roles[i]];
    rolesChanged();
  });
  socket.on("member-role", ({ uid: target, roleId, on } = {}) => {
    if (!can("manageRoles") || !db.roles.some((r) => r.id === roleId) || !db.profiles[target] || !roleBelowMe(roleId)) return;
    if (target !== uid && !canActOn(uid, target, me.owner)) return;
    const set = new Set(db.memberRoles[target] || []);
    on ? set.add(roleId) : set.delete(roleId);
    db.memberRoles[target] = [...set];
    rolesChanged();
  });

  // mudar apelido, cor e foto (PNG/JPG/WEBP ou GIF animado)
  socket.on("profile", ({ name, color, avatar, avatarPoster, style, banner, perfil } = {}, ack) => {
    if (perfil !== undefined) me.perfil = cleanPerfil(perfil, me.perfil);
    if (banner === null) me.banner = null;
    else if (typeof banner === "string" && banner.startsWith("data:")) {
      const url = saveImage(banner, 8 * 1024 * 1024, MAX_GIF_BYTES);
      if (url) me.banner = url;
    }
    const n = clean(name, 32);
    if (n) { me.baseName = n; me.name = db.nicks[uid] || n; }
    if (color) me.color = cleanColor(color);
    if (style !== undefined) me.style = cleanStyle(style);
    if (avatar === null) me.avatar = s ? s.avatar : null;
    else if (typeof avatar === "string" && avatar.startsWith("data:")) {
      const url = avatar.startsWith("data:video/") ? saveVideoAvatar(avatar, avatarPoster) : saveImage(avatar, 6 * 1024 * 1024, MAX_GIF_BYTES);
      if (url) me.avatar = url;
    }
    db.profiles[uid] = { ...(db.profiles[uid] || {}), ...publicProfile() };
    saveDb();
    io.emit("profile", { uid, ...publicProfile() });
    io.emit("users", [...online.values()]);
    emitVoice();
    typeof ack === "function" && ack({ ok: true, me });
  });

  // ---------- KittyBot ----------
  function kittySay(channelId, text, extra = {}) {
    // resposta do bot: aparece para todo mundo no canal, mas nao fica salva
    // extra.np = sala de voz: o app mostra o cartao da vitrola (musica + fila) no lugar do texto
    emitChan("message", channelId, {
      id: "kitty-" + crypto.randomUUID(), channelId, authorKey: KITTY.uid, author: KITTY.name, avatar: KITTY.avatar,
      color: KITTY.color, text, at: Date.now(), bot: true, ephemeral: true, ...extra,
    });
  }
  // bot Ofertas: responde no canal onde pediram (some ao recarregar, como a KittyBot)
  function ofertasSay(channelId, text) {
    emitChan("message", channelId, { id: "ofertas-" + crypto.randomUUID(), channelId, authorKey: OFERTAS.uid, author: OFERTAS.name, avatar: OFERTAS.avatar, color: OFERTAS.color, text, at: Date.now(), bot: true, ephemeral: true });
  }
  async function ofertasCommand(channelId, cmd, arg) {
    const say = (t) => ofertasSay(channelId, t);
    if (cmd === "desejos" || (cmd === "quero" && !arg)) {
      const list = Object.values(db.steam.wish).filter((w) => w.uids?.length);
      if (!list.length) return say("A lista de desejos do grupo está vazia. Escreva ?quero e o nome do jogo (ex.: ?quero Elden Ring) que eu aviso quando entrar em promoção.");
      return say("Lista de desejos do grupo: " + list.map((w) => `${w.name} (${w.uids.map(profName).join(", ")})`).join(" · "));
    }
    if (!arg) return say("Escreva o nome do jogo, ex.: ?naoquero Elden Ring");
    const g = await steamLookup(arg).catch(() => null);
    if (!g?.appid) return say(`Não achei "${clean(arg, 60)}" na Steam. Confere o nome?`);
    const w = (db.steam.wish[g.appid] ||= { name: g.name, uids: [] });
    if (cmd === "naoquero") {
      w.uids = w.uids.filter((u) => u !== uid);
      if (!w.uids.length) delete db.steam.wish[g.appid];
      saveDb();
      return say(`Tirei ${g.name} da sua lista.`);
    }
    if (!w.uids.includes(uid)) w.uids.push(uid);
    saveDb();
    say(db.steam.channel ? `Anotado, ${me.name}! Aviso você quando ${g.name} entrar em promoção.` : `Anotado, ${me.name}! Para eu avisar, a dona precisa escolher o canal das promoções nas configurações do servidor.`);
    // ja esta em promocao agora: avisa na hora
    await steamSales([[g.appid, g.name]]).catch(() => 0);
  }
  async function kittyCommand(body, say, djCh = null, replyTo = null) {
    const [cmd0, ...rest] = body.slice(1).split(/\s+/);
    const cmd = cmd0.toLowerCase();
    const arg = rest.join(" ").trim();
    // quem esta numa chamada: a KittyBot sempre entra e toca nessa chamada (mesmo pedindo pelo chat ou pela Sala do DJ)
    const inCall = voice.get(socket.id);
    const v = inCall || (djCh ? { channelId: djCh } : null);
    const dj = !inCall && !!djCh;
    if (["ajuda", "help", "kitty"].includes(cmd)) {
      if (dj) return say("Esta é a Sala do DJ. Envie um link do YouTube, SoundCloud, Spotify ou .mp3 e a KittyBot toca para quem estiver neste chat.\nNo player acima: pausar (quem pediu), pular (votação) e o seu volume.");
      return say("KittyBot é a DJ do servidor. Entre em uma sala de voz e use:\n/tocar <link> — toca ou põe na fila (YouTube, SoundCloud, .mp3 e Spotify: música, playlist ou álbum)\n/pular · /pausar · /continuar · /parar · /fila\nVocê também pode escrever: @KittyBot tocar <link>");
    }
    // pediu pelo chat sem estar numa sala: vou para a sala onde a galera esta (a mais cheia)
    let ch = v?.channelId;
    if (!ch) {
      const count = {};
      for (const x of voice.values()) count[x.channelId] = (count[x.channelId] || 0) + 1;
      ch = Object.entries(count).sort((a, b) => b[1] - a[1])[0]?.[0];
      const asksToPlay = ["tocar", "play", "p"].includes(cmd);
      if (!ch) return say(asksToPlay ? `🐱 ${me.name}, ninguém está em uma sala de voz agora. Entre em uma e a KittyBot entra junto.` : "Nada está tocando.");
    }
    const m = music.get(ch) || { queue: [], current: null, startedAt: 0, pausedAt: null };
    music.set(ch, m);
    const chName = db.channels.find((c) => c.id === ch)?.name || "sala";
    if (["tocar", "play", "p"].includes(cmd)) {
      if (!arg) return say("Envie o link junto: /tocar https://youtu.be/...");
      const link = parseMusicLink(arg);
      if (!link) return say("Isso não parece um link. Use um link do YouTube, SoundCloud ou de um arquivo .mp3.");
      if (link.kind === "spotify") {
        const sp = parseSpotify(link.url);
        if (!sp) return say("Este link do Spotify não é válido. Envie o link de uma música, playlist ou álbum.");
        let items = [], label = "", listOwner = "", listCover = "";
        try {
          if (sp.type === "track") { items = [await spotifyTrack(sp.id, me.name)]; }
          else {
            const list = await spotifyList(sp.type, sp.id, me.name);
            items = list.items;
            label = list.name;
            listOwner = list.owner || "";
            listCover = list.cover || "";
          }
        } catch (e) { return say(spotifyErr(e)); }
        if (!items.length) return say("Esta playlist está vazia ou só tem músicas locais.");
        items.forEach((x) => { x.byUid = uid; x.id ||= crypto.randomUUID(); });
        // playlist/album: as faixas sabem de onde vieram (card da Sala do DJ: "PLAYLIST X · FAIXA 1 DE 14", fila como um item so)
        const plInfo = sp.type === "track" ? null : { key: crypto.randomUUID(), name: label, owner: listOwner, cover: listCover, total: items.length, type: sp.type };
        if (plInfo) items.forEach((x, i) => { x.pl = { ...plInfo, n: i + 1 }; });
        const plDur = items.reduce((a, x) => a + (x.durationMs || 0), 0);
        const plReply = (txt) => ({ djReply: { to: replyTo, ok: true, txt, pl: { name: label, owner: listOwner, cover: listCover, count: items.length, durMs: plDur, type: sp.type } } });
        const busy = !!(m.current || m.loading);
        if (!busy) {
          const first = items.shift();
          m.queue.push(...items);
          if (dj) say(sp.type === "track" ? `Tocando agora: **${first.title}**${first.author ? " — " + first.author : ""}` : `Tocando agora: **${first.title}**. Mais ${items.length} músicas de **${label}** na fila`,
            sp.type === "track" ? { djReply: { to: replyTo, ok: true, txt: "Tocando agora", title: first.title } } : plReply(items.length ? `a 1ª já está tocando, mais ${items.length} na fila` : "tocando agora"));
          else say(sp.type === "track"
            ? `Buscando no YouTube para tocar em ${chName}: **${first.title}**${first.author ? " — " + first.author : ""} (do Spotify, pedido por ${me.name})`
            : `📃 **${label}**: ${items.length + 1} músicas na fila (do Spotify, pedido por ${me.name}). Começando por **${first.title}**!`, { np: ch, npTitle: first.title, npAuthor: first.author || "" });
          startItem(ch, first);
        } else {
          const from = m.queue.length + 2; // posicao contando a que esta tocando (#1)
          m.queue.push(...items);
          if (dj) say(sp.type === "track" ? `🎶 **${items[0].title}**${items[0].author ? " — " + items[0].author : ""} · na fila (#${from})` : `📃 **${label}**: ${items.length} músicas na fila`,
            sp.type === "track" ? { djReply: { to: replyTo, ok: true, txt: `Na fila (#${from})`, title: items[0].title } } : plReply(items.length > 1 ? `entraram na fila (#${from} a #${from + items.length - 1})` : `entrou na fila (#${from})`));
          else say(sp.type === "track" ? `Na fila (#${m.queue.length}): **${items[0].title}** — do Spotify, pedido por ${me.name}` : `📃 **${label}**: +${items.length} músicas na fila (do Spotify, pedido por ${me.name})`, { np: ch, npTitle: items[0].title, npAuthor: items[0].author || "", npQueued: true });
          broadcastMusic(ch);
        }
        return;
      }
      if (link.kind === "unknown") return say("Este site não é compatível. Funciona com YouTube, SoundCloud e links diretos de áudio (.mp3, .ogg, .wav...).");
      const info = await musicTitle(link);
      const item = { id: crypto.randomUUID(), ...link, ...info, by: me.name, byUid: uid };
      if (!m.current && !m.loading) {
        // Sala do DJ: a resposta curta sai antes do card (a ordem no chat fica pedido -> resposta -> card)
        if (dj) say(`Tocando agora: **${item.title}**${item.author ? " — " + item.author : ""}`, { djReply: { to: replyTo, ok: true, txt: "Tocando agora", title: item.title } });
        startItem(ch, item);
        if (!dj) say(`Tocando agora em ${chName}: **${item.title}**${item.author ? " — " + item.author : ""} (pedido por ${me.name})`, { np: ch, npTitle: item.title, npAuthor: item.author || "" });
      } else {
        m.queue.push(item);
        const pos = m.queue.length + 1;
        say(dj ? `🎶 **${item.title}**${item.author ? " — " + item.author : ""} · na fila (#${pos})` : `Na fila (#${m.queue.length}): **${item.title}** — pedido por ${me.name}`,
          dj ? { djReply: { to: replyTo, ok: true, txt: `Na fila (#${pos})`, title: item.title } } : { np: ch, npTitle: item.title, npAuthor: item.author || "", npQueued: true });
        broadcastMusic(ch);
      }
      return;
    }
    if (!m.current) return say("Nada está tocando. Use /tocar <link>.");
    if (["pular", "skip"].includes(cmd)) {
      if (dj) return djSkip(ch, say);
      say(`⏭ ${me.name} pulou **${m.current.title}**`); return nextItem(ch, true);
    }
    if (dj && ["pausar", "pause", "continuar", "resume"].includes(cmd) && m.current.byUid !== uid) return say(`Só quem pediu a música (${m.current.by}) pode pausar.`);
    if (dj && ["parar", "stop"].includes(cmd) && !can("manageServer")) return say("Na Sala do DJ, só quem gerencia o servidor pode parar a música. Para pular, vote no botão de pular no player.");
    if (["pausar", "pause"].includes(cmd)) {
      if (m.pausedAt) return say("A música já está pausada. Use /continuar para retomar.");
      m.pausedAt = Date.now(); broadcastMusic(ch); return say(`⏸ Pausado por ${me.name}`);
    }
    if (["continuar", "resume"].includes(cmd)) {
      if (!m.pausedAt) return say("A música já está tocando.");
      m.startedAt += Date.now() - m.pausedAt; m.pausedAt = null; broadcastMusic(ch); return say(`▶ ${me.name} voltou a música`);
    }
    if (["parar", "stop"].includes(cmd)) { stopMusic(ch); return say(`⏹ ${me.name} parou a música.`); }
    if (["fila", "queue"].includes(cmd)) {
      const lines = [`Tocando agora: **${m.current.title}** (${m.current.by})`, ...m.queue.slice(0, 10).map((x, i) => `${i + 1}. ${x.title} (${x.by})`)];
      if (!m.queue.length) lines.push("A fila está vazia. /tocar <link> para adicionar.");
      return say(lines.join("\n"));
    }
  }
  // votar para pular (Sala do DJ): quem pediu pula na hora; os outros votam (metade de quem esta ouvindo)
  function djSkip(ch, say) {
    const m = music.get(ch);
    if (!m?.current) return say?.("Nada está tocando.");
    if (m.current.byUid === uid) { musicNotice(ch, `⏭ ${me.name} pulou a própria música`); return nextItem(ch); }
    m.votes ||= new Set();
    if (m.votes.has(uid)) m.votes.delete(uid); else m.votes.add(uid); // clicar de novo tira o voto
    const need = djNeed(ch);
    if (m.votes.size >= need) { musicNotice(ch, `A música foi pulada por votação: **${m.current.title}**`); return nextItem(ch); }
    broadcastMusic(ch);
  }
  // app desktop: pode segurar o servidor se o dono sair
  socket.on("can-host", () => {
    if (fromThisPc) return; // quem esta hospedando agora nao entra na fila
    // servidor no VPS (ligado 24 h): ninguem vira substituto nem guarda copia do servidor no PC
    if (process.env.PUBLIC_URL) return;
    hostable.set(socket.id, { uid, name: me.name, at: hostable.get(socket.id)?.at || Date.now() });
    broadcastSuccession();
  });
  socket.on("backup-token", (ack) => {
    if (typeof ack !== "function" || !hostable.has(socket.id)) return;
    const token = crypto.randomBytes(18).toString("hex");
    backupTokens.set(token, Date.now() + 10 * 60 * 1000);
    for (const [k, v] of backupTokens) if (v < Date.now()) backupTokens.delete(k);
    ack(token);
  });
  socket.emit("succession", successionList());

  socket.on("dj-watch", (ch) => {
    const before = djWatch.get(socket.id)?.ch;
    if (ch && isDj(ch)) djWatch.set(socket.id, { ch, uid }); else djWatch.delete(socket.id);
    for (const c of new Set([before, ch])) if (c && music.has(c)) broadcastMusic(c); // muda quantos votos precisa
    if (ch && isDj(ch)) socket.emit("music", musicPayload(ch));
  });
  // botoes pausar/pular do card de vinil (04-12-2026): valem na Sala do DJ e tambem na musica de uma sala de voz (card no
  // canal onde pediram; antes o servidor ignorava = botoes mortos). Quem pausa, volta ou pula: a KittyBot avisa no canal.
  // Sala de voz: pula quem esta na sala (igual o /pular); pausa so quem pediu (igual o card mostra).
  const cardCan = (ch) => (isDj(ch) ? djWatch.get(socket.id)?.ch === ch : music.has(ch) && (voice.get(socket.id)?.channelId === ch || music.get(ch)?.current?.byUid === uid));
  const cardSay = (ch, from, text) => {
    if (isDj(ch)) return musicNotice(ch, text);
    const t = typeof from === "string" ? chById(from) : null;
    if (t && t.type === "text" && !t.dj && canSeeCh(uid, t)) emitChan("message", t.id, { id: "kitty-" + crypto.randomUUID(), channelId: t.id, authorKey: KITTY.uid, author: KITTY.name,
      avatar: KITTY.avatar, color: KITTY.color, text, at: Date.now(), bot: true, ephemeral: true });
    io.to("voice:" + ch).emit("music-toast", text);
  };
  socket.on("dj-skip", ({ channelId, from } = {}) => {
    if (!cardCan(channelId)) return;
    if (isDj(channelId)) return djSkip(channelId);
    const m = music.get(channelId);
    if (!m?.current) return;
    cardSay(channelId, from, `⏭ ${me.name} pulou **${m.current.title}**`);
    nextItem(channelId);
  });
  socket.on("dj-pause", ({ channelId, from } = {}) => {
    const m = music.get(channelId);
    if (!(isDj(channelId) || cardCan(channelId)) || !m?.current || m.current.byUid !== uid) return;
    if (m.pausedAt) { m.startedAt += Date.now() - m.pausedAt; m.pausedAt = null; } else m.pausedAt = Date.now();
    broadcastMusic(channelId);
    cardSay(channelId, from, m.pausedAt ? `⏸ ${me.name} pausou **${m.current.title}**` : `▶ ${me.name} voltou **${m.current.title}**`);
  });


  socket.on("music-cmd", async ({ text } = {}, ack) => {
    // comandos pelos botoes do player (mesmas regras do chat); a resposta vai como aviso para quem clicou
    const msgs = [];
    await kittyCommand(clean(text, 600), (t) => msgs.push(t));
    typeof ack === "function" && ack({ msgs });
    const v = voice.get(socket.id);
    if (v && msgs.length) io.to("voice:" + v.channelId).emit("music-toast", msgs[msgs.length - 1]);
  });
  socket.on("music-ended", ({ channelId, itemId, error } = {}) => {
    const m = music.get(channelId);
    if (!m?.current || m.current.id !== itemId) return; // outra pessoa ja avisou
    if (error) musicNotice(channelId, `Não foi possível tocar **${m.current.title}** (o dono não deixa tocar fora do site). Pulando...`);
    nextItem(channelId, true);
  });

  socket.on("history", async (channelId, ack) => {
    if (typeof ack !== "function") return;
    if (toDiscordId(channelId)) {
      if (!bridge) return ack([]);
      try { ack(await bridge.history(channelId)); } catch (e) { log("Discord historico: " + e.message); ack([]); }
      return;
    }
    if (isDm(channelId) && !dmMine(channelId)) return ack([]);
    if (!isDm(channelId) && !canSeeCh(uid, chById(channelId))) return ack([]);
    if (isDm(channelId)) socket.emit("dm-read-all", { channelId, read: db.dmRead[channelId] || {} });
    const list = (db.messages[channelId] || []).slice(-150);
    const dm = isDj(channelId) && music.get(channelId);
    ack(dm?.current ? [...list, djCardMsg(channelId, dm.current, dm.cardAt || dm.startedAt)] : list);
  });

  // ---------- conversas privadas, reacoes, edicao, fixadas, busca ----------
  // conversa privada: canal "dm:<uid>|<uid>" que so as duas pessoas recebem
  const isDm = (id) => typeof id === "string" && id.startsWith("dm:");
  const dmPair = (id) => String(id).slice(3).split("|");
  const dmMine = (id) => { const p = dmPair(id); return p.length === 2 && p.includes(uid) && p[0] < p[1]; };
  const dmId = (other) => "dm:" + [uid, other].sort().join("|");
  // manda um evento de mensagem: no canal vai para todos; na conversa privada so para as duas pessoas
  const emitMsg = (ev, channelId, data) => emitChan(ev, channelId, data);
  const dmList = () => Object.entries(db.messages || {}).filter(([id, l]) => isDm(id) && dmMine(id) && l.length)
    .map(([id, l]) => ({ id, uid: dmPair(id).find((x) => x !== uid) || uid, at: l[l.length - 1].at }));
  socket.emit("dms", dmList());
  // quem foi mencionado no texto (@nome)
  const mentionsIn = (text) => {
    const low = " " + String(text || "").toLowerCase();
    if (!low.includes("@")) return undefined;
    const out = [];
    for (const [puid, p] of Object.entries(db.profiles || {})) {
      const names = [db.nicks[puid], p.name, p.baseName].filter(Boolean).map((n) => String(n).toLowerCase());
      if (names.some((n) => { let i = low.indexOf("@" + n); while (i >= 0) { const nx = low[i + n.length + 1] || " "; if (!/[\p{L}\p{N}_]/u.test(nx)) return true; i = low.indexOf("@" + n, i + 1); } return false; })) out.push(puid);
      if (out.length >= 30) break;
    }
    if (/@(todos|everyone|here)\b/.test(low)) out.push("*");
    return out.length ? out : undefined;
  };
  // mensagem local (nao vale nos canais que sao do Discord) que esta pessoa pode ver
  const localMsg = (channelId, id) => {
    if (toDiscordId(channelId)) return null;
    if (isDm(channelId) ? !dmMine(channelId) : !chById(channelId) || !canSeeCh(uid, chById(channelId))) return null;
    return (db.messages[channelId] || []).find((m) => m.id === id) || null;
  };
  const addPreview = (msg) => {
    const link = !msg.image && !msg.media && (String(msg.text || "").match(/https?:\/\/[^\s<]+/) || [])[0];
    if (!link) { if (msg.preview) delete msg.preview; return; }
    linkPreview(link).then((pv) => {
      if (!pv || !(db.messages[msg.channelId] || []).includes(msg)) return;
      msg.preview = pv; saveDb(); emitMsg("message-updated", msg.channelId, msg);
    }).catch(() => {});
  };
  socket.on("react", ({ channelId, id, emoji } = {}) => {
    const m = localMsg(channelId, id);
    const e = String(emoji || "").trim();
    const isEmoji = /^:[a-z0-9_]{2,32}:$/.test(e) || ([...e].length <= 8 && /\p{Extended_Pictographic}|\p{Regional_Indicator}/u.test(e) && !/[\p{L}\p{N}]/u.test(e.replace(/[\u{1F3FB}-\u{1F3FF}\u{FE0F}\u{200D}]/gu, "")));
    if (!m || !e || e.length > 40 || /[\s<>]/.test(e) || !isEmoji) return;
    if (!isDm(channelId) && !chAllowed(uid, chById(channelId), "reagir")) return;
    const r = (m.reactions ||= {});
    const who = (r[e] ||= []);
    const i = who.indexOf(uid);
    if (i >= 0) who.splice(i, 1);
    else { if (!who.length && Object.keys(r).length > 20) { delete r[e]; return; } who.push(uid); }
    if (!who.length) delete r[e];
    if (!Object.keys(r).length) delete m.reactions;
    saveDb();
    emitMsg("message-updated", channelId, m);
  });
  socket.on("edit-message", ({ channelId, id, text } = {}, ack) => {
    const reply = (r) => typeof ack === "function" && ack(r);
    const m = localMsg(channelId, id);
    const body = clean(text, 4000);
    if (!m || m.authorKey !== uid || m.bot) return reply({ ok: false });
    if (!body && !m.image && !m.media) return reply({ ok: false, erro: "A mensagem não pode ficar vazia." });
    if (body === m.text) return reply({ ok: true });
    m.text = body; m.edited = true; m.mentions = mentionsIn(body);
    if (!m.mentions) delete m.mentions;
    delete m.preview;
    saveDb();
    emitMsg("message-updated", channelId, m);
    addPreview(m);
    reply({ ok: true });
  });
  socket.on("pin-message", ({ channelId, id } = {}, ack) => {
    const reply = (r) => typeof ack === "function" && ack(r);
    const m = localMsg(channelId, id);
    if (!m) return reply({ ok: false });
    if (!m.pinned && (db.messages[channelId] || []).filter((x) => x.pinned).length >= 50) return reply({ ok: false, erro: "Este canal já tem 50 mensagens fixadas. Tire alguma antes." });
    if (m.pinned) delete m.pinned; else m.pinned = { by: me.name, at: Date.now() };
    saveDb();
    emitMsg("message-updated", channelId, m);
    reply({ ok: true, pinned: !!m.pinned });
  });
  socket.on("vote", ({ channelId, id, i } = {}) => {
    const m = localMsg(channelId, id);
    const opt = m?.poll?.options?.[i];
    if (!opt || m.poll.closed) return;
    const had = opt.votes.includes(uid);
    if (!m.poll.multi) for (const o of m.poll.options) o.votes = o.votes.filter((x) => x !== uid);
    else if (had) opt.votes = opt.votes.filter((x) => x !== uid);
    if (!had) opt.votes.push(uid);
    saveDb();
    emitMsg("message-updated", channelId, m);
  });
  socket.on("poll-close", ({ channelId, id } = {}) => {
    const m = localMsg(channelId, id);
    if (!m?.poll || (m.authorKey !== uid && !can("manageChannels"))) return;
    m.poll.closed = !m.poll.closed;
    saveDb();
    emitMsg("message-updated", channelId, m);
  });
  // "visto": ate onde eu ja li a conversa privada (so a outra pessoa recebe)
  socket.on("read", ({ channelId, at } = {}) => {
    if (!isDm(channelId) || !dmMine(channelId)) return;
    const t = Math.min(Number(at) || 0, Date.now());
    const r = (db.dmRead[channelId] ||= {});
    if (!(t > (r[uid] || 0))) return;
    r[uid] = t;
    saveDb();
    emitChan("dm-read", channelId, { channelId, uid, at: t });
  });
  // nao lidas dos canais (beta-ui item 5): li ate aqui; force = "marcar como nao lida" (volta para tras).
  // As outras janelas da mesma pessoa ficam sabendo na hora.
  socket.on("ch-read", ({ channelId, at, force } = {}) => {
    if (!setChRead(uid, channelId, at, !!force)) return;
    for (const [sid, u] of online) if (u.uid === uid && sid !== socket.id) io.to(sid).emit("ch-read", { channelId, at: db.chRead[channelId][uid] });
  });
  // eventos (como os do Discord): criar, confirmar presenca e apagar
  const pruneEvents = () => { db.events = (db.events || []).filter((e) => e.at > Date.now() - 6 * 3600e3); };
  socket.on("event-create", ({ title, desc, at } = {}, ack) => {
    const reply = (x) => typeof ack === "function" && ack(x);
    const t = clean(title, 80), when = Number(at);
    if (!t) return reply({ ok: false, erro: "Dê um nome para o evento." });
    if (!when || when < Date.now() - 60e3 || when > Date.now() + 400 * 864e5) return reply({ ok: false, erro: "Escolha uma data e hora no futuro." });
    pruneEvents();
    if (db.events.length >= 40) return reply({ ok: false, erro: "Já tem eventos demais marcados. Apague algum antes." });
    db.events.push({ id: crypto.randomBytes(6).toString("hex"), title: t, desc: clean(desc, 300), at: when, by: uid, going: [uid] });
    saveDb();
    io.emit("events", db.events);
    reply({ ok: true });
  });
  socket.on("event-rsvp", (id) => {
    const ev = (db.events || []).find((e) => e.id === id);
    if (!ev) return;
    ev.going = (ev.going || []).includes(uid) ? ev.going.filter((x) => x !== uid) : [...(ev.going || []), uid];
    saveDb();
    io.emit("events", db.events);
  });
  socket.on("event-delete", (id) => {
    const i = (db.events || []).findIndex((e) => e.id === id);
    if (i < 0 || (db.events[i].by !== uid && !can("manageServer"))) return;
    db.events.splice(i, 1);
    saveDb();
    io.emit("events", db.events);
  });
  socket.on("sticker-add", ({ name, data } = {}, ack) => {
    const reply = (x) => typeof ack === "function" && ack(x);
    const n = clean(name, 32) || "figurinha";
    if (db.stickers.length >= 120) return reply({ ok: false, erro: "O servidor já tem 120 figurinhas. Apague alguma antes." });
    const url = saveImage(data, 3 * 1024 * 1024, 6 * 1024 * 1024);
    if (!url) return reply({ ok: false, erro: "Imagem inválida ou grande demais (até 3 MB, GIF até 6 MB)." });
    if (db.stickers.some((x) => x.url === url)) return reply({ ok: false, erro: "Essa figurinha já existe no servidor." });
    db.stickers.push({ id: crypto.randomBytes(6).toString("hex"), name: n, url, by: uid });
    saveDb();
    io.emit("stickers", db.stickers);
    reply({ ok: true });
  });
  socket.on("sticker-delete", (id, ack) => {
    const i = db.stickers.findIndex((x) => x.id === id);
    if (i < 0 || (db.stickers[i].by !== uid && !can("manageServer"))) return typeof ack === "function" && ack({ ok: false });
    db.stickers.splice(i, 1);
    saveDb();
    io.emit("stickers", db.stickers);
    typeof ack === "function" && ack({ ok: true });
  });
  socket.on("pins", (channelId, ack) => {
    if (typeof ack !== "function") return;
    if (toDiscordId(channelId) || (isDm(channelId) ? !dmMine(channelId) : !canSeeCh(uid, chById(channelId)))) return ack([]);
    ack((db.messages[channelId] || []).filter((m) => m.pinned));
  });
  // procurar nas mensagens: canais do servidor + as minhas conversas privadas
  // filtros: from (de: nome), has (tem: link | imagem | video | arquivo), channelId (em: canal)
  socket.on("search", ({ q, channelId, from, has } = {}, ack) => {
    if (typeof ack !== "function") return;
    const term = clean(q, 80).toLowerCase();
    const who = clean(from, 40).toLowerCase();
    const kind = clean(has, 12).toLowerCase();
    if (term.length < 2 && !who && !kind && !channelId) return ack([]);
    const hasKind = (m) => kind === "link" ? /https?:\/\//.test(m.text || "") : kind.startsWith("imag") ? !!m.image : kind.startsWith("vid") ? !!m.video : kind.startsWith("arq") ? !!(m.file || m.image || m.video) : true;
    const ids = channelId ? [channelId] : [...db.channels.map((c) => c.id), ...dmList().map((d) => d.id)];
    const out = [];
    for (const cid of ids) {
      if (isDm(cid) ? !dmMine(cid) : !chById(cid) || !canSeeCh(uid, chById(cid))) continue;
      for (const m of db.messages[cid] || []) {
        if (m.update) continue;
        if (term.length >= 2 && !((m.text || "").toLowerCase().includes(term) || (m.author || "").toLowerCase().includes(term))) continue;
        if (who && !(m.author || "").toLowerCase().includes(who)) continue;
        if (kind && !hasKind(m)) continue;
        out.push(m);
      }
    }
    ack(out.sort((a, b) => b.at - a.at).slice(0, 60));
  });

  socket.on("message", async ({ channelId, text, image, video, replyTo, file, poll, sticker } = {}, ack) => {
    const reply = (r) => typeof ack === "function" && ack(r);
    const to = db.timeouts[uid];
    if (to && to > Date.now()) return reply({ ok: false, erro: `Você está de castigo até ${new Date(to).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })} e não pode enviar mensagens.` });
    const chP = !isDm(channelId) && chById(channelId);
    if (chP && !chAllowed(uid, chP, "enviar")) return reply({ ok: false, erro: "Você não tem permissão para enviar mensagens neste canal." });
    if (chP && (image || video || file) && !chAllowed(uid, chP, "arquivos")) return reply({ ok: false, erro: "Você não tem permissão para enviar arquivos e imagens neste canal." });
    let body = clean(text, 4000);
    const wishCmd = !image && /^\?(quero|naoquero|nãoquero|desejos)\b\s*(.*)$/i.exec(body);
    if (wishCmd) { await ofertasCommand(channelId, wishCmd[1].toLowerCase().replace("ã", "a"), wishCmd[2].trim()); return reply({ ok: true }); }
    // "@KittyBot tocar <link>" / "kitty, tocar <link>" viram o comando "/tocar <link>"
    const called = /^@?kitty(?:bot)?[\s,:!]+(tocar|toca|play|p|pular|pula|skip|pausar|pausa|pause|continuar|continua|resume|parar|para|stop|fila|queue|ajuda|help)\b\s*(.*)$/i.exec(body);
    if (called && !image) {
      const map = { toca: "tocar", pula: "pular", pausa: "pausar", continua: "continuar", para: "parar" };
      body = "/" + (map[called[1].toLowerCase()] || called[1].toLowerCase()) + (called[2] ? " " + called[2] : "");
    } else if (/^@?kitty(?:bot)?[\s,:!]*$/i.test(body) && !image) body = "/ajuda";
    // comandos do KittyBot (/tocar, /pular...): nao viram mensagem, o bot responde
    const djRoom = isDj(channelId);
    if (!image && /^\/(tocar|play|p|pular|skip|pausar|pause|continuar|resume|parar|stop|fila|queue|ajuda|help|kitty)\b/i.test(body)) {
      await kittyCommand(body, (msg, extra) => kittySay(channelId, msg, extra), djRoom ? channelId : null);
      return reply({ ok: true });
    }
    // Sala do DJ: colou um link de musica? a mensagem fica no chat e a KittyBot poe para tocar
    const djLink = djRoom && !image && (body.match(/https?:\/\/\S+/) || [])[0];
    const msgId = crypto.randomUUID();
    if (djLink && parseMusicLink(djLink)?.kind !== "unknown") {
      setTimeout(() => kittyCommand("/tocar " + djLink, (msg, extra) => kittySay(channelId, msg, extra?.djReply ? extra : { ...(extra || {}), djReply: { to: msgId, ok: false } }), channelId, msgId), 60);
    }
    // canal do Discord: vai pelo webhook e fica salvo la (nada fica no seu PC)
    if (toDiscordId(channelId)) {
      if (!bridge || !bridge.channels().some((c) => c.id === channelId)) return reply({ ok: false });
      let file = null;
      if (image) {
        const m = /^data:image\/(png|jpeg|gif|webp);base64,(.+)$/.exec(String(image));
        if (!m) return reply({ ok: false });
        file = { buffer: Buffer.from(m[2], "base64"), name: "imagem." + (m[1] === "jpeg" ? "jpg" : m[1]) };
        if (file.buffer.length > MAX_IMAGE_BYTES) return reply({ ok: false });
      }
      if (!body && !file) return reply({ ok: false });
      try {
        const msg = await bridge.send({ channelId, uid: me.uid, name: me.name, avatarUrl: absoluteUrl(stillAvatar(me.avatar)), text: body, file });
        if (msg) io.emit("message", msg);
        reply({ ok: true });
      } catch (e) {
        log("Discord envio: " + e.message);
        reply({ ok: false, erro: "O Discord recusou a mensagem." });
      }
      return;
    }
    // conversa privada: precisa ser minha e com alguem que existe neste servidor
    const dm = isDm(channelId);
    if (dm && (!dmMine(channelId) || !dmPair(channelId).every((x) => db.profiles[x]))) return reply({ ok: false });
    const ch = dm || db.channels.find((c) => c.id === channelId && (c.type === "text" || (c.type === "voice" && !c.discord)) && canSeeCh(uid, c));
    const img = image ? saveImage(image, MAX_IMAGE_BYTES, MAX_GIF_BYTES) : null;
    const vid = video ? saveVideo(video) : null;
    if (video && !vid) return reply({ ok: false, erro: "Vídeo inválido ou grande demais (MP4 ou WebM de até 25 MB)." });
    const doc = file?.data ? saveFile(file.data, file.name) : null;
    if (file && !doc) return reply({ ok: false, erro: "Arquivo inválido ou grande demais (até 25 MB)." });
    const stk = sticker ? db.stickers.find((x) => x.id === sticker) : null;
    if (sticker && !stk) return reply({ ok: false, erro: "Essa figurinha foi apagada do servidor." });
    // enquete: pergunta + de 2 a 10 opcoes diferentes
    let pl = null;
    if (poll) {
      const q = clean(poll.q, 200);
      const opts = [...new Set((Array.isArray(poll.options) ? poll.options : []).map((o) => clean(o, 80)).filter(Boolean))].slice(0, 10);
      if (!q || opts.length < 2) return reply({ ok: false, erro: "A enquete precisa de uma pergunta e pelo menos 2 opções diferentes." });
      pl = { q, multi: !!poll.multi, options: opts.map((t) => ({ t, votes: [] })) };
    }
    if (!ch || (!body && !img && !vid && !doc && !stk && !pl)) return reply({ ok: false });
    const msg = {
      id: msgId,
      channelId,
      authorId: me.id,
      author: me.name,
      color: me.color,
      avatar: me.avatar,
      authorKey: me.uid,
      text: body,
      image: img,
      at: Date.now(),
    };
    if (vid) { msg.media = [...(img ? [{ url: img }] : []), { url: vid, video: true }]; msg.image = null; }
    if (doc) { msg.media = [...(msg.media || (img ? [{ url: img }] : [])), doc]; msg.image = null; }
    if (stk) { msg.media = [{ url: stk.url, sticker: true, name: stk.name }]; msg.image = null; }
    if (pl) msg.poll = pl;
    let mentions = mentionsIn(body);
    if (mentions && chP && !chAllowed(uid, chP, "todos")) { mentions = mentions.filter((x) => x !== "*"); if (!mentions.length) mentions = undefined; }
    if (mentions) msg.mentions = mentions;
    const list = (db.messages[channelId] ||= []);
    // resposta: guarda um resumo da mensagem original (continua aparecendo se ela for apagada)
    const orig = replyTo && list.find((m) => m.id === replyTo);
    if (orig) msg.reply = { id: orig.id, authorKey: orig.authorKey, author: orig.author, text: String(orig.text || "").replace(/\s+/g, " ").slice(0, 140), anexo: !!(orig.image || orig.media) };
    list.push(msg);
    if (list.length > MAX_MESSAGES_PER_CHANNEL) list.splice(0, list.length - MAX_MESSAGES_PER_CHANNEL);
    saveDb();
    emitMsg("message", channelId, msg);
    addPreview(msg);
    reply({ ok: true });
  });

  socket.on("delete-message", async ({ channelId, id } = {}) => {
    if (toDiscordId(channelId)) {
      if (!bridge || db.bridgeAuthors[id] !== me.uid) return;
      try { await bridge.remove(channelId, id); } catch (e) { log("Discord apagar: " + e.message); }
      return; // o aviso de apagado chega pelo Discord
    }
    if (isDm(channelId) && !dmMine(channelId)) return;
    const list = db.messages[channelId];
    if (!list) return;
    const i = list.findIndex((m) => m.id === id && m.authorKey === me.uid);
    if (i < 0) return;
    list.splice(i, 1);
    saveDb();
    emitMsg("message-deleted", channelId, { channelId, id });
  });

  socket.on("typing", (channelId) => {
    if (isDm(channelId)) { if (dmMine(channelId)) for (const [sid, u] of online) if (sid !== socket.id && dmPair(channelId).includes(u.uid)) io.to(sid).emit("typing", { channelId, name: me.name }); return; }
    if (typeof channelId !== "string" || !canSeeCh(uid, chById(channelId))) return;
    emitChan("typing", channelId, { channelId, name: me.name }, socket.id);
  });

  socket.on("create-channel", ({ name, type, group, cat, perms, after } = {}, ack) => {
    const reply = (x) => typeof ack === "function" && ack(x);
    if (!can("manageChannels")) return reply({ ok: false });
    const t = type === "voice" ? "voice" : "text";
    if (t === "text" && bridge) return; // canais de texto vem do Discord
    const display = clean(name, 40);
    if (!display) return;
    let id = slug(name) || "canal";
    while (db.channels.some((c) => c.id === id)) id += "-" + crypto.randomBytes(2).toString("hex");
    const ch = { id, name: display, type: t };
    let k = catById(cat);
    const g = clean(group, 40);
    if (!k && g) { k = db.categories.find((x) => x.name === g); if (!k) db.categories.push((k = { id: newCatId(), name: g })); }
    if (k) { ch.cat = k.id; ch.group = k.name; }
    const p = cleanPerms(perms);
    if (p) ch.perms = p;
    const ai = db.channels.findIndex((c) => c.id === after);
    if (ai >= 0) db.channels.splice(ai + 1, 0, ch); else db.channels.push(ch);
    sortChannels();
    saveDb();
    emitChannels();
    reply({ ok: true, id });
  });
  // permissoes mudaram: quem esta na sala e perdeu o "falar" fica mudo (e quem ganhou volta)
  const refreshVoicePerms = () => {
    for (const [sid, v] of voice) {
      const u = online.get(sid), ch = chById(v.channelId);
      if (!u || !ch) continue;
      v.smute = !!db.serverMutes[u.uid] || !chAllowed(u.uid, ch, "falar");
      if (v.smute) v.mic = false;
    }
    emitVoice();
  };
  // arrastar canal (beta-ui item 7): vai para a categoria "cat" (null = sem categoria), antes do canal "before" (null = no fim)
  socket.on("channel-place", ({ id, cat, before } = {}) => {
    const ch = chById(id);
    if (!can("manageChannels") || !ch || ch.discord) return;
    const k = cat ? catById(cat) : null;
    if (cat && !k) return;
    const rest = db.channels.filter((c) => c !== ch);
    if (k) { ch.cat = k.id; ch.group = k.name; } else { delete ch.cat; delete ch.group; }
    const anchor = rest.find((c) => c.id === before && (c.cat || null) === (k?.id || null));
    const inCat = rest.filter((c) => (c.cat || null) === (k?.id || null));
    const at = anchor ? rest.indexOf(anchor) : inCat.length ? rest.indexOf(inCat[inCat.length - 1]) + 1 : rest.length;
    rest.splice(at, 0, ch);
    db.channels = rest;
    sortChannels();
    saveDb();
    emitChannels();
    if (!ch.perms) refreshVoicePerms(); // seguia a categoria: pode ter mudado quem ve / fala
  });
  socket.on("category-create", ({ name, perms } = {}, ack) => {
    const reply = (x) => typeof ack === "function" && ack(x);
    const n = clean(name, 40);
    if (!can("manageChannels") || !n) return reply({ ok: false });
    const k = { id: newCatId(), name: n };
    const p = cleanPerms(perms);
    if (p) k.perms = p;
    db.categories.push(k);
    saveDb();
    emitChannels();
    reply({ ok: true, id: k.id });
  });
  socket.on("category-update", ({ id, name, perms } = {}) => {
    const k = catById(id);
    if (!k || !(can("manageChannels") || resolvePerm(uid, k.perms, "gerenciar"))) return;
    const n = clean(name, 40);
    if (n) { k.name = n; for (const c of db.channels) if (c.cat === k.id) c.group = n; }
    if (perms !== undefined && (can("manageChannels") || resolvePerm(uid, k.perms, "perm"))) { const p = cleanPerms(perms); if (p) k.perms = p; else delete k.perms; }
    saveDb();
    emitChannels();
    if (perms !== undefined) refreshVoicePerms();
  });
  socket.on("category-place", ({ id, before } = {}) => {
    const k = catById(id);
    if (!can("manageChannels") || !k) return;
    const rest = db.categories.filter((x) => x !== k);
    const at = rest.findIndex((x) => x.id === before);
    rest.splice(at >= 0 ? at : rest.length, 0, k);
    db.categories = rest;
    sortChannels();
    saveDb();
    emitChannels();
  });
  // apagar categoria: os canais dela ficam sem categoria, no topo (como no Discord)
  socket.on("category-delete", (id, ack) => {
    const reply = (x) => typeof ack === "function" && ack(x);
    const k = catById(id);
    if (!can("manageChannels") || !k) return reply({ ok: false });
    for (const c of db.channels) if (c.cat === k.id) { delete c.cat; delete c.group; if (!c.perms && k.perms) c.perms = JSON.parse(JSON.stringify(k.perms)); }
    db.categories = db.categories.filter((x) => x !== k);
    sortChannels();
    saveDb();
    emitChannels();
    reply({ ok: true });
  });

  socket.on("channel-update", ({ id, name, topic, group, dj, roles, limit, perms, sync } = {}) => {
    const ch = db.channels.find((c) => c.id === id);
    if (!ch || !(can("manageChannels") || chAllowed(uid, ch, "gerenciar"))) return;
    const permOk = can("manageChannels") || chAllowed(uid, ch, "perm");
    if (dj !== undefined && ch.type === "text") {
      if (dj) ch.dj = true;
      else if (ch.dj) { delete ch.dj; if (music.has(id)) stopMusic(id); }
    }
    const n = clean(name, 40);
    if (n) ch.name = n;
    if (topic !== undefined) ch.topic = clean(topic, 200);
    if (limit !== undefined && ch.type === "voice") { const n2 = Math.max(0, Math.min(99, Math.floor(Number(limit) || 0))); if (n2) ch.limit = n2; else delete ch.limit; }
    if (group !== undefined) {
      const g = clean(group, 40);
      let k = g ? db.categories.find((x) => x.name === g) : null;
      if (g && !k) db.categories.push((k = { id: newCatId(), name: g }));
      if (k) { ch.cat = k.id; ch.group = k.name; } else { delete ch.cat; delete ch.group; }
      sortChannels();
    }
    // jeito antigo (lista de cargos que veem): vira permissao "ver"
    if (Array.isArray(roles) && permOk) {
      const ids = [...new Set(roles.filter((r) => db.roles.some((x) => x.id === r)))].slice(0, 20);
      if (ids.length) ch.perms = { "@all": { ver: -1 }, ...Object.fromEntries(ids.map((r) => ["r:" + r, { ver: 1 }])) }; else delete ch.perms;
    }
    // permissoes proprias; sync = volta a seguir a categoria
    if (permOk && sync) delete ch.perms;
    else if (permOk && perms !== undefined) { const p = cleanPerms(perms); if (p) ch.perms = p; else if (catById(ch.cat)?.perms) ch.perms = {}; else delete ch.perms; }
    saveDb();
    emitChannels();
    if (Array.isArray(roles) || perms !== undefined || sync) refreshVoicePerms();
  });

  socket.on("channel-move", ({ id, dir } = {}) => {
    const i = db.channels.findIndex((c) => c.id === id);
    if (!can("manageChannels") || i < 0) return;
    // troca com o vizinho do mesmo grupo (mesma categoria), como arrastar no Discord
    const groupOf = (c) => c.group || (c.type === "voice" ? "Canais de voz" : "Canais de texto");
    const g = groupOf(db.channels[i]);
    let j = i + (dir < 0 ? -1 : 1);
    while (j >= 0 && j < db.channels.length && groupOf(db.channels[j]) !== g) j += dir < 0 ? -1 : 1;
    if (j < 0 || j >= db.channels.length) return;
    [db.channels[i], db.channels[j]] = [db.channels[j], db.channels[i]];
    saveDb();
    emitChannels();
  });

  socket.on("channel-delete", (id, ack) => {
    const reply = (x) => typeof ack === "function" && ack(x);
    const ch = db.channels.find((c) => c.id === id);
    if (!ch || !(can("manageChannels") || chAllowed(uid, ch, "gerenciar"))) return reply({ ok: false });
    if (ch.type === "text" && db.channels.filter((c) => c.type === "text").length <= 1) return reply({ ok: false, erro: "O servidor precisa de pelo menos um canal de texto." });
    db.channels = db.channels.filter((c) => c.id !== id);
    delete db.messages[id];
    saveDb();
    emitChannels();
    reply({ ok: true });
  });

  // ---------- bots do servidor (KittyBot e Ponte com o Discord) ----------
  // Rodam aqui no servidor; so a dona configura. As chaves nunca voltam para o navegador, so "tem / nao tem".
  const botsInfo = () => ({
    kitty: { youtube: !!config.youtubeKey, spotify: !!(config.spotifyClientId && config.spotifyClientSecret), spotifyId: config.spotifyClientId || "" },
    ponte: { configured: !!config.discordBot?.token, guildName: config.discordBot?.guildName || "", bot: config.discordBot?.bot || "", ...bridgeStatus() },
  });
  const ownerOnly = (ack) => {
    const reply = (x) => typeof ack === "function" && ack(x);
    if (!me.owner) { reply({ ok: false, erro: "Só a dona do servidor mexe nos bots." }); return null; }
    return reply;
  };
  const saveConfig = () => { try { fs.writeFileSync(configPath, JSON.stringify(config, null, 2)); } catch (e) { log("Nao salvei o config: " + e.message); } };
  socket.on("bots-get", (ack) => { const reply = ownerOnly(ack); if (reply) reply({ ok: true, ...botsInfo() }); });
  socket.on("kitty-save", async (data, ack) => {
    const reply = ownerOnly(ack); if (!reply) return;
    data = data && typeof data === "object" ? data : {};
    const next = {
      youtubeKey: clean(data.youtubeKey, 200) || config.youtubeKey || "",
      spotifyId: clean(data.spotifyId, 200) || config.spotifyClientId || "",
      spotifySecret: clean(data.spotifySecret, 200) || config.spotifyClientSecret || "",
    };
    const test = await testKittyKeys(next);
    if (next.youtubeKey && test.youtube === false) return reply({ ok: false, erro: "A chave do YouTube não funcionou. Verifique se a chave foi copiada inteira e se a \"YouTube Data API v3\" está ativada no projeto." });
    if (next.spotifyId && test.spotify === false) return reply({ ok: false, erro: "O Client ID ou o Secret do Spotify não funcionaram. Verifique no painel do Spotify for Developers." });
    Object.assign(config, { youtubeKey: next.youtubeKey, spotifyClientId: next.spotifyId, spotifyClientSecret: next.spotifySecret });
    spToken = null;
    saveConfig();
    reply({ ok: true, ...botsInfo() });
  });
  socket.on("kitty-clear", (ack) => {
    const reply = ownerOnly(ack); if (!reply) return;
    delete config.youtubeKey; delete config.spotifyClientId; delete config.spotifyClientSecret;
    spToken = null;
    saveConfig();
    reply({ ok: true, ...botsInfo() });
  });
  socket.on("ponte-check", async (token, ack) => {
    const reply = ownerOnly(ack); if (!reply) return;
    const t = clean(token, 200) || config.discordBot?.token;
    if (!t) return reply({ ok: false, erro: "Cole o token do bot." });
    try { const { checkToken } = await import("./bridge.js"); reply({ ok: true, ...(await checkToken(t)) }); }
    catch (e) { reply({ ok: false, erro: e.message }); }
  });
  socket.on("ponte-save", async (data, ack) => {
    const reply = ownerOnly(ack); if (!reply) return;
    data = data && typeof data === "object" ? data : {};
    const t = clean(data.token, 200) || config.discordBot?.token;
    const guildId = clean(data.guildId, 40);
    if (!t || !guildId) return reply({ ok: false, erro: "Falta o token ou o servidor." });
    config.discordBot = { token: t, guildId, guildName: clean(data.guildName, 100), bot: clean(data.bot, 100), appId: clean(data.appId, 40) || config.discordBot?.appId || null };
    saveConfig();
    await startBridgeFromConfig();
    const st = bridgeStatus();
    reply(st.erro ? { ok: false, erro: st.erro, ...botsInfo() } : { ok: true, ...botsInfo() });
  });
  socket.on("ponte-clear", async (ack) => {
    const reply = ownerOnly(ack); if (!reply) return;
    delete config.discordBot;
    saveConfig();
    await startBridgeFromConfig();
    reply({ ok: true, ...botsInfo() });
  });

  // ---------- personalizar o servidor: nome, foto e capa ----------
  const serverInfo =() => ({ name: config.nomeDoServidor || "Lobby", icon: db.serverIcon || null, banner: db.serverBanner || null });
  // feedbacks: so a dona (pela identidade, nao por estar no mesmo PC) le e marca como resolvido
  socket.on("feedback-list", (ack) => typeof ack === "function" && ack(isOwner(uid) ? { ok: true, itens: feedbackList() } : { ok: false }));
  socket.on("feedback-feito", ({ id, feito } = {}, ack) => {
    const reply = (x) => typeof ack === "function" && ack(x);
    if (!isOwner(uid) || typeof id !== "string" || !/^[0-9a-f]{12}$/.test(id)) return reply({ ok: false });
    const set = new Set(db.feedbackFeitos || []);
    if (feito) set.add(id); else set.delete(id);
    db.feedbackFeitos = [...set].slice(-2000);
    saveDb();
    reply({ ok: true });
  });
  socket.on("server-name", (name, ack) => {
    const reply = (x) => typeof ack === "function" && ack(x);
    const n = clean(name, 40);
    if (!can("manageServer") || !n) return reply({ ok: false });
    config.nomeDoServidor = n;
    try { fs.writeFileSync(configPath, JSON.stringify(config, null, 2)); } catch {}
    io.emit("server", serverInfo());
    reply({ ok: true });
  });
  socket.on("server-banner", (dataUrl, ack) => {
    const reply = (x) => typeof ack === "function" && ack(x);
    if (!can("manageServer")) return reply({ ok: false, erro: "Você não tem permissão para trocar a capa." });
    if (dataUrl === null) db.serverBanner = null;
    else {
      const url = saveImage(dataUrl, 8 * 1024 * 1024, MAX_GIF_BYTES);
      if (!url) return reply({ ok: false, erro: "Imagem inválida ou grande demais (GIF até 15 MB)." });
      db.serverBanner = url;
    }
    saveDb();
    io.emit("server", serverInfo());
    reply({ ok: true });
  });

  // ---------- voz / video (sinalizacao WebRTC) ----------
  function leaveVoice() {
    const v = voice.get(socket.id);
    if (!v) return;
    voice.delete(socket.id);
    socket.leave("voice:" + v.channelId);
    if (music.has(v.channelId) && ![...voice.values()].some((x) => x.channelId === v.channelId)) stopMusic(v.channelId);
    socket.to("voice:" + v.channelId).emit("peer-left", socket.id);
    emitVoice();
  }

  socket.on("voice-join", (channelId, ack) => {
    const ch = db.channels.find((c) => c.id === channelId && c.type === "voice" && canSeeCh(uid, c));
    if (!ch || typeof ack !== "function") return;
    if (!chAllowed(uid, ch, "conectar")) return ack({ peers: [], erro: `Você não tem permissão para entrar na sala "${ch.name}".` });
    const inRoom = [...voice.entries()].filter(([sid, v]) => v.channelId === channelId && sid !== socket.id).length;
    if (ch.limit && inRoom >= ch.limit && !can("manageChannels")) return ack({ peers: [], erro: `A sala "${ch.name}" está cheia (${ch.limit} pessoas).` });
    leaveVoice();
    const peers = [...voice.entries()].filter(([, v]) => v.channelId === channelId).map(([id]) => id);
    voice.set(socket.id, { channelId, mic: true, deaf: false, cam: false, screen: false, camId: null, screenId: null, smute: !!db.serverMutes[uid] || !chAllowed(uid, ch, "falar") });
    for (const ch of music.keys()) socket.emit("music", musicPayload(ch));
    socket.join("voice:" + channelId);
    // servidor com LiveKit (VPS): voz e telas passam pelo servidor de midia; sem ele, conexao direta entre os PCs
    sfuToken(channelId).then((sfu) => ack({ peers, sfu }), () => ack({ peers, sfu: null }));
    emitVoice();
  });

  socket.on("voice-leave", leaveVoice);
  // senha de uso unico do LiveKit: so para a sala em que a pessoa esta agora, vale 6 h
  async function sfuToken(channelId) {
    const { LIVEKIT_URL: url, LIVEKIT_API_KEY: key, LIVEKIT_API_SECRET: secret } = process.env;
    if (!url || !key || !secret) return null;
    const { AccessToken } = await import("livekit-server-sdk");
    const at = new AccessToken(key, secret, { identity: socket.id, name: clean(me.name || "?", 40), ttl: "6h" });
    at.addGrant({ roomJoin: true, room: config.codigo + ":" + channelId, canPublish: true, canSubscribe: true, canPublishData: false });
    return { url, token: await at.toJwt() };
  }
  // Steam: capa e numero do jogo pelo nome (loja publica, sem chave)
  // editor do perfil (beta-ui item 6): buscar jogo pelo nome para os favoritos (loja publica da Steam, sem chave)
  let lastSearch = 0;
  socket.on("steam-search", async (term, ack) => {
    if (typeof ack !== "function") return;
    const q = clean(term, 60);
    if (q.length < 2 || Date.now() - lastSearch < 300) return ack([]);
    lastSearch = Date.now();
    try {
      const r = await steamUrl(`https://store.steampowered.com/api/storesearch/?term=${encodeURIComponent(q)}&l=portuguese&cc=BR`);
      const j = r.ok ? await r.json() : null;
      ack((j?.items || []).filter((x) => x.type === "app" || !x.type).slice(0, 6).map((x) => ({ appid: x.id, nome: String(x.name || "").slice(0, 60) })));
    } catch { ack([]); }
  });
  socket.on("steam-game", async (name, ack) => { if (typeof ack === "function") ack(await steamLookup(clean(name, 80)).catch(() => null)); });
  socket.on("steam-channel", (id) => {
    if (!can("manageServer")) return;
    db.steam.channel = id && db.channels.some((c) => c.id === id && c.type === "text") ? id : null;
    saveDb();
    io.emit("steam-config", { channel: db.steam.channel });
    if (db.steam.channel) setTimeout(() => steamWatch().catch(() => {}), 3000);
  });
  socket.on("screen-thumb", (url) => {
    if (typeof url !== "string" || !url.startsWith("data:image/jpeg;base64,") || url.length > 250000) return;
    screenThumbs.set(uid, { url, at: Date.now() });
    socket.broadcast.emit("screen-thumb", { uid, url });
  });

  // ---------- moderacao (menu do botao direito) ----------
  const socketsOf = (target) => [...online.entries()].filter(([, u]) => u.uid === target).map(([id]) => id);
  const targetName = (t) => db.profiles[t]?.name || "alguém";
  socket.on("mod", async ({ action, target, minutes, nick, channelId } = {}, ack) => {
    const reply = (x) => typeof ack === "function" && ack(x);
    if (!target || !db.profiles[target]) return reply({ ok: false, erro: "Pessoa não encontrada." });
    const self = target === uid;
    const need = { nick: self ? null : "manageNicknames", kick: "kick", ban: "ban", mute: "mute", unmute: "mute", timeout: "mute", untimeout: "mute", unban: "ban", vdisconnect: "mute", vmove: "mute" }[action];
    if (need === undefined) return reply({ ok: false });
    if (need && !can(need)) return reply({ ok: false, erro: "Você não tem permissão para isso." });
    if (!self && action !== "unban" && !canActOn(uid, target, me.owner)) return reply({ ok: false, erro: "Você só pode fazer isso com quem está abaixo do seu cargo (e nunca com a dona do servidor)." });
    const say = (t) => io.emit("mod-notice", t);
    if (action === "nick") {
      const n = clean(nick, 32);
      if (n) db.nicks[target] = n; else delete db.nicks[target];
      const prof = db.profiles[target];
      prof.name = db.nicks[target] || prof.baseName || prof.name;
      for (const [, u] of online) if (u.uid === target) u.name = prof.name;
      saveDb();
      io.emit("profile", { uid: target, ...prof });
      io.emit("users", [...online.values()]);
      emitVoice();
      return reply({ ok: true });
    }
    if (action === "kick" || action === "ban") {
      if (action === "ban") { db.bans[target] = { name: targetName(target), by: me.name, at: Date.now() }; saveDb(); }
      for (const id of socketsOf(target)) {
        const sk = io.sockets.sockets.get(id);
        sk?.emit(action === "ban" ? "banned" : "kicked", { by: me.name, server: config.nomeDoServidor || "Lobby" });
        setTimeout(() => sk?.disconnect(true), 300);
      }
      say(action === "ban" ? `🔨 ${targetName(target)} foi banida(o) por ${me.name}.` : `👢 ${targetName(target)} foi expulsa(o) por ${me.name}.`);
      io.emit("roles", rolesPayload());
      return reply({ ok: true });
    }
    // tirar da call ou mover para outra sala de voz (como "Desconectar" e "Mover para" do Discord)
    if (action === "vdisconnect" || action === "vmove") {
      const ch = action === "vmove" ? chById(channelId) : null;
      if (action === "vmove" && (!ch || ch.type !== "voice")) return reply({ ok: false, erro: "Sala de voz não encontrada." });
      let n = 0;
      for (const [id, v] of voice) {
        if (online.get(id)?.uid !== target || (ch && v.channelId === ch.id)) continue;
        io.sockets.sockets.get(id)?.emit(action === "vmove" ? "voice-moved" : "voice-kicked", { by: me.name, channelId: ch?.id || null, canal: ch?.name || null });
        n++;
      }
      return reply(n ? { ok: true } : { ok: false, erro: "A pessoa não está em nenhuma chamada." });
    }
    if (action === "unban") { delete db.bans[target]; saveDb(); io.emit("roles", rolesPayload()); return reply({ ok: true }); }
    if (action === "mute" || action === "unmute") {
      if (action === "mute") db.serverMutes[target] = true; else delete db.serverMutes[target];
      saveDb();
      for (const [id, v] of voice) if (online.get(id)?.uid === target) v.smute = action === "mute";
      emitVoice();
      io.emit("roles", rolesPayload());
      return reply({ ok: true });
    }
    if (action === "timeout" || action === "untimeout") {
      if (action === "timeout") db.timeouts[target] = Date.now() + Math.max(1, Math.min(7 * 24 * 60, Number(minutes) || 5)) * 60000;
      else delete db.timeouts[target];
      saveDb();
      io.emit("roles", rolesPayload());
      if (action === "timeout") say(`⏳ ${targetName(target)} está de castigo por ${minutes >= 1440 ? Math.round(minutes / 1440) + " dia(s)" : minutes >= 60 ? Math.round(minutes / 60) + " h" : minutes + " min"} (sem mandar mensagens).`);
      return reply({ ok: true });
    }
  });

  // ---------- "Jogando ..." (o app de PC detecta o jogo aberto) ----------
  socket.on("status", (st) => {
    if (!["online", "away", "invisible"].includes(st) || me.status === st) return;
    if (st === "invisible" && db.profiles[uid]) { db.profiles[uid].visto = Date.now(); saveDb(); }
    me.status = st;
    io.emit("users", [...online.values()]);
  });
  // dados do cartao grande (estilo Steam): membro desde, visto por ultimo e quantas mensagens mandou
  socket.on("profile-stats", (target, ack) => {
    if (typeof ack !== "function" || typeof target !== "string") return;
    const p = db.profiles[target];
    if (!p) return ack(null);
    let msgs = 0;
    for (const list of Object.values(db.messages || {})) for (const m of list) if (m.authorKey === target) msgs++;
    const on = [...online.values()].find((o) => o.uid === target);
    // ultimas 3 mensagens da pessoa, so de canais que quem pergunta pode ver (nunca conversa privada)
    const recent = [];
    for (const ch of db.channels) {
      if (!canSeeCh(uid, ch)) continue;
      for (const m of db.messages[ch.id] || []) if (m.authorKey === target && !m.update && !m.bot) recent.push({ id: m.id, channelId: ch.id, at: m.at, text: String(m.text || "").slice(0, 160), anexo: !!(m.image || m.media || m.poll) });
    }
    recent.sort((a, b) => b.at - a.at).splice(3);
    ack({ desde: p.desde || null, visto: on && on.status !== "invisible" ? null : p.visto || null, msgs, cargos: (db.memberRoles?.[target] || []).length, recent, musica: p.ultimaMusica || null });
  });
  // musica que a pessoa esta ouvindo no Spotify do PC (null = parou/fechou). A ultima fica guardada no perfil.
  socket.on("listening", async (s) => {
    const title = s && typeof s === "object" ? clean(s.title, 120) : "";
    const artist = title ? clean(s.artist, 120) : "";
    if (!title) {
      if (!me.listening) return;
      if (db.profiles[uid]?.ultimaMusica) { db.profiles[uid].ultimaMusica.at = Date.now(); saveDb(); }
      me.listening = null;
      return io.emit("users", [...online.values()]);
    }
    if (me.listening && me.listening.title === title && me.listening.artist === artist) return;
    const since = Math.min(Date.now(), Number(s.since) || Date.now());
    const cur = (me.listening = { title, artist, album: "", cover: null, durationMs: 0, since });
    io.emit("users", [...online.values()]);
    const info = await lookupSong(artist, title);
    if (me.listening !== cur) return; // trocou de musica enquanto buscava
    Object.assign(cur, info);
    if (db.profiles[uid]) { db.profiles[uid].ultimaMusica = { title, artist, album: cur.album, cover: cur.cover, at: Date.now() }; saveDb(); }
    io.emit("users", [...online.values()]);
  });
  socket.on("activity", (a) => {
    const act = a && typeof a === "object" && clean(a.name, 60)
      ? { type: "playing", name: clean(a.name, 60), icon: /^data:image\/png;base64,[A-Za-z0-9+/=]{20,40000}$/.test(a.icon || "") ? a.icon : null, since: Number(a.since) || Date.now() }
      : null;
    if (JSON.stringify(act) === JSON.stringify(me.activity || null)) return;
    me.activity = act;
    if (act?.name) { (db.steam.played ||= {})[act.name] = Date.now(); (db.steam.playedBy[act.name] ||= {})[uid] = Date.now(); }
    io.emit("users", [...online.values()]);
  });

  // ---------- soundboard ----------
  let lastSb = 0;
  socket.on("sb-add", ({ name, emoji, data, volume } = {}, ack) => {
    const reply = (x) => typeof ack === "function" && ack(x);
    const n = clean(name, 24);
    if (!n) return reply({ ok: false, erro: "Dá um nome para o som." });
    if (db.sounds.length >= 60) return reply({ ok: false, erro: "O soundboard está cheio (60 sons). Apague algum antes." });
    const url = saveAudio(data);
    if (!url) return reply({ ok: false, erro: "Arquivo inválido ou grande demais (máx. 1,5 MB)." });
    db.sounds.push({ id: crypto.randomBytes(6).toString("hex"), name: n, emoji: clean(emoji, 8) || "🔊", url, by: uid, byName: me.name, volume: Math.max(0.05, Math.min(1, Number(volume) || 0.8)) });
    saveDb();
    io.emit("sounds", db.sounds);
    reply({ ok: true });
  });
  // ---------- emojis do servidor ----------
  socket.on("emoji-add", ({ name, data } = {}, ack) => {
    const reply = (x) => typeof ack === "function" && ack(x);
    const n = String(name || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9_]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 32);
    if (n.length < 2) return reply({ ok: false, erro: "Dá um nome com pelo menos 2 letras (sem espaço)." });
    if (db.emojis.some((e) => e.name === n)) return reply({ ok: false, erro: `Já existe um emoji :${n}:.` });
    if (db.emojis.length >= 150) return reply({ ok: false, erro: "O servidor já tem 150 emojis. Apague algum antes." });
    const url = saveImage(data, 2 * 1024 * 1024);
    if (!url) return reply({ ok: false, erro: "Imagem inválida ou grande demais (máx. 2 MB)." });
    db.emojis.push({ id: crypto.randomBytes(6).toString("hex"), name: n, url, by: uid });
    saveDb();
    io.emit("emojis", db.emojis);
    reply({ ok: true, name: n });
  });
  socket.on("emoji-delete", (id, ack) => {
    const i = db.emojis.findIndex((x) => x.id === id);
    if (i < 0 || (db.emojis[i].by !== uid && !can("manageServer"))) return typeof ack === "function" && ack({ ok: false });
    db.emojis.splice(i, 1);
    saveDb();
    io.emit("emojis", db.emojis);
    typeof ack === "function" && ack({ ok: true });
  });

  socket.on("sb-delete", (id, ack) => {
    const i = db.sounds.findIndex((x) => x.id === id);
    if (i < 0 || (db.sounds[i].by !== uid && !can("manageServer"))) return typeof ack === "function" && ack({ ok: false });
    db.sounds.splice(i, 1);
    saveDb();
    io.emit("sounds", db.sounds);
    typeof ack === "function" && ack({ ok: true });
  });
  socket.on("sb-play", (id) => {
    const v = voice.get(socket.id);
    const snd = db.sounds.find((x) => x.id === id);
    if (!v || !snd || Date.now() - lastSb < 1500 || db.serverMutes[uid]) return;
    lastSb = Date.now();
    io.to("voice:" + v.channelId).emit("sb-play", { id: snd.id, url: snd.url, volume: snd.volume, emoji: snd.emoji, name: snd.name, from: socket.id, fromName: me.name });
  });

  // ---------- desenhar na transmissao (todo mundo da sala ve) ----------
  const drawRoom = () => { const v = voice.get(socket.id); return v ? "voice:" + v.channelId : null; };
  const okKey = (k) => typeof k === "string" && /^[\w-]{1,40}:screen$/.test(k) && voice.has(k.split(":")[0]) && voice.get(k.split(":")[0]).channelId === voice.get(socket.id)?.channelId;
  const okColor = (c) => (/^#[0-9a-f]{6}$/i.test(c || "") ? c : "#f38ba8");
  socket.on("draw", ({ key, sid, color, size, pts } = {}) => {
    const room = drawRoom();
    if (!room || !okKey(key) || typeof sid !== "string" || sid.length > 40 || !Array.isArray(pts)) return;
    if (voice.get(key.split(":")[0])?.draw === false) return; // quem transmite nao deixou desenhar
    const clean = pts.slice(0, 200).filter((p) => Array.isArray(p) && p.length === 2 && p.every((n) => typeof n === "number" && n >= -0.1 && n <= 1.1)).map(([x, y]) => [Math.round(x * 1e4) / 1e4, Math.round(y * 1e4) / 1e4]);
    if (!clean.length) return;
    const map = drawings.get(key) || new Map();
    drawings.set(key, map);
    let st = map.get(sid);
    if (!st) {
      if (map.size >= 400) map.delete(map.keys().next().value);
      st = { sid, by: socket.id, color: okColor(color), size: Math.max(1, Math.min(24, Number(size) || 4)), pts: [] };
      map.set(sid, st);
    }
    if (st.by !== socket.id || st.pts.length > 4000) return;
    st.pts.push(...clean);
    socket.to(room).emit("draw", { key, sid, by: socket.id, color: st.color, size: st.size, pts: clean });
    // o traco some sozinho 6 s depois de terminado (para todo mundo, inclusive na tela de quem transmite)
    clearTimeout(st.fade);
    st.fade = setTimeout(() => { if (map.get(sid) === st) { map.delete(sid); io.to(room).emit("draw-remove", { key, sids: [sid] }); } }, 6000);
    st.fade.unref?.();
  });
  socket.on("draw-undo", ({ key, sid } = {}) => {
    const room = drawRoom();
    const st = drawings.get(key)?.get(sid);
    if (!room || !st || st.by !== socket.id) return;
    drawings.get(key).delete(sid);
    io.to(room).emit("draw-remove", { key, sids: [sid] });
  });
  socket.on("draw-clear", ({ key, all } = {}) => {
    const room = drawRoom();
    const map = drawings.get(key);
    if (!room || !map || !okKey(key)) return;
    // limpar tudo: quem esta transmitindo ou quem gerencia o servidor; senao so os seus tracos
    const everything = all && (key.startsWith(socket.id + ":") || can("manageServer"));
    const sids = [...map.values()].filter((st) => everything || st.by === socket.id).map((st) => st.sid);
    for (const s of sids) map.delete(s);
    if (sids.length) io.to(room).emit("draw-remove", { key, sids });
  });
  socket.on("draw-get", (key, ack) => typeof ack === "function" && ack(okKey(key) ? [...(drawings.get(key)?.values() || [])].map(({ fade, ...st }) => st) : []));

  socket.on("voice-media", (state = {}) => {
    const v = voice.get(socket.id);
    if (!v) return;
    // parou de transmitir ou desligou os desenhos: some o desenho (para todo mundo)
    const drawOn = !!state.screen && state.draw !== false;
    if ((v.screen && !state.screen) || (v.draw !== false && !drawOn)) {
      const key = socket.id + ":screen", map = drawings.get(key);
      if (map?.size) io.to("voice:" + v.channelId).emit("draw-remove", { key, sids: [...map.keys()] });
      drawings.delete(key);
    }
    v.draw = drawOn;
    v.mic = !!state.mic && !v.smute;
    v.deaf = !!state.deaf;
    v.cam = !!state.cam;
    v.screen = !!state.screen;
    v.camId = state.camId ? clean(state.camId, 100) : null;
    v.screenId = state.screenId ? clean(state.screenId, 100) : null;
    // beta-ui 16: lives (id de quem transmite) que a pessoa parou de assistir -> a tela cheia mostra quem esta assistindo
    v.unwatch = Array.isArray(state.unwatch) ? state.unwatch.slice(0, 20).map((x) => clean(x, 60)).filter(Boolean) : [];
    emitVoice();
  });

  // diagnostico do som da transmissao de tela: so numeros tecnicos, num arquivo para o dono do servidor
  let diagN = 0;
  socket.on("diag", (d = {}) => {
    if (!d || typeof d !== "object" || ++diagN > 5000) return;
    const out = { t: new Date().toISOString(), quem: me.name };
    for (const [k, v] of Object.entries(d).slice(0, 16)) {
      if (typeof v === "number" || typeof v === "boolean" || v === null) out[clean(k, 24)] = v;
      else if (typeof v === "string") out[clean(k, 24)] = clean(v, 80);
    }
    const f = path.join(DATA_DIR, "diag-transmissao.log");
    try { if (fs.statSync(f).size > 512 * 1024) fs.renameSync(f, f + ".antigo"); } catch {}
    fs.appendFile(f, JSON.stringify(out) + "\n", () => {});
  });

  socket.on("signal", ({ to, data } = {}) => {
    const a = voice.get(socket.id);
    const b = voice.get(to);
    if (!a || !b || a.channelId !== b.channelId) return;
    io.to(to).emit("signal", { from: socket.id, data });
  });

  socket.on("disconnect", () => {
    // "visto por ultimo" (invisivel nao marca: para os outros ja estava offline)
    if (db.profiles[uid] && me.status !== "invisible" && ![...online.values()].some((o) => o !== me && o.uid === uid)) { db.profiles[uid].visto = Date.now(); saveDb(); }
    if (hostable.delete(socket.id)) broadcastSuccession();
    drawings.delete(socket.id + ":screen");
    const dw = djWatch.get(socket.id)?.ch;
    djWatch.delete(socket.id);
    if (dw && music.has(dw)) broadcastMusic(dw);
    leaveVoice();
    online.delete(socket.id);
    io.emit("users", [...online.values()]);
  });
});

// porta ocupada? tenta as proximas
for (let tries = 0; ; tries++) {
  try {
    await new Promise((res, rej) => {
      server.once("error", rej);
      server.listen(PORT, () => { server.off("error", rej); res(); });
    });
    break;
  } catch (e) {
    if (e.code !== "EADDRINUSE" || tries > 20) throw e;
    PORT++;
  }
}
log(`${config.nomeDoServidor} rodando em http://localhost:${PORT}`);

// versao nova do app: o bot "Lobby" avisa no primeiro canal de texto (uma vez por versao)
try {
  const notes = JSON.parse(fs.readFileSync(path.join(ROOT, "public", "patch-notes.json"), "utf8"));
  const last = notes[0];
  const ch = db.channels.find((c) => c.type === "text" && !c.discord);
  if (opts.standIn && ch) {
    // substituto: avisa no chat quem esta segurando o servidor
    const msg = { id: crypto.randomUUID(), channelId: ch.id, authorKey: LOBBYBOT.uid, author: LOBBYBOT.name, avatar: LOBBYBOT.avatar, color: LOBBYBOT.color,
      bot: true, at: Date.now(), text: `O dono saiu, então ${opts.standInName || "outra pessoa"} está segurando o servidor. Quando o dono voltar, tudo volta para ele.` };
    (db.messages[ch.id] ||= []).push(msg);
    saveDb();
  }
  // versao nova: o aviso agora e um botao na barra de cima do app (nao posta mais no chat).
  // os avisos antigos que o bot deixou no chat saem
  let removed = false;
  for (const [cid, list] of Object.entries(db.messages || {})) {
    if (!list.some((x) => x.update)) continue;
    for (const old of list.filter((x) => x.update)) io.emit("message-deleted", { channelId: cid, id: old.id });
    db.messages[cid] = list.filter((x) => !x.update);
    removed = true;
  }
  if (!opts.standIn && last?.v && db.lastAnnounced !== last.v) { db.lastAnnounced = last.v; removed = true; }
  if (removed) saveDb();
} catch (e) { log("aviso de versao: " + e.message); }
if (config.senha === "troque-esta-senha") log("ATENCAO: troque a senha antes de mandar o link.");

if (!db.sounds) {
  db.sounds = [
    ["buzina", "📯", "Buzina"], ["badumtss", "🥁", "Ba dum tss"], ["grilos", "🦗", "Grilos"],
    ["trombone", "🎺", "Trombone triste"], ["aplausos", "👏", "Aplausos"], ["plim", "✨", "Plim"],
  ].map(([f, emoji, name]) => ({ id: "def-" + f, name, emoji, url: "/soundboard/" + f + ".mp3", by: "sistema", byName: "Lobby", volume: 0.8 }));
  saveDb();
}
startBridgeFromConfig(); // nao trava a abertura do servidor
let tunnelProc = null;
if (opts.tunnel) await startTunnel();
// servidor fixo (VPS atras de HTTPS): o endereco publico vem pronto, sem tunel
const fixedUrl = (opts.publicUrl || process.env.PUBLIC_URL || "").replace(/\/$/, "");
if (!opts.tunnel && /^https:\/\//.test(fixedUrl)) {
  inviteLink = fixedUrl;
  linkFixo = true;
  log("Endereco fixo: " + inviteLink + " · codigo " + config.codigo);
  opts.onLink?.(inviteLink);
  if (process.env.ANNOUNCE === "1") {
    publishLink(inviteLink);
    publishTimer = setInterval(() => publishLink(inviteLink), 6 * 60 * 60 * 1000);
    publishTimer.unref?.();
  }
}

// ---------- tunel Cloudflare (link publico gratuito) ----------
async function startTunnel() {
  log("Abrindo tunel Cloudflare...");
  const mod = await import("cloudflared");
  const bin = opts.cloudflaredBin || mod.bin;
  if (!fs.existsSync(bin)) {
    log("Baixando cloudflared (so na primeira vez)...");
    fs.mkdirSync(path.dirname(bin), { recursive: true });
    await mod.install(bin);
  }
  tunnelProc = spawn(bin, ["tunnel", "--no-autoupdate", "--url", `http://localhost:${PORT}`], { windowsHide: true });
  const onData = (chunk) => {
    const m = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/.exec(chunk.toString());
    if (m && !inviteLink) {
      inviteLink = m[0];
      log("LINK DO SERVIDOR: " + inviteLink);
      log("Senha: " + (config.senha || "(sem senha)"));
      if (discordOn()) log("Login com Discord - Redirect para o Developer Portal: " + inviteLink + "/auth/discord/callback");
      log("Codigo do servidor: " + config.codigo);
      opts.onLink?.(inviteLink);
      publishLink(inviteLink);
      // o ntfy.sh guarda o aviso por 12h; reenvia a cada 6h enquanto estiver ligado
      publishTimer = setInterval(() => publishLink(inviteLink), 6 * 60 * 60 * 1000);
      publishTimer.unref?.();
    }
  };
  tunnelProc.stdout.on("data", onData);
  tunnelProc.stderr.on("data", onData);
  tunnelProc.on("exit", (code) => log("Tunel encerrado (codigo " + code + ")."));
}

// vigia: a cada minuto olha qual e o link anunciado para o codigo
//  - dono: se um substituto anunciou por cima, anuncia o proprio link de novo (o servidor volta para ele)
//  - substituto: se outro servidor anunciou e esta de pe, avisa todo mundo e devolve
let handedOff = false;
async function watchLink() {
  if (!inviteLink || handedOff) return;
  let latest = null;
  try {
    const r = await fetch(NTFY_TOPIC + "/json?poll=1&since=10m", { signal: AbortSignal.timeout(10000) });
    for (const line of (await r.text()).split("\n")) { try { const ev = JSON.parse(line); if (ev.event === "message") latest = ev.message; } catch {} }
  } catch { return; }
  if (latest === inviteLink) return;
  // alguem apagou o meu aviso (outra copia do Lobby fechando mandou "offline", ou um link velho que nao responde):
  // o servidor no ar anuncia de novo, senao os amigos acham que esta desligado
  // link de tunel ou endereco fixo (VPS); qualquer outra coisa conta como "sumiu"
  if (!latest || !/^https:\/\/[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(latest)) {
    if (!opts.standIn) { log("O aviso do link tinha sumido: anunciando de novo."); publishLink(inviteLink); }
    return;
  }
  let other = null;
  try { other = await (await fetch(latest + "/auth/config", { signal: AbortSignal.timeout(8000) })).json(); } catch {}
  if (!other || other.codigo !== config.codigo) {
    if (!opts.standIn) { log("O link anunciado nao responde: anunciando o meu de novo."); publishLink(inviteLink); }
    return;
  }
  if (opts.standIn) {
    if (other.standIn) return; // outro substituto: o mais antigo fica (o novo vai devolver)
    handedOff = true;
    log("O dono voltou: devolvendo o servidor.");
    io.emit("server-moved");
    setTimeout(() => opts.onHandoff?.(), 1500);
  } else if (other.standIn) {
    log("Um substituto estava segurando o servidor: retomando.");
    publishLink(inviteLink);
  }
}
const watchTimer = setInterval(watchLink, 60 * 1000);
watchTimer.unref?.();

// avisa o link atual no endereco secreto do codigo (ntfy.sh), para o app dos amigos achar sozinho
function publishLink(text) {
  return fetch(NTFY_TOPIC, { method: "POST", body: text, headers: { Title: "lobby" } })
    .then((r) => { if (!r.ok) log("Aviso do link falhou (" + r.status + ")"); })
    .catch((e) => log("Aviso do link falhou: " + e.message));
}

return {
  port: PORT,
  config,
  get link() { return inviteLink; },
  codigo: config.codigo,
  get bridge() { return bridgeStatus(); },
  // chamado pelo app quando voce muda o bot nas configuracoes
  async reloadBridge(discordBot) {
    config.discordBot = discordBot || null;
    await startBridgeFromConfig();
    return bridgeStatus();
  },
  close() {
    clearInterval(watchTimer);
    bridge?.stop();
    clearInterval(publishTimer);
    // so avisa "desligado" se o aviso ainda for o meu (uma copia velha fechando nao apaga o servidor que esta no ar)
    if (inviteLink) fetch(NTFY_TOPIC + "/json?poll=1&since=all", { signal: AbortSignal.timeout(5000) }).then((r) => r.text()).then((t) => {
      let latest = null;
      for (const line of t.split("\n")) { try { const ev = JSON.parse(line); if (ev.event === "message") latest = ev.message; } catch {} }
      if (latest === inviteLink) publishLink("offline");
    }).catch(() => {});
    saveDbSync();
    tunnelProc?.kill();
    io.close();
    server.close();
  },
};
}

// ---------- rodando direto pelo terminal: node server.js [--tunnel] ----------
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const tunnel = process.argv.includes("--tunnel");
  const srv = await startServer({
    tunnel,
    log: (m) => console.log("  " + m),
    onLink: (url) => fs.writeFileSync(path.join(ROOT, "LINK.txt"), url + "\n"),
  });
  if (!tunnel) console.log("  Para gerar um link pela internet use: npm run online\n");
  const bye = () => { srv.close(); process.exit(); };
  process.on("SIGINT", bye);
  process.on("exit", () => srv.close());
}
