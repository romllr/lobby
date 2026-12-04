// Leveza (04-12-2026): a janelinha de avisos (canto da tela) ficava aberta escondida para sempre depois do primeiro
// aviso (~30-40 MB). Agora fecha sozinha depois de um tempo sem aviso e reabre no proximo. Rodar com o electron do projeto.
import { app, webContents, BrowserWindow } from "electron";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const SHOTS = process.env.SHOTS || "";
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lobby-aviso-"));
app.setPath("userData", path.join(tmp, "userdata"));
app.commandLine.appendSwitch("disable-features", "CalculateNativeWinOcclusion");
app.commandLine.appendSwitch("disable-backgrounding-occluded-windows");
app.on("web-contents-created", (_e, wc) => wc.setAudioMuted(true));
process.env.LOBBY_TOAST_IDLE_MS = "1500";
await import(pathToFileURL(path.join(ROOT, "electron/main.mjs")).href);

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const exec = (wc, code) => wc.executeJavaScript("(async () => { try { return await (async () => { " + code + " })() } catch (e) { return 'ERRO ' + e.message } })()");
let fails = 0;
const ok = (cond, msg) => { console.log((cond ? "  ok   " : "  FALHA ") + msg); if (!cond) fails++; };

app.whenReady().then(async () => {
  try {
    await wait(3000);
    const win = BrowserWindow.getAllWindows().find((w) => /launcher\.html/.test(w.webContents.getURL()));
    const home = (c) => exec(win.webContents, c);
    await home(`document.querySelector("#enterBtn")?.click()`);
    await wait(800);
    await home(`return await window.lobbyDesktop.startHost()`);
    await home(`return await window.lobbyDesktop.openHost()`);
    let page;
    for (let i = 0; i < 60 && !page; i++) { await wait(500); page = webContents.getAllWebContents().find((w) => w !== win.webContents && /localhost/.test(w.getURL())); }
    const run = (c) => exec(page, c);
    const toasts = () => BrowserWindow.getAllWindows().filter((w) => !w.isDestroyed() && /toast\.html/.test(w.webContents.getURL()));
    for (let i = 0; i < 50 && !(await run(`return !!window.lobbyDesktop?.notify`)); i++) await wait(200);
    await run(`window.lobbyDesktop.notify({ title: "Bia", body: "oi", id: "t1" }); return 1`);
    for (let i = 0; i < 40 && !toasts().some((w) => w.isVisible()); i++) await wait(250);
    ok(toasts().length === 1 && toasts()[0].isVisible(), "aviso aparece no canto");
    // o aviso some (como quando acaba o tempo dele): a janelinha esconde e depois fecha
    await exec(toasts()[0].webContents, `window.lobbyDesktop.toastEmpty(); return 1`);
    await wait(400);
    ok(toasts().length === 1 && !toasts()[0].isVisible(), "sem aviso: a janelinha esconde");
    await wait(2500);
    ok(toasts().length === 0, "um tempo sem aviso: a janelinha fecha e libera a memória");
    await run(`window.lobbyDesktop.notify({ title: "Bia", body: "de novo", id: "t2" }); return 1`);
    for (let i = 0; i < 40 && !toasts().some((w) => w.isVisible()); i++) await wait(250);
    ok(toasts().length === 1 && toasts()[0].isVisible(), "aviso novo: a janelinha reabre");
  } catch (e) { ok(false, "erro no teste: " + e.stack); }
  console.log(fails ? `${fails} FALHA(S)` : "Tudo ok");
  app.exit(fails ? 1 : 0);
});
