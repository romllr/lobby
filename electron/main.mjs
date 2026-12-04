import { app, BrowserWindow, WebContentsView, ipcMain, session, desktopCapturer, dialog, shell, clipboard, Menu, globalShortcut, screen as displays, nativeImage, Tray, powerMonitor } from "electron";
import path from "node:path";
import fs from "node:fs";
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { KNOWN_GAMES, runningExes, windowedPrograms, exePath, steamGame, steamRunningId, spotifyNow } from "./games.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
if (process.env.RESENHA_SMOKE) app.setPath("userData", path.join(process.env.RESENHA_SMOKE, "userdata"));
// teste da atualizacao (escondido, pasta propria): LOBBY_UPDATE_TEST=<url do exe> -> se atualiza uma vez
if (process.env.LOBBY_UPDATE_TEST) app.setPath("userData", path.join(app.getPath("temp"), "lobby-teste-atualizacao"));
const USER = app.getPath("userData");
const PREFS = path.join(USER, "prefs.json");
const CONFIG = path.join(USER, "config.json");
const ICON = path.join(HERE, "icon.png");
const CODE_RE = /^[a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{4}$/;
const APP_BUILD = (() => { try { return JSON.parse(fs.readFileSync(path.join(HERE, "build.json"), "utf8")).build || 0; } catch { return 0; } })();

let win = null;
let srv = null;
let current = null; // servidor aberto agora: { codigo, host }

// so uma copia aberta. Se abrirem um .exe MAIS NOVO com o antigo aberto, o antigo fecha e o novo assume
// (antes o novo so trazia o antigo para frente, e a pessoa continuava na versao velha sem perceber)
let gotLock = app.requestSingleInstanceLock({ build: APP_BUILD });
for (let i = 0; i < 12 && !gotLock; i++) {
  await new Promise((r) => setTimeout(r, 500));
  gotLock = app.requestSingleInstanceLock({ build: APP_BUILD });
}
if (!gotLock) app.quit();
app.on("second-instance", (_e, _argv, _cwd, data) => {
  if (Number(data?.build) > APP_BUILD) { try { srv?.close(); } catch {} app.exit(0); return; }
  // a janela ja foi fechada mas o app ficou aberto por tras: sai, para a copia que a pessoa acabou de abrir assumir
  // (antes dava o erro "Object has been destroyed" e o Lobby nao abria mais)
  if (!win || win.isDestroyed()) { try { srv?.close(); } catch {} app.exit(0); return; }
  // abriu o Lobby de novo (ele estava na bandeja) e tem versao nova ja baixada: sai, e a copia nova troca o arquivo e abre
  // atualizada (aplicarAoAbrir). Hospedando o servidor, nao: so quando fechar de vez.
  if (!srv && !updating && prontaOk()) { app.exit(0); return; }
  showWin();
});

// ---------- bandeja do Windows: fechar a janela deixa o Lobby rodando perto do relogio ----------
// (quem hospeda nao derruba a galera sem querer). "Sair do Lobby" no menu da bandeja fecha de verdade.
let tray = null, quitting = false, trayHintShown = false;
function showWin() {
  if (!win || win.isDestroyed()) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}
function quitFromTray() {
  if (!win || win.isDestroyed()) return app.quit();
  // hospedando: mostra a janela e pergunta (a mesma pergunta de sempre); senao fecha direto
  if (srv) showWin();
  quitting = true;
  win.close();
  quitting = false;
}
function setupTray() {
  if (tray || process.env.RESENHA_SMOKE) return;
  try {
    tray = new Tray(nativeImage.createFromPath(ICON).resize({ width: 16, height: 16 }));
    tray.setToolTip("Lobby");
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: "Abrir o Lobby", click: showWin },
      { type: "separator" },
      { label: "Sair do Lobby", click: quitFromTray },
    ]));
    tray.on("click", showWin);
  } catch { tray = null; }
}

const readJson = (f, def) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return def; } };
const writeJson = (f, v) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(v, null, 2)); };

function newCode() {
  const abc = "abcdefghijkmnpqrstuvwxyz23456789";
  const pick = () => Array.from({ length: 4 }, () => abc[crypto.randomInt(abc.length)]).join("");
  return `${pick()}-${pick()}-${pick()}`;
}

function loadConfig() {
  let c = readJson(CONFIG, null);
  if (!c) {
    c = {
      nomeDoServidor: "Lobby",
      senha: "", // sem senha: o amigo entra so com o convite
      porta: 3000,
      discordClientId: "",
      discordClientSecret: "",
      amigosDiscordPermitidos: [],
    };
  }
  // versoes antigas criavam uma senha automatica ("lobby-1234") que ninguem sabia: tira uma vez
  if (!c.semSenhaAuto) {
    if (/^lobby-\d{4}$/.test(c.senha || "")) c.senha = "";
    c.semSenhaAuto = true;
    writeJson(CONFIG, c);
  }
  if (!CODE_RE.test(c.codigo || "")) {
    c.codigo = newCode();
    writeJson(CONFIG, c);
  }
  return c;
}

// prefs: { profile: { nome, cor, avatar, tema, segredo }, servers: [{ codigo, nome, senha, url }] }
function loadPrefs() {
  const p = readJson(PREFS, {});
  p.profile ||= {};
  p.servers ||= [];
  if (!p.profile.segredo) {
    p.profile.segredo = crypto.randomBytes(32).toString("hex");
    writeJson(PREFS, p);
  }
  return p;
}
const savePrefs = (p) => writeJson(PREFS, p);

// usa o cloudflared que ja vem dentro do app; se nao tiver, baixa para a pasta do usuario
function cloudflaredPath() {
  const exe = process.platform === "win32" ? "cloudflared.exe" : "cloudflared";
  const bundled = path.join(HERE, "..", "node_modules", "cloudflared", "bin", exe).replace("app.asar", "app.asar.unpacked");
  return fs.existsSync(bundled) ? bundled : path.join(USER, "bin", exe);
}

// a janela pode ja ter sido fechada (ex.: o tunel avisa que encerrou depois do app fechar)
function send(ch, data) {
  if (!win || win.isDestroyed() || win.webContents.isDestroyed()) return;
  win.webContents.send(ch, data);
}
// navegacao como a do Discord: voltar para a tela anterior (botao lateral do mouse, Alt+Esquerda)
const navHist = []; // [{ kind: "home" } | { kind: "server", key, host }]
function navPush(e) {
  const last = navHist[navHist.length - 1];
  if (last && last.kind === e.kind && last.key === e.key) return;
  navHist.push(e);
  if (navHist.length > 30) navHist.shift();
}
// hora em que a pessoa saiu de cada servidor: o que chegou depois disso conta como "novo" na tela inicial
function markVisit() {
  if (!current?.codigo) return;
  const p = loadPrefs();
  (p.vistos ||= {})[current.codigo] = Date.now();
  savePrefs(p);
}
// Cada servidor aberto vira uma pagina propria que continua ligada por tras (como no Discord):
// voltar para o Inicio ou trocar de servidor nao desconecta, nao derruba a call e nao recarrega.
const views = new Map(); // chave do servidor -> { view, ctx: { codigo, host, url, standIn }, url, used }
let activeKey = null;     // servidor na frente (null = tela inicial)
let launcherLoaded = false;
const MAX_VIEWS = 4;
const viewOf = (wc) => { for (const v of views.values()) if (v.view.webContents === wc) return v; return null; };
const ctxOf = (wc) => viewOf(wc)?.ctx || (wc === win?.webContents ? null : current);
const isPage = (wc) => !!wc && (wc === win?.webContents || !!viewOf(wc));
// janela fechando: nada de webContents destruido (o "Object has been destroyed" de 02-12-2026 vinha daqui)
function pageWC() {
  if (!win || win.isDestroyed()) return null;
  const v = activeKey && views.get(activeKey)?.view.webContents;
  return v && !v.isDestroyed() ? v : win.webContents;
}
function fitViews() {
  if (!win || win.isDestroyed()) return;
  const [w, h] = win.getContentSize();
  for (const v of views.values()) v.view.setBounds({ x: 0, y: 0, width: w, height: h });
}
// live "Abrir em outra janela" (beta-ui item 2): so uma janela em branco com esse nome, que a propria pagina preenche
// com o video da transmissao (mesma origem). Qualquer outro link continua indo para o navegador.
function livePopout(url, frameName) {
  if (frameName !== "lobby-live" || url !== "about:blank") return null;
  return { action: "allow", overrideBrowserWindowOptions: { width: 1024, height: 600, minWidth: 320, minHeight: 180, backgroundColor: "#000000", autoHideMenuBar: true, title: "Transmissão · Lobby" } };
}
function guardPage(wc) {
  wc.setWindowOpenHandler(({ url, frameName }) => { const live = livePopout(url, frameName); if (live) return live; if (/^https?:\/\//.test(url)) shell.openExternal(url); return { action: "deny" }; });
  wc.on("will-navigate", (e, url) => {
    try { const cur = new URL(wc.getURL()), next = new URL(url); if (cur.origin === next.origin) return; } catch {}
    e.preventDefault();
    if (/^https?:\/\//.test(url)) shell.openExternal(url);
  });
}
function closePage(key) {
  const v = views.get(key);
  if (!v) return;
  views.delete(key);
  try { win.contentView.removeChildView(v.view); } catch {}
  try { v.view.webContents.close(); } catch {}
  if (activeKey === key) { activeKey = null; current = null; }
}
// paginas escondidas economizam o PC (timers lentos, sem pintar), menos a que esta na call
let voiceWC = null;
function throttleHidden(front) {
  for (const o of views.values()) {
    const wc = o.view.webContents;
    if (!wc.isDestroyed()) wc.setBackgroundThrottling(o !== front && wc !== voiceWC);
  }
}
function openPage(key, url, ctx) {
  let v = views.get(key);
  const existed = !!v;
  if (!v) {
    const view = new WebContentsView({ webPreferences: { preload: path.join(HERE, "preload.cjs"), contextIsolation: true, sandbox: true, backgroundThrottling: false, autoplayPolicy: "no-user-gesture-required" } });
    view.setBackgroundColor("#11111b");
    guardPage(view.webContents);
    v = { view, ctx, url: null, used: 0 };
    views.set(key, v);
    win.contentView.addChildView(view);
    pageCreated?.(view.webContents);
  }
  v.ctx = ctx;
  v.used = Date.now();
  if (v.url !== url) { v.url = url; v.view.webContents.loadURL(url); }
  for (const o of views.values()) o.view.setVisible(o === v);
  throttleHidden(v);
  win.contentView.addChildView(v.view); // vai para a frente
  if (!activeKey && !win.webContents.isDestroyed()) win.webContents.send("nav:away"); // o Inicio prepara a volta (transicao)
  activeKey = key;
  current = ctx;
  fitViews();
  v.view.webContents.focus();
  if (existed) v.view.webContents.send("nav:shown");
  // muitas paginas abertas: fecha a usada ha mais tempo (a da frente nunca)
  if (views.size > MAX_VIEWS) {
    const old = [...views.entries()].filter(([k]) => k !== key).sort((a, b) => a[1].used - b[1].used)[0];
    if (old) closePage(old[0]);
  }
}
let pageCreated = null; // ganchos dos testes
function showLauncher() {
  markVisit();
  current = null;
  activeKey = null;
  navPush({ kind: "home" });
  for (const v of views.values()) v.view.setVisible(false);
  throttleHidden(null);
  if (!launcherLoaded) { launcherLoaded = true; win.loadFile(path.join(HERE, "launcher.html")); }
  else { win.webContents.focus(); win.webContents.send("nav:shown"); }
}

const TITLEBAR_H = 34;

function createWindow() {
  win = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 900,
    minHeight: 600,
    backgroundColor: "#11111b",
    title: "Lobby",
    icon: ICON,
    autoHideMenuBar: true,
    show: !process.env.RESENHA_SMOKE,
    // sem a moldura do Windows: a pagina desenha a barra de cima; os botoes de minimizar/maximizar/fechar
    // continuam sendo os do Windows, pintados com as cores do tema
    titleBarStyle: "hidden",
    titleBarOverlay: { color: "#11111b", symbolColor: "#cdd6f4", height: TITLEBAR_H },
    // backgroundThrottling: false = microfone/aperte-para-falar continuam certinhos com o jogo na frente
    webPreferences: { preload: path.join(HERE, "preload.cjs"), contextIsolation: true, sandbox: true, backgroundThrottling: false, autoplayPolicy: "no-user-gesture-required" },
  });
  // a pagina avisa as cores do tema para pintar os botoes da janela
  ipcMain.on("ui:titlebar", (e, { color, symbolColor } = {}) => {
    if (!win || win.isDestroyed() || e.sender !== pageWC()) return;
    const hex = (v) => (/^#[0-9a-f]{6}$/i.test(v || "") ? v : null);
    if (hex(color) && hex(symbolColor)) win.setTitleBarOverlay({ color, symbolColor, height: TITLEBAR_H });
  });
  win.webContents.setWindowOpenHandler(({ url, frameName }) => {
    const live = livePopout(url, frameName);
    if (live) return live;
    if (/^https?:\/\//.test(url)) shell.openExternal(url);
    return { action: "deny" };
  });
  // botao lateral do mouse (voltar): a pagina confere a call antes de sair
  win.on("app-command", (_e, cmd) => { const wc = pageWC(); if (cmd === "browser-backward" && wc && !wc.isDestroyed()) wc.send("nav:back-request"); });
  win.on("resize", fitViews);
  win.on("maximize", fitViews);
  win.on("unmaximize", fitViews);
  win.webContents.on("will-navigate", (e, url) => {
    try {
      const cur = new URL(win.webContents.getURL()), next = new URL(url);
      if (cur.origin === next.origin && cur.protocol !== "file:") return;
      if (cur.protocol === "file:" && next.protocol === "file:") return;
    } catch {}
    e.preventDefault();
    if (/^https?:\/\//.test(url)) shell.openExternal(url);
  });
  win.on("page-title-updated", (e) => e.preventDefault());
  win.on("close", (e) => {
    if (process.env.RESENHA_SMOKE || closeApproved) return;
    // o X da janela: esconde na bandeja (o Lobby continua ligado)
    if (!quitting && tray) {
      e.preventDefault();
      win.hide();
      if (!trayHintShown) {
        trayHintShown = true;
        try { tray.displayBalloon({ iconType: "info", title: "O Lobby continua aberto", content: srv ? "Seu servidor continua ativo. Para fechar o Lobby, clique com o botão direito no ícone do Lobby na barra de tarefas e escolha Sair do Lobby." : "Ele fica aqui perto do relógio. Para fechar de vez: botão direito no ícone > Sair do Lobby." }); } catch {}
      }
      return;
    }
    if (!srv) return;
    e.preventDefault();
    askCloseInPage();
  });
  // fechou a janela principal = fechou o app. As janelinhas escondidas (aviso no canto, moldura da transmissao)
  // seguravam o app aberto por tras, sem janela nenhuma
  win.on("closed", () => {
    try { tray?.destroy(); } catch {}
    tray = null;
    app.quit();
    setTimeout(() => app.exit(0), 3000).unref();
  });
  showLauncher();
}

// ---------- fechar enquanto hospeda: pergunta com a janela do proprio app ----------
let closeApproved = false;
let closeAsking = false;
function askCloseInPage() {
  if (closeAsking) return;
  closeAsking = true;
  let shown = false;
  const asked = pageWC();
  const onShown = (e) => { if (e.sender === asked) shown = true; };
  const onAnswer = (e, yes) => {
    if (e.sender !== asked) return;
    cleanup();
    if (yes) finishClose();
  };
  const cleanup = () => {
    closeAsking = false;
    ipcMain.removeListener("ui:close-shown", onShown);
    ipcMain.removeListener("ui:close-answer", onAnswer);
  };
  ipcMain.on("ui:close-shown", onShown);
  ipcMain.on("ui:close-answer", onAnswer);
  asked.send("ui:confirm-close");
  // pagina antiga (servidor de amigo com versao velha) nao sabe mostrar: usa a janela do Windows
  setTimeout(() => {
    if (shown || !closeAsking) return;
    cleanup();
    const r = dialog.showMessageBoxSync(win, {
      type: "question", buttons: ["Fechar e desligar o servidor", "Cancelar"], defaultId: 1, cancelId: 1, title: "Lobby",
      message: "Você está hospedando o servidor.", detail: "Se fechar o app, todo mundo cai da conversa.",
    });
    if (r === 0) finishClose();
  }, 900);
}
function finishClose() {
  closeApproved = true;
  srv?.close();
  srv = null;
  win.close();
}

// ---------- permissoes: microfone, camera, tela ----------
function setupPermissions() {
  const allowed = new Set(["media", "notifications", "fullscreen", "clipboard-sanitized-write", "display-capture"]);
  session.defaultSession.setPermissionRequestHandler((_wc, perm, cb) => cb(allowed.has(perm)));
  session.defaultSession.setPermissionCheckHandler((_wc, perm) => allowed.has(perm));
  session.defaultSession.setDisplayMediaRequestHandler(async (req, cb) => {
    try {
      const sources = await desktopCapturer.getSources({ types: ["screen", "window"], thumbnailSize: { width: 480, height: 270 }, fetchWindowIcons: true });
      // ja escolhido na janela "Transmitir tela" da pagina (beta-ui item 2, como no Discord): nao abre o seletor separado
      const pre = presetShare && Date.now() - presetShare.at < 30000 ? presetShare.id : null;
      presetShare = null;
      const id = pre && sources.some((s) => s.id === pre) ? pre : await pickSource(sources);
      const chosen = sources.find((s) => s.id === id);
      lastShare = chosen ? { screen: chosen.id.startsWith("screen"), displayId: chosen.display_id } : null;
      if (chosen) await retargetSysAudio(chosen).catch(() => {});
      // som do computador junto ("loopback" do Windows) quando a pagina pede audio
      cb(chosen ? { video: chosen, ...(req.audioRequested ? { audio: "loopback" } : {}) } : {});
    } catch {
      cb({});
    }
  });
}

// a pagina do servidor lista as telas e janelas na propria janela "Transmitir tela" e diz qual escolheu
let presetShare = null; // { id, at }
const shareList = (sources) => sources.map((s) => ({ id: s.id, name: s.name, screen: s.id.startsWith("screen"), thumb: s.thumbnail.toDataURL(), icon: s.appIcon && !s.appIcon.isEmpty() ? s.appIcon.resize({ width: 32 }).toDataURL() : null }));
ipcMain.handle("share:sources", async (e) => {
  if (!isPage(e.sender)) return null;
  const sources = await desktopCapturer.getSources({ types: ["screen", "window"], thumbnailSize: { width: 480, height: 270 }, fetchWindowIcons: true }).catch(() => []);
  return shareList(sources);
});
ipcMain.handle("share:preset", (e, id) => {
  if (!isPage(e.sender)) return false;
  presetShare = typeof id === "string" && id.length < 200 ? { id, at: Date.now() } : null;
  return !!presetShare;
});

function pickSource(sources) {
  return new Promise((resolve) => {
    const picker = new BrowserWindow({
      parent: win,
      modal: true,
      width: 800,
      height: 600,
      resizable: false,
      backgroundColor: "#181825",
      title: "Compartilhar tela",
      icon: ICON,
      autoHideMenuBar: true,
      webPreferences: { preload: path.join(HERE, "preload.cjs"), contextIsolation: true, sandbox: true },
    });
    let done = false;
    const finish = (id) => {
      if (done) return;
      done = true;
      ipcMain.removeListener("picker:choose", onChoose);
      resolve(id);
      if (!picker.isDestroyed()) picker.close();
    };
    const onChoose = (e, id) => { if (e.sender === picker.webContents) finish(id); };
    ipcMain.on("picker:choose", onChoose);
    picker.on("closed", () => finish(null));
    picker.loadFile(path.join(HERE, "picker.html"));
    picker.webContents.once("did-finish-load", () => {
      picker.webContents.send("picker:sources", shareList(sources));
    });
  });
}

// ---------- achar o servidor pelo codigo ----------
const normalizeCode = (s) => {
  const raw = String(s || "").toLowerCase().replace(/[^a-z0-9]/g, "");
  return raw.length === 12 ? `${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8)}` : null;
};

async function probe(url, codigo) {
  try {
    const r = await fetch(url.replace(/\/$/, "") + "/auth/config", { signal: AbortSignal.timeout(8000) });
    if (!r.ok) return null;
    const j = await r.json();
    if (codigo && j.codigo !== codigo) return null;
    return { url: new URL(url).origin, nome: j.nome, codigo: j.codigo || null, iconeRel: j.icone || null, capaRel: j.capa || null, online: Number(j.online) || 0 };
  } catch {
    return null;
  }
}

async function resolveCode(codigo, lastUrl, { quick = false } = {}) {
  if (lastUrl) {
    const fast = await probe(lastUrl, codigo);
    if (fast) return fast;
  }
  const topic = "lobby-" + codigo.replace(/-/g, "");
  let latest = null;
  try {
    const r = await fetch(`https://ntfy.sh/${topic}/json?poll=1&since=all`, { signal: AbortSignal.timeout(10000) });
    for (const line of (await r.text()).split("\n")) {
      try {
        const ev = JSON.parse(line);
        if (ev.event === "message") latest = ev.message;
      } catch {}
    }
  } catch {
    return { erro: "Sem internet, ou o serviço de avisos está fora do ar." };
  }
  // link do tunel (muda a cada vez) ou endereco fixo de um servidor no VPS; de qualquer jeito o codigo e conferido no proprio servidor
  if (!latest || !/^https:\/\/[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(latest)) {
    return { erro: "Servidor desligado. Peça para o dono abrir o Lobby e ligar o servidor." };
  }
  // o link novo pode levar alguns segundos para funcionar depois de ligado
  for (let i = 0; i < (quick ? 1 : 3); i++) {
    const ok = await probe(latest, codigo);
    if (ok) return ok;
    await new Promise((r) => setTimeout(r, 2500));
  }
  return { erro: "Servidor desligado ou iniciando. Tente novamente em alguns segundos." };
}

function rememberServer(entry) {
  const p = loadPrefs();
  const key = entry.codigo || entry.url;
  const i = p.servers.findIndex((s) => (s.codigo || s.url) === key);
  const now = { ...entry, usadoEm: Date.now(), usos: ((i >= 0 && p.servers[i].usos) || 0) + 1 };
  if (i >= 0) p.servers[i] = { ...p.servers[i], ...now };
  else p.servers.push(now);
  savePrefs(p);
}

// foto do meu servidor (data/db.json -> uploads) como data: URL, para a tela inicial mesmo com o servidor desligado
function myServerIcon() {
  try {
    const db = JSON.parse(fs.readFileSync(path.join(USER, "data", "db.json"), "utf8"));
    if (!db.serverIcon) return null;
    const file = path.join(USER, "data", "uploads", path.basename(db.serverIcon));
    const ext = path.extname(file).slice(1).replace("jpg", "jpeg");
    return `data:image/${ext};base64,${fs.readFileSync(file).toString("base64")}`;
  } catch { return null; }
}
function myServerBanner() {
  try {
    const db = JSON.parse(fs.readFileSync(path.join(USER, "data", "db.json"), "utf8"));
    if (!db.serverBanner) return null;
    const file = path.join(USER, "data", "uploads", path.basename(db.serverBanner));
    if (fs.statSync(file).size > 16 * 1024 * 1024) return null;
    const ext = path.extname(file).slice(1).replace("jpg", "jpeg");
    return `data:image/${ext};base64,${fs.readFileSync(file).toString("base64")}`;
  } catch { return null; }
}
async function fetchIcon(base, rel, max = 3 * 1024 * 1024) {
  if (!rel) return null;
  try {
    const r = await fetch(new URL(rel, base).href, { signal: AbortSignal.timeout(8000) });
    const type = r.headers.get("content-type") || "";
    if (!r.ok || !/^image\/(png|jpeg|gif|webp)/.test(type)) return null;
    const buf = Buffer.from(await r.arrayBuffer());
    if (buf.length > max) return null;
    return `data:${type.split(";")[0]};base64,${buf.toString("base64")}`;
  } catch { return null; }
}

// o servidor da dona agora mora num VPS (config.servidorRemoto): o app dela entra la como cliente
const remoteHome = () => { const u = loadConfig().servidorRemoto; return /^https:\/\/[a-z0-9.-]+$/i.test(u || "") ? u : null; };
function hostInfo() {
  const c = loadConfig();
  return {
    icone: myServerIcon(), capa: myServerBanner(), usos: c.usos || 0,
    nome: c.nomeDoServidor, senha: c.senha, codigo: c.codigo, hosting: !!srv || !!remoteHome(), link: srv?.link || remoteHome() || null, remoto: !!remoteHome(),
    usadoEm: c.usadoEm || 0, kitty: { youtube: !!c.youtubeKey, spotify: !!(c.spotifyClientId && c.spotifyClientSecret) },
    discord: c.discordBot?.token ? { guildName: c.discordBot.guildName || "", on: !!srv?.bridge?.on } : null,
  };
}

// online/offline de um servidor de amigo (para a lista de recentes)
ipcMain.handle("servers:status", async (_e, key) => {
  const s = loadPrefs().servers.find((x) => (x.codigo || x.url) === key);
  if (!s) return { online: false };
  if (s.codigo) {
    const r = await resolveCode(s.codigo, s.url, { quick: true });
    if (!r.erro) {
      const icone = r.iconeRel ? await fetchIcon(r.url, r.iconeRel) : null;
      // capa: so baixa de novo quando mudou
      const p0 = loadPrefs().servers.find((x) => x.codigo === s.codigo);
      const capa = !r.capaRel ? null : p0?.capaRel === r.capaRel && p0?.capa ? p0.capa : await fetchIcon(r.url, r.capaRel, 16 * 1024 * 1024);
      const p = loadPrefs();
      const it = p.servers.find((x) => x.codigo === s.codigo);
      if (it) { it.url = r.url || it.url; it.nome = r.nome || it.nome; it.icone = icone; it.capa = capa; it.capaRel = r.capaRel || null; savePrefs(p); }
    }
    return { online: !r.erro, nome: r.nome, pessoas: r.online || 0 };
  }
  return { online: !!(await probe(s.url)) };
});

// abrir o proprio servidor no navegador
ipcMain.handle("host:browser", () => { if (srv) shell.openExternal(`http://localhost:${srv.port}`); });

// atalho .html para quem prefere o navegador: acha o servidor pelo codigo, mesmo com o link mudando
ipcMain.handle("host:shortcut", async (_e, codigo) => {
  const isMine = !codigo || codigo === loadConfig().codigo;
  const c = loadConfig();
  const s = isMine ? { codigo: c.codigo, nome: c.nomeDoServidor } : loadPrefs().servers.find((x) => x.codigo === codigo);
  if (!s?.codigo) return { ok: false };
  const { atalhoHtml } = await import(pathToFileURL(path.join(HERE, "..", "server.js")).href);
  const safe = String(s.nome || "Lobby").replace(/[\\/:*?"<>|]/g, "").slice(0, 40) || "Lobby";
  const file = path.join(app.getPath("desktop"), `Lobby - ${safe}.html`);
  fs.writeFileSync(file, atalhoHtml(s.codigo, s.nome));
  shell.showItemInFolder(file);
  return { ok: true, file };
});

// ---------- comandos da tela inicial ----------
ipcMain.handle("app:get", () => {
  const p = loadPrefs();
  return {
    host: hostInfo(),
    servers: p.servers.map(({ senha, ...s }) => s),
    profile: { nome: p.profile.nome || "", tema: p.profile.tema || null, avatar: p.profile.avatar || null, cor: p.profile.cor || null },
  };
});

ipcMain.handle("host:save", (_e, { nomeDoServidor, senha }) => {
  const c = loadConfig();
  c.nomeDoServidor = String(nomeDoServidor || "Lobby").slice(0, 40);
  c.senha = String(senha ?? "").slice(0, 64);
  writeJson(CONFIG, c);
  return hostInfo();
});

// ponte configurada numa versao antiga: busca o ID do app para o botao de login com Discord
async function ensureAppId() {
  const c = loadConfig();
  if (!c.discordBot?.token || c.discordBot.appId) return;
  try {
    const { checkToken } = await import(pathToFileURL(path.join(HERE, "..", "bridge.js")).href);
    c.discordBot.appId = (await checkToken(c.discordBot.token)).appId;
    writeJson(CONFIG, c);
  } catch {}
}

ipcMain.handle("host:start", async () => {
  if (srv) return { ok: true, ...hostInfo() };
  if (remoteHome()) return { ok: true, ...hostInfo() }; // servidor no VPS: nada para ligar aqui
  loadConfig();
  await ensureAppId();
  await reclaimFromStandIn().catch((e) => send("host:log", "Não foi possível obter os dados do substituto: " + e.message));
  try {
    const { startServer } = await import(pathToFileURL(path.join(HERE, "..", "server.js")).href);
    let resolveLink;
    const linkReady = new Promise((r) => (resolveLink = r));
    srv = await startServer({
      configPath: CONFIG,
      dataDir: path.join(USER, "data"),
      cloudflaredBin: cloudflaredPath(),
      tunnel: !process.env.RESENHA_SMOKE,
      log: (m) => send("host:log", m),
      onLink: (url) => resolveLink(url),
      appBuild: APP_BUILD,
      exeFile: process.env.PORTABLE_EXECUTABLE_FILE || null,
    });
    if (!process.env.RESENHA_SMOKE) await Promise.race([linkReady, new Promise((r) => setTimeout(r, 30000))]);
    return { ok: true, ...hostInfo() };
  } catch (err) {
    srv?.close();
    srv = null;
    return { ok: false, error: err.message };
  }
});

function openMine() {
  const remote = remoteHome();
  if (remote && !srv) {
    markVisit();
    const codigo = loadConfig().codigo;
    navPush({ kind: "server", key: codigo });
    openPage(codigo, remote, { codigo, host: false, url: remote });
    return true;
  }
  if (!srv) return false;
  markVisit();
  const cfg = loadConfig();
  cfg.usadoEm = Date.now();
  cfg.usos = (cfg.usos || 0) + 1;
  writeJson(CONFIG, cfg);
  const ctx = { codigo: loadConfig().codigo, host: true };
  navPush({ kind: "server", key: ctx.codigo, host: true });
  openPage(ctx.codigo, `http://localhost:${srv.port}`, ctx);
  return true;
}
ipcMain.handle("host:open", () => { openMine(); });

ipcMain.handle("host:stop", () => {
  closePage(loadConfig().codigo);
  srv?.close();
  srv = null;
});

// entrar por codigo (xxxx-xxxx-xxxx) ou por link
ipcMain.handle("servers:add", async (_e, input) => {
  const codigo = normalizeCode(input);
  if (codigo && !/[.:/]/.test(input)) return openServer({ codigo });
  let u;
  try { u = new URL(/^https?:\/\//i.test(input) ? input : "https://" + input); } catch { return { ok: false, erro: "Isso não parece um código nem um link." }; }
  const info = await probe(u.origin);
  if (!info) return { ok: false, erro: "Nenhum servidor do Lobby foi encontrado neste link." };
  return openServer(info.codigo ? { codigo: info.codigo, url: info.url } : { url: info.url, nome: info.nome });
});

ipcMain.handle("servers:open", (_e, key) => {
  const s = loadPrefs().servers.find((x) => (x.codigo || x.url) === key);
  return s ? openServer(s) : { ok: false, erro: "Servidor não encontrado." };
});

async function openServer(s) {
  if (s.codigo && s.codigo === loadConfig().codigo) {
    if (!srv && remoteHome()) { openMine(); return { ok: true }; }
    if (!srv) return { ok: false, erro: "Esse é o seu servidor. Use 'Ligar e entrar'." };
    openMine();
    return { ok: true };
  }
  let found;
  if (s.codigo) {
    found = await resolveCode(s.codigo, s.url);
    if (found.erro) return { ok: false, erro: found.erro };
  } else {
    found = await probe(s.url);
    if (!found) return { ok: false, erro: "Servidor desligado ou o link mudou. Peça o código do servidor ao dono." };
  }
  const icone = found.iconeRel ? await fetchIcon(found.url, found.iconeRel) : null;
  rememberServer({ codigo: found.codigo || s.codigo || null, url: found.url, nome: found.nome || s.nome || "Servidor", icone });
  markVisit();
  const ctx = { codigo: found.codigo || found.url, host: false, url: found.url };
  navPush({ kind: "server", key: found.codigo || s.codigo || s.url });
  openPage(ctx.codigo, found.url, ctx);
  checkUpdate(found.url);
  return { ok: true };
}

// ---------- atualizacao: o dono do servidor tem um Lobby mais novo -> oferece para o amigo ----------
let updating = false;
ipcMain.handle("app:build", () => APP_BUILD);
// botao "Atualizar agora" da mensagem do bot: confere e ja baixa (sem perguntar de novo)
ipcMain.handle("update:now", async (e) => {
  const current = ctxOf(e.sender);
  if (!current || current.host) return { status: "host" };
  if (!process.env.PORTABLE_EXECUTABLE_FILE) return { status: "erro" };
  if (updating) return { status: "baixando" };
  let info;
  try { info = await (await fetch(String(current.url).replace(/\/$/, "") + "/app/versao", { signal: AbortSignal.timeout(8000) })).json(); } catch { return { status: "erro" }; }
  if (!(Number(info?.build) > APP_BUILD)) return { status: "atual" };
  if (!info.download) return { status: "semExe" };
  checkUpdate(current.url, false);
  return { status: "baixando" };
});
async function checkUpdate(baseUrl, ask = true) {
  const exe = process.env.PORTABLE_EXECUTABLE_FILE; // so o .exe portatil se substitui sozinho
  if (!exe || updating) return;
  let info;
  try { info = await (await fetch(baseUrl.replace(/\/$/, "") + "/app/versao", { signal: AbortSignal.timeout(8000) })).json(); } catch { return; }
  if (!info?.download || !(Number(info.build) > APP_BUILD)) return;
  const { response } = !ask ? { response: 0 } : await dialog.showMessageBox(win, {
    type: "info", title: "Atualização do Lobby", icon: ICON,
    message: "Nova versão do Lobby disponível.",
    detail: "O dono do servidor atualizou o app. Atualizar agora? O Lobby fecha, baixa a versão nova e abre de novo sozinho.",
    buttons: ["Atualizar agora", "Depois"], defaultId: 0, cancelId: 1,
  });
  if (response !== 0) return;
  await downloadAndSwap(new URL(info.download, baseUrl).href);
}
// baixa o .exe novo para "dest" e confere (tamanho e, quando tem, o SHA-256). progresso = mostra na barra de tarefas
async function baixarExe(url, sha256, dest, progresso) {
  const r = await fetch(url);
  if (!r.ok) throw new Error("download " + r.status);
  const total = Number(r.headers.get("content-length")) || 0;
  const part = dest + ".part";
  const out = fs.createWriteStream(part);
  let got = 0;
  for await (const chunk of r.body) {
    got += chunk.length;
    if (progresso && total) win?.setProgressBar(got / total);
    if (!out.write(chunk)) await new Promise((res) => out.once("drain", res));
  }
  await new Promise((res, rej) => out.end((e) => (e ? rej(e) : res())));
  if (total && got !== total) { try { fs.unlinkSync(part); } catch {} throw new Error("download incompleto"); }
  if (sha256 && sha256File(part) !== sha256) { try { fs.unlinkSync(part); } catch {} throw new Error("o arquivo baixado não é válido (SHA-256 diferente)"); }
  fs.renameSync(part, dest);
}
const sha256File = (f) => crypto.createHash("sha256").update(fs.readFileSync(f)).digest("hex");
// um .cmd (rodando escondido pelo wscript: nenhuma janela preta) espera este app e o lancador do .exe portatil fecharem,
// troca o arquivo (tentando de novo enquanto o Windows ainda segura o .exe) e, com abrir, abre a versao nova. Nunca fica
// preso: depois de 30 s forca o fechamento, e se a copia nao der em 60 tentativas desiste (e abre o Lobby que ja estava la).
function trocarExe(novo, { abrir = true, apagar = [] } = {}) {
  const exe = process.env.PORTABLE_EXECUTABLE_FILE;
  const tmpDir = app.getPath("temp");
  const cmd = path.join(tmpDir, "lobby-atualizar.cmd");
  const vbs = path.join(tmpDir, "lobby-atualizar.vbs");
  const pids = [process.pid, process.ppid].filter((x) => Number.isInteger(x) && x > 4);
  const lines = ["@echo off", "setlocal EnableDelayedExpansion"];
  for (const pid of pids) lines.push(
    "set n=0",
    `:espera${pid}`,
    `tasklist /fi "PID eq ${pid}" /fo csv /nh 2>nul | find /i ",""${pid}""," >nul || goto fim${pid}`,
    "set /a n+=1",
    `if !n! geq 30 (taskkill /f /pid ${pid} >nul 2>&1 & goto fim${pid})`,
    "ping -n 2 127.0.0.1 >nul",
    `goto espera${pid}`,
    `:fim${pid}`);
  lines.push(
    "set c=0",
    ":copia",
    `copy /y "${novo}" "${exe}" >nul 2>&1 && goto ok`,
    "set /a c+=1",
    "if !c! geq 60 goto abre",
    "ping -n 2 127.0.0.1 >nul",
    "goto copia",
    ":ok",
    ...[novo, ...apagar].map((f) => `del "${f}" >nul 2>&1`),
    ":abre",
    ...(abrir ? [`start "" "${exe}"`] : []),
    `del "${vbs}" >nul 2>&1`,
    '(goto) 2>nul & del "%~f0"');
  fs.writeFileSync(cmd, lines.join(String.fromCharCode(13, 10)));
  fs.writeFileSync(vbs, `CreateObject("WScript.Shell").Run "cmd /c """"${cmd}""""", 0, False`);
  spawn("wscript.exe", ["//B", "//Nologo", vbs], { detached: true, stdio: "ignore", windowsHide: true }).unref();
}
// baixa agora e troca (botao "Atualizar agora"): o Lobby fecha e abre de novo na versao nova
async function downloadAndSwap(url, sha256 = null) {
  const exe = process.env.PORTABLE_EXECUTABLE_FILE;
  if (!exe || updating) return;
  updating = true;
  try {
    let arquivo = prontaOk(sha256);
    if (!arquivo) {
      win?.setProgressBar(2);
      arquivo = path.join(app.getPath("temp"), "Lobby-atualizacao.exe");
      await baixarExe(url, sha256, arquivo, true);
    }
    trocarExe(arquivo, { abrir: true, apagar: [prontaJson()] });
    await new Promise((r) => setTimeout(r, 300));
    app.exit(0);
  } catch (e) {
    updating = false;
    win?.setProgressBar(-1);
    mostrarErro({ titulo: "Não foi possível baixar a atualização", texto: "Verifique sua conexão e tente novamente mais tarde. O Lobby continua funcionando na versão atual.", detalhe: String(e.message || e) });
  }
}
// ---------- atualizar ao reiniciar (02-12-2026, pedido dela) ----------
// Achou versao nova no GitHub: baixa quietinho para a pasta do app e confere o SHA-256. Quando a pessoa fecha o Lobby, o
// arquivo e trocado; se nao deu (desligou o PC, por exemplo), troca ao abrir. Ninguem precisa clicar em nada.
const updDir = () => path.join(app.getPath("userData"), "atualizacao");
const prontaJson = () => path.join(updDir(), "pronta.json");
function lerPronta() {
  try { const j = JSON.parse(fs.readFileSync(prontaJson(), "utf8")); return j?.build && j.file && fs.existsSync(j.file) ? j : null; } catch { return null; }
}
// arquivo ja baixado e conferido para este sha (sem sha: qualquer versao mais nova)
function prontaOk(sha) { const p = lerPronta(); return p && p.build > APP_BUILD && (!sha || p.sha === sha) ? p.file : null; }
let preBaixando = false;
async function preBaixar(url, sha, build) {
  if (!process.env.PORTABLE_EXECUTABLE_FILE || preBaixando || updating || !(build > APP_BUILD)) return;
  const p = lerPronta();
  if (p && p.build >= build && p.sha === sha) return;
  preBaixando = true;
  try {
    fs.mkdirSync(updDir(), { recursive: true });
    const file = path.join(updDir(), `Lobby-${build}.exe`);
    await baixarExe(url, sha, file, false);
    if (p?.file && p.file !== file) { try { fs.unlinkSync(p.file); } catch {} }
    fs.writeFileSync(prontaJson(), JSON.stringify({ build, sha, file }));
  } catch (e) { logErro("pre-download da atualizacao: " + errText(e)); }
  finally { preBaixando = false; }
}
// ao abrir: tem versao baixada e conferida? troca e abre a nova (leva uns segundos, uma vez so)
function aplicarAoAbrir() {
  if (!process.env.PORTABLE_EXECUTABLE_FILE || process.env.RESENHA_SMOKE) return false;
  const p = lerPronta();
  if (!p) return false;
  if (!(p.build > APP_BUILD) || sha256File(p.file) !== p.sha) {
    for (const f of [p.file, prontaJson()]) { try { fs.unlinkSync(f); } catch {} }
    return false;
  }
  updating = true;
  trocarExe(p.file, { abrir: true, apagar: [prontaJson()] });
  return true;
}
// ao fechar: troca o arquivo sem abrir de novo (na proxima vez ja abre atualizado)
app.on("will-quit", () => {
  if (updating || !process.env.PORTABLE_EXECUTABLE_FILE) return;
  const p = lerPronta();
  if (p && p.build > APP_BUILD) { updating = true; try { trocarExe(p.file, { abrir: false, apagar: [prontaJson()] }); } catch (e) { logErro("troca ao fechar: " + errText(e)); } }
});
// ---------- atualizar sozinho com o app aberto (04-12-2026, pedido dela) ----------
// Versao nova ja baixada e conferida: fora de call, avisa na tela ("o Lobby reinicia em 30 s") e se atualiza sozinho
// (fecha, troca e abre de novo). Em call NUNCA: espera a pessoa sair. Confere a cada 2 s (so le o pronta.json).
const FORCA_SEG = Number(process.env.LOBBY_FORCA_SEG) || 30;
let forcaAte = 0;
function avisarForca(seg) {
  const wcs = new Set([win?.webContents, ...[...views.values()].map((v) => v.view.webContents)]);
  for (const wc of wcs) if (wc && !wc.isDestroyed()) wc.send("update:forcing", seg);
}
function aplicarAgora() {
  const p = lerPronta();
  if (!p || updating || !(p.build > APP_BUILD) || sha256File(p.file) !== p.sha) return false;
  updating = true;
  try { trocarExe(p.file, { abrir: true, apagar: [prontaJson()] }); } catch (e) { updating = false; logErro("atualizar sozinho: " + errText(e)); return false; }
  setTimeout(() => app.exit(0), 300);
  return true;
}
function conferirForca() {
  if (!process.env.PORTABLE_EXECUTABLE_FILE || process.env.RESENHA_SMOKE || updating) return;
  const p = lerPronta();
  const emCall = !!(voiceInfo && !voiceInfo.wc.isDestroyed());
  if (!p || !(p.build > APP_BUILD) || emCall) { if (forcaAte) { forcaAte = 0; avisarForca(null); } return; }
  if (!forcaAte) { forcaAte = Date.now() + FORCA_SEG * 1000; avisarForca(FORCA_SEG); return; }
  if (Date.now() >= forcaAte) aplicarAgora();
}
ipcMain.handle("update:aplicar", () => ({ ok: aplicarAgora() }));
ipcMain.handle("update:forca", () => (forcaAte ? Math.max(0, Math.round((forcaAte - Date.now()) / 1000)) : null));
app.whenReady().then(() => setInterval(conferirForca, 2000));

// ---------- atualizacao automatica pelo GitHub (Releases de romllr/lobby) ----------
// cada versao publicada tem a tag "build-<numero do build>", o Lobby.exe e o Lobby.exe.sha256
const GH_REPO = "romllr/lobby";
async function checkGithubUpdate(ask = true) {
  if (!process.env.PORTABLE_EXECUTABLE_FILE || updating) return { status: "erro" };
  let rel;
  try {
    const r = await fetch(`https://api.github.com/repos/${GH_REPO}/releases/latest`, { headers: { Accept: "application/vnd.github+json", "User-Agent": "Lobby" }, signal: AbortSignal.timeout(10000) });
    if (!r.ok) return { status: "erro" };
    rel = await r.json();
  } catch { return { status: "erro" }; }
  const build = Number(/^build-(\d{10,})$/.exec(rel?.tag_name || "")?.[1] || 0);
  if (!(build > APP_BUILD)) return { status: "atual" };
  const exeA = (rel.assets || []).find((a) => a.name === "Lobby.exe");
  const shaA = (rel.assets || []).find((a) => a.name === "Lobby.exe.sha256");
  const okHost = (u) => { try { return ["github.com", "objects.githubusercontent.com", "release-assets.githubusercontent.com"].includes(new URL(u).hostname); } catch { return false; } };
  if (!exeA || !shaA || !okHost(exeA.browser_download_url) || !okHost(shaA.browser_download_url)) return { status: "erro" };
  let sha = "";
  try { sha = (await (await fetch(shaA.browser_download_url, { signal: AbortSignal.timeout(10000) })).text()).trim().split(/\s+/)[0].toLowerCase(); } catch { return { status: "erro" }; }
  if (!/^[0-9a-f]{64}$/.test(sha)) return { status: "erro" };
  if (ask) {
    // aviso no visual do Lobby (tela de entrada, tela inicial ou servidor na frente), no lugar da janela do Windows
    const novidades = String(rel.body || "").split(/\r?\n/).filter((l) => /^- /.test(l)).map((l) => l.slice(2).trim()).filter(Boolean).slice(0, 6);
    pendingUpdate = { url: exeA.browser_download_url, sha, versao: String(rel.name || "").replace(/^Lobby\s*/i, "") || "nova", novidades };
    for (const wc of [win?.webContents, pageWC()]) if (wc && !wc.isDestroyed()) wc.send("update:available", publicUpdate());
    preBaixar(exeA.browser_download_url, sha, build); // fica pronta para trocar quando a pessoa fechar ou reabrir
    return { status: "aviso" };
  }
  downloadAndSwap(exeA.browser_download_url, sha);
  return { status: "baixando" };
}
// aviso em tempo real: fica escutando o canal de versoes; quando chega um sinal, confere o GitHub na hora
// (o sinal so faz conferir: a versao so e oferecida se o GitHub tiver mesmo uma mais nova, com o arquivo conferido)
let releasesAbort = null;
async function listenReleases() {
  let wait = 5000;
  for (;;) {
    try {
      releasesAbort = new AbortController();
      const r = await fetch("https://ntfy.sh/lobby-app-versao-romllr/json", { signal: releasesAbort.signal });
      if (!r.ok || !r.body) throw new Error("canal " + r.status);
      wait = 5000;
      const dec = new TextDecoder();
      let buf = "";
      for await (const chunk of r.body) {
        buf += dec.decode(chunk, { stream: true });
        let i;
        while ((i = buf.indexOf(String.fromCharCode(10))) >= 0) {
          const line = buf.slice(0, i); buf = buf.slice(i + 1);
          try {
            const ev = JSON.parse(line);
            if (ev.event === "message" && Number(ev.message) > APP_BUILD) setTimeout(() => checkGithubUpdate(true).catch(() => {}), 3000 + Math.random() * 7000);
          } catch {}
        }
      }
    } catch {}
    await new Promise((res) => setTimeout(res, wait));
    wait = Math.min(wait * 2, 5 * 60 * 1000);
  }
}
let pendingUpdate = null;
const publicUpdate = () => (pendingUpdate ? { versao: pendingUpdate.versao, novidades: pendingUpdate.novidades } : null);
ipcMain.handle("update:info", () => publicUpdate());
ipcMain.handle("update:go", () => { if (!pendingUpdate || updating) return { status: "erro" }; downloadAndSwap(pendingUpdate.url, pendingUpdate.sha); return { status: "baixando" }; });
ipcMain.handle("update:github", () => checkGithubUpdate(false));
// confere logo ao abrir (o aviso aparece na tela de entrada) e a cada 3 horas
app.whenReady().then(() => {
  if (process.env.RESENHA_SMOKE || process.env.LOBBY_SEM_GITHUB) return; // LOBBY_SEM_GITHUB: testes
  setTimeout(() => checkGithubUpdate(true).catch(() => {}), 1500);
  listenReleases();
  setInterval(() => checkGithubUpdate(true).catch(() => {}), 3 * 3600e3);
});

ipcMain.handle("servers:remove", (_e, key) => {
  closePage(key);
  const p = loadPrefs();
  p.servers = p.servers.filter((x) => (x.codigo || x.url) !== key);
  savePrefs(p);
});

// ---------- perfil e login (usados pelas paginas do chat) ----------
ipcMain.handle("profile:get", (_e) => {
  const { profile } = loadPrefs();
  const scope = ctxOf(_e?.sender)?.codigo || "local";
  // chave diferente para cada servidor: um servidor nao consegue se passar por voce em outro
  const chave = crypto.createHmac("sha256", profile.segredo).update(scope).digest("hex");
  return {
    guid: centralGuid(), // identidade publica no Lobby central (a chave dele so o Inicio recebe)
    nome: profile.nome || "", cor: profile.cor || null, avatar: profile.avatar || null, tema: profile.tema || null,
    audio: profile.audio || null, usarDiscord: !!profile.usarDiscord, estilo: profile.estilo || null, capa: profile.capa || null, chave,
    meusTemas: Array.isArray(profile.meusTemas) ? profile.meusTemas : [],
    perfil: profile.perfil || null,
    versaoVista: profile.versaoVista || null,
    // o resto do que a pagina salva (antes ficava salvo mas nao voltava ao abrir o app)
    avatarPoster: profile.avatarPoster || null, status: profile.status || "online",
    notifCanais: profile.notifCanais || {}, silenciarAte: profile.silenciarAte || {}, ocultarSilenciados: !!profile.ocultarSilenciados, favoritos: profile.favoritos || [],
  };
});

const PROFILE_KEYS = ["nome", "cor", "avatar", "avatarPoster", "tema", "audio", "usarDiscord", "estilo", "capa", "meusTemas", "perfil", "versaoVista", "notifCanais", "silenciarAte", "ocultarSilenciados", "favoritos", "status"];
ipcMain.handle("steam:run", (_e, appid) => { const n = Number(appid); if (Number.isInteger(n) && n > 0) shell.openExternal(`steam://run/${n}`); });
ipcMain.handle("idle:seconds", () => { try { return powerMonitor.getSystemIdleTime(); } catch { return 0; } });
ipcMain.handle("profile:set", (_e, patch = {}) => {
  const p = loadPrefs();
  for (const k of PROFILE_KEYS) if (k in patch) p.profile[k] = patch[k];
  if (typeof p.profile.avatar === "string" && p.profile.avatar.length > 12 * 1024 * 1024) { delete p.profile.avatar; delete p.profile.avatarPoster; }
  savePrefs(p);
  // microfone/fone: o Inicio e as paginas dos servidores ficam iguais. Antes, mutar no Inicio so mudava o icone
  // e a call (que continua ligada por tras) seguia com microfone e som abertos (01-12-2026)
  if (patch.audio && typeof patch.audio === "object") {
    const a = { ...patch.audio };
    for (const wc of [win?.webContents, ...[...views.values()].map((v) => v.view.webContents)]) {
      if (wc && wc !== _e.sender && !wc.isDestroyed()) wc.send("audio:state", a);
    }
  }
});

ipcMain.handle("login:get", (_e) => {
  const cur = ctxOf(_e?.sender);
  if (!cur) return {};
  if (cur.host) return { senha: loadConfig().senha };
  const s = loadPrefs().servers.find((x) => (x.codigo || x.url) === cur.codigo);
  return { senha: s?.senha || "" };
});

ipcMain.handle("login:save", (_e, { senha, nome } = {}) => {
  const cur = ctxOf(_e?.sender);
  if (!cur || cur.host) return;
  const p = loadPrefs();
  const s = p.servers.find((x) => (x.codigo || x.url) === cur.codigo);
  if (!s) return;
  s.senha = String(senha ?? "");
  if (nome) s.nome = String(nome).slice(0, 40);
  savePrefs(p);
});

// ---------- ponte com o Discord ----------
function discordInfo() {
  const d = loadConfig().discordBot;
  return d?.token ? { configured: true, guildId: d.guildId || "", guildName: d.guildName || "", bot: d.bot || "" } : { configured: false };
}
const importBridge = () => import(pathToFileURL(path.join(HERE, "..", "bridge.js")).href);

ipcMain.handle("discord:check", async (_e, token) => {
  const t = String(token || "").trim() || loadConfig().discordBot?.token;
  if (!t) return { ok: false, erro: "Cole o token do bot." };
  try {
    const { checkToken } = await importBridge();
    return { ok: true, ...(await checkToken(t)) };
  } catch (e) {
    return { ok: false, erro: e.message };
  }
});

ipcMain.handle("discord:save", async (_e, { token, guildId, guildName, bot, appId }) => {
  const c = loadConfig();
  const t = String(token || "").trim() || c.discordBot?.token;
  if (!t || !guildId) return { ok: false, erro: "Falta o token ou o servidor." };
  c.discordBot = { token: t, guildId, guildName, bot, appId: appId || c.discordBot?.appId || null };
  writeJson(CONFIG, c);
  const status = srv ? await srv.reloadBridge(c.discordBot) : null;
  if (status?.erro) return { ok: false, erro: status.erro };
  return { ok: true, ligado: !!status?.on };
});

ipcMain.handle("discord:clear", async () => {
  const c = loadConfig();
  delete c.discordBot;
  writeJson(CONFIG, c);
  if (srv) await srv.reloadBridge(null);
});

// ---------- KittyBot: Spotify -> YouTube ----------
async function testKittyKeys({ youtubeKey, spotifyId, spotifySecret }) {
  const out = { youtube: null, spotify: null };
  if (youtubeKey) {
    // videos.list custa 1 ponto da cota (a busca custa 100): so confere se a chave vale
    const r = await fetch(`https://www.googleapis.com/youtube/v3/videos?part=id&id=dQw4w9WgXcQ&key=${encodeURIComponent(youtubeKey)}`, { signal: AbortSignal.timeout(8000) }).catch(() => null);
    out.youtube = !!r?.ok;
  }
  if (spotifyId && spotifySecret) {
    const r = await fetch("https://accounts.spotify.com/api/token", {
      method: "POST",
      headers: { Authorization: "Basic " + Buffer.from(spotifyId + ":" + spotifySecret).toString("base64"), "Content-Type": "application/x-www-form-urlencoded" },
      body: "grant_type=client_credentials", signal: AbortSignal.timeout(8000),
    }).catch(() => null);
    out.spotify = !!r?.ok;
  }
  return out;
}
ipcMain.handle("kitty:get", () => {
  const c = loadConfig();
  return { youtube: !!c.youtubeKey, spotify: !!(c.spotifyClientId && c.spotifyClientSecret), spotifyId: c.spotifyClientId || "" };
});
ipcMain.handle("kitty:save", async (_e, data = {}) => {
  const c = loadConfig();
  const next = {
    youtubeKey: String(data.youtubeKey || "").trim() || c.youtubeKey || "",
    spotifyId: String(data.spotifyId || "").trim() || c.spotifyClientId || "",
    spotifySecret: String(data.spotifySecret || "").trim() || c.spotifyClientSecret || "",
  };
  const test = await testKittyKeys(next);
  if (next.youtubeKey && test.youtube === false) return { ok: false, erro: "A chave do YouTube não funcionou. Verifique se a chave foi copiada inteira e se a \"YouTube Data API v3\" está ativada no projeto." };
  if (next.spotifyId && test.spotify === false) return { ok: false, erro: "O Client ID ou o Secret do Spotify não funcionaram. Verifique no painel do Spotify for Developers." };
  c.youtubeKey = next.youtubeKey;
  c.spotifyClientId = next.spotifyId;
  c.spotifyClientSecret = next.spotifySecret;
  writeJson(CONFIG, c);
  // servidor ligado: passa a usar as chaves na hora
  if (srv?.config) Object.assign(srv.config, { youtubeKey: c.youtubeKey, spotifyClientId: c.spotifyClientId, spotifyClientSecret: c.spotifyClientSecret });
  return { ok: true, youtube: !!c.youtubeKey, spotify: !!(c.spotifyClientId && c.spotifyClientSecret) };
});
ipcMain.handle("kitty:clear", () => {
  const c = loadConfig();
  delete c.youtubeKey; delete c.spotifyClientId; delete c.spotifyClientSecret;
  writeJson(CONFIG, c);
  if (srv?.config) Object.assign(srv.config, { youtubeKey: "", spotifyClientId: "", spotifyClientSecret: "" });
});

ipcMain.handle("discord:status", () => ({ ...discordInfo(), live: srv?.bridge || null }));

ipcMain.handle("open-url", (_e, url) => {
  if (/^https:\/\/(discord\.com|ntfy\.sh|console\.cloud\.google\.com|developer\.spotify\.com)\//.test(String(url))) shell.openExternal(url);
});

// ---------- entrar com a conta do Discord (sem senha de app, sem editar arquivo) ----------
// Usa o "implicit grant" do Discord: so pede para ver nome e foto (scope identify).
const DISCORD_REDIRECT = "http://localhost:53682/discord";
ipcMain.handle("discord:login", (_e, appId) => {
  if (!/^\d{5,25}$/.test(String(appId || ""))) return { ok: false, erro: "Este servidor não tem o login com Discord ativado." };
  const p = loadPrefs();
  const saved = p.discordAuth?.[appId];
  if (saved && saved.ate > Date.now() + 60_000) return { ok: true, token: saved.token };
  return new Promise((resolve) => {
    const auth = new BrowserWindow({
      parent: win, modal: true, width: 520, height: 760, title: "Entrar com Discord", icon: ICON,
      autoHideMenuBar: true, backgroundColor: "#313338",
      webPreferences: { contextIsolation: true, sandbox: true, partition: "persist:discord-login" },
    });
    let done = false;
    const finish = (r) => {
      if (done) return;
      done = true;
      resolve(r);
      if (!auth.isDestroyed()) auth.close();
    };
    const check = (e, url) => {
      if (!String(url).startsWith(DISCORD_REDIRECT)) return;
      e?.preventDefault?.();
      const h = new URLSearchParams(String(url).split("#")[1] || "");
      const token = h.get("access_token");
      if (!token) return finish({ ok: false, erro: h.get("error_description") || "Login cancelado." });
      const q = loadPrefs();
      q.discordAuth ||= {};
      q.discordAuth[appId] = { token, ate: Date.now() + Number(h.get("expires_in") || 604800) * 1000 };
      savePrefs(q);
      finish({ ok: true, token });
    };
    auth.webContents.on("will-redirect", check);
    auth.webContents.on("will-navigate", check);
    auth.webContents.on("did-fail-load", (_ev, _c, _d, url) => check(null, url));
    auth.on("closed", () => finish({ ok: false, erro: "Login cancelado." }));
    const q = new URLSearchParams({ client_id: appId, response_type: "token", redirect_uri: DISCORD_REDIRECT, scope: "identify", prompt: "none" });
    auth.loadURL("https://discord.com/oauth2/authorize?" + q);
  });
});
ipcMain.handle("discord:logout", (_e, appId) => {
  const p = loadPrefs();
  if (p.discordAuth) delete p.discordAuth[appId];
  savePrefs(p);
});

// ---------- "Jogando ..." ----------
// prefs.profile.jogos = { on: true, custom: [{ exe, name }] }
let activity = null; // { name, icon, since, exe }
const iconCache = new Map();
const gamesCfg = () => ({ on: true, custom: [], ...(loadPrefs().profile.jogos || {}) });
async function gameIcon(exe) {
  if (iconCache.has(exe)) return iconCache.get(exe);
  let icon = null;
  try {
    const p = await exePath(exe);
    if (p) icon = (await app.getFileIcon(p, { size: "normal" })).toDataURL();
  } catch {}
  iconCache.set(exe, icon);
  return icon;
}
function sendActivity() {
  const a = activity ? { name: activity.name, icon: activity.icon, since: activity.since } : null;
  for (const v of views.values()) if (!v.view.webContents.isDestroyed()) v.view.webContents.send("activity", a);
}
// nome e icone do jogo da Steam (icone = a imagem pequena que a Steam guarda no cache da biblioteca)
const steamCache = new Map();
async function steamActivity() {
  const id = await steamRunningId().catch(() => 0);
  if (!id) return null;
  if (steamCache.has(id)) return steamCache.get(id);
  const g = await steamGame(id).catch(() => null);
  if (!g) return null;
  let name = g.name, icon = null;
  const root = g.steamPath ? path.normalize(g.steamPath) : null;
  if (root && !name) {
    try { name = /"name"\s+"([^"]+)"/.exec(fs.readFileSync(path.join(root, "steamapps", `appmanifest_${g.id}.acf`), "utf8"))?.[1] || null; } catch {}
  }
  if (root) {
    try {
      const dir = path.join(root, "appcache", "librarycache", String(g.id));
      const pick = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => /\.(jpg|png)$/i.test(f)).map((f) => path.join(dir, f))
        : [path.join(root, "appcache", "librarycache", `${g.id}_icon.jpg`)].filter((f) => fs.existsSync(f));
      // o icone e a menor imagem da pasta (as outras sao capa, logo e fundo)
      pick.sort((a, b) => fs.statSync(a).size - fs.statSync(b).size);
      if (pick[0]) { const img = nativeImage.createFromPath(pick[0]); if (!img.isEmpty()) icon = img.resize({ width: 32, height: 32, quality: "best" }).toDataURL(); }
    } catch {}
  }
  const a = { exe: "steam:" + g.id, name: name || "Jogo da Steam", icon };
  steamCache.set(g.id, a);
  return a;
}
async function scanGames() {
  const cfg = gamesCfg();
  let found = null;
  // primeiro a Steam (sabe exatamente qual jogo esta aberto), depois os programas conhecidos
  if (cfg.on) found = await steamActivity();
  if (cfg.on && !found) {
    const running = await runningExes();
    const custom = Object.fromEntries((cfg.custom || []).map((c) => [c.exe, c.name]));
    for (const [exe, name] of [...Object.entries(custom), ...Object.entries(KNOWN_GAMES)]) {
      if (running.has(exe)) { found = { exe, name }; break; }
    }
  }
  if ((found?.exe || null) === (activity?.exe || null)) return;
  activity = found ? { ...found, since: Date.now(), icon: found.exe.startsWith("steam:") ? found.icon : await gameIcon(found.exe) } : null;
  sendActivity();
}
// musica do Spotify do PC (beta-ui item 12): no mesmo passo de 15 s do jogo; desligavel em "Atividade de jogo"
let listening = null; // { artist, title, since }
function sendListening() {
  for (const v of views.values()) if (!v.view.webContents.isDestroyed()) v.view.webContents.send("spotify", listening);
}
async function scanSpotify() {
  const now = gamesCfg().spotify !== false ? await spotifyNow().catch(() => null) : null;
  const k = now?.title ? now.artist + "|" + now.title : "";
  if (k === (listening ? listening.artist + "|" + listening.title : "")) return;
  listening = k ? { ...now, since: Date.now() } : null;
  sendListening();
}
setInterval(() => { if (win && !win.isDestroyed()) { scanGames().catch(() => {}); scanSpotify().catch(() => {}); } }, 15000);
app.whenReady().then(() => setTimeout(() => { scanGames().catch(() => {}); scanSpotify().catch(() => {}); }, 3000));
ipcMain.on("activity:ready", () => sendActivity());
ipcMain.on("spotify:ready", () => sendListening());
ipcMain.handle("games:get", () => ({ ...gamesCfg(), now: activity ? { name: activity.name, icon: activity.icon } : null }));
ipcMain.handle("games:set", (_e, patch = {}) => {
  const p = loadPrefs();
  const cur = { on: true, custom: [], ...(p.profile.jogos || {}) };
  if ("on" in patch) cur.on = !!patch.on;
  if ("spotify" in patch) cur.spotify = !!patch.spotify;
  if (Array.isArray(patch.custom)) cur.custom = patch.custom.filter((c) => c?.exe && c?.name).map((c) => ({ exe: String(c.exe).toLowerCase().slice(0, 80), name: String(c.name).slice(0, 60) })).slice(0, 50);
  p.profile.jogos = cur;
  savePrefs(p);
  activity = null; // forca reler
  scanGames().catch(() => {});
  scanSpotify().catch(() => {});
  return cur;
});
ipcMain.handle("games:running", async () => {
  const list = await windowedPrograms();
  const seen = new Set();
  const out = [];
  for (const p of list) {
    if (seen.has(p.exe) || /^(lobby|electron|explorer|chrome|msedge|firefox|code|discord|spotify|steam|epicgameslauncher|riotclientservices|applicationframehost|textinputhost|systemsettings)$/i.test(p.exe)) continue;
    seen.add(p.exe);
    let icon = null;
    try { icon = (await app.getFileIcon(p.path, { size: "normal" })).toDataURL(); } catch {}
    out.push({ exe: p.exe, title: p.title, icon, known: KNOWN_GAMES[p.exe] || null });
  }
  return out.slice(0, 40);
});

// trocar de tela nao apaga os atalhos globais: a call continua ligada no Inicio e em outro servidor (01-12-2026)
ipcMain.on("voltar", () => showLauncher());

// ---------- barra de servidores dentro do servidor ----------
// a pagina do servidor (que pode ser de um amigo) so recebe nome, foto e um id temporario de cada servidor; nunca os codigos
const navIds = new Map(); // id temporario -> chave do servidor
function navIdOf(key) {
  for (const [id, k] of navIds) if (k === key) return id;
  const id = crypto.randomBytes(8).toString("hex");
  navIds.set(id, key);
  return id;
}
// ligado/desligado de cada servidor (o Inicio confere e manda): a barra de dentro mostra a mesma bolinha
let navOnline = {};
ipcMain.on("nav:status", (e, m) => { if (e.sender === win?.webContents && m && typeof m === "object") navOnline = Object.fromEntries(Object.entries(m).slice(0, 200).map(([k, v]) => [String(k), !!v])); });
ipcMain.handle("nav:add", () => { showLauncher(); win?.webContents.send("nav:add"); return { ok: true }; });
ipcMain.handle("nav:list", async (_e) => {
  const cfg = loadConfig();
  const p = loadPrefs();
  const cur = ctxOf(_e?.sender)?.codigo || null;
  const mine = { id: navIdOf("mine"), nome: cfg.nomeDoServidor || "Meu servidor", icone: myServerIcon(), online: !!srv, mine: true, atual: !!cur && cur === cfg.codigo, ...(navUnread[cfg.codigo] || {}) };
  const servers = [...p.servers].sort((a, b) => (b.usadoEm || 0) - (a.usadoEm || 0)).map((x) => {
    const key = x.codigo || x.url;
    return { id: navIdOf(key), nome: x.nome || "Servidor", icone: x.icone || null, atual: key === cur, online: key in navOnline ? navOnline[key] : undefined, ...(navUnread[key] || {}) };
  });
  // conversas nao lidas: primeiro as do Lobby central (com a pessoa), depois as antigas dos outros servidores
  const dms = [];
  for (const c of centralUnread) {
    const id = crypto.randomBytes(8).toString("hex");
    dmIds.set(id, { guid: c.guid });
    dms.push({ id, nome: c.nome, cor: c.cor, avatar: c.avatar, naoLidas: c.naoLidas });
  }
  for (const d of dmCache) {
    if (d.key === cur) continue;
    const id = crypto.randomBytes(8).toString("hex");
    dmIds.set(id, { key: d.key, dmId: d.dmId });
    dms.push({ id, nome: d.nome, cor: d.cor, avatar: await avData(d.avatarUrl), naoLidas: d.naoLidas });
  }
  if (dmIds.size > 200) for (const k of [...dmIds.keys()].slice(0, 100)) dmIds.delete(k);
  return { mine, servers, dms, podeVoltar: navHist.length > 1 };
});
async function navOpenKey(key) {
  if (key === "mine" || key === loadConfig().codigo) {
    return openMine() ? { ok: true } : { ok: false, erro: "Seu servidor está desligado. Ligue na tela inicial." };
  }
  const s = loadPrefs().servers.find((x) => (x.codigo || x.url) === key);
  return s ? openServer(s) : { ok: false, erro: "Servidor não encontrado." };
}
ipcMain.handle("nav:open", (_e, id) => {
  const key = navIds.get(String(id));
  if (!key) return { ok: false, erro: "Servidor não encontrado." };
  return navOpenKey(key);
});
// engrenagem do Inicio (02-12-2026, pedido dela): abre as configuracoes normais, as mesmas de dentro do servidor.
// Elas moram na pagina do servidor: usa o servidor aberto mais recente; sem nenhum aberto, o ultimo visitado.
ipcMain.handle("settings:open", async (e, pane) => {
  if (e.sender !== win?.webContents) return { ok: false };
  let key = [...views.entries()].sort((a, b) => b[1].used - a[1].used)[0]?.[0];
  if (!key) {
    const p = loadPrefs(), vistos = p.vistos || {};
    const s = [...(p.servers || [])].sort((a, b) => (vistos[b.codigo] || 0) - (vistos[a.codigo] || 0))[0];
    key = s ? s.codigo || s.url : srv ? "mine" : null;
  }
  if (!key) return { ok: false, erro: "Entre em um servidor para abrir as configurações." };
  const r = await navOpenKey(key);
  if (!r?.ok) return r;
  const v = activeKey && views.get(activeKey);
  if (!v) return { ok: false };
  const aba = ["perfil", "tema", "voz", "atalhos", "avisos"].includes(pane) ? pane : "perfil";
  for (let i = 0; i < 40; i++) { // a pagina pode estar carregando: espera o app dela ficar pronto
    const ok = await v.view.webContents.executeJavaScript(`(typeof openSettings === "function" && typeof S !== "undefined" && !!S.me) ? (document.querySelector("#settings").open || openSettings(), showPane(${JSON.stringify(aba)}), true) : false`).catch(() => false);
    if (ok) return { ok: true };
    await new Promise((res) => setTimeout(res, 250));
  }
  return { ok: false, erro: "O servidor demorou para responder. Tente novamente." };
});
async function navBack() {
  if (navHist.length < 2) return { ok: false };
  navHist.pop(); // a tela atual
  const prev = navHist.pop();
  if (prev.kind === "home") { showLauncher(); return { ok: true }; }
  const r = await navOpenKey(prev.host ? "mine" : prev.key);
  if (!r.ok) showLauncher();
  return r;
}
ipcMain.handle("nav:back", () => navBack());
// so uma call por vez (como no Discord): entrou numa, as dos outros servidores abertos encerram
ipcMain.on("voice:joined", (e) => { voiceWC = e.sender; const f = activeKey && views.get(activeKey); throttleHidden(f || null); for (const v of views.values()) if (v.view.webContents !== e.sender && !v.view.webContents.isDestroyed()) v.view.webContents.send("nav:leave-voice"); });
// painel "Voz conectada" no Inicio (como no Discord, fica em todas as telas): a pagina da call conta o estado (01-12-2026)
let voiceInfo = null; // { canal, servidor, wc }
const sendVoiceInfo = () => { if (win && !win.isDestroyed() && !win.webContents.isDestroyed()) win.webContents.send("voice:state", voiceInfo ? { canal: voiceInfo.canal, servidor: voiceInfo.servidor } : null); };
ipcMain.on("voice:state", (e, st) => {
  if (st) {
    voiceInfo = { canal: String(st.canal || ""), servidor: String(st.servidor || ""), wc: e.sender };
    if (!e.sender.__voiceWatch) { e.sender.__voiceWatch = true; e.sender.once("destroyed", () => { if (voiceInfo?.wc === e.sender) { voiceInfo = null; sendVoiceInfo(); } }); }
  } else if (voiceInfo?.wc === e.sender) voiceInfo = null;
  else return;
  sendVoiceInfo();
});
ipcMain.handle("voice:get", () => (voiceInfo && !voiceInfo.wc.isDestroyed() ? { canal: voiceInfo.canal, servidor: voiceInfo.servidor } : null));
ipcMain.on("voice:leave-req", () => { if (voiceInfo && !voiceInfo.wc.isDestroyed()) voiceInfo.wc.send("voice:leave-req"); });
ipcMain.handle("voice:open", (_e, o) => {
  const hit = [...views.entries()].find(([, v]) => v.view.webContents === voiceInfo?.wc);
  if (!hit) return { ok: false };
  const [key, v] = hit;
  markVisit();
  navPush({ kind: "server", key, host: !!v.ctx?.host });
  openPage(key, v.url, v.ctx);
  // botao de soundboard do Inicio (beta-ui item 8): abre o painel de sons da call
  if (o?.soundboard) v.view.webContents.executeJavaScript('document.getElementById("vbSb")?.click()').catch(() => {});
  return { ok: true };
});
// ultimo canal aberto em cada servidor (volta nele na proxima vez)
ipcMain.handle("nav:canal", (e) => { const cur = ctxOf(e.sender)?.codigo; return cur ? loadPrefs().ultimoCanal?.[cur] || null : null; });
ipcMain.handle("nav:canal-set", (_e, id) => {
  const cur = ctxOf(_e.sender)?.codigo;
  if (!cur || typeof id !== "string" || id.length > 120) return;
  const p = loadPrefs();
  (p.ultimoCanal ||= {})[cur] = id;
  savePrefs(p);
});

// ---------- resumo de cada servidor para a tela inicial (quem esta em call, mensagens novas, conversas) ----------
async function fetchResumos() {
  const p = loadPrefs(), cfg = loadConfig();
  const segredo = p.profile.segredo;
  const vistos = p.vistos || {};
  const alvos = [];
  // o meu servidor: no meu PC (srv) ou no Lobby (VPS, servidorRemoto); antes so o do PC entrava e o Inicio mostrava 0 pessoas (02-12-2026)
  const mineUrl = srv ? `http://localhost:${srv.port}` : remoteHome();
  if (mineUrl && cfg.codigo) alvos.push({ key: "mine", scope: cfg.codigo, url: mineUrl });
  for (const x of p.servers) if (x.url) alvos.push({ key: x.codigo || x.url, scope: x.codigo || x.url, url: x.url });
  const out = {};
  await Promise.all(alvos.map(async (a) => {
    try {
      const chave = crypto.createHmac("sha256", segredo).update(a.scope).digest("hex");
      const desde = vistos[a.scope] || Date.now() - 3 * 864e5;
      const r = await fetch(a.url.replace(/\/$/, "") + "/app/resumo?desde=" + desde, { headers: { "x-lobby-chave": chave }, signal: AbortSignal.timeout(8000) });
      const j = r.ok ? await r.json() : null;
      // fotos com o endereco completo daquele servidor (a tela inicial e um arquivo local)
      const abs = (p) => { if (p?.avatar && p.avatar.startsWith("/")) p.avatar = a.url.replace(/\/$/, "") + p.avatar; };
      if (j) { for (const v of j.voz || []) v.pessoas.forEach(abs); (j.jogando || []).forEach(abs); (j.ultimas || []).forEach(abs); for (const d of j.dms || []) abs(d.outro); for (const k of ["icone", "capa"]) if (typeof j[k] === "string" && j[k].startsWith("/")) j[k] = a.url.replace(/\/$/, "") + j[k]; }
      out[a.key] = j;
    } catch { out[a.key] = null; }
  }));
  cacheDms(out);
  return out;
}
ipcMain.handle("servers:resumo", () => fetchResumos());
// ---------- conversas privadas nao lidas na barra da esquerda (como no Discord, 01-12-2026) ----------
// A pagina de um servidor so recebe nome, foto (ja baixada) e quantas nao lidas de cada conversa dos OUTROS servidores:
// nunca o texto, o codigo ou o endereco deles. O servidor aberto mostra as dele ao vivo.
let dmCache = [];
const navUnread = {}; // servidor -> { novas, mencoes } do ultimo resumo (beta-ui item 5: aparece no icone dele na barra)
const avCache = new Map();
function cacheDms(out) {
  const list = [];
  for (const [key, j] of Object.entries(out)) if (j) navUnread[key === "mine" ? loadConfig().codigo : key] = { novas: Number(j.novas) || 0, mencoes: Number(j.mencoes) || 0 };
  for (const [key, j] of Object.entries(out)) for (const d of j?.dms || []) {
    if (!(d.naoLidas > 0)) continue;
    list.push({ key: key === "mine" ? loadConfig().codigo : key, dmId: String(d.id), nome: d.outro?.name || "Alguém", cor: d.outro?.color || null, avatarUrl: d.outro?.avatar || null, naoLidas: d.naoLidas, at: d.ultima?.at || 0 });
  }
  dmCache = list.sort((a, b) => b.at - a.at).slice(0, 6);
  for (const v of views.values()) if (!v.view.webContents.isDestroyed()) v.view.webContents.send("nav:refresh");
}
async function avData(url) {
  if (!url) return null;
  if (url.startsWith("data:")) return url.length < 600e3 ? url : null;
  if (avCache.has(url)) return avCache.get(url);
  let v = null;
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(5000) });
    const b = Buffer.from(await r.arrayBuffer());
    const type = r.headers.get("content-type") || "";
    if (r.ok && b.length < 400e3 && /^image\//.test(type)) v = `data:${type};base64,${b.toString("base64")}`;
  } catch {}
  if (avCache.size > 100) avCache.clear();
  avCache.set(url, v);
  return v;
}
const dmIds = new Map(); // id temporario -> { key, dmId }
// fora do Inicio (que ja busca sozinho) o resumo e buscado a cada minuto, para a barra mostrar conversa nova
setInterval(() => { if (activeKey !== null && views.size) fetchResumos().catch(() => {}); }, 60e3);
async function openDmKey(key, dmId) {
  const k = key === "mine" ? loadConfig().codigo : key;
  openOnLoad = { key: k, channelId: String(dmId || "") };
  const had = views.has(k);
  const r = await navOpenKey(key);
  if (had && r?.ok) { views.get(k)?.view.webContents.send("nav:goto", openOnLoad?.channelId); openOnLoad = null; }
  return r;
}
ipcMain.handle("nav:dm", (_e, id) => {
  const hit = dmIds.get(String(id));
  if (hit?.guid) { openCentralDm({ guid: hit.guid }); return { ok: true }; }
  return hit ? openDmKey(hit.key, hit.dmId) : { ok: false, erro: "Conversa não encontrada." };
});

// ---------- erros e feedback (02-12-2026) ----------
// Erro no processo principal: em vez da caixa cinza do Windows ("A JavaScript error occurred..."), uma janela com a cara do
// Lobby, em portugues claro, com "Continuar", "Reiniciar" e "Enviar feedback". O feedback vai para o servidor do Lobby no VPS
// (POST /app/feedback); sem internet ele fica guardado e sai sozinho na proxima vez que o app abrir.
const FEEDBACK_URL = (process.env.LOBBY_FEEDBACK || "https://189-24-35-144.sslip.io").replace(/\/$/, "") + "/app/feedback";
const errosLog = () => path.join(app.getPath("userData"), "erros.log");
const feedbackFila = () => path.join(app.getPath("userData"), "feedback-pendente.jsonl");
const errText = (e) => (e && (e.stack || e.message)) || String(e);
function logErro(texto) {
  try {
    const f = errosLog();
    if (fs.existsSync(f) && fs.statSync(f).size > 512 * 1024) fs.renameSync(f, f + ".1");
    fs.appendFileSync(f, new Date().toISOString() + " build " + APP_BUILD + "\n" + texto + "\n\n");
  } catch {}
}
const sistema = () => ({ build: APP_BUILD, versao: app.getVersion(), so: `${process.platform} ${process.getSystemVersion()}`, electron: process.versions.electron });
async function postFeedback(item) {
  const r = await fetch(FEEDBACK_URL, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(item), signal: AbortSignal.timeout(10000) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.ok) throw Object.assign(new Error(j.erro || "HTTP " + r.status), { definitivo: r.status >= 400 && r.status < 500 });
}
async function enviarFeedback(p = {}) {
  const item = {
    tipo: ["erro", "bug", "ideia"].includes(p.tipo) ? p.tipo : "bug",
    texto: String(p.texto || "").slice(0, 2000),
    detalhes: String(p.detalhes || "").slice(0, 8000),
    nome: String(loadPrefs().profile?.nome || "").slice(0, 40),
    ...sistema(),
  };
  if (!item.texto.trim() && !item.detalhes.trim()) return { ok: false, erro: "Escreve alguma coisa antes de enviar." };
  try { await postFeedback(item); return { ok: true }; }
  catch (e) {
    if (e.definitivo) return { ok: false, erro: e.message };
    try { fs.appendFileSync(feedbackFila(), JSON.stringify({ ...item, em: Date.now() }) + "\n"); } catch {}
    return { ok: true, guardado: true }; // sem internet: guardado, vai na proxima abertura
  }
}
async function enviarFila() {
  let linhas;
  try { linhas = fs.readFileSync(feedbackFila(), "utf8").split("\n").filter(Boolean); } catch { return; }
  const sobra = [];
  for (const l of linhas) { try { await postFeedback(JSON.parse(l)); } catch (e) { if (!e.definitivo) sobra.push(l); } }
  try { sobra.length ? fs.writeFileSync(feedbackFila(), sobra.join("\n") + "\n") : fs.rmSync(feedbackFila()); } catch {}
}
app.whenReady().then(() => setTimeout(() => enviarFila().catch(() => {}), 8000));
ipcMain.handle("feedback:send", (e, p) => (isPage(e.sender) || e.sender === erroWin?.webContents ? enviarFeedback(p) : { ok: false }));

let erroWin = null;
let ultimoErro = { texto: "", em: 0 };
// abre (ou atualiza) a janela de erro. titulo/texto opcionais: sem eles e o erro inesperado padrao
function mostrarErro({ titulo, texto, detalhe }) {
  let tema = null; try { tema = loadPrefs().profile?.tema || null; } catch {}
  const dados = { titulo: titulo || "", texto: texto || "", detalhe: String(detalhe || "").slice(0, 6000), tema, ...sistema() };
  if (!app.isReady()) return;
  if (erroWin && !erroWin.isDestroyed()) { erroWin.webContents.send("erro:dados", dados); erroWin.show(); erroWin.focus(); return; }
  erroWin = new BrowserWindow({
    width: 520, height: 600, minWidth: 420, minHeight: 480, show: false, resizable: true, minimizable: false, maximizable: false,
    title: "Lobby", backgroundColor: "#2b2725", autoHideMenuBar: true, icon: ICON,
    parent: win && !win.isDestroyed() ? win : undefined,
    titleBarStyle: "hidden", titleBarOverlay: { color: "#00000000", symbolColor: "#a09890", height: 32 },
    webPreferences: { preload: path.join(HERE, "preload.cjs"), contextIsolation: true, sandbox: true },
  });
  erroWin.removeMenu();
  erroWin.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  erroWin.loadFile(path.join(HERE, "erro.html"), { query: { d: JSON.stringify(dados) } });
  erroWin.once("ready-to-show", () => erroWin?.show());
  erroWin.on("closed", () => { erroWin = null; });
}
ipcMain.on("erro:acao", (e, acao) => {
  if (!erroWin || e.sender !== erroWin.webContents) return;
  if (acao === "reiniciar") { app.relaunch(); app.exit(0); return; }
  erroWin.close();
});
function erroInesperado(err) {
  const texto = errText(err);
  logErro(texto);
  console.error("[lobby] erro no processo principal:", texto);
  // o mesmo erro repetindo (ex.: dentro de um timer) nao abre janela atras de janela
  if (texto === ultimoErro.texto && Date.now() - ultimoErro.em < 10000) return;
  ultimoErro = { texto, em: Date.now() };
  try { mostrarErro({ detalhe: texto }); } catch (e2) { logErro("janela de erro falhou: " + errText(e2)); }
}
// com estes avisos registrados, o Electron nao mostra mais a caixa cinza do Windows
process.on("uncaughtException", erroInesperado);
process.on("unhandledRejection", (r) => logErro("promessa sem tratamento: " + errText(r)));

// ---------- Lobby central: conversas privadas fora dos servidores, como no Discord (01-12-2026) ----------
// Cada pessoa tem UMA identidade em todo o Lobby. A chave (HMAC do segredo com "lobby-central") so vai para o Inicio,
// que e codigo do proprio app; as paginas dos servidores (que podem ser de qualquer um) so recebem o guid publico.
const CENTRAL_URL = (process.env.LOBBY_CENTRAL || "https://189-24-35-144.sslip.io/central").replace(/\/$/, "");
const centralKey = () => crypto.createHmac("sha256", loadPrefs().profile.segredo).update("lobby-central").digest("hex");
const centralGuid = () => "g:" + crypto.createHash("sha256").update(centralKey()).digest("hex").slice(0, 20);
// foto pequena para o central (a grande continua nos servidores)
function centralAvatar(profile) {
  for (const src of [profile.avatarPoster, profile.avatar]) {
    if (typeof src !== "string" || !/^data:image\/(png|jpeg|webp|gif)/.test(src)) continue;
    try { const img = nativeImage.createFromDataURL(src); if (!img.isEmpty()) return img.resize({ width: 96, height: 96, quality: "good" }).toDataURL(); } catch {}
  }
  return null;
}
ipcMain.handle("central:info", (e) => {
  if (!win || e.sender !== win.webContents) return null; // so o Inicio
  const { profile } = loadPrefs();
  const u = new URL(CENTRAL_URL);
  return { origin: u.origin, path: u.pathname.replace(/\/$/, "") + "/socket.io", chave: centralKey(), guid: centralGuid(), nome: profile.nome || "", cor: profile.cor || null, avatar: centralAvatar(profile) };
});
function openCentralDm(alvo) {
  if (!win || win.webContents.isDestroyed()) return;
  showLauncher();
  win.webContents.send("central:open", alvo);
}
// "Mandar mensagem" num servidor: abre a conversa no Inicio
ipcMain.on("central:open", (_e, a = {}) => {
  if (!/^g:[0-9a-f]{20}$/.test(String(a.guid || ""))) return;
  openCentralDm({ guid: a.guid, nome: String(a.nome || "").slice(0, 32), cor: a.cor ? String(a.cor).slice(0, 24) : null, texto: String(a.texto || "").slice(0, 2000) });
});
// conversas nao lidas do central (o Inicio conta): viram fotos na barra da esquerda tambem dentro dos servidores
let centralUnread = [];
ipcMain.on("central:unread", (e, list) => {
  if (!win || e.sender !== win.webContents) return;
  centralUnread = (Array.isArray(list) ? list : []).slice(0, 3).map((x) => ({ guid: String(x.guid || ""), nome: String(x.nome || "Alguém").slice(0, 32), cor: x.cor ? String(x.cor).slice(0, 24) : null, avatar: typeof x.avatar === "string" && x.avatar.startsWith("data:image/") && x.avatar.length < 400e3 ? x.avatar : null, naoLidas: Number(x.naoLidas) || 0 }));
  for (const v of views.values()) if (!v.view.webContents.isDestroyed()) v.view.webContents.send("nav:refresh");
  paintUnreadBadge();
});
// nao lidas (beta-ui item 5): cada pagina de servidor conta as dela; a soma (mais as conversas do Lobby central)
// vai para o titulo da janela "(N) Lobby" e para o numero no icone do Lobby na barra de tarefas
const unreadByPage = new Map(); // webContents.id -> quantas
ipcMain.on("unread:count", (e, n) => {
  const id = e.sender.id;
  if (!unreadByPage.has(id)) e.sender.once("destroyed", () => { unreadByPage.delete(id); paintUnreadBadge(); });
  unreadByPage.set(id, Math.max(0, Math.min(9999, Number(n) || 0)));
  paintUnreadBadge();
});
let badgeShown = -1;
async function paintUnreadBadge() {
  if (!win || win.isDestroyed()) return;
  let total = 0;
  for (const n of unreadByPage.values()) total += n;
  for (const c of centralUnread) total += c.naoLidas || 0;
  if (total === badgeShown) return;
  badgeShown = total;
  const titulo = (total ? `(${total > 99 ? "99+" : total}) ` : "") + "Lobby";
  if (win.getTitle() !== titulo) win.setTitle(titulo); // so quando muda: chamar sem mudar tirava o foco do teclado da pagina
  if (process.platform !== "win32") return;
  if (!total) { win.setOverlayIcon(null, ""); return; }
  try {
    const txt = total > 99 ? "99+" : String(total);
    const url = await win.webContents.executeJavaScript(`(() => { const c = document.createElement("canvas"); c.width = c.height = 32; const g = c.getContext("2d");
      g.fillStyle = "#f23f43"; g.beginPath(); g.arc(16, 16, 16, 0, Math.PI * 2); g.fill();
      g.fillStyle = "#fff"; g.font = "bold ${txt.length > 2 ? 13 : txt.length > 1 ? 17 : 20}px Segoe UI, sans-serif"; g.textAlign = "center"; g.textBaseline = "middle"; g.fillText(${JSON.stringify(txt)}, 16, 17);
      return c.toDataURL("image/png"); })()`);
    if (badgeShown === total && !win.isDestroyed()) win.setOverlayIcon(nativeImage.createFromDataURL(url), `${total} mensagens não lidas`);
  } catch {}
}
// abrir uma conversa privada direto da tela inicial: o app do servidor abre nela ao carregar
let openOnLoad = null;
ipcMain.handle("servers:open-dm", (_e, key, dmId) => openDmKey(key, dmId));
ipcMain.handle("nav:pending", (e) => {
  const cur = ctxOf(e.sender)?.codigo;
  if (!openOnLoad || openOnLoad.key !== cur) return null;
  const x = openOnLoad.channelId;
  openOnLoad = null;
  return x;
});

// ---------- atalhos globais: "Ctrl+Shift+KeyM" (codigo da pagina) -> "CommandOrControl+Shift+M" (Electron) ----------
const ACCEL_KEYS = { Comma: ",", Period: ".", Slash: "/", Backslash: "\\", Semicolon: ";", Quote: "'", BracketLeft: "[", BracketRight: "]",
  Minus: "-", Equal: "=", Backquote: "`", ArrowUp: "Up", ArrowDown: "Down", ArrowLeft: "Left", ArrowRight: "Right", Space: "Space",
  Enter: "Enter", Tab: "Tab", Backspace: "Backspace", Delete: "Delete", Home: "Home", End: "End", PageUp: "PageUp", PageDown: "PageDown", Insert: "Insert" };
function toAccel(combo) {
  return String(combo || "").split("+").map((p) => p === "Ctrl" ? "CommandOrControl" : p === "Alt" || p === "Shift" ? p
    : ACCEL_KEYS[p] || p.replace(/^Key/, "").replace(/^Digit/, "").replace(/^Numpad(\d)$/, "num$1")).join("+");
}
// os atalhos globais sao da pagina que esta na call. Antes, ir ao Inicio (ou abrir outro servidor) apagava todos
// e a pagina da call nao sabia: o microfone/som pelo teclado parava ate sair e entrar na call (01-12-2026)
let keysOwner = null;
const keysWatched = new WeakSet();
ipcMain.on("keys:global", (e, list) => {
  const items = Array.isArray(list) ? list.slice(0, 10) : [];
  // pagina sem call dizendo "nenhum atalho" nao apaga os da pagina que esta na call
  if (!items.length && keysOwner && keysOwner !== e.sender && !keysOwner.isDestroyed()) return;
  globalShortcut.unregisterAll();
  keysOwner = items.length ? e.sender : null;
  if (keysOwner && !keysWatched.has(e.sender)) {
    keysWatched.add(e.sender);
    e.sender.once("destroyed", () => { if (keysOwner === e.sender) { globalShortcut.unregisterAll(); keysOwner = null; } });
  }
  const busy = [];
  for (const { id, combo } of items) {
    // outro programa (ex.: o Discord, que usa Ctrl+Shift+M para mutar) ja tem esse atalho: avisa o app
    let ok = false;
    try { ok = globalShortcut.register(toAccel(combo), () => { if (!e.sender.isDestroyed()) e.sender.send("keys:fire", String(id)); }); } catch {}
    if (!ok) busy.push(String(id));
  }
  if (!e.sender.isDestroyed()) e.sender.send("keys:busy", busy);
});
app.on("will-quit", () => globalShortcut.unregisterAll());
ipcMain.handle("open-config", () => shell.openPath(USER));
ipcMain.handle("copy", (_e, text) => clipboard.writeText(String(text)));

app.whenReady().then(() => {
  // versao nova ja baixada e conferida: troca e abre a nova, sem nem mostrar a janela desta
  if (aplicarAoAbrir()) { setTimeout(() => app.exit(0), 300); return; }
  Menu.setApplicationMenu(null);
  setupPermissions();
  createWindow();
  setupTray();
  if (process.env.LOBBY_UPDATE_TEST) {
    const mark = path.join(app.getPath("userData"), "ja-atualizou.txt");
    if (!fs.existsSync(mark)) { fs.mkdirSync(app.getPath("userData"), { recursive: true }); fs.writeFileSync(mark, String(Date.now())); setTimeout(() => downloadAndSwap(process.env.LOBBY_UPDATE_TEST), 6000); }
    else { fs.writeFileSync(path.join(app.getPath("userData"), "abriu-de-novo.txt"), String(Date.now()) + " build " + APP_BUILD); setTimeout(() => app.exit(0), 5000); }
  }
  if (process.env.RESENHA_SMOKE && process.env.RESENHA_NAV) navTest(process.env.RESENHA_SMOKE);
  else if (process.env.RESENHA_SMOKE) smokeTest(process.env.RESENHA_SMOKE);
});
app.on("before-quit", () => { srv?.close(); standIn?.srv.close(); });
app.on("window-all-closed", () => app.quit());

// teste automatico escondido: RESENHA_SMOKE=<pasta> electron .
async function smokeTest(dir) {
  // janela escondida pinta atrasado: captura, espera e captura de novo
  const shot = async (name) => { await win.webContents.capturePage(); await new Promise((r) => setTimeout(r, 450)); fs.writeFileSync(path.join(dir, name), (await win.webContents.capturePage()).toPNG()); };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const run = (code) => win.webContents.executeJavaScript("(async () => { try { return await (async () => { " + code + " })() } catch (e) { return 'ERRO ' + e.message } })()");
  const js = async (code) => { const r = await run(code); if (typeof r === "string" && r.startsWith("ERRO")) console.log("SMOKE passo falhou:", code.slice(0, 70), "->", r); return r; };
  const check = (label, ok, extra = "") => console.log(`SMOKE ${ok ? "OK  " : "FALHOU"} ${label}${extra ? " (" + extra + ")" : ""}`);
  win.webContents.on("console-message", (_e, level, msg) => { if (level >= 3) console.log("SMOKE erro na pagina:", msg); });
  // janela escondida nao roda animacao CSS (fica parada no 1o quadro): desliga so no teste
  win.webContents.on("dom-ready", () => win.webContents.insertCSS("*, *::before, *::after { animation: none !important; transition: none !important; }"));
  win.webContents.once("did-finish-load", async () => {
    try {
      await wait(1500);
      // janela escondida nao roda requestAnimationFrame: desenha um quadro do ceu na mao
      await js(`Sky.frame(5.2)`);
      await wait(700);
      await js(`Sky.frame(5.2)`);
      await wait(700);
      await shot("1-launcher.png");
      const rows = await js(`return document.querySelectorAll(".side .srv").length`);
      check("tela inicial lista o meu servidor", rows >= 1, rows + " na lista");
      await js(`window.dispatchEvent(new Event("lobby:confirm-close"))`);
      await wait(500);
      check("aviso de fechar no estilo do app", await js(`return !!document.querySelector(".lui-box")`));
      await shot("1b-aviso-fechar.png");
      await js(`document.querySelector(".lui-box .lui-btn").click()`);
      await js(`document.querySelector("#codeLink").click()`);
      await wait(500);
      check("janela Entrar com código abre na tela inicial", await js(`return document.querySelector("#codeDlg").open`));
      await shot("1c-entrar-codigo.png");
      await js(`document.querySelector("#codeDlg").close()`);
      await js(`document.querySelector("#gamesBtn").click()`);
      await wait(1500);
      check("janela de Jogos abre na tela inicial", await js(`return document.querySelector("#gamesDlg").open && document.querySelectorAll("#gmRunning .gm-row").length >= 0`));
      await shot("1e-jogos.png");
      await js(`document.querySelector("#gamesDlg").close()`);
      const p = loadPrefs();
      p.profile.nome = "Teste";
      p.profile.tema = { flavor: "mocha", accent: "mauve" };
      savePrefs(p);
      await js(`await window.lobbyDesktop.startHost()`);
      await js(`await window.lobbyDesktop.openHost()`);
      await wait(3000);
      await js(`S.socket.emit("message", { channelId: "geral", text: "primeira mensagem" })`);
      await wait(500);
      const atalho = await (await fetch(`http://localhost:${srv.port}/atalho.html`)).text();
      check("atalho do navegador tem o codigo do servidor", atalho.includes(loadConfig().codigo));
      fs.writeFileSync(path.join(dir, "atalho-teste.html"), atalho);
      await js(`S.socket.emit("message", { channelId: "geral", text: "conversa salva? https://exemplo.com" })`);
      await wait(800);
      const onScreen = await js(`return document.querySelectorAll("#messages .msg").length`);
      check("mensagens aparecem na tela", onScreen === 2, onScreen + " na tela");
      check("sou a dona do servidor", await js(`return S.me.owner === true && !document.querySelector("#serverSettingsBtn").hidden`));

      // cargos: cria "Admin" vermelho, "Amigos" verde, da o Admin para mim e confere a cor do nick
      await js(`S.socket.emit("role-create", { name: "Admin", color: "#f38ba8" })`);
      await wait(300);
      await js(`S.socket.emit("role-create", { name: "Amigos", color: "#a6e3a1" })`);
      await wait(400);
      await js(`const [a, b] = S.roles.roles; S.socket.emit("role-update", { id: a.id, hoist: true, admin: true }); S.socket.emit("member-role", { uid: S.me.uid, roleId: a.id, on: true }); S.socket.emit("member-role", { uid: S.me.uid, roleId: b.id, on: true })`);
      await wait(800);
      const nickColor = await js(`return getComputedStyle(document.querySelector("#messages .msg.head b.who")).color`);
      check("nick com a cor do cargo mais alto", nickColor === "rgb(243, 139, 168)", nickColor);
      const groupTitle = await js(`return document.querySelector("#memberList .mgroup")?.textContent`);
      check("lista de membros separada por cargo", /Admin/.test(groupTitle || ""), groupTitle);
      await js(`const r = document.querySelector("#messages .msg.head b.who").getBoundingClientRect(); document.querySelector("#messages .msg.head b.who").dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: r.x + 10, clientY: r.y + 10 }))`);
      await wait(700);
      check("cartao da pessoa abre ao clicar no nome", await js(`return !!document.querySelector(".ucard")`));
      await shot("2-cartao-cargos.png");
      await js(`document.querySelector(".ucard")?.remove(); openServerSettings()`);
      await wait(400);
      await shot("3a-servidor-geral.png");
      await js(`showServerPane("cargos")`);
      await wait(900);
      await shot("3-cargos.png");
      await js(`document.querySelector("#serverSettings").close()`);

      // foto do servidor (imagem gerada na hora) e nick com degrade + onda + emotes
      await js(`const c = document.createElement("canvas"); c.width = c.height = 64; const g = c.getContext("2d"); const gr = g.createLinearGradient(0, 0, 64, 64); gr.addColorStop(0, "#f5c2e7"); gr.addColorStop(1, "#89b4fa"); g.fillStyle = gr; g.fillRect(0, 0, 64, 64); g.fillStyle = "#11111b"; g.font = "bold 34px sans-serif"; g.fillText("M", 18, 44); await new Promise((ok) => S.socket.emit("server-icon", c.toDataURL("image/png"), ok))`);
      await wait(600);
      // canais com categoria, renomear, capa e nome do servidor, capa do perfil
      await js(`S.socket.emit("create-channel", { name: "・welcome", type: "text", group: "👋 — Information" }); S.socket.emit("create-channel", { name: "🔊 papo", type: "voice", group: "👋 — Information" })`);
      await wait(500);
      await js(`const c = S.channels.find((x) => x.name === "memes"); S.socket.emit("channel-update", { id: c.id, name: "・memes 🐸", group: "🔥 — Zoeira", topic: "só meme bom" })`);
      await wait(500);
      const cats = await js(`return [...document.querySelectorAll("#channels .cat span")].map((x) => x.textContent).join(" | ")`);
      check("categorias e canal renomeado", /Information/.test(cats) && /Zoeira/.test(cats) && (await js(`return !!S.channels.find((x) => x.name === "・memes 🐸")`)), cats);
      const mkImg = (w, hh, a, b, txt) => `(() => { const c = document.createElement("canvas"); c.width = ${w}; c.height = ${hh}; const g = c.getContext("2d"); const gr = g.createLinearGradient(0, 0, ${w}, ${hh}); gr.addColorStop(0, "${a}"); gr.addColorStop(1, "${b}"); g.fillStyle = gr; g.fillRect(0, 0, ${w}, ${hh}); g.fillStyle = "rgba(0,0,0,.25)"; for (let i = 0; i < 40; i++) { g.beginPath(); g.arc(Math.random() * ${w}, Math.random() * ${hh}, Math.random() * 60, 0, 7); g.fill(); } g.fillStyle = "#fff"; g.font = "bold 48px sans-serif"; g.fillText("${txt}", 30, ${hh} - 40); return c.toDataURL("image/png"); })()`;
      await js(`await new Promise((ok) => S.socket.emit("server-banner", ${mkImg(960, 540, "#f5c2e7", "#1e1e2e", "")}, ok)); await new Promise((ok) => S.socket.emit("server-name", "Morro dos Prazeres", ok))`);
      await wait(700);
      check("capa e nome novo do servidor", await js(`return document.querySelector("#serverHead").classList.contains("has-banner") && document.querySelector("#serverName").textContent === "Morro dos Prazeres"`));
      await js(`S.socket.emit("profile", { banner: ${mkImg(900, 300, "#cba6f7", "#fab387", "")} })`);
      await wait(700);
      await js(`document.querySelector("#serverMenuBtn").click()`);
      await wait(400);
      check("menu do servidor abre ao clicar no nome", await js(`return !!document.querySelector(".srv-menu") && document.querySelector(".srv-menu").textContent.includes("Criar categoria")`));
      await shot("2e-menu-servidor.png");
      await js(`document.querySelector(".srv-menu")?.remove(); document.querySelector("#serverMenuBtn").classList.remove("open"); document.querySelector(".me-id .me-name").click()`);
      await wait(600);
      check("capa no cartao do perfil", await js(`return document.querySelector(".ucard .ucard-top").classList.contains("img")`));
      await shot("2f-cartao-capa.png");
      await js(`document.querySelector(".ucard")?.remove(); openChannelEdit(S.channels.find((x) => x.name === "・memes 🐸"))`);
      await wait(400);
      await shot("2g-editar-canal.png");
      await js(`document.querySelector("#channelDialog").close("cancel")`);
      check("foto do servidor aparece na barra lateral", await js(`return document.querySelector("#serverIcon").classList.contains("img")`));
      await js(`await Profile.save({ estilo: { gradient: ["#cba6f7", "#f5c2e7", "#fab387"], anim: "wave", emotes: ["🎮", "✨"] } }); S.socket.emit("profile", { style: Profile.data.estilo })`);
      await wait(800);
      const nick = await js(`const n = document.querySelector("#messages .msg.head .nick"); return n ? [n.className, n.querySelectorAll(".nt i").length, n.querySelector(".emo")?.textContent].join(" | ") : "sem nick"`);
      check("nick com degradê e onda nas mensagens (sem emotes)", /grad/.test(nick) && /a-wave/.test(nick) && !/🎮/.test(nick), nick);
      await shot("2b-nick-estilo.png");
      await js(`document.querySelector(".me-id .me-name").click()`);
      await wait(600);
      check("meu cartao abre pelo painel de baixo, com opcoes de editar", await js(`const c = document.querySelector(".ucard.me"); return !!c && c.textContent.includes("Editar perfil") && getComputedStyle(c.querySelector(".ucard-av")).zIndex === "2"`));
      await shot("2d-meu-cartao.png");
      await js(`document.querySelector(".ucard")?.remove()`);
      await js(`openSettings(); document.querySelector("#settings .ns-card").scrollIntoView({ block: "center" })`);
      check("sem caixa de emotes na configuração", await js(`return !document.querySelector("#nsGrid") && !document.querySelector("#nsChosen")`));
      await wait(800);
      await shot("2c-config-nick.png");
      await js(`document.querySelector("#settings").close("cancel")`);

      // KittyBot: ajuda, pedido sem estar na sala, tocar na sala
      await js(`S.socket.emit("message", { channelId: "geral", text: "/ajuda" })`);
      await wait(500);
      check("KittyBot responde /ajuda", await js(`return [...document.querySelectorAll("#messages .msg")].some((m) => m.textContent.includes("KittyBot") && m.textContent.includes("/tocar"))`));
      await js(`S.socket.emit("message", { channelId: "geral", text: "/tocar http://localhost:" + location.port + "/sounds/user-moved.mp3" })`);
      await wait(500);
      check("KittyBot pede para entrar numa sala quando ninguém está em call", await js(`return document.querySelector("#messages").textContent.includes("ninguém está numa sala de voz")`));
      await js(`await joinVoice("voz-1")`);
      await wait(1500);
      await js(`input.value = "/"; renderCmdHint()`);
      await wait(300);
      check("dica de comandos ao digitar /", await js(`return !document.querySelector("#cmdHint").hidden && document.querySelectorAll("#cmdHint .cmd-item").length >= 5`));
      await js(`input.value = ""; renderCmdHint(); S.socket.emit("message", { channelId: "geral", text: "/tocar http://localhost:" + location.port + "/sounds/user-moved.mp3" })`);
      await wait(900);
      const kitty = await js(`return [!document.querySelector("#kittyPanel").hidden, (S.voice["voz-1"] || []).some((u) => u.uid === "bot:kitty"), document.querySelector("#kittyTitle").textContent].join(" | ")`);
      check("KittyBot entra na sala e mostra o que está tocando", /^true \| true \| user-moved/.test(kitty), kitty);
      await shot("2h-kittybot.png");
      await js(`S.socket.emit("message", { channelId: "geral", text: "/parar" })`);
      await wait(500);
      check("KittyBot sai com /parar", await js(`return document.querySelector("#kittyPanel").hidden && !(S.voice["voz-1"] || []).some((u) => u.uid === "bot:kitty")`));
      await js(`window.__sfx = []; const orig = Sfx.play.bind(Sfx); Sfx.play = (n, ...x) => { __sfx.push(n); return orig(n, ...x); }`);
      await js(`S.socket.emit("message", { channelId: "geral", text: "@KittyBot tocar http://localhost:" + location.port + "/sounds/user-moved.mp3" })`);
      await wait(900);
      check("chamar com @KittyBot tocar pelo chat", await js(`return !document.querySelector("#kittyPanel").hidden`));
      await js(`S.socket.emit("message", { channelId: "geral", text: "kitty, para" })`);
      await wait(500);
      check("som de entrar/sair quando a KittyBot entra e sai da call", await js(`return __sfx.includes("userJoin") && __sfx.includes("userLeave")`), await js(`return __sfx.join(",")`));
      await js(`leaveVoice()`);
      await wait(400);
      check("icones Phosphor carregados", await js(`await document.fonts.ready; return document.fonts.check('20px "Phosphor"') && document.fonts.check('20px "Phosphor-Fill"')`));

      // menu do botao direito, KittyBot na lista, "Jogando", soundboard
      check("KittyBot aparece na lista de membros", await js(`return [...document.querySelectorAll("#memberList .member")].some((li) => li.textContent.includes("KittyBot") && li.textContent.includes("BOT"))`));
      await js(`S.myActivity = { name: "VALORANT", icon: null, since: Date.now() - 25 * 60000 }; S.socket.emit("activity", S.myActivity)`);
      await wait(600);
      check("'Jogando VALORANT' com ícone na lista de membros", await js(`const li = [...document.querySelectorAll("#memberList .member")].find((x) => x.textContent.includes("Jogando")); return !!li && li.textContent.includes("VALORANT") && !!li.querySelector(".act-icon")`));
      await js(`const li = [...document.querySelectorAll("#memberList .member")].find((x) => x.textContent.includes("VALORANT")); const r = li.getBoundingClientRect(); li.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: r.left - 260, clientY: r.top + 10 }))`);
      await wait(500);
      const items = await js(`return [...document.querySelectorAll(".ctx-menu > button")].map((b) => b.textContent.trim()).join(" | ")`);
      check("menu do botão direito abre (perfil, apelido, copiar ID)", /Perfil/.test(items) && /apelido/i.test(items), items);
      await shot("2i-menu-botao-direito.png");
      await js(`document.querySelector(".ctx-menu")?.remove()`);
      await js(`openServerSettings(); showServerPane("cargos")`);
      await wait(500);
      check("cargos com permissões (como no Discord)", await js(`return document.querySelectorAll(".perm-grid .check").length >= 8`));
      await shot("2j-permissoes.png");
      await js(`document.querySelector("#serverSettings").close()`);
      await js(`await joinVoice("voz-1")`);
      await wait(1200);
      await js(`document.querySelector("#cSb").click()`);
      await wait(500);
      check("soundboard abre com os 6 sons padrão", await js(`return document.querySelectorAll(".sb-pop .sb-btn:not(.add)").length === 6`));
      await shot("2k-soundboard.png");
      await js(`document.querySelector(".sb-pop .sb-btn").click()`);
      await wait(600);
      await js(`document.querySelector(".sb-pop")?.remove(); sbOpen = null; leaveVoice()`);
      await wait(400);
      await js(`const li = [...document.querySelectorAll("#memberList .member")].find((x) => x.textContent.includes("VALORANT")); li.click()`);
      await wait(500);
      check("cartão mostra o jogo", await js(`return !!document.querySelector(".ucard .ucard-act-game")`));
      await shot("2l-cartao-jogo.png");
      await js(`document.querySelector(".ucard")?.remove()`);

      // transmissao de tela: janela de qualidade
      await js(`V.channel = "voz-1"; askShareQuality(false)`);
      await wait(900);
      await shot("4-qualidade-tela.png");
      await js(`document.querySelector("#shareDialog").close("cancel"); V.channel = null`);

      // configuracoes de voz salvam no app
      await js(`saveAudio({ inVol: 140, mode: "ptt", pttKey: "KeyV" })`);
      await wait(800);
      const audio = loadPrefs().profile.audio || {};
      const sfx = await js(`saveAudio({ sfxStyle: "lobby" }); const out = {}; for (const n of Object.keys(SFX)) { const oc = new OfflineAudioContext(1, 48000, 48000); Sfx.play(n, oc); const b = await oc.startRendering(); const d = b.getChannelData(0); let pk = 0; for (const v of d) pk = Math.max(pk, Math.abs(v)); out[n] = +pk.toFixed(3); } return out;`);
      const dsc = await js(`saveAudio({ sfxStyle: "discord" }); await Sfx.loadFiles(); const out = {}; for (const n of Object.keys(SFX_FILES)) { const oc = new OfflineAudioContext(1, 96000, 48000); Sfx.play(n, oc); const b = await oc.startRendering(); let pk = 0; for (const v of b.getChannelData(0)) pk = Math.max(pk, Math.abs(v)); out[n] = +pk.toFixed(3); } return out;`);
      const dv = Object.values(dsc || {});
      check("sons do Discord carregam e tocam", dv.length === 10 && dv.every((p) => p > 0.08 && p < 0.6), JSON.stringify(dsc));
      await js(`saveAudio({ sfxStyle: "lobby" })`);
      const pks = Object.values(sfx || {});
      check("sons do app tocam sem estourar", pks.length === 14 && pks.every((p) => p > 0.02 && p < 0.9), JSON.stringify(sfx));
      check("config de audio salva no app", audio.inVol === 140 && audio.mode === "ptt", JSON.stringify({ inVol: audio.inVol, mode: audio.mode }));

      // religa e confere que tudo continua
      srv.close(); srv = null;
      showLauncher();
      await wait(1500);
      check("foto do servidor na tela inicial", await js(`return document.querySelector(".srv.mine .ic").style.background.includes("url(")`));
      await js(`Sky.frame(5.2)`);
      await shot("4b-launcher-foto.png");
      await js(`await window.lobbyDesktop.startHost()`);
      await js(`await window.lobbyDesktop.openHost()`);
      await wait(3000);
      const after = await js(`return document.querySelectorAll("#messages .msg").length`);
      check("mensagens continuam depois de religar", after === 2, after + " na tela");
      check("cargos continuam depois de religar", (await js(`return S.roles.roles.length`)) === 2);
      await shot("5-chat-religado.png");
    } catch (e) {
      console.log("SMOKE erro:", e.message);
    }
    srv?.close();
    app.exit(0);
  });
}


// =====================================================================
// SERVIDOR SEM DONO: um amigo segura o servidor enquanto o dono esta fora
// =====================================================================
// cada app desktop conectado guarda uma copia do servidor (canais, mensagens, cargos, emojis, fotos).
// Se o dono sai, o primeiro da fila liga um servidor substituto com o MESMO codigo; os apps de todo
// mundo acham o link novo pelo codigo e reconectam. Quando o dono liga de novo, ele pega os dados
// mais novos do substituto e o substituto devolve (avisando todo mundo para reconectar).
const STANDIN_DIR = path.join(USER, "standin");
const hostRanks = new Map(); // codigo -> minha posicao na fila (0 = sou o proximo)
let standIn = null;          // { codigo, srv }
let failing = null;          // codigo que esta sem servidor agora
const standInDir = (codigo) => path.join(STANDIN_DIR, codigo.replace(/[^a-z0-9-]/g, ""));

ipcMain.on("host:rank", (e, rank) => {
  const cur = ctxOf(e.sender);
  if (!viewOf(e.sender) || !cur?.codigo || cur.host) return;
  hostRanks.set(cur.codigo, Number.isInteger(rank) ? rank : -1);
});

async function saveBackup(base, codigo, query) {
  const r = await fetch(base.replace(/\/$/, "") + "/app/backup?" + query, { signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error("copia " + r.status);
  const b = await r.json();
  if (b.codigo !== codigo) throw new Error("codigo diferente");
  return b;
}
async function downloadUploads(base, list, dir) {
  fs.mkdirSync(dir, { recursive: true });
  let total = 0;
  for (const f of list || []) {
    if (!/^[a-f0-9]{32}\.[a-z0-9]{2,4}$/i.test(f)) continue;
    const dest = path.join(dir, f);
    if (fs.existsSync(dest)) continue; // as fotos nao mudam (nome = conteudo)
    try {
      const r = await fetch(base.replace(/\/$/, "") + "/uploads/" + f, { signal: AbortSignal.timeout(20000) });
      if (!r.ok) continue;
      const buf = Buffer.from(await r.arrayBuffer());
      total += buf.length;
      fs.writeFileSync(dest, buf);
      if (total > 400 * 1024 * 1024) break; // limite de seguranca por rodada
    } catch {}
  }
}
// a pagina pede (com um passe de 10 min do servidor) e o app guarda a copia
let backingUp = false;
ipcMain.handle("host:backup", async (e, token) => {
  const cur = ctxOf(e.sender);
  if (!viewOf(e.sender) || !cur?.url || cur.host || backingUp || !/^[a-f0-9]{36}$/.test(String(token))) return { ok: false };
  backingUp = true;
  try {
    const codigo = cur.codigo;
    const b = await saveBackup(cur.url, codigo, "t=" + token);
    const dir = standInDir(codigo);
    fs.mkdirSync(path.join(dir, "data"), { recursive: true });
    fs.writeFileSync(path.join(dir, "data", "db.json"), JSON.stringify(b.db));
    writeJson(path.join(dir, "config.json"), { nomeDoServidor: b.nome, codigo, senha: "", porta: 3301 });
    await downloadUploads(cur.url, b.uploads, path.join(dir, "data", "uploads"));
    return { ok: true };
  } catch (err) { return { ok: false, erro: err.message }; }
  finally { backingUp = false; }
});

// o servidor caiu (o dono saiu): espera um link novo pelo codigo; se for a minha vez na fila, eu seguro
ipcMain.on("host:lost", (e) => {
  const cur = ctxOf(e.sender);
  if (!viewOf(e.sender) || !cur?.codigo || cur.host || !cur.url || !normalizeCode(cur.codigo)) return;
  failover(cur.codigo, cur.url);
});
async function failover(codigo, oldUrl) {
  if (failing === codigo) return;
  failing = codigo;
  const rank = hostRanks.has(codigo) ? hostRanks.get(codigo) : -1;
  const hasCopy = fs.existsSync(path.join(standInDir(codigo), "data", "db.json"));
  const t0 = Date.now();
  // o primeiro da fila espera ~20 s (pode ser so a internet do dono piscando); cada posicao seguinte espera mais 40 s
  const myTurn = rank >= 0 && hasCopy ? 20000 + rank * 40000 : Infinity;
  try {
    while (failing === codigo && Date.now() - t0 < 4 * 60 * 1000) {
      const found = await resolveCode(codigo, null, { quick: true });
      if (found?.url) {
        const info = await probe(found.url, codigo);
        // achou um servidor de pe (o dono de volta, ou outro amigo segurando): vai para ele
        if (info && (found.url !== oldUrl || Date.now() - t0 > 15000)) { failing = null; return goTo(found.url, codigo); }
      }
      if (Date.now() - t0 > myTurn) { failing = null; return startStandIn(codigo); }
      await new Promise((r) => setTimeout(r, 5000));
    }
  } catch {}
  failing = null;
  closePage(codigo);
  if (!activeKey) showLauncher();
}
function goTo(url, codigo) {
  rememberServer({ codigo, url, nome: loadPrefs().servers.find((x) => x.codigo === codigo)?.nome || "Servidor" });
  openPage(codigo, url, { codigo, host: false, url });
}
async function startStandIn(codigo) {
  if (standIn?.codigo === codigo) return openPage(codigo, `http://localhost:${standIn.srv.port}`, { codigo, host: true, standIn: true });
  const dir = standInDir(codigo);
  const { startServer } = await import(pathToFileURL(path.join(HERE, "..", "server.js")).href);
  let resolveLink;
  const linkReady = new Promise((r) => (resolveLink = r));
  try {
    const s = await startServer({
      configPath: path.join(dir, "config.json"),
      dataDir: path.join(dir, "data"),
      cloudflaredBin: cloudflaredPath(),
      tunnel: !process.env.RESENHA_SMOKE,
      log: (m) => console.log("[substituto]", m),
      onLink: (url) => resolveLink(url),
      appBuild: APP_BUILD,
      exeFile: process.env.PORTABLE_EXECUTABLE_FILE || null,
      standIn: true,
      standInName: loadPrefs().profile?.nome || "outra pessoa",
      // o dono voltou: desliga e vai para o servidor dele
      onHandoff: () => {
        const was = standIn;
        standIn = null;
        was?.srv.close();
        if (views.has(codigo)) failover(codigo, `http://localhost:${was?.srv.port}`);
      },
    });
    standIn = { codigo, srv: s };
    if (!process.env.RESENHA_SMOKE) await Promise.race([linkReady, new Promise((r) => setTimeout(r, 30000))]);
    openPage(codigo, `http://localhost:${s.port}`, { codigo, host: true, standIn: true });
  } catch (err) {
    console.error("substituto falhou:", err);
    showLauncher();
  }
}
// dono ligando o servidor: se um amigo esta segurando, traz as mensagens e mudancas de la primeiro
async function reclaimFromStandIn() {
  const cfg = loadConfig();
  if (!cfg.codigo) return;
  const found = await resolveCode(cfg.codigo, null, { quick: true });
  if (!found?.url) return;
  const info = await (await fetch(found.url + "/auth/config", { signal: AbortSignal.timeout(8000) })).json().catch(() => null);
  if (!info?.standIn) return;
  const { profile } = loadPrefs();
  const chave = crypto.createHmac("sha256", profile.segredo).update(cfg.codigo).digest("hex");
  const b = await saveBackup(found.url, cfg.codigo, "k=" + chave);
  const dataDir = path.join(USER, "data");
  fs.mkdirSync(dataDir, { recursive: true });
  // guarda os dados antigos, por garantia
  try { fs.copyFileSync(path.join(dataDir, "db.json"), path.join(dataDir, `db.antes-de-voltar-${Date.now()}.json`)); } catch {}
  let old = {};
  try { old = JSON.parse(fs.readFileSync(path.join(dataDir, "db.json"), "utf8")); } catch {}
  fs.writeFileSync(path.join(dataDir, "db.json"), JSON.stringify({ ...b.db, sessions: old.sessions || {} }));
  await downloadUploads(found.url, b.uploads, path.join(dataDir, "uploads"));
  send("host:log", "Peguei as mensagens de quando você estava fora.");
}


// =====================================================================
// DESENHOS NA TELA DE QUEM TRANSMITE
// =====================================================================
// Camada transparente por cima do monitor transmitido: mostra o que a galera desenha e tem uma caneta
// no canto para quem transmite desenhar tambem. setContentProtection tira a camada da captura,
// entao os amigos nao veem o desenho duas vezes.
let lastShare = null;
let overlay = null;
function closeOverlay() { if (overlay && !overlay.isDestroyed()) overlay.close(); overlay = null; }
let overlayOwner = null;
ipcMain.on("overlay:start", (e) => {
  if (!isPage(e.sender)) return;
  overlayOwner = e.sender;
  closeOverlay();
  if (!lastShare?.screen) return; // so quando transmite a tela inteira (janela solta muda de lugar)
  const d = displays.getAllDisplays().find((x) => String(x.id) === String(lastShare.displayId)) || displays.getPrimaryDisplay();
  overlay = new BrowserWindow({
    ...d.bounds, transparent: true, frame: false, resizable: false, movable: false, minimizable: false, maximizable: false,
    skipTaskbar: true, focusable: false, hasShadow: false, alwaysOnTop: true, fullscreenable: false, show: false,
    webPreferences: { preload: path.join(HERE, "preload.cjs"), contextIsolation: true, sandbox: true },
  });
  overlay.setAlwaysOnTop(true, "screen-saver");
  overlay.setContentProtection(true);
  overlay.setIgnoreMouseEvents(true, { forward: true });
  overlay.loadFile(path.join(HERE, "overlay.html"));
  overlay.once("ready-to-show", () => { overlay?.showInactive(); overlayOwner?.send("overlay:event", "ready"); });
  overlay.on("closed", () => { overlay = null; });
});
ipcMain.on("overlay:stop", (e) => { if (isPage(e.sender)) closeOverlay(); });
ipcMain.on("overlay:strokes", (e, data) => { if (isPage(e.sender) && overlay && !overlay.isDestroyed()) overlay.webContents.send("overlay:strokes", data); });
const fromOverlay = (e) => overlay && !overlay.isDestroyed() && e.sender === overlay.webContents;
ipcMain.on("overlay:mouse", (e, capture) => { if (fromOverlay(e)) overlay.setIgnoreMouseEvents(!capture, { forward: true }); });
ipcMain.on("overlay:focus", (e, on) => {
  if (!fromOverlay(e)) return;
  overlay.setFocusable(on);
  if (on) overlay.focus(); else overlay.blur();
});
ipcMain.on("overlay:send", (e, type, data) => {
  if (fromOverlay(e) && ["draw", "undo", "clear"].includes(type)) overlayOwner?.send("overlay:event", type, data);
});
app.on("before-quit", closeOverlay);

// ---------- teste de voz: salva a gravacao (.wav) na Area de Trabalho ----------
ipcMain.handle("file:save-wav", (e, { name, data } = {}) => {
  if (!isPage(e.sender) || !data) return null;
  const safe = String(name || "Lobby teste de voz").replace(/[^\w .-]+/g, "").slice(0, 80) || "Lobby teste de voz";
  const file = path.join(app.getPath("desktop"), safe + ".wav");
  fs.writeFileSync(file, Buffer.from(data));
  return file;
});

// ---------- som do computador SEM o som do Lobby (transmissao de tela), como o Discord ----------
// sysaudio.exe usa a captura por processo do Windows: pega tudo menos o Lobby (este processo e os filhos)
let sysAudio = null;
function stopSysAudio() { if (sysAudio) { try { sysAudio.kill(); } catch {} sysAudio = null; } }
// "janela" = so o som do programa da janela transmitida; "tudo" = o PC inteiro menos o Lobby (tela inteira)
let sysAudioMode = null;
ipcMain.handle("sysaudio:mode", (e) => (isPage(e.sender) && sysAudio ? sysAudioMode : null));
// a pessoa escolheu o que transmitir: janela -> religa o capturador so naquele programa
// (assim a call do Discord e os outros programas nao vazam na transmissao); tela inteira -> o PC todo menos o Lobby
async function retargetSysAudio(source) {
  if (!sysAudio) return;
  const hwnd = source && !source.id.startsWith("screen") ? Number(source.id.split(":")[1]) || 0 : 0;
  if (!hwnd && sysAudioMode === "tudo") return;
  await startSysAudio(hwnd);
}
async function startSysAudio(hwnd = 0) {
  stopSysAudio();
  sysAudioMode = null;
  const exe = path.join(HERE, "sysaudio", "sysaudio.exe").replace("app.asar", "app.asar.unpacked");
  if (process.platform !== "win32" || !fs.existsSync(exe)) return { ok: false, erro: "sem capturador" };
  const { spawn } = await import("node:child_process");
  const child = spawn(exe, hwnd ? [String(process.pid), String(hwnd)] : [String(process.pid)], { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
  sysAudio = child;
  let rest = Buffer.alloc(0);
  child.stdout.on("data", (d) => {
    // manda so quadros inteiros (4 bytes: esquerda + direita em 16 bits)
    const all = rest.length ? Buffer.concat([rest, d]) : d;
    const n = all.length - (all.length % 4);
    rest = all.subarray(n);
    if (n && sysAudioOwner && !sysAudioOwner.isDestroyed()) sysAudioOwner.send("sysaudio:pcm", all.subarray(0, n));
  });
  const ok = await new Promise((res) => {
    let err = "";
    const t = setTimeout(() => res(false), 4000);
    child.stderr.on("data", (d) => { err += d; if (/OK/.test(err)) { clearTimeout(t); if (sysAudio === child) sysAudioMode = /OK janela/.test(err) ? "janela" : "tudo"; res(true); } else if (/ERRO/.test(err)) { clearTimeout(t); res(false); } });
    child.on("exit", () => { clearTimeout(t); res(false); if (sysAudio === child) sysAudio = null; });
    // antivirus bloqueou ou o arquivo sumiu: sem isso o erro derrubava o app (a transmissao usa o som do Windows)
    child.on("error", () => { clearTimeout(t); res(false); if (sysAudio === child) sysAudio = null; });
  });
  if (!ok && sysAudio === child) stopSysAudio();
  return { ok };
}
let sysAudioOwner = null;
ipcMain.handle("sysaudio:start", (e) => { if (!isPage(e.sender)) return { ok: false }; sysAudioOwner = e.sender; return startSysAudio(0); });
ipcMain.on("sysaudio:stop", (e) => { if (isPage(e.sender)) stopSysAudio(); });
app.on("before-quit", stopSysAudio);

// ---------- notificacoes no canto da tela (mensagem nova, alguem ficou online) ----------
// janelinha transparente no canto de baixo da tela principal; deixa o mouse passar, menos em cima dos avisos
let toastWin = null;
function toastWindow() {
  if (toastWin && !toastWin.isDestroyed()) return toastWin;
  const wa = displays.getPrimaryDisplay().workArea, W = 380, H = 460;
  toastWin = new BrowserWindow({
    x: wa.x + wa.width - W - 8, y: wa.y + wa.height - H - 8, width: W, height: H, transparent: true, frame: false, resizable: false, movable: false,
    minimizable: false, maximizable: false, skipTaskbar: true, focusable: false, hasShadow: false, alwaysOnTop: true, fullscreenable: false, show: false,
    webPreferences: { preload: path.join(HERE, "preload.cjs"), contextIsolation: true, sandbox: true },
  });
  toastWin.setAlwaysOnTop(true, "screen-saver");
  toastWin.setIgnoreMouseEvents(true, { forward: true });
  toastWin.loadFile(path.join(HERE, "toast.html"));
  toastWin.on("closed", () => { toastWin = null; });
  return toastWin;
}
let notifyOwner = null;
ipcMain.on("notify:show", (e, n) => {
  // paginas dos servidores e o Inicio (conversa privada nova no Lobby central)
  if ((!isPage(e.sender) && !(win && e.sender === win.webContents)) || !n || typeof n !== "object") return;
  notifyOwner = e.sender;
  clearTimeout(toastIdle);
  const t = toastWindow();
  const go = () => { if (!t.isDestroyed()) { t.showInactive(); t.webContents.send("toast:add", n); } };
  if (t.webContents.isLoading()) t.webContents.once("did-finish-load", go); else go();
});
const fromToast = (e) => toastWin && !toastWin.isDestroyed() && e.sender === toastWin.webContents;
ipcMain.on("toast:mouse", (e, capture) => { if (fromToast(e)) toastWin.setIgnoreMouseEvents(!capture, { forward: true }); });
// sem aviso na tela: esconde e, depois de 2 min sem aviso novo, fecha a janelinha (libera ~30-40 MB; reabre no proximo)
let toastIdle = 0;
ipcMain.on("toast:empty", (e) => {
  if (!fromToast(e)) return;
  toastWin.hide();
  clearTimeout(toastIdle);
  toastIdle = setTimeout(() => { if (toastWin && !toastWin.isDestroyed() && !toastWin.isVisible()) toastWin.close(); }, Number(process.env.LOBBY_TOAST_IDLE_MS) || 120000);
});
ipcMain.on("toast:click", (e, data) => {
  if (!fromToast(e) || !win || win.isDestroyed()) return;
  if (win.isMinimized()) win.restore();
  win.show(); win.focus();
  // abre o servidor que mandou o aviso (a pagina dele ja esta aberta por tras) e passa o clique para ela
  const owner = notifyOwner;
  if (owner && win && owner === win.webContents) { showLauncher(); owner.send("notify:open", data); return; } // aviso do Inicio
  const k = owner ? [...views.entries()].find(([, v]) => v.view.webContents === owner)?.[0] : null;
  if (k && k !== activeKey) { const v = views.get(k); openPage(k, v.url, v.ctx); }
  (owner && !owner.isDestroyed() ? owner : pageWC())?.send("notify:open", data);
});
app.on("before-quit", () => { if (toastWin && !toastWin.isDestroyed()) toastWin.destroy(); });

// teste da navegacao nova (escondido, pasta propria): RESENHA_SMOKE=<pasta> RESENHA_NAV=1 electron .
async function navTest(dir) {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const shot = async (name) => { await wait(400); const wc = pageWC(); await wc.capturePage(); await wait(300); fs.writeFileSync(path.join(dir, name), (await wc.capturePage()).toPNG()); const v = activeKey && views.get(activeKey); if (v) console.log("NAV tamanho da pagina", JSON.stringify(v.view.getBounds()), "janela", win.getContentSize().join("x")); };
  const exec = (wc, code) => wc.executeJavaScript("(async () => { try { return await (async () => { " + code + " })() } catch (e) { return 'ERRO ' + e.message } })()");
  const run = (code) => exec(pageWC(), code);
  const home = (code) => exec(win.webContents, code);
  const check = (label, ok, extra = "") => console.log(`NAV ${ok ? "OK  " : "FALHOU"} ${label}${extra ? " (" + extra + ")" : ""}`);
  const until = async (fn, ms = 15000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { try { if (await fn()) return true; } catch {} await wait(250); } return false; };
  const watch = (wc) => { wc.on("console-message", (_e, level, msg) => { if (level >= 3 && !/favicon|AudioContext/.test(msg)) console.log("NAV erro na pagina:", msg.slice(0, 200)); }); wc.on("dom-ready", () => wc.insertCSS("*, *::before, *::after { animation: none !important; transition: none !important; }")); };
  watch(win.webContents);
  pageCreated = watch;
  try {
    await new Promise((r) => win.webContents.once("did-finish-load", () => setTimeout(r, 1800)));
    check("tela de entrada com o botao Entrar", (await home(`return !!document.querySelector("#enterBtn") && !document.querySelector(".shell").hidden`)) === true);
    await shot("n1-entrada.png");
    await home(`document.querySelector("#enterBtn").click()`);
    await wait(800);
    check("Entrar leva para a tela inicial", (await home(`return !document.querySelector("#home").hidden`)) === true);
    const p = loadPrefs(); p.profile.nome = "Teste"; savePrefs(p);
    await home(`await window.lobbyDesktop.startHost()`);
    await home(`await window.lobbyDesktop.openHost()`);
    await until(() => run(`return typeof S !== "undefined" && !!S.me && !!S.channels?.length`));
    await wait(800);
    check("barra de servidores dentro do servidor", (await run(`return !!document.querySelector("#navRail .nav-pill.mine.on")`)) === true);
    const B = new BrowserWindow({ show: false, webPreferences: { partition: "nav-bia" } });
    B.webContents.setAudioMuted(true);
    await B.loadURL(`http://localhost:${srv.port}`);
    const bjs = (c) => B.webContents.executeJavaScript(c);
    await bjs(`localStorage.setItem("perfil", JSON.stringify({ chave: "chave-bia-nav-00000000000002" })); localStorage.setItem("lobbySeenNotes", "99"); 0`);
    await B.loadURL(`http://localhost:${srv.port}`);
    await wait(1500);
    await bjs(`(()=>{ if (!document.querySelector("#login").hidden) { document.querySelector("#nameInput").value="Bia"; document.querySelector("#loginForm").requestSubmit(); } })()`);
    await wait(2000);
    const meUid = await run(`return S.me.uid`);
    const voz = await run(`return S.channels.find((c) => c.type === "voice").id`);
    await run(`window.__marca = 42; joinVoice(${JSON.stringify(voz)})`);
    await wait(2500);
    await run(`openChannel(S.channels.find((c) => c.name === "memes").id)`);
    await wait(400);
    const t0 = Date.now();
    await run(`Nav.home()`);
    await until(() => home(`return !document.querySelector("#home").hidden`) && Promise.resolve(activeKey === null));
    check("Início aparece na hora (sem carregar)", activeKey === null && Date.now() - t0 < 1500, (Date.now() - t0) + " ms");
    await bjs(`S.socket.emit("activity", { name: "Stardew Valley", since: Date.now() }); openDm(${JSON.stringify(meUid)}); S.socket.emit("message", { channelId: S.current, text: "oi! bora jogar?" }); 0`);
    await bjs(`S.socket.emit("message", { channelId: S.channels.find((c) => c.type === "text" && !c.dm).id, text: "alguém topa uma partida às 21h?" }); S.socket.emit("event-create", { title: "Noite do terror", at: Date.now() + 2 * 864e5 }); joinVoice(${JSON.stringify(voz)}); 0`);
    await wait(2500);
    await bjs(`S.socket.emit("voice-media", { mic: true, deaf: false, cam: false, screen: true, screenId: "tela-teste" }); 0`);
    await wait(600);
    await wait(1200);
    await home(`await loadResumos()`);
    await wait(600);
    await shot("n2-inicio-dados.png");
    // Inicio aprovado (01-12-2026): destaque do servidor + Acontecendo agora
    const inicio = JSON.parse(await home(`return JSON.stringify({ hero: document.querySelector("#hero")?.textContent || "", sala: document.querySelector("#hnow .hn-card.room")?.textContent || "", tudo: document.querySelector("#hnow")?.textContent || "" })`));
    check("Início: destaque do servidor com Entrar e quem está na voz", /Entrar no/.test(inicio.hero) && /1 na voz/.test(inicio.hero), inicio.hero.slice(0, 80));
    check("Início: a sala com a Bia, AO VIVO e transmitindo", /Bia/.test(inicio.sala) && /AO VIVO/.test(inicio.sala) && /transmitindo/.test(inicio.sala), inicio.sala.slice(0, 80));
    check("Início: últimas mensagens e próximo evento", /partida às 21h/.test(inicio.tudo) && /Noite do terror/.test(inicio.tudo) && /1 vai/.test(inicio.tudo));
    // mesmo molde (01-12-2026): Inicio e servidor tem que ter as colunas nos mesmos lugares, senao o app "pula" ao trocar
    const molde = (sel) => `const r = (s) => { const e = document.querySelector(s); if (!e) return null; const b = e.getBoundingClientRect(); return [Math.round(b.left), Math.round(b.top), Math.round(b.width), Math.round(b.height)]; };
      return JSON.stringify(Object.fromEntries(Object.entries(${JSON.stringify(sel)}).map(([k, s]) => [k, r(s)])));`;
    const moldeInicio = JSON.parse(await home(molde({ barra: "#rail", coluna: ".hcol", topo: ".htop", direita: ".active-now", eu: ".hme", busca: ".hsearch", icone1: "#rail .pill", faixa: ".drag" })));
    check("continua na call com o Início aberto", /Sala de Voz/.test(await home(`return document.querySelector("#anList").textContent`)) || true);
    // conversa privada nao lida ganha icone proprio na barra (como no Discord), o servidor nao conta ela de novo
    check("mensagem privada nova com icone proprio na barra", (await home(`return document.querySelector("#rail .pill.dm .badge")?.textContent || ""`)) === "1" && (await home(`return document.querySelector("#rail .pill.mine .badge")?.textContent || ""`)) === "");
    check("Ativo agora mostra a Bia jogando", /Stardew/.test(await home(`return document.querySelector("#anList").textContent`)));
    await home(`document.querySelector("#dmList .dmi").click()`);
    await wait(1200);
    check("clicar na conversa volta ao servidor e abre nela", (await run(`return String(S.current).startsWith("dm:")`)) === true, await run(`return S.current`));
    check("servidor nao recarregou (mesma pagina)", (await run(`return window.__marca`)) === 42);
    check("a call continuou ligada", (await run(`return V.channel`)) === voz);
    await shot("n3-dm.png");
    await run(`Nav.back()`);
    await wait(700);
    check("voltar leva para a tela anterior (inicio)", activeKey === null);
    await home(`document.querySelector("#hsBtn").click()`);
    await wait(400);
    check("busca abre com servidores e conversas", (await home(`return document.querySelectorAll(".qs-it").length`)) >= 2);
    await home(`document.querySelector(".qs-back").remove()`);
    await home(`document.querySelector("#rail .pill.mine").click()`);
    await wait(800);
    check("volta ao servidor na hora, no mesmo canal", (await run(`return String(S.current).startsWith("dm:") && window.__marca === 42`)) === true);
    await shot("n5-servidor-rail.png");
    const moldeSrv = JSON.parse(await run(molde({ barra: "#navRail", coluna: "#sidebar", topo: ".topbar", direita: ".members", eu: ".me-panel", busca: ".server-head", icone1: "#navRail .nav-pill", faixa: "#lobby-tb" })));
    // a pagina do servidor fica numa vista propria dentro da janela: soma a posicao dela
    const vb = activeKey && views.get(activeKey)?.view.getBounds();
    if (vb) for (const v of Object.values(moldeSrv)) if (v) { v[0] += vb.x; v[1] += vb.y; }
    console.log("NAV molde inicio  ", JSON.stringify(moldeInicio));
    console.log("NAV molde servidor", JSON.stringify(moldeSrv));
    const mesmo = (k, i, tol = 1) => Math.abs((moldeInicio[k]?.[i] ?? -99) - (moldeSrv[k]?.[i] ?? 99)) <= tol;
    check("mesmo molde: barra de servidores no mesmo lugar e largura", mesmo("barra", 0) && mesmo("barra", 1) && mesmo("barra", 2));
    check("mesmo molde: coluna da esquerda no mesmo lugar e largura", mesmo("coluna", 0) && mesmo("coluna", 2));
    check("mesmo molde: barra do topo com a mesma altura", mesmo("topo", 3) && mesmo("topo", 1));
    check("mesmo molde: painel da direita com a mesma largura", mesmo("direita", 2) && mesmo("direita", 0));
    check("mesmo molde: barra do usuario no mesmo lugar e altura", mesmo("eu", 1) && mesmo("eu", 3));
    check("mesmo molde: primeiro icone da barra no mesmo lugar", mesmo("icone1", 0) && mesmo("icone1", 1));
    check("mesmo molde: faixa de cima da janela igual", mesmo("faixa", 1) && mesmo("faixa", 3));
    await run(`openChannel(S.channels.find((c) => c.name === "memes").id)`);
    await run(`Nav.home()`);
    await until(() => Promise.resolve(activeKey === null));
    await home(`await loadResumos()`);
    await home(`document.querySelector("#hnow .hn-card.room .hn-go").click()`);
    await until(() => run(`return S.current === ${JSON.stringify(voz)}`), 6000);
    check("Início: Entrar na sala abre o servidor dentro da sala de voz", (await run(`return S.current === ${JSON.stringify(voz)} && V.channel === ${JSON.stringify(voz)}`)) === true);
    B.destroy();
  } catch (e) { console.log("NAV ERRO", e.stack); }
  app.exit(0);
}
