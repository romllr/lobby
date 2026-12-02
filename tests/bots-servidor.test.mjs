// Regressao (01-12-2026): telas que mudaram com o servidor fixo na VPS.
//  1. Convite: com endereco fixo, mostra o link como "endereco fixo" e esconde o atalho do navegador.
//  2. Login: a dica da senha nao fala mais em "quem te mandou o link".
//  3. Bots (KittyBot + Ponte com o Discord) saem da tela inicial do PC e vao para Configuracoes do servidor → Bots:
//     so a dona ve a aba; o servidor recusa os pedidos de quem nao e dona; chave/token errados dao erro claro.
// Sobe um servidor de teste com dados zerados numa pasta temporaria (nunca os dados reais).
// Precisa: Playwright do motion-studio (ou PLAYWRIGHT_PATH). Usa a internet para testar chaves falsas no Google/Discord.
// Rodar: node tests/bots-servidor.test.mjs
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const PW = process.env.PLAYWRIGHT_PATH || path.join(os.homedir(), "motion-studio/node_modules/playwright/index.js");
const pwMod = await import(pathToFileURL(PW).href);
const { chromium } = pwMod.default ?? pwMod;
const SHOTS = process.env.SHOTS || "";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lobby-bots-"));
const PORT = 3078;
fs.writeFileSync(path.join(tmp, "config.json"), JSON.stringify({ nomeDoServidor: "Teste", senha: "teste", porta: PORT }, null, 2));
const { startServer } = await import(pathToFileURL(path.join(ROOT, "server.js")).href);
const srv = await startServer({ configPath: path.join(tmp, "config.json"), dataDir: path.join(tmp, "data"), publicUrl: "https://lobby.exemplo.test", log: () => {} });
const lan = Object.values(os.networkInterfaces()).flat().find((i) => i && i.family === "IPv4" && !i.internal)?.address;

let fails = 0;
const ok = (cond, msg) => { console.log((cond ? "  ok   " : "  FALHA ") + msg); if (!cond) fails++; };

const browser = await chromium.launch({ args: ["--mute-audio"] });
async function login(base, name) {
  const p = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  const errs = [];
  p.on("pageerror", (e) => errs.push(e.message));
  await p.goto(base);
  await p.waitForSelector("#login:not([hidden]) #nameInput", { state: "visible" });
  p.errs = errs;
  p.placeholder = await p.getAttribute("#passInput", "placeholder");
  await p.fill("#nameInput", name);
  await p.fill("#passInput", "teste");
  await p.click("#loginForm button[type=submit]");
  await p.waitForSelector("#app:not([hidden])", { timeout: 15000 });
  await p.waitForFunction(() => typeof S !== "undefined" && S.me?.uid);
  return p;
}

try {
  const cfg = await (await fetch(`http://localhost:${PORT}/auth/config`)).json();
  ok(cfg.fixo === true && cfg.convite === "https://lobby.exemplo.test", "/auth/config avisa endereco fixo");

  const dona = await login(`http://localhost:${PORT}`, "Dona");
  ok(dona.placeholder === "Vem junto com o convite", "dica da senha no login: " + dona.placeholder);

  // 1) convite
  await dona.click("#serverMenuBtn"); // caminho real: menu do servidor → botao Convidar no cartao do servidor
  await dona.click(".srv-card .btn.primary");
  await dona.waitForSelector("#inviteDialog[open]");
  ok(await dona.isHidden("#invShortcutBox"), "convite: atalho do navegador escondido no endereco fixo");
  ok(/endereço fixo/.test(await dona.textContent("#invLinkLabel")), "convite: link marcado como endereco fixo");
  ok((await dona.textContent("#invLink")) === "https://lobby.exemplo.test", "convite: mostra o endereco do servidor");
  if (SHOTS) await dona.screenshot({ path: path.join(SHOTS, "convite.png") });
  await dona.click("#inviteDialog button[value=close]");

  // 3) aba Bots para a dona
  await dona.click("#serverMenuBtn"); // caminho real: menu do servidor → engrenagem no cartao do servidor
  await dona.click(".srv-card .icon-btn[title='Configurações do servidor']");
  await dona.waitForSelector("#serverSettings[open]");
  ok(await dona.isVisible("#srvBotsTab"), "dona ve a aba Bots");
  await dona.click("#srvBotsTab");
  await dona.waitForFunction(() => /cota grátis/.test(document.querySelector("#kbMsg").textContent) && document.querySelector("#kbState").textContent);
  ok((await dona.textContent("#kbState")) === "sem chaves" && (await dona.textContent("#pnState")) === "desligada", "estado inicial: sem chaves, ponte desligada");
  ok((await dona.textContent("#srvSetTitle")) === "Bots", "titulo da aba");
  await dona.fill("#kbYt", "AIzaChaveFalsaDeTeste000000000000000000");
  await dona.click("#kbSave");
  await dona.waitForFunction(() => document.querySelector("#kbMsg").classList.contains("error"), null, { timeout: 15000 });
  ok(/YouTube não funcionou/.test(await dona.textContent("#kbMsg")), "chave do YouTube falsa: erro claro");
  ok(!JSON.parse(fs.readFileSync(path.join(tmp, "config.json"), "utf8")).youtubeKey, "chave falsa nao foi salva");
  await dona.fill("#pnToken", "token.falso.de.teste");
  await dona.click("#pnCheck");
  await dona.waitForFunction(() => document.querySelector("#pnMsg").classList.contains("error"), null, { timeout: 15000 });
  ok((await dona.textContent("#pnMsg")).length > 3 && (await dona.isHidden("#pnStep2")), "token falso do Discord: erro e sem passo 2");
  if (SHOTS) await dona.screenshot({ path: path.join(SHOTS, "bots.png") });
  const r = await dona.evaluate(() => new Promise((res) => S.socket.emit("bots-get", res)));
  ok(r.ok && !JSON.stringify(r).includes("token.falso"), "bots-get da dona funciona e nao devolve segredo");
  ok(dona.errs.length === 0, "dona sem erros no console: " + dona.errs.join(" | "));

  // 3b) amigo (nao dona) entra pelo IP da rede
  if (lan) {
    const amigo = await login(`http://${lan}:${PORT}`, "Amigo");
    for (const ev of ["bots-get", "kitty-clear", "ponte-clear"]) {
      const x = await amigo.evaluate((e) => new Promise((res) => S.socket.emit(e, res)), ev);
      ok(x && x.ok === false && /dona/.test(x.erro), `amigo recebe recusa em ${ev}`);
    }
    const y = await amigo.evaluate(() => new Promise((res) => S.socket.emit("kitty-save", { youtubeKey: "x" }, res)));
    ok(y.ok === false, "amigo nao salva chave");
    ok(amigo.errs.length === 0, "amigo sem erros no console");
  } else console.log("  (sem IP de rede: pulei o teste do amigo)");
} finally {
  await browser.close();
  srv.close();
  fs.rmSync(tmp, { recursive: true, force: true });
}
console.log(fails ? `\n${fails} FALHA(S)` : "\nTudo certo.");
process.exit(fails ? 1 : 0);
