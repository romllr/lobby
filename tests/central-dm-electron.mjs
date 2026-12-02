// Lobby central (01-12-2026): conversa privada com a pessoa, fora dos servidores (como a Home do Discord).
// Checa no Electron de verdade, com um central local e a Bia numa janela escondida:
//  - "Mensagem privada" no servidor abre a conversa no Inicio (nao dentro do servidor);
//  - Ro escreve no Inicio e a Bia recebe pelo central; a Bia responde e aparece no Inicio;
//  - dentro do servidor, a conversa nao lida aparece como foto na barra; clicar abre no Inicio;
//  - barra com ate 3 conversas: lida, ela continua entre as recentes, sem o numero (02-12-2026);
//  - "Visto" chega para a Bia; o servidor nunca recebe a chave do central, so o guid publico.
// Dados temporarios (central e servidor), tudo mudo. SHOTS=<pasta> salva telas para revisao.
// Rodar (PowerShell): Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue; node_modules\electron\dist\electron.exe tests\central-dm-electron.mjs
import { app, webContents, BrowserWindow } from "electron";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const SHOTS = process.env.SHOTS || "";
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lobby-central-"));
const { startCentral, guidOf } = await import(pathToFileURL(path.join(ROOT, "central.js")).href);
const central = await startCentral({ port: 0, dataDir: path.join(tmp, "central"), log: () => {} });
process.env.LOBBY_CENTRAL = `http://127.0.0.1:${central.port}`;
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
    await win.webContents.reloadIgnoringCache(); // o central conecta com o nome
    await wait(2000);
    ok(await until(() => home(`return !!Central.sock?.connected`), 8000), "Inicio conectou no Lobby central");
    await home(`return await window.lobbyDesktop.startHost()`);
    await home(`return await window.lobbyDesktop.openHost()`);
    let page;
    await until(() => (page = webContents.getAllWebContents().find((w) => w !== win.webContents && /localhost/.test(w.getURL()))));
    const run = (c) => exec(page, c);
    await until(() => run(`return typeof S !== "undefined" && !!S.me && !!S.channels?.length && !document.querySelector("#app").hidden`));
    await run(`document.querySelectorAll("dialog[open]").forEach((d) => d.close())`);
    const roGuid = await run(`return Profile.data.guid`);
    ok(/^g:[0-9a-f]{20}$/.test(roGuid), "o servidor recebe o guid publico da Ro");
    ok((await run(`return JSON.stringify(Profile.data).includes("lobby-central") || typeof window.lobbyDesktop.centralInfo !== "function" ? "?" : (await window.lobbyDesktop.centralInfo())`)) === null, "a pagina do servidor NAO recebe a chave do central");
    const port = new URL(page.getURL()).port;

    // Bia: no servidor (com o guid dela) e no central (com a chave dela)
    const biaChave = "chave-central-da-bia-0000000000000000000000000000";
    const biaGuid = guidOf(biaChave);
    const B = new BrowserWindow({ show: false, webPreferences: { partition: "central-bia" } });
    B.webContents.setAudioMuted(true);
    await B.loadURL(`http://localhost:${port}`);
    await exec(B.webContents, `localStorage.setItem("perfil", JSON.stringify({ chave: "chave-bia-central-000000000002", guid: ${JSON.stringify(biaGuid)} })); localStorage.setItem("lobbySeenNotes", "99")`);
    await B.loadURL(`http://localhost:${port}`);
    await wait(1500);
    await exec(B.webContents, `if (!document.querySelector("#login").hidden) { document.querySelector("#nameInput").value = "Bia"; document.querySelector("#loginForm").requestSubmit(); }`);
    await until(() => exec(B.webContents, `return typeof S !== "undefined" && !!S.me && !document.querySelector("#app").hidden`));
    const bia = (c) => exec(B.webContents, c);
    await bia(`document.querySelectorAll("dialog[open]").forEach((d) => d.close());
      await new Promise((ok) => { const sc = document.createElement("script"); sc.src = "http://127.0.0.1:${central.port}/socket.io/socket.io.js"; sc.onload = ok; document.head.append(sc); });
      window.C = io("http://127.0.0.1:${central.port}", { auth: { chave: ${JSON.stringify(biaChave)}, nome: "Bia", cor: "peach" }, transports: ["websocket"] });
      window.got = []; window.vistos = []; C.on("mensagem", (d) => got.push(d)); C.on("visto", (d) => vistos.push(d));
      await new Promise((ok) => C.on("connect", ok))`);
    const biaUid = await run(`return Object.keys(S.profiles).find((k) => S.profiles[k].name === "Bia")`);
    ok(await until(() => run(`return S.profiles[${JSON.stringify(biaUid)}]?.guid === ${JSON.stringify(biaGuid)}`), 5000), "o servidor mostra o guid publico da Bia");

    // 1) "Mensagem privada" no servidor abre no Inicio
    await run(`openDm(${JSON.stringify(biaUid)})`);
    ok(await until(() => home(`return !document.querySelector('.hpage[data-page="dm"]').hidden && document.querySelector("#htopT").textContent === "Bia"`), 6000), "Mensagem privada no servidor abre a conversa no Inicio");
    ok((await run(`return S.channels.some((c) => c.dm)`)) === false, "nenhuma conversa foi criada dentro do servidor");

    // 2) Ro escreve no Inicio, Bia recebe
    await home(`const i = document.querySelector("#dmvInput"); i.value = "oi Bia! tudo bem?"; document.querySelector("#dmvForm").requestSubmit()`);
    ok(await until(() => bia(`return got.some((d) => d.msg.text === "oi Bia! tudo bem?")`), 5000), "Bia recebe a mensagem pelo central");
    ok(await until(() => home(`return [...document.querySelectorAll(".dmm-t")].some((e) => e.textContent === "oi Bia! tudo bem?")`), 4000), "a mensagem aparece no chat do Inicio");

    // 3) Bia responde: aparece no Inicio e a Ro le (Visto para a Bia)
    win.focus(); win.webContents.focus();
    await until(() => home(`return document.hasFocus()`), 3000);
    const dmId = await home(`return Central.cur`);
    await bia(`await C.emitWithAck("enviar", { id: ${JSON.stringify(dmId)}, text: "tudo! e vc?" })`);
    ok(await until(() => home(`return [...document.querySelectorAll(".dmm-t")].some((e) => e.textContent === "tudo! e vc?")`), 4000), "resposta da Bia aparece no Inicio");
    ok(await until(() => bia(`return vistos.length > 0`), 4000), "Bia recebe o Visto");
    await shot(win.webContents, "central-inicio-conversa.png");

    // 4) dentro do servidor: conversa nao lida vira foto na barra
    await home(`document.querySelector("#rail .pill.mine")?.click()`);
    await until(() => run(`return document.visibilityState === "visible"`), 5000);
    await bia(`await C.emitWithAck("enviar", { id: ${JSON.stringify(dmId)}, text: "vamo jogar hj?" })`);
    ok(await until(() => run(`return document.querySelector("#navRail .nav-pill.dm .nav-badge")?.textContent === "1"`), 6000), "no servidor: foto da Bia na barra com 1");
    await shot(page, "central-barra-servidor.png");
    await run(`document.querySelector("#navRail .nav-pill.dm").click()`);
    ok(await until(() => home(`return !document.querySelector('.hpage[data-page="dm"]').hidden && document.visibilityState === "visible"`), 5000), "clicar na foto abre a conversa no Inicio");
    ok(await until(() => home(`return [...document.querySelectorAll(".dmm-t")].some((e) => e.textContent === "vamo jogar hj?")`), 4000), "a mensagem nova esta la");
    win.focus(); win.webContents.focus();
    await until(() => home(`return document.hasFocus()`), 3000);
    await home(`Central.markRead()`);
    // barra "classica" (02-12-2026): a conversa continua entre as 3 recentes, so sem o numero de nao lidas
    ok(await until(() => home(`const p = document.querySelector("#rail .pill.dm"); return !!p && !p.querySelector(".badge")`), 4000), "lida: continua nas recentes da barra, sem o número");
    ok(await home(`return document.querySelectorAll("#rail .pill.dm").length <= 3`), "no máximo 3 conversas na barra");

    // 5) ficou salvo no central
    const db = central.db();
    const conv = Object.values(db.dms)[0];
    ok(conv && conv.msgs.length === 3 && [conv.a, conv.b].sort().join() === [roGuid, biaGuid].sort().join(), "conversa salva no central entre Ro e Bia (3 mensagens)");
    B.destroy();
  } catch (e) { ok(false, "erro no teste: " + e.stack); }
  console.log(fails ? `\n${fails} FALHA(S)` : "\nTudo ok");
  central.close();
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
  app.exit(fails ? 1 : 0);
});
