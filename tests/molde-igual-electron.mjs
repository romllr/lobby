// Molde igual em toda tela (beta-ui item 22, pedido dela 06-12-2026: "a unica coisa que muda e o conteudo").
// Compara, no Electron de verdade, as pecas fixas do Inicio com as de dentro do servidor:
//  barra de icones, coluna (fundo, largura, linha da direita), topo da coluna, titulo de secao
//  ("MENSAGENS DIRETAS" x "CANAIS DE TEXTO"), painel de baixo (fundo, linha, foto, nome, "Online", botoes),
//  "Voz conectada" e o titulo da area principal. Em dois temas (padrao e Cinza), dentro e fora da call.
// Dados temporarios, mudo. SHOTS=<pasta> salva as telas.
// Rodar (PowerShell): Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue; node_modules\electron\dist\electron.exe tests\molde-igual-electron.mjs
import { app, webContents, BrowserWindow } from "electron";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const SHOTS = process.env.SHOTS || "";
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lobby-molde-"));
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

// cada peca: [nome, seletor no Inicio, seletor no servidor, propriedades]
const PECAS = [
  ["barra de ícones", "#rail", "#navRail", ["x", "y", "w", "backgroundColor"]],
  ["coluna", ".hcol", "#sidebar", ["x", "w", "backgroundColor", "borderRightColor", "borderRightWidth"]],
  ["topo da coluna", ".hsearch", ".server-head", ["h", "borderBottomColor", "borderBottomWidth"]],
  ["título de seção", ".hh", "#channels .cat-toggle span", ["fontSize", "fontWeight", "fontFamily", "letterSpacing", "textTransform", "color", "x"]],
  ["painel de baixo", ".hme", ".me-panel", ["y", "h", "backgroundColor", "borderTopColor", "borderTopWidth"]],
  ["foto no painel", ".hme .hav", "#meAvatar", ["x", "y", "w", "h", "borderRadius"]],
  ["nome no painel", ".hme-t b", "#meName .nick", ["x", "fontSize", "fontWeight", "fontFamily", "color"]],
  ["\"Online\" no painel", ".hme-t small", "#meSub", ["x", "fontSize", "fontWeight", "color"]],
  ["botões do painel", ".hme .hico", ".me-panel .icon-btn", ["w", "h", "color", "borderRadius"]],
  ["ícone dos botões do painel", ".hme .hico i", ".me-panel .icon-btn i", ["fontSize", "fontFamily"]],
  ["título da área principal", "#htopT", "#chanName", ["x", "fontSize", "fontWeight", "fontFamily", "color"]],
  ["topo da área principal", ".htop", ".topbar", ["h", "borderBottomColor", "borderBottomWidth"]],
];
const PECAS_CALL = [
  ["\"Voz conectada\"", "#hvoice", "#voiceBar", ["y", "h", "backgroundColor", "borderTopColor"]],
  ["título \"Voz conectada\"", "#hvOpen b", "#voiceBar .vb-status", ["fontSize", "fontWeight", "color"]],
  ["botões da \"Voz conectada\"", "#hvoice .hico", "#voiceBar .icon-btn", ["w", "h", "color"]],
];
const MEDE = (pecas, lado) => `const vis = (e) => e && e.getClientRects().length && getComputedStyle(e).visibility !== "hidden";
  const out = {};
  for (const [nome, si, ss, props] of ${JSON.stringify(pecas)}) {
    const e = [...document.querySelectorAll(${lado === "i" ? "si" : "ss"})].find(vis);
    if (!e) { out[nome] = null; continue; }
    const c = getComputedStyle(e), b = e.getBoundingClientRect(), o = { n: [...document.querySelectorAll(${lado === "i" ? "si" : "ss"})].filter(vis).length };
    const tx = (() => { const n = [...e.childNodes].find((k) => k.nodeType === 3 && k.textContent.trim()); if (!n) return b.left; const r = document.createRange(); r.selectNodeContents(n); return r.getBoundingClientRect().left; })(); // x = onde o texto comeca
    for (const p of props) o[p] = p === "x" ? Math.round(tx) : p === "y" ? Math.round(b.top) : p === "w" ? Math.round(b.width) : p === "h" ? Math.round(b.height) : p === "fontFamily" ? c.fontFamily.split(",")[0].replace(/"/g, "").trim() : c[p];
    out[nome] = o;
  }
  return out;`;
// cores escritas de jeitos diferentes (rgb / color(srgb)) viram rgb inteiro
const norm = (v) => {
  if (typeof v !== "string") return v;
  const m = v.match(/^color\(srgb ([\d.]+) ([\d.]+) ([\d.]+)(?: \/ ([\d.]+))?\)$/);
  if (m) return `rgba(${[m[1], m[2], m[3]].map((x) => Math.round(x * 255)).join(", ")}, ${m[4] ? (+m[4]).toFixed(2) : "1.00"})`;
  const r = v.match(/^rgba?\((\d+), (\d+), (\d+)(?:, ([\d.]+))?\)$/);
  if (r) return `rgba(${r[1]}, ${r[2]}, ${r[3]}, ${r[4] ? (+r[4]).toFixed(2) : "1.00"})`;
  return v;
};
const perto = (a, b) => (typeof a === "number" ? Math.abs(a - b) <= 1 : norm(a) === norm(b) || (/px$/.test(a) && Math.abs(parseFloat(a) - parseFloat(b)) <= 0.5));
function compara(tag, pecas, i, s) {
  for (const [nome, , , props] of pecas) {
    const a = i[nome], b = s[nome];
    if (!a || !b) { ok(false, `${tag} · ${nome}: existe nas duas telas (Início ${!!a}, servidor ${!!b})`); continue; }
    const dif = props.filter((p) => !perto(a[p], b[p])).map((p) => `${p} ${norm(a[p])} × ${norm(b[p])}`);
    ok(!dif.length, `${tag} · ${nome} igual${dif.length ? " (Início × servidor: " + dif.join("; ") + ")" : ""}`);
  }
}

app.whenReady().then(async () => {
  try {
    await wait(2500);
    const win = BrowserWindow.getAllWindows().find((w) => /launcher\.html/.test(w.webContents.getURL()));
    win.show();
    const tamanho = () => { if (!win.isVisible()) win.show(); if (win.isMinimized()) win.restore(); if (win.isMaximized()) win.unmaximize(); win.setBounds({ x: 40, y: 40, width: 1400, height: 900 }); };
    tamanho();
    const home = (c) => exec(win.webContents, c);
    await home(`await window.lobbyDesktop.setProfile({ nome: "Ro" })`); // sem cor: o servidor sorteia e tem que guardar (Inicio igual)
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
    const homeVisible = () => home(`return !document.querySelector("#home").hidden && !document.querySelector("#home").classList.contains("nav-out")`);
    const servidor = async () => { await home(`return await window.lobbyDesktop.openHost()`); await until(() => run(`return !document.querySelector("#app").classList.contains("nav-out") && Number(getComputedStyle(document.querySelector("#app")).opacity) > 0.99`), 4000); tamanho(); await until(() => run(`return innerWidth >= 1300 && document.querySelector("#navRail")?.getBoundingClientRect().width > 0`), 5000); await wait(700); };
    const inicio = async () => { await run(`window.lobbyDesktop.voltar()`); await until(homeVisible, 4000); await wait(700); };
    const rodada = async (tag, pecas, nome) => {
      await servidor(); const s = await run(MEDE(pecas, "s")); await shot(page, nome + "-servidor.png");
      await inicio(); const i = await home(MEDE(pecas, "i")); await shot(win.webContents, nome + "-inicio.png");
      compara(tag, pecas, i, s);
    };
    await run(`openChannel("geral")`);
    await rodada("tema padrão", PECAS, "padrao");
    // a mesma cor de foto no Inicio e no servidor (a cor do perfil)
    await servidor();
    const corS = await run(`return getComputedStyle(document.querySelector("#meAvatar")).backgroundColor`);
    await inicio();
    const corI = await home(`return getComputedStyle(document.querySelector(".hme .hav")).backgroundColor`);
    ok(norm(corS) === norm(corI), `foto do painel com a mesma cor (${corI} / ${corS})`);
    // tema Cinza: o Inicio pega as cores do tema pelo mesmo caminho do servidor
    await servidor();
    await run(`await Profile.save({ tema: { flavor: "cinza" } }); LobbyTheme.apply({ flavor: "cinza" }); refreshColors()`); // como o Salvar das Configuracoes
    await home(`window.LobbyTheme.apply({ flavor: "cinza" })`);
    await rodada("tema Cinza", PECAS, "cinza");
    await servidor();
    await run(`await Profile.save({ tema: {} }); LobbyTheme.apply({}); refreshColors()`);
    await home(`window.LobbyTheme.apply({})`);
    // na call: "Voz conectada" igual nas duas
    const voz = await run(`return S.channels.find((c) => c.type === "voice").id`);
    await run(`openChannel("geral"); joinVoice(${JSON.stringify(voz)})`);
    await until(() => run(`return V.channel === ${JSON.stringify(voz)} && !document.querySelector("#voiceBar").hidden`));
    await until(() => home(`return !document.querySelector("#hvoice").hidden`), 4000);
    await rodada("na call", [...PECAS_CALL, ...PECAS.filter((p) => /painel|coluna/.test(p[0]))], "call");
    await servidor();
    await run(`leaveVoice()`);
  } catch (e) { console.log("ERRO", e.stack); fails++; }
  console.log(fails ? `\n${fails} FALHA(S)` : "\nTudo ok");
  app.exit(fails ? 1 : 0);
});
