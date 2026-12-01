// Regressao (01-12-2026): Configuracoes > Atalhos. Ela relatou: "nao ta funcionando a opcao de editar atalho e nem usar o atalho".
//  1. Clicar num atalho entra em gravacao ("Aperte as teclas...").
//  2. Apertar uma combinacao nova grava e aparece na lista.
//  3. Com as Configuracoes fechadas, o atalho novo dispara a acao (Mostrar/esconder membros).
//  4. O atalho padrao do microfone (Ctrl+Shift+M) funciona.
// Sobe um servidor de teste com dados zerados numa pasta temporaria (nunca os dados reais). Navegador mudo.
// Rodar: node tests/atalhos.test.mjs
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const PW = process.env.PLAYWRIGHT_PATH || path.join(os.homedir(), "motion-studio/node_modules/playwright/index.js");
const pwMod = await import(pathToFileURL(PW).href);
const { chromium } = pwMod.default ?? pwMod;
const SHOTS = process.env.SHOTS || "";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lobby-atalhos-"));
const PORT = 3079;
fs.writeFileSync(path.join(tmp, "config.json"), JSON.stringify({ nomeDoServidor: "Teste", senha: "teste", porta: PORT }, null, 2));
const { startServer } = await import(pathToFileURL(path.join(ROOT, "server.js")).href);
const srv = await startServer({ configPath: path.join(tmp, "config.json"), dataDir: path.join(tmp, "data"), log: () => {} });

let fails = 0;
const ok = (cond, msg) => { console.log((cond ? "  ok   " : "  FALHA ") + msg); if (!cond) fails++; };

const browser = await chromium.launch({ args: ["--mute-audio"] });
try {
  const p = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  const errs = [];
  p.on("pageerror", (e) => errs.push(e.message));
  await p.goto(`http://localhost:${PORT}`);
  await p.waitForSelector("#login:not([hidden]) #nameInput", { state: "visible" });
  await p.fill("#nameInput", "Teste");
  await p.fill("#passInput", "teste");
  await p.click("#loginForm button[type=submit]");
  await p.waitForSelector("#app:not([hidden])", { timeout: 15000 });
  await p.waitForFunction(() => typeof S !== "undefined" && S.me?.uid);
  await p.waitForTimeout(500);

  // caminho real: abre Configuracoes e clica na aba Atalhos
  await p.evaluate(() => openSettings());
  await p.click('#settings .tabs button[data-pane="atalhos"]');
  await p.waitForSelector('#settings .pane[data-pane="atalhos"]:not([hidden]) .kb-row');
  const rows = await p.$$eval("#kbList .kb-row", (r) => r.map((x) => x.textContent));
  ok(rows.length >= 10, `lista de atalhos tem ${rows.length} linhas`);

  // 1) clicar no atalho de "Mostrar/esconder membros"
  const idx = rows.findIndex((t) => t.includes("membros"));
  const cap = () => p.locator("#kbList .kb-row").nth(idx).locator(".kb-cap");
  await cap().click();
  ok((await cap().textContent()).includes("Aperte as teclas"), "clicar no atalho entra em gravacao: " + (await cap().textContent()));
  if (SHOTS) await p.screenshot({ path: path.join(SHOTS, "atalhos-gravando.png") });

  // 2) grava Ctrl+Alt+K
  await p.keyboard.press("Control+Alt+KeyK");
  await p.waitForTimeout(200);
  const saved = await p.evaluate(() => keysCfg().members);
  ok(saved === "Ctrl+Alt+KeyK", "combinacao nova gravada: " + saved);
  ok(/Ctrl.*Alt.*K/.test(await cap().textContent()), "lista mostra a combinacao nova: " + (await cap().textContent()));
  if (SHOTS) await p.screenshot({ path: path.join(SHOTS, "atalhos-gravado.png") });

  // 3) fecha as configuracoes e usa o atalho novo
  await p.keyboard.press("Escape");
  await p.waitForTimeout(300);
  if (await p.evaluate(() => $("#settings").open)) await p.evaluate(() => $("#settings").close());
  await p.click("body", { position: { x: 700, y: 450 } }).catch(() => {});
  const state = () => p.evaluate(() => [$("#membersBtn")?.className, $("#members")?.hidden, document.querySelector(".members")?.offsetParent != null].join("|"));
  const before = await state();
  await p.keyboard.press("Control+Alt+KeyK");
  await p.waitForTimeout(300);
  const after = await state();
  ok(before !== after, `atalho novo dispara a acao (membros): ${before} -> ${after}`);

  // 4) Ctrl+Shift+M liga/desliga o microfone
  const mic0 = await p.evaluate(() => String(V.micOn));
  await p.keyboard.press("Control+Shift+KeyM");
  await p.waitForTimeout(300);
  const mic1 = await p.evaluate(() => String(V.micOn));
  ok(mic0 !== mic1, `Ctrl+Shift+M muda o microfone: ${mic0} -> ${mic1}`);

  ok(errs.length === 0, "sem erros na pagina" + (errs.length ? ": " + errs.join(" | ") : ""));
} finally {
  await browser.close();
  srv.close?.();
  fs.rmSync(tmp, { recursive: true, force: true });
}
console.log(fails ? `\n${fails} FALHA(S)` : "\nTudo ok");
process.exit(fails ? 1 : 0);
