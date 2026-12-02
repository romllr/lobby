// Atualizar ao reiniciar (02-12-2026). Roda o app de verdade (Electron) fingindo ser o Lobby.exe portatil, com um .exe
// de mentira no lugar dele, e uma "versao nova" ja baixada e conferida (pronta.json com SHA-256):
//  - ao FECHAR o app, o arquivo e trocado sozinho (sem abrir de novo) e a versao baixada some da pasta;
//  - ao ABRIR com uma versao pronta, ele troca e abre a nova na hora (sem mostrar a janela da velha);
//  - abrir o Lobby de novo com ele aberto na bandeja e uma versao pronta: o aberto sai e o novo troca e abre atualizado;
//  - versao baixada com SHA-256 errado e jogada fora e o app abre normal.
// A "versao nova" e uma copia do rundll32.exe do Windows (abrir ela sem argumentos nao faz nada).
// Rodar: node tests/atualizar-reiniciar.test.mjs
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

// prepara uma pasta: exe "velho" de mentira, userData e (opcional) a versao nova pronta
function prepara(nome, { pronta = false, shaErrado = false } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lobby-upd-" + nome + "-"));
  const exe = path.join(dir, "Lobby-teste.exe");
  fs.writeFileSync(exe, "versao velha");
  const ud = path.join(dir, "userdata");
  const upd = path.join(ud, "atualizacao");
  fs.mkdirSync(upd, { recursive: true });
  const file = path.join(upd, `Lobby-${BUILD + 1}.exe`);
  const json = path.join(upd, "pronta.json");
  if (pronta) { fs.copyFileSync(NOVO, file); fs.writeFileSync(json, JSON.stringify({ build: BUILD + 1, sha: shaErrado ? "0".repeat(64) : sha(NOVO), file })); }
  return { dir, exe, ud, file, json };
}
// abre o app pelo cmd (o cmd sai logo: o app nao fica "filho" deste teste, como o lancador do .exe portatil)
function abre(p, extra = {}) {
  const helper = path.join(p.dir, "helper.mjs");
  fs.writeFileSync(helper, `
import { app, BrowserWindow } from "electron";
import fs from "node:fs";
import { pathToFileURL } from "node:url";
app.setPath("userData", ${JSON.stringify(p.ud)});
app.commandLine.appendSwitch("disable-features", "CalculateNativeWinOcclusion");
app.on("web-contents-created", (_e, wc) => wc.setAudioMuted(true));
await import(pathToFileURL(${JSON.stringify(path.join(ROOT, "electron/main.mjs"))}).href);
app.whenReady().then(async () => {
  await new Promise((r) => setTimeout(r, 2500));
  fs.writeFileSync(${JSON.stringify(path.join(p.dir, "janela.txt"))}, String(BrowserWindow.getAllWindows().some((w) => /launcher\\.html/.test(w.webContents.getURL()))));
  ${extra.depois || ""}
});
`);
  const env = { ...process.env, PORTABLE_EXECUTABLE_FILE: p.exe, LOBBY_CENTRAL: "http://127.0.0.1:9", LOBBY_FEEDBACK: "http://127.0.0.1:9", LOBBY_SEM_GITHUB: "1" };
  delete env.ELECTRON_RUN_AS_NODE;
  spawn("cmd.exe", ["/c", "start", '""', "/min", ELECTRON, helper], { env, windowsHide: true, stdio: "ignore", detached: true }).unref();
}
const ate = async (fn, ms) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { try { if (fn()) return true; } catch {} await wait(500); } return false; };
const eNovo = (f) => { try { return sha(f) === sha(NOVO); } catch { return false; } };

try {
  // 1) fecha o app com uma versao pronta: troca sem abrir de novo
  const a = prepara("fechar");
  abre(a, { depois: `fs.copyFileSync(${JSON.stringify(NOVO)}, ${JSON.stringify(a.file)});
    fs.writeFileSync(${JSON.stringify(a.json)}, JSON.stringify({ build: ${BUILD + 1}, sha: ${JSON.stringify(sha(NOVO))}, file: ${JSON.stringify(a.file)} }));
    BrowserWindow.getAllWindows().forEach((w) => w.destroy()); // como "Sair do Lobby" na bandeja` });
  ok(await ate(() => eNovo(a.exe), 45000), "ao fechar, o Lobby.exe foi trocado pela versao nova");
  await wait(1500);
  ok(!fs.existsSync(a.json) && !fs.existsSync(a.file), "a versao baixada saiu da pasta depois da troca");

  // 2) abre o app com uma versao pronta: troca e abre a nova, sem mostrar a janela da velha
  const b = prepara("abrir", { pronta: true });
  abre(b);
  ok(await ate(() => eNovo(b.exe), 45000), "ao abrir, trocou pela versao nova");
  await wait(3000);
  ok(!fs.existsSync(path.join(b.dir, "janela.txt")) || fs.readFileSync(path.join(b.dir, "janela.txt"), "utf8") === "false", "nao abriu a janela da versao velha");

  // 3) Lobby aberto (na bandeja), versao fica pronta, a pessoa abre o Lobby de novo
  const d = prepara("bandeja");
  abre(d, { depois: `fs.copyFileSync(${JSON.stringify(NOVO)}, ${JSON.stringify(d.file)});
    fs.writeFileSync(${JSON.stringify(d.json)}, JSON.stringify({ build: ${BUILD + 1}, sha: ${JSON.stringify(sha(NOVO))}, file: ${JSON.stringify(d.file)} }));` });
  await ate(() => fs.existsSync(d.json), 30000);
  fs.rmSync(path.join(d.dir, "janela.txt"), { force: true });
  abre(d);
  ok(await ate(() => eNovo(d.exe), 45000), "abrir de novo com o Lobby na bandeja: atualiza");
  await wait(1500);
  ok(!fs.existsSync(d.json), "e a versao baixada sai da pasta");

  // 4) SHA-256 errado: joga fora e abre normal
  const c = prepara("sha", { pronta: true, shaErrado: true });
  abre(c, { depois: "app.exit(0);" });
  ok(await ate(() => fs.existsSync(path.join(c.dir, "janela.txt")), 30000) && fs.readFileSync(path.join(c.dir, "janela.txt"), "utf8") === "true", "SHA-256 errado: abre o Lobby normal");
  await wait(4000);
  ok(fs.readFileSync(c.exe, "utf8") === "versao velha" && !fs.existsSync(c.json) && !fs.existsSync(c.file), "e joga fora a versao que nao confere, sem trocar nada");
} catch (e) { console.log("ERRO", e.stack); fails++; }
console.log(fails ? `\n${fails} FALHA(S)` : "\nTudo ok");
process.exit(fails ? 1 : 0);
