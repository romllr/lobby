// Escolher cor (02-12-2026, pedido dela): todo seletor de cor tem no maximo 5 cores prontas + a roda de cores no fim.
// A cor tirada da roda entra no comeco e empurra a mais antiga para fora (historico), e o historico fica salvo.
// Checa no navegador (servidor local, dados temporarios, mudo), nos lugares onde a pessoa troca cor:
//  - tela de entrada (cor da pessoa), Configuracoes > Perfil (cor do nome e cor do perfil), Aparencia (cor de destaque,
//    com a "cor do tema" antes), Configuracoes do servidor > Cargos (cor do cargo, com "Padrao" antes);
//  - roda de cores: a cor nova vira a primeira, continuam 5, a mais antiga sai, e o historico volta depois de recarregar;
//  - bug de 02-12-2026: cor do perfil em codigo (#rrggbb) virava uma cor sorteada ao abrir de novo. Agora fica.
// Rodar: node tests/cores.test.mjs
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const PW = process.env.PLAYWRIGHT_PATH || path.join(os.homedir(), "motion-studio/node_modules/playwright/index.js");
const pwMod = await import(pathToFileURL(PW).href);
const { chromium } = pwMod.default ?? pwMod;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lobby-cores-"));
const PORT = 3096;
fs.writeFileSync(path.join(tmp, "config.json"), JSON.stringify({ nomeDoServidor: "Lobby", senha: "teste", porta: PORT }, null, 2));
const { startServer } = await import(pathToFileURL(path.join(ROOT, "server.js")).href);
await startServer({ configPath: path.join(tmp, "config.json"), dataDir: path.join(tmp, "data"), log: () => {} });
let fails = 0;
const ok = (cond, msg) => { console.log((cond ? "  ok   " : "  FALHA ") + msg); if (!cond) fails++; };
const browser = await chromium.launch({ args: ["--mute-audio"] });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 820 } });
const p = await ctx.newPage();
const errs = [];
p.on("pageerror", (e) => errs.push(e.message));
// o que tem dentro de um seletor: quantas cores prontas, se a roda e a ultima, e as cores
const ver = (sel) => p.evaluate((sel) => { const box = document.querySelector(sel); const kids = [...box.children];
  return { prontas: kids.filter((k) => k.tagName === "BUTTON").length, rodaNoFim: kids.at(-1)?.classList.contains("cor-roda") && !!kids.at(-1).querySelector("input[type=color]"),
    cores: kids.filter((k) => k.tagName === "BUTTON").map((b) => b.title) }; }, sel);
const roda = (sel, hex) => p.evaluate(([sel, hex]) => { const i = document.querySelector(sel + " .cor-roda input"); i.value = hex; i.dispatchEvent(new Event("input", { bubbles: true })); i.dispatchEvent(new Event("change", { bubbles: true })); }, [sel, hex]);
try {
  await p.goto(`http://localhost:${PORT}`);
  await p.evaluate(() => { localStorage.setItem("perfil", JSON.stringify({ chave: "chave-cores-0000000000000000001", cor: "mauve" })); localStorage.setItem("lobbySeenNotes", "99"); });
  await p.goto(`http://localhost:${PORT}`);
  await p.waitForSelector("#login:not([hidden]) #nameInput", { state: "visible" });
  // tela de entrada
  let v = await ver("#colorPicker");
  ok(v.prontas === 5 && v.rodaNoFim, `entrada: ${v.prontas} cores prontas e a roda no fim`);
  const antes = v.cores;
  await roda("#colorPicker", "#123456");
  v = await ver("#colorPicker");
  ok(v.cores[0] === "#123456" && v.prontas === 5 && v.cores.slice(1).join() === antes.slice(0, 4).join(), "roda: a cor nova vira a primeira e a mais antiga sai");
  ok(await p.evaluate(() => getComputedStyle(document.querySelector("#loginCorBtn")).backgroundColor) === "rgb(18, 52, 86)", "a cor da roda vale na hora (bolinha do campo)");
  await p.fill("#nameInput", "Ro");
  await p.fill("#passInput", "teste");
  await p.click("#loginForm button[type=submit]");
  await p.waitForSelector("#app:not([hidden])", { timeout: 15000 });
  await p.waitForFunction(() => typeof S !== "undefined" && S.me?.uid);
  ok(await p.evaluate(() => S.me.color === "#123456"), "entrou com a cor tirada da roda");
  // recarrega: a cor em codigo continua (bug) e o historico tambem
  await p.reload();
  await p.waitForFunction(() => typeof S !== "undefined" && S.me?.uid);
  await p.waitForTimeout(400);
  ok(await p.evaluate(() => Profile.data.cor === "#123456" && S.me.color === "#123456"), "cor em codigo continua depois de abrir de novo");
  await p.evaluate(() => document.querySelectorAll("dialog[open]").forEach((d) => d.close()));
  // configuracoes > perfil
  await p.evaluate(() => openSettings());
  // estilo do nome V2 (04-12-2026): sem cores prontas; o pincel abre a janelinha do Lobby, com os Recentes da entrada
  await p.click("#nsBrush");
  await p.waitForSelector(".lc-pop .lc-rec");
  const rec = await p.evaluate(() => [...document.querySelectorAll(".lc-pop .lc-rec button")].map((b) => b.title));
  ok(rec[0] === "#123456", "cor do nome: a janelinha do pincel traz o mesmo historico da entrada (" + rec.join(" ") + ")");
  await p.keyboard.press("Escape");
  v = await ver("#pcBgs");
  ok(v.prontas === 5 && v.rodaNoFim, "cor do perfil: 5 + roda");
  await roda("#pcBgs", "#224466");
  v = await ver("#pcBgs");
  ok(v.cores[0] === "#224466" && v.prontas === 5, "cor do perfil: roda entra no historico");
  // aparencia
  await p.evaluate(() => showPane("tema"));
  const ac = await p.evaluate(() => { const box = document.querySelector("#setAccents"); return { tema: !!box.querySelector(".acc-theme"), prontas: box.querySelectorAll(".cor-lista > button").length, roda: !!box.querySelector(".cor-lista > .cor-roda:last-child") }; });
  ok(ac.tema && ac.prontas === 5 && ac.roda, "cor de destaque: a do tema + 5 + roda");
  await roda("#setAccents", "#ff8800");
  ok(await p.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--accent").trim() === "#ff8800"), "cor de destaque da roda muda o app na hora");
  await p.evaluate(() => { document.querySelector("#settings").close(); });
  // cargos
  await p.evaluate(() => new Promise((ok) => S.socket.emit("role-create", { name: "Teste", color: "#1abc9c" }, ok)));
  await p.waitForTimeout(300);
  await p.evaluate(() => { openServerSettings(); showServerPane("cargos"); roleStartEdit(S.roles.roles[0].id); });
  await p.waitForSelector(".re-grid", { timeout: 4000 });
  v = await ver(".re-grid");
  const padrao = await p.evaluate(() => !!document.querySelector(".re-big.def"));
  ok(padrao && v.prontas === 5 && v.rodaNoFim, "cor do cargo: Padrao + 5 + roda");
  // historico salvo: volta depois de recarregar
  await p.reload();
  await p.waitForFunction(() => typeof S !== "undefined" && S.me?.uid);
  await p.evaluate(() => { document.querySelectorAll("dialog[open]").forEach((d) => d.close()); openSettings(); });
  v = await ver("#pcBgs");
  ok(v.cores[0] === "#224466", "historico da roda continua depois de recarregar");
  ok(!errs.length, "nenhum erro na pagina " + errs.join(" | "));
} catch (e) { console.log("ERRO", e.stack); fails++; }
await browser.close();
console.log(fails ? `\n${fails} FALHA(S)` : "\nTudo ok");
process.exit(fails ? 1 : 0);
