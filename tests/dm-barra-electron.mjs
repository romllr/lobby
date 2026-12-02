// Conversas privadas na barra da esquerda, como no Discord (01-12-2026):
//  - dentro do servidor: mensagem privada nova aparece como foto da pessoa embaixo do Inicio, com quantas nao lidas;
//    clicar abre a conversa e o icone some.
//  - no Inicio: a mesma coisa (pelo resumo dos servidores); o icone do servidor nao conta a conversa de novo.
// Electron de verdade, segunda pessoa (Bia) numa janela escondida, dados temporarios, tudo mudo. SHOTS=<pasta> salva telas.
// Rodar (PowerShell): Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue; node_modules\electron\dist\electron.exe tests\dm-barra-electron.mjs
import { app, webContents, BrowserWindow } from "electron";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const SHOTS = process.env.SHOTS || "";
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lobby-dm-"));
app.setPath("userData", path.join(tmp, "userdata"));
app.commandLine.appendSwitch("disable-features", "CalculateNativeWinOcclusion");
app.on("web-contents-created", (_e, wc) => wc.setAudioMuted(true));
await import(pathToFileURL(path.join(ROOT, "electron/main.mjs")).href);

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const exec = (wc, code) => wc.executeJavaScript("(async () => { try { return await (async () => { " + code + " })() } catch (e) { return 'ERRO ' + e.message } })()");
let fails = 0;
const ok = (cond, msg) => { console.log((cond ? "  ok   " : "  FALHA ") + msg); if (!cond) fails++; };
const until = async (fn, ms = 15000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { try { if (await fn()) return true; } catch {} await wait(250); } return false; };
const shot = async (wc, name) => { if (!SHOTS) return; await wait(600); await wc.capturePage(); await wait(300); fs.writeFileSync(path.join(SHOTS, name), (await wc.capturePage()).toPNG()); };

app.whenReady().then(async () => {
  try {
    await wait(2500);
    const win = BrowserWindow.getAllWindows().find((w) => /launcher\.html/.test(w.webContents.getURL()));
    win.show();
    const home = (c) => exec(win.webContents, c);
    await home(`await window.lobbyDesktop.setProfile({ nome: "Ro" })`);
    await home(`document.querySelector("#enterBtn")?.click()`);
    await wait(800);
    await home(`return await window.lobbyDesktop.startHost()`);
    await home(`return await window.lobbyDesktop.openHost()`);
    let page;
    await until(() => (page = webContents.getAllWebContents().find((w) => w !== win.webContents && /localhost/.test(w.getURL()))));
    const run = (c) => exec(page, c);
    await until(() => run(`return typeof S !== "undefined" && !!S.me && !!S.channels?.length && !document.querySelector("#app").hidden`));
    await run(`document.querySelectorAll("dialog[open]").forEach((d) => d.close())`);
    const port = new URL(page.getURL()).port;
    const meUid = await run(`return S.me.uid`);

    const B = new BrowserWindow({ show: false, webPreferences: { partition: "dm-bia" } });
    B.webContents.setAudioMuted(true);
    await B.loadURL(`http://localhost:${port}`);
    await exec(B.webContents, `localStorage.setItem("perfil", JSON.stringify({ chave: "chave-bia-dm-00000000000000002" })); localStorage.setItem("lobbySeenNotes", "99")`);
    await B.loadURL(`http://localhost:${port}`);
    await wait(1500);
    await exec(B.webContents, `if (!document.querySelector("#login").hidden) { document.querySelector("#nameInput").value = "Bia"; document.querySelector("#loginForm").requestSubmit(); }`);
    await until(() => exec(B.webContents, `return typeof S !== "undefined" && !!S.me && !document.querySelector("#app").hidden`));
    const bia = (c) => exec(B.webContents, c);
    await bia(`document.querySelectorAll("dialog[open]").forEach((d) => d.close()); openDm(${JSON.stringify(meUid)})`);
    await wait(800);
    const dmBadge = () => run(`return document.querySelector("#navRail .nav-pill.dm .nav-badge")?.textContent || ""`);

    // 1) dentro do servidor, num canal de texto
    await run(`openChannel(S.channels.find((c) => c.type === "text").id)`);
    ok((await run(`return document.querySelectorAll("#navRail .nav-pill.dm").length`)) === 0, "sem mensagem: barra sem conversa");
    await bia(`S.socket.emit("message", { channelId: S.current, text: "oi Ro!" })`);
    ok(await until(async () => (await dmBadge()) === "1", 5000), "mensagem privada nova: foto da Bia na barra com 1");
    await bia(`S.socket.emit("message", { channelId: S.current, text: "bora jogar?" })`);
    ok(await until(async () => (await dmBadge()) === "2", 5000), "segunda mensagem: conta 2");
    await shot(page, "dm-barra-servidor.png");
    // como um usuario real: a janela esta na frente (o app so avisa "lido" ao servidor com a janela em foco)
    win.focus(); page.focus();
    await until(() => run(`return document.hasFocus()`), 3000);
    await run(`document.querySelector("#navRail .nav-pill.dm").click()`);
    ok(await until(() => run(`return String(S.current).startsWith("dm") || !!S.channels.find((c) => c.id === S.current)?.dm`), 4000), "clicar abre a conversa");
    ok(await until(() => run(`return document.querySelectorAll("#navRail .nav-pill.dm").length === 0`), 4000), "conversa aberta: o icone some da barra");

    // 2) no Inicio
    await run(`openChannel(S.channels.find((c) => c.type === "text").id)`);
    await bia(`S.socket.emit("message", { channelId: S.current, text: "ta ai?" })`);
    await wait(800);
    await run(`Nav.home()`);
    await until(() => home(`return !document.querySelector("#home").hidden`), 4000);
    // o Inicio busca o resumo dos servidores; pede de novo enquanto a mensagem ainda nao chegou no resumo
    await until(() => home(`await loadResumos(); return !!document.querySelector("#rail .pill.dm .badge")`), 8000); const nb = await home(`return document.querySelector("#rail .pill.dm .badge")?.textContent || ""`); ok(nb === "1", "Inicio: foto da Bia na barra com 1 (" + nb + ")");
    ok((await home(`return document.querySelector("#rail .pill.mine .badge")?.textContent || ""`)) === "", "Inicio: o icone do servidor nao conta a conversa de novo");
    await shot(win.webContents, "dm-barra-inicio.png");
    await home(`document.querySelector("#rail .pill.dm").click()`);
    ok(await until(() => run(`return document.visibilityState === "visible" && !!S.channels.find((c) => c.id === S.current)?.dm`), 5000), "Inicio: clicar abre a conversa no servidor");
    B.destroy();
  } catch (e) { ok(false, "erro no teste: " + e.stack); }
  console.log(fails ? `\n${fails} FALHA(S)` : "\nTudo ok");
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
  app.exit(fails ? 1 : 0);
});
