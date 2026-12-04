// Sala do DJ com o card de toca-discos (beta-ui item 1, estilo E), no navegador de verdade (servidor local, dados
// temporarios, audio de teste servido aqui mesmo, mudo, sem internet):
//  - colou um link: resposta curta embaixo do pedido ("✓ Tocando agora · X" / "✓ Na fila (#2) · X"); link invalido: erro no mesmo lugar
//  - a KittyBot posta o card (disco + braco, titulo, pedido por, progresso, pausar/pular, fila numerada 02, 03...)
//  - so um card vivo: ao trocar a musica o anterior vira "♪ tocou X · pedido por Y"; fila acabou -> aviso
//  - recarregar a pagina mantem o card da musica que esta tocando; so quem pediu pausa
//  - playlist: capinha com o disco saindo, "PLAYLIST X · FAIXA 1 DE 4", barrinha de faixas e a fila como um item so
// SHOTS=<pasta> salva as telas.  Rodar: node tests/dj-musica.test.mjs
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

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lobby-dj-"));
const PORT = 3093;
fs.writeFileSync(path.join(tmp, "config.json"), JSON.stringify({ nomeDoServidor: "Lobby", senha: "teste", porta: PORT }, null, 2));
const { startServer } = await import(pathToFileURL(path.join(ROOT, "server.js")).href);
const srv = await startServer({ configPath: path.join(tmp, "config.json"), dataDir: path.join(tmp, "data"), log: () => {} });

let fails = 0;
const ok = (cond, msg) => { console.log((cond ? "  ok   " : "  FALHA ") + msg); if (!cond) fails++; };
const browser = await chromium.launch({ args: ["--mute-audio", "--autoplay-policy=no-user-gesture-required"] });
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
const send = (p, text) => p.evaluate((t) => new Promise((r) => S.socket.emit("message", { channelId: "musica", text: t }, r)), text);
const lines = (p) => p.evaluate(() => [...document.querySelectorAll("#messages > .msg")].map((r) => {
  const card = r.querySelector(":scope > .dj-card");
  if (card) return "CARD " + card.querySelector(".dj-kicker").textContent + " | " + card.querySelector(".dj-title").textContent + " | " + card.querySelector(".dj-sub").textContent + " | fila: " + [...card.querySelectorAll(".dj-q")].map((q) => q.textContent).join(" / ");
  const l = r.querySelector(":scope > .dj-line");
  if (l) return (l.classList.contains("dj-reply") ? "RESP " : l.classList.contains("dj-hist") ? "HIST " : "FIM ") + l.textContent;
  return "MSG " + (r.querySelector(".body")?.textContent || "");
}));
try {
  const ro = await login("Ro", "chave-ro-dj-00000000000000000001");
  // Ro (dona) cria a Sala do DJ
  await ro.evaluate(() => new Promise((r) => { S.socket.emit("create-channel", { name: "musica", type: "text" }); setTimeout(r, 500); }));
  const djId = await ro.evaluate(() => S.channels.find((c) => c.name === "musica")?.id);
  await ro.evaluate((id) => S.socket.emit("channel-update", { id, dj: true }), djId);
  await ro.waitForTimeout(500);
  const bia = await login("Bia", "chave-bia-dj-0000000000000000002");
  for (const p of [ro, bia]) { await p.evaluate((id) => openChannel(id), djId); }
  await ro.waitForTimeout(600);
  const sendTo = (p, text) => p.evaluate(([c, t]) => new Promise((r) => S.socket.emit("message", { channelId: c, text: t }, r)), [djId, text]);

  // 1) Ro cola um link: resposta curta + card
  await sendTo(ro, `${A}/Angel%20of%20the%20Morning.wav`);
  await ro.waitForSelector("#messages .dj-card", { timeout: 8000 });
  await ro.waitForTimeout(500);
  let L = await lines(ro);
  ok(/^RESP .*✓.*Tocando agora · Angel of the Morning/.test(L[L.length - 2] || ""), "resposta curta embaixo do pedido: " + L[L.length - 2]);
  ok(/^CARD ● NO PRATO · ARQUIVO \| Angel of the Morning \| pedido por Ro/.test(L[L.length - 1] || ""), "card do toca-discos: " + L[L.length - 1]);
  // 2) Bia pede outra: na fila (#2); o card mostra a fila
  await sendTo(bia, `${A}/Smooth%20Operator.wav`);
  await ro.waitForTimeout(800);
  L = await lines(ro);
  ok(L.some((x) => /^RESP .*✓.*Na fila \(#2\) · Smooth Operator/.test(x)), "na fila (#2) embaixo do pedido da Bia");
  ok(/fila: 02Smooth Operator · Bia/.test(L.filter((x) => x.startsWith("CARD")).pop() || ""), "card: fila numerada como faixa (02 Smooth Operator · Bia)");
  ok(L.filter((x) => x.startsWith("CARD")).length === 1, "so um card vivo");
  // link invalido: erro no mesmo lugar
  await sendTo(bia, "https://open.spotify.com/nada/xyz");
  await ro.waitForTimeout(600);
  L = await lines(ro);
  ok(/^RESP .*!.*Spotify não é válido/.test(L[L.length - 1] || ""), "link invalido: erro embaixo do pedido: " + L[L.length - 1]);
  // progresso andando + medidas
  await ro.waitForTimeout(1500);
  const geo = await ro.evaluate(() => {
    const c = document.querySelector("#messages .dj-card"), r = c.getBoundingClientRect();
    const d = c.querySelector(".dj-deck").getBoundingClientRect(), i = c.querySelector(".dj-info").getBoundingClientRect();
    return { w: Math.round(r.width), deck: [Math.round(d.width), Math.round(d.height)], gap: Math.round(i.left - d.right), pad: Math.round(d.left - r.left - c.clientLeft), pos: c.querySelector(".dj-pos").textContent,
      fill: parseFloat(c.querySelector(".dj-track i").style.width), btns: [...c.querySelectorAll(".dj-btn")].map((b) => `${b.getBoundingClientRect().width}x${b.getBoundingClientRect().height}`), over: c.scrollWidth > c.clientWidth + 1 };
  });
  ok(geo.w === 560 && geo.deck.join() === "168,152" && geo.gap === 24 && geo.pad === 16 && !geo.over, `medidas do card (${JSON.stringify(geo)})`);
  ok(geo.pos !== "0:00" && geo.fill > 0, `progresso andando (${geo.pos}, ${geo.fill}%)`);
  ok(geo.btns.every((b) => b === "32x32"), "botoes 32x32");
  if (SHOTS) await ro.screenshot({ path: path.join(SHOTS, "dj-1-card.png") });
  // o player grande do topo saiu (decisao dela); o volume da musica fica no card
  ok(!(await ro.$("#djBar")), "sem o player grande no topo");
  const vol = await ro.evaluate(() => { const i = document.querySelector("#messages .dj-card .dj-vol input"); i.value = 25; i.dispatchEvent(new Event("input")); return audioCfg().musicVol; });
  ok(vol === 25, "volume da musica no card (" + vol + ")");
  ok(/Cole um link/.test(await ro.getAttribute("#msgInput", "placeholder")), "campo da Sala do DJ: cole um link");
  // so quem pediu pausa
  const biaPause = await bia.evaluate(() => document.querySelector("#messages .dj-card .dj-btn").disabled);
  ok(biaPause, "Bia nao pausa a musica da Ro (botao desligado)");
  await ro.click("#messages .dj-card .dj-btn");
  await ro.waitForTimeout(600);
  ok(await bia.evaluate(() => document.querySelector("#messages .dj-card").classList.contains("paused")), "Ro pausou: todo mundo ve o disco parado");
  await ro.click("#messages .dj-card .dj-btn");
  await ro.waitForTimeout(400);
  // 3) recarregar: o card da musica que toca continua
  await bia.reload();
  await bia.waitForFunction(() => typeof S !== "undefined" && S.me?.uid && S.channels?.length);
  await bia.evaluate((id) => openChannel(id), djId);
  await bia.waitForSelector("#messages .dj-card", { timeout: 8000 }).catch(() => {});
  ok(/Angel of the Morning/.test((await lines(bia)).filter((x) => x.startsWith("CARD")).pop() || ""), "recarregou: o card da musica tocando continua");
  // 4) Ro pula a propria: o card anterior vira historico, o novo fica vivo
  await ro.click("#messages .dj-card button.dj-btn:nth-of-type(2)");
  await ro.waitForTimeout(2500);
  L = await lines(ro);
  ok(L.some((x) => /^HIST ♪ tocou Angel of the Morning · pedido por Ro/.test(x)), "card anterior virou 'tocou Angel of the Morning · pedido por Ro'");
  ok(/Smooth Operator \| pedido por Bia/.test(L.filter((x) => x.startsWith("CARD")).pop() || "") && L.filter((x) => x.startsWith("CARD")).length === 1, "card novo vivo: Smooth Operator (so um)");
  if (SHOTS) await ro.screenshot({ path: path.join(SHOTS, "dj-2-trocou.png") });
  // 5) Bia pula a dela: fila acabou
  await bia.click("#messages .dj-card button.dj-btn:nth-of-type(2)");
  await ro.waitForTimeout(1500);
  L = await lines(ro);
  ok(/^FIM A fila acabou/.test(L[L.length - 1] || "") && !L.some((x) => x.startsWith("CARD")), "fila acabou: aviso e nenhum card vivo");

  // 6) playlist (dados montados aqui: sem internet)
  await ro.evaluate((ch) => {
    const pl = { key: "pl1", name: "LABUBU", owner: "Thiaguin", cover: "", total: 4, type: "playlist" };
    const mk = (n, t, a) => ({ id: "t" + n, kind: "file", src: "spotify", title: t, author: a, by: "Mahalik", byUid: "x", durationMs: 200000, pl: { ...pl, n } });
    const cur = mk(1, "Dreams", "Fleetwood Mac");
    S.messages[ch].push({ id: "rp", channelId: ch, authorKey: "bot:kitty", author: "KittyBot", bot: true, at: Date.now(), text: "", djReply: { to: null, ok: true, txt: "entraram na fila (#3 a #6)", pl: { name: "LABUBU", owner: "Thiaguin", cover: "", count: 4, durMs: 930000, type: "playlist" } } });
    S.messages[ch].push({ id: "kitty-np-t1", channelId: ch, authorKey: "bot:kitty", author: "KittyBot", bot: true, at: Date.now(), text: "Tocando agora", npDj: ch, npItem: cur });
    KittyMusic.onState({ channelId: ch, now: Date.now(), current: cur, startedAt: Date.now() - 40000, pausedAt: null, queue: [mk(2, "Go Your Own Way", "Fleetwood Mac"), mk(3, "Rhiannon", "Fleetwood Mac"), mk(4, "Landslide", "Fleetwood Mac")], dj: true, votes: [], need: 1 });
    renderMessages();
  }, djId);
  await ro.waitForTimeout(500);
  L = await lines(ro);
  ok(/^RESP .*Playlist LABUBU de Thiaguin · 4 músicas · 15:30 · entraram na fila \(#3 a #6\)/.test(L[L.length - 2] || ""), "resposta da playlist: " + L[L.length - 2]);
  ok(/^CARD ● PLAYLIST LABUBU · FAIXA 1 DE 4 \| Dreams \| Fleetwood Mac · playlist de Thiaguin · colada por Mahalik \| fila: 02LABUBU · mais 3 faixas · Mahalik/.test(L[L.length - 1] || ""), "card da playlist: " + L[L.length - 1]);
  const plGeo = await ro.evaluate(() => { const c = document.querySelector("#messages .dj-card.pl"); return { w: Math.round(c.getBoundingClientRect().width), fits: c.getBoundingClientRect().right <= c.parentElement.getBoundingClientRect().right, deck: Math.round(c.querySelector(".dj-deck").getBoundingClientRect().width), sleeve: !c.querySelector(".dj-sleeve") && !!c.querySelector(".dj-kicker .dj-kc"), tracks: c.querySelectorAll(".dj-tracks i").length, cur: c.querySelectorAll(".dj-tracks i.cur").length }; });
  ok(plGeo.w <= 648 && plGeo.w >= 560 && plGeo.fits && plGeo.deck === 168 && plGeo.sleeve && plGeo.tracks === 4 && plGeo.cur === 1, `vitrola limpa + capinha ao lado do nome (escolha E, 04-12), ate 648px, cabe na coluna, barrinha de 4 faixas (${JSON.stringify(plGeo)})`);
  if (SHOTS) await ro.screenshot({ path: path.join(SHOTS, "dj-3-playlist.png") });
  ok(ro.errs.length === 0 && bia.errs.length === 0, "sem erros na pagina" + (ro.errs.length + bia.errs.length ? ": " + [...ro.errs, ...bia.errs].join(" | ") : ""));
} catch (e) { ok(false, "erro no teste: " + e.stack); }
finally {
  await browser.close();
  srv.close?.();
  audioSrv.close();
  fs.rmSync(tmp, { recursive: true, force: true });
}
console.log(fails ? `\n${fails} FALHA(S)` : "\nTudo ok");
process.exit(fails ? 1 : 0);
