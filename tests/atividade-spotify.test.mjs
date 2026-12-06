// Atividade + Spotify (beta-ui item 12, 04-12-2026). Escolhas dela:
//  - card de Atividade C sem fundo colorido, IGUAL para jogo, Spotify e KittyBot: 64 px, foto, nome, "Jogando/Ouvindo/Tocando X",
//    o detalhe (tempo de jogo / artista / sala) e a capinha de 40 px na direita;
//  - perfil P1: bloco "Ouvindo no Spotify" (capa, musica, artista, tempo); sem ouvir, "Ultima no Spotify · ha X".
// O app do PC manda so "Artista - Musica" (evento listening); a busca da capa fica desligada aqui (sem internet).
// Servidor local, dados temporarios, mudo.  Rodar: node tests/atividade-spotify.test.mjs
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

process.env.LOBBY_SEM_BUSCA_MUSICA = "1";
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const SHOTS = process.env.SHOTS || "";
const PW = process.env.PLAYWRIGHT_PATH || path.join(os.homedir(), "motion-studio/node_modules/playwright/index.js");
const pwMod = await import(pathToFileURL(PW).href);
const { chromium } = pwMod.default ?? pwMod;

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lobby-ativ-"));
const PORT = 3086;
fs.writeFileSync(path.join(tmp, "config.json"), JSON.stringify({ nomeDoServidor: "Lobby", senha: "teste", porta: PORT }, null, 2));
const { startServer } = await import(pathToFileURL(path.join(ROOT, "server.js")).href);
const srv = await startServer({ configPath: path.join(tmp, "config.json"), dataDir: path.join(tmp, "data"), log: () => {} });

let fails = 0;
const ok = (cond, msg) => { console.log((cond ? "  ok   " : "  FALHA ") + msg); if (!cond) fails++; };
const browser = await chromium.launch({ args: ["--mute-audio"] });
async function login(name, chave) {
  const p = await (await browser.newContext({ viewport: { width: 1280, height: 860 }, reducedMotion: "reduce" })).newPage();
  p.errs = [];
  p.on("pageerror", (e) => p.errs.push(e.message));
  await p.goto(`http://localhost:${PORT}`);
  await p.evaluate((k) => { localStorage.setItem("perfil", JSON.stringify({ chave: k })); localStorage.setItem("lobbySeenNotes", "99"); }, chave);
  await p.goto(`http://localhost:${PORT}`);
  await p.waitForSelector("#login:not([hidden]) #nameInput", { state: "visible" });
  await p.fill("#nameInput", name); await p.fill("#passInput", "teste"); await p.click("#loginForm button[type=submit]");
  await p.waitForSelector("#app:not([hidden])", { timeout: 15000 });
  await p.waitForFunction(() => typeof S !== "undefined" && S.me?.uid && S.channels?.length);
  await p.evaluate(() => document.querySelectorAll("dialog[open]").forEach((d) => d.close()));
  return p;
}
const cards = (p) => p.evaluate(() => [...document.querySelectorAll("#memberList li.mact")].map((li) => {
  const r = li.getBoundingClientRect(), c = li.querySelector(".mact-cov").getBoundingClientRect();
  return { h: Math.round(r.height), cov: Math.round(c.width) + "x" + Math.round(c.height), covRight: Math.round(r.right - c.right), name: li.querySelector(".mact-name").textContent,
    l2: li.querySelector(".mact-l2")?.textContent || "", l3: li.querySelector(".mact-l3")?.textContent || "", eq: !!li.querySelector(".mact-eq"), bg: getComputedStyle(li, "::before").content };
}));
try {
  const ro = await login("Ro", "chave-ro-ativ-000000000000000001");
  const bia = await login("Bia", "chave-bia-ativ-00000000000000002");
  const roUid = await ro.evaluate(() => S.me.uid);
  // Ro ouvindo no Spotify do PC; Bia jogando
  await ro.evaluate(() => S.socket.emit("listening", { artist: "Fleetwood Mac", title: "Dreams", since: Date.now() - 60000 }));
  await bia.evaluate(() => S.socket.emit("activity", { name: "Elden Ring", since: Date.now() - 72 * 60000 }));
  await bia.waitForTimeout(1200);
  let c = await bia.evaluate(() => (renderMembers(), 0)).then(() => cards(bia));
  const sp = c.find((x) => /Ro/.test(x.name)), gm = c.find((x) => /Bia/.test(x.name));
  ok(c.length === 2, "Atividade com 2 cards (" + c.map((x) => x.name + ": " + x.l2).join(" / ") + ")");
  ok(sp && /^Ouvindo Dreams$/.test(sp.l2) && sp.l3 === "Fleetwood Mac" && sp.eq, "Spotify: 'Ouvindo Dreams' · Fleetwood Mac, com as barrinhas");
  ok(gm && /^Jogando Elden Ring$/.test(gm.l2) && /^há 1 h 12 min$/.test(gm.l3) && !gm.eq, "jogo: 'Jogando Elden Ring' · há 1 h 12 min (" + gm?.l3 + ")");
  ok(c.every((x) => x.h === 80 && x.cov === "40x40" && x.covRight === 13 && (x.bg === "none" || x.bg === "normal")), "todos iguais: 80px (beta-ui 18), capinha 40x40 na direita (12px + borda), sem fundo colorido " + JSON.stringify(c.map((x) => [x.h, x.cov, x.covRight, x.bg])));
  if (SHOTS) { const b = await bia.locator("#memberList").boundingBox(); await bia.screenshot({ path: path.join(SHOTS, "atividade.png"), clip: { x: b.x, y: b.y, width: b.width, height: 260 } }); }
  // perfil da Ro visto pela Bia: bloco "Ouvindo no Spotify"
  await bia.evaluate((u) => openBigCard(u), roUid);
  await bia.waitForTimeout(800);
  let box = await bia.evaluate(() => { const f = document.querySelector(".ucard.r3 .sp-box"); return f ? { lbl: f.querySelector(".r3-lbl").textContent, t: f.querySelector(".sp-tx b").textContent, s: f.querySelector(".sp-tx span").textContent, past: f.classList.contains("past") } : null; });
  ok(box && /OUVINDO NO SPOTIFY/.test(box.lbl) && box.t === "Dreams" && /Fleetwood Mac/.test(box.s) && !box.past, "perfil: bloco Ouvindo no Spotify (" + JSON.stringify(box) + ")");
  if (SHOTS) await bia.screenshot({ path: path.join(SHOTS, "perfil-ouvindo.png") });
  await bia.evaluate(() => closeBigCard?.());
  // Ro pausa/fecha o Spotify: sai da Atividade e o perfil mostra a ultima
  await ro.evaluate(() => S.socket.emit("listening", null));
  await bia.waitForTimeout(1000);
  c = await bia.evaluate(() => (renderMembers(), 0)).then(() => cards(bia));
  ok(c.length === 1 && /Bia/.test(c[0].name), "parou de ouvir: sai da Atividade");
  await bia.evaluate((u) => openBigCard(u), roUid);
  await bia.waitForTimeout(1000);
  box = await bia.evaluate(() => { const f = document.querySelector(".ucard.r3 .sp-box"); return f ? { lbl: f.querySelector(".r3-lbl").textContent, t: f.querySelector(".sp-tx b").textContent, past: f.classList.contains("past") } : null; });
  ok(box && /ÚLTIMA NO SPOTIFY · agora/.test(box.lbl) && box.t === "Dreams" && box.past, "perfil: Ultima no Spotify · agora (" + JSON.stringify(box) + ")");
  if (SHOTS) await bia.screenshot({ path: path.join(SHOTS, "perfil-ultima.png") });
  // KittyBot tocando: o mesmo card
  await ro.evaluate(() => { window.KittyMusic.state.set("voz-x", { current: { id: "k1", title: "Peace of Mind", by: "Ro", cover: "" }, queue: [] }); renderMembers(); });
  c = await cards(ro);
  const k = c.find((x) => /KittyBot/.test(x.name));
  ok(k && /^Tocando Peace of Mind$/.test(k.l2) && /pedido por Ro/.test(k.l3) && k.h === 80, "KittyBot: o mesmo card, 'Tocando Peace of Mind' · pedido por Ro");
  // beta-ui 18 (B, 06-12-2026): capa borrada atras do card quando tem capa; sem capa, card liso
  const lisos = await bia.evaluate(() => {
    const li = actCard(S.me, { type: "spotify", title: "Sem capa", artist: "Alguem" });
    document.querySelector("#memberList").prepend(li);
    const out = [li.classList.contains("has-art"), getComputedStyle(li.querySelector(".mact-bg")).display, li.querySelector(".mact-cov i") ? "icone" : "sem icone"];
    li.remove();
    const todos = [...document.querySelectorAll("#memberList li.mact")].every((x) => x.classList.contains("has-art") === (getComputedStyle(x.querySelector(".mact-bg")).display !== "none"));
    return [...out, todos];
  });
  ok(lisos[0] === false && lisos[1] === "none" && lisos[2] === "icone" && lisos[3], "sem capa: card liso com o iconezinho, sem fundo borrado (" + JSON.stringify(lisos) + ")");
  const art = await bia.evaluate(async () => {
    const c = Object.assign(document.createElement("canvas"), { width: 64, height: 64 }), g = c.getContext("2d");
    g.fillStyle = "#f3c06b"; g.fillRect(0, 0, 64, 64);
    const li = actCard(S.me, { type: "spotify", title: "Espresso", artist: "Sabrina Carpenter", cover: c.toDataURL() });
    document.querySelector("#memberList").prepend(li);
    await new Promise((r) => setTimeout(r, 300));
    const bg = li.querySelector(".mact-bg"), i = bg.querySelector("i"), cs = getComputedStyle(i), r = li.getBoundingClientRect(), cv = li.querySelector(".mact-cov").getBoundingClientRect();
    const out = { has: li.classList.contains("has-art"), disp: getComputedStyle(bg).display, img: /url\(/.test(cs.backgroundImage), blur: cs.filter, op: cs.opacity,
      over: getComputedStyle(bg, "::after").backgroundImage, inside: (() => { const b = bg.getBoundingClientRect(); return Math.round(b.width) === li.clientWidth && Math.round(b.height) === li.clientHeight; })(),
      clip: getComputedStyle(li).overflow, h: Math.round(r.height), covRight: Math.round(r.right - cv.right), cov: li.querySelector(".mact-cov").style.backgroundImage === i.style.backgroundImage,
      click: getComputedStyle(bg).pointerEvents };
    li.remove();
    return out;
  });
  ok(art.has && art.disp !== "none" && art.img && art.cov, "com capa: a mesma capa no fundo do card (" + JSON.stringify(art) + ")");
  ok(/blur\(18px\)/.test(art.blur) && art.op === "0.55" && /linear-gradient/.test(art.over), "fundo borrado 18px, 55%, com a sombra da esquerda pra direita");
  ok(art.inside && art.clip === "hidden" && art.click === "none", "fundo preso dentro do card e sem roubar o clique");
  ok(art.h === 80 && art.covRight === 13, "com capa: mesma altura 80px e capinha no lugar (" + art.h + ", " + art.covRight + ")");
  for (const p of [ro, bia]) ok(!p.errs.length, "sem erros na pagina " + p.errs.join(" | "));
} catch (e) { ok(false, "erro: " + (e?.stack || e)); }
await browser.close();
srv.close?.();
fs.rmSync(tmp, { recursive: true, force: true });
console.log(fails ? `${fails} FALHA(S)` : "Tudo ok");
process.exit(fails ? 1 : 0);
