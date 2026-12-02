// Lobby central (01-12-2026): conversas privadas fora dos servidores, como no Discord.
// A conversa e com a pessoa, nao com um servidor: cada um tem UMA identidade em todo o Lobby (guid),
// tirada de uma chave que so o app de cada pessoa tem (HMAC do segredo dela com "lobby-central").
// O guid e publico (os servidores mostram, para abrir a conversa); a chave nunca sai do app.
// Guarda: quem e quem (nome, cor, foto pequena) e as conversas. Nada de servidor, nada de senha.
// Rodar sozinho: node central.js   (porta CENTRAL_PORT ou 3100; dados em CENTRAL_DATA ou ./data-central)
import express from "express";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { Server } from "socket.io";
import { fabrica } from "./servidores.js";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
export const guidOf = (chave) => "g:" + crypto.createHash("sha256").update(String(chave)).digest("hex").slice(0, 20);
const GUID_RE = /^g:[0-9a-f]{20}$/;
const MAX_MSGS = 1000; // por conversa
const MAX_TEXT = 2000;
const MAX_AVATAR = 300 * 1024; // foto pequena em data: (a grande fica nos servidores)

export async function startCentral(opts = {}) {
  const log = opts.log || console.log;
  const DATA_DIR = opts.dataDir || process.env.CENTRAL_DATA || path.join(ROOT, "data-central");
  const DB_FILE = path.join(DATA_DIR, "central.json");
  fs.mkdirSync(DATA_DIR, { recursive: true });
  let db = { users: {}, dms: {} };
  try { db = { users: {}, dms: {}, ...JSON.parse(fs.readFileSync(DB_FILE, "utf8")) }; } catch {}
  let saveT = null;
  const saveDb = () => {
    clearTimeout(saveT);
    saveT = setTimeout(() => {
      const tmp = DB_FILE + ".tmp";
      fs.writeFileSync(tmp, JSON.stringify(db));
      fs.renameSync(tmp, DB_FILE);
    }, 400);
  };
  const flush = () => { if (saveT) { clearTimeout(saveT); saveT = null; fs.writeFileSync(DB_FILE, JSON.stringify(db)); } };

  const app = express();
  app.disable("x-powered-by");
  app.get("/saude", (_req, res) => res.json({ ok: true }));
  const server = http.createServer(app);
  // atras do Caddy em /central: o caminho do socket.io vem de fora (CENTRAL_PATH=/central)
  const base = (opts.basePath ?? process.env.CENTRAL_PATH ?? "").replace(/\/$/, "");
  const io = new Server(server, { path: base + "/socket.io", maxHttpBufferSize: 512 * 1024, cors: { origin: true } });

  // servidores criados pelo Lobby (01-12-2026): 1 por pessoa, todos rodando aqui. Quem pede prova quem e pela chave
  // da central (so o app de cada pessoa tem). Endereco de cada servidor: CENTRAL_SERVIDOR_URL com {codigo} e {porta}
  // (na VPS, o subdominio dele); sem isso, http://localhost:<porta> (teste no PC).
  const tpl = opts.servidorUrl ?? process.env.CENTRAL_SERVIDOR_URL ?? "";
  const fab = fabrica({
    dir: opts.servidoresDir || path.join(DATA_DIR, "servidores"),
    portaBase: Number(opts.portaBase ?? process.env.CENTRAL_PORTA_BASE ?? 3200),
    limite: Number(opts.limiteServidores ?? process.env.CENTRAL_MAX_SERVIDORES ?? 20),
    url: tpl ? (codigo, porta) => tpl.replace("{codigo}", codigo).replace("{porta}", porta) : undefined,
    log,
  });
  const quem = (req) => { const k = String(req.get("x-central-chave") || ""); return k.length >= 32 ? guidOf(k) : null; };
  const criando = new Set();
  app.get(base + "/servidores/meu", (req, res) => { const g = quem(req); if (!g) return res.sendStatus(403); res.json({ ok: true, servidor: fab.meu(g) }); });
  app.post(base + "/servidores/criar", express.json({ limit: "9mb" }), async (req, res) => {
    const g = quem(req);
    if (!g) return res.sendStatus(403);
    if (criando.has(g)) return res.json({ ok: false, erro: "Já estou criando o seu servidor." });
    criando.add(g);
    try { res.json(await fab.criar(g, req.body || {})); } finally { criando.delete(g); }
  });

  const clean = (s, n) => String(s ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, n);
  const cleanColor = (c) => (typeof c === "string" && /^[#a-z0-9]{1,24}$/i.test(c) ? c : null);
  const cleanAvatar = (a) => (typeof a === "string" && /^data:image\/(png|jpeg|gif|webp);base64,/.test(a) && a.length <= MAX_AVATAR ? a : null);
  const dmIdOf = (a, b) => "d_" + crypto.createHash("sha256").update([a, b].sort().join("|")).digest("hex").slice(0, 16);
  const online = new Map(); // guid -> quantos sockets
  const userView = (g) => { const u = db.users[g] || {}; return { guid: g, name: u.name || "Alguém", color: u.color || null, avatar: u.avatar || null, online: (online.get(g) || 0) > 0 }; };
  const otherOf = (dm, me) => (dm.a === me ? dm.b : dm.a);
  const summary = (id, me) => {
    const dm = db.dms[id];
    const last = dm.msgs[dm.msgs.length - 1] || null;
    const lido = dm.read?.[me] || 0;
    return {
      id, outro: userView(otherOf(dm, me)),
      ultima: last ? { text: last.text, at: last.at, minha: last.author === me } : null,
      naoLidas: dm.msgs.filter((m) => m.author !== me && m.at > lido).length,
      lidoPeloOutro: dm.read?.[otherOf(dm, me)] || 0,
    };
  };
  const listOf = (me) => Object.keys(db.dms).filter((id) => db.dms[id].a === me || db.dms[id].b === me)
    .map((id) => summary(id, me)).sort((x, y) => (y.ultima?.at || 0) - (x.ultima?.at || 0));
  // limite de mensagens: 12 a cada 6 s por pessoa
  const rate = new Map();
  const allowed = (g) => { const now = Date.now(); const l = (rate.get(g) || []).filter((t) => now - t < 6000); l.push(now); rate.set(g, l); return l.length <= 12; };

  io.use((socket, next) => {
    const { chave } = socket.handshake.auth || {};
    if (!chave || String(chave).length < 32) return next(new Error("chave"));
    socket.data.guid = guidOf(chave);
    next();
  });

  io.on("connection", (socket) => {
    const me = socket.data.guid;
    const a = socket.handshake.auth || {};
    const u = (db.users[me] ||= {});
    const nome = clean(a.nome, 32);
    if (nome) u.name = nome;
    if ("cor" in a) u.color = cleanColor(a.cor);
    if ("avatar" in a) u.avatar = cleanAvatar(a.avatar);
    u.visto = Date.now();
    saveDb();
    socket.join(me);
    online.set(me, (online.get(me) || 0) + 1);
    const tellPartners = () => { for (const id of Object.keys(db.dms)) { const dm = db.dms[id]; if (dm.a === me || dm.b === me) io.to(otherOf(dm, me)).emit("presenca", userView(me)); } };
    if (online.get(me) === 1) tellPartners();
    socket.emit("eu", { guid: me });
    socket.emit("conversas", listOf(me));

    socket.on("perfil", (p = {}) => {
      if (p.nome) u.name = clean(p.nome, 32);
      if ("cor" in p) u.color = cleanColor(p.cor);
      if ("avatar" in p) u.avatar = cleanAvatar(p.avatar);
      saveDb();
      tellPartners();
    });
    // abre (ou cria) a conversa com alguem; o nome vem de quem abriu se a pessoa ainda nunca entrou no central
    socket.on("abrir", ({ guid, nome, cor } = {}, ack) => {
      if (typeof ack !== "function") return;
      if (!GUID_RE.test(String(guid)) || guid === me) return ack({ ok: false, erro: "Pessoa inválida." });
      if (!db.users[guid]) db.users[guid] = { name: clean(nome, 32) || "Alguém", color: cleanColor(cor) };
      const id = dmIdOf(me, guid);
      if (!db.dms[id]) { db.dms[id] = { a: me, b: guid, msgs: [], read: {}, criada: Date.now() }; saveDb(); }
      ack({ ok: true, conversa: summary(id, me), msgs: db.dms[id].msgs.slice(-100) });
    });
    socket.on("historico", ({ id, antes } = {}, ack) => {
      if (typeof ack !== "function") return;
      const dm = db.dms[id];
      if (!dm || (dm.a !== me && dm.b !== me)) return ack({ ok: false });
      const list = antes ? dm.msgs.filter((m) => m.at < antes) : dm.msgs;
      ack({ ok: true, msgs: list.slice(-100) });
    });
    socket.on("enviar", ({ id, text } = {}, ack) => {
      const done = typeof ack === "function" ? ack : () => {};
      const dm = db.dms[id];
      if (!dm || (dm.a !== me && dm.b !== me)) return done({ ok: false, erro: "Conversa não encontrada." });
      const t = String(text ?? "").replace(/\r/g, "").trim().slice(0, MAX_TEXT);
      if (!t) return done({ ok: false });
      if (!allowed(me)) return done({ ok: false, erro: "Muitas mensagens seguidas. Aguarde alguns segundos." });
      const msg = { id: crypto.randomBytes(8).toString("hex"), author: me, text: t, at: Date.now() };
      dm.msgs.push(msg);
      if (dm.msgs.length > MAX_MSGS) dm.msgs.splice(0, dm.msgs.length - MAX_MSGS);
      (dm.read ||= {})[me] = msg.at;
      saveDb();
      for (const g of [dm.a, dm.b]) io.to(g).emit("mensagem", { id, msg, conversa: summary(id, g) });
      done({ ok: true, msg });
    });
    socket.on("lido", ({ id, at } = {}) => {
      const dm = db.dms[id];
      if (!dm || (dm.a !== me && dm.b !== me)) return;
      const t = Math.min(Number(at) || 0, Date.now());
      if (!(t > (dm.read?.[me] || 0))) return;
      (dm.read ||= {})[me] = t;
      saveDb();
      io.to(me).emit("conversa", summary(id, me));
      io.to(otherOf(dm, me)).emit("visto", { id, at: t });
    });
    socket.on("digitando", ({ id } = {}) => {
      const dm = db.dms[id];
      if (!dm || (dm.a !== me && dm.b !== me)) return;
      io.to(otherOf(dm, me)).emit("digitando", { id, guid: me });
    });
    socket.on("disconnect", () => {
      const n = (online.get(me) || 1) - 1;
      if (n > 0) online.set(me, n);
      else { online.delete(me); u.visto = Date.now(); saveDb(); tellPartners(); }
    });
  });

  const PORT = Number(opts.port ?? process.env.CENTRAL_PORT ?? 3100);
  await new Promise((ok, fail) => { server.once("error", fail); server.listen(PORT, opts.host || "127.0.0.1", ok); });
  const port = server.address().port;
  log(`Lobby central em http://127.0.0.1:${port}${base}`);
  await fab.ligarTodos();
  return { port, close: () => { flush(); fab.fechar(); io.close(); server.close(); }, db: () => db };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const c = await startCentral();
  for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => { c.close(); process.exit(0); });
}
