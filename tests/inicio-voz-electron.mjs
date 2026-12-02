// Regressao (01-12-2026), revisao de UX comparando com o Discord:
//  1. Entrada: quem ja tem nome vai direto para o Inicio (a tela de entrada fica para a primeira vez).
//  2. Painel "Voz conectada" no Inicio enquanto a call esta ligada: clicar volta para a call, o telefone sai dela.
//  3. Configuracoes do servidor abrem com o titulo da aba certa ("Visao geral", antes dizia "Cargos").
// Electron de verdade, dados numa pasta temporaria, tudo mudo. SHOTS=<pasta> salva as telas para revisao.
// Rodar (PowerShell): Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue; node_modules\electron\dist\electron.exe tests\inicio-voz-electron.mjs
import { app, webContents, BrowserWindow } from "electron";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const SHOTS = process.env.SHOTS || "";
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lobby-iv-"));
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
    const homeVisible = () => home(`return !document.querySelector("#home").hidden && document.querySelector(".shell").hidden`);

    // 1) primeira vez (sem nome): tela de entrada
    await wait(500);
    ok((await home(`return !document.querySelector(".shell").hidden && !document.body.classList.contains("deciding")`)) === true, "primeira vez: mostra a tela de entrada");
    // ja tem nome: abre direto no Inicio (sessao nova, sem a marca de "ja entrou")
    await home(`sessionStorage.clear(); await window.lobbyDesktop.setProfile({ nome: "Ro" })`);
    await win.webContents.reloadIgnoringCache();
    await wait(1500);
    ok(await until(homeVisible, 5000), "com nome: abre direto no Inicio, sem a tela de entrada");
    await shot(win.webContents, "r1-abre-no-inicio.png");

    // 2) liga o servidor, entra na call, volta ao Inicio
    await home(`return await window.lobbyDesktop.startHost()`);
    await home(`return await window.lobbyDesktop.openHost()`);
    let page;
    await until(() => (page = webContents.getAllWebContents().find((w) => w !== win.webContents && /localhost/.test(w.getURL()))));
    const run = (c) => exec(page, c);
    await until(() => run(`return typeof S !== "undefined" && !!S.me && !!S.channels?.length && !document.querySelector("#app").hidden`));
    await run(`document.querySelectorAll("dialog[open]").forEach((d) => d.close())`);
    ok((await home(`return document.querySelector("#hvoice").hidden`)) === true, "fora da call: Inicio sem o painel Voz conectada");
    const voz = await run(`return S.channels.find((c) => c.type === "voice").id`);
    await run(`joinVoice(${JSON.stringify(voz)})`);
    await until(() => run(`return V.channel === ${JSON.stringify(voz)}`));
    await run(`Nav.home()`);
    await until(homeVisible, 4000);
    ok(await until(() => home(`return !document.querySelector("#hvoice").hidden`), 4000), "na call: Inicio mostra Voz conectada");
    ok(/Sala de Voz/.test(await home(`return document.querySelector("#hvWhere").textContent`)), "mostra a sala: " + (await home(`return document.querySelector("#hvWhere").textContent`)));
    await shot(win.webContents, "r1-inicio-voz-conectada.png");
    // clicar no painel volta para a call
    await home(`document.querySelector("#hvOpen").click()`);
    ok(await until(() => run(`return document.visibilityState === "visible"`), 4000), "clicar em Voz conectada volta para a pagina da call");
    ok((await run(`return V.channel`)) === voz, "a call continua ligada");
    // o telefone do Inicio sai da call
    await run(`Nav.home()`);
    await until(homeVisible, 4000);
    await home(`document.querySelector("#hvLeave").click()`);
    ok(await until(() => run(`return !V.channel`), 4000), "telefone do Inicio sai da call");
    ok(await until(() => home(`return document.querySelector("#hvoice").hidden`), 4000), "painel some depois de sair");

    // 3) configuracoes do servidor com o titulo certo
    await home(`return await window.lobbyDesktop.openHost()`);
    await until(() => run(`return document.visibilityState === "visible"`), 4000);
    await run(`openServerSettings()`);
    await wait(500);
    const t = await run(`return document.querySelector("#srvSetTitle").textContent`);
    const aba = await run(`return document.querySelector("#serverSettings .tabs button.on")?.textContent`);
    ok(t === aba, `configuracoes do servidor: titulo "${t}" = aba "${aba}"`);
    await shot(page, "r1-config-servidor.png");
    await run(`document.querySelector('#serverSettings .tabs button[data-pane="cargos"]').click()`);
    ok((await run(`return document.querySelector("#srvSetTitle").textContent`)) === "Cargos", "na aba Cargos o titulo e Cargos");
  } catch (e) { ok(false, "erro no teste: " + e.stack); }
  console.log(fails ? `\n${fails} FALHA(S)` : "\nTudo ok");
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
  app.exit(fails ? 1 : 0);
});
