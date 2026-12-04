// Live "Abrir em outra janela" no app de PC (beta-ui item 2): o Electron bloqueava todo window.open (links vao para o
// navegador). Agora so a janela em branco "lobby-live" abre como janela do Lobby, a pagina poe o video da live nela,
// fechar a janela devolve a live para a sala; link comum continua sem abrir janela nova.
// Dados numa pasta temporaria, tudo mudo. Rodar (PowerShell): Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue; node_modules\electron\dist\electron.exe tests\live-janela-electron.mjs
import { app, webContents, BrowserWindow } from "electron";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const SHOTS = process.env.SHOTS || "";
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lobby-pop-"));
app.setPath("userData", path.join(tmp, "userdata"));
app.commandLine.appendSwitch("disable-features", "CalculateNativeWinOcclusion");
app.commandLine.appendSwitch("disable-backgrounding-occluded-windows");
app.on("web-contents-created", (_e, wc) => wc.setAudioMuted(true));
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
    await wait(2000);
    await run(`if (!document.querySelector("#login").hidden) { document.querySelector("#nameInput").value = "Teste"; document.querySelector("#loginForm").requestSubmit(); }`);
    for (let i = 0; i < 60; i++) { await wait(500); if ((await run(`return typeof S !== "undefined" && !!S.me && !!S.channels?.length && !document.querySelector("#app").hidden`)) === true) break; }
    await run(`document.querySelectorAll("dialog[open]").forEach((d) => d.close())`);
    win.show();

    // uma "live" de mentira (canal com um canvas) no lugar da transmissao em destaque
    await run(`
      const c = Object.assign(document.createElement("canvas"), { width: 1280, height: 720 }); const g = c.getContext("2d"); let n = 0;
      setInterval(() => { g.fillStyle = "#1f5f7a"; g.fillRect(0, 0, 1280, 720); g.fillStyle = "#fff"; g.font = "bold 120px sans-serif"; g.fillText("LIVE " + (n++ % 100), 300, 400); }, 33);
      window.__fake = c.captureStream(30);
      Live.stream = () => window.__fake; Live.title = () => "Tela de Bia";`);
    const before = BrowserWindow.getAllWindows().length;
    await run(`Live.popOut()`);
    let pop;
    for (let i = 0; i < 20 && !pop; i++) { await wait(250); pop = BrowserWindow.getAllWindows().find((w) => w !== win && !w.isDestroyed() && w.getTitle() !== "" && /Tela de Bia|Transmiss/.test(w.getTitle())); }
    ok(!!pop, "abriu a outra janela (" + (pop ? pop.getTitle() : BrowserWindow.getAllWindows().map((w) => w.getTitle()).join(" | ")) + ")");
    await wait(1200);
    const vw = await exec(pop.webContents, `return document.querySelector("video")?.videoWidth || 0`);
    ok(vw === 1280, `a live toca na outra janela (video ${vw}px de largura)`);
    ok(await run(`return V.liveMode`) === "popout", "a pagina sabe que a live esta na outra janela");
    if (SHOTS) fs.writeFileSync(path.join(SHOTS, "live-janela-electron.png"), (await pop.webContents.capturePage()).toPNG());
    pop.close();
    await wait(1200);
    ok(await run(`return V.liveMode`) === "normal", "fechar a janela devolve a live");
    ok(BrowserWindow.getAllWindows().length === before, "nenhuma janela sobrando");
    // link comum: continua sem abrir janela dentro do app
    await run(`window.open("about:blank", "outra-coisa"); return 1`);
    await wait(800);
    ok(BrowserWindow.getAllWindows().length === before, "window.open comum continua bloqueado");
  } catch (e) { ok(false, "erro no teste: " + e.stack); }
  console.log(fails ? `${fails} FALHA(S)` : "Tudo ok");
  app.exit(fails ? 1 : 0);
});
