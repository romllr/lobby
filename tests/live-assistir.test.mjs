// Transmissao (beta-ui item 2, 03-12-2026), no navegador de verdade (servidor local, dados temporarios, mudo):
//  - a live NUNCA corta: em Expandir, cinema e janela estreita o video inteiro fica dentro do quadro (bug: cortava embaixo)
//  - cinema em janela estreita ocupa a tela toda (bug: a lista de membros ia para baixo e a live ficava com meia tela)
//  - barra da live dentro do video em janela estreita (bug: os botoes saiam pela direita)
//  - "Parar de assistir" (como no Discord): quem transmite para de mandar a imagem so para quem parou; o quadro fica
//    com "Assistir transmissao"; clicar volta a assistir; live nova da mesma pessoa aparece normal
// SHOTS=<pasta> salva as telas.  Rodar: node tests/live-assistir.test.mjs
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const PW = process.env.PLAYWRIGHT_PATH || path.join(os.homedir(), "motion-studio/node_modules/playwright/index.js");
const pwMod = await import(pathToFileURL(PW).href);
const { chromium } = pwMod.default ?? pwMod;
const SHOTS = process.env.SHOTS || "";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lobby-assistir-"));
const PORT = 3098;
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
const inside = (p) => p.evaluate(() => {
  const f = document.querySelector("#stage .tile.focus");
  const v = f?.querySelector("video"), vv = document.querySelector("#voiceView").getBoundingClientRect();
  if (!f || !v) return { ok: false, why: "sem live em destaque" };
  const a = f.getBoundingClientRect(), b = v.getBoundingClientRect();
  const bar = document.querySelector("#liveBar"), br = bar.getBoundingClientRect();
  const out = [];
  if (b.bottom > a.bottom + 1 || b.right > a.right + 1 || b.top < a.top - 1 || b.left < a.left - 1) out.push("video sai do quadro " + [b.width, b.height].map(Math.round));
  if (a.bottom > Math.min(innerHeight, vv.bottom) + 1 || a.right > Math.min(innerWidth, vv.right) + 1) out.push("quadro sai da sala");
  if (!bar.hidden && br.width && (br.right > a.right + 1 || br.left < a.left - 1)) out.push("barra sai do video");
  const mem = document.querySelector(".members");
  if (document.querySelector("#app").classList.contains("live-cinema") && mem && mem.getBoundingClientRect().height > 0 && getComputedStyle(mem).display !== "none") out.push("membros aparecem no cinema");
  if (document.querySelector("#app").classList.contains("live-cinema") && vv.height < innerHeight - 2) out.push("cinema com " + Math.round(vv.height) + "px de altura");
  return { ok: !out.length, why: out.join(", ") };
});
const shot = (p, n) => SHOTS && p.screenshot({ path: path.join(SHOTS, "assistir-" + n + ".png") });
try {
  const ro = await login("Ro", "chave-ro-assist-0000000000000001");
  const bia = await login("Bia", "chave-bia-assist-000000000000002");
  await joinVoice(ro, false);
  await joinVoice(bia, true, 200);
  await ro.waitForFunction(() => document.querySelector("#stage .tile.focus.screen video")?.videoWidth > 0, null, { timeout: 20000 });
  await ro.waitForTimeout(600);

  // 0) etiqueta do quadro (nome, mic e fone desligados): 8px depois do nome, icones juntos (4px).
  //    A etiqueta HOST saiu em 06-12-2026: mesmo com u.host ligado, o quadro nao mostra mais HOST.
  await ro.evaluate(() => { const u = S.voice[V.channel].find((x) => x.id === S.me.id); u.mic = false; u.deaf = true; u.host = true; renderStage(); });
  await ro.waitForTimeout(300);
  const gaps = await ro.evaluate(() => { const l = document.querySelector(`#stage .tile[data-key="${S.me.id}:cam"] .label`); const k = [...l.children].map((c) => c.getBoundingClientRect()); return k.slice(1).map((r, i) => Math.round(r.left - k[i].right)); });
  ok(gaps.length === 2 && gaps[0] === 8 && gaps[1] === 4, `etiqueta do quadro bem espaçada (nome|mic|fone: ${gaps.join(", ")}px)`);
  ok(await ro.evaluate(() => !document.querySelector("#stage .host-badge") && !/HOST/.test(document.querySelector("#stage").textContent)), "quadro sem etiqueta HOST");
  await ro.evaluate(() => { const u = S.voice[V.channel].find((x) => x.id === S.me.id); u.mic = true; u.deaf = false; renderStage(); });

  // 0b) pessoas na sala (barra lateral): todas as linhas com a mesma altura, com ou sem a coroa de host (bug: 34 x 32 px)
  const rows = await ro.evaluate(() => [...document.querySelectorAll(".vusers li")].map((li) => Math.round(li.getBoundingClientRect().height)));
  ok(rows.length >= 2 && rows.every((h) => h === rows[0]) && rows[0] % 4 === 0, `linhas da sala com a mesma altura (${rows.join(", ")} px)`);

  // 1) a live nunca corta, em nenhum tamanho e modo
  for (const [w, h] of [[1920, 1040], [1440, 900], [1280, 720], [960, 600], [900, 600], [800, 600]]) {
    await ro.setViewportSize({ width: w, height: h });
    for (const m of ["normal", "expand", "cinema"]) {
      await ro.evaluate((m) => setLiveMode(m), m);
      await ro.waitForTimeout(250);
      await ro.mouse.move(w / 2, h / 2);
      const r = await inside(ro);
      ok(r.ok, `${w}x${h} ${m}: live inteira na tela` + (r.ok ? "" : " (" + r.why + ")"));
      if (!r.ok || (w === 960 && m !== "cinema")) await shot(ro, `${w}x${h}-${m}`);
    }
    await ro.evaluate(() => setLiveMode("normal"));
  }
  await ro.setViewportSize({ width: 1440, height: 900 });
  await ro.waitForTimeout(300);

  // 1b) nada fixo em cima da live: sem o mouse em cima nao aparece nada por cima da imagem (etiqueta AO VIVO, selo de FPS...)
  //     e nada por cima do video usa desfoque (backdrop-filter pesa na GPU)
  await ro.waitForFunction(() => document.querySelector("#stage .tile.focus.screen > .ss-info"), null, { timeout: 8000 }).catch(() => {});
  const overVideo = (p) => p.evaluate(() => {
    const t = document.querySelector("#stage .tile.focus.screen"); const v = t.querySelector(":scope > video").getBoundingClientRect();
    const seen = (e) => { for (let x = e; x && x !== document.body; x = x.parentElement) { const c = getComputedStyle(x); if (c.display === "none" || c.visibility === "hidden" || +c.opacity === 0) return false; } return true; };
    const els = [...t.querySelectorAll("*"), ...document.querySelectorAll("#speakChip, #speakChip *")].filter((e) => e.tagName !== "VIDEO" && !e.matches("canvas.draw-layer"));
    const vis = els.filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.right > v.left && r.left < v.right && r.bottom > v.top && r.top < v.bottom && seen(e); }).map((e) => "." + [...e.classList].join(".") || e.tagName);
    const blur = els.filter((e) => (getComputedStyle(e).backdropFilter || "none") !== "none").map((e) => "." + [...e.classList].join("."));
    return { vis, blur };
  });
  for (const m of ["normal", "cinema"]) {
    await ro.evaluate((m) => setLiveMode(m), m);
    await ro.mouse.move(2, 2);
    await ro.waitForTimeout(m === "cinema" ? 3000 : 400);
    const o = await overVideo(ro);
    ok(!o.vis.length, `${m}: sem o mouse, nada fica por cima da live` + (o.vis.length ? " (" + o.vis.join(" ") + ")" : ""));
    ok(!o.blur.length, `${m}: nada por cima da live usa desfoque` + (o.blur.length ? " (" + o.blur.join(" ") + ")" : ""));
    await ro.hover("#stage .tile.focus.screen");
    await ro.waitForTimeout(300);
    const h = await overVideo(ro);
    ok(h.vis.some((c) => /lv-top/.test(c)) && h.vis.some((c) => /lv-bot/.test(c)), `${m}: com o mouse em cima as barras da live aparecem`);
  }
  await ro.evaluate(() => setLiveMode("normal"));

  // 2) parar de assistir
  const key = await ro.evaluate(() => focusKey);
  await ro.hover("#stage .tile.focus");
  ok(await ro.isVisible("#liveStop"), "botão Parar de assistir na barra da live");
  await ro.click("#liveStop");
  await ro.waitForTimeout(400);
  let s = await ro.evaluate((k) => ({ focus: focusKey, un: V.unwatched.has(k), cover: !!document.querySelector(`#stage .tile.unwatched[data-key="${k}"] .lv-watch-go`), btn: document.querySelector(".lv-watch-go")?.textContent, vis: getComputedStyle(document.querySelector(`#stage .tile[data-key="${k}"] video`)).visibility }), key);
  ok(!s.focus && s.un, "parou de assistir: a live sai do destaque");
  ok(s.cover && /Assistir transmissão/.test(s.btn || ""), "o quadro fica com o botão Assistir transmissão");
  ok(s.vis === "hidden", "a imagem da live some");
  await shot(ro, "parou");
  // quem transmite parou de mandar a imagem para a Ro
  await bia.waitForFunction(() => [...V.peers.values()].some((p) => p.noWatch && p.senders.screen && !p.senders.screen.track), null, { timeout: 8000 }).then(() => ok(true, "quem transmite para de mandar a imagem para quem parou"), () => ok(false, "quem transmite para de mandar a imagem para quem parou"));

  // 3) assistir de novo
  await ro.click(`#stage .tile[data-key="${key}"] .lv-watch-go`);
  await ro.waitForTimeout(400);
  s = await ro.evaluate(() => ({ focus: focusKey, un: V.unwatched.size }));
  ok(s.focus === key && !s.un, "Assistir transmissão volta a live para o destaque");
  await bia.waitForFunction(() => [...V.peers.values()].every((p) => !p.noWatch && (!p.senders.screen || p.senders.screen.track)), null, { timeout: 8000 }).then(() => ok(true, "quem transmite volta a mandar a imagem"), () => ok(false, "quem transmite volta a mandar a imagem"));
  const t0 = await ro.evaluate(() => document.querySelector("#stage .tile.focus video").getVideoPlaybackQuality().totalVideoFrames);
  await ro.waitForTimeout(1500);
  const t1 = await ro.evaluate(() => document.querySelector("#stage .tile.focus video").getVideoPlaybackQuality().totalVideoFrames);
  ok(t1 > t0 + 5, `a imagem volta a andar (${t1 - t0} quadros em 1,5 s)`);

  // 4) janela flutuante: o X tambem para de assistir
  await ro.evaluate(() => { const t = S.channels.find((c) => c.type === "text"); openChannel(t.id); });
  await ro.waitForSelector("#livePip", { timeout: 5000 });
  await ro.hover("#livePip");
  await ro.click('#livePip [data-act="close"]');
  await ro.waitForTimeout(300);
  s = await ro.evaluate((k) => ({ pip: !!document.querySelector("#livePip"), un: V.unwatched.has(k) }), key);
  ok(!s.pip && s.un, "o X da janela flutuante para de assistir");
  await ro.evaluate(() => openChannel(V.channel));
  await ro.waitForTimeout(300);

  // 5) a Bia para e transmite de novo: a live nova aparece normal para a Ro
  await bia.evaluate(() => stopScreen());
  await ro.waitForFunction(() => !V.unwatched.size, null, { timeout: 8000 }).then(() => ok(true, "parou de transmitir: esquece o Parar de assistir"), () => ok(false, "parou de transmitir: esquece o Parar de assistir"));
  await bia.evaluate(async () => { await toggleScreen(); });
  await ro.waitForFunction(() => document.querySelector("#stage .tile.focus.screen video")?.videoWidth > 0, null, { timeout: 20000 }).then(() => ok(true, "live nova da Bia aparece em destaque"), () => ok(false, "live nova da Bia aparece em destaque"));
  // 6) duas lives: parar de assistir uma deixa a outra em destaque e a parada fica pequena embaixo, com Assistir
  const caio = await login("Caio", "chave-caio-assist-00000000000003");
  await joinVoice(caio, true, 30);
  await ro.waitForFunction(() => document.querySelectorAll("#stage .duo-box > .tile.screen").length === 2, null, { timeout: 20000 });
  const caioKey = await ro.evaluate(() => [...document.querySelectorAll("#stage .duo-box > .tile.screen")].map((t) => t.dataset.key).find((k) => k !== focusKey && S.voice[V.channel].find((u) => u.id + ":screen" === k)?.name === "Caio"));
  await ro.evaluate((k) => watchLive(k, false), caioKey);
  await ro.waitForTimeout(500);
  s = await ro.evaluate((k) => ({ focus: focusKey, small: !!document.querySelector(`#stage .thumbs .tile.unwatched[data-key="${k}"] .lv-watch-go`) }), caioKey);
  ok(s.focus && s.focus !== caioKey && s.small, "duas lives: parar uma deixa a outra em destaque e ela fica pequena com Assistir");
  await ro.mouse.move(700, 300);
  await shot(ro, "duas");
  ok(!ro.errs.length && !bia.errs.length && !caio.errs.length, "sem erros na página " + [...ro.errs, ...bia.errs, ...caio.errs].join(" | "));
} catch (e) { ok(false, "erro: " + (e?.stack || e)); }
finally { await browser.close(); srv.close?.(); fs.rmSync(tmp, { recursive: true, force: true }); }
console.log(fails ? `${fails} FALHA(S)` : "Tudo ok");
process.exit(fails ? 1 : 0);
