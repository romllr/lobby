// Regressao (01-12-2026): atalhos no app de PC (Electron de verdade, teclas de verdade pelo DevTools Protocol).
// Bug: na call, ir ao Inicio (ou abrir outro servidor) apagava os atalhos globais e a pagina da call nao sabia:
// microfone/som pelo teclado com o Lobby minimizado paravam ate sair e entrar na call.
// Checa: usar atalho padrao, editar um atalho e usar o novo, atalho global na call, e que ele sobrevive a ir ao Inicio e voltar.
// Dados numa pasta temporaria (nunca os reais), tudo mudo.
// Rodar (PowerShell): Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue; node_modules\electron\dist\electron.exe tests\atalhos-electron.mjs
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

    // 1) atalho padrao com a pagina na frente
    const mem = () => run(`return document.querySelector(".members")?.offsetParent != null`);
    let a = await mem(); await press(page, "KeyU", ["control", "shift"]); let b = await mem();
    ok(a !== b, `Ctrl+Shift+U mostra/esconde membros (${a} -> ${b})`);

    // 2) editar: Configuracoes > Atalhos, clica no atalho e aperta Ctrl+Alt+K
    await run(`openSettings(); document.querySelector('#settings .tabs button[data-pane="atalhos"]').click()`);
    await wait(400);
    const idx = await run(`return [...document.querySelectorAll("#kbList .kb-row")].findIndex((r) => r.textContent.includes("membros"))`);
    const [x, y, y0, h] = JSON.parse(await run(`const c = document.querySelectorAll("#kbList .kb-row")[${idx}].querySelector(".kb-cap"); const y0 = Math.round(c.getBoundingClientRect().y); c.scrollIntoView({ block: "center" }); const b = c.getBoundingClientRect(); return JSON.stringify([b.x + b.width / 2, b.y + b.height / 2, y0, innerHeight])`));
    console.log(`  (linha do atalho estava em y=${y0} numa janela de ${h}px; rolou ate ela como uma pessoa faria)`);
    for (const type of ["mousePressed", "mouseReleased"]) await cdp(page, "Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1 });
    await wait(300);
    ok((await run(`return kbRecording`)) === "members", "clicar no atalho entra em gravacao");
    await press(page, "KeyK", ["control", "alt"]);
    ok((await run(`return keysCfg().members`)) === "Ctrl+Alt+KeyK", "Ctrl+Alt+K gravado");
    await run(`$("#settings").close()`);
    await wait(300);
    a = await mem(); await press(page, "KeyK", ["control", "alt"]); b = await mem();
    ok(a !== b, `atalho novo funciona (${a} -> ${b})`);

    // 3) na call: atalho global registrado e funcionando; editar troca o registro
    const voz = await run(`return S.channels.find((c) => c.type === "voice").id`);
    await run(`joinVoice(${JSON.stringify(voz)})`);
    await wait(3000);
    ok(globalShortcut.isRegistered("CommandOrControl+Shift+M"), "na call: Ctrl+Shift+M registrado como atalho global");
    a = await run(`return V.micOn`); await press(page, "KeyM", ["control", "shift"]); b = await run(`return V.micOn`);
    ok(a !== b, `Ctrl+Shift+M liga/desliga o microfone (${a} -> ${b})`);
    // gravando: os globais saem (senao o Windows rouba a combinacao e dispara a acao em vez de gravar); Esc devolve
    await run(`openSettings(); document.querySelector('#settings .tabs button[data-pane="atalhos"]').click()`);
    await wait(300);
    const capMute = `[...document.querySelectorAll("#kbList .kb-row")].find((r) => r.textContent.includes("microfone")).querySelector(".kb-cap")`;
    await run(`${capMute}.click()`);
    await wait(500);
    ok(!globalShortcut.isRegistered("CommandOrControl+Shift+M"), "gravando: atalhos globais soltos");
    await press(page, "Escape", []);
    await wait(500);
    ok(globalShortcut.isRegistered("CommandOrControl+Shift+M") && (await run(`return kbRecording`)) === null, "Esc cancela e devolve os atalhos globais");
    await run(`${capMute}.click()`);
    await wait(300);
    await press(page, "KeyN", ["control", "shift"]);
    ok((await run(`return keysCfg().mute`)) === "Ctrl+Shift+KeyN", "microfone regravado para Ctrl+Shift+N");
    ok(globalShortcut.isRegistered("CommandOrControl+Shift+N") && !globalShortcut.isRegistered("CommandOrControl+Shift+M"), "registro global trocou para Ctrl+Shift+N");
    await run(`$("#settings").close()`);

    // 4) o bug: ir ao Inicio e voltar com a call ligada
    await run(`Nav.home()`);
    await wait(1500);
    ok((await run(`return V.channel`)) === voz, "call continua ligada no Inicio");
    ok(globalShortcut.isRegistered("CommandOrControl+Shift+N"), "no Inicio: atalho global do microfone continua valendo");
    await home(`document.querySelector("#rail .pill.mine")?.click()`);
    await wait(2500);
    ok(globalShortcut.isRegistered("CommandOrControl+Shift+N"), "de volta ao servidor: atalho global continua valendo");

    // 5) saiu da call: atalhos globais saem
    await run(`leaveVoice()`);
    await wait(2000);
    ok(!globalShortcut.isRegistered("CommandOrControl+Shift+N"), "saiu da call: atalho global liberado");
  } catch (e) { ok(false, "erro no teste: " + e.stack); }
  console.log(fails ? `\n${fails} FALHA(S)` : "\nTudo ok");
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
  app.exit(fails ? 1 : 0);
});
