// Transmissao com os modos de ver (beta-ui item 2, estilo A: barra no video como no Discord), no navegador de verdade
// (servidor local, dados temporarios, mudo). Bia e Caio transmitem uma tela falsa (canvas); Ro assiste:
//  - o video nunca e cortado (contain); barra no video ao passar o mouse: AO VIVO + nome em cima, volume + modos embaixo
//  - 07-12-2026 (pedido dela, como no Discord): so 2 modos, Modo cinema (C e clique duplo) e Tela cheia (F); Expandir (E),
//    Janela flutuante (P) e Outra janela (O) sairam da barra e dos atalhos; Esc volta
//  - fileira de participantes com a setinha (esconde) e "Mostrar participantes" (volta), como no Discord
//  - bug: no cinema nao dava para voltar com a barra lateral -> botao "Sair do modo cinema" ao mexer o mouse
//  - bug: na tela cheia os quadros das pessoas ficavam por cima da live e nao saiam -> nunca aparecem na tela cheia
//  - sair da sala assistindo continua virando a janelinha flutuante (sozinha, sem botao de outra janela)
//  - duas lives: lado a lado, cada uma com o seu volume; clicar em uma deixa ela em destaque; Esc volta as duas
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
  ok(hud.btns.includes("Modo cinema (C)") && hud.btns.includes("Tela cheia (F)"), "os 2 modos com dica + atalho: " + hud.btns.join(" | "));
  ok(!hud.btns.some((t) => /Expandir|flutuante|outra janela|participantes/i.test(t)), "sem Expandir, Janela flutuante, Outra janela e Esconder participantes na barra: " + hud.btns.join(" | "));
  ok(hud.inside && hud.sizes.join() === "32x32", `botoes 32x32 dentro do video (${hud.sizes.join()})`);
  await ro.hover('#liveBar [data-mode="cinema"]');
  await ro.waitForTimeout(300);
  await shot("1-barra");
  const tip = await ro.evaluate(() => getComputedStyle(document.querySelector('#liveBar [data-mode="cinema"]'), "::after").content);
  ok(tip.includes("Modo cinema (C)"), "dica ao passar o mouse: " + tip);

  // 2) atalhos que sairam (E, P, O) nao fazem nada; fileira de participantes com a setinha, como no Discord
  await ro.mouse.move(700, 450);
  for (const k of ["e", "p", "o"]) await ro.keyboard.press(k);
  await ro.waitForTimeout(500);
  s = await st(ro);
  ok(s.mode === "normal" && s.sidebar && s.thumbs && !s.pip && ro.context().pages().length === 1, `E, P e O nao mudam mais o modo (${s.mode}, flutuante ${s.pip}, janelas ${ro.context().pages().length})`);
  ok(await ro.isVisible("#stage .thumbs .thumbs-hide"), "setinha no fim da fileira de participantes");
  await ro.click("#stage .thumbs .thumbs-hide");
  await ro.waitForTimeout(400);
  s = await st(ro);
  const showTxt = await ro.evaluate(() => document.querySelector("#stage .thumbs-show")?.textContent || "");
  ok(!s.thumbs && /Mostrar participantes/.test(showTxt), `setinha esconde a fileira; aparece "${showTxt}"`);
  // bug do print 2 (07-12): o botao ficava por cima da barra de volume/controles da live
  const gap = await ro.evaluate(() => {
    const b = document.querySelector("#stage .thumbs-show").getBoundingClientRect();
    const t = document.querySelector("#stage .tile.focus").getBoundingClientRect();
    return Math.round(b.top - t.bottom);
  });
  ok(gap >= 8, `"Mostrar participantes" fica embaixo da live, sem encostar nos controles (folga ${gap}px)`);
  await shot("2-sem-participantes");
  await ro.click("#stage .thumbs-show");
  await ro.waitForTimeout(400);
  ok((await st(ro)).thumbs, "Mostrar participantes traz a fileira de volta");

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
  // bug (07-12-2026): no cinema nao tinha como voltar com a barra lateral -> botao "Sair do modo cinema" ao mexer o mouse
  const sair = await ro.evaluate(() => {
    const b = document.querySelector("#cinemaExit"), r = b.getBoundingClientRect(), cs = getComputedStyle(b);
    const lab = document.querySelector("#stage .tile.focus > .lv-top .lv-live, #stage .tile.focus > .lv-top > *")?.getBoundingClientRect();
    return { vis: !b.hidden && r.height > 0 && cs.opacity === "1", txt: b.textContent.trim(), x: Math.round(r.x), y: Math.round(r.y), right: Math.round(r.right), labX: lab ? Math.round(lab.x) : null };
  });
  ok(sair.vis && /Sair do modo cinema/.test(sair.txt), `cinema: botao "${sair.txt}" aparece ao mexer o mouse (${sair.x},${sair.y})`);
  ok(sair.labX === null || sair.labX >= sair.right + 8, `o "AO VIVO" do quadro fica do lado do botao, sem ficar por baixo (botao ate ${sair.right}px, etiqueta em ${sair.labX}px)`);
  await shot("3-cinema-mouse");
  await ro.evaluate(() => { const u = S.voice[V.channel].find((x) => x.name === "Bia"); markSpeaking(u.id, false); });
  await ro.waitForTimeout(3000); // mouse parado: tudo some
  ok(await ro.evaluate(() => getComputedStyle(document.querySelector("#cinemaExit")).opacity === "0"), "mouse parado: o botao de sair some junto com as barras");
  await shot("4-cinema-parado");
  await ro.mouse.move(400, 300);
  await ro.mouse.move(420, 320);
  await ro.waitForTimeout(300);
  await ro.click("#cinemaExit");
  await ro.waitForTimeout(400);
  s = await st(ro);
  ok(s.mode === "normal" && s.sidebar && s.topbar && s.thumbs, "Sair do modo cinema: canais, topo e participantes voltam");
  await ro.mouse.move(700, 200);
  await ro.keyboard.press("c");
  await ro.waitForTimeout(300);
  ok((await st(ro)).mode === "cinema", "C tambem entra no cinema");
  await ro.keyboard.press("Escape");
  await ro.waitForTimeout(300);
  ok((await st(ro)).mode === "normal" && (await st(ro)).topbar && await ro.evaluate(() => document.querySelector("#cinemaExit").hidden), "Esc sai do cinema (e o botao some)");

  // 3b) Tela cheia (F). Bug (07-12-2026): os quadros das pessoas ficavam por cima da live e nao saiam
  await ro.evaluate(() => document.querySelector("#voiceView").requestFullscreen());
  await ro.waitForFunction(() => !!document.fullscreenElement);
  await ro.waitForTimeout(3000); // mouse parado
  const fs1 = await ro.evaluate(() => {
    const vis = (e) => !!e && e.offsetParent !== null && e.getBoundingClientRect().height > 0;
    const t = document.querySelector("#stage .tile.focus").getBoundingClientRect();
    return { thumbs: vis(document.querySelector("#stage .thumbs")), hide: vis(document.querySelector("#stage .thumbs-hide")), show: vis(document.querySelector("#stage .thumbs-show")), h: Math.round(t.height), wh: innerHeight };
  });
  ok(!fs1.thumbs && !fs1.hide && !fs1.show, `tela cheia: nenhum quadro de pessoa por cima da live (${JSON.stringify(fs1)})`);
  ok(fs1.h >= fs1.wh - 1, `tela cheia: a live ocupa a altura toda (${fs1.h} de ${fs1.wh})`);
  await shot("5-tela-cheia-parado");
  await hover();
  await shot("6-tela-cheia-mouse");
  await ro.evaluate(() => document.exitFullscreen());
  await ro.waitForFunction(() => !document.fullscreenElement);
  await ro.waitForTimeout(400);
  ok((await st(ro)).thumbs, "saindo da tela cheia a fileira de participantes volta");

  // 4) Janela flutuante: so sozinha, ao sair da sala assistindo (sem atalho P e sem botao de outra janela)
  await ro.evaluate(() => openChannel("geral"));
  await ro.waitForTimeout(800);
  s = await st(ro);
  const pip = await ro.evaluate(() => { const p = document.querySelector("#livePip"); const r = p?.getBoundingClientRect(); return p && { w: Math.round(r.width), h: Math.round(r.height), x: Math.round(r.x), y: Math.round(r.y), vw: p.querySelector("video").videoWidth, fit: getComputedStyle(p.querySelector("video")).objectFit, pop: !!p.querySelector('[data-act="pop"]') }; });
  ok(s.textView && s.pip && pip?.vw > 0 && pip.fit === "contain" && !pip.pop, `sair da sala assistindo: live flutuante, sem botao de outra janela (${JSON.stringify(pip)})`);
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
  // "parar de assistir" pela flutuante nao volta ao trocar de canal
  await ro.evaluate(() => openChannel("geral"));
  await ro.waitForTimeout(500);
  ok((await st(ro)).pip, "sair da sala assistindo vira janela flutuante");
  await ro.mouse.move(0, 0);
  await ro.hover("#livePip");
  await ro.waitForTimeout(300);
  await shot("9-flutuante");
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

  // 6) Duas lives: lado a lado, cada uma com o seu volume; clicar em uma expande ela
  await joinVoice(caio, true, 30);
  await ro.waitForFunction(() => document.querySelectorAll("#stage .duo-box > .tile.screen video").length === 2 && [...document.querySelectorAll("#stage .duo-box video")].every((v) => v.videoWidth > 0), null, { timeout: 20000 });
  await ro.waitForTimeout(800);
  const duo = await ro.evaluate(() => [...document.querySelectorAll("#stage .duo-box > .tile")].map((t) => { const r = t.getBoundingClientRect(); return { key: t.dataset.key, x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height), vol: !!t.querySelector(".st-vol"), uid: t.dataset.uid }; }));
  ok(duo.length === 2 && duo[0].y === duo[1].y && Math.abs(duo[0].w - duo[1].w) <= 1 && duo[1].x - (duo[0].x + duo[0].w) === 12, `duas lives lado a lado, mesmo tamanho, 12px entre elas (${duo.map((d) => `${d.x},${d.y} ${d.w}x${d.h}`).join(" | ")})`);
  ok(duo.every((d) => d.vol), "cada live com o seu volume");
  await ro.mouse.move(duo[1].x + duo[1].w / 2, duo[1].y + duo[1].h / 2);
  await ro.waitForTimeout(300);
  await shot("7-duas-lives");
  const vols = await ro.evaluate(() => { const i = document.querySelectorAll("#stage .duo-box .st-vol")[1]; i.value = 40; i.dispatchEvent(new Event("input")); const t = [...document.querySelectorAll("#stage .duo-box > .tile")]; return t.map((x) => audioCfg().streamUsers?.[x.dataset.uid] ?? 100); });
  ok(vols[0] === 100 && vols[1] === 40, `volume separado por live (${vols.join(" / ")})`);
  await ro.mouse.click(duo[0].x + duo[0].w / 2, duo[0].y + duo[0].h / 2);
  await ro.waitForTimeout(500);
  s = await st(ro);
  ok(s.focus === duo[0].key && s.mode === "normal" && s.thumbs, "clicar em uma deixa ela em destaque (com a fileira de participantes)");
  await shot("8-duas-uma-escolhida");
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
