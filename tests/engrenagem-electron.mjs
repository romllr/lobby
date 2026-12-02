// Engrenagem do Inicio (02-12-2026, pedido dela: "deveria abrir so as configuracoes normais").
// Checa no Electron de verdade (dados temporarios, mudo):
//  - sem servidor nenhum: a engrenagem abre "Meu perfil" do Inicio (nao o menu de ferramentas);
//  - com o servidor aberto e a pessoa no Inicio: a engrenagem volta para o servidor e abre as Configuracoes (Perfil);
//  - "Atividade de jogo" fica em "Ferramentas do app" (KittyBot e Ponte foram para Configuracoes do servidor > Bots
//    e "Abrir pasta do app" saiu, como no Inicio aprovado em 01-12-2026),
//    no menu do seu nome (la embaixo), e abrem logo acima dele.
// Rodar (PowerShell): Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue; node_modules\electron\dist\electron.exe tests\engrenagem-electron.mjs
import { app, webContents, BrowserWindow } from "electron";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lobby-engrenagem-"));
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

app.whenReady().then(async () => {
  try {
    await wait(2500);
    const win = BrowserWindow.getAllWindows().find((w) => /launcher\.html/.test(w.webContents.getURL()));
    win.show();
    const home = (c) => exec(win.webContents, c);
    await home(`await window.lobbyDesktop.setProfile({ nome: "Ro" })`);
    await win.webContents.reloadIgnoringCache();
    await wait(1500);
    await home(`document.querySelector("#enterBtn")?.click()`);
    await until(() => home(`return !document.querySelector("#home").hidden && !!document.querySelector(".hme .hico[title='Configurações']")`), 8000);
    // 1) sem servidor: Meu perfil
    await home(`document.querySelector(".hme .hico[title='Configurações']").click()`);
    await wait(800);
    ok(await home(`return !document.querySelector('.hpage[data-page="perfil"]').hidden && document.querySelector("#cfgPop").hidden`), "sem servidor: a engrenagem abre Meu perfil (nada de menu de ferramentas)");
    // 2) ferramentas do app: pelo menu do seu nome (v03: sairam da lista da esquerda)
    await home(`document.querySelector(".hme-who").click()`);
    await wait(200);
    const menu = await home(`return [...document.querySelectorAll(".menu button")].map((b) => b.textContent)`);
    ok(menu.includes("Meu perfil") && menu.includes("Ferramentas do app"), "menu do seu nome: Meu perfil e Ferramentas do app (" + menu.join(", ") + ")");
    await home(`[...document.querySelectorAll(".menu button")].find((b) => b.textContent === "Ferramentas do app").click()`);
    await wait(300);
    const tools = await home(`const p = document.querySelector("#cfgPop"), b = document.querySelector(".hme-who").getBoundingClientRect(), r = p.getBoundingClientRect();
      return { aberto: !p.hidden, itens: [...p.querySelectorAll("button span")].map((s) => s.firstChild.textContent.trim()), abaixo: r.bottom <= b.top + 1 && b.top - r.bottom <= 16 && r.top >= 0 }`);
    if (process.env.SHOTS) { fs.mkdirSync(process.env.SHOTS, { recursive: true }); await wait(300); await win.webContents.capturePage(); fs.writeFileSync(path.join(process.env.SHOTS, "ferramentas.png"), (await win.webContents.capturePage()).toPNG()); }
    ok(tools.aberto && tools.abaixo && tools.itens.includes("Atividade de jogo") && !["Ponte com o Discord", "KittyBot", "Abrir pasta do app"].some((t) => tools.itens.includes(t)), "Ferramentas do app: Atividade de jogo num menu logo acima do seu nome (KittyBot, Ponte e pasta saíram)");
    await home(`document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }))`);
    await wait(200);
    // 3) servidor aberto, volta ao Inicio, engrenagem
    await home(`return await window.lobbyDesktop.startHost()`);
    await home(`return await window.lobbyDesktop.openHost()`);
    let page;
    await until(() => (page = webContents.getAllWebContents().find((w) => w !== win.webContents && /localhost/.test(w.getURL()))));
    const run = (c) => exec(page, c);
    await until(() => run(`return !document.querySelector("#login").hidden || (typeof S !== "undefined" && !!S.me)`), 15000);
    await run(`if (!document.querySelector("#login").hidden) { document.querySelector("#nameInput").value = "Ro"; document.querySelector("#loginForm").requestSubmit(); }`);
    await until(() => run(`return typeof S !== "undefined" && !!S.me && !document.querySelector("#app").hidden`), 15000);
    await run(`document.querySelectorAll("dialog[open]").forEach((d) => d.close()); window.lobbyDesktop.voltar()`);
    await until(() => home(`return document.visibilityState === "visible" && !document.querySelector("#home").hidden`), 5000);
    await wait(600);
    await home(`document.querySelector(".hme .hico[title='Configurações']").click()`);
    ok(await until(() => run(`return document.querySelector("#settings").open && document.querySelector("#settings").dataset.pane === "perfil"`), 10000), "com servidor: a engrenagem abre as Configurações normais (Perfil)");
    ok(await run(`return document.visibilityState === "visible"`), "e o servidor fica na frente");
  } catch (e) { console.log("ERRO", e.stack); fails++; }
  console.log(fails ? `\n${fails} FALHA(S)` : "\nTudo ok");
  app.exit(fails ? 1 : 0);
});
