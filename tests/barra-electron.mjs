// Barra lateral e troca de tela (02-12-2026, escolhas dela: barra "classica" + conteudo que sobe e desce).
// Checa no Electron de verdade (dados temporarios, mudo):
//  - a barra do Inicio e a de dentro do servidor tem os icones nos MESMOS lugares (Inicio, linha, meu servidor):
//    trocar de tela nao faz a barra pular;
//  - mesma cor no icone do meu servidor, mesma bolinha de ligado e o "+" nas duas barras;
//  - no maximo 3 conversas na barra;
//  - indo para o servidor, o conteudo dele entra subindo; voltando, o do Inicio entra descendo; a barra nao se mexe.
// SHOTS=<pasta> salva as duas telas.
// Rodar (PowerShell): Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue; node_modules\electron\dist\electron.exe tests\barra-electron.mjs
import { app, webContents, BrowserWindow } from "electron";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const SHOTS = process.env.SHOTS || "";
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lobby-barra-"));
process.env.LOBBY_CENTRAL = "http://127.0.0.1:9";
process.env.LOBBY_SEM_GITHUB = "1";
app.setPath("userData", path.join(tmp, "userdata"));
app.commandLine.appendSwitch("disable-features", "CalculateNativeWinOcclusion");
app.on("web-contents-created", (_e, wc) => wc.setAudioMuted(true));
await import(pathToFileURL(path.join(ROOT, "electron/main.mjs")).href);

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const exec = (wc, code) => wc.executeJavaScript("(async () => { try { return await (async () => { " + code + " })() } catch (e) { return 'ERRO ' + e.message } })()");
let fails = 0;
const ok = (cond, msg) => { console.log((cond ? "  ok   " : "  FALHA ") + msg); if (!cond) fails++; };
const until = async (fn, ms = 15000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { try { if (await fn()) return true; } catch {} await wait(250); } return false; };
const shot = async (wc, name) => { if (!SHOTS) return; fs.mkdirSync(SHOTS, { recursive: true }); await wait(500); await wc.capturePage(); fs.writeFileSync(path.join(SHOTS, name), (await wc.capturePage()).toPNG()); };
// posicao (na janela) de cada peca da barra: Inicio, linha e meu servidor
const POS_INICIO = `const r = (s) => { const e = document.querySelector(s); if (!e) return null; const b = e.getBoundingClientRect(); return [Math.round(b.left), Math.round(b.top), Math.round(b.width)]; };
  return { home: r("#rail .pill.home-pill .pic"), sep: r("#rail .rsep"), mine: r("#rail .pill.mine .pic"), add: r("#rail .pill.add .pic"), addCor: document.querySelector("#rail .pill.add").matches(":hover") ? "mouse em cima" : getComputedStyle(document.querySelector("#rail .pill.add .pic")).color, dms: document.querySelectorAll("#rail .pill.dm").length,
    cor: getComputedStyle(document.querySelector("#rail .pill.mine .pic")).backgroundColor, st: !!document.querySelector("#rail .pill.mine .st.on") }`;
const POS_SERVIDOR = `const r = (s) => { const e = document.querySelector(s); if (!e) return null; const b = e.getBoundingClientRect(); return [Math.round(b.left), Math.round(b.top), Math.round(b.width)]; };
  return { home: r("#navRail .nav-pill.home .nav-ic"), sep: r("#navRail .nav-sep"), mine: r("#navRail .nav-pill.mine .nav-ic"), add: r("#navRail .nav-pill.add .nav-ic"), addCor: document.querySelector("#navRail .nav-pill.add").matches(":hover") ? "mouse em cima" : getComputedStyle(document.querySelector("#navRail .nav-pill.add .nav-ic")).color, dms: document.querySelectorAll("#navRail .nav-pill.dm").length,
    cor: getComputedStyle(document.querySelector("#navRail .nav-pill.mine .nav-ic")).backgroundColor, st: !!document.querySelector("#navRail .nav-pill.mine .st.on") }`;

app.whenReady().then(async () => {
  try {
    await wait(2500);
    const win = BrowserWindow.getAllWindows().find((w) => /launcher\.html/.test(w.webContents.getURL()));
    win.show();
    // mede numa janela de PC de tamanho fixo (abaixo de 860 px a barra de dentro do servidor some, como no celular)
    const tamanho = () => { if (!win.isVisible()) win.show(); if (win.isMinimized()) win.restore(); if (win.isMaximized()) win.unmaximize(); win.setBounds({ x: 40, y: 40, width: 1400, height: 900 }); };
    tamanho();
    const home = (c) => exec(win.webContents, c);
    await home(`await window.lobbyDesktop.setProfile({ nome: "Ro" })`);
    await win.webContents.reloadIgnoringCache();
    await wait(1500);
    await home(`document.querySelector("#enterBtn")?.click()`);
    await home(`return await window.lobbyDesktop.startHost()`);
    await home(`return await window.lobbyDesktop.openHost()`);
    let page;
    await until(() => (page = webContents.getAllWebContents().find((w) => w !== win.webContents && /localhost/.test(w.getURL()))));
    const run = (c) => exec(page, c);
    await until(() => run(`return !document.querySelector("#login").hidden || (typeof S !== "undefined" && !!S.me)`), 15000);
    await run(`if (!document.querySelector("#login").hidden) { document.querySelector("#nameInput").value = "Ro"; document.querySelector("#loginForm").requestSubmit(); }`);
    await until(() => run(`return typeof S !== "undefined" && !!S.me && !document.querySelector("#app").hidden && !!document.querySelector("#navRail .nav-pill.mine")`), 15000);
    await run(`document.querySelectorAll("dialog[open]").forEach((d) => d.close())`);
    await wait(800);
    tamanho();
    await until(() => run(`return document.querySelector("#navRail .nav-pill.mine")?.getBoundingClientRect().width > 0`), 5000); // janela ja no tamanho
    const ps = await run(POS_SERVIDOR);
    await shot(page, "barra-servidor.png");
    // volta ao Inicio: o conteudo do Inicio entra descendo
    await run(`window.lobbyDesktop.voltar()`);
    await wait(60);
    const saindo = await home(`return document.querySelector("#home").classList.contains("nav-out") || getComputedStyle(document.querySelector(".hmain")).transform !== "none"`);
    await until(() => home(`return !document.querySelector("#home").hidden && !document.querySelector("#home").classList.contains("nav-out")`), 4000);
    await wait(500);
    const pi = await home(POS_INICIO);
    await shot(win.webContents, "barra-inicio.png");
    const igual = (a, b) => a && b && Math.abs(a[0] - b[0]) <= 1 && Math.abs(a[1] - b[1]) <= 1 && Math.abs(a[2] - b[2]) <= 1;
    ok(igual(pi.home, ps.home), `Início no mesmo lugar nas duas barras (${JSON.stringify(pi.home)} / ${JSON.stringify(ps.home)})`);
    ok(igual(pi.sep, ps.sep), `linha no mesmo lugar (${JSON.stringify(pi.sep)} / ${JSON.stringify(ps.sep)})`);
    ok(igual(pi.mine, ps.mine), `meu servidor no mesmo lugar (${JSON.stringify(pi.mine)} / ${JSON.stringify(ps.mine)})`);
    ok(pi.dms <= 3 && ps.dms <= 3, "no máximo 3 conversas nas duas barras");
    ok(pi.addCor === ps.addCor || [pi.addCor, ps.addCor].includes("mouse em cima"), `"+" da mesma cor (${pi.addCor} / ${ps.addCor})`);
    ok(igual(pi.add, ps.add), `"+" no mesmo lugar (${JSON.stringify(pi.add)} / ${JSON.stringify(ps.add)})`);
    ok(pi.cor === ps.cor && pi.st && ps.st, `meu servidor com a mesma cor e a bolinha de ligado nas duas (${pi.cor} / ${ps.cor})`);
    ok(saindo, "voltando ao Início: o conteúdo entra descendo (a barra fica)");
    // vai de novo ao servidor: entra subindo
    await home(`return await window.lobbyDesktop.openHost()`);
    await wait(30);
    const subindo = await run(`const a = document.querySelector("#app"); return a.classList.contains("nav-out") || getComputedStyle(a).transform !== "none"`);
    ok(subindo, "indo ao servidor: o conteúdo entra subindo");
    ok(await until(() => run(`return !document.querySelector("#app").classList.contains("nav-out") && Number(getComputedStyle(document.querySelector("#app")).opacity) > 0.99`), 3000), "e termina no lugar, sem ficar transparente");
    ok(await run(`return getComputedStyle(document.querySelector("#navRail")).transform === "none"`), "a barra do servidor não se mexe na troca");
  } catch (e) { console.log("ERRO", e.stack); fails++; }
  console.log(fails ? `\n${fails} FALHA(S)` : "\nTudo ok");
  app.exit(fails ? 1 : 0);
});
