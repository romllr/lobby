// Criar servidor (aprovado em 01-12-2026): qualquer pessoa cria o seu, 1 por pessoa, e ele mora no Lobby (VPS), nunca no PC.
// Checa no Electron de verdade, com um central local (que cria e liga os servidores) e dados temporarios:
//  - o "+" da barra abre "Crie seu servidor" com "Criar o meu", os 4 modelos e "Ja tem um convite?";
//  - escolher Jogos leva ao passo 2 com o nome sugerido e o que o modelo traz; Voltar volta;
//  - Criar: o servidor abre ja com os canais do modelo, o nome escolhido, o icone e a pessoa como dona;
//  - abrir o "+" de novo mostra o servidor que ela ja tem (1 por pessoa) e o central recusa um segundo;
//  - ninguem consegue criar sem a chave do central;
//  - o servidor criado continua existindo quando o central reinicia.
// Tudo mudo. SHOTS=<pasta> salva telas para revisao.
// Rodar (PowerShell): Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue; node_modules\electron\dist\electron.exe tests\criar-servidor-electron.mjs
import { app, webContents, BrowserWindow } from "electron";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const SHOTS = process.env.SHOTS || "";
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lobby-criar-"));
const { startCentral } = await import(pathToFileURL(path.join(ROOT, "central.js")).href);
const portaBase = 3600 + Math.floor(Math.random() * 300);
const opcoes = { port: 0, dataDir: path.join(tmp, "central"), portaBase, log: () => {} };
let central = await startCentral(opcoes);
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
// icone de teste: PNG 2x2 rosa
const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAFklEQVR4nGP4v4/hPwMDAwMDEwMDAwA3uAO3yYvJZQAAAABJRU5ErkJggg==";

app.whenReady().then(async () => {
  try {
    await wait(2500);
    const win = BrowserWindow.getAllWindows().find((w) => /launcher\.html/.test(w.webContents.getURL()));
    win.show();
    const home = (c) => exec(win.webContents, c);
    await home(`await window.lobbyDesktop.setProfile({ nome: "Ro" })`);
    await win.webContents.reloadIgnoringCache();
    await wait(2000);
    await home(`if (!document.querySelector("#home").hidden) return; document.querySelector("#enterBtn").click()`);
    await until(() => home(`return !document.querySelector("#home").hidden`), 5000);

    // passo 1
    await home(`document.querySelector("#rail .pill.add").click()`);
    ok(await until(() => home(`return document.querySelector("#criarDlg").open`), 3000), 'o "+" da barra abre "Crie seu servidor"');
    const p1 = await home(`return [...document.querySelectorAll("#criarDlg .cr-opt b")].map((b) => b.textContent).join("|") + "#" + document.querySelector("#crConvite").textContent`);
    ok(p1 === "Criar o meu|Jogos|Amigos|Grupo de estudos|Música e DJ#Entrar em um servidor", "passo 1: Criar o meu, os 4 modelos e Já tem um convite (" + p1 + ")");
    await shot(win.webContents, "criar-1.png");
    // passo 2
    await home(`document.querySelector('#criarDlg .cr-opt[data-modelo="jogos"]').click()`);
    const p2 = await home(`return JSON.stringify({ passo2: !document.querySelector('#criarDlg .cr-step[data-step="2"]').hidden, nome: document.querySelector("#crNome").value, desc: document.querySelector("#crDesc").textContent })`);
    const j2 = JSON.parse(p2);
    ok(j2.passo2 && j2.nome === "Servidor de Ro" && /Jogos/.test(j2.desc) && /procurando-grupo/.test(j2.desc), "passo 2: nome sugerido e o que o modelo Jogos traz");
    await home(`document.querySelector("#crVoltar").click()`);
    ok((await home(`return !document.querySelector('#criarDlg .cr-step[data-step="1"]').hidden`)) === true, "Voltar volta para os modelos");
    await home(`document.querySelector('#criarDlg .cr-opt[data-modelo="jogos"]').click()`);
    // icone (mesmo caminho do arquivo escolhido: vira quadrado de 256 px)
    await home(`Criar.icone = ${JSON.stringify(PNG)}; document.querySelector("#crIcon").style.backgroundImage = 'url("${PNG}")'; document.querySelector("#crIcon").classList.add("tem")`);
    await home(`document.querySelector("#crNome").value = "Clã da Ro"`);
    await shot(win.webContents, "criar-2.png");
    await home(`document.querySelector("#crCriar").click()`);

    // o servidor criado abre
    let page;
    ok(await until(() => (page = webContents.getAllWebContents().find((w) => w !== win.webContents && /^http:\/\/localhost:\d+/.test(w.getURL()) && Number(new URL(w.getURL()).port) >= portaBase)), 20000), "Criar abre o servidor novo");
    const run = (c) => exec(page, c);
    await until(() => run(`return typeof S !== "undefined" && !!S.me && !!S.channels?.length && !document.querySelector("#app").hidden`), 20000);
    const srv = JSON.parse(await run(`return JSON.stringify({ canais: S.channels.filter((c) => !c.dm).map((c) => c.name).join("|"), dona: !!S.me.uid && S.me.uid === S.roles?.owner, nome: document.querySelector(".server-head")?.textContent || document.title })`));
    ok(srv.canais === "geral|clipes|procurando-grupo|Jogatina|Sala de espera", "o servidor já vem com os canais do modelo Jogos (" + srv.canais + ")");
    ok(srv.dona, "quem criou é a dona do servidor (pela identidade dela gravada no servidor, não por estar no mesmo PC)");
    ok(/Clã da Ro/.test(srv.nome), "o servidor tem o nome escolhido (" + srv.nome.trim().slice(0, 40) + ")");
    const icone = await until(async () => { const r = await (await fetch(page.getURL().replace(/\/$/, "").split("/").slice(0, 3).join("/") + "/auth/config")).json(); return !!r.icone; }, 5000);
    ok(icone, "o servidor tem o ícone escolhido");
    await shot(page, "criar-3-servidor.png");
    ok((await home(`await refresh(); return state.servers.some((s) => s.nome === "Clã da Ro")`)) === true, "o servidor novo entra na lista do Início");

    // 1 por pessoa
    await exec(win.webContents, `document.querySelectorAll("dialog[open]").forEach((d) => d.close())`);
    await home(`openCriar()`);
    ok(await until(() => home(`return !document.querySelector("#crTem").hidden && /Clã da Ro/.test(document.querySelector("#crTem").textContent)`), 5000), 'o "+" de novo mostra o servidor que ela já tem (1 por pessoa)');
    await shot(win.webContents, "criar-4-ja-tem.png");
    const segundo = await home(`return JSON.stringify(await window.lobbyDesktop.criarServidor({ nome: "Outro", modelo: "amigos" }))`);
    ok(/um por pessoa/.test(segundo), "o central recusa um segundo servidor da mesma pessoa");
    const semChave = await fetch(process.env.LOBBY_CENTRAL + "/servidores/criar", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
    ok(semChave.status === 403, "sem a chave do central ninguém cria servidor");

    // o central reinicia: o servidor volta junto, com os mesmos canais e a mesma dona
    central.close();
    await wait(800);
    central = await startCentral({ ...opcoes, port: Number(new URL(process.env.LOBBY_CENTRAL).port) });
    const porta = Number(new URL(page.getURL()).port);
    const volta = await until(async () => { const r = await (await fetch(`http://localhost:${porta}/auth/config`)).json(); return r.nome === "Clã da Ro"; }, 8000);
    ok(volta, "depois de reiniciar o central, o servidor criado volta a funcionar");
  } catch (e) { console.log("  ERRO", e.stack); fails++; }
  console.log(fails ? `\n${fails} FALHA(S)` : "\nTudo ok");
  try { central.close(); } catch {}
  app.exit(fails ? 1 : 0);
});
