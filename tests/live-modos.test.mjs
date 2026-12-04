// Transmissao com os modos de ver (beta-ui item 2, estilo A: barra no video como no Discord), no navegador de verdade
// (servidor local, dados temporarios, mudo). Bia e Caio transmitem uma tela falsa (canvas); Ro assiste:
//  - o video nunca e cortado (contain); barra no video ao passar o mouse: AO VIVO + nome em cima, volume + modos embaixo
//  - Expandir (E), Modo cinema (C e clique duplo), Janela flutuante (P / sair da sala assistindo), Outra janela (O), Esc volta
//  - duas lives: lado a lado, cada uma com o seu volume; clicar em uma expande ela
// SHOTS=<pasta> salva as telas.  Rodar: node tests/live-modos.test.mjs
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const PW = process.env.PLAYWRIGHT_PATH || path.join(os.homedir(), "motion-studio/node_modules/playwright/index.js");
const pwMod = await import(pathToFileURL(PW).href);
const { chromium } = pwMod.default ?? pwMod;
const SHOTS = process.env.SHOTS || "";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lobby-live-"));
const PORT = 3091;
fs.writeFileSync(path.join(tmp, "config.json"), JSON.stringify({ nomeDoServidor: "Lobby", senha: "teste", porta: PORT }, null, 2));
const { startServer } = await import(pathToFileURL(path.join(ROOT, "server.js")).href);
const srv = await startServer({ configPath: path.join(tmp, "config.json"), dataDir: path.join(tmp, "data"), log: () => {} });

let fails = 0;
const ok = (cond, msg) => { console.log((cond ? "  ok   " : "  FALHA ") + msg); if (!cond) fails++; };
const browser = await chromium.launch({ args: ["--mute-audio", "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", "--autoplay-policy=no-user-gesture-required"] });
async function login(name, chave) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
  const p = await ctx.newPage();
  p.errs = [];
  p.on("pageerror", (e) => p.errs.push(e.message));
  await p.goto(`http://localhost:${PORT}`);
  await p.evaluate((k) => { localStorage.setItem("perfil", JSON.stringify({ chave: k })); localStorage.setItem("lobbySeenNotes", "99"); }, chave);
  await p.goto(`http://localhost:${PORT}`);
  await p.waitForSelector("#login:not([hidden]) #nameInput", { state: "visible" });
  await p.fill("#nameInput", name);
  await p.fill("#passInput", "teste");
  await p.click("#loginForm button[type=submit]");
  await p.waitForSelector("#app:not([hidden])", { timeout: 15000 });
  await p.waitForFunction(() => typeof S !== "undefined" && S.me?.uid && S.channels?.length);
  await p.evaluate(() => document.querySelectorAll("dialog[open]").forEach((d) => d.close()));
  return p;
}
// entra na sala de voz e (se pedir) transmite uma tela falsa 16:9 desenhada num canvas
async function joinVoice(p, share, hue) {
  await p.evaluate(async ([share, hue]) => {
    const vc = S.channels.find((c) => c.type === "voice");
    openChannel(vc.id);
    await joinVoice(vc.id);
    if (!share) return;
    navigator.mediaDevices.getDisplayMedia = async () => {
      const c = Object.assign(document.createElement("canvas"), { width: 1280, height: 720 });
      const g = c.getContext("2d"); let n = 0;
      setInterval(() => { g.fillStyle = `hsl(${hue} 60% 30%)`; g.fillRect(0, 0, 1280, 720); g.fillStyle = "#fff"; g.font = "bold 120px sans-serif"; g.fillText("LIVE " + hue, 300, 400); g.fillRect((n++ * 9) % 1240, 600, 40, 40); }, 33);
      return c.captureStream(30);
    };
    audioCfg().shareAudio = false;
    window.askShareQuality = async () => true;
    await toggleScreen();
  }, [share, hue]);
}
const st = (p) => p.evaluate(() => {
  const vis = (e) => !!e && e.offsetParent !== null && e.getBoundingClientRect().height > 0;
  const f = document.querySelector("#stage .tile.focus");
  const v = f?.querySelector("video");
  const R = (e) => { const r = e?.getBoundingClientRect(); return r ? { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) } : null; };
  return { focus: f?.dataset.key || null, fit: v ? getComputedStyle(v).objectFit : null, tile: R(f), sidebar: vis(document.querySelector(".sidebar")), thumbs: vis(document.querySelector("#stage .thumbs")),
    topbar: vis(document.querySelector(".topbar")), mode: V.liveMode, screens: [...document.querySelectorAll("#stage > .tile.screen")].map((t) => t.dataset.key),
    pip: !!document.querySelector("#livePip")?.getBoundingClientRect().height, away: vis(document.querySelector("#liveAway")), textView: !document.querySelector("#textView").hidden };
});
try {
  const ro = await login("Ro", "chave-ro-live-000000000000000001");
  const bia = await login("Bia", "chave-bia-live-00000000000000002");
  const caio = await login("Caio", "chave-caio-live-0000000000000003");
  await joinVoice(ro, false);
  await joinVoice(bia, true, 200);
  await ro.waitForFunction(() => document.querySelector("#stage .tile.focus.screen video")?.videoWidth > 0, null, { timeout: 20000 });
  await ro.waitForTimeout(800);
  let s = await st(ro);
  ok(!!s.focus && s.focus.endsWith(":screen"), "a tela da Bia aparece em destaque (" + s.focus + ")");
  ok(s.fit === "contain", "video inteiro, sem cortar (object-fit " + s.fit + ")");
  const shot = (n) => SHOTS && ro.screenshot({ path: path.join(SHOTS, `live-${n}.png`) });
  const tileBox = async () => (await st(ro)).tile;
  const hover = async () => { const t = await tileBox(); await ro.mouse.move(t.x + t.w / 2, t.y + t.h / 2); await ro.mouse.move(t.x + t.w / 2 + 8, t.y + t.h / 2 + 8); await ro.waitForTimeout(400); };

  // 1) barra no video (A): em cima AO VIVO + nome + resolucao; embaixo volume + modos com dica e atalho
  await ro.waitForTimeout(1500);
  await hover();
  const hud = await ro.evaluate(() => {
    const f = document.querySelector("#stage .tile.focus");
    const top = f.querySelector(".lv-top"), bot = f.querySelector(".lv-bot"), fr = f.getBoundingClientRect();
    const btns = [...bot.querySelectorAll(".live-bar .lb-full")].filter((b) => !b.hidden).map((b) => b.dataset.tip);
    const inside = [...bot.querySelectorAll("button, input")].filter((b) => b.offsetParent).every((b) => { const r = b.getBoundingClientRect(); return r.left >= fr.left && r.right <= fr.right && r.bottom <= fr.bottom; });
    const sizes = [...bot.querySelectorAll(".live-bar .lb-full")].filter((b) => b.offsetParent).map((b) => `${Math.round(b.getBoundingClientRect().width)}x${Math.round(b.getBoundingClientRect().height)}`);
    return { topOp: getComputedStyle(top).opacity, botOp: getComputedStyle(bot).opacity, top: top.textContent, vol: !!bot.querySelector(".st-vol"), btns, inside, sizes: [...new Set(sizes)] };
  });
  ok(hud.topOp === "1" && hud.botOp === "1", `barra aparece ao passar o mouse (${hud.topOp}/${hud.botOp})`);
  ok(/AO VIVO/.test(hud.top) && /Tela de Bia/.test(hud.top) && /\d+p/.test(hud.top), `em cima: "${hud.top}"`);
  ok(hud.vol, "embaixo: volume da live");
  ok(["Expandir (E)", "Modo cinema (C)", "Janela flutuante (P)", "Abrir em outra janela (O)", "Tela cheia (F)"].every((t) => hud.btns.includes(t)), "modos com dica + atalho: " + hud.btns.join(" | "));
  ok(hud.inside && hud.sizes.join() === "32x32", `botoes 32x32 dentro do video (${hud.sizes.join()})`);
  await ro.hover('#liveBar [data-mode="cinema"]');
  await ro.waitForTimeout(300);
  await shot("1-barra");
  const tip = await ro.evaluate(() => getComputedStyle(document.querySelector('#liveBar [data-mode="cinema"]'), "::after").content);
  ok(tip.includes("Modo cinema (C)"), "dica ao passar o mouse: " + tip);

  // 2) Expandir (E) e Esc
  await ro.mouse.move(700, 450);
  await ro.keyboard.press("e");
  await ro.waitForTimeout(500);
  s = await st(ro);
  ok(s.mode === "expand" && !s.sidebar && !s.thumbs && s.topbar && s.fit === "contain", `E expande: sem canais e participantes, video inteiro (${JSON.stringify({ m: s.mode, side: s.sidebar, th: s.thumbs })})`);
  ok(s.tile.w > 1200, `live ocupa a largura (${s.tile.w}px)`);
  await shot("2-expandir");
  await ro.keyboard.press("Escape");
  await ro.waitForTimeout(400);
  s = await st(ro);
  ok(s.mode === "normal" && s.sidebar && s.thumbs, "Esc volta ao padrao");

  // 3) Modo cinema: clique duplo no video (e C); "fulano esta falando"
  let t = await tileBox();
  await ro.mouse.dblclick(t.x + t.w / 2, t.y + t.h / 2);
  await ro.waitForTimeout(500);
  s = await st(ro);
  const bg = await ro.evaluate(() => getComputedStyle(document.querySelector("#voiceView")).backgroundColor);
  ok(s.mode === "cinema" && !s.topbar && !s.sidebar && !s.thumbs && bg === "rgb(0, 0, 0)", `clique duplo = modo cinema: so a live, fundo preto (${s.mode}, participantes ${s.thumbs}, ${bg})`);
  // (no mesmo instante: o medidor de voz de verdade sobrescreve logo depois)
  const chip = await ro.evaluate(() => { const u = S.voice[V.channel].find((x) => x.name === "Bia"); speakState.delete(u.id); markSpeaking(u.id, true); return !document.querySelector("#speakChip").hidden && document.querySelector("#speakChip").lastElementChild.textContent; });
  ok(chip === "Bia está falando", `cinema mostra quem fala ("${chip}")`);
  await hover();
  await shot("3-cinema");
  await ro.evaluate(() => { const u = S.voice[V.channel].find((x) => x.name === "Bia"); markSpeaking(u.id, false); });
  await ro.keyboard.press("Escape");
  await ro.waitForTimeout(300);
  await ro.mouse.move(700, 200);
  await ro.keyboard.press("c");
  await ro.waitForTimeout(300);
  ok((await st(ro)).mode === "cinema", "C tambem entra no cinema");
  await ro.keyboard.press("Escape");
  await ro.waitForTimeout(300);
  ok((await st(ro)).mode === "normal" && (await st(ro)).topbar, "Esc sai do cinema");

  // 4) Janela flutuante (P): vai para o canal de texto com a live no canto, arrastavel
  await ro.keyboard.press("p");
  await ro.waitForTimeout(800);
  s = await st(ro);
  const pip = await ro.evaluate(() => { const p = document.querySelector("#livePip"); const r = p?.getBoundingClientRect(); return p && { w: Math.round(r.width), h: Math.round(r.height), x: Math.round(r.x), y: Math.round(r.y), vw: p.querySelector("video").videoWidth, fit: getComputedStyle(p.querySelector("video")).objectFit }; });
  ok(s.textView && s.pip && pip?.vw > 0 && pip.fit === "contain", `P: canal de texto + live flutuante (${JSON.stringify(pip)})`);
  await ro.mouse.move(pip.x + 100, pip.y + 80);
  await ro.mouse.down();
  await ro.mouse.move(pip.x - 200, pip.y - 300, { steps: 6 });
  await ro.mouse.up();
  await ro.waitForTimeout(150); // movimento reduzido: a posicao entra no quadro seguinte
  const moved = await ro.evaluate(() => { const r = document.querySelector("#livePip").getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y) }; });
  ok(moved.x === pip.x - 300 && moved.y === pip.y - 380, `arrasta a janela flutuante (${pip.x},${pip.y} -> ${moved.x},${moved.y})`);
  await ro.mouse.move(moved.x + 150, moved.y + 90);
  await ro.waitForTimeout(300);
  await shot("4-flutuante");
  await ro.click('#livePip [data-act="back"]');
  await ro.waitForTimeout(500);
  s = await st(ro);
  ok(!s.textView && !s.pip && s.mode === "normal", "Voltar pra sala: fecha a flutuante");
  // sair da sala assistindo ja vira flutuante; "parar de assistir" nao volta ao trocar de canal
  await ro.evaluate(() => openChannel("geral"));
  await ro.waitForTimeout(500);
  ok((await st(ro)).pip, "sair da sala assistindo vira janela flutuante");
  await ro.hover("#livePip");
  await ro.click('#livePip [data-act="close"]');
  await ro.evaluate(() => openChannel("memes"));
  await ro.waitForTimeout(400);
  ok(!(await st(ro)).pip, "parar de assistir: nao volta ao trocar de canal");
  await ro.evaluate(() => openChannel(V.channel));
  await ro.waitForTimeout(500);
  // o X da flutuante para de assistir de verdade (como no Discord): na sala fica "Assistir transmissao"
  ok(await ro.isVisible("#stage .tile.unwatched .lv-watch-go"), "de volta na sala: botão Assistir transmissão");
  await ro.click("#stage .tile.unwatched .lv-watch-go");
  await ro.waitForTimeout(400);

  // 5) Abrir em outra janela (O): so a live; na sala fica "Trazer de volta pra ca"; fechar devolve
  await ro.mouse.move(700, 300);
  let [pop] = await Promise.all([ro.context().waitForEvent("page"), ro.keyboard.press("o")]);
  await pop.waitForFunction(() => document.querySelector("video")?.videoWidth > 0, null, { timeout: 10000 }).catch(() => {});
  const popInfo = await pop.evaluate(() => ({ vw: document.querySelector("video")?.videoWidth, t: document.title, fit: getComputedStyle(document.querySelector("video")).objectFit }));
  s = await st(ro);
  const awayTxt = await ro.evaluate(() => document.querySelector("#liveAway")?.textContent || "");
  ok(popInfo.vw > 0 && popInfo.fit === "contain" && /Tela de Bia/.test(popInfo.t), `O: live na outra janela (${JSON.stringify(popInfo)})`);
  ok(s.away && /Trazer de volta pra cá/.test(awayTxt), "na sala: aviso + Trazer de volta pra cá");
  if (SHOTS) { await pop.setViewportSize({ width: 1024, height: 600 }); await pop.mouse.move(500, 300); await pop.waitForTimeout(300); await pop.screenshot({ path: path.join(SHOTS, "live-5b-janela.png") }); }
  await shot("5-outra-janela");
  await pop.close();
  await ro.waitForTimeout(1200);
  s = await st(ro);
  ok(s.mode === "normal" && !s.away, "fechar a janela devolve a live");
  [pop] = await Promise.all([ro.context().waitForEvent("page"), ro.keyboard.press("o")]);
  await ro.waitForTimeout(500);
  await ro.click("#liveAway .btn");
  await ro.waitForTimeout(500);
  ok(pop.isClosed() && !(await st(ro)).away, "Trazer de volta pra cá fecha a outra janela");

  // 6) Duas lives: lado a lado, cada uma com o seu volume; clicar em uma expande ela
  await joinVoice(caio, true, 30);
  await ro.waitForFunction(() => document.querySelectorAll("#stage .duo-box > .tile.screen video").length === 2 && [...document.querySelectorAll("#stage .duo-box video")].every((v) => v.videoWidth > 0), null, { timeout: 20000 });
  await ro.waitForTimeout(800);
  const duo = await ro.evaluate(() => [...document.querySelectorAll("#stage .duo-box > .tile")].map((t) => { const r = t.getBoundingClientRect(); return { key: t.dataset.key, x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height), vol: !!t.querySelector(".st-vol"), uid: t.dataset.uid }; }));
  ok(duo.length === 2 && duo[0].y === duo[1].y && Math.abs(duo[0].w - duo[1].w) <= 1 && duo[1].x - (duo[0].x + duo[0].w) === 12, `duas lives lado a lado, mesmo tamanho, 12px entre elas (${duo.map((d) => `${d.x},${d.y} ${d.w}x${d.h}`).join(" | ")})`);
  ok(duo.every((d) => d.vol), "cada live com o seu volume");
  await ro.mouse.move(duo[1].x + duo[1].w / 2, duo[1].y + duo[1].h / 2);
  await ro.waitForTimeout(300);
  await shot("6-duas-lives");
  const vols = await ro.evaluate(() => { const i = document.querySelectorAll("#stage .duo-box .st-vol")[1]; i.value = 40; i.dispatchEvent(new Event("input")); const t = [...document.querySelectorAll("#stage .duo-box > .tile")]; return t.map((x) => audioCfg().streamUsers?.[x.dataset.uid] ?? 100); });
  ok(vols[0] === 100 && vols[1] === 40, `volume separado por live (${vols.join(" / ")})`);
  await ro.mouse.click(duo[0].x + duo[0].w / 2, duo[0].y + duo[0].h / 2);
  await ro.waitForTimeout(500);
  s = await st(ro);
  ok(s.focus === duo[0].key && s.mode === "expand", "clicar em uma expande ela");
  await shot("7-duas-expandida");
  await ro.keyboard.press("Escape");
  await ro.waitForTimeout(500);
  ok(await ro.evaluate(() => document.querySelectorAll("#stage .duo-box > .tile").length === 2), "Esc volta as duas lado a lado");

  ok(ro.errs.length === 0 && bia.errs.length === 0 && caio.errs.length === 0, "sem erros na pagina" + (ro.errs.length ? ": " + ro.errs.join(" | ") : ""));
} catch (e) { ok(false, "erro no teste: " + e.stack); }
finally {
  await browser.close();
  srv.close?.();
  fs.rmSync(tmp, { recursive: true, force: true });
}
console.log(fails ? `\n${fails} FALHA(S)` : "\nTudo ok");
process.exit(fails ? 1 : 0);
