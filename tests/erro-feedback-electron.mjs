// Janela de erro e feedback (02-12-2026). Checa no Electron de verdade, com um servidor local recebendo o feedback:
//  - bug: com a janela principal ja fechada, um aviso "ui:titlebar" derrubava o app ("Object has been destroyed",
//    main.mjs pageWC). Agora nao joga erro nenhum;
//  - erro inesperado no processo principal abre a janela do Lobby (nao a caixa cinza do Windows), com titulo claro,
//    "Continuar usando", "Reiniciar o Lobby", "Enviar feedback" e os detalhes tecnicos escondidos;
//  - "Enviar feedback" chega no servidor (tipo erro, com o erro nos detalhes) e "Continuar usando" fecha a janela;
//  - o mesmo erro repetido em seguida nao abre outra janela.
// Dados temporarios, tudo mudo. SHOTS=<pasta> salva a tela.
// Rodar (PowerShell): Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue; node_modules\electron\dist\electron.exe tests\erro-feedback-electron.mjs
import { app, BrowserWindow, ipcMain } from "electron";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const SHOTS = process.env.SHOTS || "";
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lobby-erro-"));
const PORT = 3093;
fs.writeFileSync(path.join(tmp, "config.json"), JSON.stringify({ nomeDoServidor: "Lobby", senha: "teste", porta: PORT }, null, 2));
const { startServer } = await import(pathToFileURL(path.join(ROOT, "server.js")).href);
await startServer({ configPath: path.join(tmp, "config.json"), dataDir: path.join(tmp, "data"), log: () => {} });
process.env.LOBBY_FEEDBACK = `http://127.0.0.1:${PORT}`;
process.env.LOBBY_CENTRAL = "http://127.0.0.1:9"; // sem central neste teste
app.setPath("userData", path.join(tmp, "userdata"));
app.commandLine.appendSwitch("disable-features", "CalculateNativeWinOcclusion");
app.on("web-contents-created", (_e, wc) => wc.setAudioMuted(true));
await import(pathToFileURL(path.join(ROOT, "electron/main.mjs")).href);

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const exec = (wc, code) => wc.executeJavaScript("(async () => { try { return await (async () => { " + code + " })() } catch (e) { return 'ERRO ' + e.message } })()");
let fails = 0;
const ok = (cond, msg) => { console.log((cond ? "  ok   " : "  FALHA ") + msg); if (!cond) fails++; };
const until = async (fn, ms = 15000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { try { if (await fn()) return true; } catch {} await wait(250); } return false; };
const erroWin = () => BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && /erro\.html/.test(w.webContents.getURL()));
const feedbacks = () => { try { return fs.readFileSync(path.join(tmp, "data", "feedback.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };

app.whenReady().then(async () => {
  try {
    await wait(2500);
    // 1) erro inesperado no processo principal
    setTimeout(() => { throw new Error("teste de erro do Lobby"); }, 0);
    ok(await until(() => !!erroWin() && erroWin().isVisible(), 8000), "abre a janela de erro do Lobby");
    const w = erroWin();
    const ew = (c) => exec(w.webContents, c);
    await until(() => ew(`return document.readyState === "complete"`), 5000);
    await wait(500);
    const tela = await ew(`return { titulo: document.querySelector("h1").textContent, texto: document.querySelector("#texto").textContent,
      botoes: [...document.querySelectorAll("button")].map((b) => b.textContent.trim()), det: document.querySelector("#det").open,
      detTxt: document.querySelector("#detTxt").textContent, fonte: getComputedStyle(document.querySelector("h1")).fontFamily,
      fundo: getComputedStyle(document.body).backgroundColor, cabe: document.documentElement.scrollWidth <= innerWidth }`);
    ok(/algo deu errado/i.test(tela.titulo) && /conversas est[aã]o salvas/i.test(tela.texto), "texto em portugues claro: " + tela.titulo);
    ok(["Enviar feedback", "Reiniciar o Lobby", "Continuar usando"].every((b) => tela.botoes.includes(b)), "botoes: " + tela.botoes.join(", "));
    ok(!tela.det && /teste de erro do Lobby/.test(tela.detTxt), "detalhes tecnicos escondidos, mas com o erro");
    ok(/Source Serif/.test(tela.fonte), "titulo na fonte do Lobby (" + tela.fonte.split(",")[0] + ")");
    ok(tela.fundo !== "rgb(255, 255, 255)" && tela.cabe, "cores do tema, nada vazando para o lado (" + tela.fundo + ")");
    if (SHOTS) { fs.mkdirSync(SHOTS, { recursive: true }); await wait(400); fs.writeFileSync(path.join(SHOTS, "erro.png"), (await w.webContents.capturePage()).toPNG()); }
    // mesmo erro de novo: nao abre outra janela
    setTimeout(() => { throw new Error("teste de erro do Lobby"); }, 0);
    await wait(800);
    ok(BrowserWindow.getAllWindows().filter((x) => !x.isDestroyed() && /erro\.html/.test(x.webContents.getURL())).length === 1, "erro repetido nao abre outra janela");
    // 2) enviar feedback
    await ew(`document.querySelector("#fbTexto").value = "eu estava trocando o tema"; document.querySelector("#fbEnviar").click()`);
    ok(await until(() => ew(`return /Recebemos seu feedback/.test(document.querySelector("#fbSt").textContent)`), 8000), "mostra que o feedback chegou");
    const f = feedbacks().at(-1);
    ok(f?.tipo === "erro" && f.texto === "eu estava trocando o tema" && /teste de erro do Lobby/.test(f.detalhes) && f.build > 0, "servidor guardou o feedback com o erro e a versao");
    // 3) continuar usando
    await ew(`document.querySelector("#continuar").click()`);
    ok(await until(() => !erroWin(), 4000), "Continuar usando fecha a janela de erro");
    // 4) bug de 02-12-2026: janela principal fechada + aviso ui:titlebar
    const keep = new BrowserWindow({ show: false }); // segura o app aberto
    const main = BrowserWindow.getAllWindows().find((x) => /launcher\.html/.test(x.webContents.getURL()));
    main.destroy();
    let jogou = null;
    try { ipcMain.emit("ui:titlebar", { sender: keep.webContents }, { color: "#000000", symbolColor: "#ffffff" }); } catch (e) { jogou = e.message; }
    ok(!jogou, "janela fechada + ui:titlebar nao derruba o app" + (jogou ? " (" + jogou + ")" : ""));
    ok(!erroWin(), "e nem abre janela de erro");
    // (fechar a janela principal encerra o app logo em seguida: o resultado sai ja)
  } catch (e) { console.log("ERRO", e.stack); fails++; }
  console.log(fails ? `\n${fails} FALHA(S)` : "\nTudo ok");
  app.exit(fails ? 1 : 0);
});
