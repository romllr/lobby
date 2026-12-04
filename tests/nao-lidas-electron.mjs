// Nao lidas no app de PC (beta-ui item 5): a pagina conta as nao lidas -> "(N) Lobby" no titulo da janela e numero no
// icone da barra de tarefas; e o teclado continua chegando na pagina depois disso (mudar o titulo sem precisar,
// logo ao abrir, tirava as teclas da pagina: Ctrl+Shift+U e os outros atalhos paravam).
// Dados numa pasta temporaria, tudo mudo. Rodar (PowerShell): Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue; node_modules\electron\dist\electron.exe tests\nao-lidas-electron.mjs
import { app, webContents, BrowserWindow, globalShortcut } from "electron";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lobby-kb-"));
app.setPath("userData", path.join(tmp, "userdata"));
// janela de teste atras de outras (ex.: o Lobby dela aberto) conta como "coberta" e o Chromium joga as teclas fora
app.commandLine.appendSwitch("disable-features", "CalculateNativeWinOcclusion");
app.commandLine.appendSwitch("disable-backgrounding-occluded-windows");
app.on("web-contents-created", (_e, wc) => wc.setAudioMuted(true));
await import(pathToFileURL(path.join(ROOT, "electron/main.mjs")).href);

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const exec = (wc, code) => wc.executeJavaScript("(async () => { try { return await (async () => { " + code + " })() } catch (e) { return 'ERRO ' + e.message } })()");
let fails = 0;
const ok = (cond, msg) => { console.log((cond ? "  ok   " : "  FALHA ") + msg); if (!cond) fails++; };
async function cdp(wc, m, p) { if (!wc.debugger.isAttached()) wc.debugger.attach("1.3"); return wc.debugger.sendCommand(m, p); }
async function press(wc, code, mods) {
  const esc = code === "Escape";
  const key = esc ? "Escape" : code.replace(/^Key/, "").toLowerCase();
  const modifiers = (mods.includes("alt") ? 1 : 0) | (mods.includes("control") ? 2 : 0) | (mods.includes("shift") ? 8 : 0);
  const windowsVirtualKeyCode = esc ? 27 : key.toUpperCase().charCodeAt(0);
  for (const type of ["rawKeyDown", "keyUp"]) await cdp(wc, "Input.dispatchKeyEvent", { type, key, code, windowsVirtualKeyCode, modifiers });
  await wait(300);
}

app.whenReady().then(async () => {
  try {
    await wait(3000);
    const win = BrowserWindow.getAllWindows().find((w) => /launcher\.html/.test(w.webContents.getURL())); // a janela principal (nao a de avisos)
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
    win.show(); win.focus(); page.focus(); // janela escondida nao recebe teclas
    // a pagina so recebe teclas depois que fica visivel de verdade (logo apos mostrar a janela ainda esta "hidden")
    for (let i = 0; i < 40 && (await run(`return document.visibilityState`)) !== "visible"; i++) await wait(250);

    ok(win.getTitle() === "Lobby", "sem nao lidas: titulo Lobby (" + win.getTitle() + ")");
    await run(`window.lobbyDesktop.unreadCount(3)`); await wait(800);
    ok(win.getTitle() === "(3) Lobby", "3 nao lidas: titulo (3) Lobby (" + win.getTitle() + ")");
    // 1) atalho padrao com a pagina na frente
    const mem = () => run(`return document.querySelector(".members")?.offsetParent != null`);
    let a = await mem(); await press(page, "KeyU", ["control", "shift"]); let b = await mem();
    ok(a !== b, `Ctrl+Shift+U mostra/esconde membros (${a} -> ${b})`);

    await run(`window.lobbyDesktop.unreadCount(0)`); await wait(500);
    ok(win.getTitle() === "Lobby", "leu tudo: titulo volta para Lobby (" + win.getTitle() + ")");
  } catch (e) { ok(false, "erro no teste: " + e.stack); }
  console.log(fails ? `${fails} FALHA(S)` : "Tudo ok");
  app.exit(fails ? 1 : 0);
});
