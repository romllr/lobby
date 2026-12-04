// Botoes pausar/pular do card de vinil (04-12-2026). Bug: com a musica tocando numa SALA DE VOZ (pedida do #geral), os
// botoes do card nao faziam nada (o servidor so aceitava pausar/pular da Sala do DJ). Pedido dela junto: quando alguem
// pausa, volta ou pula, a KittyBot avisa no canal da musica. E o card de ALBUM ficava com a capa cinza vazia (o Spotify
// sem chave nao manda a capa do album no mesmo lugar da playlist) e o "FAIXA n DE total" sumia quando o nome era longo.
// Servidor local, dados temporarios, mudo, sem internet.  Rodar: node tests/musica-botoes.test.mjs
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const PW = process.env.PLAYWRIGHT_PATH || path.join(os.homedir(), "motion-studio/node_modules/playwright/index.js");
const pwMod = await import(pathToFileURL(PW).href);
const { chromium } = pwMod.default ?? pwMod;
const SHOTS = process.env.SHOTS || "";

const wav = (() => { const sr = 8000, n = sr * 90, b = Buffer.alloc(44 + n * 2); b.write("RIFF", 0); b.writeUInt32LE(36 + n * 2, 4); b.write("WAVEfmt ", 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(sr, 24); b.writeUInt32LE(sr * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write("data", 36); b.writeUInt32LE(n * 2, 40); return b; })();
const audioSrv = http.createServer((req, res) => { res.writeHead(200, { "content-type": "audio/wav", "content-length": wav.length, "accept-ranges": "none" }); res.end(wav); }).listen(0);
const A = `http://127.0.0.1:${audioSrv.address().port}`;

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lobby-mbtn-"));
const PORT = 3088;
fs.writeFileSync(path.join(tmp, "config.json"), JSON.stringify({ nomeDoServidor: "Lobby", senha: "teste", porta: PORT }, null, 2));
const { startServer } = await import(pathToFileURL(path.join(ROOT, "server.js")).href);
const srv = await startServer({ configPath: path.join(tmp, "config.json"), dataDir: path.join(tmp, "data"), log: () => {} });

let fails = 0;
const ok = (cond, msg) => { console.log((cond ? "  ok   " : "  FALHA ") + msg); if (!cond) fails++; };
const browser = await chromium.launch({ args: ["--mute-audio", "--autoplay-policy=no-user-gesture-required", "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"] });
async function login(name, chave) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 }, reducedMotion: "reduce" });
  const p = await ctx.newPage();
  p.errs = [];
  p.on("pageerror", (e) => p.errs.push(e.message));
  await p.goto(`http://localhost:${PORT}`);
  await p.evaluate((k) => { localStorage.setItem("perfil", JSON.stringify({ chave: k })); localStorage.setItem("lobbySeenNotes", "99"); }, chave);
  await p.goto(`http://localhost:${PORT}`);
  const form = await p.waitForSelector("#login:not([hidden]) #nameInput", { state: "visible", timeout: 5000 }).catch(() => null);
  if (form) { await p.fill("#nameInput", name); await p.fill("#passInput", "teste"); await p.click("#loginForm button[type=submit]"); }
  await p.waitForSelector("#app:not([hidden])", { timeout: 15000 });
  await p.waitForFunction(() => typeof S !== "undefined" && S.me?.uid && S.channels?.length);
  await p.evaluate(() => document.querySelectorAll("dialog[open]").forEach((d) => d.close()));
  return p;
}
const kitty = (p) => p.evaluate(() => (S.messages[S.current] || []).filter((m) => m.authorKey === "bot:kitty" && !m.np && !m.npDj && !m.djReply).map((m) => m.text));
const card = (p) => p.evaluate(() => { const c = [...document.querySelectorAll("#messages .dj-card")].pop(); return c ? { title: c.querySelector(".dj-title").textContent, paused: c.classList.contains("paused"), pauseOff: c.querySelectorAll(".dj-btn")[0].disabled, skipOff: c.querySelectorAll(".dj-btn")[1].disabled } : null; });
const vcState = (p, vc) => p.evaluate((vc) => { const s = window.KittyMusic.state.get(vc); return { paused: !!s?.pausedAt, title: s?.current?.title || "" }; }, vc);
try {
  const ro = await login("Ro", "chave-ro-mbtn-000000000000000001");
  const bia = await login("Bia", "chave-bia-mbtn-00000000000000002");
  const geral = await ro.evaluate(() => S.channels.find((c) => c.type === "text" && !c.dj && c.name === "geral")?.id || S.channels.find((c) => c.type === "text")?.id);
  const vc = await ro.evaluate(() => S.channels.find((c) => c.type === "voice").id);
  for (const p of [ro, bia]) {
    await p.evaluate(async (vc) => { openChannel(vc); await joinVoice(vc); }, vc);
    await p.waitForTimeout(600);
    await p.evaluate((id) => openChannel(id), geral);
  }
  await ro.waitForTimeout(400);
  const say = (t) => ro.evaluate(([c, t]) => new Promise((r) => S.socket.emit("message", { channelId: c, text: t }, r)), [geral, t]);
  await say(`/tocar ${A}/Feelin%20Lovely.wav`);
  await say(`/tocar ${A}/Another%20Weekend.wav`);
  await say(`/tocar ${A}/Lipstick.wav`);
  await ro.waitForSelector("#messages .dj-card", { timeout: 8000 }).catch(() => {});
  await ro.waitForTimeout(800);
  const k0 = (await kitty(ro)).length;

  // 1) Ro pausa pelo botao do card (musica da sala de voz, card no #geral)
  await ro.click("#messages .dj-card >> nth=-1 >> .dj-btn >> nth=0");
  await ro.waitForTimeout(800);
  let s = await vcState(bia, vc);
  ok(s.paused, "botao pausar do card pausa a musica da sala de voz (todo mundo ve pausado)");
  ok((await card(bia))?.paused, "o card da Bia mostra o disco parado");
  let k = (await kitty(bia)).slice(k0);
  ok(k.some((t) => /Ro pausou/.test(t) && /Feelin Lovely/.test(t)), "a KittyBot avisa no canal: " + k.join(" / "));
  // 2) Ro volta
  await ro.click("#messages .dj-card >> nth=-1 >> .dj-btn >> nth=0");
  await ro.waitForTimeout(800);
  s = await vcState(bia, vc);
  ok(!s.paused, "clicar de novo volta a tocar");
  k = (await kitty(bia)).slice(k0);
  ok(k.some((t) => /Ro voltou/.test(t)), "a KittyBot avisa que voltou: " + k.join(" / "));
  // 3) Bia nao pausa a musica da Ro, mas pula (na sala de voz qualquer um pula, igual o /pular)
  const bc = await card(bia);
  ok(bc && bc.pauseOff && !bc.skipOff, `Bia: pausar desligado, pular ligado (${JSON.stringify(bc)})`);
  await bia.click("#messages .dj-card >> nth=-1 >> .dj-btn >> nth=1");
  await ro.waitForTimeout(2000);
  s = await vcState(ro, vc);
  ok(/Another Weekend/.test(s.title), "botao pular do card pula para a proxima (" + s.title + ")");
  k = (await kitty(ro)).slice(k0);
  ok(k.some((t) => /Bia pulou/.test(t) && /Feelin Lovely/.test(t)), "a KittyBot avisa quem pulou: " + k.join(" / "));
  ok(/Another Weekend/.test((await card(ro))?.title || ""), "o card vivo mostra a proxima");
  // 4) quem nao esta na sala nem pediu nao mexe (pedido falso direto pelo socket)
  const ze = await login("Ze", "chave-ze-mbtn-000000000000000003");
  await ze.evaluate((vc) => { S.socket.emit("dj-skip", { channelId: vc }); S.socket.emit("dj-pause", { channelId: vc }); }, vc);
  await ro.waitForTimeout(800);
  s = await vcState(ro, vc);
  ok(/Another Weekend/.test(s.title) && !s.paused, "quem nao esta na sala nao pausa nem pula (" + JSON.stringify(s) + ")");

  // 5) Sala do DJ (fora da call: na call o link vai para a sala de voz): pausar pelo botao tambem avisa no canal
  await ro.evaluate(() => leaveVoice());
  await ro.waitForTimeout(500);
  await ro.evaluate(() => new Promise((r) => { S.socket.emit("create-channel", { name: "musica", type: "text" }); setTimeout(r, 500); }));
  const djId = await ro.evaluate(() => S.channels.find((c) => c.name === "musica").id);
  await ro.evaluate((id) => S.socket.emit("channel-update", { id, dj: true }), djId);
  await ro.waitForTimeout(400);
  await ro.evaluate((id) => openChannel(id), djId);
  await ro.waitForTimeout(400);
  await ro.evaluate(([c, u]) => new Promise((r) => S.socket.emit("message", { channelId: c, text: u }, r)), [djId, `${A}/Dreams.wav`]);
  await ro.waitForSelector("#messages .dj-card", { timeout: 8000 }).catch(() => {});
  await ro.waitForTimeout(800);
  await ro.click("#messages .dj-card >> nth=-1 >> .dj-btn >> nth=0");
  await ro.waitForTimeout(800);
  k = await kitty(ro);
  ok(k.some((t) => /Ro pausou/.test(t) && /Dreams/.test(t)), "Sala do DJ: a KittyBot avisa a pausa: " + k.join(" / "));
  await ro.click("#messages .dj-card >> nth=-1 >> .dj-btn >> nth=0");
  await ro.waitForTimeout(500);

  // 6) card de album: capa cinza vazia e "FAIXA n DE total" cortado
  const alb = await ro.evaluate(() => {
    const box = document.createElement("div");
    box.style.cssText = "position:fixed;left:300px;top:100px;width:820px;z-index:9999";
    document.body.append(box);
    const pl = { key: "k", name: "No, I'm not a Human (Original Soundtrack)", owner: "Max Specter", cover: "", total: 33, n: 1, type: "album" };
    const c = djCard({ npDj: "x", npItem: { id: "a1", title: "Peace of Mind - Intro", author: "Max Specter", by: "Ro", src: "spotify", vid: "abc", cover: "", pl } });
    box.append(c);
    const k = c.querySelector(".dj-kicker");
    const suf = k.querySelector(".dj-kn") ? k.lastElementChild : null;
    const r = { sleeve: getComputedStyle(c.querySelector(".dj-kicker .dj-kc")).backgroundImage, noSleeve: !c.querySelector(".dj-sleeve"), deckW: Math.round(c.querySelector(".dj-deck").getBoundingClientRect().width), kicker: k.textContent, sub: c.querySelector(".dj-sub").textContent,
      sufVisible: suf ? suf.getBoundingClientRect().right <= k.getBoundingClientRect().right + 1 && suf.getBoundingClientRect().width > 0 : false };
    return r;
  });
  if (SHOTS) await ro.screenshot({ path: path.join(SHOTS, "album.png"), clip: { x: 290, y: 90, width: 840, height: 260 } });
  ok(/url\(/.test(alb.sleeve), "album sem capa da lista: a capinha ao lado do nome usa a da musica (" + alb.sleeve.slice(0, 60) + ")");
  ok(alb.noSleeve && alb.deckW === 168, `escolha E: vitrola limpa, sem capa por cima (${alb.deckW}px)`);
  ok(/FAIXA 1 DE 33/.test(alb.kicker) && alb.sufVisible, "nome longo: 'FAIXA 1 DE 33' continua visivel (" + alb.kicker + ")");
  ok(!/álbum de Max Specter/.test(alb.sub), "sem repetir o artista ('Max Specter · álbum de Max Specter'): " + alb.sub);
  for (const p of [ro, bia, ze]) ok(!p.errs.length, "sem erros na pagina " + p.errs.join(" | "));
} catch (e) { ok(false, "erro: " + (e?.stack || e)); }
await browser.close();
srv.close?.();
audioSrv.close();
fs.rmSync(tmp, { recursive: true, force: true });
console.log(fails ? `${fails} FALHA(S)` : "Tudo ok");
process.exit(fails ? 1 : 0);
