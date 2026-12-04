// Estilo do nome V2 (beta-ui item 11, aprovado 04-12-2026). Escolha dela:
//  - sai a secao "Estilo do nome" (e as cores prontas); o campo "Nome de exibicao" ja mostra o nome com a cor e o efeito;
//  - o pincel abre a janelinha do Lobby: previa, Cor unica / Degrade, 2 ou 3 cores, quadrado + matiz, #hex, recentes, efeitos;
//  - toda roda de cor do app abre essa janelinha (nao a do Windows).
// Servidor local, dados temporarios, mudo.  Rodar: node tests/estilo-nome.test.mjs
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const SHOTS = process.env.SHOTS || "";
const PW = process.env.PLAYWRIGHT_PATH || path.join(os.homedir(), "motion-studio/node_modules/playwright/index.js");
const pwMod = await import(pathToFileURL(PW).href);
const { chromium } = pwMod.default ?? pwMod;

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lobby-nome-"));
const PORT = 3085;
fs.writeFileSync(path.join(tmp, "config.json"), JSON.stringify({ nomeDoServidor: "Lobby", senha: "teste", porta: PORT }, null, 2));
const { startServer } = await import(pathToFileURL(path.join(ROOT, "server.js")).href);
const srv = await startServer({ configPath: path.join(tmp, "config.json"), dataDir: path.join(tmp, "data"), log: () => {} });

let fails = 0;
const ok = (cond, msg) => { console.log((cond ? "  ok   " : "  FALHA ") + msg); if (!cond) fails++; };
const browser = await chromium.launch({ args: ["--mute-audio"] });
try {
  const p = await (await browser.newContext({ viewport: { width: 1280, height: 860 }, reducedMotion: "reduce" })).newPage();
  const errs = [];
  p.on("pageerror", (e) => errs.push(e.message));
  await p.goto(`http://localhost:${PORT}`);
  await p.evaluate(() => { localStorage.setItem("perfil", JSON.stringify({ chave: "chave-nome-00000000000000000001", cor: "mauve" })); localStorage.setItem("lobbySeenNotes", "99"); });
  await p.goto(`http://localhost:${PORT}`);
  await p.waitForSelector("#login:not([hidden]) #nameInput", { state: "visible" });
  await p.fill("#nameInput", "Ro"); await p.fill("#passInput", "teste"); await p.click("#loginForm button[type=submit]");
  await p.waitForSelector("#app:not([hidden])", { timeout: 15000 });
  await p.waitForFunction(() => typeof S !== "undefined" && S.me?.uid);
  await p.evaluate(() => document.querySelectorAll("dialog[open]").forEach((d) => d.close()));
  await p.evaluate(() => openSettings());
  await p.waitForTimeout(300);

  const sec = await p.evaluate(() => ({ titulos: [...document.querySelectorAll('#settings .pane[data-pane="perfil"] .sg-h')].map((h) => h.textContent), presets: !!document.querySelector("#nsPresets, #setColors, input[name=nsAnim]") }));
  ok(!sec.titulos.includes("Estilo do nome") && !sec.presets, "a secao 'Estilo do nome' e as cores prontas sairam (" + sec.titulos.join(", ") + ")");
  let f = await p.evaluate(() => { const s = document.querySelector("#nsShow"), i = document.querySelector("#setName"); return { txt: s?.textContent, nick: !!s?.querySelector(".nick"), inputInvisivel: getComputedStyle(i).color === "rgba(0, 0, 0, 0)", pincel: !!document.querySelector("#nsField #nsBrush") }; });
  ok(f.txt === "Ro" && f.nick && f.inputInvisivel && f.pincel, "o campo mostra o nome estilizado e tem o pincel " + JSON.stringify(f));
  // digitar: no foco vira campo normal; ao sair o nome novo aparece estilizado
  await p.click("#setName");
  await p.waitForTimeout(400);
  const foco = await p.evaluate(() => ({ show: getComputedStyle(document.querySelector("#nsShow")).visibility, cor: getComputedStyle(document.querySelector("#setName")).color, ativo: document.activeElement?.id }));
  ok(foco.show === "hidden" && foco.cor !== "rgba(0, 0, 0, 0)" && foco.ativo === "setName", "no foco o campo vira um campo de texto normal " + JSON.stringify(foco));
  await p.fill("#setName", "Roana");
  await p.click("#settings .sg-h >> nth=0");
  ok(await p.evaluate(() => document.querySelector("#nsShow").textContent === "Roana"), "o nome digitado aparece estilizado no campo");

  // pincel: janelinha do Lobby
  await p.click("#nsBrush");
  await p.waitForSelector(".lc-pop .ns-pop");
  const pop = await p.evaluate(() => { const q = (s) => document.querySelector(".lc-pop " + s); const r = q(".ns-pop").getBoundingClientRect(), b = document.querySelector("#nsField").getBoundingClientRect();
    return { prev: q(".ns-pv-nm")?.textContent, seg: [...document.querySelectorAll(".lc-pop .lc-seg button")].map((x) => x.textContent), sv: !!q(".lc-sv"), hue: !!q(".lc-hue"), hex: q(".lc-hex")?.value,
      fx: [...document.querySelectorAll(".lc-pop .ns-fx button")].map((x) => x.dataset.anim).join(), on: q(".ns-fx button.on")?.dataset.anim, dentro: r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight, abaixo: r.top >= b.bottom - 1 }; });
  ok(pop.prev === "Roana" && pop.seg.join() === "Cor única,Degradê" && pop.sv && pop.hue && /^#[0-9a-f]{6}$/.test(pop.hex), "janelinha: previa, Cor unica/Degrade, quadrado + matiz e #hex " + JSON.stringify(pop));
  ok(pop.fx === "none,shimmer,rainbow,glow,wave,breathe,flow,sparkle" && pop.on === "none", "os 8 efeitos, 'Nenhum' marcado");
  ok(pop.dentro, "a janelinha cabe na tela " + JSON.stringify(pop));
  // cor unica pelo #hex
  await p.fill(".lc-pop .lc-hex", "#ff8800");
  await p.press(".lc-pop .lc-hex", "Enter");
  await p.waitForTimeout(100);
  f = await p.evaluate(() => ({ cor: draft.cor, show: getComputedStyle(document.querySelector("#nsShow .nick .nt") || document.querySelector("#nsShow .nick")).color, sujo: document.querySelector("#settings").classList.contains("dirty") }));
  ok(f.cor === "#ff8800" && f.show === "rgb(255, 136, 0)" && f.sujo, "#hex muda a cor do nome no campo e liga o Salvar " + JSON.stringify(f));
  // arrastar no quadrado muda a cor
  const sv = await p.locator(".lc-pop .lc-sv").boundingBox();
  await p.mouse.move(sv.x + sv.width * 0.2, sv.y + sv.height * 0.5); await p.mouse.down(); await p.mouse.move(sv.x + sv.width * 0.25, sv.y + sv.height * 0.5); await p.mouse.up();
  ok(await p.evaluate(() => draft.cor !== "#ff8800" && /^#[0-9a-f]{6}$/.test(draft.cor)), "arrastar no quadrado muda a cor (" + (await p.evaluate(() => draft.cor)) + ")");
  ok(await p.evaluate(() => [...document.querySelectorAll(".lc-pop .lc-rec button")].some((b) => b.title === "#ff8800")), "a cor usada entra nos Recentes");
  // degrade: 2 cores, + poe a 3a, - tira
  await p.click(".lc-pop .lc-seg button[data-m=grad]");
  let g = await p.evaluate(() => ({ stops: document.querySelectorAll(".lc-pop .ns-stop:not(.add)").length, grad: draftStyle().gradient.length, show: document.querySelector("#nsShow .nick").classList.contains("grad") }));
  ok(g.stops === 2 && g.grad === 2 && g.show, "Degradê: 2 cores e o nome do campo em degradê " + JSON.stringify(g));
  await p.click(".lc-pop .ns-stop.add");
  await p.fill(".lc-pop .lc-hex", "#00ccff"); await p.press(".lc-pop .lc-hex", "Enter");
  g = await p.evaluate(() => ({ stops: document.querySelectorAll(".lc-pop .ns-stop:not(.add)").length, g: draftStyle().gradient }));
  ok(g.stops === 3 && g.g.length === 3 && g.g[2] === "#00ccff", "+ poe a 3ª cor e o #hex muda a cor escolhida " + JSON.stringify(g));
  await p.click(".lc-pop .ns-stop.add");
  ok(await p.evaluate(() => draftStyle().gradient.length === 2), "− tira a 3ª cor");
  // efeito
  await p.click('.lc-pop .ns-fx button[data-anim="wave"]');
  ok(await p.evaluate(() => draft.estilo.anim === "wave" && document.querySelector("#nsShow .nick").classList.contains("a-wave") && document.querySelector('.lc-pop .ns-fx button.on').dataset.anim === "wave"), "efeito Onda vale no campo e fica marcado");
  if (SHOTS) await p.screenshot({ path: path.join(SHOTS, "estilo-nome-pop.png") });
  // fecha com Esc (sem fechar as configuracoes) e salva
  await p.keyboard.press("Escape");
  ok(await p.evaluate(() => !document.querySelector(".lc-pop") && document.querySelector("#settings").open), "Esc fecha so a janelinha");
  await p.click("#setSave");
  await p.waitForTimeout(600);
  const salvo = await p.evaluate(() => ({ g: S.me.style?.gradient?.length, a: S.me.style?.anim, n: S.me.name }));
  ok(salvo.g === 2 && salvo.a === "wave" && salvo.n === "Roana", "Salvar grava o degradê e o efeito " + JSON.stringify(salvo));
  if (SHOTS) await p.screenshot({ path: path.join(SHOTS, "estilo-nome-campo.png") });
  // roda de cor de outro lugar (cor do perfil) abre a mesma janelinha, e a cor vale
  await p.click("#pcBgs .cor-roda");
  ok(await p.evaluate(() => !!document.querySelector(".lc-pop .lc-sv") && !document.querySelector(".lc-pop .ns-pop")), "a roda da cor do perfil abre a janelinha do Lobby");
  await p.fill(".lc-pop .lc-hex", "#224466"); await p.press(".lc-pop .lc-hex", "Enter");
  await p.keyboard.press("Escape");
  await p.waitForTimeout(200);
  ok(await p.evaluate(() => document.querySelector("#pcBgs > button")?.title === "#224466"), "a cor tirada na janelinha entra na lista da cor do perfil");
  ok(!errs.length, "sem erros na pagina " + errs.join(" | "));
} catch (e) { ok(false, "erro: " + (e?.stack || e)); }
await browser.close();
srv.close?.();
fs.rmSync(tmp, { recursive: true, force: true });
console.log(fails ? `${fails} FALHA(S)` : "Tudo ok");
process.exit(fails ? 1 : 0);
