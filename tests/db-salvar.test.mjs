// Servidor (04-12-2026): o db.json (canais, mensagens, perfis) tinha dois riscos:
//  1) era regravado direto em cima do antigo: se o PC desligasse no meio, o arquivo ficava pela metade e na proxima
//     abertura o servidor voltava para os canais padrao SEM nenhuma mensagem. Agora grava num temporario e troca no fim:
//     quem ler o arquivo a qualquer momento sempre ve um JSON inteiro;
//  2) cada mensagem adiava o salvamento de novo: com conversa sem parar (< 0,5 s entre mensagens) nada era salvo
//     ate a conversa parar. Agora salva no maximo a cada ~3 s mesmo com o chat movimentado.
// No navegador de verdade (servidor local, dados temporarios). Rodar: node tests/db-salvar.test.mjs
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const PW = process.env.PLAYWRIGHT_PATH || path.join(os.homedir(), "motion-studio/node_modules/playwright/index.js");
const pwMod = await import(pathToFileURL(PW).href);
const { chromium } = pwMod.default ?? pwMod;

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lobby-db-"));
const PORT = 3095;
fs.writeFileSync(path.join(tmp, "config.json"), JSON.stringify({ nomeDoServidor: "Lobby", senha: "teste", porta: PORT }, null, 2));
// servidor com historico grande (~8 MB), como um servidor usado ha meses: gravar demora e da para pegar no meio
const dataDir = path.join(tmp, "data"), dbFile = path.join(dataDir, "db.json");
fs.mkdirSync(dataDir, { recursive: true });
const big = Array.from({ length: 40000 }, (_, i) => ({ id: "old" + i, channelId: "memes", author: "Bia", authorKey: "bia", at: 1700000000000 + i, text: "mensagem antiga numero " + i + " " + "x".repeat(120) }));
fs.writeFileSync(dbFile, JSON.stringify({ channels: [{ id: "geral", name: "geral", type: "text" }, { id: "memes", name: "memes", type: "text" }, { id: "voz-1", name: "Sala de Voz", type: "voice" }], messages: { memes: big } }));
const { startServer } = await import(pathToFileURL(path.join(ROOT, "server.js")).href);
const srv = await startServer({ configPath: path.join(tmp, "config.json"), dataDir, log: () => {} });

let fails = 0;
const ok = (cond, msg) => { console.log((cond ? "  ok   " : "  FALHA ") + msg); if (!cond) fails++; };
const browser = await chromium.launch({ args: ["--mute-audio"] });
try {
  const p = await (await browser.newContext()).newPage();
  await p.goto(`http://localhost:${PORT}`);
  await p.evaluate(() => { localStorage.setItem("perfil", JSON.stringify({ chave: "chave-db-0000000000000000000001" })); localStorage.setItem("lobbySeenNotes", "99"); });
  await p.goto(`http://localhost:${PORT}`);
  await p.waitForSelector("#login:not([hidden]) #nameInput", { state: "visible" });
  await p.fill("#nameInput", "Ro");
  await p.fill("#passInput", "teste");
  await p.click("#loginForm button[type=submit]");
  await p.waitForFunction(() => typeof S !== "undefined" && S.me?.uid && S.channels?.length, null, { timeout: 15000 });
  await new Promise((r) => setTimeout(r, 1500));

  // conversa sem parar: uma mensagem a cada 150 ms por 6 s; enquanto isso le o db.json o tempo todo
  let partial = 0, reads = 0, savedAt = null;
  const t0 = Date.now();
  const reader = setInterval(() => {
    let txt;
    try { txt = fs.readFileSync(dbFile, "utf8"); } catch { return; }
    reads++;
    try { const d = JSON.parse(txt); if (!savedAt && (d.messages?.geral || []).some((m) => /^rapido-/.test(m.text))) savedAt = Date.now() - t0; }
    catch { partial++; }
  }, 3);
  await p.evaluate(async () => {
    for (let i = 0; i < 40; i++) { S.socket.emit("message", { channelId: "geral", text: "rapido-" + i }); await new Promise((r) => setTimeout(r, 150)); }
  });
  const talkMs = Date.now() - t0;
  await new Promise((r) => setTimeout(r, 2500));
  clearInterval(reader);
  await new Promise((r) => setTimeout(r, 4000)); // termina de salvar (o leitor de 3 em 3 ms segurava a troca do arquivo)
  ok(savedAt != null && savedAt < talkMs, `conversa sem parar: salva no meio da conversa (salvou aos ${savedAt} ms; conversa durou ${talkMs} ms)`);
  ok(partial === 0, `quem le o arquivo nunca pega ele pela metade (${partial} leituras quebradas em ${reads})`);
  const final = JSON.parse(fs.readFileSync(dbFile, "utf8"));
  ok((final.messages.geral || []).filter((m) => /^rapido-/.test(m.text)).length === 40 && final.messages.memes.length === 40000, "no fim estao salvas as 40 mensagens novas e o historico antigo inteiro");
  ok(!fs.readdirSync(dataDir).some((f) => /\.tmp$/.test(f)), "nao sobra arquivo temporario");
} catch (e) { ok(false, "erro: " + (e?.stack || e)); }
await browser.close();
srv.close?.();
fs.rmSync(tmp, { recursive: true, force: true });
console.log(fails ? `${fails} FALHA(S)` : "Tudo ok");
process.exit(fails ? 1 : 0);
