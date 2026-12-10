// Leveza (10-12-2026): a foto de perfil em VIDEO (mp4) tocava em loop em TODO lugar onde aparecia (lista de membros,
// call, cada mensagem, painel de baixo) = um player de video por copia, todos ao mesmo tempo. Medido no PC dela com o
// Lobby so aberto: 1 GB na placa de video e ~60% de CPU na janela + ~60% na GPU. O GIF de perfil tambem animava em todo
// lugar (repinta sem fim). Mesma regra da 2.23 (etiquetas e efeitos de nome): parada, e so toca com o mouse em cima da
// foto/linha/mensagem/cartao, falando na call ou no cartao do perfil.
// No navegador de verdade (servidor local, dados temporarios, mudo). Rodar: node tests/avatar-video-pausa.test.mjs
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const PW = process.env.PLAYWRIGHT_PATH || path.join(os.homedir(), "motion-studio/node_modules/playwright/index.js");
const pwMod = await import(pathToFileURL(PW).href);
const { chromium } = pwMod.default ?? pwMod;

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lobby-avvid-"));
const PORT = 3197;
fs.writeFileSync(path.join(tmp, "config.json"), JSON.stringify({ nomeDoServidor: "Lobby", senha: "teste", porta: PORT }, null, 2));
// foto de perfil em video como o Lobby guarda (mp4 curto, sem som) e um GIF de perfil
const up = path.join(tmp, "data", "uploads");
fs.mkdirSync(up, { recursive: true });
execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc=size=128x128:rate=25:duration=2", "-pix_fmt", "yuv420p", "-c:v", "libx264", path.join(up, "av.mp4")]);
execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc=size=64x64:rate=10:duration=1", path.join(up, "av.gif")]);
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
  await p.evaluate(() => { localStorage.setItem("perfil", JSON.stringify({ chave: "chave-avv-000000000000000000001" })); localStorage.setItem("lobbySeenNotes", "99"); });
  await p.goto(`http://localhost:${PORT}`);
  await p.waitForSelector("#login:not([hidden]) #nameInput", { state: "visible" });
  await p.fill("#nameInput", "Ro");
  await p.fill("#passInput", "teste");
  await p.click("#loginForm button[type=submit]");
  await p.waitForSelector("#app:not([hidden])", { timeout: 15000 });
  await p.waitForFunction(() => typeof S !== "undefined" && S.me?.uid && S.channels?.length);
  await p.evaluate(() => document.querySelectorAll("dialog[open]").forEach((d) => d.close()));

  // Bia (foto em video) e Caio (GIF) mandando mensagens: uma foto por mensagem, como no chat de verdade
  await p.evaluate(() => {
    S.profiles.bia = { uid: "bia", name: "Bia", avatar: "/uploads/av.mp4", avatarPoster: null };
    S.profiles.caio = { uid: "caio", name: "Caio", avatar: "/uploads/av.gif" };
    const now = Date.now();
    S.messages[S.current] = Array.from({ length: 16 }, (_, i) => ({ id: "m" + i, channelId: S.current, author: i % 4 === 3 ? "Caio" : "Bia", authorKey: i % 4 === 3 ? "caio" : "bia", at: now - (16 - i) * 600000, text: "oi " + i }));
    renderMessages();
  });
  // mouse longe das mensagens (em cima do campo de texto)
  const box = await p.locator("#messages").boundingBox();
  await p.mouse.move(box.x + box.width / 2, box.y + box.height + 40);
  await p.waitForTimeout(1500);
  const state = () => p.evaluate(() => {
    const vs = [...document.querySelectorAll("#messages .avatar.vid > video")];
    const gifs = [...document.querySelectorAll("#messages .avatar.gif")];
    return {
      total: vs.length,
      tocando: vs.filter((v) => !v.paused).length,
      tocandoIds: vs.filter((v) => !v.paused).map((v) => v.closest(".msg")?.dataset.mid),
      gifs: gifs.length,
      gifsAnimando: gifs.filter((a) => /av\.gif/.test(getComputedStyle(a).backgroundImage)).length,
    };
  });
  let s = await state();
  ok(s.total >= 10, `fotos em video no chat (${s.total})`);
  ok(s.tocando === 0, `sem o mouse em cima, nenhuma foto em video toca (${s.tocando} tocando)`);
  ok(s.gifs >= 3 && s.gifsAnimando === 0, `sem o mouse em cima, nenhum GIF de perfil anima (${s.gifsAnimando}/${s.gifs})`);

  // mouse em cima de UMA mensagem da Bia: so a foto dela toca
  const alvo = p.locator('#messages .msg[data-mid="m13"]');
  await alvo.scrollIntoViewIfNeeded();
  await alvo.hover();
  await p.waitForTimeout(800);
  s = await state();
  ok(s.tocando === 1 && s.tocandoIds[0] === "m13", `mouse em cima da mensagem: so a foto dela toca (${JSON.stringify(s.tocandoIds)})`);

  // mouse em cima da mensagem do Caio: o GIF dele anima (e a da Bia para)
  await p.locator('#messages .msg[data-mid="m15"]').hover();
  await p.waitForTimeout(800);
  s = await state();
  ok(s.gifsAnimando === 1, `mouse em cima da mensagem com GIF: so esse GIF anima (${s.gifsAnimando})`);
  ok(s.tocando === 0, `tirou o mouse da mensagem da Bia: a foto em video parou (${s.tocando} tocando)`);

  // de volta na Bia e depois sai: para e volta ao comeco (sem congelar no meio)
  await alvo.hover();
  await p.waitForTimeout(900);
  await p.mouse.move(box.x + box.width / 2, box.y + box.height + 40);
  await p.waitForTimeout(600);
  const fim = await p.evaluate(() => { const v = document.querySelector('#messages .msg[data-mid="m13"] .avatar.vid > video'); return { pausado: v.paused, t: v.currentTime }; });
  ok(fim.pausado && fim.t < 0.05, `tirou o mouse: a foto para no comeco (${JSON.stringify(fim)})`);

  // falando na call: a foto de quem fala toca sem precisar do mouse
  await p.evaluate(() => { document.querySelector('#messages .msg[data-mid="m12"]').classList.add("speaking"); AvPlay.syncIn(document.querySelector('#messages .msg[data-mid="m12"]')); });
  await p.waitForTimeout(600);
  s = await state();
  ok(s.tocando === 1 && s.tocandoIds[0] === "m12", `falando: a foto toca sozinha (${JSON.stringify(s.tocandoIds)})`);
  await p.evaluate(() => { document.querySelector('#messages .msg[data-mid="m12"]').classList.remove("speaking"); AvPlay.syncIn(document.querySelector('#messages .msg[data-mid="m12"]')); });
  await p.waitForTimeout(400);
  s = await state();
  ok(s.tocando === 0, `parou de falar: a foto para (${s.tocando} tocando)`);

  // cartao do perfil aberto: a foto toca sempre (como no Discord)
  const card = await p.evaluate(async () => {
    const c = document.createElement("div"); c.className = "ucard"; c.id = "testeCard";
    c.style.cssText = "position:fixed;left:900px;top:20px;width:200px;height:200px";
    c.append(avatarEl(S.profiles.bia, "lg"));
    document.body.append(c);
    await new Promise((r) => setTimeout(r, 700));
    const v = c.querySelector("video"); const r = !!v && !v.paused; c.remove(); return r;
  });
  ok(card, "cartao do perfil: a foto em video toca sem o mouse");

  // Lobby escondido (minimizado / jogo na frente) com o mouse em cima: para tudo
  await alvo.hover();
  await p.waitForTimeout(500);
  await p.evaluate(() => { Object.defineProperty(document, "hidden", { configurable: true, get: () => true }); Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" }); document.dispatchEvent(new Event("visibilitychange")); });
  await p.waitForTimeout(500);
  s = await state();
  ok(s.tocando === 0, `Lobby escondido: nenhuma foto em video tocando (${s.tocando})`);
  await p.evaluate(() => { delete document.hidden; delete document.visibilityState; document.dispatchEvent(new Event("visibilitychange")); });

  // trocar de canal e voltar varias vezes nao acumula fotos presas na memoria
  const leak = await p.evaluate(async () => {
    const other = S.channels.find((c) => c.type === "text" && c.id !== S.current), back = S.current;
    for (let i = 0; i < 5; i++) { openChannel(other.id); await new Promise((r) => setTimeout(r, 150)); openChannel(back); await new Promise((r) => setTimeout(r, 150)); }
    return typeof AvPlay === "object" ? AvPlay.vis.size : -1;
  });
  ok(leak >= 0 && leak <= 30, `trocar de canal nao acumula fotos na memoria (${leak} vistas)`);
  ok(!errs.length, "sem erros na página " + errs.join(" | "));
} catch (e) { ok(false, "erro: " + (e?.stack || e)); }
await browser.close();
srv.close?.();
fs.rmSync(tmp, { recursive: true, force: true });
console.log(fails ? `${fails} FALHA(S)` : "Tudo ok");
process.exit(fails ? 1 : 0);
