// Perfil com fundo proprio (beta-ui item 15, aprovado 05-12-2026): todo texto do cartao fica legivel.
// Bug que ela mostrou: fundo claro no cartao -> nome (cor clara), "dona", Online, Sobre mim e Spotify ilegiveis
// (contraste 1,1 a 2,0). Checa no navegador (servidor local, dados temporarios, mudo):
//  - cartao grande e cartao pequeno em 5 fundos (branco, amarelo, rosa, azul, escuro): nenhum texto abaixo de 4,5;
//  - os blocos de dentro (cargos, Sobre mim) seguem a cor do cartao, nao o marrom do tema;
//  - tirar o fundo volta as cores originais (nada fica preso do ajuste anterior);
//  - nenhum erro na pagina.
// SHOTS=<pasta> salva as telas.  Rodar: node tests/perfil-contraste.test.mjs
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const PW = process.env.PLAYWRIGHT_PATH || path.join(os.homedir(), "motion-studio/node_modules/playwright/index.js");
const pwMod = await import(pathToFileURL(PW).href);
const { chromium } = pwMod.default ?? pwMod;
const SHOTS = process.env.SHOTS || "";
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lobby-contraste-"));
const PORT = 3093;
fs.writeFileSync(path.join(tmp, "config.json"), JSON.stringify({ nomeDoServidor: "Lobby", senha: "teste", porta: PORT }, null, 2));
const { startServer } = await import(pathToFileURL(path.join(ROOT, "server.js")).href);
const srv = await startServer({ configPath: path.join(tmp, "config.json"), dataDir: path.join(tmp, "data"), log: () => {} });

let fails = 0;
const ok = (cond, msg) => { console.log((cond ? "  ok   " : "  FALHA ") + msg); if (!cond) fails++; };
const browser = await chromium.launch({ args: ["--mute-audio"] });
const errs = [];
// mede o contraste real de cada texto do cartao contra o fundo que esta atras dele
const badTexts = (p, sel) => p.evaluate((sel) => {
  const card = document.querySelector(sel);
  if (!card) return ["(cartao nao abriu)"];
  const cx = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  const rgb = (s) => { cx.clearRect(0, 0, 1, 1); cx.fillStyle = "#000"; cx.fillStyle = s; cx.fillRect(0, 0, 1, 1); const d = cx.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2], d[3] / 255]; };
  const L = ([r, g, b]) => { const f = (c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
  const bgOf = (n) => { for (let e = n; e; e = e.parentElement) { const c = rgb(getComputedStyle(e).backgroundColor); if (c[3] > 0.5) return c; } return [255, 255, 255]; };
  const bad = [];
  for (const n of card.querySelectorAll("*")) {
    const own = [...n.childNodes].some((t) => t.nodeType === 3 && t.textContent.trim());
    if (!own || !n.getClientRects().length) continue;
    const cs = getComputedStyle(n);
    if (cs.visibility === "hidden" || cs.webkitTextFillColor === "rgba(0, 0, 0, 0)" || cs.backgroundClip === "text" || rgb(cs.color)[3] < 0.1) continue;
    if (n.closest(".r3-now.hero, .r3-glass, .lc-cover, .avatar, .lc-av, .ucm-x")) continue;
    const a = L(rgb(cs.color)), b = L(bgOf(n));
    const cr = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    if (cr < 4.5) bad.push(`"${n.textContent.trim().slice(0, 22)}" ${cr.toFixed(1)}`);
  }
  return bad;
}, sel);
try {
  const p = await (await browser.newContext({ viewport: { width: 1280, height: 860 } })).newPage();
  p.on("pageerror", (e) => errs.push(e.message));
  await p.goto(`http://localhost:${PORT}`);
  await p.evaluate(() => { localStorage.setItem("perfil", JSON.stringify({ chave: "chave-ro-contraste-00000000000001" })); localStorage.setItem("lobbySeenNotes", "99"); });
  await p.goto(`http://localhost:${PORT}`);
  await p.waitForSelector("#login:not([hidden]) #nameInput", { state: "visible" });
  await p.fill("#nameInput", "ro");
  await p.fill("#passInput", "teste");
  await p.click("#loginForm button[type=submit]");
  await p.waitForSelector("#app:not([hidden])", { timeout: 15000 });
  await p.waitForFunction(() => typeof S !== "undefined" && S.me?.uid);
  await p.evaluate(() => document.querySelectorAll("dialog[open]").forEach((d) => d.close()));

  const FUNDOS = [["branco", "#ffffff", "#e6e6e6"], ["amarelo", "#fff6c9", "#f9e2af"], ["rosa", "#fde2f3", "#f5c2e7"], ["azul", "#dbe7fd", "#89b4fa"], ["escuro", "#1e1e2e", "#cba6f7"]];
  for (const [tag, bg, color] of FUNDOS) {
    await p.evaluate(([bg, color]) => new Promise((ok) => S.socket.emit("profile", { color, perfil: { bg, bio: "oi, tudo bem?", sub: "°-°" } }, ok)), [bg, color]);
    await p.waitForTimeout(400);
    // cartao grande (perfil completo), com a ficha do Spotify
    await p.evaluate(() => openBigCard(S.me.uid));
    await p.waitForSelector(".ucard.big.r3");
    await p.evaluate(() => { const s = document.querySelector(".ucard.big .sp-slot, .ucard.big .sp-box"); const f = spotifyBox({ title: "pink bubblegum", artist: "lavi kou", at: Date.now() - 6 * 3600e3 }, false); if (s) s.replaceWith(f); else document.querySelector(".ucard.big .lc-body, .ucard.big")?.append(f); });
    await p.waitForTimeout(800);
    if (SHOTS) await p.locator(".ucard.big.r3").screenshot({ path: path.join(SHOTS, `contraste-${tag}-grande.png`) });
    const big = await badTexts(p, ".ucard.big.r3");
    ok(!big.length, `cartao grande, fundo ${tag}: todo texto com contraste >= 4,5${big.length ? " (" + big.join(", ") + ")" : ""}`);
    if (tag === "branco") {
      // brilho do fundo da ficha (0 = preto, 255 = branco): no fundo branco tem que ser claro
      const inner = await p.evaluate(() => {
        const r = document.querySelector(".ucard.big .r3-ficha, .ucard.big .sp-box");
        if (!r) return -1;
        const cx = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
        cx.fillStyle = getComputedStyle(r).backgroundColor; cx.fillRect(0, 0, 1, 1);
        const [R, G, B] = cx.getImageData(0, 0, 1, 1).data;
        return Math.round((R + G + B) / 3);
      });
      ok(inner > 180, `blocos de dentro seguem o fundo claro, nao o marrom do tema (brilho ${inner})`);
    }
    await p.evaluate(() => closeBigCard());
    // cartao pequeno (clique no nome)
    await p.evaluate(() => openUserCard({ clientX: 500, clientY: 300, currentTarget: document.body, target: document.body, stopPropagation() {} }, S.me.uid));
    await p.waitForSelector(".ucard.lbc");
    await p.waitForTimeout(700);
    if (SHOTS) await p.locator(".ucard.lbc").screenshot({ path: path.join(SHOTS, `contraste-${tag}-pequeno.png`) });
    const small = await badTexts(p, ".ucard.lbc");
    ok(!small.length, `cartao pequeno, fundo ${tag}: todo texto com contraste >= 4,5${small.length ? " (" + small.join(", ") + ")" : ""}`);
    await p.evaluate(() => document.querySelectorAll(".ucard:not(.big)").forEach((c) => c.remove()));
  }
  // tirar o fundo: o mesmo cartao volta para as cores do tema, sem cor presa do ajuste
  const restored = await p.evaluate(() => {
    const card = document.createElement("div");
    card.className = "ucard lbc";
    card.innerHTML = '<div class="c5-in"><span class="x" style="color: rgb(240, 240, 240)">texto</span></div>';
    document.body.append(card);
    applyCardLook(card, { bg: "#ffffff" });
    Legible.run(card);
    const ajustada = card.querySelector(".x").style.color;
    applyCardLook(card, {});
    const volta = card.querySelector(".x").style.color;
    card.remove();
    return { ajustada, volta };
  });
  ok(restored.ajustada !== "rgb(240, 240, 240)" && restored.volta === "rgb(240, 240, 240)", `tirar o fundo volta a cor original (${restored.ajustada} -> ${restored.volta})`);
  ok(!errs.length, "nenhum erro na pagina" + (errs.length ? ": " + errs.join(" | ") : ""));
} catch (e) {
  console.log("  FALHA " + e.message);
  fails++;
}
await browser.close();
await srv?.close?.();
console.log(fails ? `\n${fails} falha(s)` : "\ntudo ok");
process.exit(fails ? 1 : 0);
