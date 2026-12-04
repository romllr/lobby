// Musica pedida de um canal comum (ex.: #geral) com a pessoa numa sala de voz (beta-ui item 1, 03-12-2026):
// o card tem que ser o MESMO de vinil aprovado (disco + braco, NO PRATO, pedido por, progresso, pausar/pular/volume,
// fila numerada 02...). Bug: fora da Sala do DJ ainda aparecia a vitrola antiga com o recibo "SETLIST DA KITTYBOT".
// Trocar de musica: o card anterior vira "♪ tocou X". Servidor local, dados temporarios, mudo, sem internet.
// SHOTS=<pasta> salva as telas.  Rodar: node tests/musica-card-canal.test.mjs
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

// audio de teste: 90 s de silencio em WAV
const wav = (() => { const sr = 8000, n = sr * 90, b = Buffer.alloc(44 + n * 2); b.write("RIFF", 0); b.writeUInt32LE(36 + n * 2, 4); b.write("WAVEfmt ", 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(sr, 24); b.writeUInt32LE(sr * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write("data", 36); b.writeUInt32LE(n * 2, 40); return b; })();
const audioSrv = http.createServer((req, res) => { res.writeHead(200, { "content-type": "audio/wav", "content-length": wav.length, "accept-ranges": "none" }); res.end(wav); }).listen(0);
const A = `http://127.0.0.1:${audioSrv.address().port}`;

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lobby-npcanal-"));
const PORT = 3099;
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
const cardInfo = (p) => p.evaluate(() => {
  const cards = [...document.querySelectorAll("#messages .dj-card")];
  const c = cards[cards.length - 1];
  return { n: cards.length, old: document.querySelectorAll("#messages .np-card").length, setlist: /SETLIST DA KITTYBOT/.test(document.querySelector("#messages").textContent),
    kicker: c?.querySelector(".dj-kicker")?.textContent || "", title: c?.querySelector(".dj-title")?.textContent || "", sub: c?.querySelector(".dj-sub")?.textContent || "",
    arm: !!c?.querySelector(".dj-arm"), prog: !!c?.querySelector(".dj-track"), btns: c ? c.querySelectorAll(".dj-btns button").length : 0, vol: !!c?.querySelector(".dj-vol input"),
    fila: c ? [...c.querySelectorAll(".dj-q")].map((q) => q.textContent) : [], hist: [...document.querySelectorAll("#messages .dj-hist, #messages .np-line")].map((h) => h.textContent) };
});
try {
  const ro = await login("Ro", "chave-ro-npc-0000000000000000001");
  const geral = await ro.evaluate(() => S.channels.find((c) => c.type === "text" && !c.dj && c.name === "geral")?.id || S.channels.find((c) => c.type === "text")?.id);
  await ro.evaluate(async () => { const vc = S.channels.find((c) => c.type === "voice"); openChannel(vc.id); await joinVoice(vc.id); });
  await ro.waitForTimeout(800);
  await ro.evaluate((id) => openChannel(id), geral);
  await ro.waitForTimeout(400);
  const say = (t) => ro.evaluate(([c, t]) => new Promise((r) => S.socket.emit("message", { channelId: c, text: t }, r)), [geral, t]);
  await say(`/tocar ${A}/Feelin%20Lovely.wav`);
  await ro.waitForSelector("#messages .dj-card", { timeout: 8000 }).catch(() => {});
  await ro.waitForTimeout(600);
  let c = await cardInfo(ro);
  ok(c.n === 1 && !c.old && !c.setlist, `pedido no #geral: card de vinil aprovado, sem a vitrola antiga (vinil ${c.n}, antiga ${c.old}, recibo ${c.setlist})`);
  ok(/NO PRATO/.test(c.kicker) && /Feelin Lovely/.test(c.title) && /pedido por Ro/.test(c.sub), `card: ${c.kicker} | ${c.title} | ${c.sub}`);
  ok(c.arm && c.prog && c.btns === 2 && c.vol, "disco com braço, progresso, pausar/pular e volume");
  await say(`/tocar ${A}/Another%20Weekend.wav`);
  await say(`/tocar ${A}/Lipstick.wav`);
  await ro.waitForTimeout(800);
  c = await cardInfo(ro);
  ok(c.fila.length === 2 && /^02Another Weekend/.test(c.fila[0]) && /^03Lipstick/.test(c.fila[1]) && c.n === 1, "fila numerada 02, 03 no card (um card só): " + c.fila.join(" / "));
  if (SHOTS) { await ro.mouse.move(10, 10); const b = await ro.locator("#messages .dj-card").last().boundingBox(); await ro.screenshot({ path: path.join(SHOTS, "card-geral.png"), clip: { x: b.x - 80, y: b.y - 40, width: b.width + 100, height: b.height + 60 } }); }
  await say("/pular");
  await ro.waitForTimeout(1000);
  c = await cardInfo(ro);
  ok(/Another Weekend/.test(c.title) && c.n === 1, "pulou: o card vivo mostra a próxima (" + c.title + ")");
  ok(c.hist.filter((h) => /tocou Feelin Lovely/i.test(h)).length === 1 && c.hist.some((h) => /Pediu Another Weekend/.test(h)), "os pedidos antigos viram uma linha cada, sem repetir (" + c.hist.join(" / ") + ")");
  await say("/parar");
  await ro.waitForTimeout(800);
  c = await cardInfo(ro);
  ok(c.n === 0 && c.hist.some((h) => /tocou Another Weekend/i.test(h)), "parou: o card vivo vira ♪ tocou Another Weekend (" + c.hist.join(" / ") + ")");
  ok(ro.errs.length === 0, "sem erros na página " + ro.errs.join(" | "));
} catch (e) { ok(false, "erro: " + (e?.stack || e)); }
finally { await browser.close(); audioSrv.close(); srv.close?.(); fs.rmSync(tmp, { recursive: true, force: true }); }
console.log(fails ? `${fails} FALHA(S)` : "Tudo ok");
process.exit(fails ? 1 : 0);
