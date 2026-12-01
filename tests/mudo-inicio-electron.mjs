// Regressao (01-12-2026): "quando eu muto microfone e fone nao ta mutando algumas pessoas na call".
// Causa: desde que a call continua ligada no Inicio, os botoes de microfone/fone do painel de baixo do Inicio so
// salvavam a preferencia; a pagina da call (por tras) seguia com o microfone aberto e ouvindo todo mundo.
// E o contrario: mutar na call nao mudava o icone do Inicio (que depois salvava por cima com o estado velho).
// Checa no Electron de verdade, com uma segunda pessoa na call (Bia): fone e microfone do Inicio valem na call,
// e o Inicio mostra o que foi mudado na call. Dados numa pasta temporaria, tudo mudo.
// Rodar (PowerShell): Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue; node_modules\electron\dist\electron.exe tests\mudo-inicio-electron.mjs
import { app, webContents, BrowserWindow } from "electron";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lobby-mudo-"));
app.setPath("userData", path.join(tmp, "userdata"));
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

    // segunda pessoa (Bia) na mesma call
    const B = new BrowserWindow({ show: false, webPreferences: { partition: "mudo-bia" } });
    B.webContents.setAudioMuted(true);
    await B.loadURL(`http://localhost:${port}`);
    await exec(B.webContents, `localStorage.setItem("perfil", JSON.stringify({ chave: "chave-bia-mudo-000000000000002" })); localStorage.setItem("lobbySeenNotes", "99")`);
    await B.loadURL(`http://localhost:${port}`);
    await wait(1500);
    await exec(B.webContents, `if (!document.querySelector("#login").hidden) { document.querySelector("#nameInput").value = "Bia"; document.querySelector("#loginForm").requestSubmit(); }`);
    await until(() => exec(B.webContents, `return typeof S !== "undefined" && !!S.me && !document.querySelector("#app").hidden`));
    await exec(B.webContents, `document.querySelectorAll("dialog[open]").forEach((d) => d.close()); joinVoice(${JSON.stringify(voz)})`);
    await run(`joinVoice(${JSON.stringify(voz)})`);
    ok(await until(() => run(`return V.peers.size >= 1 && V.micOn === true`)), "eu e a Bia na call, meu microfone aberto");
    // o que a Bia ve de mim (estado que o servidor repassa)
    const biaVe = () => exec(B.webContents, `const me = (S.voice[V.channel] || []).find((u) => u.name === "Teste"); return JSON.stringify({ mic: !!me?.mic, deaf: !!me?.deaf })`);

    // vai para o Inicio com a call ligada
    await run(`Nav.home()`);
    await until(() => home(`return !document.querySelector("#home").hidden`));
    await wait(500);
    const btn = (t) => `[...document.querySelectorAll("button.hico")].find((b) => b.title === ${JSON.stringify(t)})`;

    // fone pelo Inicio
    await home(`${btn("Desligar o som")}.click()`);
    ok(await until(() => run(`return V.deaf === true`), 4000), "fone desligado no Inicio: a call fica sem som");
    ok((await run(`return [...V.peers.values()].every((p) => p.audioEl.muted || p.voiceNodes?.gain.gain.value === 0)`)) === true, "a voz da Bia fica muda para mim");
    ok((await run(`return V.micOn`)) === false && (await run(`return V.mic.getAudioTracks()[0].enabled`)) === false, "com o fone desligado o microfone tambem fecha");
    ok(await until(async () => JSON.parse(await biaVe()).deaf === true, 4000), "a Bia ve que eu desliguei o som: " + (await biaVe()));

    // liga o som de volta pelo Inicio, depois muta so o microfone
    await home(`${btn("Ligar o som")}.click()`);
    ok(await until(() => run(`return V.deaf === false && V.micOn === true`), 4000), "som ligado no Inicio: a call volta a ouvir e o microfone abre");
    ok((await run(`return [...V.peers.values()].every((p) => !p.audioEl.muted || (p.voiceNodes && p.voiceNodes.gain.gain.value > 0))`)) === true, "a voz da Bia volta");
    await home(`${btn("Mutar microfone")}.click()`);
    ok(await until(() => run(`return V.micOn === false && V.mic.getAudioTracks()[0].enabled === false`), 4000), "microfone mutado no Inicio: a call para de mandar minha voz");
    ok(await until(async () => JSON.parse(await biaVe()).mic === false, 4000), "a Bia ve meu microfone mutado: " + (await biaVe()));
    await home(`${btn("Desmutar microfone")}.click()`);
    ok(await until(() => run(`return V.micOn === true && V.mic.getAudioTracks()[0].enabled === true`), 4000), "desmutado no Inicio: microfone abre na call");

    // o contrario: muta na call, o Inicio mostra
    await run(`toggleMic()`);
    ok(await until(() => home(`return !!${btn("Desmutar microfone")}`), 4000), "mutei na call: o Inicio mostra o microfone mutado");
    await run(`setDeaf(true)`);
    ok(await until(() => home(`return !!${btn("Ligar o som")}`), 4000), "desliguei o som na call: o Inicio mostra o fone desligado");
    B.destroy();
  } catch (e) { ok(false, "erro no teste: " + e.stack); }
  console.log(fails ? `\n${fails} FALHA(S)` : "\nTudo ok");
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
  app.exit(fails ? 1 : 0);
});
