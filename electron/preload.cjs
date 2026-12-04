const { contextBridge, ipcRenderer } = require("electron");

const isLocal = location.protocol === "file:";

// Paginas do chat (inclusive de servidores de amigos): voltar, perfil e senha salva DESTE servidor.
const api = {
  voltar: () => ipcRenderer.send("voltar"),
  // "Transmitir tela" como no Discord: a pagina lista as telas/janelas e diz qual escolheu (sem o seletor separado)
  shareSources: () => ipcRenderer.invoke("share:sources"),
  sharePreset: (id) => ipcRenderer.invoke("share:preset", id),
  // feedback e janela de erro (02-12-2026): o texto vai para o servidor do Lobby; erroAcao so vale na janela de erro
  feedbackSend: (p) => ipcRenderer.invoke("feedback:send", p),
  erroAcao: (acao) => ipcRenderer.send("erro:acao", acao),
  onErroDados: (fn) => ipcRenderer.on("erro:dados", (_e, d) => fn(d)),
  // barra de servidores e voltar (dentro de qualquer servidor)
  navList: () => ipcRenderer.invoke("nav:list"),
  navOpen: (id) => ipcRenderer.invoke("nav:open", id),
  navBack: () => ipcRenderer.invoke("nav:back"),
  navPending: () => ipcRenderer.invoke("nav:pending"),
  navCanal: () => ipcRenderer.invoke("nav:canal"),
  navCanalSet: (id) => ipcRenderer.invoke("nav:canal-set", id),
  onNavBack: (fn) => ipcRenderer.on("nav:back-request", () => fn()),
  onNavShown: (fn) => ipcRenderer.on("nav:shown", () => fn()),
  onNavAway: (fn) => ipcRenderer.on("nav:away", () => fn()), // Inicio: um servidor foi para a frente
  onNavAdd: (fn) => ipcRenderer.on("nav:add", () => fn()),
  navAdd: () => ipcRenderer.invoke("nav:add"), // "+" da barra de dentro do servidor
  navStatus: (m) => ipcRenderer.send("nav:status", m), // so o Inicio manda (ligado/desligado de cada servidor)
  onNavGoto: (fn) => ipcRenderer.on("nav:goto", (_e, id) => fn(id)),
  // conversa privada nao lida de outro servidor, na barra da esquerda (id temporario, nunca o codigo do servidor)
  navDm: (id) => ipcRenderer.invoke("nav:dm", id),
  // Lobby central (conversas privadas com a pessoa, fora dos servidores): o servidor so manda abrir pelo guid publico
  centralOpen: (a) => ipcRenderer.send("central:open", a),
  settingsOpen: (pane) => ipcRenderer.invoke("settings:open", pane), // engrenagem do Inicio: so responde ao Inicio
  centralInfo: () => ipcRenderer.invoke("central:info"), // so responde para o Inicio
  onCentralOpen: (fn) => ipcRenderer.on("central:open", (_e, a) => fn(a)),
  centralUnread: (list) => ipcRenderer.send("central:unread", list),
  unreadCount: (n) => ipcRenderer.send("unread:count", Number(n) || 0), // nao lidas desta pagina (titulo e barra de tarefas)
  onNavRefresh: (fn) => ipcRenderer.on("nav:refresh", () => fn()),
  voiceJoined: () => ipcRenderer.send("voice:joined"),
  onLeaveVoice: (fn) => ipcRenderer.on("nav:leave-voice", () => fn()),
  // painel "Voz conectada" no Inicio: a pagina da call conta o estado; o Inicio pode sair da call ou abrir ela
  voiceState: (st) => ipcRenderer.send("voice:state", st && { canal: String(st.canal || ""), servidor: String(st.servidor || "") }),
  onVoiceState: (fn) => ipcRenderer.on("voice:state", (_e, st) => fn(st)),
  voiceLeave: () => ipcRenderer.send("voice:leave-req"),
  onVoiceLeaveReq: (fn) => ipcRenderer.on("voice:leave-req", () => fn()),
  voiceOpen: (o) => ipcRenderer.invoke("voice:open", { soundboard: !!o?.soundboard }),
  voiceGet: () => ipcRenderer.invoke("voice:get"),
  getProfile: () => ipcRenderer.invoke("profile:get"),
  setProfile: (patch) => ipcRenderer.invoke("profile:set", patch),
  // microfone/fone mudados em outra tela (Inicio ou outro servidor): a call aplica na hora
  onAudioState: (fn) => ipcRenderer.on("audio:state", (_e, a) => fn(a)),
  idleSeconds: () => ipcRenderer.invoke("idle:seconds"),
  updateFromGithub: () => ipcRenderer.invoke("update:github"),
  updateInfo: () => ipcRenderer.invoke("update:info"),
  updateGo: () => ipcRenderer.invoke("update:go"),
  onUpdateAvailable: (fn) => ipcRenderer.on("update:available", (_e, u) => fn(u)),
  // versao nova pronta e fora de call: o Lobby reinicia sozinho em N s (null = cancelou, entrou numa call)
  onUpdateForcing: (fn) => { ipcRenderer.on("update:forcing", (_e, s) => fn(s)); ipcRenderer.invoke("update:forca").then((s) => s != null && fn(s)).catch(() => {}); },
  updateApplyNow: () => ipcRenderer.invoke("update:aplicar"),
  steamRun: (appid) => ipcRenderer.invoke("steam:run", appid),
  getLogin: () => ipcRenderer.invoke("login:get"),
  saveLogin: (data) => ipcRenderer.invoke("login:save", data),
  discordLogin: (appId) => ipcRenderer.invoke("discord:login", appId),
  discordLogout: (appId) => ipcRenderer.invoke("discord:logout", appId),
  // confirmacao de fechar o app (mostrada pela propria pagina, no estilo do Lobby)
  closeShown: () => ipcRenderer.send("ui:close-shown"),
  answerClose: (yes) => ipcRenderer.send("ui:close-answer", !!yes),
  onActivity: (fn) => { ipcRenderer.on("activity", (_e, a) => fn(a)); ipcRenderer.send("activity:ready"); },
  onSpotify: (fn) => { ipcRenderer.on("spotify", (_e, s) => fn(s)); ipcRenderer.send("spotify:ready"); },
  // atalhos que funcionam com o app minimizado (microfone/som)
  setGlobalKeys: (list) => ipcRenderer.send("keys:global", list),
  updateNow: () => ipcRenderer.invoke("update:now"),
  getBuild: () => ipcRenderer.invoke("app:build"),
  // servidor sem dono: minha posicao na fila, copia de seguranca e aviso de que o servidor caiu
  hostRank: (rank) => ipcRenderer.send("host:rank", rank),
  hostBackup: (token) => ipcRenderer.invoke("host:backup", token),
  hostLost: () => ipcRenderer.send("host:lost"),
  onGlobalKey: (fn) => ipcRenderer.on("keys:fire", (_e, id) => fn(id)),
  onKeysBusy: (fn) => ipcRenderer.on("keys:busy", (_e, ids) => fn(ids)),
  // desenhos por cima da tela de quem transmite (camada transparente que nao entra na captura)
  overlayStart: () => ipcRenderer.send("overlay:start"),
  overlayStop: () => ipcRenderer.send("overlay:stop"),
  overlayStrokes: (data) => ipcRenderer.send("overlay:strokes", data),
  onOverlay: (fn) => ipcRenderer.on("overlay:event", (_e, type, data) => fn(type, data)),
  // usado pela propria camada
  onOverlayStrokes: (fn) => ipcRenderer.on("overlay:strokes", (_e, d) => fn(d)),
  overlayMouse: (capture) => ipcRenderer.send("overlay:mouse", !!capture),
  overlayFocus: (on) => ipcRenderer.send("overlay:focus", !!on),
  overlaySend: (type, data) => ipcRenderer.send("overlay:send", type, data),
  // teste de voz: salva o .wav na Area de Trabalho
  saveWav: (name, data) => ipcRenderer.invoke("file:save-wav", { name, data }),
  // som do computador sem o som do Lobby (transmissao de tela)
  sysAudioStart: () => ipcRenderer.invoke("sysaudio:start"),
  sysAudioStop: () => ipcRenderer.send("sysaudio:stop"),
  sysAudioMode: () => ipcRenderer.invoke("sysaudio:mode"),
  onSysAudio: (fn) => ipcRenderer.on("sysaudio:pcm", (_e, d) => fn(d)),
  // notificacoes no canto da tela
  notify: (n) => ipcRenderer.send("notify:show", n),
  onNotifyOpen: (fn) => ipcRenderer.on("notify:open", (_e, d) => fn(d)),
  // usado pela propria janelinha de notificacoes
  onToast: (fn) => ipcRenderer.on("toast:add", (_e, n) => fn(n)),
  toastMouse: (capture) => ipcRenderer.send("toast:mouse", !!capture),
  toastClick: (data) => ipcRenderer.send("toast:click", data),
  toastEmpty: () => ipcRenderer.send("toast:empty"),
};

ipcRenderer.on("ui:confirm-close", () => window.dispatchEvent(new Event("lobby:confirm-close")));

// ---------- barra de titulo propria (a janela nao tem a moldura do Windows) ----------
const TB = 34;
function syncTitlebarColors() {
  const cs = getComputedStyle(document.documentElement);
  const bg = cs.getPropertyValue("--bg0").trim() || "#11111b";
  const fg = cs.getPropertyValue("--muted").trim() || cs.getPropertyValue("--text").trim() || "#cdd6f4";
  ipcRenderer.send("ui:titlebar", { color: bg, symbolColor: fg });
}
window.addEventListener("DOMContentLoaded", () => {
  syncTitlebarColors();
  // tema trocado = estilo do <html> muda: repinta os botoes da janela
  new MutationObserver(syncTitlebarColors).observe(document.documentElement, { attributes: true, attributeFilter: ["style", "class"] });

  // paginas do chat (de qualquer servidor) ganham a barra; a tela inicial desenha a dela
  if (location.protocol !== "http:" && location.protocol !== "https:") return;
  const style = document.createElement("style");
  style.textContent = `
    #lobby-tb { position: fixed; top: 0; left: 0; right: 0; height: ${TB}px; z-index: 900; display: flex; align-items: center; gap: 8px;
      padding: 0 150px 0 12px; background: var(--bg0, #11111b); color: var(--muted, #a6adc8); -webkit-app-region: drag; user-select: none;
      font: 600 12.5px "Inter", system-ui, sans-serif; border-bottom: 1px solid color-mix(in srgb, var(--line, #313244) 60%, transparent); }
    #lobby-tb > i { width: 18px; height: 18px; border-radius: 5px; background: var(--g-acc, #fda3bd); color: var(--g-ink, #2b2725); display: grid; place-items: center; flex: none; }
    #lobby-tb > i svg { width: 12px; height: 12px; display: block; }
    #lobby-tb > span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    body { padding-top: ${TB}px !important; box-sizing: border-box; }
    #app, .app { height: calc(100dvh - ${TB}px) !important; }
    .login { min-height: calc(100dvh - ${TB}px) !important; }
    @media (max-width: 860px) { .sidebar, .members { top: ${TB}px !important; } }`;
  document.head.append(style);
  const bar = document.createElement("div");
  bar.id = "lobby-tb";
  // a logo do Lobby: pega a cor de destaque do tema
  const dot = document.createElement("i");
  dot.innerHTML = '<svg viewBox="0 0 32 32" aria-hidden="true"><path d="M6 8h20v13H14l-6 5v-5H6z" fill="currentColor"/></svg>';
  const title = document.createElement("span");
  const setTitle = () => (title.textContent = document.title && document.title !== "Lobby" ? `Lobby · ${document.title}` : "Lobby");
  setTitle();
  new MutationObserver(setTitle).observe(document.querySelector("title") || document.head, { childList: true, subtree: true, characterData: true });
  bar.append(dot, title);
  document.body.prepend(bar);
});

// A tela inicial e o seletor de tela (arquivos do proprio app) ganham o resto.
if (isLocal) {
  Object.assign(api, {
    get: () => ipcRenderer.invoke("app:get"),
    saveHost: (opts) => ipcRenderer.invoke("host:save", opts),
    startHost: () => ipcRenderer.invoke("host:start"),
    openHost: () => ipcRenderer.invoke("host:open"),
    stopHost: () => ipcRenderer.invoke("host:stop"),
    hostBrowser: () => ipcRenderer.invoke("host:browser"),
    shortcut: (codigo) => ipcRenderer.invoke("host:shortcut", codigo),
    addServer: (input) => ipcRenderer.invoke("servers:add", input),
    openServer: (key) => ipcRenderer.invoke("servers:open", key),
    removeServer: (key) => ipcRenderer.invoke("servers:remove", key),
    serverStatus: (key) => ipcRenderer.invoke("servers:status", key),
    resumo: () => ipcRenderer.invoke("servers:resumo"),
    openDm: (key, dmId) => ipcRenderer.invoke("servers:open-dm", key, dmId),
    openConfig: () => ipcRenderer.invoke("open-config"),
    discordCheck: (token) => ipcRenderer.invoke("discord:check", token),
    discordSave: (data) => ipcRenderer.invoke("discord:save", data),
    discordClear: () => ipcRenderer.invoke("discord:clear"),
    discordStatus: () => ipcRenderer.invoke("discord:status"),
    kittyGet: () => ipcRenderer.invoke("kitty:get"),
    gamesGet: () => ipcRenderer.invoke("games:get"),
    gamesSet: (patch) => ipcRenderer.invoke("games:set", patch),
    gamesRunning: () => ipcRenderer.invoke("games:running"),
    kittySave: (data) => ipcRenderer.invoke("kitty:save", data),
    kittyClear: () => ipcRenderer.invoke("kitty:clear"),
    openUrl: (url) => ipcRenderer.invoke("open-url", url),
    copy: (text) => ipcRenderer.invoke("copy", text),
    onLog: (fn) => ipcRenderer.on("host:log", (_e, m) => fn(m)),
    onSources: (fn) => ipcRenderer.on("picker:sources", (_e, s) => fn(s)),
    choose: (id) => ipcRenderer.send("picker:choose", id),
  });
}

contextBridge.exposeInMainWorld("lobbyDesktop", api);
