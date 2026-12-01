// Regressao (01-12-2026) no Electron de verdade: a voz do Heck chegava a ~70% da velocidade (35 pacotes/s, 0% de perda)
// porque o microfone rodava no motor de audio preso a saida de som (fone/caixa). Agora o microfone tem motor proprio.
// Duas pessoas na call (eu + Bia, conexao direta local), microfone falso (tom). Eu travo a MINHA saida de som
// (V.audioCtx.suspend = fone/caixa com relogio parado) e a Bia tem que continuar recebendo ~50 pacotes de voz por segundo.
// Dados numa pasta temporaria, tudo mudo.
// Rodar (PowerShell): Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue; <electron 45>\electron.exe tests\mic-motor-electron.mjs
import { app, webContents, BrowserWindow } from "electron";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lobby-micmotor-"));
app.setPath("userData", path.join(tmp, "userdata"));
app.commandLine.appendSwitch("use-fake-ui-for-media-stream");
app.commandLine.appendSwitch("use-fake-device-for-media-stream");
app.on("web-contents-created", (_e, wc) => wc.setAudioMuted(true));
await import(pathToFileURL(path.join(ROOT, "electron/main.mjs")).href);

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const exec = (wc, code) => wc.executeJavaScript("(async () => { try { return await (async () => { " + code + " })() } catch (e) { return 'ERRO ' + e.message } })()");
let fails = 0;
const ok = (cond, msg) => { console.log((cond ? "  ok   " : "  FALHA ") + msg); if (!cond) fails++; };
const until = async (fn, ms = 15000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { try { if (await fn()) return true; } catch {} await wait(250); } return false; };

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
    await until(() => (page = webContents.getAllWebContents().find((w) => w !== win.webContents && /localhost/.test(w.getURL()))));
    const run = (c) => exec(page, c);
    await wait(2000);
    await run(`if (!document.querySelector("#login").hidden) { document.querySelector("#nameInput").value = "Teste"; document.querySelector("#loginForm").requestSubmit(); }`);
    await until(() => run(`return typeof S !== "undefined" && !!S.me && !!S.channels?.length && !document.querySelector("#app").hidden`));
    await run(`document.querySelectorAll("dialog[open]").forEach((d) => d.close())`);
    const port = new URL(page.getURL()).port;
    const voz = await run(`return S.channels.find((c) => c.type === "voice").id`);

    const B = new BrowserWindow({ show: false, webPreferences: { partition: "micmotor-bia" } });
    B.webContents.setAudioMuted(true);
    await B.loadURL(`http://localhost:${port}`);
    await exec(B.webContents, `localStorage.setItem("perfil", JSON.stringify({ chave: "chave-bia-micmotor-0000000000003" })); localStorage.setItem("lobbySeenNotes", "99")`);
    await B.loadURL(`http://localhost:${port}`);
    await wait(1500);
    await exec(B.webContents, `if (!document.querySelector("#login").hidden) { document.querySelector("#nameInput").value = "Bia"; document.querySelector("#loginForm").requestSubmit(); }`);
    await until(() => exec(B.webContents, `return typeof S !== "undefined" && !!S.me && !document.querySelector("#app").hidden`));
    await exec(B.webContents, `document.querySelectorAll("dialog[open]").forEach((d) => d.close()); joinVoice(${JSON.stringify(voz)})`);
    await run(`joinVoice(${JSON.stringify(voz)})`);
    ok(await until(() => exec(B.webContents, `return [...V.peers.values()].some((p) => p.pc?.connectionState === "connected")`), 20000), "eu e a Bia conectados na call");
    await wait(4000);

    // pacotes de voz que a Bia recebe de mim por segundo (50 = tempo real)
    const biaPps = async () => {
      const get = () => exec(B.webContents, `let n = 0; for (const p of V.peers.values()) { const st = await p.pc.getTransceivers()[0].receiver.getStats(); st.forEach((x) => { if (x.type === "inbound-rtp" && x.kind === "audio") n += x.packetsReceived; }); } return n;`);
      const a = await get(), t0 = Date.now(); await wait(8000); const b = await get();
      return Math.round((b - a) / ((Date.now() - t0) / 1000));
    };
    const info = await run(`return JSON.stringify({ sep: !!Mic.ctx && Mic.ctx !== V.audioCtx, sink: typeof Mic.ctx?.sinkId === "object" ? Mic.ctx.sinkId.type : String(Mic.ctx?.sinkId), estado: Mic.ctx?.state, ai: !!Mic.aiOn, versao: navigator.userAgent.match(/Electron\\/[\\d.]+/)?.[0] })`);
    console.log("  info", info);
    const I = JSON.parse(info);
    ok(I.sep && I.sink === "none" && I.estado === "running", "microfone no motor proprio, sem saida de som, rodando");
    ok(I.ai, "filtro de IA ligado");
    const normal = await biaPps();
    ok(normal >= 45, `normal: a Bia recebe ${normal} pacotes de voz/s`);
    await run(`await V.audioCtx.suspend()`);
    await wait(1500);
    const stalled = await biaPps();
    ok(stalled >= 45, `minha saida de som travada: a Bia continua recebendo ${stalled} pacotes de voz/s`);
    await run(`await V.audioCtx.resume()`);
    const mon = await run(`Mic.setMonitor(true); await new Promise((r) => setTimeout(r, 300)); const on = !!Mic.monitor; Mic.setMonitor(false); return on && !Mic.monitor;`);
    ok(mon === true, "ouvir o proprio microfone liga e desliga " + (mon === true ? "" : String(mon)));
  } catch (e) { console.log("ERRO", e); fails++; }
  console.log(fails ? "RESULTADO: FALHOU" : "RESULTADO: OK");
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {} // o Electron ainda segura a pasta: o sistema limpa depois
  app.exit(fails ? 1 : 0);
});
