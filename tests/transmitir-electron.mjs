// "Transmitir tela" como no Discord no app de PC (beta-ui item 2, 03-12-2026): a propria janela da pagina lista as
// telas e os aplicativos com miniatura (abas Aplicativos / Telas / Placa de captura); escolher uma mostra a qualidade e
// "Ir ao vivo"; ao ir ao vivo o app NAO abre o seletor separado (ja sabe o que transmitir). O proprio Lobby nao aparece.
// Dados numa pasta temporaria, tudo mudo. Rodar (PowerShell): Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue; node_modules\electron\dist\electron.exe tests\transmitir-electron.mjs
import { app, webContents, BrowserWindow } from "electron";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const SHOTS = process.env.SHOTS || "";
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lobby-tx-"));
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
    await run(`const vc = S.channels.find((c) => c.type === "voice"); openChannel(vc.id); await joinVoice(vc.id); return 1`);
    await wait(1500);
    await run(`audioCfg().shareAudio = false; window.__tx = toggleScreen(); return 1`);
    await wait(300);
    ok(await run(`return document.querySelector("#shareDialog").open && document.querySelector("#shareDialog").classList.contains("picking")`) === true, "a janela abre direto nas miniaturas");
    let n = 0;
    for (let i = 0; i < 40 && !n; i++) { await wait(250); await run(`document.querySelector('.sh-tabs [data-tab="screen"]').click(); return 1`); n = await run(`return document.querySelectorAll("#shareGrid .sh-src").length`); }
    ok(n > 0, `aba Telas lista as telas com miniatura (${n})`);
    await run(`document.querySelector('.sh-tabs [data-tab="window"]').click(); return 1`);
    await wait(200);
    const apps = await run(`return [...document.querySelectorAll("#shareGrid .sh-nm span")].map((s) => s.textContent)`);
    ok(Array.isArray(apps) && !apps.some((t) => /^Lobby( ·|$)|· Lobby$/.test(t)), "o proprio Lobby nao aparece em Aplicativos (" + (apps || []).length + " apps)");
    const img = await run(`return document.querySelector('#shareGrid .sh-th img')?.naturalWidth || -1`);
    ok(apps.length === 0 || img > 0, "miniatura carregada");
    await run(`document.querySelector('.sh-tabs [data-tab="screen"]').click(); return 1`);
    await wait(200);
    await run(`document.querySelector("#shareGrid .sh-src").click(); return 1`);
    await wait(200);
    const st = await run(`return { picking: document.querySelector("#shareDialog").classList.contains("picking"), chosen: !document.querySelector("#shareChosen").hidden, nome: document.querySelector("#shareChosenName").textContent, go: document.querySelector("#shareGo").textContent, goVis: document.querySelector("#shareGo").offsetParent !== null }`);
    ok(!st.picking && st.chosen && /Tela/.test(st.nome), "escolheu a tela: mostra o escolhido em cima (" + st.nome + ")");
    ok(st.go === "Ir ao vivo" && st.goVis, "botão Ir ao vivo");
    if (SHOTS) fs.writeFileSync(path.join(SHOTS, "transmitir-electron.png"), (await page.capturePage()).toPNG());
    const before = BrowserWindow.getAllWindows().length;
    await run(`window.__txDone = false; window.__tx.then(() => (window.__txDone = true)); document.querySelector("#shareGo").click(); return 1`);
    // com o PC carregado (regressao inteira rodando) a captura pode levar mais: espera ate 30 s a live comecar de verdade
    for (let i = 0; i < 120; i++) { await wait(250); if (await run(`return window.__txDone && (V.screen?.getVideoTracks()[0]?.getSettings().width || 0) > 0`)) break; }
    const pickers = BrowserWindow.getAllWindows().filter((w) => !w.isDestroyed() && /Compartilhar tela/.test(w.getTitle()));
    ok(!pickers.length, "ir ao vivo nao abre o seletor separado");
    pickers.forEach((w) => w.close());
    const live = await run(`return { on: !!V.screen, w: V.screen?.getVideoTracks()[0]?.getSettings().width || 0 }`);
    ok(live.on && live.w > 0, `transmitindo a tela escolhida (${live.w}px)`);
    // o lapis da camada "Desenhos na tela" (canto da tela de quem transmite) some com o mouse parado e volta ao mexer
    let ov;
    for (let i = 0; i < 40 && !ov; i++) { ov = BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && w.isVisible() && /overlay\.html/.test(w.webContents.getURL())); if (!ov) await wait(250); }
    if (ov) {
      const dockOp = () => exec(ov.webContents, `return getComputedStyle(document.getElementById("dock")).opacity`);
      ov.setIgnoreMouseEvents(true); // o mouse de verdade de quem usa o PC nao entra no teste
      ov.webContents.sendInputEvent({ type: "mouseMove", x: 50, y: 50 });
      await wait(300);
      const a = await dockOp();
      await wait(3000);
      const b = await dockOp();
      ov.webContents.sendInputEvent({ type: "mouseMove", x: 60, y: 60 });
      await wait(300);
      const c = await dockOp();
      ov.setIgnoreMouseEvents(true, { forward: true });
      ok(a === "1" && b === "0" && c === "1", `lápis de desenhar some com o mouse parado e volta ao mexer (${a} → ${b} → ${c})`);
    } else ok(false, "camada Desenhos na tela aberta na live");
    // no meio da live: "Trocar" mostra as miniaturas aqui mesmo (sem a aba da placa) e troca sem abrir o seletor separado
    const t0 = await run(`return V.screen.getVideoTracks()[0].id`);
    await run(`window.__tx = toggleScreen(); return 1`);
    await wait(300);
    await run(`document.querySelector("#shareSwitchBox button").click(); return 1`);
    let m = 0;
    for (let i = 0; i < 120 && !m; i++) { await wait(250); m = await run(`return document.querySelector("#shareDialog").classList.contains("picking") ? document.querySelectorAll("#shareGrid .sh-src").length : 0`); }
    ok(m > 0 && (await run(`return document.querySelector('.sh-tabs [data-tab="card"]').hidden`)) === true, "Trocar no meio da live: miniaturas aqui mesmo, sem a placa");
    await run(`document.querySelector('.sh-tabs [data-tab="screen"]').click(); return 1`);
    await wait(200);
    await run(`document.querySelector("#shareGrid .sh-src").click(); return 1`);
    let t1 = t0;
    for (let i = 0; i < 120 && t1 === t0; i++) { await wait(250); t1 = await run(`return V.screen?.getVideoTracks()[0]?.id`); }
    ok(t1 && t1 !== t0 && !BrowserWindow.getAllWindows().some((w) => !w.isDestroyed() && /Compartilhar tela/.test(w.getTitle())), "trocou a tela sem parar a live e sem o seletor separado");
    await run(`stopScreen(); return 1`);
    await wait(500);
    // sem escolher nada antes (pagina antiga ou navegador): o seletor separado continua funcionando
    await run(`askShareQuality.pick = null; window.__g = navigator.mediaDevices.getDisplayMedia({ video: true }).then((s) => { s.getTracks().forEach((t) => t.stop()); return "ok"; }, (e) => e.name); return 1`);
    let sep;
    for (let i = 0; i < 20 && !sep; i++) { await wait(250); sep = BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && /Compartilhar tela/.test(w.getTitle())); }
    ok(!!sep, "sem escolha previa o seletor separado abre como antes");
    sep?.close();
    await wait(400);
    // a camada "Desenhos na tela" fica escondida para ser reaproveitada (ja era assim); nenhuma outra janela visivel sobra
    const vis = BrowserWindow.getAllWindows().filter((w) => !w.isDestroyed() && w.isVisible());
    ok(vis.length <= before, "nenhuma janela visível sobrando (" + vis.map((w) => w.getTitle()).join(", ") + ")");
  } catch (e) { ok(false, "erro no teste: " + e.stack); }
  console.log(fails ? `${fails} FALHA(S)` : "Tudo ok");
  app.exit(fails ? 1 : 0);
});
