// Tela de entrada (02-12-2026, opcao 9 + cor "A" + foto, escolhas dela). Checa no navegador (servidor local, dados
// temporarios, mudo):
//  - a capa do servidor cobre o fundo, desfocada; sem capa, um degrade; o cartao fica por cima, meio transparente;
//  - nome do servidor em serifa; a cor e uma bolinha dentro do campo do apelido: clica, abre o balaozinho de cores,
//    escolher fecha o balao e pinta a bolinha, o apelido e o avatar;
//  - o avatar mostra a inicial do apelido; clicar nele escolhe uma foto (passa pelo ajuste) e ela entra junto no login;
//  - nada sai do cartao, nada vaza para o lado, e no celular (400 px) tambem cabe.
// SHOTS=<pasta> salva as telas.  Rodar: node tests/login.test.mjs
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
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lobby-login-"));
const PORT = 3095;
fs.writeFileSync(path.join(tmp, "config.json"), JSON.stringify({ nomeDoServidor: "Morro dos Prazeres", senha: "teste", porta: PORT }, null, 2));
const { startServer } = await import(pathToFileURL(path.join(ROOT, "server.js")).href);
await startServer({ configPath: path.join(tmp, "config.json"), dataDir: path.join(tmp, "data"), log: () => {} });
// imagens de teste feitas aqui mesmo (canvas): uma capa larga e uma foto
let fails = 0;
const ok = (cond, msg) => { console.log((cond ? "  ok   " : "  FALHA ") + msg); if (!cond) fails++; };
const browser = await chromium.launch({ args: ["--mute-audio"] });
const shot = async (p, name) => { if (SHOTS) await p.screenshot({ path: path.join(SHOTS, name + ".png") }); };
async function tela(vp = { width: 1280, height: 820 }) {
  const p = await (await browser.newContext({ viewport: vp })).newPage();
  p.errs = [];
  p.on("pageerror", (e) => p.errs.push(e.message));
  await p.goto(`http://localhost:${PORT}`);
  await p.evaluate(() => { localStorage.setItem("perfil", JSON.stringify({ chave: "chave-login-" + Math.random().toString(36).slice(2).padEnd(20, "0"), cor: "mauve" })); localStorage.setItem("lobbySeenNotes", "99"); });
  await p.goto(`http://localhost:${PORT}`);
  await p.waitForSelector("#login:not([hidden]) #nameInput", { state: "visible" });
  await p.waitForSelector("#boot", { state: "detached", timeout: 5000 }).catch(() => {}); // tela de carregamento saiu
  await p.waitForTimeout(300);
  return p;
}
const fundo = (p) => p.evaluate(() => { const st = getComputedStyle(document.querySelector("#login"), "::before"); return { img: st.backgroundImage, blur: st.filter }; });
try {
  // 1) sem capa: degrade, cartao translucido
  const a = await tela();
  const f1 = await fundo(a);
  ok(/radial-gradient/.test(f1.img) && !/url\(/.test(f1.img) && /blur/.test(f1.blur), "sem capa: fundo em degrade desfocado");
  const card = await a.evaluate(() => { const c = document.querySelector(".login-card"), st = getComputedStyle(c); return { bg: st.backgroundColor, blur: st.backdropFilter, h1: getComputedStyle(document.querySelector("#loginTitle")).fontFamily, titulo: document.querySelector("#loginTitle").textContent }; });
  ok(/rgba?\(.*0\.\d+\)|color\(srgb.* \/ 0\.\d+\)/.test(card.bg) && /blur/.test(card.blur), "cartao meio transparente por cima do fundo (" + card.bg + ")");
  ok(card.titulo === "Morro dos Prazeres" && /Source Serif/.test(card.h1), "nome do servidor em serifa");
  // cor: bolinha no campo
  ok(await a.isHidden("#colorPicker"), "cores escondidas ate clicar na bolinha");
  await a.fill("#nameInput", "bia");
  ok((await a.textContent("#loginAvTx")) === "B", "avatar mostra a inicial do apelido");
  await a.click("#loginCorBtn");
  ok(await a.isVisible("#colorPicker"), "clicar na bolinha abre o balao de cores");
  await shot(a, "login-cores");
  const esperado = await a.evaluate(() => getComputedStyle(document.querySelector("#colorPicker button:nth-child(3)")).backgroundColor);
  await a.click("#colorPicker button:nth-child(3)");
  const cor = await a.evaluate(() => ({ aberto: !document.querySelector("#colorPicker").hidden, bola: getComputedStyle(document.querySelector("#loginCorBtn")).backgroundColor, nome: getComputedStyle(document.querySelector("#nameInput")).color, av: getComputedStyle(document.querySelector("#loginAv")).backgroundColor }));
  ok(!cor.aberto && cor.bola === esperado && cor.nome === cor.bola && cor.av === cor.bola, "escolher a cor fecha o balao e pinta bolinha, apelido e avatar");
  // foto pelo avatar
  const foto = await a.evaluate(() => { const c = document.createElement("canvas"); c.width = c.height = 200; const g = c.getContext("2d"); g.fillStyle = "#3a8"; g.fillRect(0, 0, 200, 200); g.fillStyle = "#fff"; g.fillRect(60, 60, 80, 80); return c.toDataURL("image/png").split(",")[1]; });
  fs.writeFileSync(path.join(tmp, "foto.png"), Buffer.from(foto, "base64"));
  await a.setInputFiles("#loginAvFile", path.join(tmp, "foto.png"));
  await a.waitForSelector("#cropDialog[open]", { timeout: 4000 });
  await a.click("#cropDialog button[value=ok]");
  await a.waitForTimeout(500);
  const av = await a.evaluate(() => ({ img: getComputedStyle(document.querySelector("#loginAv")).backgroundImage, tx: document.querySelector("#loginAvTx").textContent }));
  ok(/url\("data:image/.test(av.img) && av.tx === "", "a foto escolhida aparece no avatar");
  const caixa = await a.evaluate(() => { const c = document.querySelector(".login-card").getBoundingClientRect(); return [...document.querySelectorAll(".login-card *")].filter((e) => e.offsetParent && !e.closest("#colorPicker")).every((e) => { const r = e.getBoundingClientRect(); return r.width === 0 || (r.left >= c.left - 1 && r.right <= c.right + 1); }) && document.documentElement.scrollWidth <= innerWidth; });
  ok(caixa, "nada sai do cartao nem vaza para o lado");
  await shot(a, "login-sem-capa");
  await a.fill("#passInput", "teste");
  await a.click("#loginForm button[type=submit]");
  await a.waitForSelector("#app:not([hidden])", { timeout: 15000 });
  await a.waitForFunction(() => !!S.me?.avatar, null, { timeout: 5000 }).catch(() => {});
  ok(await a.evaluate(() => /^(data:image|\/uploads\/)/.test(S.me?.avatar || "") && S.me.name === "bia"), "entrou com a foto e o apelido escolhidos");
  // 2) a dona poe uma capa no servidor: a tela de entrada usa ela no fundo
  const capa = await a.evaluate(() => { const c = document.createElement("canvas"); c.width = 900; c.height = 300; const g = c.getContext("2d"); const gr = g.createLinearGradient(0, 0, 0, 300); gr.addColorStop(0, "#f9a"); gr.addColorStop(1, "#526"); g.fillStyle = gr; g.fillRect(0, 0, 900, 300); return c.toDataURL("image/jpeg", 0.9); });
  const r = await a.evaluate((d) => new Promise((ok) => S.socket.emit("server-banner", d, ok)), capa);
  ok(r?.ok, "capa do servidor salva");
  const b = await tela();
  const f2 = await fundo(b);
  ok(/url\(/.test(f2.img) && /blur/.test(f2.blur), "com capa: a capa do servidor no fundo, desfocada");
  await shot(b, "login-capa");
  // 3) celular
  const c = await tela({ width: 400, height: 760 });
  const cel = await c.evaluate(() => { const r = document.querySelector(".login-card").getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && document.documentElement.scrollWidth <= innerWidth; });
  ok(cel, "no celular o cartao cabe na tela");
  await shot(c, "login-celular");
  ok(![a, b, c].some((p) => p.errs.length), "nenhum erro na pagina " + [a, b, c].flatMap((p) => p.errs).join(" | "));
} catch (e) { console.log("ERRO", e.stack); fails++; }
await browser.close();
console.log(fails ? `\n${fails} FALHA(S)` : "\nTudo ok");
process.exit(fails ? 1 : 0);
