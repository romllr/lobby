// Atualizar sozinho com o app aberto (04-12-2026, pedido dela: "forcar a atualizacao pra quem ta com o app aberto").
// Roda o app de verdade (Electron) fingindo ser o Lobby.exe portatil, com um .exe de mentira, e a "versao nova" fica
// pronta (baixada e conferida) COM O APP ABERTO:
//  - fora de call: a tela avisa "reinicia em N s" e o Lobby se troca sozinho e abre de novo;
//  - em call: NAO troca (nunca derruba ninguem da call); quando a pessoa sai da call, ai troca.
// A "versao nova" e uma copia do rundll32.exe do Windows (abrir ela sem argumentos nao faz nada).
// Rodar: node tests/atualizar-sozinho.test.mjs
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const ELECTRON = process.env.ELECTRON_PATH || [path.join(ROOT, "node_modules/electron/dist/electron.exe"), path.join(ROOT, "../discord-amigos-e45/node_modules/electron/dist/electron.exe")].find((f) => fs.existsSync(f));
const BUILD = JSON.parse(fs.readFileSync(path.join(ROOT, "electron/build.json"), "utf8")).build;
const NOVO = path.join(process.env.SystemRoot || "C:\\Windows", "System32", "rundll32.exe");
const sha = (f) => crypto.createHash("sha256").update(fs.readFileSync(f)).digest("hex");
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const ok = (cond, msg) => { console.log((cond ? "  ok   " : "  FALHA ") + msg); if (!cond) fails++; };

function prepara(nome) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lobby-sozinho-" + nome + "-"));
  const exe = path.join(dir, "Lobby-teste.exe");
  fs.writeFileSync(exe, "versao velha");
  const ud = path.join(dir, "userdata");
  fs.mkdirSync(path.join(ud, "atualizacao"), { recursive: true });
  const file = path.join(ud, "atualizacao", `Lobby-${BUILD + 1}.exe`);
  return { dir, exe, ud, file, json: path.join(ud, "atualizacao", "pronta.json") };
}
// abre o app; "corpo" roda no processo principal depois que a janela abriu (com a versao nova ficando pronta)
function abre(p, { emCall = false } = {}) {
  const helper = path.join(p.dir, "helper.mjs");
  const J = JSON.stringify;
  fs.writeFileSync(helper, `
import { app, BrowserWindow, ipcMain } from "electron";
import fs from "node:fs";
import { pathToFileURL } from "node:url";
app.setPath("userData", ${J(p.ud)});
app.commandLine.appendSwitch("disable-features", "CalculateNativeWinOcclusion");
app.on("web-contents-created", (_e, wc) => wc.setAudioMuted(true));
await import(pathToFileURL(${J(path.join(ROOT, "electron/main.mjs"))}).href);
const log = (t) => fs.appendFileSync(${J(path.join(p.dir, "log.txt"))}, t + "\\n");
app.whenReady().then(async () => {
  await new Promise((r) => setTimeout(r, 3000));
  const w = BrowserWindow.getAllWindows().find((x) => /launcher\\.html/.test(x.webContents.getURL()));
  log("janela " + !!w);
  ${emCall ? `ipcMain.emit("voice:state", { sender: w.webContents }, { canal: "Sala", servidor: "Teste" }); log("em call");` : ""}
  fs.copyFileSync(${J(NOVO)}, ${J(p.file)});
  fs.writeFileSync(${J(p.json)}, JSON.stringify({ build: ${BUILD + 1}, sha: ${J(sha(NOVO))}, file: ${J(p.file)} }));
  log("pronta");
  for (let i = 0; i < 40; i++) {
    await new Promise((r) => setTimeout(r, 500));
    try { const t = await w.webContents.executeJavaScript('document.querySelector(".upd-pill-l")?.hidden ? "" : document.querySelector(".upd-pill-l span")?.textContent || ""'); if (t) log("pilula " + t); } catch {}
  }
  ${emCall ? `log("saiu da call"); ipcMain.emit("voice:state", { sender: w.webContents }, null);` : ""}
});
`);
  const env = { ...process.env, PORTABLE_EXECUTABLE_FILE: p.exe, LOBBY_CENTRAL: "http://127.0.0.1:9", LOBBY_FEEDBACK: "http://127.0.0.1:9", LOBBY_SEM_GITHUB: "1", LOBBY_FORCA_SEG: "5" };
  delete env.ELECTRON_RUN_AS_NODE;
  spawn("cmd.exe", ["/c", "start", '""', "/min", ELECTRON, helper], { env, windowsHide: true, stdio: "ignore", detached: true }).unref();
}
const ate = async (fn, ms) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { try { if (fn()) return true; } catch {} await wait(500); } return false; };
const eNovo = (f) => { try { return sha(f) === sha(NOVO); } catch { return false; } };
const logDe = (p) => { try { return fs.readFileSync(path.join(p.dir, "log.txt"), "utf8"); } catch { return ""; } };

try {
  // 1) fora de call: avisa e troca sozinho
  const a = prepara("livre");
  abre(a);
  ok(await ate(() => /pronta/.test(logDe(a)), 30000), "app aberto e a versao nova ficou pronta");
  ok(await ate(() => /pilula Atualizando · reinicia em \d s/.test(logDe(a)), 15000), "a tela inicial avisa 'Atualizando · reinicia em N s' (" + (logDe(a).match(/pilula .*/)?.[0] || "nada") + ")");
  ok(await ate(() => eNovo(a.exe), 30000), "fora de call: o Lobby se trocou sozinho pela versao nova");
  await wait(1500);
  ok(!fs.existsSync(a.json), "a versao baixada saiu da pasta depois da troca");

  // 2) em call: espera; saiu da call: troca
  const b = prepara("call");
  abre(b, { emCall: true });
  ok(await ate(() => /pronta/.test(logDe(b)), 30000), "em call, a versao nova ficou pronta");
  await wait(14000);
  ok(!eNovo(b.exe) && !/pilula Atualizando/.test(logDe(b)), "em call: NAO reinicia nem avisa contagem (" + (logDe(b).match(/pilula .*/)?.[0] || "sem contagem") + ")");
  ok(await ate(() => /saiu da call/.test(logDe(b)), 20000), "a pessoa saiu da call");
  ok(await ate(() => eNovo(b.exe), 30000), "saiu da call: o Lobby se trocou sozinho");
  for (const p of [a, b]) { try { fs.rmSync(p.dir, { recursive: true, force: true }); } catch {} }
} catch (e) { ok(false, "erro: " + (e?.stack || e)); }
console.log(fails ? `${fails} FALHA(S)` : "Tudo ok");
process.exit(fails ? 1 : 0);
