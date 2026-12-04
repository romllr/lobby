// Leveza (04-12-2026): os GIFs do chat (videos em loop) tocavam TODOS ao mesmo tempo, inclusive os que estao fora
// da tela (historico de ate 150 mensagens) e com o Lobby escondido/minimizado (jogando) = CPU, GPU e memoria gastos
// a toa. Agora, como no Discord, so tocam os que aparecem na tela com a janela visivel; o resto fica parado.
// No navegador de verdade (servidor local, dados temporarios, mudo). Rodar: node tests/gif-pausa.test.mjs
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const PW = process.env.PLAYWRIGHT_PATH || path.join(os.homedir(), "motion-studio/node_modules/playwright/index.js");
const pwMod = await import(pathToFileURL(PW).href);
const { chromium } = pwMod.default ?? pwMod;

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lobby-gif-"));
const PORT = 3096;
fs.writeFileSync(path.join(tmp, "config.json"), JSON.stringify({ nomeDoServidor: "Lobby", senha: "teste", porta: PORT }, null, 2));
// um "GIF" como o Lobby guarda (mp4 curto, sem som): 2 s, 320x240
fs.mkdirSync(path.join(tmp, "data", "uploads"), { recursive: true });
execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc=size=320x240:rate=25:duration=2", "-pix_fmt", "yuv420p", "-c:v", "libx264", path.join(tmp, "data", "uploads", "gif.mp4")]);
const { startServer } = await import(pathToFileURL(path.join(ROOT, "server.js")).href);
const srv = await startServer({ configPath: path.join(tmp, "config.json"), dataDir: path.join(tmp, "data"), log: () => {} });

let fails = 0;
const ok = (cond, msg) => { console.log((cond ? "  ok   " : "  FALHA ") + msg); if (!cond) fails++; };
const browser = await chromium.launch({ args: ["--mute-audio", "--autoplay-policy=no-user-gesture-required"] });
try {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const p = await ctx.newPage();
  const errs = [];
  p.on("pageerror", (e) => errs.push(e.message));
  await p.goto(`http://localhost:${PORT}`);
  await p.evaluate(() => { localStorage.setItem("perfil", JSON.stringify({ chave: "chave-gif-000000000000000000001" })); localStorage.setItem("lobbySeenNotes", "99"); });
  await p.goto(`http://localhost:${PORT}`);
  await p.waitForSelector("#login:not([hidden]) #nameInput", { state: "visible" });
  await p.fill("#nameInput", "Ro");
  await p.fill("#passInput", "teste");
  await p.click("#loginForm button[type=submit]");
  await p.waitForSelector("#app:not([hidden])", { timeout: 15000 });
  await p.waitForFunction(() => typeof S !== "undefined" && S.me?.uid && S.channels?.length);
  await p.evaluate(() => document.querySelectorAll("dialog[open]").forEach((d) => d.close()));

  // canal com 40 GIFs no historico
  await p.evaluate(() => {
    const now = Date.now();
    S.messages[S.current] = Array.from({ length: 40 }, (_, i) => ({ id: "g" + i, channelId: S.current, author: "Bia", authorKey: "bia", at: now - (40 - i) * 60000, text: "gif " + i, media: [{ url: "/uploads/gif.mp4", video: true, gif: true }] }));
    renderMessages();
  });
  await p.waitForTimeout(2500);
  const state = () => p.evaluate(() => {
    const box = document.querySelector("#messages").getBoundingClientRect();
    const vs = [...document.querySelectorAll("#messages video.att")];
    const on = (v) => { const r = v.getBoundingClientRect(); return r.bottom > box.top && r.top < box.bottom; };
    return { total: vs.length, tocando: vs.filter((v) => !v.paused).length, foraTocando: vs.filter((v) => !on(v) && !v.paused).length, naTelaParado: vs.filter((v) => on(v) && v.paused).length, naTela: vs.filter(on).length };
  });
  let s = await state();
  ok(s.total === 40, `40 GIFs no chat (${s.total})`);
  ok(s.foraTocando === 0, `GIFs fora da tela ficam parados (${s.foraTocando} tocando fora da tela)`);
  ok(s.naTela > 0 && s.naTelaParado === 0, `GIFs que aparecem na tela tocam (${s.naTela - s.naTelaParado}/${s.naTela})`);

  // rolar para cima: os de cima passam a tocar, os de baixo param
  await p.evaluate(() => { document.querySelector("#messages").scrollTop = 0; });
  await p.waitForTimeout(1200);
  s = await state();
  ok(s.foraTocando === 0 && s.naTela > 0 && s.naTelaParado === 0, `rolando o chat: toca so o que aparece (${JSON.stringify(s)})`);

  // Lobby escondido (minimizado / jogo na frente): todos param; voltou: os da tela voltam a tocar
  await p.evaluate(() => { Object.defineProperty(document, "hidden", { configurable: true, get: () => true }); Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" }); document.dispatchEvent(new Event("visibilitychange")); });
  await p.waitForTimeout(800);
  s = await state();
  ok(s.tocando === 0, `Lobby escondido: nenhum GIF tocando (${s.tocando})`);
  await p.evaluate(() => { delete document.hidden; delete document.visibilityState; document.dispatchEvent(new Event("visibilitychange")); });
  await p.waitForTimeout(800);
  s = await state();
  ok(s.naTela > 0 && s.naTelaParado === 0, `Lobby de volta: os GIFs da tela voltam a tocar (${s.naTela - s.naTelaParado}/${s.naTela})`);

  // mensagem nova com GIF chegando embaixo: toca quando aparece
  await p.evaluate(() => { document.querySelector("#messages").scrollTop = 1e9; });
  await p.waitForTimeout(600);
  await p.evaluate(() => { const m = { id: "gnew", channelId: S.current, author: "Bia", authorKey: "bia", at: Date.now(), text: "novo", media: [{ url: "/uploads/gif.mp4", video: true, gif: true }] }; S.messages[S.current].push(m); appendMessage?.(m) ?? renderMessages(); });
  await p.waitForTimeout(1500);
  const novo = await p.evaluate(() => { const v = document.querySelector('#messages [data-id="gnew"] video, #messages .msg:last-child video'); return v ? !v.paused : null; });
  ok(novo === true, "GIF de mensagem nova que aparece na tela toca");

  // trocar de canal e voltar varias vezes nao acumula videos presos na memoria
  const leak = await p.evaluate(async () => {
    const other = S.channels.find((c) => c.type === "text" && c.id !== S.current), back = S.current;
    for (let i = 0; i < 5; i++) { openChannel(other.id); await new Promise((r) => setTimeout(r, 150)); openChannel(back); await new Promise((r) => setTimeout(r, 150)); }
    return typeof GifPlay === "object" ? GifPlay.vis.size : -1;
  });
  ok(leak >= 0 && leak <= 41, `trocar de canal nao acumula GIFs na memoria (${leak} vistos)`);
  ok(!errs.length, "sem erros na página " + errs.join(" | "));
} catch (e) { ok(false, "erro: " + (e?.stack || e)); }
await browser.close();
srv.close?.();
fs.rmSync(tmp, { recursive: true, force: true });
console.log(fails ? `${fails} FALHA(S)` : "Tudo ok");
process.exit(fails ? 1 : 0);
