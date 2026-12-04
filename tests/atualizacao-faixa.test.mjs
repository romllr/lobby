// Versao nova do app (04-12-2026, escolha U3 dela): no lugar da janela no meio da tela, uma faixa fina no topo do app:
// "Lobby vX disponivel · N novidades · Ver o que muda" (abre a lista embaixo) · Depois · Atualizar e reabrir.
// "Depois" esconde a faixa e deixa a pilula verde na barra; clicar na pilula traz a faixa de volta.
// No navegador de verdade (servidor local, dados temporarios, mudo; o app de PC e simulado).  Rodar: node tests/atualizacao-faixa.test.mjs
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const SHOTS = process.env.SHOTS || "";
const PW = process.env.PLAYWRIGHT_PATH || path.join(os.homedir(), "motion-studio/node_modules/playwright/index.js");
const pwMod = await import(pathToFileURL(PW).href);
const { chromium } = pwMod.default ?? pwMod;

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lobby-updbar-"));
const PORT = 3087;
fs.writeFileSync(path.join(tmp, "config.json"), JSON.stringify({ nomeDoServidor: "Lobby", senha: "teste", porta: PORT }, null, 2));
const { startServer } = await import(pathToFileURL(path.join(ROOT, "server.js")).href);
const srv = await startServer({ configPath: path.join(tmp, "config.json"), dataDir: path.join(tmp, "data"), log: () => {} });

let fails = 0;
const ok = (cond, msg) => { console.log((cond ? "  ok   " : "  FALHA ") + msg); if (!cond) fails++; };
const browser = await chromium.launch({ args: ["--mute-audio"] });
try {
  const p = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
  const errs = [];
  p.on("pageerror", (e) => errs.push(e.message));
  // app de PC simulado: so o que a faixa usa
  await p.addInitScript(() => { window.__go = 0; window.lobbyDesktop = { updateGo: async () => { window.__go++; return { status: "baixando" }; } }; });
  await p.goto(`http://localhost:${PORT}`);
  await p.evaluate(() => { localStorage.setItem("perfil", JSON.stringify({ chave: "chave-upd-0000000000000000000001" })); localStorage.setItem("lobbySeenNotes", "99"); });
  await p.goto(`http://localhost:${PORT}`);
  await p.waitForSelector("#login:not([hidden]) #nameInput", { state: "visible" });
  await p.fill("#nameInput", "Ro");
  await p.fill("#passInput", "teste");
  await p.click("#loginForm button[type=submit]");
  await p.waitForSelector("#app:not([hidden])", { timeout: 15000 });
  await p.waitForFunction(() => typeof S !== "undefined" && S.me?.uid);
  await p.evaluate(() => document.querySelectorAll("dialog[open]").forEach((d) => d.close()));
  ok(await p.evaluate(() => document.querySelector("#updBar").hidden), "sem versao nova: sem faixa");

  await p.evaluate(() => offerUpdate({ versao: "2.20", novidades: ["Toca-discos no canal de música", "Voz sem picotes", "Transmissão limpa"] }));
  await p.waitForTimeout(300);
  const f = await p.evaluate(() => { const b = document.querySelector("#updBar"), r = b.getBoundingClientRect(), tb = document.querySelector(".topbar").getBoundingClientRect();
    return { vis: !b.hidden && r.height >= 40, txt: b.innerText.replace(/\s+/g, " "), acima: r.bottom <= tb.top + 1, pill: !document.querySelector(".upd-pill").hidden, modal: !!document.querySelector(".upd-back") }; });
  ok(f.vis && /Lobby v2\.20 disponível/.test(f.txt) && /3 novidades/.test(f.txt) && /Ver o que muda/.test(f.txt) && /Depois/.test(f.txt) && /Atualizar e reabrir/.test(f.txt), "faixa no topo: " + f.txt);
  ok(f.acima && !f.pill && !f.modal, "a faixa fica acima da barra do canal, sem a pilula e sem janela no meio da tela");
  await p.click("#updBar .ub-see");
  const pop = await p.evaluate(() => [...document.querySelectorAll("#updBar .ub-pop li")].map((l) => l.textContent));
  ok(pop.length === 3 && /Toca-discos/.test(pop[0]), "Ver o que muda: lista as novidades embaixo da faixa");
  if (SHOTS) await p.screenshot({ path: path.join(SHOTS, "faixa-aberta.png") });
  await p.click("#updBar .ub-see");
  ok(await p.evaluate(() => !document.querySelector("#updBar .ub-pop")), "Esconder fecha a lista");
  // Depois: some a faixa, fica a pilula verde; a pilula traz a faixa de volta
  await p.click("#updBar .btn.ghost");
  const d = await p.evaluate(() => ({ bar: document.querySelector("#updBar").hidden, pill: document.querySelector(".upd-pill"), }));
  const pill = await p.evaluate(() => { const b = document.querySelector(".upd-pill"); return !b.hidden && b.classList.contains("update") ? b.textContent : ""; });
  ok(d.bar && /Atualização disponível/.test(pill), "Depois: a faixa some e fica a pilula verde (" + pill + ")");
  await p.click(".upd-pill");
  ok(await p.evaluate(() => !document.querySelector("#updBar").hidden), "clicar na pilula traz a faixa de volta");
  // Atualizar e reabrir: baixa (app de PC) e avisa na faixa
  await p.click("#updBar .btn.primary");
  await p.waitForTimeout(300);
  const go = await p.evaluate(() => ({ n: window.__go, txt: document.querySelector("#updBar").innerText }));
  ok(go.n === 1 && /Baixando/.test(go.txt) && !/Atualizar e reabrir/.test(go.txt), "Atualizar e reabrir: baixa e a faixa mostra Baixando");
  ok(!errs.length, "sem erros na pagina " + errs.join(" | "));
} catch (e) { ok(false, "erro: " + (e?.stack || e)); }
await browser.close();
srv.close?.();
fs.rmSync(tmp, { recursive: true, force: true });
console.log(fails ? `${fails} FALHA(S)` : "Tudo ok");
process.exit(fails ? 1 : 0);
