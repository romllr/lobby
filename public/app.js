"use strict";
const $ = (s) => document.querySelector(s);
const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
};
const store = {
  get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch {} },
};

// ---------- icones ----------
// icones da interface: Phosphor (phosphoricons.com)
const I = {
  gear: '<i class="ph-fill ph-gear"></i>',
  discord: '<i class="ph-fill ph-discord-logo"></i>',
  mic: '<i class="ph-fill ph-microphone"></i>',
  micOff: '<i class="ph-fill ph-microphone-slash"></i>',
  head: '<i class="ph-fill ph-headphones"></i>',
  headOff: '<i class="ph-fill ph-ear-slash"></i>',
  cam: '<i class="ph-fill ph-video-camera"></i>',
  screen: '<i class="ph-fill ph-monitor-arrow-up"></i>',
  speaker: '<i class="ph-fill ph-speaker-high"></i>',
};

// ---------- estado ----------
const S = {
  socket: null,
  me: null,
  channels: [],
  users: [],
  voice: {},
  current: store.get("canal") || "geral",
  unread: new Set(),
  messages: {},
  pendingImage: null,
  typing: new Map(),
  profiles: {},
};
const V = {
  hideCam: new Set(), // cameras que eu escolhi nao ver (Desativar video)
  channel: null,
  mic: null, // MediaStream de audio
  cam: null,
  screen: null,
  micOn: true,
  deaf: false,
  peers: new Map(), // id -> peer
  audioCtx: null,
  levels: new Map(), // key -> analyser
  scrLevels: new Map(), // id do amigo -> nivel do som da transmissao dele (indicador no quadro)
};

// ---------- perfil (fica no app de PC; no navegador, no localStorage) ----------
const Desk = window.lobbyDesktop || null;
const T = window.LobbyTheme;
const randomKey = () => Array.from(crypto.getRandomValues(new Uint8Array(24)), (b) => b.toString(16).padStart(2, "0")).join("");
const Profile = {
  data: {},
  async load() {
    if (Desk?.getProfile) this.data = (await Desk.getProfile()) || {};
    else {
      try { this.data = JSON.parse(store.get("perfil") || "{}"); } catch { this.data = {}; }
      // dados da versao antiga
      if (!this.data.nome && store.get("nome")) this.data.nome = store.get("nome");
      if (!this.data.chave) { this.data.chave = randomKey(); this.persist(); }
    }
    if (!T.ACCENTS.includes(this.data.cor) && !/^#[0-9a-f]{6}$/i.test(this.data.cor || "")) {
      this.data.cor = T.ACCENTS[Math.floor(Math.random() * T.ACCENTS.length)];
      // guarda a cor sorteada (beta-ui 22): senao o Inicio e cada abertura do servidor mostravam a foto com cores diferentes
      if (Desk?.setProfile) try { await Desk.setProfile({ cor: this.data.cor }); } catch {}
    }
    T.apply(this.data.tema);
  },
  async save(patch) {
    Object.assign(this.data, patch);
    if (Desk?.setProfile) await Desk.setProfile(patch);
    else this.persist();
  },
  persist() { store.set("perfil", JSON.stringify(this.data)); },
};
const Login = {
  async get() { return Desk?.getLogin ? (await Desk.getLogin()) || {} : { senha: store.get("senha") || "" }; },
  async save(senha, nomeServidor) {
    if (Desk?.saveLogin) await Desk.saveLogin({ senha, nome: nomeServidor });
    else store.set("senha", senha);
  },
};

// ---------- login ----------
let authCfg = { discord: false, senha: true };
let chosenColor = "mauve";
let pass = "";
let discordToken = null; // login com a conta do Discord pelo app

// o app de PC tem o botao proprio (janela de login do Discord); no navegador fica o login antigo, se configurado
const canDesktopDiscord = () => !!(Desk?.discordLogin && authCfg.discordApp);
const discordMode = () => !!store.get("sessao") || !!discordToken;

let bootCanal = null;
async function boot() {
  const hash = new URLSearchParams(location.hash.slice(1));
  bootCanal = hash.get("canal");
  if (hash.get("sessao")) store.set("sessao", hash.get("sessao"));
  const hashError = hash.get("erro");
  if (location.hash) history.replaceState(null, "", location.pathname);

  await Profile.load();
  try { authCfg = await (await fetch("/auth/config")).json(); } catch {}
  pass = (await Login.get()).senha || "";
  chosenColor = Profile.data.cor;
  buildColorPicker();
  $("#nameInput").value = Profile.data.nome || "";
  $("#passInput").value = pass;

  if (hashError) return showLogin("Não foi possível entrar com o Discord. Tente novamente.");
  // ja entrou com o Discord antes: o app guarda o acesso (sem abrir janela de novo)
  if (Profile.data.usarDiscord && canDesktopDiscord()) {
    const r = await Desk.discordLogin(authCfg.discordApp);
    if (r.ok) discordToken = r.token;
  }
  if (discordMode() && (!authCfg.senha || pass)) connect();
  else if (discordMode()) showLogin();
  else if (Profile.data.nome && (!authCfg.senha || pass)) connect();
  else showLogin();
}

function buildColorPicker() {
  corPicker($("#colorPicker"), { chave: "perfil", padroes: ["mauve", "pink", "peach", "green", "blue"], valor: chosenColor,
    pegar: (c) => { chosenColor = c; buildColorPicker(); mostraCores(false); } });
  paintLoginMe();
}
// tela de entrada: a cor escolhida e a bolinha dentro do campo (clica e as cores abrem num balaozinho embaixo);
// o avatar mostra a foto escolhida, ou a inicial do apelido na cor. Clicar no avatar escolhe a foto.
let loginAvatar = null;
function paintLoginMe() {
  const cor = T.color(chosenColor);
  $("#loginCorBtn").style.background = cor;
  $("#nameInput").style.color = cor;
  const av = $("#loginAv"), foto = loginAvatar || Profile.data.avatarPoster || (Profile.data.avatar && !isVideoAv(Profile.data.avatar) ? Profile.data.avatar : null);
  av.style.backgroundColor = cor;
  av.style.backgroundImage = foto ? `url("${foto}")` : "";
  av.classList.toggle("img", !!foto);
  $("#loginAvTx").textContent = foto ? "" : ($("#nameInput").value.trim()[0] || "?").toUpperCase();
}
function mostraCores(on = $("#colorPicker").hidden) {
  $("#colorPicker").hidden = !on;
  $("#loginCorBtn").setAttribute("aria-expanded", String(on));
}
$("#loginCorBtn").onclick = () => mostraCores();
$("#nameInput").addEventListener("input", paintLoginMe);
$("#loginAv").onclick = () => $("#loginAvFile").click();
$("#loginAvFile").addEventListener("change", async (e) => {
  const f = e.target.files[0];
  e.target.value = "";
  if (!f) return;
  const data = await readImageFile(f, CROP.avatar);
  if (data) { loginAvatar = data; paintLoginMe(); }
});
document.addEventListener("pointerdown", (e) => { if (!$("#colorPicker").hidden && !e.target.closest("#colorPicker, #loginCorBtn")) mostraCores(false); });

// ---------- tela de carregamento: some com fade quando o app esta pronto ----------
const BOOT_T0 = performance.now();
function bootDone() {
  const b = document.getElementById("boot");
  if (!b || b.classList.contains("out")) return;
  const wait = Math.max(0, 700 - (performance.now() - BOOT_T0));
  setTimeout(() => { b.classList.add("done"); setTimeout(() => { b.classList.add("out"); setTimeout(() => b.remove(), 400); }, 160); }, wait);
}
setTimeout(bootDone, 8000); // se a conexao demorar, nao prende a pessoa na tela de carregamento
function showLogin(error = "") {
  bootDone();
  $("#app").hidden = true;
  $("#login").hidden = false;
  const inDiscord = discordMode();
  const offer = canDesktopDiscord() || authCfg.discord;
  $("#discordBtn").hidden = !offer || inDiscord;
  $("#orLine").hidden = !offer || inDiscord;
  $("#guestFields").hidden = inDiscord;
  $("#logoutDiscord").hidden = !inDiscord;
  $("#passLabel").hidden = !authCfg.senha;
  $("#discordInfo").hidden = !inDiscord;
  if (inDiscord) $("#discordInfo").textContent = "Conta do Discord conectada. Falta só o código de convite.";
  $("#loginError").textContent = error;
  if (authCfg.nome) $("#loginTitle").textContent = authCfg.nome;
  // fundo da tela de entrada: a capa do servidor, desfocada (sem capa: degrade na cor de destaque)
  $("#login").style.setProperty("--lg-bg", authCfg.capa ? `url("${authCfg.capa}")` : "none");
  const ic = $("#loginIcon");
  if (authCfg.icone) { ic.style.backgroundImage = `url("${authCfg.icone}")`; ic.classList.add("img"); }
  const n = Number(authCfg.online) || 0;
  $("#loginSub").innerHTML = "";
  if (n) { const d = el("span", "lg-dot"); $("#loginSub").append(d, `${n} ${n === 1 ? "pessoa online" : "pessoas online"} agora`); }
  else $("#loginSub").textContent = "Entre para ver seus servidores e conversas.";
  paintLoginMe();
}

$("#discordBtn").addEventListener("click", async (e) => {
  if (!canDesktopDiscord()) return; // navegador: segue o link do login antigo
  e.preventDefault();
  $("#loginError").textContent = "";
  const r = await Desk.discordLogin(authCfg.discordApp);
  if (!r.ok) return showLogin(r.erro);
  discordToken = r.token;
  await Profile.save({ usarDiscord: true });
  pass = $("#passInput").value || pass;
  if (!authCfg.senha || pass) connect();
  else showLogin();
});

$("#loginForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const patch = { cor: chosenColor };
  if (loginAvatar) { patch.avatar = loginAvatar; patch.avatarPoster = null; }
  if (!discordMode()) {
    const name = $("#nameInput").value.trim();
    if (!name) return showLogin("Escolha um apelido.");
    patch.nome = name;
  }
  await Profile.save(patch);
  pass = $("#passInput").value;
  connect();
});
$("#logoutDiscord").onclick = async () => {
  store.set("sessao", null);
  if (discordToken && Desk?.discordLogout) await Desk.discordLogout(authCfg.discordApp);
  discordToken = null;
  await Profile.save({ usarDiscord: false });
  showLogin();
};

function connect() {
  if (S.socket) S.socket.disconnect();
  const socket = io({
    auth: {
      nome: Profile.data.nome || "",
      cor: Profile.data.cor,
      chave: Profile.data.chave,
      senha: pass,
      sessao: store.get("sessao") || undefined,
      discordToken: discordToken || undefined,
      status: Profile.data.status || "online",
      guid: Profile.data.guid || undefined, // identidade publica do Lobby central (so no app de PC)
    },
  });
  S.socket = socket;

  socket.on("connect_error", (err) => {
    // ja estava dentro e o servidor so caiu/reiniciou: o socket.io tenta de novo sozinho (active = true).
    // Desligar aqui deixava a pessoa presa em "reconectando..." para sempre (01-12-2026).
    // Senha/ban/sessao vem recusados pelo servidor (active = false) e continuam caindo no login.
    if (S.me && socket.active) return;
    socket.disconnect();
    if (err.message === "senha") showLogin(pass ? "Código de convite inválido. Confira o código com quem convidou você." : "");
    else if (err.message === "tentativas") showLogin("Muitos códigos inválidos seguidos. Aguarde 15 minutos e tente novamente.");
    else if (err.message === "sessao") { store.set("sessao", null); showLogin("Sessão expirada, entre de novo."); }
    else if (err.message === "discord") {
      discordToken = null;
      Desk?.discordLogout?.(authCfg.discordApp);
      showLogin("O login do Discord expirou. Entre de novo.");
    }
    else if (err.message === "nome") showLogin("Escolha um apelido.");
    else if (err.message === "banido") showLogin("Você foi banido(a) deste servidor.");
    else showLogin("Não foi possível conectar ao servidor.");
  });

  socket.on("init", (d) => {
    const wasInVoice = V.channel;
    const firstInit = !S.me;
    S.me = d.me;
    S.channels = withDms(d.channels);
    S.cats = d.categories || [];
    S.users = d.users;
    S.profiles = d.profiles || {};
    S.roles = d.roles || { roles: [], members: {}, owner: null };
    S.sounds = d.sounds || [];
    S.emojis = d.emojis || [];
    S.stickers = d.stickers || [];
    S.events = d.events || [];
    S.thumbs = d.thumbs || {};
    S.steamChannel = d.steamChannel || null;
    if (S.myActivity) setTimeout(() => S.socket.emit("activity", S.myActivity), 0);
    if (S.mySpotify) setTimeout(() => S.socket.emit("listening", S.mySpotify), 0);
    S.voice = d.voice;
    S.bridge = d.bridge || null;
    S.messages = {};
    S.serverName = d.serverName;
    document.title = d.serverName;
    Unread.load(d.unread, d.lido);
    $("#serverName").textContent = d.serverName;
    $("#loginTitle").textContent = d.serverName;
    S.serverIcon = d.serverIcon || null;
    S.serverBanner = d.serverBanner || null;
    renderServerIcon();
    renderServerBanner();
    $("#login").hidden = true;
    $("#app").hidden = false;
    Login.save(pass, d.serverName);
    // manda o perfil salvo (apelido, cor, foto) para este servidor
    if (firstInit) syncProfile();
    renderMe();
    Sfx.loadFiles();
    if (firstInit) announceUpdate();
    if (window.lobbyDesktop?.hostLost) socket.emit("can-host");
    bootDone();
    checkAppUpdate();
    setupInvite();
    $("#serverSettingsBtn").hidden = !anyManage();
    if (!S.channels.some((c) => c.id === S.current)) S.current = S.channels[0]?.id;
    renderChannels();
    renderMembers();
    openChannel(S.current);
    if (firstInit) navRestoreChannel();
    // link de canal (#canal=id) aberto no Lobby
    if (firstInit && bootCanal && S.channels.some((c) => c.id === bootCanal)) openChannel(bootCanal);
    bootCanal = null;
    if (wasInVoice) { cleanupVoice(false); joinVoice(wasInVoice); }
  });

  socket.on("profile", (p) => {
    S.profiles[p.uid] = { name: p.name, color: p.color, avatar: p.avatar, style: p.style || null, banner: p.banner || null, perfil: p.perfil || null, guid: p.guid || null };
    if (p.uid === S.me?.uid) { Object.assign(S.me, p); renderMe(); }
    if (!$("#textView").hidden && S.messages[S.current]) renderMessages(true);
  });

  socket.on("disconnect", () => {
    $("#meSub").textContent = "reconectando...";
    // o servidor caiu (o dono saiu?): depois de alguns segundos, o app procura o link novo ou assume
    clearTimeout(Succession.lostTimer);
    Succession.lostTimer = setTimeout(() => { if (!socket.connected) Succession.lost(); }, 6000);
  });
  socket.on("connect", () => clearTimeout(Succession.lostTimer));
  socket.on("server-moved", () => { toast("O dono voltou: mudando para o servidor dele..."); Succession.lost(); });
  socket.on("succession", (list) => Succession.update(list));
  socket.io.on("reconnect", () => { $("#meSub").textContent = "online"; });

  socket.on("categories", (list) => { S.cats = list || []; });
  socket.on("channels", (list) => {
    S.channels = withDms(list);
    renderChannels();
    if (S.current && !String(S.current).startsWith("dm:") && !list.some((x) => x.id === S.current)) { const t = list.find((x) => x.type === "text"); if (t) openChannel(t.id); }
    const c = list.find((x) => x.id === S.current);
    if (c?.type === "text") $("#chanIcon").innerHTML = c.dj ? '<i class="ph-bold ph-music-notes-simple"></i>' : "#";
    window.KittyMusic?.onChannel(); // ligaram/desligaram a Sala do DJ
  });
  socket.on("draw", (d) => {
    const map = Draw.map(d.key);
    let st = map.get(d.sid);
    if (!st) { st = { sid: d.sid, by: d.by, color: d.color, size: d.size, pts: [] }; map.set(d.sid, st); }
    st.pts.push(...d.pts);
    queuePaint();
  });
  socket.on("draw-remove", ({ key, sids } = {}) => {
    const map = Draw.strokes.get(key);
    for (const s of sids || []) map?.delete(s);
    Draw.mine = Draw.mine.filter((m) => !(m.key === key && (sids || []).includes(m.sid)));
    queuePaint();
  });
  socket.on("stickers", (list) => { S.stickers = list || []; stickerPop?._fill?.(); });
  socket.on("steam-config", ({ channel } = {}) => { S.steamChannel = channel || null; });
  socket.on("screen-thumb", ({ uid, url } = {}) => { if (uid) { if (url) S.thumbs[uid] = url; else delete S.thumbs[uid]; } });
  socket.on("events", (list) => { S.events = list || []; renderChannels(); document.querySelector("#evDlg")?._draw?.(); });
  socket.on("dm-read-all", ({ channelId, read }) => { S.dmRead[channelId] = { ...(S.dmRead[channelId] || {}), ...(read || {}) }; if (channelId === S.current) renderSeen(); });
  socket.on("dm-read", ({ channelId, uid, at }) => { (S.dmRead[channelId] ||= {})[uid] = at; if (channelId === S.current) renderSeen(); });
  // li em outra janela/PC: aqui tambem some (beta-ui item 5)
  socket.on("ch-read", ({ channelId, at } = {}) => { if (!channelId) return; ReadMark.local(channelId, at); S.unread.delete(channelId); Unread.clear(channelId); renderChannels(); });
  socket.on("dms", (list) => { S.dms = list || []; S.channels = withDms(S.channels); renderChannels(); });
  socket.on("emojis", (list) => { S.emojis = list || []; if (!$("#textView").hidden && S.messages[S.current]) renderMessages(true); });
  socket.on("users", (list) => { notifyOnline(list); S.users = list; renderMembers(); renderChannels(); });
  socket.on("voice", (snap) => { onVoiceSnapshot(snap); });

  socket.on("message", (m) => {
    noteDm(m);
    maybeNotifyMessage(m);
    if (S.messages[m.channelId]) S.messages[m.channelId].push(m);
    if (m.channelId === V.channel && !$("#liveChat").hidden) {
      const list = $("#lcList");
      list.querySelector(".lc-empty")?.remove();
      const atEnd = list.scrollHeight - list.scrollTop - list.clientHeight < 60;
      list.append(lcMessage(m));
      if (atEnd) list.scrollTop = list.scrollHeight;
    }
    if (S.channels.find((c) => c.id === m.channelId)?.type === "voice") return; // chat da sala: so no canto da live
    S.typing.delete(m.author);
    renderTyping();
    if (m.channelId === S.current && !$("#textView").hidden) {
      appendMessage(m, true);
      markSeen(m.channelId);
      renderSeen();
    } else if (m.authorId !== S.me.id && notifMode(m.channelId) !== "none") {
      S.unread.add(m.channelId);
      if (!String(m.channelId).startsWith("dm:")) Unread.add(m); else Unread.report();
      // conversa privada: conta as nao lidas para o icone na barra da esquerda (como no Discord)
      if (S.channels.find((c) => c.id === m.channelId)?.dm) { (S.dmCount ||= new Map()).set(m.channelId, (S.dmCount.get(m.channelId) || 0) + 1); Nav.renderSoon(); }
      renderChannels();
    }
    if (m.authorId !== S.me.id && wantsAlert(m) && (document.hidden || m.channelId !== S.current)) Sfx.play("message");
  });

  socket.on("message-deleted", ({ channelId, id }) => {
    if (S.messages[channelId]) S.messages[channelId] = S.messages[channelId].filter((m) => m.id !== id);
    if (S.editing?.id === id || S.replyTo?.id === id) cancelCompose();
    if (channelId === S.current) renderMessages();
  });

  socket.on("message-updated", (m) => {
    const list = S.messages[m.channelId];
    if (!list) return;
    const i = list.findIndex((x) => x.id === m.id);
    if (i < 0) return;
    list[i] = m;
    if (S.editing?.id === m.id) S.editing = m;
    if (S.replyTo?.id === m.id) S.replyTo = m;
    if (m.channelId === S.current) renderMessages(true);
  });

  socket.on("bridge", (b) => { S.bridge = b; renderChannels(); });

  socket.on("server", (x) => {
    S.serverIcon = x.icon || null;
    S.serverBanner = x.banner || null;
    if (x.name) { $("#serverName").textContent = x.name; document.title = x.name; $("#srvSetName").textContent = x.name; }
    renderServerIcon();
    renderServerBanner();
  });

  socket.on("roles", (r) => {
    S.roles = r;
    updateTimeoutUi();
    renderMembers();
    renderMe();
    if (!$("#textView").hidden && S.messages[S.current]) renderMessages(true);
    if ($("#serverSettings").open) { renderRoleEditor(); renderBans(); }
    $("#serverSettingsBtn").hidden = !anyManage();
  });

  socket.on("typing", ({ channelId, name }) => {
    if (channelId !== S.current) return;
    S.typing.set(name, Date.now());
    renderTyping();
    setTimeout(renderTyping, 3200);
  });

  socket.on("signal", onSignal);
  socket.on("music", (m) => { window.KittyMusic?.onState(m); renderMembers(); npPaint(); });
  socket.on("sounds", (list) => { S.sounds = list || []; });
  socket.on("sb-play", onSoundboardPlay);
  socket.on("mod-notice", (t) => toast(t));
  socket.on("voice-kicked", (d) => { if (!V.channel) return; leaveVoice(); toast(`${d.by} desconectou você da chamada.`); });
  socket.on("voice-moved", (d) => { if (!d.channelId) return; if (V.channel) { cleanupVoice(false); } joinVoice(d.channelId); toast(`${d.by} moveu você para ${d.canal || "outra sala"}.`); });
  socket.on("kicked", (d) => { leaveVoice(); LobbyUI.alert(`${d.by} expulsou você de ${d.server}. Você pode voltar depois com o convite.`, "Você foi expulso(a)").then(() => (window.lobbyDesktop ? window.lobbyDesktop.voltar() : location.reload())); });
  socket.on("banned", (d) => { leaveVoice(); LobbyUI.alert(`${d.by} baniu você de ${d.server}.`, "Você foi banido(a)").then(() => (window.lobbyDesktop ? window.lobbyDesktop.voltar() : location.reload())); });
  socket.on("music-toast", (t) => toast(String(t).replace(/\*\*/g, "")));
  socket.on("peer-left", (id) => { closePeer(id); renderStage(); });
}

// ---------- canais (agrupados por categoria, como no Discord) ----------
const defaultGroup = (c) => c.group || (c.type === "voice" ? "Canais de voz" : "Canais de texto");
// ---------- avisos no canto da tela: mensagem nova (com o Lobby fora da frente) e amigo que ficou online ----------
function cornerNotify(n) {
  const cs = getComputedStyle(document.documentElement);
  const col = (k) => cs.getPropertyValue(k).trim();
  const payload = { ...n, colors: { bg: col("--bg1"), text: col("--text"), muted: col("--muted"), line: col("--line"), accent: col("--accent") } };
  if (payload.avatar) payload.avatar = stillAv(payload.avatar);
  if (payload.avatar && payload.avatar.startsWith("/")) payload.avatar = location.origin + payload.avatar;
  if (window.lobbyDesktop?.notify) return window.lobbyDesktop.notify(payload);
  // no navegador: aviso do sistema
  if (!("Notification" in window)) return;
  const go = () => { const x = new Notification(n.where ? `${n.title} ${n.where}` : n.title, { body: n.body, icon: payload.avatar || undefined, silent: true }); x.onclick = () => { window.focus(); openFromNotify(n); x.close(); }; };
  if (Notification.permission === "granted") go(); else if (Notification.permission !== "denied") Notification.requestPermission().then((p) => p === "granted" && go());
}
function openFromNotify(d) { if (d?.channelId && S.channels?.some((c) => c.id === d.channelId)) openChannel(d.channelId); }
window.lobbyDesktop?.onNotifyOpen?.(openFromNotify);
const notifyLast = new Map();
function maybeNotifyMessage(m) {
  if (audioCfg().notifMsg === false || !S.me || m.bot || m.update || m.authorKey === S.me.uid || !wantsAlert(m)) return;
  if (document.hasFocus() && !document.hidden) return; // o Lobby esta na frente: nao precisa
  const t = Date.now();
  if (t - (notifyLast.get(m.channelId) || 0) < 2500) return; // rajada no mesmo canal: um aviso so
  notifyLast.set(m.channelId, t);
  const who = authorOf(m);
  const ch = S.channels?.find((x) => x.id === m.channelId);
  const body = String(m.text || "").replace(/\s+/g, " ").trim().slice(0, 140) || "mandou um anexo";
  cornerNotify({ kind: "msg", title: who.name || m.author || "Alguém", where: ch ? (ch.dm ? "em privado" : ch.type === "text" ? "em #" + ch.name : "em " + ch.name) : "",
    body, avatar: who.avatar || null, initial: (who.name || m.author || "?").trim()[0]?.toUpperCase(), color: nameColor(m.authorKey, who.color), channelId: m.channelId });
}
let onlineSeen = null;
function notifyOnline(list) {
  const now = new Set(list.filter((u) => statusOf(u) !== "invisible").map((u) => u.uid));
  const prev = onlineSeen;
  onlineSeen = now;
  if (!prev || audioCfg().notifOnline === false || !S.me) return;
  const fresh = list.filter((u) => now.has(u.uid) && !prev.has(u.uid) && u.uid !== S.me.uid && !u.bot);
  if (fresh.length > 4) return; // reconexao: todo mundo chega de uma vez
  for (const u of fresh) cornerNotify({ kind: "online", title: u.name, body: "ficou online", avatar: u.avatar || null, initial: (u.name || "?").trim()[0]?.toUpperCase(), color: nameColor(u.uid, u.color), uid: u.uid });
}
$("#nMsg").onchange = (e) => saveAudio({ notifMsg: e.target.checked });
$("#nOnline").onchange = (e) => saveAudio({ notifOnline: e.target.checked });
$("#nTest").onclick = () => cornerNotify({ kind: "msg", title: S.me?.name || "Lobby", where: "em #geral", body: "É assim que aparece uma mensagem nova.", avatar: S.me?.avatar || null,
  initial: (S.me?.name || "L")[0].toUpperCase(), color: nameColor(S.me?.uid, S.me?.color), channelId: S.current });
let lastChanClick = { id: null, t: 0 };
// categorias fechadas (clique no nome da categoria): fica salvo neste PC
const closedCats = new Set((() => { try { return JSON.parse(localStorage.getItem("lobbyCatsFechadas") || "[]"); } catch { return []; } })());
function renderChannels() {
  if (window.Canais?.hold()) return; // arrastando / renomeando: redesenha quando terminar
  const nav = $("#channels");
  nav.innerHTML = "";
  // o pontinho de nao lido so pula quando aparece; redesenhar a lista nao faz ele pular de novo
  const unreadBefore = renderChannels.unreadShown || new Set();
  renderChannels.unreadShown = new Set(S.unread);
  if (S.bridge?.on) {
    const tag = el("div", "bridge-tag");
    tag.innerHTML = I.discord;
    tag.append(el("span", null, `Conectado ao Discord: ${S.bridge.guild}`));
    nav.append(tag);
  }
  const manage = can("manageChannels");
  const groups = [];
  const fv = new Set(Profile.data.favoritos || []);
  if (S.channels.some((c) => fv.has(c.id))) groups.push({ name: "Favoritos", list: [], fav: true });
  // categorias de verdade (beta-ui item 7): na ordem do servidor, mesmo vazias; canal sem categoria fica no topo
  const top = { name: "", list: [], top: true };
  groups.push(top);
  for (const k of S.cats || []) groups.push({ name: k.name, list: [], cat: k });
  for (const c of S.channels) {
    if (c.dm) continue; // conversas privadas ficam em "Conversas", no topo
    let grp = fv.has(c.id) ? groups[0] : c.cat ? groups.find((x) => x.cat?.id === c.cat) : !c.discord && !c.group ? top : null;
    if (!grp) {
      const g = defaultGroup(c);
      grp = groups.find((x) => !x.cat && !x.fav && !x.top && x.name === g);
      if (!grp) groups.push((grp = { name: g, list: [] }));
    }
    grp.list.push(c);
  }
  V.chanOrder = groups.flatMap((g) => g.list.map((c) => c.id));
  for (const grp of groups) {
    const catKey = grp.cat ? grp.cat.id : grp.top ? "" : grp.fav ? "fav" : "x-" + grp.name;
    if (grp.top) { if (!grp.list.length) continue; }
    const cat = el("div", "cat");
    cat.dataset.catof = catKey;
    if (grp.cat) cat.dataset.cat = grp.cat.id;
    if (grp.top) cat.hidden = true; // sem categoria: sem titulo
    const closed = closedCats.has(grp.name);
    cat.classList.toggle("closed", closed);
    // clicar no nome ou no +/- abre e fecha os canais da categoria ("-" = aberta, "+" = fechada)
    const toggle = () => {
      renderChannels.justToggled = grp.name;
      if (closedCats.has(grp.name)) closedCats.delete(grp.name); else closedCats.add(grp.name);
      try { localStorage.setItem("lobbyCatsFechadas", JSON.stringify([...closedCats])); } catch {}
      renderChannels();
      renderChannels.justToggled = null; // a cascata so roda nesse clique
    };
    const tg = el("button", "cat-toggle");
    tg.type = "button";
    tg.setAttribute("aria-expanded", String(!closed));
    tg.title = closed ? "Mostrar canais" : "Esconder canais";
    tg.append(el("span", null, grp.name));
    if (grp.cat?.private) { const lk = el("i", "ph-fill ph-lock-simple cat-lock"); lk.title = "Categoria privada"; tg.append(lk); }
    tg.onclick = toggle;
    const pm = el("button", "cat-pm");
    pm.type = "button";
    pm.setAttribute("aria-expanded", String(!closed));
    pm.setAttribute("aria-label", (closed ? "Mostrar os canais de " : "Esconder os canais de ") + grp.name);
    pm.title = closed ? "Mostrar canais" : "Esconder canais";
    // beta-ui 14 (F): setinha; fechada = girada para o lado (CSS)
    pm.innerHTML = '<i class="ph-bold ph-caret-down"></i>';
    pm.onclick = toggle;
    const justToggled = renderChannels.justToggled === grp.name;
    if (justToggled) pm.classList.add("flip");
    // passando o mouse: + cria um canal nesta categoria (como no Discord)
    if (manage && grp.cat) {
      const add = el("button", "cat-add");
      add.type = "button";
      add.innerHTML = '<i class="ph-bold ph-plus"></i>';
      add.setAttribute("aria-label", "Criar canal em " + grp.name);
      add.dataset.tip = "Criar canal";
      add.onclick = (e) => { e.stopPropagation(); openNewChannel(grp.list.length && grp.list.every((c) => c.type === "voice") ? "voice" : "text", grp.cat.id); };
      cat.append(tg, add, pm);
    } else cat.append(tg, pm);
    // botao direito: menu da categoria (recolher; quem gerencia: criar canal, renomear, permissoes, excluir)
    if (!grp.top) cat.oncontextmenu = (e) => window.Canais?.catMenu(e, grp, toggle);
    // arrastar a categoria inteira pelo titulo
    if (manage && grp.cat) cat.draggable = true;
    nav.append(cat);
    for (const c of grp.list) {
      // categoria fechada: os canais somem
      if (closed) continue;
      // "ocultar canais silenciados" (menu do servidor): some da lista, menos o que esta aberto
      if (Profile.data.ocultarSilenciados && c.type === "text" && notifMode(c.id) === "none" && c.id !== S.current) continue;
      const b = el("button", "chan");
      b.dataset.id = c.id;
      b.dataset.catof = catKey;
      // arrastar: so canais deste servidor, fora dos favoritos
      if (manage && !c.discord && (grp.cat || grp.top)) {
        b.draggable = true;
        b.dataset.movable = "1";
        const nx = grp.list[grp.list.indexOf(c) + 1];
        if (nx) b.dataset.next = nx.id;
      }
      if (justToggled) { b.classList.add("chan-in"); b.style.setProperty("--i", grp.list.indexOf(c)); }
      if (c.id === S.current) b.classList.add("active");
      if (S.unread.has(c.id)) { b.classList.add("unread"); if (!unreadBefore.has(c.id)) b.classList.add("unread-new"); }
      if (c.topic) b.title = c.topic;
      const icon = el("span", "hash");
      if (c.type === "text" && c.dj) { icon.innerHTML = '<i class="ph-bold ph-music-notes-simple"></i>'; icon.classList.add("dj"); }
      else if (c.dm) { icon.append(avatarEl(S.profiles?.[c.uid] || { name: c.name }, "xs")); icon.classList.add("dm"); }
      else if (c.type === "text") icon.textContent = "#";
      else icon.innerHTML = I.speaker;
      if (c.private) { const lk = el("span", "chan-lk"); lk.innerHTML = '<i class="ph-fill ph-lock-simple"></i>'; icon.append(lk); }
      b.append(icon, el("span", "chan-name", c.name));
      if (c.type === "voice" && c.limit) b.append(el("small", "chan-limit", `${(S.voice[c.id] || []).length}/${c.limit}`));
      if (c.private) b.title = (c.topic ? c.topic + " · " : "") + "Canal privado";
      // mencao: numero vermelho (estilo Discord, beta-ui item 5)
      if (S.unread.has(c.id) && S.mentions.get(c.id) && notifMode(c.id) !== "none") { const mb = el("b", "chan-mention", S.mentions.get(c.id) > 99 ? "99+" : String(S.mentions.get(c.id))); mb.title = "Menções a você"; b.append(mb); }
      if (notifMode(c.id) === "none") { b.classList.add("muted"); const mu = el("i", "ph-bold ph-bell-slash chan-muted"); mu.title = "Silenciado"; b.append(mu); }
      if ((manage || c.my?.gerenciar) && !c.discord && !c.dm) {
        const gear = el("span", "chan-gear");
        gear.title = "Editar canal";
        gear.innerHTML = I.gear;
        gear.onclick = (e) => { e.stopPropagation(); openChannelEdit(c); };
        b.append(gear);
      }
      b.oncontextmenu = (e) => openChannelMenu(e, c);
      b.onclick = () => {
        // dois cliques rapidos numa sala de voz = entra direto (a lista e redesenhada no 1o clique,
        // entao o dblclick nativo nao chega: conta o tempo entre os cliques)
        const now = performance.now();
        const dbl = c.type === "voice" && lastChanClick.id === c.id && now - lastChanClick.t < 400;
        lastChanClick = dbl ? { id: null, t: 0 } : { id: c.id, t: now };
        openChannel(c.id);
        closeDrawers();
        if (dbl && V.channel !== c.id) joinVoice(c.id);
      };
      nav.append(b);
      if (c.type === "voice" && S.voice[c.id]?.length) {
        const ul = el("ul", "vusers");
        ul.dataset.catof = catKey;
        V.seenInRoom ||= new Set();
        for (const u of S.voice[c.id]) {
          const li = el("li");
          li.dataset.speak = u.id;
          const seenKey = c.id + "|" + u.id;
          if (!V.seenInRoom.has(seenKey)) { li.classList.add("enter"); V.seenInRoom.add(seenKey); }
          li.append(crowned(avatarEl(u, "xs"), u.uid, "xs"), styledName(u, u.uid));
          // icone do jogo que a pessoa esta jogando, do lado do nome
          const playing = u.uid !== "bot:kitty" && S.users.find((x) => x.uid === u.uid)?.activity;
          if (playing) li.append(activityIcon(playing));
          if (u.uid === "bot:kitty") { const np = nowPlayingMarquee(c.id); if (np) li.append(np); }
          else { const sn = subnickEl(u.uid, u, "v-sub"); if (sn) li.append(sn); }
          const flags = el("span", "flags");
          if (u.screen) { flags.append(el("span", "live", "AO VIVO")); li.addEventListener("mouseenter", () => showThumb(li, u)); li.addEventListener("mouseleave", hideThumb); }
          if (u.cam) flags.insertAdjacentHTML("beforeend", I.cam);
          if (!u.mic) flags.insertAdjacentHTML("beforeend", I.micOff);
          if (u.deaf) flags.insertAdjacentHTML("beforeend", I.headOff);
          li.append(flags);
          li.oncontextmenu = (e) => openUserMenu(e, u.uid, u);
          li.onclick = (e) => { e.stopPropagation(); openUserCard(e, u.uid, u); };
          ul.append(li);
        }
        nav.append(ul);
      }
    }
  }
}
// KittyBot na sala: "TOCANDO AGORA · musica" correndo ao lado do nome (continua do ponto certo quando a lista e redesenhada)
function nowPlayingMarquee(channelId) {
  const title = window.KittyMusic?.state?.get?.(channelId)?.current?.title;
  if (!title) return null;
  const box = el("span", "np-marquee");
  box.title = "Tocando agora: " + title;
  const run = el("span", "np-run");
  const text = "Tocando agora · " + title;
  run.append(el("span", null, text), el("span", null, text));
  const secs = Math.max(6, text.length * 0.28);
  run.style.animationDuration = secs + "s";
  run.style.animationDelay = -((Date.now() / 1000) % secs) + "s";
  box.append(run);
  return box;
}
// ---------- menu do servidor (clicar no nome, como no Discord) ----------
$("#serverMenuBtn").onclick = (e) => {
  e.stopPropagation();
  const open = document.querySelector(".srv-menu");
  if (open) { open.remove(); $("#serverMenuBtn").classList.remove("open"); return; }
  const m = el("div", "srv-menu");
  const item = (icon, label, run, cls = "") => {
    const b = el("button", cls);
    b.type = "button";
    const mi = el("span", "mi");
    mi.innerHTML = icon;
    b.append(el("span", null, label), mi);
    b.onclick = () => { m.remove(); $("#serverMenuBtn").classList.remove("open"); run(); };
    m.append(b);
  };
  const sep = () => m.append(el("div", "sep"));
  const manage = anyManage();
  const fecha = () => { m.remove(); $("#serverMenuBtn").classList.remove("open"); };
  // cartao do servidor no topo (02-12-2026, opcao 5 dela): capa inteira, nome, quem esta online e os botoes principais
  const seen = new Set();
  const on = S.users.filter((u) => { const k = keyOf(u); if (seen.has(k) || u.uid?.startsWith("bot:")) return false; seen.add(k); return u.uid === S.me?.uid || statusOf(u) !== "invisible"; });
  const onIds = new Set(on.map((u) => u.uid));
  const membros = on.length + Object.entries(S.profiles || {}).filter(([uid, p]) => p?.name && !onIds.has(uid) && !uid.startsWith("bot:")).length;
  const card = el("div", "lc-cover srv-card" + (S.serverBanner ? "" : " grad"));
  if (S.serverBanner) card.style.backgroundImage = `url("${S.serverBanner}")`;
  const tx = el("div", "srv-card-tx");
  const st = el("div", "srv-card-st");
  st.innerHTML = `<span><i class="srv-dot on"></i><b>${on.length}</b> online</span><span><i class="srv-dot"></i><b>${membros}</b> ${membros === 1 ? "membro" : "membros"}</span>`;
  const avs = el("div", "srv-card-avs");
  for (const u of on.slice(0, 6)) avs.append(avatarEl(u, "xs"));
  const acts = el("div", "srv-card-acts");
  const conv = el("button", "btn primary");
  conv.type = "button";
  conv.innerHTML = '<i class="ph-bold ph-user-plus"></i> Convidar';
  conv.onclick = () => { fecha(); $("#inviteBtn").click(); };
  const iconBtn = (icon, title, run) => { const b = el("button", "icon-btn"); b.type = "button"; b.title = title; b.setAttribute("aria-label", title); b.innerHTML = icon; b.onclick = run; acts.append(b); };
  acts.append(conv);
  iconBtn('<i class="ph-bold ph-link"></i>', "Copiar código do servidor", async () => {
    try { const c = await (await fetch("/auth/config")).json(); await navigator.clipboard.writeText(c.codigo); toast("Código copiado."); } catch {}
  });
  if (manage) iconBtn('<i class="ph-bold ph-gear"></i>', "Configurações do servidor", () => { fecha(); openServerSettings(); });
  tx.append(el("b", "srv-card-name", $("#serverName").textContent || "Servidor"), st, avs, acts);
  card.append(tx);
  m.append(card);
  if (manage) {
    if (can("manageRoles")) { item('<i class="ph-bold ph-crown-simple"></i>', "Cargos", () => { openServerSettings(); showServerPane("cargos"); }); sep(); }
    if (can("manageChannels")) {
      item('<i class="ph-bold ph-plus-circle"></i>', "Criar canal", () => openNewChannel("text"));
      item('<i class="ph-bold ph-folder-plus"></i>', "Criar categoria", () => window.Canais?.newCategory());
    }
    sep();
  }
  item('<i class="ph-bold ph-bell"></i>', "Notificações", () => { openSettings(); showPane("avisos"); });
  item(Profile.data.ocultarSilenciados ? '<i class="ph-fill ph-check-square"></i>' : '<i class="ph-bold ph-square"></i>', "Ocultar canais silenciados", () => { Profile.save({ ocultarSilenciados: !Profile.data.ocultarSilenciados }); renderChannels(); });
  sep();
  item('<i class="ph-bold ph-pencil-simple"></i>', "Editar meu perfil", () => { openSettings(); showPane("perfil"); });
  if (PATCH_NOTES[0]) item('<i class="ph-bold ph-sparkle"></i>', "Novidades do Lobby", () => openPatchNotes(false));
  if (window.lobbyDesktop) { sep(); item('<i class="ph-bold ph-sign-out"></i>', "Sair do servidor", () => { leaveVoice(); window.lobbyDesktop.voltar(); }, "danger"); }
  document.body.append(m);
  const r = $("#serverMenuBtn").getBoundingClientRect();
  m.style.left = r.left + "px";
  m.style.top = r.bottom + 6 + "px";
  m.style.width = Math.max(300, r.width) + "px";
  $("#serverMenuBtn").classList.add("open");
  setTimeout(() => document.addEventListener("pointerdown", function off(ev) {
    if (!m.contains(ev.target) && !$("#serverMenuBtn").contains(ev.target)) { m.remove(); $("#serverMenuBtn").classList.remove("open"); }
    if (!m.isConnected) document.removeEventListener("pointerdown", off);
  }), 0);
};

// ---------- capa do servidor ----------
function renderServerBanner() {
  const head = $("#serverHead");
  head.classList.toggle("has-banner", !!S.serverBanner);
  head.style.backgroundImage = S.serverBanner ? `url("${S.serverBanner}")` : "";
  const pv = $("#srvBannerPreview");
  pv.style.backgroundImage = S.serverBanner ? `url("${S.serverBanner}")` : "";
  pv.classList.toggle("img", !!S.serverBanner);
  $("#srvBannerRemove").hidden = !S.serverBanner;
}
// foto larga: reduz para no maximo 1280px de largura (GIF fica intacto para continuar animado)
// GIF animado vai inteiro (ate 15 MB); foto parada passa pelo ajuste (posicao e zoom) e sai ja no tamanho certo
const GIF_MAX = 15 * 1024 * 1024, PHOTO_MAX = 30 * 1024 * 1024;
async function readImageFile(f, crop) {
  if (!/^image\/(png|jpeg|gif|webp)$/.test(f.type)) { LobbyUI.alert("Use PNG, JPG, WEBP ou GIF."); return null; }
  const gif = f.type === "image/gif";
  if (gif && f.size > GIF_MAX) { LobbyUI.alert(`Esse GIF tem ${(f.size / 1048576).toFixed(1).replace(".", ",")} MB. O máximo é 15 MB.`, "GIF grande demais"); return null; }
  if (!gif && f.size > PHOTO_MAX) { LobbyUI.alert("O máximo para fotos é 30 MB.", "Imagem grande demais"); return null; }
  const data = await new Promise((res) => { const rd = new FileReader(); rd.onload = () => res(rd.result); rd.readAsDataURL(f); });
  if (!gif) return cropImage(data, crop);
  if (!crop || !window.ImageDecoder) return data;
  return cropGif(f, data, crop);
}
// GIF animado: a pessoa escolhe o recorte no primeiro quadro (o GIF fica animando na janela) e o app recorta todos
async function cropGif(f, data, crop) {
  const r = await cropImage(data, { ...crop, rect: true });
  if (!r) return null;
  // recorte do tamanho inteiro (nao mexeu): manda o GIF original, sem perder qualidade
  if (r.sx < 1 && r.sy < 1 && Math.abs(r.sw - r.iw) < 2 && Math.abs(r.sh - r.ih) < 2) return data;
  toast("Ajustando o GIF…");
  try {
    const dec = new ImageDecoder({ data: await f.arrayBuffer(), type: "image/gif" });
    await dec.tracks.ready;
    const count = Math.min(dec.tracks.selectedTrack?.frameCount || 1, 300);
    const frames = [];
    let total = 0;
    for (let i = 0; i < count; i++) {
      const { image } = await dec.decode({ frameIndex: i });
      frames.push(image);
      total += image.duration || 100000;
    }
    const delay = Math.max(2, Math.round(total / frames.length / 10000)); // microssegundos -> centesimos
    const aspect = crop.aspect || 1;
    for (const w of [Math.min(crop.outW || 512, 640), 480, 320]) {
      const h = Math.round(w / aspect);
      const c = document.createElement("canvas"); c.width = w; c.height = h;
      const g = c.getContext("2d", { willReadFrequently: true });
      const out = [];
      for (const fr of frames) { g.clearRect(0, 0, w, h); g.drawImage(fr, r.sx, r.sy, r.sw, r.sh, 0, 0, w, h); out.push(g.getImageData(0, 0, w, h).data); }
      const bytes = await LobbyGif.encode(out, w, h, { delay });
      if (bytes.length <= 14.5 * 1024 * 1024) {
        frames.forEach((x) => x.close?.());
        return await new Promise((res) => { const rd = new FileReader(); rd.onload = () => res(rd.result); rd.readAsDataURL(new Blob([bytes], { type: "image/gif" })); });
      }
    }
    frames.forEach((x) => x.close?.());
    LobbyUI.alert("O GIF ficou grande demais depois do ajuste. Tente um GIF menor.");
    return null;
  } catch (e) { console.warn("recorte do GIF", e); return data; }
}
// formatos de cada imagem do app (proporcao, cantos da moldura e largura final)
const CROP = {
  avatar: { title: "Ajustar foto", aspect: 1, mask: "50%", outW: 512 },
  banner: { title: "Ajustar capa", aspect: 3, mask: "0px", outW: 1200 },
  srvIcon: { title: "Ajustar foto do servidor", aspect: 1, mask: "24%", outW: 256 },
  srvBanner: { title: "Ajustar capa do servidor", aspect: 16 / 9, mask: "0px", outW: 1280 },
};
// janela de ajuste: arrastar posiciona, a barra (ou a rodinha do mouse) da zoom. Devolve a imagem recortada ou null.
function cropImage(dataUrl, { title = "Ajustar imagem", aspect = 1, mask = "0px", outW = 512, rect = false } = {}) {
  return new Promise((resolve) => {
    const d = $("#cropDialog"), view = $("#cropView"), img = $("#cropImg"), zoom = $("#cropZoom");
    $("#cropTitle").textContent = title;
    let vw = aspect >= 1 ? 420 : 300 * aspect, vh = vw / aspect;
    if (vh > 300) { vh = 300; vw = vh * aspect; }
    const fit = Math.min(1, (window.innerWidth - 96) / vw);
    vw = Math.round(vw * fit); vh = Math.round(vh * fit);
    view.style.width = vw + "px"; view.style.height = vh + "px";
    view.style.setProperty("--mask", mask);
    let iw = 0, ih = 0, min = 1, s = 1, x = 0, y = 0;
    const paint = () => {
      x = Math.min(0, Math.max(vw - iw * s, x)); y = Math.min(0, Math.max(vh - ih * s, y));
      img.style.width = iw * s + "px"; img.style.height = ih * s + "px";
      img.style.transform = `translate(${x}px, ${y}px)`;
      zoom.value = s / min;
      $("#cropPct").textContent = Math.round((s / min) * 100) + "%";
    };
    // zoom em volta de um ponto da moldura (o meio, ou onde esta o mouse)
    const zoomTo = (k, cx = vw / 2, cy = vh / 2) => {
      const ns = min * Math.min(4, Math.max(1, k));
      x = cx - ((cx - x) / s) * ns; y = cy - ((cy - y) / s) * ns; s = ns;
      paint();
    };
    img.onload = () => {
      iw = img.naturalWidth; ih = img.naturalHeight;
      min = s = Math.max(vw / iw, vh / ih);
      x = (vw - iw * s) / 2; y = (vh - ih * s) / 2;
      paint();
    };
    img.src = dataUrl;
    let drag = null;
    view.onpointerdown = (e) => { drag = { px: e.clientX, py: e.clientY, x, y }; view.setPointerCapture(e.pointerId); view.classList.add("grab"); };
    view.onpointermove = (e) => { if (!drag) return; x = drag.x + e.clientX - drag.px; y = drag.y + e.clientY - drag.py; paint(); };
    view.onpointerup = view.onpointercancel = () => { drag = null; view.classList.remove("grab"); };
    view.onwheel = (e) => { e.preventDefault(); const r = view.getBoundingClientRect(); zoomTo((s / min) * (e.deltaY < 0 ? 1.08 : 1 / 1.08), e.clientX - r.left, e.clientY - r.top); };
    view.onkeydown = (e) => {
      const step = e.shiftKey ? 20 : 4, k = { ArrowLeft: [step, 0], ArrowRight: [-step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] }[e.key];
      if (k) { e.preventDefault(); x += k[0]; y += k[1]; paint(); }
    };
    zoom.oninput = () => zoomTo(Number(zoom.value));
    $("#cropMinus").onclick = () => zoomTo(s / min - 0.25);
    $("#cropPlus").onclick = () => zoomTo(s / min + 0.25);
    d.onclose = () => {
      img.onload = null;
      if (d.returnValue !== "ok" || !iw) { img.removeAttribute("src"); return resolve(null); }
      if (rect) { img.removeAttribute("src"); return resolve({ sx: -x / s, sy: -y / s, sw: vw / s, sh: vh / s, iw, ih }); }
      const c = document.createElement("canvas");
      c.width = outW; c.height = Math.round(outW / aspect);
      const g = c.getContext("2d");
      g.imageSmoothingQuality = "high";
      g.drawImage(img, -x / s, -y / s, vw / s, vh / s, 0, 0, c.width, c.height);
      img.removeAttribute("src");
      resolve(c.toDataURL("image/webp", 0.9));
    };
    d.returnValue = "";
    d.showModal();
    view.focus({ preventScroll: true });
  });
}
$("#srvBannerFile").addEventListener("change", async (ev) => {
  const f = ev.target.files[0];
  ev.target.value = "";
  if (!f) return;
  // video: a pessoa escolhe um trecho curto e ele vira GIF (recortado em 16:9)
  const data = /^video\//.test(f.type) ? await videoToGif(f, 16 / 9) : await readImageFile(f, CROP.srvBanner);
  if (!data) return;
  S.socket.emit("server-banner", data, (r) => (r?.ok ? toast("Capa do servidor atualizada.") : LobbyUI.alert(r?.erro || "Não foi possível atualizar a capa.")));
});
// ---- trecho de video -> GIF (capa do servidor) ----
// escolhe comeco e duracao com o video tocando em loop; depois tira os quadros (12 por segundo) e monta o GIF
function videoToGif(file, aspect, { as = "gif" } = {}) {
  return new Promise((resolve) => {
    const d = $("#clipDialog"), v = $("#clipVideo"), start = $("#clipStart"), status = $("#clipStatus"), okBtn = $("#clipOk");
    const url = URL.createObjectURL(file);
    let busy = false, done = false;
    const len = () => Number(document.querySelector('input[name="clipLen"]:checked')?.value || 3);
    const fmt = (t) => t.toFixed(1).replace(".", ",") + " s";
    const loop = () => { if (!busy && v.currentTime >= Number(start.value) + len()) v.currentTime = Number(start.value); };
    const clampStart = () => { const max = Math.max(0, (v.duration || 0) - len()); start.max = String(max); if (Number(start.value) > max) start.value = String(max); $("#clipStartTx").textContent = fmt(Number(start.value)); };
    v.src = url;
    v.loop = false;
    $(".clip-view").style.aspectRatio = String(aspect);
    // recorte: zoom (1 = cobre tudo) e centro (0..1 do video); a previa desenha o recorte num canvas
    let z = 1, cx = 0.5, cy = 0.5, raf = 0;
    const view = $(".clip-view"), cv = $("#clipCanvas"), zoom = $("#clipZoom");
    zoom.value = "1";
    const rectOf = (w, h) => {
      const vw = v.videoWidth || 1, vh = v.videoHeight || 1;
      const sc = Math.max(w / vw, h / vh) * z, sw = w / sc, sh = h / sc;
      const sx = Math.min(vw - sw, Math.max(0, cx * vw - sw / 2)), sy = Math.min(vh - sh, Math.max(0, cy * vh - sh / 2));
      return [sx, sy, sw, sh];
    };
    const draw = () => {
      raf = requestAnimationFrame(draw);
      if (!v.videoWidth) return;
      const r = view.getBoundingClientRect();
      const W = Math.round(r.width * devicePixelRatio), H = Math.round(r.height * devicePixelRatio);
      if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
      cv.getContext("2d").drawImage(v, ...rectOf(W, H), 0, 0, W, H);
    };
    raf = requestAnimationFrame(draw);
    let drag = null;
    view.onpointerdown = (e) => { drag = { x: e.clientX, y: e.clientY, cx, cy }; view.setPointerCapture(e.pointerId); view.classList.add("grab"); };
    view.onpointermove = (e) => {
      if (!drag || !v.videoWidth) return;
      const r = view.getBoundingClientRect(), [, , sw, sh] = rectOf(r.width, r.height);
      cx = drag.cx - ((e.clientX - drag.x) * (sw / r.width)) / v.videoWidth;
      cy = drag.cy - ((e.clientY - drag.y) * (sh / r.height)) / v.videoHeight;
      const [sx, sy] = rectOf(r.width, r.height);
      cx = (sx + sw / 2) / v.videoWidth; cy = (sy + sh / 2) / v.videoHeight;
    };
    view.onpointerup = view.onpointercancel = () => { drag = null; view.classList.remove("grab"); };
    view.onwheel = (e) => { e.preventDefault(); z = Math.min(4, Math.max(1, z * (e.deltaY < 0 ? 1.08 : 1 / 1.08))); zoom.value = String(z); };
    zoom.oninput = () => { z = Number(zoom.value); };
    $("#clipDialog h3").textContent = as === "video" ? "Ajustar o vídeo da foto de perfil" : aspect > 2 ? "Escolher o trecho da capa do perfil" : "Escolher o trecho da capa";
    $("#clipDialog .sh-sub").textContent = as === "video" ? "Arraste para posicionar, use o zoom e escolha o trecho. Ele repete sem parar, sem som." : "Arraste o vídeo para posicionar e use o zoom. O trecho vira um GIF que repete sem parar, sem som.";
    $(".clip-view").classList.toggle("round", as === "video" && aspect === 1);
    $("#clipOk").textContent = as === "video" ? "Usar este trecho" : "Criar GIF";
    status.textContent = "";
    okBtn.disabled = false;
    v.onloadedmetadata = () => { clampStart(); v.currentTime = 0; v.play().catch(() => {}); };
    v.ontimeupdate = loop;
    v.onended = () => { v.currentTime = Number(start.value); v.play().catch(() => {}); };
    start.oninput = () => { clampStart(); v.currentTime = Number(start.value); v.play().catch(() => {}); };
    document.querySelectorAll('input[name="clipLen"]').forEach((i) => (i.onchange = () => { clampStart(); v.currentTime = Number(start.value); }));
    const finish = (val) => { if (done) return; done = true; cancelAnimationFrame(raf); v.pause(); v.removeAttribute("src"); v.load(); URL.revokeObjectURL(url); d.close(); resolve(val); };
    okBtn.onclick = async (e) => {
      e.preventDefault();
      if (busy) return;
      busy = true; okBtn.disabled = true; v.pause();
      try {
        const t0 = Number(start.value), dur = Math.min(len(), (v.duration || len()) - t0);
        // foto de perfil em video: grava o recorte escolhido como video (mais nitido que GIF), mais a imagem parada
        if (as === "video") {
          const W = 512, H = Math.round(W / aspect);
          const c = document.createElement("canvas"); c.width = W; c.height = H;
          const g = c.getContext("2d");
          v.currentTime = t0;
          await new Promise((r) => { const ok = () => { v.removeEventListener("seeked", ok); r(); }; v.addEventListener("seeked", ok); setTimeout(ok, 1500); });
          g.drawImage(v, ...rectOf(W, H), 0, 0, W, H);
          const poster = c.toDataURL("image/webp", 0.9);
          const mime = ["video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm"].find((m) => MediaRecorder.isTypeSupported(m));
          const rec = new MediaRecorder(c.captureStream(30), { mimeType: mime, videoBitsPerSecond: 2500000 });
          const parts = [];
          rec.ondataavailable = (ev) => ev.data.size && parts.push(ev.data);
          const stopped = new Promise((r) => (rec.onstop = r));
          let raf2 = 0;
          const paint = () => { g.drawImage(v, ...rectOf(W, H), 0, 0, W, H); const left = Math.max(0, t0 + dur - v.currentTime); status.textContent = `Gravando o recorte… ${Math.ceil(left)} s`; if (v.currentTime >= t0 + dur || v.ended) { rec.state !== "inactive" && rec.stop(); return; } raf2 = requestAnimationFrame(paint); };
          rec.start(250);
          v.onended = null; v.ontimeupdate = null;
          await v.play().catch(() => {});
          raf2 = requestAnimationFrame(paint);
          await stopped;
          cancelAnimationFrame(raf2); v.pause();
          const blob = new Blob(parts, { type: "video/webm" });
          if (blob.size > 6 * 1024 * 1024) { status.textContent = "O vídeo ficou grande demais. Escolha um trecho mais curto."; busy = false; okBtn.disabled = false; return; }
          const video = await new Promise((r) => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(blob); });
          return finish({ video, poster });
        }
        // tenta grande; se passar de 15 MB, refaz menor
        for (const [w, fps] of [[640, 12], [480, 10], [360, 8]]) {
          const h = Math.round(w / aspect);
          const c = document.createElement("canvas"); c.width = w; c.height = h;
          const g = c.getContext("2d", { willReadFrequently: true });
          const [sx, sy, sw, sh] = rectOf(w, h);
          const n = Math.max(2, Math.round(dur * fps)), frames = [];
          for (let i = 0; i < n; i++) {
            status.textContent = `Pegando os quadros… ${Math.round((i / n) * 100)}%`;
            v.currentTime = t0 + i / fps;
            await new Promise((r) => { const ok = () => { v.removeEventListener("seeked", ok); r(); }; v.addEventListener("seeked", ok); setTimeout(ok, 1500); });
            g.drawImage(v, sx, sy, sw, sh, 0, 0, w, h);
            frames.push(g.getImageData(0, 0, w, h).data);
          }
          const bytes = await LobbyGif.encode(frames, w, h, { delay: Math.round(100 / fps), onProgress: (p) => (status.textContent = `Montando o GIF… ${Math.round(p * 100)}%`) });
          if (bytes.length <= 14.5 * 1024 * 1024) {
            const data = await new Promise((r) => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(new Blob([bytes], { type: "image/gif" })); });
            return finish(data);
          }
        }
        status.textContent = "O GIF ficou grande demais. Escolha um trecho mais curto.";
      } catch (err) { status.textContent = "Não foi possível converter este vídeo. Use um arquivo MP4 ou WebM."; console.warn("video->gif", err); }
      busy = false; okBtn.disabled = false;
    };
    d.addEventListener("close", () => finish(null), { once: true });
    d.showModal();
  });
}
$("#srvBannerRemove").onclick = async () => {
  if (await LobbyUI.confirm("Remover a capa do servidor?", { ok: "Tirar", danger: true })) S.socket.emit("server-banner", null);
};
$("#srvNameInput").addEventListener("change", () => $("#srvNameSave").click());
$("#srvNameInput").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); $("#srvNameInput").blur(); } });
$("#srvNameSave").onclick = () => {
  const n = $("#srvNameInput").value.trim();
  if (!n) return;
  S.socket.emit("server-name", n, (r) => (r?.ok ? toast("Nome do servidor atualizado.") : LobbyUI.alert("Não foi possível salvar o nome.")));
};

// ---------- capa do perfil ----------
function renderProfileBanner() {
  if (!draft) return;
  const src = draft.banner === undefined ? S.me.banner : draft.banner;
  paintCardPreviews();
  $("#setBannerRemove").hidden = !src;
}
$("#setBannerFile").addEventListener("change", async (ev) => {
  const f = ev.target.files[0];
  ev.target.value = "";
  if (!f) return;
  // video: escolhe um trecho curto e ele vira GIF na proporcao da capa (3:1)
  const data = /^video\//.test(f.type) ? await videoToGif(f, 3) : await readImageFile(f, CROP.banner);
  if (!data) return;
  draft.banner = data;
  renderProfileBanner();
});
$("#setBannerRemove").onclick = () => { draft.banner = null; renderProfileBanner(); };

function openChannel(id) {
  const c = S.channels.find((x) => x.id === id);
  if (!c) return;
  const changed = S.current !== id;
  if (changed && (S.editing || S.replyTo)) cancelCompose();
  if (changed) S.divAt = ReadMark.get(id) || null; // de onde eu parei (nada na primeira vez no canal)
  // faixa "N mensagens novas desde HH:MM · Marcar como lida" (beta-ui item 5)
  if (changed) S.band = S.unread.has(id) && S.unreadN.get(id) ? { n: S.unreadN.get(id), at: S.divAt } : null;
  S.current = id;
  store.set("canal", id);
  S.unread.delete(id);
  if (S.dmCount?.delete(id)) Nav.renderSoon();
  Unread.clear(id);
  renderChannels();
  $("#chanName").textContent = c.name;
  $("#chanTopic").textContent = c.topic || "";
  if (c.type === "text") {
    $("#chanIcon").textContent = c.dm ? "@" : "#";
    $("#pinsBtn").hidden = !!c.discord;
    renderNotifBtn();
    $("#textView").hidden = false;
    $("#voiceView").hidden = true;
    renderUnreadBand();
    const noSend = !!c.my && !c.my.enviar;
    $("#msgInput").disabled = noSend;
    $("#plusBtn").hidden = noSend || (!!c.my && !c.my.arquivos);
    $("#msgInput").placeholder = noSend ? `Você não tem permissão para enviar mensagens em #${c.name}` : c.discord ? `Conversar em #${c.name} (vai para o Discord)` : c.dm ? `Conversar com ${c.name}` : c.dj ? `Cole um link do YouTube, Spotify ou SoundCloud para tocar em #${c.name}` : `Conversar em #${c.name}`;
    S.typing.clear();
    renderTyping();
    if (S.messages[id]) renderMessages();
    else {
      // carregando: linhas "fantasma" no lugar das mensagens
      $("#messages").innerHTML = '<div class="msg-skel" aria-hidden="true"><i class="a"></i><i class="l1"></i><i class="l2"></i><i class="l3"></i></div>'.repeat(4);
      S.socket.emit("history", id, (list) => {
        S.messages[id] = list;
        if (S.current === id) renderMessages();
      });
    }
    if (matchMedia("(min-width: 861px)").matches) $("#msgInput").focus();
  } else {
    $("#chanIcon").innerHTML = I.speaker;
    $("#textView").hidden = true;
    $("#voiceView").hidden = false;
    renderVoiceView();
  }
  if (changed) V.memPeek = false;
  if (changed) Live.onChannel(c);
  else Live.sync();
  applyVoiceMembers();
  if (c.type === "text" && c.dj) $("#chanIcon").innerHTML = '<i class="ph-bold ph-music-notes-simple"></i>';
  window.KittyMusic?.onChannel();
  // troca de canal: o conteudo entra deslizando de leve
  if (changed) swapIn(c.type === "text" ? $("#messages") : $("#voiceView"));
}
function swapIn(node) {
  if (!node || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  node.classList.remove("swap-in");
  void node.offsetWidth;
  node.classList.add("swap-in");
  node.addEventListener("animationend", () => node.classList.remove("swap-in"), { once: true });
}

// ---------- mensagens ----------
const fmtTime = (t) => new Date(t).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
const fmtDay = (t) => {
  const d = new Date(t), now = new Date();
  if (d.toDateString() === now.toDateString()) return "Hoje às " + fmtTime(t);
  const y = new Date(now); y.setDate(now.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return "Ontem às " + fmtTime(t);
  return d.toLocaleDateString("pt-BR") + " " + fmtTime(t);
};
const keyOf = (u) => u.uid || (u.discord ? "d:" + u.discord : "n:" + u.name);
// nome, cor e foto atuais de quem escreveu (se trocou depois, aparece o novo)
const authorOf = (m) => S.profiles[m.authorKey] || { name: m.author, color: m.color, avatar: m.avatar };

// ---------- novidades (patch notes): barrinha no topo + janela com tudo ----------
// as notas ficam em public/patch-notes.json (o servidor usa o mesmo arquivo para o aviso no chat)
let PATCH_NOTES = [];
const patchNotesReady = fetch("/patch-notes.json").then((r) => r.json()).then((j) => { PATCH_NOTES = Array.isArray(j) ? j : []; }).catch(() => {});
function renderPatchBar() {
  // a faixa que rolava sem parar saiu: as novidades ficam na pilula da barra de cima e no menu do servidor
  $("#patchBar").hidden = true;
  return;
  const last = PATCH_NOTES[0];
  $("#pbTag").textContent = `v${last.v}`;
  const run = $("#pbRun");
  run.innerHTML = "";
  // duas copias seguidas: a animacao anda metade e recomeca sem pulo
  for (let k = 0; k < 2; k++) {
    const seq = el("span", "pb-seq");
    // so o aviso e o numero da versao (a lista fica na janela de novidades)
    for (let r = 0; r < 4; r++) seq.append(el("span", "pb-item", `Atualização nova: Lobby v${last.v} · clique para ver o que mudou`), el("span", "pb-sep", "✦"));
    run.append(seq);
  }
  run.style.setProperty("--pb-dur", "40s");
}
// cada novidade: texto simples (versoes antigas) ou { t: titulo curto, d: explicacao }
const noteTitle = (x) => (typeof x === "string" ? x : x.t);
// Janela de Novidades (04-12-2026, escolha N2 dela): a primeira novidade em destaque no alto (titulo em serifa, texto,
// disquinho girando com o icone dela) e as outras em cartoes de 2 colunas com o texto inteiro. Versoes anteriores
// ficam escondidas: "Ver versoes anteriores" no rodape mostra embaixo, so com os titulos.
const noteIcon = (x) => "ph-" + (/^[a-z-]+$/.test(x?.i || "") ? x.i : "sparkle");
function openPatchNotes(isNew = false) {
  const p0 = PATCH_NOTES[0];
  const n = (k) => `${k} ${k === 1 ? "novidade" : "novidades"}`;
  const [hero, ...rest] = p0.itens;
  $("#patchDialog").classList.toggle("is-new", isNew);
  $("#pdEyebrow").textContent = `${isNew ? "Seu Lobby atualizou" : "Novidades"} · v${p0.v}`;
  $("#pdTitle").textContent = noteTitle(hero || "Lobby");
  $("#pdLead").textContent = typeof hero === "object" ? hero.d || "" : "";
  $("#pdDate").textContent = `${p0.data} · ${n(p0.itens.length)}`;
  $("#pdArtIc").className = "ph-fill " + noteIcon(hero);
  const list = $("#patchList");
  list.innerHTML = "";
  const ul = el("ul", "pd-now");
  for (const x of rest) {
    const li = el("li", "pd-it");
    li.append(el("i", "ph-bold " + noteIcon(x)), el("b", null, noteTitle(x)));
    if (typeof x === "object" && x.d) li.append(el("p", "pd-it-d", x.d));
    ul.append(li);
  }
  if (rest.length) list.append(ul);
  const old = el("div", "pd-olds");
  old.hidden = true;
  if (PATCH_NOTES.length > 1) old.append(el("p", "pd-old-h", "Versões anteriores"));
  list.append(old);
  $("#pdOldBtn").hidden = PATCH_NOTES.length < 2;
  $("#pdOldBtn").textContent = "Ver versões anteriores";
  $("#pdOldBtn").onclick = () => {
    old.hidden = !old.hidden;
    $("#pdOldBtn").textContent = old.hidden ? "Ver versões anteriores" : "Esconder versões anteriores";
    if (!old.hidden) old.scrollIntoView({ block: "start", behavior: "smooth" });
  };
  for (const p of PATCH_NOTES.slice(1)) {
    const d = el("details", "pd-old");
    const sm = el("summary");
    sm.append(el("b", null, `v${p.v}`), el("span", null, `${p.data} · ${n(p.itens.length)}`));
    const ol = el("ul");
    for (const x of p.itens) ol.append(el("li", null, noteTitle(x)));
    d.append(sm, ol);
    old.append(d);
  }
  $("#patchDialog").showModal();
  list.scrollTop = 0;
  // viu esta versao: tira o selo de "nova" da barrinha
  if (Profile.data.versaoVista !== p0.v) Profile.save({ versaoVista: p0.v });
  if (updState === "notes") { updState = null; renderUpdBtn(); }
  $("#patchBar").classList.remove("unseen");
}
$("#patchBar").onclick = () => openPatchNotes(false);
// ---------- botao de atualizacao na barra de cima do app (nao posta mais no chat) ----------
// "update" = tem versao nova para baixar (o app de quem entrou e mais velho que o do dono do servidor)
// "notes"  = acabou de atualizar: mostra as novidades
let updState = null;
let updBarLater = false, updBarOpen = false, updBusy = ""; // faixa de versao nova (U3), mais abaixo
let updForce = 0, updForceT = 0; // hora em que o app de PC reinicia sozinho para atualizar (0 = nao vai)
let ghUpdate = null; // versao nova no GitHub: fica so o botao; a janela abre quando a pessoa clica
const updBtn = el("button", "upd-pill");
updBtn.type = "button";
updBtn.hidden = true;
function renderUpdBtn() {
  const tb = document.getElementById("lobby-tb");
  const host = tb || document.querySelector(".topbar");
  if (host && updBtn.parentNode !== host) host.append(updBtn);
  updBtn.classList.toggle("in-tb", !!tb);
  // 02-12-2026 (pedido dela): "Novidades" fica sempre na barra, para conferir o que veio na ultima atualizacao
  const st = updState || (PATCH_NOTES[0] ? "notes" : null);
  updBtn.classList.toggle("update", st === "update");
  updBtn.classList.toggle("notes", st === "notes");
  updBtn.hidden = !st || (st === "update" && !updBarLater); // versao nova: a faixa no topo (U3) no lugar da pilula
  renderUpdBar();
  updBtn.disabled = false;
  if (st === "update") { updBtn.innerHTML = '<i class="ph-fill ph-arrow-circle-down"></i><span>Atualização disponível</span>'; updBtn.title = "Baixar a versão nova do Lobby (ele fecha e abre sozinho)"; }
  else if (st === "notes") { updBtn.innerHTML = `<i class="ph-fill ph-sparkle"></i><span>Novidades da v${PATCH_NOTES[0]?.v || ""}</span>`; updBtn.title = "Ver o que mudou nesta versão"; }
}
updBtn.onclick = () => {
  if (updState !== "update") { openPatchNotes(false); return; }
  updBarLater = false; // "Depois" escondeu a faixa: a pilula verde traz ela de volta
  renderUpdBtn();
};
// ---------- faixa de versao nova no topo do app (04-12-2026, escolha U3 dela) ----------
// "Lobby vX disponivel · N novidades · Ver o que muda" (abre a lista embaixo) · Depois · Atualizar e reabrir.
// Substitui a janela do meio da tela (UpdModal). "Depois" esconde a faixa e deixa a pilula verde na barra.
async function runUpdate() {
  if (updBusy === "baixando" || !window.lobbyDesktop) return;
  updBusy = "baixando"; renderUpdBar();
  let r = ghUpdate && window.lobbyDesktop.updateGo ? await window.lobbyDesktop.updateGo().catch(() => null) : null;
  if (r?.status !== "baixando" && window.lobbyDesktop.updateNow) r = await window.lobbyDesktop.updateNow().catch(() => ({ status: "erro" }));
  if (r?.status !== "baixando" && window.lobbyDesktop.updateFromGithub) r = await window.lobbyDesktop.updateFromGithub().catch(() => r);
  if (r?.status === "baixando") return;
  if (r?.status === "atual") { updBusy = ""; updState = null; renderUpdBtn(); toast("Seu Lobby já está na versão mais nova."); return; }
  updBusy = "erro"; renderUpdBar();
}
function renderUpdBar() {
  const bar = document.getElementById("updBar");
  if (!bar) return;
  const show = updState === "update" && !updBarLater;
  bar.hidden = !show;
  if (!show) { bar.innerHTML = ""; return; }
  const news = (ghUpdate?.novidades || []).filter(Boolean);
  const n = news.length;
  bar.innerHTML = "";
  const ic = el("span", "ub-ic");
  ic.innerHTML = '<i class="ph-bold ph-arrow-circle-down"></i>';
  bar.append(ic, el("b", null, ghUpdate?.versao ? `Lobby v${String(ghUpdate.versao).replace(/^v/i, "")} disponível` : "Versão nova do Lobby disponível"));
  if (n) {
    bar.append(el("span", "ub-n", `· ${n} ${n > 1 ? "novidades" : "novidade"}`));
    const see = el("button", "ub-see", updBarOpen ? "Esconder" : "Ver o que muda");
    see.type = "button";
    see.setAttribute("aria-expanded", String(updBarOpen));
    see.onclick = () => { updBarOpen = !updBarOpen; renderUpdBar(); };
    bar.append(see);
  }
  bar.append(el("span", "ub-sp"));
  const forcaSeg = updForce ? Math.max(0, Math.ceil((updForce - Date.now()) / 1000)) : 0;
  if (updBusy === "baixando") bar.append(el("span", "ub-n", "Baixando · o Lobby fecha e abre de novo sozinho"));
  else if (updForce) {
    // versao nova ja baixada, fora de call: o app de PC reinicia sozinho (em call ele espera a pessoa sair)
    bar.append(el("span", "ub-n ub-forca", forcaSeg ? `O Lobby reinicia sozinho em ${forcaSeg} s para atualizar` : "Reiniciando…"));
    const go = el("button", "btn primary sm", "Reiniciar agora");
    go.type = "button";
    go.onclick = () => { updBusy = "baixando"; window.lobbyDesktop?.updateApplyNow?.(); renderUpdBar(); };
    bar.append(go);
  } else {
    const later = el("button", "btn ghost sm", "Depois");
    later.type = "button";
    later.onclick = () => { updBarLater = true; updBarOpen = false; renderUpdBtn(); };
    const go = el("button", "btn primary sm", updBusy === "erro" ? "Tentar de novo" : "Atualizar e reabrir");
    go.type = "button";
    go.title = "O Lobby fecha, baixa a versão nova e abre de novo sozinho (menos de um minuto)";
    go.onclick = runUpdate;
    bar.append(later, go);
  }
  if (updBarOpen && n) {
    const pop = el("ul", "ub-pop");
    for (const t of news) { const li = el("li"); li.append(el("i", "ph-bold ph-check"), el("span", null, t)); pop.append(li); }
    bar.append(pop);
  }
}
async function checkAppUpdate() {
  if (!window.lobbyDesktop?.getBuild) return;
  try {
    const [mine, info] = await Promise.all([window.lobbyDesktop.getBuild(), fetch("/app/versao", { cache: "no-store" }).then((r) => r.json())]);
    const show = Number(info?.build) > Number(mine) && !!info.download && !checkAppUpdate.later;
    if (Number(info?.build) && Number(info.build) < Number(mine) && !checkAppUpdate.oldWarned) {
      checkAppUpdate.oldWarned = true;
      toast("O dono deste servidor usa uma versão antiga do Lobby. Algumas novidades não aparecem até ele atualizar.");
    }
    await patchNotesReady;
    if (show) updState = "update";
    // 02-12-2026: o botao verde sumia do nada. O servidor da VPS nao guarda o .exe (responde build 0), entao esta
    // conferencia (a cada 5 min) apagava o botao que veio do GitHub. So apaga o que ela mesma acendeu.
    else if (updState === "update" && !ghUpdate) updState = null;
    renderUpdBtn();
  } catch {}
}
setInterval(checkAppUpdate, 5 * 60 * 1000);
patchNotesReady.then(renderUpdBtn); // no navegador tambem (sem app de PC nao ha checkAppUpdate)

// primeira vez nesta versao: abre as novidades sozinho (uma vez so)
async function announceUpdate() {
  await patchNotesReady;
  if (!PATCH_NOTES[0]) return;
  const v = PATCH_NOTES[0].v;
  if (Profile.data.versaoVista === v) return;
  $("#patchBar").classList.add("unseen");
  // quem esta entrando pela 1a vez no app nao precisa da lista inteira
  if (!Profile.data.versaoVista && !Profile.data.nome) { Profile.save({ versaoVista: v }); return; }
  // acabou de atualizar: botao "Novidades" na barra de cima (em vez de abrir a janela sozinha)
  if (updState !== "update") { updState = "notes"; renderUpdBtn(); }
}
patchNotesReady.then(renderPatchBar);

// ---------- emojis do servidor: pacote que vem no app (gatinhos) + os que a galera sobe ----------
const BUILTIN_EMOJIS = ["pusheen_cha", "pusheen_despertador", "pusheen_tenis", "pusheen_pintando", "pusheen_bolinha", "pusheen_caminha",
  "pusheen_cobertor", "pusheen_pizza", "pusheen_banho", "chiikawa_amigos", "chiikawa_torcida", "chiikawa_feliz", "chiikawa_oi"]
  .map((name) => ({ id: "app:" + name, name, url: `/emojis/${name}.gif`, builtin: true }));
const allEmojis = () => [...BUILTIN_EMOJIS, ...(S.emojis || [])];
const emojiByName = (n) => allEmojis().find((e) => e.name === n);

function linkify(container, text) {
  // links clicaveis + emojis personalizados do Discord (<:nome:id> / <a:nome:id>) + emojis do servidor (:nome:)
  const re = /(https?:\/\/[^\s<]+)|<(a?):(\w{2,32}):(\d{5,25})>|:([a-z0-9_]{2,32}):/g;
  let last = 0, m;
  while ((m = re.exec(text))) {
    if (m[5] && !emojiByName(m[5])) continue; // :texto: que nao e emoji fica como esta
    container.append(document.createTextNode(text.slice(last, m.index)));
    if (m[5]) {
      const e = emojiByName(m[5]);
      const img = el("img", "emoji");
      img.src = e.url;
      img.alt = img.title = `:${e.name}:`;
      container.append(img);
    } else if (m[1]) {
      const a = el("a", null, m[1]);
      a.href = m[1];
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      container.append(a);
    } else {
      const img = el("img", "emoji");
      img.src = `https://cdn.discordapp.com/emojis/${m[4]}.${m[2] ? "gif" : "webp"}?size=48`;
      img.alt = img.title = `:${m[3]}:`;
      container.append(img);
    }
    last = m.index + m[0].length;
  }
  container.append(document.createTextNode(text.slice(last)));
}

const onlyEmojis = (t) => { const s = String(t || "").trim(); return !!s && s.length <= 200 && /^(:[a-z0-9_]{2,32}:\s*){1,6}$/.test(s) && [...s.matchAll(/:([a-z0-9_]{2,32}):/g)].every((m) => emojiByName(m[1])); };

// Leveza (04-12-2026): os GIFs do chat (videos em loop) tocavam todos ao mesmo tempo, ate os fora da tela e com o
// Lobby minimizado (jogando). Como no Discord: so tocam os que aparecem na tela com a janela visivel.
const GifPlay = {
  vis: new Set(),
  io: typeof IntersectionObserver === "function" ? new IntersectionObserver((es) => {
    for (const e of es) {
      if (!e.target.isConnected) { GifPlay.forget(e.target); continue; }
      if (e.isIntersecting) GifPlay.vis.add(e.target); else GifPlay.vis.delete(e.target);
      GifPlay.apply(e.target);
    }
  }) : null,
  watch(v) { if (!this.io) { v.autoplay = true; return; } this.io.observe(v); },
  forget(v) { this.vis.delete(v); try { this.io?.unobserve(v); } catch {} if (!v.paused) v.pause(); },
  // antes de limpar uma lista de mensagens: solta os videos dela
  release(root) { for (const v of root.querySelectorAll("video")) this.forget(v); },
  apply(v) {
    const on = this.vis.has(v) && !document.hidden && v.isConnected;
    if (on) { if (v.paused) v.play().catch(() => {}); } else if (!v.paused) v.pause();
  },
};
document.addEventListener("visibilitychange", () => { for (const v of [...GifPlay.vis]) GifPlay.apply(v); });

function renderMessages(keepScroll = false) {
  const box = $("#messages");
  GifPlay.release(box);
  const top = box.scrollTop, atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 80;
  box.innerHTML = "";
  const list = S.messages[S.current] || [];
  const c = S.channels.find((x) => x.id === S.current);
  const empty = el("div", "empty");
  const h2 = el("h2", null, c?.dm ? `Conversa com ${c.name}` : "Boas-vindas a ");
  if (!c?.dm) h2.append(el("b", null, "#" + (c?.name || ""))); // nome do canal na cor de destaque (Figma 02-12-2026)
  empty.append(
    h2,
    el("div", null, c?.dm ? "Conversa privada: só vocês dois recebem estas mensagens." : c?.discord ? "Este canal é o mesmo do Discord: tudo aqui aparece lá também." : "Este é o início do canal."),
  );
  box.append(empty);
  let prev = null, divider = null, lastDay = null;
  for (const m of list) {
    const dk = dayKey(m.at);
    if (dk !== lastDay) { box.append(daySep(m.at)); lastDay = dk; prev = null; }
    if (!divider && S.divAt && m.at > S.divAt && m.authorKey !== S.me?.uid) {
      divider = el("div", "new-divider");
      divider.append(el("span", null, "NOVAS"));
      box.append(divider);
      prev = null; // a primeira nova mostra o nome de novo
    }
    box.append(messageEl(m, prev)); prev = m;
  }
  if (divider && !keepScroll) { divider.scrollIntoView({ block: "center" }); }
  else box.scrollTop = keepScroll && !atBottom ? top : box.scrollHeight;
  S.newBelow = 0;
  renderJump();
  renderSeen();
  markSeen();
}
// ---- separador de data entre as mensagens (como no Discord: "7 de outubro de 2026")
const dayKey = (t) => new Date(t).toDateString();
function daySep(t) {
  const d = el("div", "day-sep");
  d.append(el("span", null, new Date(t).toLocaleDateString("pt-BR", { day: "numeric", month: "long", year: "numeric" })));
  return d;
}
// ---- quem rolou pra cima: barra "ir para o presente" (conta as mensagens que chegaram embaixo)
S.newBelow = 0;
const jumpBar = el("button", "jump-new");
jumpBar.type = "button";
jumpBar.hidden = true;
$("#composer").prepend(jumpBar);
function renderJump() {
  const box = $("#messages");
  const far = box.scrollHeight - box.scrollTop - box.clientHeight > 600;
  if (!far) S.newBelow = 0;
  jumpBar.hidden = !far;
  if (!far) return;
  const n = S.newBelow;
  jumpBar.innerHTML = `<span>${n ? `${n} ${n === 1 ? "mensagem nova" : "mensagens novas"}` : "Você está vendo mensagens antigas"}</span><b>Ir para o presente <i class="ph-bold ph-arrow-down"></i></b>`;
  jumpBar.classList.toggle("has-new", n > 0);
}
$("#messages").addEventListener("scroll", () => renderJump(), { passive: true });
// faixa azul em cima das mensagens ao abrir um canal com nao lidas (beta-ui item 5, A estilo Discord):
// "N mensagens novas desde 14:02" (clicar pula para a linha NOVAS) · "Marcar como lida"
const unreadBand = el("div", "unread-band");
unreadBand.id = "unreadBand";
unreadBand.hidden = true;
$("#messages").before(unreadBand);
function renderUnreadBand() {
  const b = S.band;
  unreadBand.hidden = !b || $("#textView").hidden;
  if (unreadBand.hidden) return;
  unreadBand.textContent = "";
  const hora = b.at ? new Date(b.at).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }) : "";
  const txt = el("button", "ub-txt", `${b.n > 99 ? "99+" : b.n} ${b.n === 1 ? "mensagem nova" : "mensagens novas"}${hora ? " desde " + hora : ""}`);
  txt.type = "button";
  txt.onclick = () => document.querySelector("#messages .new-divider")?.scrollIntoView({ block: "center", behavior: "smooth" });
  const ok = el("button", "ub-read", "Marcar como lida");
  ok.type = "button";
  ok.onclick = () => { hideUnreadBand(); S.divAt = null; markChannelRead(S.current); renderMessages(true); };
  unreadBand.append(txt, ok);
}
function hideUnreadBand() { S.band = null; unreadBand.hidden = true; }
jumpBar.onclick = () => { const b = $("#messages"); b.scrollTop = b.scrollHeight; S.newBelow = 0; renderJump(); markSeen(); };

function appendMessage(m, scroll) {
  const box = $("#messages");
  const list = S.messages[S.current] || [];
  const i = list.findIndex((x) => x.id === m.id);
  let prev = i > 0 ? list[i - 1] : null;
  const nearBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 160;
  if (!prev || dayKey(prev.at) !== dayKey(m.at)) { box.append(daySep(m.at)); prev = null; }
  const row = messageEl(m, prev);
  row.classList.add("enter");
  box.append(row);
  if (scroll && (nearBottom || m.authorKey === keyOf(S.me))) box.scrollTop = box.scrollHeight;
  else if (scroll) S.newBelow++;
  renderJump();
}

function keepBottom(node) {
  const box = $("#messages");
  if (box.scrollHeight - box.scrollTop - box.clientHeight < (node.offsetHeight || 300) + 200) box.scrollTop = box.scrollHeight;
}
// aviso de versao nova (mensagem do bot "Lobby"): botao de atualizar
function updateCard(m) {
  const box = el("div", "upd-card");
  const btn = el("button", "btn primary upd-btn");
  btn.type = "button";
  btn.innerHTML = '<i class="ph-fill ph-arrow-circle-down"></i> Atualizar agora';
  const note = el("span", "upd-note", "");
  btn.onclick = async () => {
    if (!window.lobbyDesktop?.updateNow) { note.textContent = "No navegador é só recarregar a página."; setTimeout(() => location.reload(), 900); return; }
    btn.disabled = true;
    note.textContent = "Procurando a versão nova...";
    const r = await window.lobbyDesktop.updateNow().catch(() => ({ status: "erro" }));
    btn.disabled = false;
    note.textContent = {
      host: "Você é a dona do servidor: já está com a versão nova.",
      atual: "Seu Lobby já está na versão mais nova.",
      baixando: "Baixando... o Lobby fecha e abre sozinho na versão nova.",
      semExe: "O dono do servidor precisa abrir o Lobby pelo .exe para que os membros possam atualizar.",
      erro: "Não foi possível atualizar agora. Tente novamente em alguns minutos.",
    }[r?.status] || "";
  };
  const more = el("button", "link upd-more", "Ver todas as novidades");
  more.type = "button";
  more.onclick = () => openPatchNotes(false);
  box.append(btn, more, note);
  return box;
}

function messageEl(m, prev) {
  // Sala do DJ: o card de toca-discos sempre com o nome da KittyBot (a resposta curta logo antes e uma linha so)
  const head = !prev || prev.authorKey !== m.authorKey || m.at - prev.at > 5 * 60 * 1000 || !!m.npDj || !!(prev.djReply || prev.npDj || prev.djEnd);
  const row = el("div", "msg" + (head ? " head" : "") + (mentionsMe(m) ? " mention-me" : ""));
  row.dataset.mid = m.id;
  const who = authorOf(m);
  row.append(avatarEl(who));
  if (head) {
    const meta = el("div", "meta");
    const b = styledName(who, m.authorKey, "b");
    b.classList.add("who");
    b.onclick = (e) => openUserCard(e, m.authorKey, who);
    b.oncontextmenu = (e) => openUserMenu(e, m.authorKey, who);
    row.querySelector(".avatar")?.addEventListener("contextmenu", (e) => openUserMenu(e, m.authorKey, who));
    row.querySelector(".avatar")?.addEventListener("click", (e) => openUserCard(e, m.authorKey, who));
    meta.append(b);
    if (m.bot) meta.append(botBadge());
    const staff = m.bot || m.source === "discord" ? null : staffBadge(m.authorKey);
    if (staff) meta.append(staff);
    if (m.source === "discord") {
      const d = el("span", "src");
      d.innerHTML = I.discord;
      d.title = "Mandou pelo Discord";
      meta.append(d);
    }
    meta.append(el("time", null, fmtDay(m.at)));
    row.append(meta);
  }
  if (m.reply) {
    const q = el("button", "reply-ref");
    q.type = "button";
    q.title = "Ir para a mensagem original";
    q.innerHTML = '<i class="ph-bold ph-arrow-bend-up-right"></i>';
    q.append(el("b", null, (S.profiles?.[m.reply.authorKey]?.name || m.reply.author || "alguém")), el("span", null, m.reply.text || (m.reply.anexo ? "anexo" : "")));
    q.onclick = () => jumpTo({ id: m.reply.id, channelId: m.channelId });
    row.append(q);
  }
  if (m.text) {
    const body = el("div", "body");
    if (m.bot && m.authorKey === "bot:kitty") {
      String(m.text).split(/(\*\*[^*]+\*\*)/g).forEach((part) => {
        if (/^\*\*[^*]+\*\*$/.test(part)) body.append(el("b", null, part.slice(2, -2)));
        else linkify(body, part);
      });
    } else richText(body, m.text);
    markMentions(body, m);
    if (m.edited) body.append(el("span", "edited", " (editado)"));
    // so emoji: mostra grande
    if (/^(\s*<a?:\w+:\d+>\s*){1,6}$/.test(m.text) || onlyEmojis(m.text)) body.classList.add("big-emoji");
    if (m.update) {
      // aviso de versao: so a primeira linha (a lista fica em "Ver todas as novidades"), em JetBrains Mono
      body.textContent = "";
      linkify(body, String(m.text || "").split(String.fromCharCode(10))[0]);
      body.classList.add("upd-text");
      // so o aviso da versao mais nova ganha o botao
      patchNotesReady.then(() => { if (!PATCH_NOTES[0] || m.update.v === PATCH_NOTES[0].v) { const card = updateCard(m); body.after(card); keepBottom(card); } });
    }
    row.append(body);
  }
  if (m.poll) row.append(pollEl(m));
  const media = m.media || (m.image ? [{ url: m.image }] : []);
  for (const x of media) {
    if (x.file) {
      const a = el("a", "file");
      a.innerHTML = '<i class="ph-bold ph-file-arrow-down"></i>';
      const ft = el("span", "f-t");
      ft.append(el("b", null, x.file));
      if (x.size) ft.append(el("small", null, fmtSize(x.size) + " · clique para baixar"));
      a.append(ft);
      a.download = x.file;
      a.href = x.url;
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      row.append(a);
    } else if (x.video) {
      const v = el("video", "att");
      v.src = x.url;
      v.playsInline = true;
      v.muted = !!x.gif;
      v.loop = !!x.gif;
      v.controls = !x.gif;
      // GIF: toca so quando aparece na tela com o Lobby visivel (GifPlay); video normal so baixa o comeco ate dar play
      if (x.gif) GifPlay.watch(v); else v.preload = "metadata";
      v.onloadeddata = () => keepBottom(v);
      row.append(v);
    } else {
      const img = el("img", "att" + (x.sticker ? " sticker" : ""));
      img.src = x.url;
      img.loading = "lazy";
      img.onload = () => keepBottom(img);
      img.onclick = () => openLightbox(x.url);
      row.append(img);
    }
  }
  if (m.preview) {
    const a = el("a", "link-card");
    a.href = m.preview.url; a.target = "_blank"; a.rel = "noopener noreferrer";
    const t = el("div", "lk-t");
    t.append(el("small", null, m.preview.site || ""), el("b", null, m.preview.title || ""));
    if (m.preview.desc) t.append(el("span", null, m.preview.desc));
    a.append(t);
    if (m.preview.image) { const img = el("img"); img.referrerPolicy = "no-referrer"; img.loading = "lazy"; img.alt = ""; img.onerror = () => img.remove(); img.onload = () => keepBottom(a); img.src = m.preview.image; a.append(img); }
    row.append(a);
  }
  if (m.pinned) { const pm = el("div", "pin-mark"); pm.innerHTML = '<i class="ph-fill ph-push-pin"></i>'; pm.append(`Fixada por ${m.pinned.by || "alguém"}`); row.append(pm); }
  const rx = reactionsEl(m);
  if (rx) row.append(rx);
  row.addEventListener("contextmenu", (ev) => { if (ev.target.closest("a, .who, .avatar, .react, input, textarea")) return; openMsgMenu(ev, m); });
  const tools = msgTools(m);
  if (tools) row.append(tools);
  return row;
}


// =====================================================================
// CHAT: conversas privadas, respostas, edicao, mencoes, reacoes, fixadas, busca, previa de link
// =====================================================================
// conversa privada = canal "dm:<uid>|<uid>" que so as duas pessoas recebem; entra na lista como um canal a mais
function dmChannel(d) { const p = S.profiles?.[d.uid] || {}; return { id: d.id, name: p.name || "Conversa", type: "text", dm: true, uid: d.uid, group: "Mensagens privadas" }; }
function withDms(list) { return [...(list || []).filter((c) => !c.dm), ...[...(S.dms || [])].sort((a, b) => (b.at || 0) - (a.at || 0)).map(dmChannel)]; }
function openDm(uid, texto) {
  if (!S.me || !uid || uid === S.me.uid) return;
  // app de PC: a conversa privada e com a pessoa, no Inicio (Lobby central), nao dentro deste servidor (como no Discord)
  const g = S.profiles?.[uid]?.guid;
  if (g && window.lobbyDesktop?.centralOpen) {
    const p = S.profiles[uid];
    window.lobbyDesktop.centralOpen({ guid: g, nome: p.name, cor: p.color, texto: texto || "" });
    closeDrawers();
    return;
  }
  const id = "dm:" + [S.me.uid, uid].sort().join("|");
  S.dms ||= [];
  if (!S.dms.some((d) => d.id === id)) { S.dms.push({ id, uid, at: Date.now() }); S.channels = withDms(S.channels); }
  openChannel(id);
  closeDrawers();
  input.focus();
}
// mensagem privada chegando de alguem novo: a conversa aparece na lista
function noteDm(m) {
  if (!String(m.channelId).startsWith("dm:") || !S.me) return;
  S.dms ||= [];
  const d = S.dms.find((x) => x.id === m.channelId);
  if (d) d.at = m.at;
  else S.dms.push({ id: m.channelId, uid: m.channelId.slice(3).split("|").find((u) => u !== S.me.uid) || S.me.uid, at: m.at });
  S.channels = withDms(S.channels);
  renderChannels();
}

// ---- barra em cima da caixa de texto: "Respondendo a..." / "Editando mensagem"
function setComposeCtx() {
  const box = $("#composeCtx"), r = S.replyTo, e = S.editing;
  box.hidden = !(r || e);
  box.classList.toggle("edit", !!e);
  $("#composeCtxIcon").className = e ? "ph-bold ph-pencil-simple" : "ph-bold ph-arrow-bend-up-left";
  const t = $("#composeCtxText");
  t.textContent = "";
  if (e) t.append("Editando mensagem");
  else if (r) { t.append("Respondendo a ", el("b", null, authorOf(r).name || r.author || "alguém")); const s = String(r.text || "").replace(/\s+/g, " ").trim(); t.append(el("span", null, s ? " · " + s.slice(0, 90) : " · anexo")); }
}
function startReply(m) { if (S.editing) input.value = ""; S.editing = null; S.replyTo = m; setComposeCtx(); input.focus(); }
function startEdit(m) { S.replyTo = null; S.editing = m; input.value = m.text || ""; setComposeCtx(); fitComposer(); input.focus(); input.selectionStart = input.selectionEnd = input.value.length; }
function cancelCompose() { if (S.editing) { input.value = ""; fitComposer(); } S.editing = S.replyTo = null; setComposeCtx(); }

// ---- mencoes: marca os @nome dentro do texto
function markMentions(body, m) {
  if (!m.mentions?.length) return;
  const names = [];
  for (const u of m.mentions) {
    if (u === "*") names.push("todos", "everyone", "here");
    else { const p = S.profiles?.[u]; for (const n of [p?.name, p?.baseName]) if (n) names.push(n); }
  }
  if (!names.length) return;
  const re = new RegExp("@(" + [...new Set(names)].sort((a, b) => b.length - a.length).map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|") + ")", "gi");
  const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
  const nodes = [];
  while (walker.nextNode()) if (!walker.currentNode.parentElement.closest("a, code, pre")) nodes.push(walker.currentNode);
  for (const node of nodes) {
    const text = node.nodeValue;
    let last = 0, hit, frag = null;
    re.lastIndex = 0;
    while ((hit = re.exec(text))) {
      frag ||= document.createDocumentFragment();
      frag.append(text.slice(last, hit.index), el("span", "mention", hit[0]));
      last = hit.index + hit[0].length;
    }
    if (frag) { frag.append(text.slice(last)); node.replaceWith(frag); }
  }
}
const mentionsMe = (m) => !!S.me && m.authorKey !== S.me.uid && !!m.mentions && (m.mentions.includes(S.me.uid) || m.mentions.includes("*"));
// lista de pessoas que aparece ao digitar @
const Mention = {
  pop: null, items: [], i: 0, start: 0,
  update() {
    const pos = input.selectionStart;
    const m = /(^|\s)@([^\s@]{0,24})$/.exec(input.value.slice(0, pos));
    if (!m) return this.close();
    const q = m[2].toLowerCase();
    this.start = pos - m[2].length - 1;
    const seen = new Set(), people = [];
    for (const u of S.users || []) { if (!u.uid || seen.has(u.uid) || u.uid === S.me?.uid) continue; seen.add(u.uid); people.push({ name: u.name, p: u, on: true }); }
    for (const [uid, p] of Object.entries(S.profiles || {})) { if (seen.has(uid) || uid === S.me?.uid || !p.name) continue; seen.add(uid); people.push({ name: p.name, p }); }
    const list = people.filter((x) => x.name.toLowerCase().includes(q))
      .sort((a, b) => (b.name.toLowerCase().startsWith(q) - a.name.toLowerCase().startsWith(q)) || (!!b.on - !!a.on) || a.name.localeCompare(b.name)).slice(0, 7);
    if (!S.channels.find((c) => c.id === S.current)?.dm && "todos".startsWith(q)) list.push({ name: "todos", all: true });
    if (!list.length) return this.close();
    this.items = list;
    this.i = Math.min(this.i, list.length - 1);
    this.render();
  },
  render() {
    this.pop ||= $("#composer").appendChild(el("div", "mention-pop"));
    this.pop.textContent = "";
    this.items.forEach((it, k) => {
      const b = el("button", k === this.i ? "on" : "");
      b.type = "button";
      if (it.all) b.append(Object.assign(el("span", "mp-all"), { innerHTML: '<i class="ph-bold ph-users-three"></i>' }), el("b", null, "@todos"), el("small", null, "avisa todo mundo"));
      else b.append(avatarEl(it.p, "xs"), el("b", null, it.name), el("small", null, it.on ? "online" : ""));
      b.onmousedown = (e) => { e.preventDefault(); this.pick(k); };
      this.pop.append(b);
    });
  },
  pick(k) {
    const it = this.items[k];
    if (!it) return;
    const pos = input.selectionStart, add = "@" + it.name + " ";
    input.value = input.value.slice(0, this.start) + add + input.value.slice(pos);
    input.selectionStart = input.selectionEnd = this.start + add.length;
    this.close();
    input.focus();
  },
  close() { this.pop?.remove(); this.pop = null; this.items = []; this.i = 0; },
  key(e) {
    if (!this.pop) return false;
    if (e.key === "ArrowDown") this.i = (this.i + 1) % this.items.length;
    else if (e.key === "ArrowUp") this.i = (this.i - 1 + this.items.length) % this.items.length;
    else if (e.key === "Enter" || e.key === "Tab") { this.pick(this.i); return true; }
    else if (e.key === "Escape") { this.close(); return true; }
    else return false;
    this.render();
    return true;
  },
};

// ---- reacoes
const QUICK_REACTS = ["👍", "❤️", "😂", "😮", "😢", "🔥", "🎉"];
function emojiNode(e) {
  const n = /^:([a-z0-9_]{2,32}):$/.exec(e), custom = n && emojiByName(n[1]);
  if (!custom) return el("span", "r-e", e);
  const img = el("img", "emoji");
  img.src = custom.url; img.alt = e;
  return img;
}
function reactionsEl(m) {
  const all = Object.entries(m.reactions || {}).filter(([, who]) => who?.length);
  if (!all.length) return null;
  const box = el("div", "reacts");
  for (const [e, who] of all) {
    const b = el("button", "react" + (who.includes(S.me?.uid) ? " mine" : ""));
    b.type = "button";
    b.append(emojiNode(e), el("b", null, String(who.length)));
    b.title = who.map((u) => S.profiles?.[u]?.name || "alguém").join(", ");
    b.onclick = () => reactTo(m, e);
    box.append(b);
  }
  const add = el("button", "react add");
  add.type = "button";
  add.title = "Reagir";
  add.innerHTML = '<i class="ph-bold ph-smiley"></i>';
  add.onclick = () => openReactPicker(add, m);
  box.append(add);
  return box;
}
// reagir e lembrar: as 3 ultimas viram atalho (como as "reacoes recentes" do Discord)
const RecentReacts = {
  get() { try { const l = JSON.parse(localStorage.getItem("lobbyReacoes") || "[]"); return Array.isArray(l) ? l : []; } catch { return []; } },
  add(e) { try { localStorage.setItem("lobbyReacoes", JSON.stringify([e, ...this.get().filter((x) => x !== e)].slice(0, 8))); } catch {} },
  top(n) { const l = this.get(); for (const q of QUICK_REACTS) if (l.length < n && !l.includes(q)) l.push(q); return l.slice(0, n); },
};
function reactTo(m, e) {
  const mine = (m.reactions?.[e] || []).includes(S.me?.uid);
  if (!mine) RecentReacts.add(e);
  S.socket.emit("react", { channelId: m.channelId, id: m.id, emoji: e });
}
function openReactPicker(anchor, m) {
  document.querySelector(".react-pop")?.remove();
  const pop = el("div", "react-pop");
  const send = (e) => { pop.remove(); reactTo(m, e); };
  for (const e of QUICK_REACTS) { const b = el("button", null, e); b.type = "button"; b.onclick = () => send(e); pop.append(b); }
  const more = el("button", "more");
  more.type = "button";
  more.title = "Emojis do servidor";
  more.innerHTML = '<i class="ph-bold ph-smiley-sticker"></i>';
  more.onclick = () => { pop.remove(); openEmojiPicker(anchor, (t) => { const e = String(t || "").trim(); if (e) reactTo(m, e); }); };
  pop.append(more);
  document.body.append(pop);
  try { pop.popover = "manual"; pop.showPopover(); } catch {}
  const r = anchor.getBoundingClientRect();
  pop.style.left = Math.max(8, Math.min(innerWidth - pop.offsetWidth - 8, r.right - pop.offsetWidth)) + "px";
  pop.style.top = Math.max(8, r.top - pop.offsetHeight - 6) + "px";
  setTimeout(() => document.addEventListener("pointerdown", function off(ev) { if (!pop.contains(ev.target)) { pop.remove(); document.removeEventListener("pointerdown", off); } }), 0);
}

// ---- botoes que aparecem ao passar o mouse na mensagem
function msgTools(m) {
  const ch = S.channels.find((c) => c.id === m.channelId);
  const local = !m.update && !ch?.discord && m.source !== "discord";
  const mine = m.authorKey === keyOf(S.me);
  if (!local && !mine) return null;
  const tools = el("div", "msg-tools");
  const tb = (icon, title, run, cls = "") => { const b = el("button", cls); b.type = "button"; b.title = title; b.innerHTML = `<i class="${icon}"></i>`; b.onclick = () => run(b); tools.append(b); };
  if (local) {
    for (const e of RecentReacts.top(3)) { const b = el("button", "quick-react"); b.type = "button"; b.title = "Reagir com " + e; b.append(emojiNode(e)); b.onclick = () => reactTo(m, e); tools.append(b); }
    tools.append(el("span", "mt-sep"));
    tb("ph-bold ph-smiley", "Reagir", (b) => openReactPicker(b, m));
    tb("ph-bold ph-arrow-bend-up-left", "Responder", () => startReply(m));
    if (mine && !m.bot) tb("ph-bold ph-pencil-simple", "Editar", () => startEdit(m));
    tb(m.pinned ? "ph-fill ph-push-pin-slash" : "ph-bold ph-push-pin", m.pinned ? "Desafixar" : "Fixar no canal", () =>
      S.socket.emit("pin-message", { channelId: m.channelId, id: m.id }, (r) => (r?.ok ? toast(r.pinned ? "Mensagem fixada." : "Mensagem desafixada.") : r?.erro && LobbyUI.alert(r.erro))));
  }
  if (mine) tb("ph-bold ph-trash", "Apagar", async () => { if (await LobbyUI.confirm("Apagar esta mensagem?", { ok: "Apagar", danger: true })) S.socket.emit("delete-message", { channelId: m.channelId, id: m.id }); }, "danger");
  return tools;
}

// ---- menu da mensagem (botao direito)
function openMsgMenu(ev, m) {
  const ch = S.channels.find((c) => c.id === m.channelId);
  const local = !m.update && !ch?.discord && m.source !== "discord";
  const mine = m.authorKey === keyOf(S.me);
  ev.preventDefault();
  document.querySelector(".ctx-menu")?.remove();
  const menu = el("div", "ctx-menu msg-menu");
  const item = (label, icon, run, cls = "") => { const b = el("button", cls); b.type = "button"; const ic = el("span", "mi"); ic.innerHTML = `<i class="${icon}"></i>`; b.append(el("span", null, label), ic); b.onclick = () => { menu.remove(); run(b); }; menu.append(b); };
  const sep = () => menu.append(el("div", "sep"));
  if (local) {
    const qr = el("div", "mm-quick");
    for (const e of RecentReacts.top(4)) { const b = el("button"); b.type = "button"; b.title = "Reagir com " + e; b.append(emojiNode(e)); b.onclick = () => { menu.remove(); reactTo(m, e); }; qr.append(b); }
    menu.append(qr);
    const row = document.querySelector(`#messages [data-mid="${CSS.escape(m.id)}"]`);
    item("Adicionar reação", "ph-bold ph-smiley", () => openReactPicker(row || $("#msgInput"), m));
    sep();
    item("Responder", "ph-bold ph-arrow-bend-up-left", () => startReply(m));
    if (mine && !m.bot) item("Editar", "ph-bold ph-pencil-simple", () => startEdit(m));
  }
  if (local) item("Encaminhar", "ph-bold ph-arrow-bend-up-right", () => forwardMsg(m));
  if (m.text) item("Copiar texto", "ph-bold ph-copy", () => navigator.clipboard?.writeText(m.text).then(() => toast("Texto copiado.")).catch(() => {}));
  if (local) item(m.pinned ? "Desafixar" : "Fixar mensagem", m.pinned ? "ph-bold ph-push-pin-slash" : "ph-bold ph-push-pin", () =>
    S.socket.emit("pin-message", { channelId: m.channelId, id: m.id }, (r) => (r?.ok ? toast(r.pinned ? "Mensagem fixada." : "Mensagem desafixada.") : r?.erro && LobbyUI.alert(r.erro))));
  item("Marcar como não lida", "ph-bold ph-envelope-simple", () => {
    ReadMark.force(m.channelId, m.at - 1);
    S.divAt = m.at - 1;
    renderMessages(true);
    toast("Marcada como não lida a partir daqui.");
  });
  if (mine) { sep(); item("Apagar mensagem", "ph-bold ph-trash", async () => { if (await LobbyUI.confirm("Apagar esta mensagem?", { ok: "Apagar", danger: true })) S.socket.emit("delete-message", { channelId: m.channelId, id: m.id }); }, "danger"); }
  document.body.append(menu);
  menu.style.left = Math.max(8, Math.min(ev.clientX, innerWidth - menu.offsetWidth - 8)) + "px";
  menu.style.top = Math.max(8, Math.min(ev.clientY, innerHeight - menu.offsetHeight - 8)) + "px";
  setTimeout(() => document.addEventListener("pointerdown", function off(e2) { if (!menu.isConnected) return document.removeEventListener("pointerdown", off); if (!menu.contains(e2.target)) { menu.remove(); document.removeEventListener("pointerdown", off); } }), 0);
}

// ---- ir ate uma mensagem (resposta, fixada ou resultado da busca)
function jumpTo(m) {
  if (S.current !== m.channelId || $("#textView").hidden) openChannel(m.channelId);
  let n = 0;
  const t = setInterval(() => {
    const row = document.querySelector(`#messages [data-mid="${CSS.escape(m.id)}"]`);
    if (row) {
      clearInterval(t);
      row.scrollIntoView({ block: "center" });
      row.classList.remove("flash"); void row.offsetWidth; row.classList.add("flash");
      setTimeout(() => row.classList.remove("flash"), 1800);
    } else if (++n > 20) { clearInterval(t); toast("Essa mensagem é antiga e não está mais carregada aqui."); }
  }, 120);
}

// ---- painel que desce de um botao da barra de cima (busca e fixadas, como no Discord)
const PP = { el: null, anchor: null };
function closePopPanel() { PP.el?.remove(); PP.el = null; PP.anchor = null; }
function popPanel(anchor, title, cls = "") {
  closePopPanel();
  const p = el("div", "pop-panel " + cls);
  const h = el("div", "pp-head");
  const t = el("b", null, title);
  const x = el("button", "icon-btn pp-x");
  x.type = "button";
  x.title = "Fechar (Esc)";
  x.innerHTML = '<i class="ph-bold ph-x"></i>';
  x.onclick = closePopPanel;
  h.append(t, x);
  const body = el("div", "pp-body");
  p.append(h, body);
  document.body.append(p);
  const r = anchor.getBoundingClientRect(), tb = document.querySelector(".topbar").getBoundingClientRect();
  p.style.top = Math.max(r.bottom, tb.bottom) + 8 + "px";
  p.style.right = Math.max(8, innerWidth - r.right) + "px";
  PP.el = p; PP.anchor = anchor; PP.title = t;
  return body;
}
document.addEventListener("pointerdown", (e) => {
  if (PP.el && !PP.el.contains(e.target) && !PP.anchor?.contains(e.target) && !e.target.closest("dialog, .lui-back")) closePopPanel();
}, true);
addEventListener("keydown", (e) => { if (e.key === "Escape" && PP.el && !document.querySelector("dialog[open]")) { closePopPanel(); if (document.activeElement === $("#tbSearch")) $("#tbSearch").blur(); } });

function findItem(m) {
  const b = el("button", "find-item");
  b.type = "button";
  const who = authorOf(m), ch = S.channels.find((c) => c.id === m.channelId);
  const head = el("div", "fi-head");
  head.append(avatarEl(who, "xs"), el("b", null, who.name || m.author || "?"), el("span", "fi-where", ch ? (ch.dm ? "privado com " + ch.name : (ch.type === "voice" ? "" : "#") + ch.name) : ""), el("time", null, fmtDay(m.at)));
  const text = String(m.text || "").replace(/\s+/g, " ").trim();
  b.append(head, el("div", "fi-text", text ? text.slice(0, 220) : m.image ? "imagem" : m.video ? "vídeo" : m.file ? "arquivo: " + (m.file.name || "") : m.sticker ? "figurinha" : "anexo"));
  b.onclick = () => { closePopPanel(); jumpTo(m); };
  return b;
}
function fillFind(box, list, emptyText) {
  box.textContent = "";
  if (!list?.length) return box.append(el("p", "find-empty", emptyText));
  for (const m of list) box.append(findItem(m));
}
// filtros da busca: de:nome  em:canal  tem:link|imagem|video|arquivo
const FIND_FILTERS = [
  ["de:", "ph-bold ph-user", "De uma pessoa", "de: nome"],
  ["em:", "ph-bold ph-hash", "Enviado em um canal", "em: canal"],
  ["tem:", "ph-bold ph-paperclip", "Tem link, imagem, vídeo ou arquivo", "tem: link · imagem · video · arquivo"],
];
function parseFind(raw) {
  const o = { q: [] };
  for (const tok of String(raw).trim().split(/\s+/)) {
    const m = /^(de|em|tem):(.*)$/i.exec(tok);
    if (m) { if (m[2]) o[m[1].toLowerCase()] = m[2]; } else if (tok) o.q.push(tok);
  }
  o.q = o.q.join(" ");
  return o;
}
function findSuggest() {
  const body = popPanel($("#tbSearchBox"), "Filtros de busca", "find-pop");
  for (const [k, icon, label, hint] of FIND_FILTERS) {
    const b = el("button", "ff-item");
    b.type = "button";
    b.innerHTML = `<i class="${icon}"></i>`;
    const tx = el("span");
    tx.append(el("b", null, label), el("small", null, hint));
    b.append(tx);
    b.onclick = () => { const i = $("#tbSearch"); i.value = (i.value.trim() ? i.value.trim() + " " : "") + k; i.focus(); i.setSelectionRange(i.value.length, i.value.length); };
    body.append(b);
  }
  body.append(el("p", "find-empty", "Ou digite o que procura. A busca olha todos os canais e as suas conversas privadas."));
}
let findTimer = 0;
function runFind() {
  const raw = $("#tbSearch").value;
  const f = parseFind(raw);
  if (f.q.length < 2 && !f.de && !f.em && !f.tem) return findSuggest();
  const req = { q: f.q };
  if (f.de) req.from = f.de;
  if (f.tem) req.has = f.tem.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  if (f.em) {
    const n = f.em.replace(/^#/, "").toLowerCase();
    const ch = S.channels.find((c) => c.name.toLowerCase() === n) || S.channels.find((c) => c.name.toLowerCase().startsWith(n));
    if (!ch) { const b = PP.el?.classList.contains("find-pop") ? PP.el.querySelector(".pp-body") : popPanel($("#tbSearchBox"), "Resultados", "find-pop"); return fillFind(b, [], `Nenhum canal encontrado com o nome "${f.em}".`); }
    req.channelId = ch.id;
  }
  const body = PP.el?.classList.contains("find-pop") ? PP.el.querySelector(".pp-body") : popPanel($("#tbSearchBox"), "Resultados", "find-pop");
  PP.title.textContent = "Procurando…";
  S.socket.emit("search", req, (list) => {
    if ($("#tbSearch").value !== raw || !PP.el) return;
    PP.title.textContent = list?.length ? `${list.length}${list.length >= 60 ? "+" : ""} ${list.length === 1 ? "resultado" : "resultados"}` : "Resultados";
    fillFind(body, list, `Nada encontrado para "${raw.trim()}".`);
  });
}
$("#tbSearch").addEventListener("focus", () => { if (!$("#tbSearch").value.trim()) findSuggest(); else runFind(); });
$("#tbSearch").addEventListener("input", () => { clearTimeout(findTimer); findTimer = setTimeout(runFind, 250); });
$("#tbSearch").addEventListener("keydown", (e) => {
  if (e.key === "Enter") { e.preventDefault(); clearTimeout(findTimer); runFind(); }
  else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); $("#tbSearch").value = ""; closePopPanel(); $("#tbSearch").blur(); }
});
function openPins() {
  if (PP.anchor === $("#pinsBtn")) return closePopPanel();
  const ch = S.channels.find((c) => c.id === S.current);
  const body = popPanel($("#pinsBtn"), ch ? `Fixadas em ${ch.dm ? ch.name : "#" + ch.name}` : "Mensagens fixadas", "pins-pop");
  fillFind(body, [], "Carregando…");
  S.socket.emit("pins", S.current, (list) => { if (PP.el && body.isConnected) fillFind(body, [...(list || [])].sort((a, b) => (b.pinned?.at || 0) - (a.pinned?.at || 0)), "Nada fixado aqui ainda. Passe o mouse numa mensagem e clique no alfinete."); });
}
$("#pinsBtn").onclick = openPins;

// ---- video curto no chat
const VIDEO_MAX = 25 * 1024 * 1024;
async function attachClip(file) {
  if (!/^video\/(mp4|webm)$/.test(file.type)) return LobbyUI.alert("Só vídeo MP4 ou WebM.");
  if (file.size > VIDEO_MAX) return LobbyUI.alert(`Esse vídeo tem ${(file.size / 1048576).toFixed(1).replace(".", ",")} MB. O máximo é 25 MB.`, "Vídeo grande demais");
  const dataUrl = await new Promise((res) => { const r = new FileReader(); r.onload = () => res(r.result); r.readAsDataURL(file); });
  clearPreview();
  S.pendingVideo = dataUrl;
  const p = $("#preview");
  const v = el("video");
  v.src = dataUrl; v.muted = true; v.playsInline = true;
  const x = el("button", null, "Remover");
  x.type = "button";
  x.onclick = clearPreview;
  p.append(v, x);
  p.hidden = false;
  input.focus();
}
$("#msgInput").addEventListener("input", () => Mention.update());
$("#msgInput").addEventListener("click", () => Mention.update());
$("#msgInput").addEventListener("blur", () => setTimeout(() => Mention.close(), 150));
// antes do Enter de enviar: a lista de mencoes usa as setas/Enter; Esc cancela a resposta ou a edicao
$("#composer").addEventListener("keydown", (e) => {
  if (e.target.id !== "msgInput") return;
  if (Mention.key(e)) { e.preventDefault(); e.stopPropagation(); }
  else if (e.key === "Escape" && (S.editing || S.replyTo)) { e.preventDefault(); cancelCompose(); }
}, true);
$("#composeCtxX").onclick = cancelCompose;


// =====================================================================
// LEVA 2 (2026-11-29): formatacao, novas mensagens, notificacoes por canal, arquivos, canais privados,
// enquete, frase de status, "visto" nas conversas privadas e figurinhas
// =====================================================================

// ---- formatacao do texto: **negrito**, *italico*, ~~riscado~~, `codigo`, ```bloco```, ||spoiler||
const MD_RULES = [
  [/(https?:\/\/[^\s<]+)/, null], // link: vai inteiro (nao vira italico por causa de um _ no endereco)
  [/```(?:[a-z0-9+#-]{1,12}\n)?([\s\S]+?)```/, (m) => el("pre", "md-pre", m[1].replace(/^\n+|\n+$/g, ""))],
  [/`([^`\n]+)`/, (m) => el("code", "md-code", m[1])],
  [/\|\|([\s\S]+?)\|\|/, (m) => { const s = el("span", "spoiler"); s.title = "Spoiler: clique para ver"; s.onclick = (e) => { if (!s.classList.contains("open")) { e.preventDefault(); s.classList.add("open"); } }; richText(s, m[1]); return s; }],
  [/\*\*(?!\s)([\s\S]+?)\*\*/, (m) => { const b = el("strong"); richText(b, m[1]); return b; }],
  [/~~(?!\s)([\s\S]+?)~~/, (m) => { const d = el("del"); richText(d, m[1]); return d; }],
  [/(?<![\p{L}\p{N}*])\*(?![\s*])([^*\n]+?)\*(?![\p{L}\p{N}*])/u, (m) => { const i = el("em"); richText(i, m[1]); return i; }],
  [/(?<![\p{L}\p{N}_])_(?![\s_])([^_\n]+?)_(?![\p{L}\p{N}_])/u, (m) => { const i = el("em"); richText(i, m[1]); return i; }],
];
function richText(container, text) {
  text = String(text ?? "");
  while (text) {
    let best = null;
    for (const [re, mk] of MD_RULES) { const m = re.exec(text); if (m && (!best || m.index < best.m.index)) best = { m, mk }; }
    if (!best) return linkify(container, text);
    linkify(container, text.slice(0, best.m.index));
    if (best.mk) container.append(best.mk(best.m)); else linkify(container, best.m[0]);
    text = text.slice(best.m.index + best.m[0].length);
  }
}

// ---- "novas mensagens": ate onde eu li cada canal (fica guardado neste PC)
const ReadMark = {
  all() { try { return JSON.parse(localStorage.getItem("lobbyLido") || "{}"); } catch { return {}; } },
  get(id) { return this.all()[id] || 0; },
  set(id, at) { try { const o = this.all(); if ((o[id] || 0) >= at) return; o[id] = at; localStorage.setItem("lobbyLido", JSON.stringify(o)); } catch {} Unread.sync(id, at); },
  force(id, at) { try { const o = this.all(); o[id] = at; localStorage.setItem("lobbyLido", JSON.stringify(o)); } catch {} if (at) Unread.sync(id, at, true); },
  local(id, at) { try { const o = this.all(); o[id] = at; localStorage.setItem("lobbyLido", JSON.stringify(o)); } catch {} },
};
// nao lidas (beta-ui item 5, A estilo Discord): o servidor guarda ate onde cada pessoa leu cada canal, entao
// sobrevive a reiniciar e conta o que chegou com o app fechado. Aqui ficam quantas (S.unreadN) e as mencoes (S.mentions).
S.unreadN = new Map();
S.mentions = new Map();
const Unread = {
  load(un, lido) {
    for (const [id, at] of Object.entries(lido || {})) ReadMark.local(id, at);
    for (const id of [...S.unread]) if (!String(id).startsWith("dm:")) S.unread.delete(id);
    S.unreadN.clear(); S.mentions.clear();
    for (const [id, x] of Object.entries(un || {})) {
      if (id === S.current && !$("#textView").hidden && document.hasFocus()) continue;
      S.unread.add(id); S.unreadN.set(id, Number(x?.n) || 1);
      if (x?.m) S.mentions.set(id, Number(x.m));
    }
    this.report();
  },
  add(m) {
    const id = m.channelId;
    S.unreadN.set(id, (S.unreadN.get(id) || 0) + 1);
    if (mentionsMe(m)) S.mentions.set(id, (S.mentions.get(id) || 0) + 1);
    this.report();
  },
  clear(id) {
    const had = S.unreadN.delete(id) | S.mentions.delete(id);
    if (had) this.report();
  },
  // li ate aqui: o servidor guarda (so canal de texto; conversa privada usa o "visto")
  sync(id, at, force) {
    if (!id || String(id).startsWith("dm:") || !(at > 0) || !S.socket) return;
    if (!force && (S.readSync?.[id] || 0) >= at) return;
    (S.readSync ||= {})[id] = at;
    S.socket.emit("ch-read", { channelId: id, at, force: !!force });
  },
  // total: canais nao silenciados + conversas privadas -> "(N)" no titulo e numero na barra de tarefas
  total() {
    let n = 0;
    for (const [id, k] of S.unreadN) if (S.unread.has(id) && notifMode(id) !== "none") n += k;
    for (const k of S.dmCount?.values?.() || []) n += k;
    return n;
  },
  report() {
    clearTimeout(this.t);
    this.t = setTimeout(() => {
      const n = this.total();
      if (S.serverName) document.title = (n ? `(${n > 99 ? "99+" : n}) ` : "") + S.serverName;
      window.lobbyDesktop?.unreadCount?.(n);
      if (typeof Nav !== "undefined") Nav.renderSoon();
    }, 30);
  },
};
// estou vendo o canal agora (janela na frente): marca como lido e, na conversa privada, avisa o "visto"
function markSeen(channelId = S.current) {
  if (!channelId || channelId !== S.current || $("#textView").hidden || document.hidden || !document.hasFocus()) return;
  const list = S.messages[channelId];
  const last = list?.length ? list[list.length - 1] : null;
  if (!last) return;
  ReadMark.set(channelId, last.at);
  if (String(channelId).startsWith("dm:") && last.authorKey !== S.me?.uid) {
    S.readSent ||= {};
    if ((S.readSent[channelId] || 0) < last.at) { S.readSent[channelId] = last.at; S.socket.emit("read", { channelId, at: last.at }); }
  }
}
addEventListener("focus", () => markSeen());
document.addEventListener("visibilitychange", () => markSeen());

// ---- "visto" nas conversas privadas: embaixo da minha ultima mensagem que a outra pessoa ja leu
S.dmRead = {};
function renderSeen() {
  document.querySelectorAll("#messages .seen-mark").forEach((n) => n.remove());
  const c = S.channels.find((x) => x.id === S.current);
  if (!c?.dm) return;
  const at = S.dmRead[c.id]?.[c.uid] || 0;
  const list = S.messages[c.id] || [];
  const mine = [...list].reverse().find((m) => m.authorKey === S.me?.uid);
  if (!mine || mine.at > at) return;
  const row = document.querySelector(`#messages [data-mid="${CSS.escape(mine.id)}"]`);
  if (!row) return;
  const s = el("div", "seen-mark");
  s.innerHTML = '<i class="ph-bold ph-checks"></i>';
  s.append(`Visto por ${c.name}`);
  row.append(s);
}

// ---- notificacoes por canal: todas, so mencoes ou nenhuma
const NOTIF = { all: ["Todas as mensagens", "ph-bold ph-bell"], mentions: ["Só quando me mencionarem", "ph-bold ph-at"], none: ["Nenhuma (silenciado)", "ph-bold ph-bell-slash"] };
// silenciar por um tempo: guarda ate quando (some sozinho quando passa)
const muteUntil = (id) => { const t = (Profile.data.silenciarAte || {})[id]; return t && (t === -1 || t > Date.now()) ? t : 0; };
const notifMode = (id) => (muteUntil(id) ? "none" : (Profile.data.notifCanais || {})[id] || "all");
function setNotifMode(id, mode) {
  const o = { ...(Profile.data.notifCanais || {}) };
  if (mode === "all") delete o[id]; else o[id] = mode;
  const mu = { ...(Profile.data.silenciarAte || {}) };
  if (mode !== "none") delete mu[id];
  Profile.save({ notifCanais: o, silenciarAte: mu });
  renderChannels();
  renderNotifBtn();
}
function muteFor(id, ms) {
  const mu = { ...(Profile.data.silenciarAte || {}) };
  mu[id] = ms === -1 ? -1 : Date.now() + ms;
  Profile.save({ silenciarAte: mu });
  renderChannels();
  renderNotifBtn();
  if (ms !== -1) setTimeout(() => { renderChannels(); renderNotifBtn(); }, ms + 500);
}
function markChannelRead(id) {
  const list = S.messages[id];
  const last = list?.length ? list[list.length - 1] : null;
  ReadMark.set(id, last ? last.at : Date.now());
  S.unread.delete(id);
  if (S.dmCount?.delete(id)) Nav.renderSoon();
  Unread.clear(id);
  if (id === S.current) hideUnreadBand();
  renderChannels();
}
// essa mensagem pode apitar / avisar?
const wantsAlert = (m) => { const mode = notifMode(m.channelId); return mode === "all" || (mode === "mentions" && mentionsMe(m)); };
function renderNotifBtn() {
  const b = $("#notifBtn");
  if (!b || !S.current) return;
  const mode = notifMode(S.current);
  b.innerHTML = `<i class="${NOTIF[mode][1]}"></i>`;
  b.title = "Notificações deste canal: " + NOTIF[mode][0].toLowerCase();
  b.classList.toggle("on", mode !== "all");
}
function openChannelMenu(e, c) {
  e.preventDefault();
  e.stopPropagation();
  document.querySelector(".ctx-menu")?.remove();
  const m = el("div", "ctx-menu");
  const btn = (label, icon, run, cls = "") => {
    const b = el("button", cls);
    b.type = "button";
    const ic = el("span", "mi");
    ic.innerHTML = `<i class="${icon}"></i>`;
    b.append(el("span", null, label), ic);
    b.onclick = () => run(b);
    m.append(b);
    return b;
  };
  const sep = () => m.append(el("div", "sep"));
  const close = () => m.remove();
  const main = () => {
    m.textContent = "";
    if (S.unread.has(c.id) || c.type === "text") btn("Marcar como lida", "ph-bold ph-check-circle", () => { close(); markChannelRead(c.id); }, S.unread.has(c.id) ? "" : "dim");
    const isFav = (Profile.data.favoritos || []).includes(c.id);
    btn(isFav ? "Remover dos favoritos" : "Favoritar canal", isFav ? "ph-fill ph-star" : "ph-bold ph-star", () => { close(); toggleFav(c.id); });
    sep();
    const mu = muteUntil(c.id);
    if (mu || notifMode(c.id) === "none") {
      const lbl = mu > 0 ? `Silenciado até ${new Date(mu).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}` : "Silenciado";
      m.append(el("div", "ctx-label", lbl));
      btn("Ativar notificações", "ph-bold ph-bell-ringing", () => { close(); setNotifMode(c.id, "all"); toast("Notificações ativadas."); });
    } else btn("Silenciar canal", "ph-bold ph-bell-slash", () => muteMenu(), "has-sub");
    btn("Notificações", "ph-bold ph-bell", () => notifMenu(), "has-sub");
    if (!c.discord && !c.dm) btn("Copiar link do canal", "ph-bold ph-link", async () => {
      close();
      try { await navigator.clipboard.writeText(location.origin + "/#canal=" + encodeURIComponent(c.id)); toast("Link do canal copiado."); } catch { toast("Não consegui copiar o link."); }
    });
    if ((can("manageChannels") || c.my?.gerenciar) && !c.discord && !c.dm) {
      sep();
      const rn = btn("Renomear", "ph-bold ph-pencil-simple", () => { close(); window.Canais?.rename("chan", c.id); });
      rn.firstChild.append(el("kbd", "cc-kbd", "F2"));
      btn("Editar canal e permissões", "ph-bold ph-gear", () => { close(); openChannelEdit(c); });
      if (can("manageChannels")) {
        btn("Duplicar canal", "ph-bold ph-copy", () => { close(); S.socket.emit("create-channel", { name: c.name, type: c.type, cat: c.cat || null, perms: c.synced ? undefined : c.perms, after: c.id }); toast("Canal duplicado."); });
        const kn = window.Canais?.catOf(c.cat)?.name;
        btn(kn ? `Criar canal em ${kn}` : "Criar canal", "ph-bold ph-plus-circle", () => { close(); openNewChannel(c.type, c.cat || null); });
      }
      sep();
      btn(`Excluir #${c.name}`, "ph-bold ph-trash", async () => {
        close();
        if (!(await LobbyUI.confirm(`Excluir o canal "${c.name}"? ${c.type === "text" ? "As mensagens dele somem junto." : ""}`, { ok: "Excluir canal", danger: true }))) return;
        S.socket.emit("channel-delete", c.id, (r) => (r?.ok ? toast("Canal excluído.") : LobbyUI.alert(r?.erro || "Não foi possível excluir.")));
      }, "danger");
    }
  };
  const back = () => { const b = btn("Voltar", "ph-bold ph-caret-left", () => { main(); place(); }, "back"); m.prepend(b); };
  const muteMenu = () => {
    m.textContent = "";
    back();
    m.append(el("div", "ctx-label", "Silenciar por"));
    for (const [label, ms] of [["15 minutos", 15 * 60e3], ["1 hora", 60 * 60e3], ["8 horas", 8 * 60 * 60e3], ["24 horas", 24 * 60 * 60e3], ["Até eu reativar", -1]]) {
      btn(label, "ph-bold ph-bell-slash", () => { close(); muteFor(c.id, ms); toast(ms === -1 ? "Canal silenciado." : `Silenciado por ${label}`); });
    }
    place();
  };
  const notifMenu = () => {
    m.textContent = "";
    back();
    m.append(el("div", "ctx-label", "Notificações"));
    for (const [k, [label, icon]] of Object.entries(NOTIF)) {
      btn(label, notifMode(c.id) === k ? "ph-bold ph-check" : icon, () => { close(); setNotifMode(c.id, k); toast(k === "all" ? "Notificações ativadas." : k === "none" ? "Canal silenciado." : "Você só será avisado sobre menções."); }, notifMode(c.id) === k ? "on" : "");
    }
    place();
  };
  const x0 = e.clientX || e.currentTarget?.getBoundingClientRect?.().left || 0, y0 = e.clientY || e.currentTarget?.getBoundingClientRect?.().bottom || 0;
  const place = () => {
    m.style.left = Math.max(8, Math.min(x0, innerWidth - m.offsetWidth - 8)) + "px";
    m.style.top = Math.max(8, Math.min(y0, innerHeight - m.offsetHeight - 8)) + "px";
  };
  main();
  document.body.append(m);
  place();
  setTimeout(() => document.addEventListener("pointerdown", function off(ev) { if (!m.isConnected) return document.removeEventListener("pointerdown", off); if (!m.contains(ev.target)) { m.remove(); document.removeEventListener("pointerdown", off); } }), 0);
}
$("#notifBtn").onclick = (e) => { const c = S.channels.find((x) => x.id === S.current); if (c) { const r = e.currentTarget.getBoundingClientRect(); openChannelMenu({ preventDefault() {}, stopPropagation() {}, clientX: r.right - 220, clientY: r.bottom + 6 }, c); } };

// ---- qualquer arquivo (PDF, zip, audio...)
const FILE_MAX = 25 * 1024 * 1024;
const fmtSize = (n) => (n >= 1048576 ? (n / 1048576).toFixed(1).replace(".", ",") + " MB" : Math.max(1, Math.round(n / 1024)) + " KB");
async function attachFile(file) {
  if (file.size > FILE_MAX) return LobbyUI.alert(`Esse arquivo tem ${fmtSize(file.size)}. O máximo é 25 MB.`, "Arquivo grande demais");
  const data = await new Promise((res) => { const r = new FileReader(); r.onload = () => res(r.result); r.readAsDataURL(file); });
  clearPreview();
  S.pendingFile = { name: file.name, data, size: file.size };
  const p = $("#preview");
  const box = el("div", "file-prev");
  box.innerHTML = '<i class="ph-bold ph-file"></i>';
  box.append(el("b", null, file.name), el("small", null, fmtSize(file.size)));
  const x = el("button", null, "Remover");
  x.type = "button";
  x.onclick = clearPreview;
  p.append(box, x);
  p.hidden = false;
  input.focus();
}
// escolhe o jeito certo para cada arquivo: imagem, video do chat ou arquivo
function attachAny(f) {
  if (/^image\/(png|jpeg|gif|webp)$/.test(f.type)) return attachImage(f);
  if (/^video\/(mp4|webm)$/.test(f.type) && f.size <= VIDEO_MAX) return attachClip(f);
  return attachFile(f);
}

// ---- enquete
function pollEl(m) {
  const p = m.poll;
  const box = el("div", "poll" + (p.closed ? " closed" : ""));
  box.append(el("b", "poll-q", p.q));
  const total = new Set(p.options.flatMap((o) => o.votes)).size;
  const votes = p.options.reduce((a, o) => a + o.votes.length, 0);
  p.options.forEach((o, i) => {
    const mine = o.votes.includes(S.me?.uid);
    const pct = votes ? Math.round((o.votes.length / votes) * 100) : 0;
    const b = el("button", "poll-opt" + (mine ? " mine" : ""));
    b.type = "button";
    b.disabled = !!p.closed;
    b.style.setProperty("--pct", pct + "%");
    b.title = o.votes.map((u) => S.profiles?.[u]?.name || "alguém").join(", ") || "Ninguém votou ainda";
    const ic = el("i", mine ? "ph-fill ph-check-circle" : p.multi ? "ph-bold ph-square" : "ph-bold ph-circle");
    b.append(ic, el("span", null, o.t), el("small", null, `${o.votes.length} · ${pct}%`));
    b.onclick = () => S.socket.emit("vote", { channelId: m.channelId, id: m.id, i });
    box.append(b);
  });
  const foot = el("div", "poll-foot");
  foot.append(el("span", null, `${total} ${total === 1 ? "pessoa votou" : "pessoas votaram"} · ${p.closed ? "encerrada" : p.multi ? "pode escolher mais de uma" : "escolha uma"}`));
  if (m.authorKey === S.me?.uid || can("manageChannels")) {
    const c = el("button", "link", p.closed ? "Reabrir" : "Encerrar");
    c.type = "button";
    c.onclick = () => S.socket.emit("poll-close", { channelId: m.channelId, id: m.id });
    foot.append(c);
  }
  box.append(foot);
  return box;
}
function openPoll() {
  const d = $("#pollDlg");
  $("#pollQ").value = "";
  $("#pollMulti").checked = false;
  const list = $("#pollOpts");
  list.textContent = "";
  addPollOpt(); addPollOpt();
  d.showModal();
  $("#pollQ").focus();
}
function addPollOpt() {
  const list = $("#pollOpts");
  if (list.children.length >= 10) return;
  const row = el("div", "poll-row");
  const inp = Object.assign(el("input", "text-in"), { maxLength: 80, placeholder: `Opção ${list.children.length + 1}` });
  const x = el("button", "icon-btn");
  x.type = "button";
  x.title = "Remover opção";
  x.innerHTML = '<i class="ph-bold ph-x"></i>';
  x.onclick = () => { if (list.children.length > 2) row.remove(); };
  row.append(inp, x);
  list.append(row);
  $("#pollAdd").hidden = list.children.length >= 10;
  inp.focus();
}
$("#plusBtn").onclick = (e) => {
  e.stopPropagation();
  const open = document.querySelector(".plus-menu");
  if (open) return open.remove();
  const m = el("div", "ctx-menu plus-menu");
  const item = (label, icon, run) => { const b = el("button"); b.type = "button"; const ic = el("span", "mi"); ic.innerHTML = `<i class="${icon}"></i>`; b.append(ic, el("span", null, label)); b.onclick = () => { m.remove(); run(); }; m.append(b); };
  item("Enviar um arquivo", "ph-bold ph-upload-simple", () => $("#fileInput").click());
  item("Criar enquete", "ph-bold ph-chart-bar-horizontal", openPoll);
  item("Agendar mensagem", "ph-bold ph-clock", openSchedule);
  const mine = Scheduled.list().filter((x) => x.server === location.host);
  if (mine.length) item(`Agendadas (${mine.length})`, "ph-bold ph-list-checks", openScheduledList);
  document.body.append(m);
  const r = $("#plusBtn").getBoundingClientRect();
  m.style.left = r.left + "px";
  m.style.top = r.top - m.offsetHeight - 8 + "px";
  setTimeout(() => document.addEventListener("pointerdown", function off(ev) { if (!m.isConnected) return document.removeEventListener("pointerdown", off); if (!m.contains(ev.target)) { m.remove(); document.removeEventListener("pointerdown", off); } }), 0);
};
$("#pollAdd").onclick = addPollOpt;
$("#pollDlg").addEventListener("close", () => {
  if ($("#pollDlg").returnValue !== "ok") return;
  const q = $("#pollQ").value.trim();
  const options = [...$("#pollOpts").querySelectorAll("input")].map((i) => i.value.trim()).filter(Boolean);
  if (!q || new Set(options).size < 2) return LobbyUI.alert("A enquete precisa de uma pergunta e pelo menos 2 opções diferentes.");
  S.socket.emit("message", { channelId: S.current, text: "", poll: { q, options, multi: $("#pollMulti").checked } }, (r) => { if (!r?.ok) LobbyUI.alert(r?.erro || "Não foi possível criar a enquete."); });
});

// ---- frase de status com prazo para sumir ("jogando até as 22h")
const subExpired = (pf) => !!pf?.subAte && pf.subAte < Date.now();
function setStatusText(text, until) {
  const perfil = { ...(Profile.data.perfil || S.me.perfil || {}), sub: String(text || "").trim().slice(0, 60), subAte: until || 0 };
  S.me.perfil = perfil;
  Profile.save({ perfil });
  S.socket.emit("profile", { perfil });
  renderMe(); renderMembers();
}
function statusTextBox(onDone) {
  const box = el("div", "st-text");
  box.onclick = (e) => e.stopPropagation();
  const cur = subExpired(S.me.perfil) ? "" : S.me.perfil?.sub || "";
  const inp = Object.assign(el("input", "text-in"), { maxLength: 60, placeholder: "Ex.: jogando até as 22h", value: cur });
  const sel = el("select");
  for (const [v, t] of [["0", "Não apagar"], ["1", "Apagar em 1 hora"], ["4", "Apagar em 4 horas"], ["dia", "Apagar hoje à noite"], ["168", "Apagar em 7 dias"]]) { const o = el("option", null, t); o.value = v; sel.append(o); }
  const save = el("button", "btn primary sm", "Salvar");
  save.type = "button";
  save.onclick = () => {
    const v = sel.value;
    let until = 0;
    if (v === "dia") { const d = new Date(); d.setHours(23, 59, 0, 0); until = d.getTime(); } else if (v !== "0") until = Date.now() + Number(v) * 3600e3;
    setStatusText(inp.value, inp.value.trim() ? until : 0);
    onDone?.();
  };
  const clear = el("button", "btn ghost sm", "Limpar");
  clear.type = "button";
  clear.onclick = () => { setStatusText("", 0); onDone?.(); };
  inp.onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); save.click(); } };
  const row = el("div", "st-row");
  row.append(clear, save);
  box.append(el("small", "st-h", "Frase de status"), inp, sel, row);
  return box;
}

// ---- figurinhas
S.stickers = [];
let stickerPop = null;
function openStickers(anchor) {
  if (stickerPop) { stickerPop.remove(); stickerPop = null; return; }
  const pop = el("div", "emoji-pop sticker-pop");
  const head = el("div", "ep-head");
  head.append(el("b", "sp-t", "Figurinhas"));
  const add = el("button", "btn ghost ep-add", "Adicionar");
  add.type = "button";
  add.title = "Enviar uma figurinha nova (PNG ou WEBP sem fundo, ou GIF)";
  head.append(add);
  const grid = el("div", "ep-grid sp-grid");
  const fill = () => {
    grid.textContent = "";
    if (!S.stickers.length) grid.append(el("div", "ep-empty", "Nenhuma figurinha ainda. Clique em Adicionar e escolha uma imagem sem fundo (PNG, WEBP ou GIF)."));
    for (const s of S.stickers) {
      const b = el("button", "ep-item sp-item");
      b.type = "button";
      b.title = s.name;
      const img = el("img");
      img.src = s.url; img.alt = s.name; img.loading = "lazy";
      b.append(img);
      b.onclick = () => {
        pop.remove(); stickerPop = null;
        S.socket.emit("message", { channelId: S.current, text: "", sticker: s.id, replyTo: S.replyTo?.id }, (r) => { if (!r?.ok) LobbyUI.alert(r?.erro || "Não foi possível enviar a figurinha."); });
        S.replyTo = null; setComposeCtx();
      };
      if (s.by === S.me?.uid || can("manageServer")) b.oncontextmenu = async (ev) => {
        ev.preventDefault();
        if (await LobbyUI.confirm(`Apagar a figurinha "${s.name}" do servidor?`, { ok: "Apagar", danger: true })) S.socket.emit("sticker-delete", s.id);
      };
      grid.append(b);
    }
  };
  pop._fill = fill;
  add.onclick = () => {
    const f = Object.assign(el("input"), { type: "file", accept: "image/png,image/webp,image/gif,image/jpeg" });
    f.onchange = async () => {
      const file = f.files[0];
      if (!file) return;
      const max = file.type === "image/gif" ? 6 : 3;
      if (file.size > max * 1048576) return LobbyUI.alert(`O máximo é ${max} MB.`, "Imagem grande demais");
      const name = await LobbyUI.prompt("Nome da figurinha:", file.name.replace(/\.[^.]+$/, "").slice(0, 32), { title: "Nova figurinha", ok: "Adicionar" });
      if (name === null) return;
      const data = await new Promise((res) => { const r = new FileReader(); r.onload = () => res(r.result); r.readAsDataURL(file); });
      S.socket.emit("sticker-add", { name, data }, (r) => (r?.ok ? toast("Figurinha adicionada.") : LobbyUI.alert(r?.erro || "Não foi possível adicionar.")));
    };
    f.click();
  };
  fill();
  pop.append(head, grid, el("div", "ep-foot", "Clique para enviar · clique com o botão direito para apagar as que você adicionou"));
  document.body.append(pop);
  const r = anchor.getBoundingClientRect();
  pop.style.left = Math.max(8, Math.min(r.right - pop.offsetWidth, innerWidth - pop.offsetWidth - 8)) + "px";
  pop.style.top = Math.max(8, r.top - pop.offsetHeight - 8) + "px";
  stickerPop = pop;
  setTimeout(() => document.addEventListener("pointerdown", function off(ev) {
    if (!pop.isConnected) return document.removeEventListener("pointerdown", off);
    if (!pop.contains(ev.target) && !anchor.contains(ev.target) && !ev.target.closest("dialog, .lui-back")) { pop.remove(); if (stickerPop === pop) stickerPop = null; document.removeEventListener("pointerdown", off); }
  }), 0);
}

function updateTimeoutUi() {
  const to = S.me ? timeoutUntil(S.me.uid) : 0;
  input.disabled = !!to;
  $("#composer").classList.toggle("locked", !!to);
  if (to) input.placeholder = `Você está de castigo até ${new Date(to).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}`;
  else { const c = S.channels.find((x) => x.id === S.current); if (c) input.placeholder = c.discord ? `Conversar em #${c.name} (vai para o Discord)` : (c.dm ? `Conversar com ${c.name}` : `Conversar em #${c.name}`); }
  clearTimeout(updateTimeoutUi.t);
  if (to) updateTimeoutUi.t = setTimeout(updateTimeoutUi, to - Date.now() + 500);
}
function renderTyping() {
  const now = Date.now();
  for (const [n, t] of S.typing) if (now - t > 3000) S.typing.delete(n);
  const names = [...S.typing.keys()];
  const box = $("#typing");
  box.textContent = "";
  box.classList.toggle("on", names.length > 0);
  if (!names.length) return;
  const dots = el("span", "ty-dots");
  dots.append(el("i"), el("i"), el("i"));
  box.append(dots);
  if (names.length >= 4) return box.append("Várias pessoas estão digitando…");
  names.forEach((n, i) => { if (i) box.append(i === names.length - 1 ? " e " : ", "); box.append(el("b", null, n)); });
  box.append(names.length === 1 ? " está digitando…" : " estão digitando…");
}

// composer
const input = $("#msgInput");
let lastTypingSent = 0;
const KITTY_CMDS = [
  ["/tocar", "<link>", "toca ou põe na fila (YouTube, SoundCloud, .mp3)"],
  ["/pular", "", "pula a música"], ["/pausar", "", "pausa"], ["/continuar", "", "continua"],
  ["/parar", "", "para tudo e a KittyBot sai"], ["/fila", "", "mostra a fila"], ["/ajuda", "", "o que a KittyBot sabe fazer"],
];
function renderCmdHint() {
  const v = input.value;
  const box = $("#cmdHint");
  const m = /^\/(\S*)$/.exec(v.trim()) && !v.includes(" ") ? v.trim().slice(1).toLowerCase() : null;
  const list = m === null ? [] : KITTY_CMDS.filter(([c]) => c.slice(1).startsWith(m));
  box.hidden = !list.length;
  if (!list.length) return;
  box.innerHTML = "";
  const head = el("div", "cmd-head");
  head.append(Object.assign(el("img"), { src: "/kittybot.svg", alt: "" }), el("span", null, "KittyBot · DJ"));
  box.append(head);
  for (const [c, argx, desc] of list) {
    const b = el("button", "cmd-item");
    b.type = "button";
    b.append(el("b", null, c), el("code", null, argx), el("span", null, desc));
    b.onclick = () => { input.value = c + " "; input.focus(); renderCmdHint(); };
    box.append(b);
  }
}
input.addEventListener("input", renderCmdHint);
input.addEventListener("blur", () => setTimeout(() => ($("#cmdHint").hidden = true), 150));
input.addEventListener("input", () => {
  fitComposer();
  if (Date.now() - lastTypingSent > 2000 && input.value.trim()) {
    lastTypingSent = Date.now();
    S.socket.emit("typing", S.current);
  }
});
input.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); sendMessage(); }
});
input.addEventListener("paste", (e) => {
  const file = [...(e.clipboardData?.files || [])].find((f) => f.type.startsWith("image/"));
  if (file) { e.preventDefault(); attachImage(file); }
});
$("#fileInput").addEventListener("change", (e) => {
  const f = e.target.files[0];
  if (f) attachAny(f);
  e.target.value = "";
});
$("#messages").addEventListener("dragover", (e) => e.preventDefault());
$("#messages").addEventListener("drop", (e) => {
  e.preventDefault();
  const f = e.dataTransfer.files[0];
  if (f) attachAny(f);
});

async function attachImage(file) {
  if (!/^image\/(png|jpeg|gif|webp)$/.test(file.type)) return LobbyUI.alert("Só imagens PNG, JPG, GIF ou WEBP.");
  let dataUrl = await new Promise((res) => { const r = new FileReader(); r.onload = () => res(r.result); r.readAsDataURL(file); });
  // fotos grandes viram JPG menor (GIF fica como esta, pra manter a animacao)
  if (file.type !== "image/gif" && file.size > 1.5 * 1024 * 1024) dataUrl = await shrink(dataUrl);
  if (file.type === "image/gif" ? file.size > GIF_MAX : dataUrl.length > 11 * 1024 * 1024) return LobbyUI.alert(file.type === "image/gif" ? "O máximo para GIF é 15 MB." : "O máximo para imagens é 8 MB.", "Imagem grande demais");
  S.pendingVideo = null; S.pendingFile = null;
  S.pendingImage = dataUrl;
  const p = $("#preview");
  p.innerHTML = "";
  const img = el("img");
  img.src = dataUrl;
  const x = el("button", null, "Remover");
  x.type = "button";
  x.onclick = clearPreview;
  p.append(img, x);
  p.hidden = false;
  input.focus();
}
function shrink(dataUrl) {
  return new Promise((res) => {
    const img = new Image();
    img.onload = () => {
      const k = Math.min(1, 2048 / Math.max(img.width, img.height));
      const c = document.createElement("canvas");
      c.width = Math.round(img.width * k);
      c.height = Math.round(img.height * k);
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
      res(c.toDataURL("image/jpeg", 0.85));
    };
    img.src = dataUrl;
  });
}
function clearPreview() { S.pendingImage = null; S.pendingVideo = null; S.pendingFile = null; $("#preview").hidden = true; $("#preview").innerHTML = ""; }

let emojiPop = null;
function openEmojiPicker(anchor, onPick) {
  if (emojiPop) { emojiPop.remove(); const same = emojiPop._anchor === anchor; emojiPop = null; if (same) return; }
  const pop = el("div", "emoji-pop");
  pop._anchor = anchor;
  const head = el("div", "ep-head");
  const search = Object.assign(el("input", "text-in"), { placeholder: "Procurar emoji" });
  const add = el("button", "btn ghost ep-add", "Adicionar");
  add.type = "button";
  add.title = "Enviar um emoji novo para o servidor (PNG, GIF ou WEBP)";
  head.append(search, add);
  const grid = el("div", "ep-grid");
  const fill = () => {
    grid.innerHTML = "";
    const q = search.value.trim().toLowerCase().replace(/:/g, "");
    const list = allEmojis().filter((e) => !q || e.name.includes(q));
    if (!list.length) grid.append(el("div", "ep-empty", "Nenhum emoji com esse nome."));
    for (const e of list) {
      const b = el("button", "ep-item");
      b.type = "button";
      b.title = `:${e.name}:`;
      const img = el("img");
      img.src = e.url;
      img.alt = e.name;
      img.loading = "lazy";
      b.append(img);
      b.onclick = () => { onPick(`:${e.name}:`); pop.remove(); emojiPop = null; };
      if (!e.builtin && (e.by === S.me?.uid || can("manageServer"))) {
        b.oncontextmenu = async (ev) => {
          ev.preventDefault();
          if (await LobbyUI.confirm(`Apagar o emoji :${e.name}: do servidor?`, { ok: "Apagar", danger: true })) S.socket.emit("emoji-delete", e.id, () => setTimeout(fill, 200));
        };
      }
      grid.append(b);
    }
  };
  search.oninput = fill;
  add.onclick = () => {
    const f = Object.assign(el("input"), { type: "file", accept: "image/png,image/gif,image/webp,image/jpeg" });
    f.onchange = async () => {
      const file = f.files[0];
      if (!file) return;
      if (file.size > 2 * 1024 * 1024) return LobbyUI.alert("Imagem grande demais (máx. 2 MB).");
      const base = file.name.replace(/\.[^.]+$/, "").toLowerCase().replace(/[^a-z0-9_]+/g, "_").slice(0, 32);
      const name = await LobbyUI.prompt("Nome do emoji (sem espaço, vira :nome:):", base, { title: "Novo emoji", ok: "Adicionar" });
      if (!name) return;
      const data = await new Promise((res) => { const r = new FileReader(); r.onload = () => res(r.result); r.readAsDataURL(file); });
      S.socket.emit("emoji-add", { name, data }, (r) => { if (r?.ok) { toast(`Emoji :${r.name}: adicionado.`); setTimeout(fill, 200); } else LobbyUI.alert(r?.erro || "Não foi possível adicionar."); });
    };
    f.click();
  };
  fill();
  pop.append(head, grid, el("div", "ep-foot", "Clique para usar · clique com o botão direito para apagar os que você enviou"));
  document.body.append(pop);
  const r = anchor.getBoundingClientRect();
  const w = pop.offsetWidth, h = pop.offsetHeight;
  pop.style.left = Math.max(8, Math.min(r.right - w, innerWidth - w - 8)) + "px";
  pop.style.top = (r.top - h - 8 > 8 ? r.top - h - 8 : Math.min(r.bottom + 8, innerHeight - h - 8)) + "px";
  emojiPop = pop;
  search.focus();
  setTimeout(() => document.addEventListener("pointerdown", function off(ev) {
    if (!pop.isConnected) return document.removeEventListener("pointerdown", off);
    if (!pop.contains(ev.target) && !anchor.contains(ev.target) && !ev.target.closest("dialog")) { pop.remove(); if (emojiPop === pop) emojiPop = null; document.removeEventListener("pointerdown", off); }
  }), 0);
}
// coloca o texto onde esta o cursor
function insertAtCursor(ta, text) {
  const s = ta.selectionStart ?? ta.value.length, e = ta.selectionEnd ?? ta.value.length;
  const pre = ta.value.slice(0, s), sp = pre && !/\s$/.test(pre) ? " " : "";
  const add = sp + text + " ";
  if (ta.maxLength > 0 && ta.value.length - (e - s) + add.length > ta.maxLength) return toast("Não cabe mais nada aqui.");
  ta.value = pre + add + ta.value.slice(e);
  ta.selectionStart = ta.selectionEnd = s + add.length;
  ta.focus();
  ta.dispatchEvent(new Event("input"));
}
// botao de emoji da caixa de texto: um painel so com abas Emoji | Figurinhas (como no Discord)
function pickerTabs(pop, active) {
  const tabs = el("div", "ep-tabs");
  for (const [k, label] of [["emoji", "Emoji"], ["fig", "Figurinhas"]]) {
    const b = el("button", k === active ? "on" : "", label);
    b.type = "button";
    b.onclick = () => { if (k === active) return; openComposerPicker(k); };
    tabs.append(b);
  }
  pop.prepend(tabs);
}
function openComposerPicker(tab) {
  const a = $("#emojiBtn");
  if (emojiPop) { emojiPop.remove(); emojiPop = null; }
  if (stickerPop) { stickerPop.remove(); stickerPop = null; }
  if (tab === "fig") { openStickers(a); if (stickerPop) { pickerTabs(stickerPop, "fig"); const r = a.getBoundingClientRect(); stickerPop.style.top = Math.max(8, r.top - stickerPop.offsetHeight - 8) + "px"; } }
  else { openEmojiPicker(a, (t) => insertAtCursor(input, t)); if (emojiPop) { pickerTabs(emojiPop, "emoji"); const r = a.getBoundingClientRect(); emojiPop.style.top = Math.max(8, r.top - emojiPop.offsetHeight - 8) + "px"; } }
  localStorage.setItem("lobbyAbaPicker", tab);
}
$("#emojiBtn").onclick = () => {
  if (emojiPop?._anchor === $("#emojiBtn") || stickerPop) { emojiPop?.remove(); emojiPop = null; stickerPop?.remove(); stickerPop = null; return; }
  openComposerPicker(localStorage.getItem("lobbyAbaPicker") === "fig" ? "fig" : "emoji");
};

function sendMessage() {
  const text = input.value.trim();
  Mention.close();
  if (S.editing) {
    const m = S.editing;
    if (!text && !m.image && !m.media) return;
    S.socket.emit("edit-message", { channelId: m.channelId, id: m.id, text }, (r) => { if (!r?.ok) LobbyUI.alert(r?.erro || "Não foi possível editar a mensagem."); });
    S.editing = null;
    input.value = "";
    setComposeCtx();
    fitComposer();
    return;
  }
  if (!text && !S.pendingImage && !S.pendingVideo && !S.pendingFile) return;
  if (S.pendingVideo || S.pendingFile) toast(S.pendingFile ? "Enviando o arquivo…" : "Enviando o vídeo…");
  S.socket.emit("message", { channelId: S.current, text, image: S.pendingImage, video: S.pendingVideo, file: S.pendingFile ? { name: S.pendingFile.name, data: S.pendingFile.data } : undefined, replyTo: S.replyTo?.id }, (r) => {
    if (!r?.ok) LobbyUI.alert(r?.erro || "Não foi possível enviar. O arquivo é inválido ou grande demais.");
  });
  S.replyTo = null;
  setComposeCtx();
  input.value = "";
  fitComposer();
  clearPreview();
}

// ---------- membros / perfil ----------
// foto em GIF fica parada (1o quadro) e so anima quando a pessoa fala na chamada (ou no cartao dela)
const gifStill = new Map();
const isGif = (url) => /^data:image\/gif|\.gif(\?|$)/i.test(url || "");
function stillOf(url) {
  if (!gifStill.has(url)) {
    gifStill.set(url, new Promise((res) => {
      const img = new Image();
      if (/^https?:/i.test(url) && !url.startsWith(location.origin)) img.crossOrigin = "anonymous";
      img.onload = () => {
        try {
          const c = document.createElement("canvas");
          const s = Math.min(256, img.naturalWidth || 256), r = s / Math.max(img.naturalWidth, img.naturalHeight);
          c.width = Math.round(img.naturalWidth * r); c.height = Math.round(img.naturalHeight * r);
          c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
          res(c.toDataURL("image/png"));
        } catch { res(null); }
      };
      img.onerror = () => res(null);
      img.src = url;
    }));
  }
  return gifStill.get(url);
}
// foto de perfil em video curto: o video toca mudo em loop por cima da imagem parada
const isVideoAv = (url) => /\.(mp4|webm)(\?|$)/i.test(String(url || "")) || /^data:video\//.test(String(url || ""));
const stillAv = (url) => (url && /\.(mp4|webm)(\?|$)/i.test(url) ? url.replace(/\.(mp4|webm)(\?|$)/i, ".webp$2") : url);
// Leveza (10-12-2026): a foto em video tocava em loop em TODO lugar (lista, call, cada mensagem, painel) = um player por
// copia, todos juntos: 1 GB na placa de video e ~60% de CPU com o Lobby so aberto. Mesma regra da 2.23 (efeitos de nome):
// fica parada e so toca com o mouse em cima da foto/linha/mensagem/cartao, falando na call, no cartao do perfil ou na
// previa de quem escolhe. Ao tirar o mouse volta ao comeco. Fora da tela ou com o Lobby escondido, para.
const AV_LIVE = ".avatar:hover, :is(li, .msg, .lc-msg, [class*='card'], .ctx-menu, #meName):hover .avatar, .speaking .avatar, .avatar.speaking, .ucard .avatar, .ns-pv-av .avatar, .vl-who .avatar";
const AvPlay = {
  vis: new Set(),
  io: typeof IntersectionObserver === "function" ? new IntersectionObserver((es) => {
    for (const e of es) {
      if (!e.target.isConnected) { AvPlay.forget(e.target); continue; }
      if (e.isIntersecting) AvPlay.vis.add(e.target); else AvPlay.vis.delete(e.target);
      AvPlay.apply(e.target);
    }
  }) : null,
  watch(v) { if (!this.io) { v.autoplay = true; return; } this.io.observe(v); },
  forget(v) { this.vis.delete(v); try { this.io?.unobserve(v); } catch {} if (!v.paused) v.pause(); },
  apply(v) {
    const on = this.vis.has(v) && !document.hidden && v.isConnected && !!v.parentElement?.matches(AV_LIVE);
    if (on) { if (v.paused) v.play().catch(() => {}); }
    else { if (!v.paused) v.pause(); if (v.currentTime) v.currentTime = 0; }
  },
  syncIn(root) { for (const v of root?.querySelectorAll?.(".avatar.vid > video") || []) this.apply(v); if (root?.matches?.(".avatar.vid")) this.syncIn(root.parentElement); },
  syncAll() { for (const v of [...this.vis]) this.apply(v); },
};
// o :hover so muda depois do evento: confere no quadro seguinte
{ let q = 0; const kick = () => { if (!q) q = requestAnimationFrame(() => { q = 0; AvPlay.syncAll(); }); };
  for (const ev of ["pointerover", "pointerout", "pointerleave"]) document.addEventListener(ev, kick, { passive: true });
  document.addEventListener("visibilitychange", () => AvPlay.syncAll()); }
function avatarEl(u, size = "") {
  const a = el("div", "avatar" + (size ? " " + size : ""));
  if (u.avatar && isVideoAv(u.avatar)) {
    a.classList.add("vid");
    const poster = u.avatarPoster || stillAv(u.avatar);
    if (poster && !/^data:video/.test(poster)) a.style.backgroundImage = `url("${poster}")`;
    const v = el("video");
    Object.assign(v, { src: u.avatar, muted: true, loop: true, autoplay: false, playsInline: true, preload: "metadata" });
    v.setAttribute("muted", ""); v.setAttribute("aria-hidden", "true");
    AvPlay.watch(v); // parada; toca so com o mouse em cima, falando ou no cartao (AvPlay)
    a.append(v);
  } else if (u.avatar && isGif(u.avatar)) {
    a.classList.add("gif");
    a.style.setProperty("--av-anim", `url("${u.avatar}")`);
    stillOf(u.avatar).then((still) => { if (still) a.style.backgroundImage = `url("${still}")`; else a.classList.add("gif-live"); });
  } else if (u.avatar) a.style.backgroundImage = `url("${u.avatar}")`;
  else { a.style.background = T.color(u.color); a.style.color = T.ink(T.color(u.color)); a.textContent = (u.name || "?").trim()[0]?.toUpperCase() || "?"; }
  return a;
}
// ---------- cargos ----------
const rolesOf = (uid) => {
  const ids = S.roles?.members?.[uid] || [];
  return (S.roles?.roles || []).filter((r) => ids.includes(r.id)); // ja vem na ordem (mais alto primeiro)
};
// cor do nick: a do cargo mais alto que tem cor; senao a cor que a pessoa escolheu
function nameColor(uid, fallback) {
  const r = rolesOf(uid).find((x) => x.color);
  const c = r ? r.color : T.color(fallback);
  return T.nick(c); // tema Cinza: cor apagada (theme.js, a mesma conta do Inicio)
}

// coroa em cima do avatar de quem e dono do servidor
function crowned(av, uid, size = "") {
  if (!uid || uid !== S.roles?.owner) return av;
  const w = el("span", "av-crowned" + (size ? " " + size : ""));
  const c = el("i", "ph-fill ph-crown-simple av-crown");
  c.title = "Dona do servidor";
  w.append(av, c);
  return w;
}
// etiqueta HOST removida (06-12-2026, pedido dela: nao tem mais utilidade)
// etiqueta BOT no mesmo padrao das ADMIN/MOD (06-12-2026, pedido dela): contorno lilas com brilho leve
const botBadge = () => el("span", "badge staff-badge is-bot", "BOT");
// beta-ui 20 (13 · Neon): etiqueta animada ADMIN (dona ou cargo Administrador) / MOD (cargo que expulsa, bane ou silencia)
const STAFF_MOD_PERMS = ["kick", "ban", "mute"];
function staffKind(uid) {
  if (!uid || String(uid).startsWith("bot:")) return null;
  const roles = rolesOf(uid);
  if (uid === S.roles?.owner || roles.some((r) => r.admin || r.perms?.admin)) return "admin";
  return roles.some((r) => STAFF_MOD_PERMS.some((p) => r.perms?.[p])) ? "mod" : null;
}
function staffBadge(uid) {
  const k = staffKind(uid);
  if (!k) return null;
  const b = el("span", "badge staff-badge is-" + k, k === "admin" ? "ADMIN" : "MOD");
  b.title = k === "admin" ? "Administra o servidor" : "Modera o servidor";
  return b;
}
// subnick (frase estilo MSN que a pessoa escreve no perfil)
function subnickOf(uid, u) {
  const pf = uid === S.me?.uid ? S.me.perfil : S.profiles?.[uid]?.perfil || u?.perfil;
  return subExpired(pf) ? "" : (pf?.sub || "").trim();
}
function subnickEl(uid, u, cls) {
  const t = subnickOf(uid, u);
  if (!t) return null;
  const s = el("span", cls);
  linkify(s, t);
  s.title = t;
  return s;
}
function memberRow(u, i, offline = false) {
  const li = el("li", "member" + (offline ? " off" : ""));
  li.style.setProperty("--i", i);
  renderMembers.seen ||= new Set();
  if (!offline && renderMembers.seen.size && !renderMembers.seen.has(u.uid)) li.classList.add("m-new");
  if (!offline) renderMembers.seen.add(u.uid);
  const a = avatarEl(u);
  a.classList.add("dot", "st-" + (offline ? "offline" : statusOf(u)));
  const n = el("span", "m-name");
  const top = el("span", "m-top");
  top.append(styledName(u, u.uid));
  if (u.bot) top.append(botBadge());
  const staff = u.bot ? null : staffBadge(u.uid);
  if (staff) top.append(staff);
  const act = offline ? null : u.uid === "bot:kitty" ? kittyActivity() : u.activity;
  if (act) top.append(activityIcon(act));
  n.append(top);
  const sn = subnickEl(u.uid, u, "m-sub");
  if (sn) n.append(sn);
  if (act) n.append(activityLine(act));
  li.append(offline ? a : crowned(a, u.uid), n);
  li.onclick = (e) => openUserCard(e, u.uid, u);
  li.oncontextmenu = (e) => openUserMenu(e, u.uid, u);
  return li;
}
function renderMembers() {
  const ul = $("#memberList");
  ul.innerHTML = "";
  const seen = new Set();
  const list = S.users.filter((u) => { const k = keyOf(u); if (seen.has(k)) return false; seen.add(k); return u.uid === S.me?.uid || statusOf(u) !== "invisible"; });
  const onIds = new Set(list.map((u) => u.uid));
  list.push(KITTY_MEMBER);
  $("#membersTitle").textContent = "";
  $("#membersTitle").hidden = true;
  // no topo: quem esta jogando ou ouvindo agora (cartoes, como a "Atividade" do Discord). 04-12-2026 (escolha C dela,
  // sem fundo colorido): um card so para tudo (jogo, Spotify, KittyBot), 64px: foto, nome, "Jogando/Ouvindo/Tocando X",
  // o detalhe (tempo de jogo / artista / sala) e a capinha nitida do jogo ou do album na direita
  const playing = [];
  for (const u of list) {
    if (u.uid === "bot:kitty") continue;
    if (u.activity) playing.push([u, u.activity]);
    if (u.listening?.title) playing.push([u, { ...u.listening, type: "spotify" }]);
  }
  const kact = kittyActivity();
  if (kact) playing.push([KITTY_MEMBER, kact]);
  if (playing.length) {
    ul.append(el("li", "mgroup", `Atividade — ${playing.length}`));
    for (const [u, a] of playing) ul.append(actCard(u, a));
  }
  // grupos separados para cargos marcados "mostrar separado", como no Discord
  const groups = new Map();
  for (const r of (S.roles?.roles || []).filter((x) => x.hoist)) groups.set(r.id, { name: r.name, list: [] });
  groups.set("_on", { name: "Online", list: [] });
  for (const u of list) {
    const top = rolesOf(u.uid).find((r) => r.hoist);
    groups.get(top ? top.id : "_on").list.push(u);
  }
  let i = 0;
  for (const g of groups.values()) {
    if (!g.list.length) continue;
    ul.append(el("li", "mgroup", `${g.name} — ${g.list.length}`));
    for (const u of g.list.sort((a, b) => a.name.localeCompare(b.name))) ul.append(memberRow(u, i++));
  }
  // offline: quem ja entrou no servidor e nao esta aqui agora (quem esta invisivel tambem aparece aqui)
  const off = Object.entries(S.profiles || {})
    .filter(([uid, p]) => p?.name && !onIds.has(uid) && !uid.startsWith("bot:") && uid !== S.me?.uid)
    .map(([uid, p]) => ({ ...p, uid }))
    .sort((a, b) => a.name.localeCompare(b.name));
  if (off.length) {
    ul.append(el("li", "mgroup", `Offline — ${off.length}`));
    for (const u of off) ul.append(memberRow(u, i++, true));
  }
}

// ---------- status como na Steam: online, ausente ou invisivel (aparece offline para os outros) ----------
const STATUS = {
  online: { label: "Online", desc: "Todo mundo vê que você está aqui." },
  away: { label: "Ausente", desc: "Você aparece, mas como longe do PC." },
  invisible: { label: "Invisível", desc: "Aparece offline para os outros. Você continua vendo tudo." },
};
const statusOf = (u) => (u && STATUS[u.status] ? u.status : "online");
// a pessoa esta online para mim? (invisivel conta como offline, menos eu mesma)
const visibleOnline = (uid) => { const u = S.users.find((x) => x.uid === uid); return u && (statusOf(u) !== "invisible" || uid === S.me?.uid) ? u : null; };
function setMyStatus(st) {
  if (!STATUS[st] || !S.me) return;
  S.me.status = st;
  const mine = S.users.find((x) => x.uid === S.me.uid);
  if (mine) mine.status = st;
  Profile.save({ status: st });
  S.socket?.emit("status", st);
  renderMe(); renderMembers();
}
// botao "● Online ▾" no meu cartao: abre o menu com os tres status
function statusPicker(host) {
  const b = el("button", "st-pick");
  b.type = "button";
  b.title = "Mudar status";
  const paint = () => { const s = statusOf(S.me); b.innerHTML = `<i class="st-dot st-${s}"></i><span>${STATUS[s].label}</span><i class="ph-bold ph-caret-down"></i>`; };
  paint();
  b.onclick = (ev) => {
    ev.stopPropagation();
    const old = host.querySelector(".st-menu");
    if (old) return old.remove();
    const m = el("div", "st-menu");
    for (const [k, v] of Object.entries(STATUS)) {
      const it = el("button", "st-item" + (statusOf(S.me) === k ? " on" : ""));
      it.type = "button";
      it.innerHTML = `<i class="st-dot st-${k}"></i><span><b>${v.label}</b><small>${v.desc}</small></span>`;
      it.onclick = (e2) => {
        e2.stopPropagation();
        setMyStatus(k);
        paint();
        m.remove();
        host.querySelectorAll(".ucard-av, .bp-av").forEach((a) => { a.classList.remove("st-online", "st-away", "st-invisible", "st-ingame"); a.classList.add("st-" + k); });
        const line = host.querySelector(".bp-state"); if (line) { line.className = "bp-state st-" + k; }
      };
      m.append(it);
    }
    m.append(el("div", "sep"), statusTextBox(() => m.remove()));
    const par = b.offsetParent || host;
    m.style.top = (b.offsetTop + b.offsetHeight + 6) + "px";
    m.style.left = b.offsetLeft + "px";
    par.append(m);
    // nao coube embaixo (cartao perto do fim da tela): abre para cima
    if (m.getBoundingClientRect().bottom > innerHeight - 8) m.style.top = Math.max(4, b.offsetTop - m.offsetHeight - 6) + "px";
  };
  return b;
}

// ---------- perfil grande (estilo Steam): capa, foto com moldura do status, numeros e vitrines ----------
// cartao grande: o mesmo cartao, maior, numa janela no meio da tela (clique na foto da pessoa)
function closeBigCard() { document.querySelector(".ucard-modal")?.remove(); }
function openBigCard(uid, fallback = {}) {
  document.querySelectorAll(".ucard:not(.big)").forEach((c) => c.remove());
  closeBigCard();
  const wrap = el("div", "ucard-modal");
  wrap.setAttribute("role", "dialog");
  wrap.setAttribute("aria-modal", "true");
  const card = openUserCard(null, uid, fallback, { big: true });
  wrap.setAttribute("aria-label", "Perfil de " + (card.querySelector(".ucard-name")?.textContent || ""));
  const x = el("button", "ucm-x");
  x.type = "button";
  x.title = "Fechar (Esc)";
  x.innerHTML = '<i class="ph-bold ph-x"></i>';
  x.onclick = closeBigCard;
  card.append(x);
  wrap.append(card);
  // clicar fora fecha; algo dentro que tira o cartao (ex.: tirar cargo) fecha a janela junto
  wrap.addEventListener("pointerdown", (ev) => { if (ev.target === wrap) closeBigCard(); });
  new MutationObserver((_, ob) => { if (!card.isConnected || !wrap.contains(card)) { ob.disconnect(); wrap.remove(); } }).observe(wrap, { childList: true });
  const esc = (ev) => { if (ev.key === "Escape") { ev.stopPropagation(); closeBigCard(); } };
  document.addEventListener("keydown", esc, true);
  new MutationObserver((_, ob) => { if (!wrap.isConnected) { ob.disconnect(); document.removeEventListener("keydown", esc, true); } }).observe(document.body, { childList: true });
  document.body.append(wrap);
  x.focus({ preventScroll: true });
}

// cartao da pessoa (clique no nome)
// tempo relativo ("há 5 min")
const timeAgo = (t) => { const m = Math.round((Date.now() - t) / 60000); return m < 1 ? "agora" : m < 60 ? `há ${m} min` : m < 1440 ? `há ${Math.round(m / 60)} h` : new Date(t).toLocaleDateString("pt-BR"); };

// medidas de pixel que caem em pixels inteiros da tela (125%, 150%...): texturas pixel e bordas ficam nitidas
//  --hp  = ~2 px de CSS por pixel do desenho; --hp1 = 1 pixel de verdade da tela
function setPixelUnits() {
  const d = window.devicePixelRatio || 1, r = document.documentElement.style;
  r.setProperty("--hp", Math.max(1, Math.round(d * 2)) / d + "px");
  r.setProperty("--hp1", Math.max(1, Math.round(d)) / d + "px");
}
setPixelUnits();
addEventListener("resize", setPixelUnits);
function applyCardLook(card, pf) {
  card.classList.remove(...[...card.classList].filter((c) => c.startsWith("pat-") || c.startsWith("font-")), "custom-bg", "custom-font", "custom-text", "custom-title");
  for (const k of ["--card-bg", "--card-ink", "--card-font", "--card-text", "--card-title"]) card.style.removeProperty(k);
  if (pf?.bg) {
    card.classList.add("custom-bg");
    card.style.setProperty("--card-bg", pf.bg);
    card.style.setProperty("--card-ink", T.ink(pf.bg));
    Legible.watch(card);
  } else if (card._lg) Legible.run(card); // tirou o fundo: volta as cores originais
}
// beta-ui 15 (aprovado 05-12-2026): com fundo proprio no cartao, todo texto fica legivel.
// Mede cada texto contra o fundo que esta atras dele e, se faltar contraste (4,5), puxa a cor para o escuro
// (fundo claro) ou para o claro (fundo escuro), mantendo o tom. Nome em degrade: ajusta cada cor.
const Legible = (() => {
  const cv = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  // qualquer cor do CSS (inclusive color-mix / color(srgb ...)) -> [r, g, b, a]
  const rgba = (s) => { cv.clearRect(0, 0, 1, 1); cv.fillStyle = "#000"; cv.fillStyle = s; cv.fillRect(0, 0, 1, 1); const d = cv.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2], d[3] / 255]; };
  const lum = ([r, g, b]) => { const f = (c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
  const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  const bgOf = (n) => { for (let e = n; e; e = e.parentElement) { const c = rgba(getComputedStyle(e).backgroundColor); if (c[3] > 0.5) return c; } return [30, 30, 46, 1]; };
  const NEED = 4.5;
  const fix = (fg, bg) => {
    if (ratio(fg, bg) >= NEED) return null;
    const to = lum(bg) > 0.18 ? [17, 17, 27] : [255, 255, 255];
    for (let t = 0.1; t <= 1.001; t += 0.1) { const c = fg.map((v, i) => (i < 3 ? Math.round(v + (to[i] - v) * t) : 1)); if (ratio(c, bg) >= NEED) return c; }
    return to;
  };
  const css = (c) => `rgb(${c[0]}, ${c[1]}, ${c[2]})`;
  // nao mexe no que fica em cima de imagem / foto (capa, vidro, foto redonda, botao de fechar)
  const SKIP = ".lc-cover, .r3-glass, .r3-now.hero, .ucm-x, .avatar, .lc-av";
  function run(root) {
    // desfaz o ajuste anterior (o fundo pode ter mudado no editor)
    for (const n of root.querySelectorAll("[data-lg]")) {
      if (n.dataset.lg === "g") n.style.setProperty("--g", n.dataset.lgWas); else n.style.color = n.dataset.lgWas;
      delete n.dataset.lg; delete n.dataset.lgWas;
    }
    if (!root.classList.contains("custom-bg")) return;
    for (const n of root.querySelectorAll("*")) {
      if (!n.getClientRects().length || n.closest(SKIP)) continue;
      const cs = getComputedStyle(n);
      const bg = bgOf(n);
      if (n.classList.contains("nick") && n.classList.contains("grad")) {
        const stops = cs.getPropertyValue("--g").match(/#[0-9a-f]{3,8}\b|rgba?\([^)]*\)/gi) || [];
        if (!stops.some((s) => fix(rgba(s), bg))) continue;
        n.dataset.lg = "g"; n.dataset.lgWas = n.style.getPropertyValue("--g");
        n.style.setProperty("--g", `linear-gradient(90deg, ${stops.map((s) => { const c = rgba(s); return css(fix(c, bg) || c); }).join(", ")})`);
        continue;
      }
      const own = [...n.childNodes].some((t) => t.nodeType === 3 && t.textContent.trim());
      if (!own && n.tagName !== "I") continue;
      const fg = rgba(cs.color);
      if (fg[3] < 0.1) continue; // texto transparente = pintado pelo degrade de fundo (nome em degrade)
      const c = fix(fg, bg);
      if (!c) continue;
      n.dataset.lg = "c"; n.dataset.lgWas = n.style.color;
      n.style.color = css(c);
    }
  }
  // roda quando o cartao entra na tela e de novo quando chega coisa nova dentro (Spotify, jogos, fotos)
  function watch(card) {
    let pend = 0;
    const go = () => { pend = 0; if (card.isConnected) run(card); };
    const kick = () => { if (!pend) pend = requestAnimationFrame(go); };
    if (!card._lg) {
      card._lg = new MutationObserver((ms) => { if (ms.some((m) => [...m.addedNodes].some((a) => a.nodeType === 1))) kick(); });
      card._lg.observe(card, { childList: true, subtree: true });
    }
    kick();
    setTimeout(go, 500); // depois da animacao de abrir
  }
  return { run, watch };
})();

// =====================================================================
// PERFIL "IDENTIDADE LOBBY" (2026-11-29; card v1 em 01-12-2026): capa (imagem da pessoa ou degrade na cor dela), foto redonda,
// nome na fonte grande do app, o que e da pessoa numa caixa so, ultimas mensagens e fotos em abas
// =====================================================================
function lobbyCover(p, uid, cls) {
  const c = el("div", "lc-cover " + cls);
  const col = (p.style?.gradient?.length >= 2 ? p.style.gradient[0] : null) || nameColor(uid, p.color);
  if (p.banner && p.perfil?.capaAscii) { c.style.setProperty("--lc", col); asciiCover(c, p.banner, col); return c; }
  if (p.banner) { c.style.backgroundImage = `url("${p.banner}")`; c.classList.add("img"); return c; }
  c.style.setProperty("--lc", col);
  // card v1 (01-12-2026, escolha dela): sem capa, um degrade na cor da pessoa (antes: arte de letrinhas)
  c.classList.add("grad");
  if (p.style?.gradient?.length >= 2) c.style.setProperty("--lc2", p.style.gradient[1]);
  return c;
}
// capa em letrinhas (01-12-2026, escolha dela): a foto/GIF da capa vira ASCII na cor da pessoa.
// O canvas sempre desenha o 1o quadro de um GIF; os quadros vem do ImageDecoder (Electron/Chrome), no ritmo do GIF.
// Para sozinho quando o card fecha. Foto parada (ou animacoes reduzidas no Windows): desenha uma vez.
const ASCII_RAMP = " .:-=+*#%@";
function asciiCover(c, url, color) {
  const cv = el("canvas", "lc-ascii-cv");
  c.append(cv);
  const tiny = document.createElement("canvas");
  const tctx = tiny.getContext("2d", { willReadFrequently: true });
  const font = `700 8px ${getComputedStyle(document.documentElement).getPropertyValue("--font-mono") || "monospace"}`;
  const paint = (src, sw, sh) => {
    const W = cv.clientWidth, H = cv.clientHeight;
    if (!W || !H || !sw || !sh) return false;
    const dpr = devicePixelRatio || 1, cw = 5, ch = 8; // letra de 8 px
    const cols = Math.floor(W / cw), rows = Math.floor(H / ch);
    if (cv.width !== Math.round(W * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
    tiny.width = cols; tiny.height = rows;
    const k = Math.max(W / sw, H / sh), vw = W / k, vh = H / k;
    tctx.drawImage(src, (sw - vw) / 2, (sh - vh) / 2, vw, vh, 0, 0, cols, rows);
    const px = tctx.getImageData(0, 0, cols, rows).data;
    const g = cv.getContext("2d");
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, W, H);
    g.font = font;
    g.textBaseline = "top";
    g.fillStyle = color;
    for (let i = 0; i < cols * rows; i++) {
      const L = (0.2126 * px[i * 4] + 0.7152 * px[i * 4 + 1] + 0.0722 * px[i * 4 + 2]) / 255;
      const chr = ASCII_RAMP[Math.min(ASCII_RAMP.length - 1, Math.floor(L * ASCII_RAMP.length))];
      if (chr === " ") continue;
      g.globalAlpha = 0.35 + 0.65 * L;
      g.fillText(chr, (i % cols) * cw, Math.floor(i / cols) * ch);
    }
    g.globalAlpha = 1;
    return true;
  };
  // espera o card aparecer na tela (ele e montado antes de entrar na pagina)
  const shown = () => new Promise((ok) => { const t0 = performance.now(); const f = () => (cv.clientWidth ? ok(true) : performance.now() - t0 > 3000 ? ok(false) : requestAnimationFrame(f)); f(); });
  const animate = isGif(url) && "ImageDecoder" in window && !matchMedia("(prefers-reduced-motion: reduce)").matches;
  (async () => {
    if (!(await shown())) return;
    if (animate) {
      try {
        const dec = new ImageDecoder({ data: (await fetch(url)).body, type: "image/gif" });
        await dec.tracks.ready;
        const n = dec.tracks.selectedTrack.frameCount || 1;
        for (let i = 0; c.isConnected; i = (i + 1) % n) {
          const { image } = await dec.decode({ frameIndex: i });
          paint(image, image.displayWidth, image.displayHeight);
          const ms = Math.max(66, (image.duration || 100000) / 1000); // no maximo ~15 quadros por segundo
          image.close();
          await new Promise((r) => setTimeout(r, ms));
        }
        dec.close();
        return;
      } catch {} // nao deu para ler os quadros: mostra parado
    }
    const img = new Image();
    img.onload = () => paint(img, img.naturalWidth, img.naturalHeight);
    img.src = url;
  })();
}
function lcSection(title, cls = "") { const s = el("section", "lc-sec " + cls); s.append(el("h4", "lc-h", title)); return s; }
// linha de informacoes: online · desde nov 2026 · 128 msgs (as duas ultimas chegam do servidor)
function lcMeta(uid, isKitty) {
  const u = isKitty ? KITTY_MEMBER : visibleOnline(uid);
  const st = !u ? "offline" : statusOf(u);
  const meta = el("div", "lc-meta");
  const dot = el("b", "st-" + st, { online: "● online", away: "● ausente", invisible: "● invisível", offline: "○ offline" }[st]);
  meta.append(dot);
  const rest = el("span");
  meta.append(rest);
  return { meta, rest, state: st };
}
function fillStats(uid, rest, onStats, offlineLine) {
  S.socket?.emit("profile-stats", uid, (s) => {
    if (!s) return;
    if (offlineLine && s.visto) rest.textContent = " · visto " + timeAgo(s.visto);
    onStats?.(s);
  });
}
// segunda linha do nome: o nome original (quando a pessoa tem apelido no servidor) ou a conta do Discord
function lcHandle(uid, p, isMe) {
  const disc = isMe ? S.me?.discord : p.discord || S.users.find((u) => u.uid === uid)?.discord;
  const base = p.baseName && p.baseName !== p.name ? p.baseName : "";
  const t = disc ? "@" + disc : base;
  return t ? el("div", "lc-handle", t) : null;
}
// frase de status num balao ao lado da foto (como o status personalizado do Discord)
function lcBubble(uid, p, preview = false) {
  const sub = preview ? String(p.perfil?.sub || "").trim() : subnickOf(uid, p);
  if (!sub) return null;
  const b = el("div", "lc-bubble-st");
  linkify(b, sub);
  b.title = sub;
  return b;
}
// nota pessoal sobre a pessoa: so eu vejo (fica guardada neste PC)
const Notes = {
  all() { try { return JSON.parse(localStorage.getItem("lobbyNotas") || "{}"); } catch { return {}; } },
  get(uid) { return this.all()[uid] || ""; },
  set(uid, t) { try { const o = this.all(); if (t.trim()) o[uid] = t.slice(0, 256); else delete o[uid]; localStorage.setItem("lobbyNotas", JSON.stringify(o)); } catch {} },
};
function lcNote(uid) {
  const sec = lcSection("nota");
  const ta = Object.assign(el("textarea", "lc-note"), { placeholder: "Adicionar uma nota", title: "Só você vê esta nota", maxLength: 256, rows: 1, value: Notes.get(uid) });
  const fit = () => { ta.style.height = "auto"; ta.style.height = Math.min(120, ta.scrollHeight) + "px"; };
  ta.oninput = () => { Notes.set(uid, ta.value); fit(); };
  ta.onclick = ta.onkeydown = ta.onpointerdown = (e) => e.stopPropagation();
  setTimeout(fit, 0);
  sec.append(ta);
  return sec;
}
function lcTags(uid, p, card, opts, isKitty, noSub = false) {
  const box = el("div", "lc-tags");
  if (uid === S.roles?.owner) box.append(Object.assign(el("span", "lc-tag gold"), { innerHTML: '<i class="ph-fill ph-crown-simple"></i> dona' }));
  if (isKitty) box.append(el("span", "lc-tag", "bot · dj do servidor"));
  const mine = isKitty ? [] : rolesOf(uid);
  const manage = !isKitty && !opts.preview && can("manageRoles") && (uid === S.me?.uid || canActOn(uid));
  for (const r of mine) {
    const c = el("span", "lc-tag role");
    const dot = el("i");
    dot.style.background = r.color || "var(--faint)";
    c.append(dot, document.createTextNode("@" + r.name.toLowerCase()));
    if (manage) { const x = el("button", null, "×"); x.type = "button"; x.title = "Remover cargo"; x.onclick = (e) => { e.stopPropagation(); S.socket.emit("member-role", { uid, roleId: r.id, on: false }); card.remove(); }; c.append(x); }
    box.append(c);
  }
  if (manage) {
    const free = (S.roles?.roles || []).filter((r) => !mine.includes(r));
    if (free.length) {
      const sel = el("select", "lc-tag add");
      sel.append(Object.assign(el("option", null, "+ cargo"), { value: "" }));
      for (const r of free) sel.append(Object.assign(el("option", null, r.name), { value: r.id }));
      sel.onclick = (e) => e.stopPropagation();
      sel.onchange = () => { if (sel.value) S.socket.emit("member-role", { uid, roleId: sel.value, on: true }); card.remove(); };
      box.append(sel);
    }
  }
  if (!noSub) { const sub = subnickOf(uid, p); if (sub) { const t = el("span", "lc-tag sub"); linkify(t, sub); box.append(t); } }
  return box.childNodes.length ? box : null;
}
// "Mandar mensagem para ..." no cartao: Enter abre a conversa privada ja com a mensagem enviada
function lcDmBox(uid, p, card) {
  const box = el("form", "lc-dm");
  const inp = Object.assign(el("input"), { placeholder: `Mandar mensagem para ${p.name || "a pessoa"}`, maxLength: 4000, autocomplete: "off" });
  box.append(inp);
  box.onsubmit = (e) => {
    e.preventDefault();
    const t = inp.value.trim();
    card.remove(); closeBigCard();
    if (S.profiles?.[uid]?.guid && window.lobbyDesktop?.centralOpen) return openDm(uid, t); // vai para o Inicio ja com a mensagem
    openDm(uid);
    if (t) S.socket.emit("message", { channelId: S.current, text: t });
  };
  return box;
}
function lcAvatar(p, uid, cls) {
  const av = avatarEl(p, "lg");
  av.classList.add("lc-av", cls);
  const online = visibleOnline(uid);
  if (online) av.classList.add("dot", "st-" + statusOf(online));
  return av;
}

// ---------- perfil novo (beta-ui item 6, aprovado 03-12-2026): card compacto C + perfil completo R3/E2 ----------
// capas dos jogos: Steam (sem chave). Capa vertical 600x900; sem ela (jogo antigo), a horizontal.
const steamCapsule = (appid) => `https://cdn.akamai.steamstatic.com/steam/apps/${appid}/library_600x900.jpg`;
const steamHero = (appid) => `https://cdn.akamai.steamstatic.com/steam/apps/${appid}/library_hero.jpg`;
function gameCover(appid, cls) {
  const box = el("span", "gcov " + (cls || ""));
  if (!appid) { box.classList.add("none"); box.innerHTML = '<i class="ph-fill ph-game-controller"></i>'; return box; }
  const img = el("img");
  img.alt = "";
  img.loading = "lazy";
  img.referrerPolicy = "no-referrer";
  img.onerror = () => { if (!img.dataset.alt) { img.dataset.alt = 1; img.src = steamHeader(appid); } else { img.remove(); box.classList.add("none"); box.innerHTML = '<i class="ph-fill ph-game-controller"></i>'; } };
  img.src = steamCapsule(appid);
  box.append(img);
  return box;
}
// jogo de agora -> appid da Steam (o servidor acha pelo nome e guarda)
const gameApps = new Map();
function gameAppOf(name, fn) {
  if (!name) return fn(null);
  if (gameApps.has(name)) return fn(gameApps.get(name));
  if (!S.socket) return fn(null);
  S.socket.emit("steam-game", name, (g) => { gameApps.set(name, g?.appid || null); fn(g?.appid || null); });
}
const sinceTxt = (t) => (t ? new Date(t).toLocaleDateString("pt-BR", { day: "numeric", month: "short", year: "numeric" }).replace(/\./g, "").replace(/ de /g, " ") : "—");
const playFor = (act) => { const m = act?.since ? Math.max(1, Math.round((Date.now() - act.since) / 60000)) : 0; return m ? (m < 60 ? `há ${m} min` : `há ${Math.floor(m / 60)} h ${m % 60 ? (m % 60) + " min" : ""}`.trim()) : "agora"; };
// "Jogando agora" do card compacto: capa pequena + nome + ha quanto tempo
function c5Play(act) {
  const row = el("div", "c5-play");
  const cov = act.type === "listening" ? activityIcon(act) : gameCover(null, "mini");
  if (act.type !== "listening") gameAppOf(act.name, (id) => { if (id) cov.replaceWith(gameCover(id, "mini")); });
  const t = el("div", "c5-play-t");
  t.append(el("b", null, act.name), el("span", null, "● " + playFor(act)));
  row.append(cov, t);
  if (act.type !== "listening") row.dataset.game = act.name;
  return row;
}
function c5Sec(title, cls = "") { const s = el("section", "c5-sec lc-sec " + cls); s.append(el("h4", "c5-h lc-h", title)); return s; }
function c5Avatar(p, uid, cls, onOpen) {
  const av = lcAvatar(p, uid, cls);
  if (onOpen) {
    av.classList.add("av-open");
    av.tabIndex = 0;
    av.setAttribute("role", "button");
    av.title = "Ver perfil completo";
    av.onclick = (ev) => { ev.stopPropagation(); onOpen(); };
    av.onkeydown = (ev) => { if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); onOpen(); } };
  }
  return av;
}

function openUserCard(e, uid, fallback = {}, opts = {}) {
  e?.stopPropagation?.();
  // opts.preview: monta o cartao com o rascunho do perfil e devolve (editor do cartao), sem abrir na tela
  // opts.big: o perfil completo, aberto numa janela no meio da tela
  if (opts.big) return bigProfile(uid, fallback);
  const prevOpen = opts.preview ? null : document.querySelector(".ucard:not(.big)");
  prevOpen?.remove();
  if (opts.toggle && prevOpen?.dataset.uid === uid) return; // clicar de novo fecha
  const isMe = uid === S.me?.uid;
  const isKitty = uid === "bot:kitty";
  const p = { ...fallback, ...(S.profiles[uid] || {}), ...(isMe ? { name: S.me.name, avatar: S.me.avatar, color: S.me.color, style: S.me.style, banner: S.me.banner, perfil: S.me.perfil } : {}), ...(opts.preview || {}) };
  const pf = p.perfil || {};
  // card compacto C (beta-ui item 6): capa, foto 96 com o recado ao lado, nome + @, sobre, jogando agora,
  // membro desde + cargos numa linha, e embaixo (depois de uma linha) Editar + Online no seu / mensagem no dos outros
  const card = el("div", "ucard lbc c5" + (isMe ? " me" : "") + (opts.preview ? " preview" : ""));
  applyCardLook(card, pf);
  card.dataset.uid = uid;
  card.append(lobbyCover(p, uid, "lbc-cover"));
  const top = el("div", "c5-top");
  top.append(c5Avatar(p, uid, "lbc-av", !opts.preview && !isKitty ? () => openBigCard(uid, fallback) : null));
  const bub = lcBubble(uid, p, !!opts.preview);
  if (bub) top.append(bub);
  card.append(top);
  const body = el("div", "c5-in lc-body");
  const idBox = el("div", "c5-idbox");
  const who = el("div", "c5-who lc-id");
  const name = el("div", "lc-name ucard-name");
  name.append(styledName(p, uid));
  who.append(name);
  const handle = lcHandle(uid, p, isMe);
  if (handle) who.append(handle);
  idBox.append(who);
  const { rest, state } = lcMeta(uid, isKitty);
  const seen = el("div", "c5-seen");
  seen.append(rest);
  idBox.append(seen);
  if (pf.bio) { const b = el("div", "c5-bio lc-bio ucard-bio"); linkify(b, pf.bio); idBox.append(b); }
  body.append(idBox);
  const act = isKitty ? kittyActivity() : (S.users.find((u) => u.uid === uid)?.activity || (isMe ? S.myActivity : null));
  if (act) { const s = c5Sec(act.type === "listening" ? "Ouvindo agora" : "Jogando agora"); s.append(c5Play(act)); body.append(s); }
  const meta = el("div", "c5-meta");
  const since = !isKitty && c5Sec("Membro desde");
  if (since) { since.append(el("div", "c5-v", "…")); meta.append(since); }
  const tags = lcTags(uid, p, card, opts, isKitty, true);
  if (tags) { const s = c5Sec("Cargos"); s.append(tags); meta.append(s); }
  if (meta.children.length) body.append(meta);
  if (since) fillStats(uid, rest, (st) => { since.querySelector(".c5-v").textContent = sinceTxt(st.desde); }, state === "offline" && !isMe && !opts.preview);
  if (isKitty) {
    const help = c5Sec("Comandos");
    help.append(el("div", "kitty-help", "/tocar <link> · /pular · /pausar · /continuar · /parar · /fila\nou escreva: @KittyBot tocar <link>"));
    body.append(help);
    const vol = el("div", "lc-sec");
    vol.append(kittyVolumeControl());
    body.append(vol);
  }
  if (!opts.preview) {
    if (isMe) {
      const acts = el("div", "c5-acts");
      const ed = el("button", "c5-btn");
      ed.type = "button";
      ed.innerHTML = '<i class="ph ph-pencil-simple"></i><span>Editar</span>';
      ed.onclick = () => { card.remove(); openSettings(); showPane("perfil"); };
      acts.append(ed, statusPicker(card));
      body.append(acts);
    } else if (!isKitty) {
      const acts = el("div", "c5-acts one");
      acts.append(lcDmBox(uid, p, card));
      body.append(acts);
    }
  }
  card.append(body);
  if (opts.preview) return card;

  document.body.append(card);
  const w = card.offsetWidth || 360, hgt = card.offsetHeight || 260;
  if (opts.anchor) {
    // aberto pelo painel de baixo: sobe a partir dele
    const r = opts.anchor.getBoundingClientRect();
    card.style.left = Math.max(8, Math.min(r.left + 8, innerWidth - w - 8)) + "px";
    card.style.top = Math.max(8, r.top - hgt - 8) + "px";
    card.style.transformOrigin = "bottom left";
  } else {
    card.style.left = Math.max(8, Math.min((e?.clientX ?? 200) - 20, innerWidth - w - 8)) + "px";
    card.style.top = Math.max(8, Math.min((e?.clientY ?? 200) - 20, innerHeight - hgt - 8)) + "px";
  }
  setTimeout(() => document.addEventListener("pointerdown", function off(ev) {
    if (!card.contains(ev.target) && !opts.anchor?.contains(ev.target) && !ev.target.closest(".ctx-menu")) { card.remove(); document.removeEventListener("pointerdown", off); }
    else if (!card.isConnected) document.removeEventListener("pointerdown", off);
  }), 0);
}

// bloco do Spotify no perfil (P1): capa, musica, artista · album e o tempo correndo; sem ouvir = "Ultima no Spotify · ha X"
function spotifyBox(m, live) {
  const f = el("div", "r3-ficha sp-box" + (live ? "" : " past"));
  const lbl = el("div", "r3-lbl");
  const t = el("span");
  if (live) { const eq = el("span", "mact-eq"); eq.innerHTML = "<i></i><i></i><i></i>"; t.append(eq, document.createTextNode("OUVINDO NO SPOTIFY")); }
  else t.textContent = "ÚLTIMA NO SPOTIFY" + (m.at ? " · " + timeAgo(m.at) : "");
  lbl.append(t, el("i", "ph-fill ph-spotify-logo sp-logo"));
  const row = el("div", "sp-song");
  const cov = el("span", "sp-cov");
  if (m.cover) cov.style.backgroundImage = `url("${m.cover}")`;
  else cov.innerHTML = '<i class="ph-fill ph-music-notes"></i>';
  const tx = el("div", "sp-tx");
  tx.append(el("b", null, m.title), el("span", null, [m.artist, m.album].filter(Boolean).join(" · ")));
  if (live && m.durationMs) {
    const pr = el("div", "sp-prog");
    const a = el("span", null, "0:00"), bar = el("span", "sp-bar"), fill = el("i"), b = el("span", null, djFmt(m.durationMs / 1000));
    bar.append(fill);
    pr.append(a, bar, b);
    tx.append(pr);
    const tick = () => {
      if (!f.isConnected) return clearInterval(iv);
      const pos = Math.min(m.durationMs, Math.max(0, Date.now() - (m.since || Date.now()))) / 1000;
      a.textContent = djFmt(pos);
      fill.style.width = (pos / (m.durationMs / 1000)) * 100 + "%";
    };
    const iv = setInterval(tick, 1000);
    tick();
  }
  row.append(cov, tx);
  f.append(lbl, row);
  return f;
}
// perfil completo R3/E2 (beta-ui item 6, aprovado 03-12-2026): capa larga, "Editar perfil" no canto da capa,
// nome + Online e "@ · recado" no cabecalho; faixa com cargos | membro desde | mensagens; embaixo, a esquerda
// Jogando agora (faixa fina) + Sobre mim (+ nota e fotos), a direita os 3 jogos favoritos (capas de 104 px)
function bigProfile(uid, fallback = {}) {
  const isMe = uid === S.me?.uid;
  const isKitty = uid === "bot:kitty";
  const p = { ...fallback, ...(S.profiles[uid] || {}), ...(isMe ? { name: S.me.name, avatar: S.me.avatar, color: S.me.color, style: S.me.style, banner: S.me.banner, perfil: S.me.perfil } : {}) };
  const pf = p.perfil || {};
  const card = el("div", "ucard big lbp r3" + (isMe ? " me" : ""));
  applyCardLook(card, pf);
  card.dataset.uid = uid;
  const u = isKitty ? KITTY_MEMBER : visibleOnline(uid);
  const act = isKitty ? kittyActivity() : u?.activity || (isMe ? S.myActivity : null);
  card.append(lobbyCover(p, uid, "lbp-cover"));
  // botoes no canto da capa
  const edit = el("div", "r3-edit");
  const glass = (icon, label, run, title) => { const b = el("button", "r3-glass"); b.type = "button"; b.innerHTML = `<i class="ph ${icon}"></i>${label ? `<span>${label}</span>` : ""}`; if (title) b.title = title; b.onclick = run; edit.append(b); return b; };
  if (isMe) glass("ph-pencil-simple", "Editar perfil", () => { closeBigCard(); openSettings(); showPane("perfil"); });
  else if (!isKitty) {
    glass("ph-chat-circle-dots", "Mensagem", () => { closeBigCard(); openDm(uid); });
    glass("ph-dots-three", "", (ev) => openUserMenu(ev, uid, p), "Mais (volume, mencionar...)");
  }
  if (edit.children.length) card.append(edit);
  // cabecalho
  const hd = el("div", "r3-hd");
  hd.append(lcAvatar(p, uid, "lbp-av"));
  const id = el("div", "r3-id");
  const l1 = el("div", "r3-l1");
  const name = el("div", "lc-name ucard-name");
  name.append(styledName(p, uid));
  l1.append(name);
  const { rest, state } = lcMeta(uid, isKitty);
  if (isMe) l1.append(statusPicker(card));
  else { const chip = el("span", "r3-state st-" + state); chip.append(el("i", "st-dot st-" + state), document.createTextNode({ online: "Online", away: "Ausente", invisible: "Invisível", offline: "Offline" }[state] || "Offline")); l1.append(chip); }
  const l2 = el("div", "r3-l2");
  const handle = lcHandle(uid, p, isMe);
  if (handle) l2.append(handle);
  const bub = lcBubble(uid, p);
  if (bub) l2.append(bub);
  l2.append(rest);
  id.append(l1, l2);
  hd.append(id);
  card.append(hd);
  // faixa: cargos | membro desde | mensagens
  const strip = el("div", "r3-strip");
  const tags = lcTags(uid, p, card, {}, isKitty, true);
  const vr = () => el("i", "r3-vr");
  if (tags) strip.append(tags);
  const sinceChip = el("span", "r3-chip");
  sinceChip.innerHTML = '<i class="ph ph-calendar-blank"></i><span>Desde …</span>';
  const msgChip = el("span", "r3-chip");
  msgChip.innerHTML = '<i class="ph ph-chat-circle"></i><span>… mensagens</span>';
  if (!isKitty) { if (tags) strip.append(vr()); strip.append(sinceChip, vr(), msgChip); }
  if (strip.children.length) card.append(strip);
  // corpo em duas colunas
  const left = el("div", "r3-left");
  if (act && (u || isKitty)) {
    const now = el("div", "r3-now");
    const mini = act.type === "listening" ? activityIcon(act) : gameCover(null, "mini");
    const t = el("div", "r3-now-t");
    t.append(el("small", null, act.type === "listening" ? "OUVINDO AGORA" : "JOGANDO AGORA"), el("b", null, act.name), el("span", null, playFor(act)));
    now.append(mini, t);
    if (act.type !== "listening") gameAppOf(act.name, (gid) => { if (!gid) return; mini.replaceWith(gameCover(gid, "mini")); now.style.setProperty("--hero", `url("${steamHero(gid)}")`); now.classList.add("hero"); });
    left.append(now);
  }
  const ficha = (title, node) => { const f = el("div", "r3-ficha"); f.append(el("div", "r3-lbl", title), node); return f; };
  if (pf.bio) { const b = el("div", "lc-bio ucard-bio r3-v"); linkify(b, pf.bio); left.append(ficha("SOBRE MIM", b)); }
  else if (!isKitty) left.append(ficha("SOBRE MIM", el("p", "lc-empty", isMe ? "Seu perfil ainda está vazio. Conte um pouco de você em Editar perfil." : "Essa pessoa ainda não escreveu nada no perfil.")));
  if (isKitty) left.append(ficha("COMANDOS", el("div", "kitty-help", "/tocar <link> · /pular · /pausar · /continuar · /parar · /fila\nou escreva: @KittyBot tocar <link>")));
  // Spotify (beta-ui item 12, escolha P1 dela): ouvindo agora; sem ouvir, a ultima musica (vem do servidor)
  const spSlot = el("div", "sp-slot");
  if (!isKitty) left.append(spSlot);
  if (u?.listening?.title) spSlot.replaceWith(spotifyBox(u.listening, true));
  if (!isMe && !isKitty) { const n = lcNote(uid); n.classList.add("r3-ficha"); left.append(n); }
  // FOTOS: tirado a pedido dela (03-12-2026); as ja salvas nao aparecem mais
  const right = el("div", "r3-right");
  if (!isKitty) {
    const lbl = el("div", "r3-lbl", "TOP 3");
    if (isMe) { const a = el("button", "r3-link", "editar"); a.type = "button"; a.onclick = () => { closeBigCard(); openSettings(); showPane("perfil"); setTimeout(() => $("#pcFavSearch")?.focus(), 50); }; lbl.append(a); }
    right.append(lbl);
    const favs = (pf.favs || []).slice(0, 3);
    if (favs.length) {
      const g = el("div", "r3-fav3");
      for (const f of favs) {
        const it = el("div", "r3-fav");
        it.title = f.nome;
        it.append(gameCover(f.appid, "big"), el("b", null, f.nome));
        g.append(it);
      }
      right.append(g);
    } else right.append(el("p", "lc-empty r3-favempty", isMe ? "Escolha até 3 jogos favoritos em Editar perfil." : "Nenhum jogo favorito ainda."));
  }
  const two = el("div", "r3-two lbp-cols");
  two.append(left);
  if (right.children.length) two.append(right);
  card.append(two);
  if (!isKitty) fillStats(uid, rest, (st) => {
    if (st.musica?.title && spSlot.isConnected) spSlot.replaceWith(spotifyBox(st.musica, false));
    sinceChip.querySelector("span").textContent = "Desde " + sinceTxt(st.desde);
    const n = Number(st.msgs || 0);
    msgChip.querySelector("span").textContent = `${n.toLocaleString("pt-BR")} ${n === 1 ? "mensagem" : "mensagens"}`;
  }, state === "offline" && !isMe);
  return card;
}


function openLightbox(url) {
  const box = el("div", "lightbox");
  const img = el("img");
  img.src = url;
  const open = el("a", "lb-open", "Abrir original");
  open.href = url; open.target = "_blank"; open.rel = "noopener noreferrer";
  box.append(img, open);
  box.onclick = (e) => { if (e.target !== open) box.remove(); };
  const esc = (e) => { if (e.key === "Escape") { box.remove(); removeEventListener("keydown", esc, true); } };
  addEventListener("keydown", esc, true);
  document.body.append(box);
}

// clicar no meu nome/foto no painel de baixo abre o meu cartao
$(".me-panel").addEventListener("click", (e) => {
  if (!e.target.closest("#meAvatar, .me-name") || !S.me) return;
  openUserCard(e, S.me.uid, S.me, { anchor: $(".me-panel .me-id") || $(".me-panel"), toggle: true });
});

// ---------- configuracoes do servidor (cargos) ----------
function renderBans() {
  const box = $("#banList");
  box.innerHTML = "";
  const bans = Object.entries(S.roles?.bans || {});
  if (!bans.length) return box.append(el("p", "hint", "Ninguém banido."));
  for (const [uid, b] of bans) {
    const row = el("div", "role-row ban-row");
    const p = { name: b.name, ...(S.profiles[uid] || {}) };
    const left = el("div", "ban-who");
    left.append(avatarEl(p, "xs"), el("b", null, b.name), el("span", "hint", "desde " + new Date(b.at).toLocaleDateString("pt-BR")));
    const un = el("button", "btn ghost", "Desbanir");
    un.type = "button";
    un.disabled = !can("ban");
    un.onclick = () => S.socket.emit("mod", { action: "unban", target: uid }, (r) => (r?.ok ? toast(`${b.name} pode voltar.`) : LobbyUI.alert(r?.erro || "Não foi possível concluir.")));
    row.append(left, un);
    box.append(row);
  }
}
// feedbacks que a galera mandou (botao "Enviar feedback" e janela de erro). So a dona ve; marca como resolvido.
function renderFeedbacks() {
  const box = $("#fbList");
  box.innerHTML = "";
  S.socket.emit("feedback-list", (r) => {
    box.innerHTML = "";
    if (!r?.ok) return box.append(el("p", "hint", "Só a dona do servidor vê os feedbacks."));
    if (!r.itens.length) return box.append(el("p", "hint", "Nenhum feedback ainda."));
    const TIPO = { erro: "Erro do app", bug: "Problema", ideia: "Ideia" };
    for (const f of r.itens) {
      const row = el("div", "role-row" + (f.feito ? " fb-feito" : ""));
      const top = el("div", "ban-who");
      top.append(el("b", null, f.nome || "Sem nome"), el("span", "hint", `${TIPO[f.tipo] || f.tipo} · ${new Date(f.em).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })} · build ${f.build || "?"}${f.origem === "web" ? " · navegador" : ""}`));
      row.append(top);
      if (f.texto) row.append(el("div", null, f.texto));
      if (f.detalhes) { const d = el("details"); d.append(el("summary", "hint", "Detalhes técnicos"), el("pre", "md-pre", f.detalhes)); row.append(d); }
      const lab = el("label", "chk-row");
      const ck = el("input"); ck.type = "checkbox"; ck.checked = !!f.feito;
      ck.onchange = () => S.socket.emit("feedback-feito", { id: f.id, feito: ck.checked }, (x) => { if (x?.ok) row.classList.toggle("fb-feito", ck.checked); else { ck.checked = !ck.checked; toast("Não foi possível marcar."); } });
      lab.append(ck, document.createTextNode(" Resolvido"));
      row.append(lab);
      box.append(row);
    }
  });
}
// "Enviar feedback": um texto livre + detalhes do app (versao, ultimos erros da pagina). No app de PC sai pelo
// processo principal (vai para o servidor do Lobby mesmo estando no servidor de um amigo); no navegador, para este servidor.
const ERROS_PAGINA = [];
const guardaErro = (t) => { ERROS_PAGINA.push(new Date().toLocaleTimeString("pt-BR") + " " + String(t).slice(0, 600)); if (ERROS_PAGINA.length > 5) ERROS_PAGINA.shift(); };
addEventListener("error", (e) => guardaErro(`${e.message} (${(e.filename || "").split("/").pop()}:${e.lineno})`));
addEventListener("unhandledrejection", (e) => guardaErro("promessa: " + (e.reason?.message || e.reason)));
async function openFeedback() {
  const texto = await LobbyUI.text("Conte o que deu errado ou o que você gostaria que o Lobby tivesse. Lemos todos os feedbacks.", {
    title: "Enviar feedback", placeholder: "Ex.: ao entrar na chamada, o som de outra pessoa some.", note: "Vai junto: versão do app e os últimos erros desta tela (nada das suas conversas).", icon: "✉" });
  if (!texto?.trim()) return;
  const detalhes = [`servidor: ${location.host}`, `navegador: ${navigator.userAgent}`, ERROS_PAGINA.length ? "erros recentes:\n" + ERROS_PAGINA.join("\n") : "sem erros recentes"].join("\n");
  const payload = { tipo: "bug", texto: texto.trim(), detalhes };
  let r;
  try {
    r = window.lobbyDesktop?.feedbackSend ? await window.lobbyDesktop.feedbackSend(payload)
      : await (await fetch("/app/feedback", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...payload, nome: S.me?.name || "", origem: "web" }) })).json();
  } catch { r = null; }
  if (r?.ok) toast(r.guardado ? "Sem internet agora: o feedback sai sozinho depois." : "Obrigado. Recebemos seu feedback.");
  else LobbyUI.alert(r?.erro || "Não foi possível enviar agora. Tente novamente em alguns minutos.", "Feedback não enviado");
}
function showServerPane(name) {
  if (name === "bans") renderBans();
  if (name === "feedback") renderFeedbacks();
  if (name === "bots") renderBots();
  document.querySelectorAll("#serverSettings .tabs button").forEach((b) => b.classList.toggle("on", b.dataset.pane === name));
  document.querySelectorAll("#serverSettings .pane").forEach((p) => (p.hidden = p.dataset.pane !== name));
  $("#srvSetTitle").textContent = document.querySelector(`#serverSettings .tabs button[data-pane="${name}"]`)?.textContent || "";
}
document.querySelectorAll("#serverSettings .tabs button").forEach((b) => (b.onclick = () => showServerPane(b.dataset.pane)));
function openServerSettings() {
  if (!anyManage()) return;
  $("#srvSetName").textContent = $("#serverName").textContent || "Servidor";
  $("#srvNameInput").value = $("#serverName").textContent || "";
  renderServerBanner();
  renderRoleEditor();
  renderServerIcon();
  $("#srvBotsTab").hidden = !isServerOwner();
  if ($("#srvBotsTab").hidden && !document.querySelector('#serverSettings .pane[data-pane="bots"]').hidden) showServerPane("geral");
  $("#srvFeedbackTab").hidden = !isServerOwner();
  if ($("#srvFeedbackTab").hidden && !document.querySelector('#serverSettings .pane[data-pane="feedback"]').hidden) showServerPane("geral");
  $("#serverSettings").showModal();
}

// ---------- bots do servidor (so a dona): KittyBot e Ponte com o Discord ----------
// Antes ficavam na tela inicial do app de PC; com o servidor na VPS eles rodam la, entao a configuracao vem para ca.
const isServerOwner = () => !!(S.me?.owner || (S.me?.uid && S.me.uid === S.roles?.owner));
const botAsk = (ev, ...args) => new Promise((res) => {
  const t = setTimeout(() => res({ ok: false, erro: "O servidor não respondeu. Tente novamente." }), 20000);
  S.socket.emit(ev, ...args, (r) => { clearTimeout(t); res(r || { ok: false, erro: "Sem resposta do servidor." }); });
});
const botMsg = (sel, text, err = false) => { const p = $(sel); p.textContent = text || ""; p.classList.toggle("error", !!err); };
let pnCheck = null;
function paintBots(b) {
  if (!b?.kitty) return;
  const k = b.kitty, p = b.ponte;
  $("#kbState").textContent = k.youtube || k.spotify ? "com chaves" : "sem chaves";
  $("#kbClear").hidden = !k.youtube && !k.spotify;
  $("#kbYt").placeholder = k.youtube ? "Chave salva (cole outra para trocar)" : "AIza...";
  $("#kbSpId").value = k.spotifyId || "";
  $("#kbSpSecret").placeholder = k.spotify ? "Secret salvo (cole outro para trocar)" : "";
  $("#pnState").textContent = p.on ? "ligada" : p.configured ? "configurada, desligada" : "desligada";
  $("#pnClear").hidden = !p.configured;
  $("#pnToken").placeholder = p.configured ? "Token salvo (cole outro para trocar)" : "Token do bot";
  if (p.erro) botMsg("#pnMsg", p.erro, true);
  else if (p.on) botMsg("#pnMsg", `Ativada: os canais de texto são os do servidor "${p.guild}" no Discord.`);
}
async function renderBots() {
  if (!isServerOwner()) return;
  botMsg("#kbMsg", "A cota grátis do YouTube dá umas 100 músicas novas por dia. Músicas repetidas não gastam.");
  botMsg("#pnMsg", "");
  const r = await botAsk("bots-get");
  if (!r.ok) return botMsg("#kbMsg", r.erro, true);
  paintBots(r);
}
$("#kbSave").onclick = async () => {
  $("#kbSave").disabled = true;
  botMsg("#kbMsg", "Testando as chaves...");
  const r = await botAsk("kitty-save", { youtubeKey: $("#kbYt").value, spotifyId: $("#kbSpId").value, spotifySecret: $("#kbSpSecret").value });
  $("#kbSave").disabled = false;
  if (!r.ok) return botMsg("#kbMsg", r.erro, true);
  $("#kbYt").value = ""; $("#kbSpSecret").value = "";
  paintBots(r);
  botMsg("#kbMsg", r.kitty.spotify ? "KittyBot pronta: Spotify (músicas, playlists e álbuns)." : "Alterações salvas.");
};
$("#kbClear").onclick = async () => {
  if (!(await LobbyUI.confirm("A KittyBot volta a buscar sem chave (mais lenta).", { title: "Apagar as chaves?", ok: "Apagar", danger: true }))) return;
  const r = await botAsk("kitty-clear");
  if (!r.ok) return botMsg("#kbMsg", r.erro, true);
  paintBots(r);
  botMsg("#kbMsg", "Chaves apagadas.");
};
async function checkPonte() {
  botMsg("#pnMsg", "Verificando...");
  const r = await botAsk("ponte-check", $("#pnToken").value);
  if (!r.ok) { $("#pnStep2").hidden = true; $("#pnSave").disabled = true; return botMsg("#pnMsg", r.erro, true); }
  pnCheck = r;
  $("#pnStep2").hidden = false;
  $("#pnBot").textContent = `Bot: ${r.bot}.` + (r.contentIntent ? "" : " Ative o Message Content Intent na aba Bot.");
  $("#pnBot").classList.toggle("error", !r.contentIntent);
  $("#pnInvite").href = r.invite || "#";
  const sel = $("#pnGuild");
  sel.innerHTML = "";
  for (const g of r.guilds || []) sel.append(Object.assign(document.createElement("option"), { value: g.id, textContent: g.name }));
  if (!r.guilds?.length) sel.append(Object.assign(document.createElement("option"), { value: "", textContent: "O bot ainda não está em nenhum servidor" }));
  $("#pnSave").disabled = !r.guilds?.length;
  botMsg("#pnMsg", r.guilds?.length ? "Escolha o servidor e salve." : "Convide o bot e depois clique em Atualizar.");
}
$("#pnCheck").onclick = checkPonte;
$("#pnRefresh").onclick = checkPonte;
$("#pnSave").onclick = async () => {
  const sel = $("#pnGuild");
  if (!sel.value) return;
  $("#pnSave").disabled = true;
  botMsg("#pnMsg", "Ligando a ponte...");
  const r = await botAsk("ponte-save", { token: $("#pnToken").value, guildId: sel.value, guildName: sel.selectedOptions[0].textContent, bot: pnCheck?.bot, appId: pnCheck?.appId });
  $("#pnSave").disabled = false;
  if (r.kitty) paintBots(r);
  if (!r.ok) return botMsg("#pnMsg", r.erro, true);
  $("#pnToken").value = "";
  $("#pnStep2").hidden = true;
  toast("Ponte ativada.");
};
$("#pnClear").onclick = async () => {
  if (!(await LobbyUI.confirm("Os canais de texto voltam a ser os do Lobby.", { title: "Desligar a ponte?", ok: "Desligar", danger: true }))) return;
  const r = await botAsk("ponte-clear");
  if (!r.ok) return botMsg("#pnMsg", r.erro, true);
  paintBots(r);
  botMsg("#pnMsg", "Ponte desligada.");
};
// =====================================================================
// CARGOS COMO NO DISCORD (2026-11-30): lista com membros e busca; editor com a lista a esquerda
// e as abas Exibicao, Permissoes e Membros, com a barra de "alteracoes nao salvas"
// =====================================================================
const ROLE_COLORS = ["#1abc9c", "#2ecc71", "#3498db", "#9b59b6", "#e91e63", "#f1c40f", "#e67e22", "#e74c3c", "#95a5a6", "#607d8b",
  "#11806a", "#1f8b4c", "#206694", "#71368a", "#ad1457", "#c27c0e", "#a84300", "#992d22", "#979c9f", "#546e7a"];
const RoleUI = { editing: null, tab: "exibicao", draft: null, base: "", q: "", pq: "", mq: "" };
const roleMembers = (id) => Object.entries(S.roles?.members || {}).filter(([, ids]) => ids.includes(id)).map(([uid]) => uid);
const roleEditable = (i) => !!(S.me?.owner || S.me?.uid === S.roles?.owner || (can("manageRoles") && topPosOf(S.me?.uid) < i));
const roleSnap = (d) => JSON.stringify([d.name, d.color || null, !!d.hoist, d.perms || {}]);
function roleShield(color) {
  const s = el("span", "rl-shield");
  s.innerHTML = '<i class="ph-fill ph-shield-chevron"></i>';
  s.style.color = color || "var(--muted)";
  return s;
}
function roleDirty() { return !!(RoleUI.draft && roleSnap(RoleUI.draft) !== RoleUI.base); }
function roleStartEdit(id) {
  const r = (S.roles?.roles || []).find((x) => x.id === id);
  if (!r) { RoleUI.editing = null; return renderRoleEditor(); }
  RoleUI.editing = id;
  RoleUI.draft = { name: r.name, color: r.color || null, hoist: !!r.hoist, perms: { ...(r.perms || {}), ...(r.admin ? { admin: true } : {}) } };
  RoleUI.base = roleSnap(RoleUI.draft);
  renderRoleEditor();
}
async function roleLeaveEdit(to) {
  if (roleDirty() && !(await LobbyUI.confirm("As alterações deste cargo ainda não foram salvas.", { title: "Sair sem salvar?", ok: "Sair sem salvar", danger: true }))) return false;
  RoleUI.draft = null;
  if (to === undefined) { RoleUI.editing = null; renderRoleEditor(); } else roleStartEdit(to);
  return true;
}
function roleSave() {
  const d = RoleUI.draft, id = RoleUI.editing;
  if (!d || !id) return;
  const perms = Object.fromEntries(PERM_LABELS.map(([k]) => [k, !!d.perms[k]]));
  S.socket.emit("role-update", { id, name: (d.name || "").trim() || "novo cargo", color: d.color, hoist: d.hoist, admin: !!d.perms.admin, perms });
  RoleUI.base = roleSnap(d);
  toast("Cargo salvo.");
  renderRoleEditor();
}
// arrastar para reordenar (o servidor troca de um em um)
function roleDragList(list, rows) {
  let dragId = null;
  rows.forEach(([row, r]) => {
    row.draggable = true;
    row.ondragstart = (e) => { dragId = r.id; row.classList.add("drag"); e.dataTransfer.effectAllowed = "move"; };
    row.ondragend = () => { row.classList.remove("drag"); list.querySelectorAll(".drop").forEach((x) => x.classList.remove("drop")); };
    row.ondragover = (e) => { if (!dragId || dragId === r.id) return; e.preventDefault(); row.classList.add("drop"); };
    row.ondragleave = () => row.classList.remove("drop");
    row.ondrop = (e) => {
      e.preventDefault();
      row.classList.remove("drop");
      const roles = S.roles.roles, from = roles.findIndex((x) => x.id === dragId), to = roles.findIndex((x) => x.id === r.id);
      if (from < 0 || to < 0 || from === to) return;
      const dir = to < from ? -1 : 1;
      for (let k = 0; k < Math.abs(to - from); k++) S.socket.emit("role-move", { id: dragId, dir });
      dragId = null;
    };
  });
}
function renderRoleEditor() {
  const box = $("#roleList");
  if (!box) return;
  const pane = box.closest(".pane");
  pane.classList.add("roles-dc");
  $("#roleCreate").hidden = true;
  pane.querySelector(".pane-desc")?.setAttribute("hidden", "");
  box.innerHTML = "";
  const roles = S.roles?.roles || [];
  const create = () => S.socket.emit("role-create", { name: "novo cargo", color: ROLE_COLORS[roles.length % ROLE_COLORS.length] }, (role) => role?.id && setTimeout(() => roleStartEdit(role.id), 150));
  if (RoleUI.editing && !roles.some((r) => r.id === RoleUI.editing)) { RoleUI.editing = null; RoleUI.draft = null; }
  // ---------- lista (visao geral) ----------
  if (!RoleUI.editing) {
    box.append(el("p", "rl-desc", "Use cargos para organizar os membros e definir permissões. A cor do cargo mais alto aparece no nome do membro."));
    const bar = el("div", "rl-bar");
    const q = Object.assign(el("input", "text-in rl-q"), { placeholder: "Procurar cargos", value: RoleUI.q });
    q.oninput = () => { RoleUI.q = q.value; drawRows(); };
    const add = el("button", "btn primary");
    add.type = "button";
    add.textContent = "Criar cargo";
    add.disabled = !can("manageRoles");
    add.onclick = create;
    bar.append(q, add);
    box.append(bar);
    const head = el("div", "rl-head");
    head.append(el("span", null, `Cargos — ${roles.length}`), el("span", null, "Membros"));
    const list = el("div", "rl-list");
    box.append(head, list);
    function drawRows() {
      list.innerHTML = "";
      const n = RoleUI.q.trim().toLowerCase();
      const shown = roles.map((r, i) => [r, i]).filter(([r]) => !n || r.name.toLowerCase().includes(n));
      if (!roles.length) list.append(el("p", "rl-empty", "Nenhum cargo ainda. Use cargos para organizar os membros e definir permissões."));
      else if (!shown.length) list.append(el("p", "rl-empty", "Nenhum cargo com esse nome."));
      const rows = [];
      for (const [r, i] of shown) {
        const row = el("div", "rl-row" + (roleEditable(i) ? "" : " locked"));
        const grip = el("span", "rl-grip");
        grip.innerHTML = '<i class="ph-bold ph-dots-six-vertical"></i>';
        const nm = el("span", "rl-name");
        nm.append(roleShield(r.color), el("b", null, r.name));
        const cnt = el("span", "rl-count");
        cnt.innerHTML = `<i class="ph-fill ph-user"></i> ${roleMembers(r.id).length}`;
        const edit = el("button", "icon-btn rl-act");
        edit.type = "button";
        edit.title = roleEditable(i) ? "Editar cargo" : "Este cargo está acima do seu";
        edit.innerHTML = roleEditable(i) ? '<i class="ph-bold ph-pencil-simple"></i>' : '<i class="ph-bold ph-lock-simple"></i>';
        row.append(grip, nm, cnt, edit);
        if (roleEditable(i)) { row.onclick = () => roleStartEdit(r.id); rows.push([row, r]); } else row.title = "Este cargo está acima do seu";
        list.append(row);
      }
      if (!n) roleDragList(list, rows);
    }
    drawRows();
    return;
  }
  // ---------- editor ----------
  const idx = roles.findIndex((r) => r.id === RoleUI.editing);
  const r = roles[idx];
  const d = RoleUI.draft;
  const wrap = el("div", "re-wrap");
  // coluna da esquerda: voltar, +, lista
  const side = el("aside", "re-side");
  const top = el("div", "re-top");
  const back = el("button", "re-back");
  back.type = "button";
  back.innerHTML = '<i class="ph-bold ph-arrow-left"></i> Voltar';
  back.onclick = () => roleLeaveEdit();
  const plus = el("button", "icon-btn");
  plus.type = "button";
  plus.title = "Criar cargo";
  plus.innerHTML = '<i class="ph-bold ph-plus"></i>';
  plus.onclick = async () => { if (await roleLeaveEdit(RoleUI.editing)) create(); };
  top.append(back, plus);
  const sl = el("div", "re-list");
  const rows = [];
  roles.forEach((x, i) => {
    const b = el("button", "re-item" + (x.id === r.id ? " on" : "") + (roleEditable(i) ? "" : " locked"));
    b.type = "button";
    b.append(roleShield(x.color), el("span", null, x.name));
    if (roleEditable(i)) { b.onclick = () => x.id !== r.id && roleLeaveEdit(x.id); rows.push([b, x]); }
    else b.disabled = true;
    sl.append(b);
  });
  roleDragList(sl, rows);
  side.append(top, sl);
  // direita: titulo, abas
  const main = el("div", "re-main");
  const th = el("div", "re-title");
  th.append(el("h3", null, `Editar cargo — ${d.name || r.name}`));
  const more = el("button", "icon-btn");
  more.type = "button";
  more.title = "Mais opções";
  more.innerHTML = '<i class="ph-bold ph-dots-three"></i>';
  more.onclick = (e) => {
    document.querySelector(".ctx-menu")?.remove();
    const m = el("div", "ctx-menu");
    const del = el("button", "danger");
    del.type = "button";
    del.append(el("span", null, "Apagar cargo"), Object.assign(el("i", "ph-bold ph-trash"), {}));
    del.onclick = async () => { m.remove(); if (await LobbyUI.confirm(`Apagar o cargo "${r.name}"? Quem tem esse cargo perde as permissões dele.`, { title: "Apagar cargo", ok: "Apagar", danger: true })) { RoleUI.editing = null; RoleUI.draft = null; S.socket.emit("role-delete", r.id); } };
    m.append(del);
    document.body.append(m);
    const rc = e.currentTarget.getBoundingClientRect();
    m.style.left = rc.right - m.offsetWidth + "px";
    m.style.top = rc.bottom + 6 + "px";
    setTimeout(() => document.addEventListener("pointerdown", function off(ev) { if (!m.contains(ev.target)) { m.remove(); document.removeEventListener("pointerdown", off); } }), 0);
  };
  th.append(more);
  const tabs = el("div", "re-tabs");
  const nMem = roleMembers(r.id).length;
  for (const [k, label] of [["exibicao", "Exibição"], ["permissoes", "Permissões"], ["membros", `Membros (${nMem})`]]) {
    const t = el("button", "re-tab" + (RoleUI.tab === k ? " on" : ""), label);
    t.type = "button";
    t.onclick = () => { RoleUI.tab = k; renderRoleEditor(); };
    tabs.append(t);
  }
  const body = el("div", "re-body");
  main.append(th, tabs, body);
  wrap.append(side, main);
  box.append(wrap);
  const changed = () => { renderDirty(); th.querySelector("h3").textContent = `Editar cargo — ${d.name || r.name}`; };
  if (RoleUI.tab === "exibicao") {
    const s1 = el("div", "re-sec");
    s1.append(el("label", "re-h", "Nome do cargo"));
    const nm = Object.assign(el("input", "text-in"), { value: d.name, maxLength: 32 });
    nm.oninput = () => { d.name = nm.value; changed(); };
    s1.append(nm);
    const s2 = el("div", "re-sec");
    s2.append(el("span", "re-h", "Cor do cargo"), el("p", "re-note", "Os membros usam a cor do cargo mais alto que eles têm."));
    const sw = el("div", "re-colors");
    const paint = () => {
      sw.innerHTML = "";
      const def = el("button", "re-big def" + (!d.color ? " on" : ""));
      def.type = "button"; def.title = "Padrão (a cor que cada pessoa escolheu)";
      def.onclick = () => { d.color = null; paint(); changed(); };
      const grid = el("div", "re-grid");
      corPicker(grid, { chave: "cargo", padroes: ROLE_COLORS, valor: d.color, cor: (c) => c, btnCls: "re-sw", selCls: "on", pegar: (c) => { d.color = c; paint(); changed(); } });
      sw.append(def, grid);
    };
    paint();
    s2.append(sw);
    const s3 = el("div", "re-sec");
    const tg = el("label", "re-toggle");
    const tx = el("span");
    tx.append(el("b", null, "Mostrar os membros deste cargo separados na lista"), el("small", null, "Quem tem o cargo aparece num grupo próprio na lista de membros."));
    const c = Object.assign(el("input", "sw"), { type: "checkbox", checked: d.hoist });
    c.onchange = () => { d.hoist = c.checked; changed(); };
    tg.append(tx, c);
    s3.append(tg);
    body.append(s1, s2, s3);
  } else if (RoleUI.tab === "permissoes") {
    const bar = el("div", "re-pbar");
    const q = Object.assign(el("input", "text-in"), { placeholder: "Procurar permissões", value: RoleUI.pq });
    const clear = el("button", "link", "Limpar permissões");
    clear.type = "button";
    clear.onclick = () => { d.perms = {}; renderRoleEditor(); renderDirty(); };
    bar.append(q, clear);
    const sec = el("div", "re-perms");
    const draw = () => {
      sec.innerHTML = "";
      sec.append(el("p", "re-h2", "Permissões gerais do servidor"));
      const n = RoleUI.pq.trim().toLowerCase();
      for (const [key, label, tip] of PERM_LABELS) {
        if (n && !(label + " " + tip).toLowerCase().includes(n)) continue;
        const row = el("label", "re-toggle perm");
        const tx = el("span");
        tx.append(el("b", null, label), el("small", null, tip));
        const c = Object.assign(el("input", "sw"), { type: "checkbox", checked: !!d.perms[key] });
        c.onchange = () => { d.perms[key] = c.checked; renderDirty(); };
        row.append(tx, c);
        sec.append(row);
      }
    };
    q.oninput = () => { RoleUI.pq = q.value; draw(); };
    draw();
    body.append(bar, sec);
  } else {
    const ids = new Set(roleMembers(r.id));
    const people = Object.entries(S.profiles || {}).filter(([uid]) => !String(uid).startsWith("bot:") && uid !== "kitty").map(([uid, p]) => ({ uid, p }));
    const bar = el("div", "re-pbar");
    const q = Object.assign(el("input", "text-in"), { placeholder: "Procurar membros", value: RoleUI.mq });
    const add = el("button", "btn primary", "Adicionar membros");
    add.type = "button";
    add.onclick = () => roleAddMembers(r, people.filter((x) => !ids.has(x.uid)));
    bar.append(q, add);
    const list = el("div", "re-mlist");
    const draw = () => {
      list.innerHTML = "";
      const n = RoleUI.mq.trim().toLowerCase();
      const mem = people.filter((x) => ids.has(x.uid) && (!n || (x.p.name || "").toLowerCase().includes(n)));
      if (!mem.length) list.append(el("p", "rl-empty", ids.size ? "Ninguém com esse nome." : "Ninguém tem este cargo ainda. Clique em Adicionar membros."));
      for (const { uid, p } of mem) {
        const row = el("div", "re-mrow");
        const t = el("span", "re-mname");
        t.append(avatarEl(p, "xs"), el("b", null, p.name || "?"));
        const rm = el("button", "icon-btn", "");
        rm.type = "button";
        rm.title = "Remover o cargo";
        rm.innerHTML = '<i class="ph-bold ph-x"></i>';
        rm.disabled = !(uid === S.me?.uid || canActOn(uid));
        rm.onclick = () => S.socket.emit("member-role", { uid, roleId: r.id, on: false });
        row.append(t, rm);
        list.append(row);
      }
    };
    q.oninput = () => { RoleUI.mq = q.value; draw(); };
    draw();
    body.append(bar, list);
  }
  renderDirty();
}
// barra de baixo: "Cuidado, voce tem alteracoes nao salvas!"
function renderDirty() {
  const pane = $("#roleList")?.closest(".pane");
  if (!pane) return;
  let bar = pane.querySelector(".re-dirty");
  if (!roleDirty()) { bar?.remove(); return; }
  if (bar) return;
  bar = el("div", "re-dirty");
  const reset = el("button", "link", "Desfazer");
  reset.type = "button";
  reset.onclick = () => roleStartEdit(RoleUI.editing);
  const save = el("button", "btn primary", "Salvar alterações");
  save.type = "button";
  save.onclick = roleSave;
  bar.append(el("span", null, "Cuidado: você tem alterações não salvas."), reset, save);
  pane.append(bar);
}
// janelinha "Adicionar membros": marca quem vai ganhar o cargo
function roleAddMembers(r, people) {
  const d = el("dialog", "dialog re-add");
  const f = el("form");
  f.method = "dialog";
  f.append(el("h3", null, "Adicionar membros"), el("p", "re-note", `Quem vai ganhar o cargo ${r.name}`));
  const q = Object.assign(el("input", "text-in"), { placeholder: "Procurar membros" });
  const list = el("div", "re-alist");
  const chosen = new Set();
  const draw = () => {
    list.innerHTML = "";
    const n = q.value.trim().toLowerCase();
    const shown = people.filter((x) => !n || (x.p.name || "").toLowerCase().includes(n));
    if (!shown.length) list.append(el("p", "rl-empty", people.length ? "Ninguém com esse nome." : "Todo mundo já tem este cargo."));
    for (const { uid, p } of shown) {
      const row = el("label", "re-arow");
      const c = Object.assign(el("input"), { type: "checkbox", checked: chosen.has(uid), disabled: !(uid === S.me?.uid || canActOn(uid)) });
      c.onchange = () => (c.checked ? chosen.add(uid) : chosen.delete(uid));
      row.append(c, avatarEl(p, "xs"), el("b", null, p.name || "?"));
      list.append(row);
    }
  };
  q.oninput = draw;
  draw();
  const acts = el("div", "row");
  const cancel = el("button", "btn ghost", "Cancelar");
  cancel.value = "cancel";
  const ok = el("button", "btn primary", "Adicionar");
  ok.value = "ok";
  acts.append(el("span", "spacer"), cancel, ok);
  f.append(q, list, acts);
  d.append(f);
  document.body.append(d);
  d.addEventListener("close", () => {
    if (d.returnValue === "ok") for (const uid of chosen) S.socket.emit("member-role", { uid, roleId: r.id, on: true });
    d.remove();
  });
  d.showModal();
  q.focus();
}
// trocar de aba nas configuracoes do servidor com o cargo sem salvar: pergunta antes
document.querySelectorAll("#serverSettings .tabs button").forEach((b) => b.addEventListener("click", () => { if (b.dataset.pane !== "cargos" && RoleUI.editing && !roleDirty()) { RoleUI.editing = null; } }));
$("#serverSettings").addEventListener("close", () => { RoleUI.editing = null; RoleUI.draft = null; });
$("#serverSettingsBtn").onclick = openServerSettings;

function renderMe() {
  const a = $("#meAvatar");
  a.replaceWith(Object.assign(avatarEl(S.me), { id: "meAvatar" }));
  $("#meName").replaceChildren(styledName(S.me, S.me.uid));
  $("#meSub").textContent = subnickOf(S.me.uid, S.me) || STATUS[statusOf(S.me)].label; // rodape igual ao Inicio (beta-ui item 8)
  $("#meAvatar").classList.add("dot", "st-" + statusOf(S.me));
  renderMediaButtons();
}

// ---------- nick personalizado (degrade, animacao, emotes) ----------
const hex2rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
function gradientAt(stops, t) {
  if (stops.length === 1) return stops[0];
  const seg = Math.min(stops.length - 2, Math.floor(t * (stops.length - 1)));
  const lt = t * (stops.length - 1) - seg;
  const a = hex2rgb(stops[seg]), b = hex2rgb(stops[seg + 1]);
  return `rgb(${a.map((v, i) => Math.round(v + (b[i] - v) * lt)).join(",")})`;
}
function styledName(p, uid, tag = "span") {
  const st = p?.style || null;
  const node = el(tag, "nick");
  const name = p?.name || "?";
  const base = nameColor(uid, p?.color);
  const grad = st?.gradient?.length >= 2 ? st.gradient : null;
  const anim = st?.anim || "none";
  node.style.setProperty("--nc", grad ? grad[0] : base);
  // degrade correndo: a primeira cor repete no fim, para a volta nao ter emenda
  if (grad) { node.classList.add("grad"); node.style.setProperty("--g", `linear-gradient(90deg, ${(anim === "flow" ? [...grad, grad[0]] : grad).join(", ")})`); }
  else node.style.color = base;
  if (anim !== "none") node.classList.add("a-" + anim);
  const nt = el("span", "nt");
  if (anim === "wave") {
    const chars = [...name];
    chars.forEach((ch, k) => {
      const i = el("i", null, ch);
      i.style.setProperty("--k", k);
      if (grad) i.style.color = gradientAt(grad, chars.length > 1 ? k / (chars.length - 1) : 0);
      nt.append(i);
    });
  } else nt.textContent = name;
  node.append(nt);
  if (anim === "sparkle") for (let k = 0; k < 3; k++) { const sp = el("i", "sp", "✦"); sp.setAttribute("aria-hidden", "true"); node.append(sp); }
  return node;
}

const emptyStyle = () => ({ gradient: [], anim: "none", emotes: [] });
function draftStyle() {
  const e = draft.estilo;
  const stops = [e.c1, e.c2, ...(e.use3 ? [e.c3] : [])];
  return { gradient: draft.nsMode === "grad" ? stops : [], anim: e.anim, emotes: [] };
}
function initStyleDraft() {
  const st = Profile.data.estilo || emptyStyle();
  const g = st.gradient || [];
  const fallback = T.color(Profile.data.cor || "mauve");
  draft.nsMode = g.length >= 2 ? "grad" : "cor";
  draft.estilo = {
    c1: g[0] || T.color("mauve"), c2: g[1] || T.color("pink"), c3: g[2] || T.color("peach"), use3: g.length === 3,
    anim: st.anim || "none", emotes: [...(st.emotes || [])], fallback,
  };
}
// ---- estilo do nome (beta-ui item 11, versao 2 aprovada 04-12-2026): o campo "Nome de exibicao" ja mostra o nome com a
// cor e o efeito; o pincel abre a janelinha do Lobby com a previa, Cor unica / Degrade, a cor e os efeitos. Sem cores prontas.
const NS_ANIMS = [["none", "Nenhum"], ["shimmer", "Brilho"], ["rainbow", "Arco-íris"], ["glow", "Neon"], ["wave", "Onda"], ["breathe", "Respirar"], ["flow", "Degradê correndo"], ["sparkle", "Estrelinhas"]];
let nsPop = null;
const nsCur = () => (draft.nsMode === "grad" ? draft.estilo["c" + ((draft.nsSel || 0) + 1)] : T.color(draft.cor));
function renderNameStyle() {
  if (nsPop?.isConnected) nsBuild(nsPop.firstChild);
  renderNamePreview();
}
function nsBuild(box) {
  const e = draft.estilo;
  if (draft.nsMode !== "grad" || (draft.nsSel === 2 && !e.use3)) draft.nsSel = 0;
  box.innerHTML = "";
  const pv = el("div", "ns-pv");
  pv.append(el("span", "ns-pv-av"), el("span", "ns-pv-nm"));
  const seg = el("div", "lc-seg");
  for (const [m, t] of [["cor", "Cor única"], ["grad", "Degradê"]]) {
    const b = el("button", draft.nsMode === m ? "on" : null, t);
    b.type = "button"; b.dataset.m = m;
    b.onclick = () => { draft.nsMode = m; draft.nsSel = 0; renderNameStyle(); };
    seg.append(b);
  }
  box.append(pv, seg);
  if (draft.nsMode === "grad") {
    const sp = el("div", "ns-stops");
    const n = e.use3 ? 3 : 2;
    for (let i = 0; i < n; i++) {
      const b = el("button", "ns-stop" + (i === draft.nsSel ? " on" : ""));
      b.type = "button"; b.style.background = e["c" + (i + 1)]; b.title = "Cor " + (i + 1);
      b.onclick = () => { draft.nsSel = i; renderNameStyle(); };
      sp.append(b);
    }
    const add = el("button", "ns-stop add");
    add.type = "button";
    add.innerHTML = e.use3 ? '<i class="ph-bold ph-minus"></i>' : '<i class="ph-bold ph-plus"></i>';
    add.title = e.use3 ? "Tirar a 3ª cor" : "Pôr uma 3ª cor";
    add.onclick = () => { e.use3 = !e.use3; draft.nsSel = e.use3 ? 2 : 0; renderNameStyle(); };
    sp.append(add, el("span", "ns-gbar"));
    box.append(sp);
  }
  box.append(LobbyColor.panel(nsCur(), (h) => {
    if (draft.nsMode === "grad") draft.estilo["c" + (draft.nsSel + 1)] = h; else draft.cor = h;
    renderNamePreview();
  }, () => checkSetDirty(), { chave: draft.nsMode === "grad" ? "nomeDegrade" : "perfil" }));
  box.append(el("div", "lc-lbl", "Efeito"));
  const fx = el("div", "ns-fx");
  for (const [k, t] of NS_ANIMS) {
    const b = el("button", e.anim === k ? "on" : null, t);
    b.type = "button"; b.dataset.anim = k;
    b.onclick = () => { e.anim = k; renderNameStyle(); };
    fx.append(b);
  }
  box.append(fx);
}
function renderNamePreview() {
  if (!draft) return;
  const p = { name: $("#setName").value.trim() || S.me.name, color: draft.cor, style: draftStyle() };
  // no campo e na previa, so a cor escolhida (sem cargo) para a pessoa ver o proprio estilo
  $("#nsShow").replaceChildren(styledName(p, "__preview"));
  if (nsPop?.isConnected) {
    const av = avatarEl({ name: p.name, color: draft.cor, avatar: draft.avatar === undefined ? S.me.avatar : draft.avatar });
    nsPop.querySelector(".ns-pv-av")?.replaceChildren(av);
    nsPop.querySelector(".ns-pv-nm")?.replaceChildren(styledName(p, "__preview"));
    const st = draftStyle().gradient;
    const gb = nsPop.querySelector(".ns-gbar");
    if (gb) gb.style.background = `linear-gradient(90deg, ${st.join(", ")})`;
    const sel = nsPop.querySelector(".ns-stop.on");
    if (sel) sel.style.background = nsCur();
  }
  renderProfileBanner();
}
$("#nsBrush").onclick = () => {
  if (!draft) return;
  if (nsPop?.isConnected) return LobbyColor.close();
  const box = el("div", "ns-pop");
  nsPop = LobbyColor.float($("#nsField"), box, () => { nsPop = null; }, "big");
  nsBuild(box);
  renderNamePreview();
  // reposiciona depois de montar (agora tem altura)
  const r = $("#nsField").getBoundingClientRect(), h = nsPop.offsetHeight;
  nsPop.style.left = Math.max(8, Math.min(r.right - nsPop.offsetWidth, innerWidth - nsPop.offsetWidth - 8)) + "px";
  nsPop.style.top = (r.bottom + 8 + h > innerHeight - 8 ? Math.max(8, r.top - h - 8) : r.bottom + 8) + "px";
};
$("#settings").addEventListener("close", () => LobbyColor.close());

// ---------- foto do servidor ----------
function renderServerIcon() {
  const name = $("#serverName").textContent || "Lobby";
  for (const node of [$("#serverIcon"), $("#srvIconPreview")]) {
    if (!node) continue;
    node.textContent = name.trim()[0]?.toUpperCase() || "L";
    node.classList.toggle("img", !!S.serverIcon);
    node.style.backgroundImage = S.serverIcon ? `url("${S.serverIcon}")` : "";
  }
  $("#srvIconRemove").hidden = !S.serverIcon;
}
$("#srvIconFile").addEventListener("change", async (ev) => {
  const f = ev.target.files[0];
  ev.target.value = "";
  if (!f) return;
  const data = await readImageFile(f, CROP.srvIcon); // GIF fica intacto para continuar animado
  if (!data) return;
  S.socket.emit("server-icon", data, (r) => (r?.ok ? toast("Ícone do servidor atualizado.") : LobbyUI.alert(r?.erro || "Não foi possível atualizar o ícone.")));
});
$("#srvIconRemove").onclick = async () => {
  if (await LobbyUI.confirm("Remover o ícone do servidor?", { ok: "Tirar", danger: true })) S.socket.emit("server-icon", null);
};

// =====================================================================
// PERMISSOES, MENU DO BOTAO DIREITO, "JOGANDO", KITTYBOT NA LISTA E SOUNDBOARD
// =====================================================================
const PERM_LABELS = [
  ["admin", "Administrador", "Pode tudo (menos mexer com a dona do servidor)"],
  ["manageServer", "Gerenciar servidor", "Nome, foto, capa e sons do soundboard"],
  ["manageChannels", "Gerenciar canais", "Criar, editar, mover e apagar canais"],
  ["manageRoles", "Gerenciar cargos", "Criar cargos abaixo do seu e atribuir ou remover cargos"],
  ["kick", "Expulsar membros", "Remover membros do servidor (eles podem voltar)"],
  ["ban", "Banir membros", "Remover membros e impedir que voltem"],
  ["mute", "Silenciar e castigar", "Silenciar na voz e deixar de castigo (sem mandar mensagens)"],
  ["manageNicknames", "Gerenciar apelidos", "Mudar o apelido dos outros neste servidor"],
];
function can(p) {
  if (S.me?.owner || S.me?.uid === S.roles?.owner) return true;
  return rolesOf(S.me?.uid).some((r) => r.admin || r.perms?.admin || r.perms?.[p]);
}
const topPosOf = (uid) => { const roles = S.roles?.roles || []; const idx = rolesOf(uid).map((r) => roles.indexOf(r)); return idx.length ? Math.min(...idx) : roles.length; };
const canActOn = (uid) => uid !== S.me?.uid && uid !== S.roles?.owner && uid !== "bot:kitty" && (S.me?.owner || topPosOf(S.me.uid) < topPosOf(uid));
const anyManage = () => ["manageServer", "manageChannels", "manageRoles"].some(can);
const timeoutUntil = (uid) => (S.roles?.timeouts?.[uid] || 0) > Date.now() ? S.roles.timeouts[uid] : 0;

// ---------- menu do botao direito em uma pessoa ----------
function openUserMenu(e, uid, fallback = {}) {
  e.preventDefault();
  e.stopPropagation();
  document.querySelector(".ctx-menu")?.remove();
  if (uid === "bot:kitty") { e.preventDefault?.(); return openKittyVolume(e); }
  const p = { ...fallback, ...(S.profiles[uid] || {}) };
  const isMe = uid === S.me?.uid;
  const m = el("div", "ctx-menu");
  const head = el("div", "ctx-head");
  head.append(avatarEl(p, "xs"), styledName(p, uid));
  m.append(head);
  const item = (icon, label, run, cls = "") => {
    const b = el("button", cls);
    b.type = "button";
    const ic = el("span", "mi");
    ic.innerHTML = icon;
    b.append(el("span", null, label), ic);
    b.onclick = () => { m.remove(); run(); };
    m.append(b);
    return b;
  };
  const sep = () => { if (m.lastChild?.className !== "sep") m.append(el("div", "sep")); };

  item('<i class="ph-bold ph-user-circle"></i>', "Perfil", () => openUserCard(e, uid, p));
  if (!isMe && !String(uid).startsWith("bot:") && S.profiles?.[uid]) item('<i class="ph-bold ph-chat-circle-dots"></i>', "Mensagem privada", () => openDm(uid));
  item('<i class="ph-bold ph-at"></i>', "Mencionar", () => { input.value = `${input.value}@${p.name} `.trimStart(); openTextIfNeeded(); input.focus(); });

  // volume / silenciar so para mim (como no Discord), se a pessoa estiver na minha call
  const inMyRoom = !isMe && V.channel && (S.voice[V.channel] || []).find((u) => u.uid === uid);
  if (inMyRoom) {
    sep();
    const box = el("div", "ctx-vol");
    const c = audioCfg();
    const val = c.users[uid] ?? 100;
    const lab = el("label", null, `Volume: ${val}%`);
    const rng = el("input");
    rng.type = "range"; rng.min = 0; rng.max = 200; rng.step = 5; rng.value = val;
    rng.oninput = () => { lab.textContent = `Volume: ${rng.value}%`; saveAudio({ users: { ...audioCfg().users, [uid]: Number(rng.value) } }); applyOutputAll(); };
    box.append(lab, rng);
    m.append(box);
    // volume da transmissao dessa pessoa (separado da voz), se ela estiver transmitindo
    if ((S.voice[V.channel] || []).some((u) => u.uid === uid && u.screen)) {
      const sb = el("div", "ctx-vol");
      const sv = audioCfg().streamUsers?.[uid] ?? 100;
      const sl = el("label", null, `Volume da transmissão: ${sv}%`);
      const sr = Object.assign(el("input"), { type: "range", min: 0, max: 200, step: 5, value: sv });
      sr.oninput = () => { sl.textContent = `Volume da transmissão: ${sr.value}%`; saveAudio({ streamUsers: { ...(audioCfg().streamUsers || {}), [uid]: Number(sr.value) } }); applyOutputAll(); document.querySelectorAll(".st-ctrl").forEach((b) => b._paint?.()); };
      sb.append(sl, sr);
      m.append(sb);
    }
    // desativar o video dessa pessoa so para mim
    const hasCam = (S.voice[V.channel] || []).some((u) => u.uid === uid && u.cam);
    if (hasCam) item('<i class="ph-bold ph-video-camera-slash"></i>', V.hideCam.has(uid) ? "Ativar vídeo" : "Desativar vídeo", () => {
      V.hideCam.has(uid) ? V.hideCam.delete(uid) : V.hideCam.add(uid);
      renderStage();
    });
    const localMuted = (audioCfg().users[uid] ?? 100) === 0;
    item(localMuted ? '<i class="ph-bold ph-speaker-high"></i>' : '<i class="ph-bold ph-speaker-slash"></i>', localMuted ? "Ouvir de novo" : "Silenciar (só para você)", () => {
      saveAudio({ users: { ...audioCfg().users, [uid]: localMuted ? 100 : 0 } });
      applyOutputAll();
    });
  }

  // apelido: o seu sempre; o dos outros com "gerenciar apelidos"
  if (isMe || (can("manageNicknames") && canActOn(uid))) {
    sep();
    item('<i class="ph-bold ph-pencil-simple"></i>', isMe ? "Mudar meu apelido aqui" : "Mudar apelido", async () => {
      const n = await LobbyUI.prompt(`Apelido de ${p.name} neste servidor (deixe vazio para remover):`, S.profiles[uid]?.name || "", { title: "Mudar apelido", ok: "Salvar" });
      if (n === null) return;
      S.socket.emit("mod", { action: "nick", target: uid, nick: n.trim() }, (r) => (r?.ok ? toast("Apelido atualizado.") : LobbyUI.alert(r?.erro || "Não foi possível concluir.")));
    });
  }

  // cargos (com check), so os abaixo do meu cargo mais alto
  if (can("manageRoles") && (isMe || canActOn(uid))) {
    const roles = (S.roles?.roles || []).filter((r, i) => S.me?.owner || i > topPosOf(S.me.uid));
    if (roles.length) {
      sep();
      const sub = el("div", "ctx-sub");
      sub.append(el("div", "ctx-label", "Cargos"));
      const has = new Set(S.roles.members?.[uid] || []);
      for (const r of roles) {
        const l = el("label", "ctx-check");
        const c = el("input");
        c.type = "checkbox";
        c.checked = has.has(r.id);
        c.onchange = () => S.socket.emit("member-role", { uid, roleId: r.id, on: c.checked });
        const dot = el("i", "dot-c");
        dot.style.background = r.color || "var(--faint)";
        l.append(c, dot, document.createTextNode(r.name));
        sub.append(l);
      }
      m.append(sub);
    }
  }

  // moderacao
  if (!isMe && canActOn(uid)) {
    const mod = (action, extra = {}, done) => S.socket.emit("mod", { action, target: uid, ...extra }, (r) => (r?.ok ? done && toast(done) : LobbyUI.alert(r?.erro || "Não foi possível concluir.")));
    if (can("mute")) {
      sep();
      const sm = !!S.roles?.serverMutes?.[uid];
      item(sm ? '<i class="ph-bold ph-microphone"></i>' : '<i class="ph-bold ph-microphone-slash"></i>', sm ? "Remover silenciamento do servidor" : "Silenciar no servidor (voz)", () => mod(sm ? "unmute" : "mute", {}, sm ? "Pode falar de novo." : "Silenciado na voz."));
      const to = timeoutUntil(uid);
      if (to) item('<i class="ph-bold ph-timer"></i>', "Remover castigo", () => mod("untimeout", {}, "Castigo removido."));
      else item('<i class="ph-bold ph-timer"></i>', "Castigo...", async () => {
        const choice = await pickTimeout(p.name);
        if (choice) mod("timeout", { minutes: choice }, "Castigo aplicado.");
      });
    }
    // na call: mover para outra sala ou desconectar
    const inVoiceCh = Object.entries(S.voice || {}).find(([, list]) => (list || []).some((u) => u.uid === uid))?.[0];
    if (inVoiceCh && can("mute")) {
      sep();
      const others = S.channels.filter((c) => c.type === "voice" && c.id !== inVoiceCh);
      if (others.length) {
        const sub = el("div", "ctx-sub");
        sub.append(el("div", "ctx-label", "Mover para"));
        for (const c of others) {
          const b = el("button", "ctx-move");
          b.type = "button";
          b.innerHTML = '<i class="ph-bold ph-speaker-high"></i>';
          b.append(el("span", null, c.name));
          b.onclick = () => { m.remove(); mod("vmove", { channelId: c.id }, `${p.name} foi para ${c.name}.`); };
          sub.append(b);
        }
        m.append(sub);
      }
      item('<i class="ph-bold ph-phone-disconnect"></i>', "Desconectar da chamada", () => mod("vdisconnect", {}, `${p.name} saiu da chamada.`), "danger");
    }
    if (can("kick") || can("ban")) sep();
    if (can("kick")) item('<i class="ph-bold ph-sign-out"></i>', `Expulsar ${p.name}`, async () => {
      if (await LobbyUI.confirm(`${p.name} sai do servidor agora, mas pode voltar com o convite.`, { title: `Expulsar ${p.name}?`, ok: "Expulsar", danger: true })) mod("kick");
    }, "danger");
    if (can("ban")) item('<i class="ph-bold ph-gavel"></i>', `Banir ${p.name}`, async () => {
      if (await LobbyUI.confirm(`${p.name} sai e não pode mais entrar neste servidor. É possível remover o banimento nas configurações do servidor.`, { title: `Banir ${p.name}?`, ok: "Banir", danger: true })) mod("ban");
    }, "danger");
  }

  document.body.append(m);
  const w = m.offsetWidth || 240, h = m.offsetHeight || 300;
  m.style.left = Math.max(8, Math.min(e.clientX, innerWidth - w - 8)) + "px";
  m.style.top = Math.max(8, Math.min(e.clientY, innerHeight - h - 8)) + "px";
  setTimeout(() => document.addEventListener("pointerdown", function off(ev) {
    if (!m.contains(ev.target)) { m.remove(); document.removeEventListener("pointerdown", off); }
  }), 0);
}
function openTextIfNeeded() {
  if ($("#textView").hidden) { const t = S.channels.find((c) => c.type === "text"); if (t) openChannel(t.id); }
}
function pickTimeout(name) {
  return new Promise((resolve) => {
    const opts = [[5, "5 minutos"], [60, "1 hora"], [1440, "1 dia"], [10080, "1 semana"]];
    const back = el("div", "lui-back");
    const box = el("div", "lui-box");
    box.append(el("h3", "lui-title", `Castigo para ${name}`), el("p", "lui-text", "Não poderá enviar mensagens até o fim do tempo."));
    const row = el("div", "timeout-opts");
    const done = (v) => { back.remove(); resolve(v); };
    for (const [min, label] of opts) { const b = el("button", "lui-btn", label); b.onclick = () => done(min); row.append(b); }
    const cancel = el("button", "lui-btn", "Cancelar");
    cancel.onclick = () => done(null);
    const foot = el("div", "lui-row");
    foot.append(cancel);
    box.append(row, foot);
    back.append(box);
    back.onpointerdown = (ev) => ev.target === back && done(null);
    document.body.append(back);
  });
}

// ---------- "Jogando ..." ----------
S.myActivity = null;
Desk?.onActivity?.((a) => { S.myActivity = a; S.socket?.connected && S.socket.emit("activity", a); });
// musica do Spotify do PC (beta-ui item 12): o servidor acha a capa e guarda a ultima no perfil
S.mySpotify = null;
Desk?.onSpotify?.((s) => { S.mySpotify = s?.title ? s : null; S.socket?.connected && S.socket.emit("listening", S.mySpotify); });
function activityLine(a) {
  if (!a) return null;
  const line = el("span", "act-line");
  line.append(document.createTextNode(a.type === "listening" ? "Ouvindo " : "Jogando "), el("b", null, a.name));
  return line;
}
function activityIcon(a) {
  if (!a) return null;
  const i = el("span", "act-icon");
  i.title = (a.type === "listening" ? "Ouvindo " : "Jogando ") + a.name;
  if (a.icon) i.style.backgroundImage = `url("${a.icon}")`;
  else i.innerHTML = a.type === "listening" ? '<i class="ph-fill ph-music-notes"></i>' : '<i class="ph-fill ph-game-controller"></i>';
  return i;
}

// ---------- KittyBot na lista de membros ----------
const KITTY_MEMBER = { uid: "bot:kitty", id: "kittybot", name: "KittyBot", avatar: "/kittybot.svg", color: "pink", bot: true };
function kittyActivity() {
  for (const [ch, st] of window.KittyMusic?.state?.entries?.() || []) {
    if (!st.current) continue;
    const room = S.channels?.find((c) => c.id === ch)?.name;
    return { type: "listening", kitty: true, name: st.current.title, cover: djCover(st.current), detail: [room, st.current.by ? "pedido por " + st.current.by : ""].filter(Boolean).join(" · ") };
  }
  return null;
}
// card de Atividade (lista de membros), igual para jogo, Spotify e KittyBot
function actCard(u, a) {
  const li = el("li", "mact");
  const music = a.type !== "playing" && a.type !== undefined || a.kitty;
  const isGame = !music;
  const tx = el("div", "mact-tx");
  const nm = el("div", "mact-name");
  nm.append(styledName(u, u.uid));
  const l2 = el("span", "mact-l2");
  if (music) { const eq = el("span", "mact-eq"); eq.innerHTML = "<i></i><i></i><i></i>"; l2.append(eq); }
  const title = a.type === "spotify" ? a.title : a.name;
  l2.append(document.createTextNode(isGame ? "Jogando " : a.kitty ? "Tocando " : "Ouvindo "), el("b", null, title || ""));
  const l3 = el("span", "mact-l3", isGame ? playFor(a) : a.kitty ? a.detail || "KittyBot" : a.artist || "");
  tx.append(nm, l2);
  if (l3.textContent) tx.append(l3);
  const cov = el("span", "mact-cov" + (a.type === "spotify" ? " sp" : ""));
  const art = isGame ? a.icon : a.cover;
  // beta-ui 18 (B): a mesma capa, borrada, no fundo do card
  const bg = el("span", "mact-bg"), bgi = el("i");
  bg.append(bgi);
  const setArt = (src) => { cov.style.backgroundImage = bgi.style.backgroundImage = `url("${src}")`; li.classList.add("has-art"); };
  if (art) setArt(art);
  else cov.innerHTML = isGame ? '<i class="ph-fill ph-game-controller"></i>' : '<i class="ph-fill ph-music-notes"></i>';
  cov.title = (isGame ? "Jogando " : a.kitty ? "Tocando " : "Ouvindo no Spotify ") + (title || "");
  if (isGame && a.name) steamInfo(a.name).then((g) => { if (!g?.appid) return; const img = new Image(); img.onload = () => { cov.innerHTML = ""; setArt(img.src); }; img.referrerPolicy = "no-referrer"; img.src = steamCapsule(g.appid); });
  li.append(bg, avatarEl(u, "xs"), tx, cov);
  li.title = "Ver o perfil";
  li.onclick = (e) => openUserCard(e, u.uid, u);
  return li;
}

// ---------- soundboard ----------
S.sounds = [];
let sbOpen = null;
function toggleSoundboard(anchor) {
  if (sbOpen) { sbOpen.remove(); sbOpen = null; return; }
  if (!V.channel) return toast("Entre numa sala de voz para usar o soundboard.");
  const pop = el("div", "sb-pop");
  const head = el("div", "sb-head");
  head.append(el("b", null, "Soundboard"), el("span", null, "todo mundo da sala ouve"));
  // volume do soundboard so para voce (o que os outros ouvem nao muda)
  const vol = el("div", "sb-vol");
  const muteB = el("button", "icon-btn");
  muteB.type = "button";
  const range = Object.assign(el("input"), { type: "range", min: 0, max: 100, step: 1 });
  const pct = el("span", "sb-vol-v");
  const paint = () => {
    const v = audioCfg().sbVol ?? 70;
    range.value = v; pct.textContent = v + "%";
    muteB.innerHTML = `<i class="ph ${v === 0 ? "ph-speaker-slash" : v < 40 ? "ph-speaker-low" : "ph-speaker-high"}"></i>`;
    muteB.title = v === 0 ? "Ligar som do soundboard" : "Silenciar soundboard";
  };
  range.oninput = () => { saveAudio({ sbVol: Number(range.value) }); paint(); sbRelevel(); };
  muteB.onclick = () => {
    const v = audioCfg().sbVol ?? 70;
    saveAudio(v === 0 ? { sbVol: audioCfg().sbVolAntes || 70 } : { sbVol: 0, sbVolAntes: v });
    paint(); sbRelevel();
  };
  paint();
  vol.append(muteB, range, pct);
  const grid = el("div", "sb-grid");
  for (const snd of S.sounds) {
    const b = el("button", "sb-btn");
    b.type = "button";
    b.title = `${snd.name}${snd.byName ? " · de " + snd.byName : ""} (botão direito: ouvir só você / apagar)`;
    b.append(el("span", "sb-emo", snd.emoji || "🔊"), el("span", "sb-name", snd.name));
    b.onclick = () => { S.socket.emit("sb-play", snd.id); b.classList.remove("hit"); void b.offsetWidth; b.classList.add("hit"); };
    b.oncontextmenu = async (ev) => {
      ev.preventDefault();
      const mineOrMod = snd.by === S.me.uid || can("manageServer");
      const a = new Audio(snd.url); a.volume = sbVolume(snd); a.play().catch(() => {});
      if (mineOrMod && await LobbyUI.confirm(`Apagar o som "${snd.name}" do soundboard?`, { ok: "Apagar", cancel: "Não", danger: true })) S.socket.emit("sb-delete", snd.id);
    };
    grid.append(b);
  }
  const add = el("button", "sb-btn add");
  add.type = "button";
  add.innerHTML = '<span class="sb-emo"><i class="ph-bold ph-plus"></i></span><span class="sb-name">Adicionar som</span>';
  add.onclick = () => { pop.remove(); sbOpen = null; openAddSound(); };
  grid.append(add);
  pop.append(head, vol, grid);
  document.body.append(pop);
  const r = anchor.getBoundingClientRect();
  pop.style.left = Math.max(8, Math.min(r.left + r.width / 2 - 170, innerWidth - 348)) + "px";
  // abre em cima do botao; se nao couber (ou o botao estiver escondido), abre embaixo da barra da janela
  const top = r.height ? r.top - pop.offsetHeight - 10 : 48;
  pop.style.top = Math.max(44, top) + "px";
  if (!r.width) pop.style.left = "16px";
  sbOpen = pop;
  setTimeout(() => document.addEventListener("pointerdown", function off(ev) {
    if (!pop.contains(ev.target) && !anchor.contains(ev.target)) { pop.remove(); if (sbOpen === pop) sbOpen = null; document.removeEventListener("pointerdown", off); }
  }), 0);
}
const sbVolume = (snd) => (V.deaf ? 0 : Math.max(0, Math.min(1, (snd.volume ?? 0.8) * ((audioCfg().sbVol ?? 70) / 100))));
// sons tocando agora: o controle de volume muda eles na hora
const sbPlaying = new Set();
function sbRelevel() { for (const it of sbPlaying) it[0].volume = sbVolume(it[1]); }
function onSoundboardPlay(d) {
  if (!V.deaf && audioCfg().sbOn !== false) {
    const a = new Audio(d.url);
    a.volume = sbVolume(d);
    const item = [a, d];
    sbPlaying.add(item);
    a.onended = a.onerror = () => sbPlaying.delete(item);
    if (audioCfg().outputId && a.setSinkId) a.setSinkId(audioCfg().outputId).catch(() => {});
    a.play().catch(() => {});
  }
  // emoji subindo em cima de quem tocou (lista da sala e quadro da chamada)
  document.querySelectorAll(`[data-speak="${CSS.escape(d.from)}"]`).forEach((n) => {
    const f = el("span", "sb-float", d.emoji || "🔊");
    n.style.position ||= "relative";
    n.append(f);
    setTimeout(() => f.remove(), 1600);
  });
}
function openAddSound() {
  const d = $("#sbDialog");
  $("#sbName").value = "";
  $("#sbEmoji").value = "🔊";
  $("#sbVolume").value = 80;
  $("#sbFile").value = "";
  $("#sbInfo").textContent = "MP3, OGG, WAV ou M4A de até 7 segundos (máx. 1,5 MB).";
  d._data = null;
  d.showModal();
}
$("#sbFile").addEventListener("change", async (ev) => {
  const f = ev.target.files[0];
  const d = $("#sbDialog");
  d._data = null;
  if (!f) return;
  if (f.size > 1.5 * 1024 * 1024) { $("#sbInfo").textContent = "Arquivo grande demais (máx. 1,5 MB)."; return; }
  const buf = await f.arrayBuffer();
  let dur = 0;
  try { dur = (await audioCtx().decodeAudioData(buf.slice(0))).duration; } catch { $("#sbInfo").textContent = "Não foi possível ler este áudio."; return; }
  if (dur > 7.2) { $("#sbInfo").textContent = `Esse áudio tem ${dur.toFixed(1)} s. O máximo é 7 segundos.`; return; }
  d._data = await new Promise((res) => { const rd = new FileReader(); rd.onload = () => res(rd.result); rd.readAsDataURL(f); });
  if (!$("#sbName").value) $("#sbName").value = f.name.replace(/\.[^.]+$/, "").slice(0, 24);
  $("#sbInfo").textContent = `Pronto: ${dur.toFixed(1)} s.`;
});
$("#sbPreview").onclick = () => { const d = $("#sbDialog"); if (!d._data) return; const a = new Audio(d._data); a.volume = Number($("#sbVolume").value) / 100; a.play().catch(() => {}); };
$("#sbDialog").addEventListener("close", () => {
  const d = $("#sbDialog");
  if (d.returnValue !== "ok") return;
  if (!d._data) return LobbyUI.alert("Escolha um arquivo de áudio.");
  S.socket.emit("sb-add", { name: $("#sbName").value.trim(), emoji: $("#sbEmoji").value.trim(), data: d._data, volume: Number($("#sbVolume").value) / 100 }, (r) => (r?.ok ? toast("Som adicionado ao soundboard.") : LobbyUI.alert(r?.erro || "Não foi possível adicionar.")));
});

// ---------- perfil e configuracoes ----------
function syncProfile() {
  const p = Profile.data;
  const payload = { color: p.cor, style: p.estilo || null };
  if (p.nome) payload.name = p.nome;
  const mark = (d) => d.length + ":" + d.slice(-48);
  const fresh = (key, data, has) => !(has && store.get(key) === mark(data));
  if (p.avatar && fresh("sincFoto", p.avatar, S.me?.avatar)) { payload.avatar = p.avatar; if (isVideoAv(p.avatar)) payload.avatarPoster = p.avatarPoster || null; }
  if (p.capa && fresh("sincCapa", p.capa, S.me?.banner)) payload.banner = p.capa;
  if (p.perfil) payload.perfil = p.perfil;
  S.socket.emit("profile", payload);
  if (p.avatar) store.set("sincFoto", mark(p.avatar));
  if (p.capa) store.set("sincCapa", mark(p.capa));
}

let draft = null;

function openSettings() {
  iniciaRascunho();
  showPane("perfil");
  $("#settings").showModal();
  setTimeout(() => { setBase = setSnap(); checkSetDirty(); paintCardPreviews(); }, 60);
}
function iniciaRascunho() {
  draft = {
    nome: S.me.name,
    cor: Profile.data.cor,
    avatar: undefined, // undefined = nao mudou, null = remover, "data:..." = nova
    tema: { ...T.current, custom: { ...(T.current.custom || {}) } },
  };
  $("#setName").value = draft.nome;
  draft.perfil = JSON.parse(JSON.stringify(Profile.data.perfil || S.me.perfil || {}));
  draft.perfil.mural ||= [];
  $("#pcCapaAscii").checked = !!draft.perfil.capaAscii;
  $("#pcBio").value = draft.perfil.bio || "";
  $("#pcSub").value = draft.perfil.sub || "";
  $("#pcSubCount").textContent = `${$("#pcSub").value.length}/60`;
  draft.banner = undefined;
  initStyleDraft();
  renderProfileBanner();
  renderSettings();
}
// ---- mudancas pendentes nas configuracoes (perfil e aparencia)
let setBase = "";
function setSnap() {
  if (!draft) return "";
  try { return JSON.stringify([$("#setName").value.trim(), draft.cor, draft.tema, draftStyle(), draft.perfil, draft.avatar !== undefined, draft.banner !== undefined]); } catch { return ""; }
}
function checkSetDirty() {
  const dirty = !!draft && setSnap() !== setBase;
  $("#settings").classList.toggle("dirty", dirty);
  return dirty;
}
let setDirtyRaf = 0;
for (const ev of ["input", "change", "click"]) $("#settings").addEventListener(ev, () => { cancelAnimationFrame(setDirtyRaf); setDirtyRaf = requestAnimationFrame(() => setTimeout(checkSetDirty, 30)); });
function nudgeSave() {
  const f = document.querySelector("#settings footer.set-save");
  f.classList.remove("nudge"); void f.offsetWidth; f.classList.add("nudge");
}
$("#settings").addEventListener("cancel", (e) => { if (checkSetDirty()) { e.preventDefault(); nudgeSave(); } });
document.querySelectorAll("#settings .set-close button").forEach((b) => b.addEventListener("click", (e) => { if (checkSetDirty()) { e.preventDefault(); nudgeSave(); } }));
function showPane(name) {
  $("#settings").dataset.pane = name;
  document.querySelectorAll("#settings .tabs button").forEach((b) => b.classList.toggle("on", b.dataset.pane === name));
  $("#setTitle").textContent = document.querySelector(`#settings .tabs button[data-pane="${name}"]`)?.textContent || "";
  // padrao C (beta-ui item 3): toda pagina tem titulo + 1 linha de subtitulo
  const desc = document.querySelector(`#settings .pane[data-pane="${name}"] .pane-desc`);
  $("#setSub").innerHTML = desc ? desc.innerHTML : ({ perfil: "Como os outros te veem. Muda na hora.", tema: "Todos os temas são escuros. O resultado aparece ao vivo atrás desta janela." }[name] || "");
  document.querySelector("#settings .set-main").scrollTop = 0;
  document.querySelectorAll("#settings .pane").forEach((p) => (p.hidden = p.dataset.pane !== name));
  // Aparencia abre numa janelinha por cima do app: da para ver o tema mudando ao vivo atras
  $("#settings").classList.remove("popup");
  if (name === "voz") openVoicePane();
  else stopMicTest();
  if (kbRecording) { kbRecording = null; syncGlobalKeys(); } // trocou de aba no meio da gravacao: devolve os atalhos globais
  if (name === "atalhos") renderKeysPane();
  if (name === "avisos") { const c = audioCfg(); $("#nMsg").checked = c.notifMsg !== false; $("#nOnline").checked = c.notifOnline !== false; }
}
document.querySelectorAll("#settings .tabs button").forEach((b) => (b.onclick = () => showPane(b.dataset.pane)));
$("#feedbackBtn").onclick = () => openFeedback();
// beta-ui (regra da barra lateral): titulo de secao das configuracoes abre e fecha as abas dele, como as categorias de canais
document.querySelectorAll(".settings .set-cat").forEach((c) => {
  c.setAttribute("role", "button");
  c.tabIndex = 0;
  c.setAttribute("aria-expanded", "true");
  const flip = () => {
    const nav = c.nextElementSibling;
    // nunca esconde a aba aberta
    if (!c.classList.contains("closed") && nav?.querySelector("button.on")) return;
    c.classList.toggle("closed");
    c.setAttribute("aria-expanded", String(!c.classList.contains("closed")));
  };
  c.onclick = flip;
  c.onkeydown = (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); flip(); } };
});

// miniatura do app num tema: uma janelinha do Lobby (servidores, canais, chat) sobre o fundo do tema
function themeMini(c) {
  const view = el("div", "fl-view");
  view.style.cssText = `--m0:${c.m0};--m1:${c.m1};--m2:${c.m2};--m3:${c.m3};--mt:${c.mt};--mf:${c.mf};--ma:${c.ma}`;
  view.innerHTML = `<div class="fl-mini"><div class="fl-bar"><i></i><i></i><i></i></div>
    <div class="fl-body"><div class="fl-rail"><i class="on"></i><i></i><i></i></div>
    <div class="fl-side"><b></b><i></i><i class="on"></i><i></i><i></i></div>
    <div class="fl-chat">
      <div class="fl-msg"><b style="background:${c.g}"></b><span><i style="width:34%"></i><i style="width:80%"></i></span></div>
      <div class="fl-msg"><b style="background:${c.p}"></b><span><i style="width:26%"></i><i style="width:58%"></i><i style="width:42%"></i></span></div>
      <div class="fl-input"><i></i><em></em></div></div></div></div>`;
  return view;
}
// nome do tema + as cores dele em bolinhas
function themeName(label, kind, sel, pal = []) {
  const name = el("div", "fl-name");
  const t = el("span", "fl-t");
  t.append(el("b", null, label), el("small", null, kind));
  const dots = el("span", "fl-pal");
  for (const c of pal.filter(Boolean)) { const d = el("i"); d.style.background = c; dots.append(d); }
  name.append(t, dots);
  if (sel) name.append(el("i", "ph-fill ph-check-circle fl-ck"));
  return name;
}

function renderSettings() {
  draft.tema.custom ||= {};
  // previa ao vivo do tema escolhido
  T.apply(draft.tema);
  const avatarSrc = draft.avatar === undefined ? S.me.avatar : draft.avatar;
  $("#avatarRemove").hidden = !avatarSrc;

  renderNameStyle();

  const fl = $("#setFlavors");
  // Aparencia "cartoes largos" (02-12-2026, opcao 19 dela): a Cor de destaque e o ultimo cartao da grade dos temas
  const dest = document.querySelector('#settings .ap-sec[data-grupo="destaque"]');
  fl.innerHTML = "";
  const sameTema = (a, b) => a.flavor === b.flavor && a.accent === b.accent && JSON.stringify(a.custom || {}) === JSON.stringify(b.custom || {});
  const mine = Profile.data.meusTemas || [];
  const mineSel = mine.findIndex((m) => sameTema(m.tema, draft.tema));
  // Dia / Noite: cada tema tem as duas versoes; a grade mostra so as do modo escolhido
  const night = !!T.P[draft.tema.flavor]?.nv;
  for (const [key, f] of Object.entries(T.P)) {
    if (!!f.nv !== night) continue;
    const b = el("button", "flavor");
    b.type = "button";
    const sel = key === draft.tema.flavor && mineSel < 0;
    b.classList.toggle("sel", sel);
    const acc = f.acc || f[draft.tema.accent] || f.mauve;
    b.append(themeMini({ m0: f.crust, m1: f.mantle, m2: f.base, m3: f.surface0, mt: f.text, mf: f.overlay0, ma: acc, g: f.green, p: f.peach }), themeName(f.label, f.kind || (f.skin === "y2k" ? (f.night ? "noite" : "retrô") : f.dark ? "escuro" : "claro"), sel, [acc, f.green, f.peach, f.sky, f.red]));
    b.onclick = () => { draft.tema.flavor = key; draft.tema.custom = {}; draft.tema.accent = "tema"; renderSettings(); };
    fl.append(b);
  }
  // temas criados pela pessoa (salvos no perfil dela)
  mine.forEach((m, i) => {
    const b = el("div", "flavor mine");
    b.tabIndex = 0;
    b.setAttribute("role", "button");
    b.classList.toggle("sel", i === mineSel);
    const v = { ...T.base(m.tema), ...(m.tema.custom || {}) };
    const fp = T.P[m.tema.flavor] || T.P.mocha;
    b.append(themeMini({ m0: v.bg0, m1: v.bg1, m2: v.bg2, m3: v.bg3, mt: v.text, mf: v.muted, ma: v.accent, g: v.green, p: fp.peach }), themeName(m.nome, "meu tema", i === mineSel, [v.accent, v.green, fp.peach, fp.sky, v.red]));
    const del = el("button", "fl-del");
    del.type = "button";
    del.title = "Apagar este tema";
    del.innerHTML = '<i class="ph-bold ph-trash"></i>';
    del.onclick = async (e) => {
      e.stopPropagation();
      if (!(await LobbyUI.confirm(`Apagar o tema "${m.nome}"?`, { ok: "Apagar", danger: true }))) return;
      await Profile.save({ meusTemas: (Profile.data.meusTemas || []).filter((_, j) => j !== i) });
      renderSettings();
    };
    b.append(del);
    const use = () => { draft.tema = JSON.parse(JSON.stringify(m.tema)); draft.tema.custom ||= {}; renderSettings(); };
    b.onclick = use;
    b.onkeydown = (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); use(); } };
    fl.append(b);
  });
  if (dest) fl.append(dest);
  $("#themeSave").onclick = async () => {
    const list = Profile.data.meusTemas || [];
    if (list.length >= 12) return LobbyUI.alert("Você já tem 12 temas salvos. Apague um para salvar outro.");
    const nome = ((await LobbyUI.prompt("Nome do seu tema:", `Meu tema ${list.length + 1}`, { title: "Salvar tema", ok: "Salvar" })) || "").trim().slice(0, 24);
    if (!nome) return;
    await Profile.save({ meusTemas: [...list, { nome, tema: JSON.parse(JSON.stringify({ flavor: draft.tema.flavor, accent: draft.tema.accent, custom: draft.tema.custom || {} })) }] });
    toast(`Tema "${nome}" salvo.`);
    renderSettings();
  };
  const ac = $("#setAccents");
  ac.innerHTML = "";
  // primeira bolinha: a cor que ja vem no tema
  const own = el("button", "acc-theme");
  own.type = "button";
  own.title = "A cor do próprio tema";
  own.style.background = T.P[draft.tema.flavor]?.acc || "";
  own.classList.toggle("sel", !draft.tema.accent || draft.tema.accent === "tema");
  own.onclick = () => { draft.tema.accent = "tema"; delete draft.tema.custom.accent; renderSettings(); };
  ac.append(own);
  const cores = el("span", "cor-lista");
  corPicker(cores, { chave: "destaque", padroes: ["pink", "mauve", "peach", "green", "sky"], valor: draft.tema.custom.accent || (draft.tema.accent !== "tema" ? draft.tema.accent : null),
    cor: (c) => T.P[draft.tema.flavor][c] || c, previa: (h) => { draft.tema.custom.accent = h; T.apply(draft.tema); },
    pegar: (c) => { if (/^#/.test(c)) { draft.tema.accent = "tema"; draft.tema.custom.accent = c; } else { draft.tema.accent = c; delete draft.tema.custom.accent; } renderSettings(); } });
  ac.append(cores);
  renderCustomColors();
  renderProfileCard();
}

// ---------- cartao do perfil (Perfil > Cartao do perfil) ----------
const CARD_BGS = ["#1e1e2e", "#2b2d42", "#3a2e4f", "#4a2c3a", "#23395b", "#1f4037", "#f5e6e8", "#fdf0d5", "#e0f2e9", "#dbe7fd", "#fde2f3", "#fff6c9"];
function renderProfileCard() {
  if (!draft?.perfil) return;
  const pf = draft.perfil;
  $("#pcBioCount").textContent = `${($("#pcBio").value || "").length}/190`;
  corPicker($("#pcBgs"), { chave: "fundoCartao", padroes: CARD_BGS, valor: pf.bg, cor: (c) => c, pegar: (c) => { pf.bg = c; renderProfileCard(); } });
  $("#pcBgReset").hidden = !pf.bg;
  const mural = $("#pcMural");
  mural.innerHTML = "";
  pf.mural.forEach((url, i) => {
    const t = el("div", "pc-mi");
    t.style.backgroundImage = `url("${url}")`;
    const x = el("button", "pc-x");
    x.type = "button";
    x.title = "Remover do mural";
    x.innerHTML = '<i class="ph-bold ph-x"></i>';
    x.onclick = () => { pf.mural.splice(i, 1); renderProfileCard(); };
    t.append(x);
    mural.append(t);
  });
  renderFavsEditor();
  paintCardPreviews();
  if (pf.mural.length < 6) {
    const add = el("label", "pc-mi add");
    add.innerHTML = '<i class="ph-bold ph-plus"></i><span>Adicionar</span>';
    const f = Object.assign(el("input"), { type: "file", accept: "image/png,image/jpeg,image/gif,image/webp", multiple: true, hidden: true });
    f.onchange = async () => {
      for (const file of [...f.files].slice(0, 6 - pf.mural.length)) {
        const data = await muralImage(file);
        if (data) pf.mural.push(data);
        else toast(`"${file.name}" é grande demais (GIF até 3 MB).`);
      }
      renderProfileCard();
    };
    add.append(f);
    mural.append(add);
  }
}
// foto do mural: reduz para no maximo 720 px (GIF vai como esta, para continuar animado)
function muralImage(file) {
  return new Promise((res) => {
    const r = new FileReader();
    r.onload = () => {
      if (file.type === "image/gif") return res(file.size <= 3 * 1024 * 1024 ? r.result : null);
      const img = new Image();
      img.onload = () => {
        const s = Math.min(1, 720 / Math.max(img.width, img.height));
        const c = document.createElement("canvas");
        c.width = Math.round(img.width * s); c.height = Math.round(img.height * s);
        c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
        res(c.toDataURL("image/webp", 0.85));
      };
      img.onerror = () => res(null);
      img.src = r.result;
    };
    r.readAsDataURL(file);
  });
}
$("#pcBio").addEventListener("input", () => { if (draft?.perfil) { draft.perfil.bio = $("#pcBio").value; $("#pcBioCount").textContent = `${$("#pcBio").value.length}/190`; } });
$("#pcSub").addEventListener("input", () => { if (draft?.perfil) { draft.perfil.sub = $("#pcSub").value; $("#pcSubCount").textContent = `${$("#pcSub").value.length}/60`; } });
$("#pcBioEmoji").onclick = (e) => openEmojiPicker(e.currentTarget, (t) => insertAtCursor($("#pcBio"), t));
// jogos favoritos (beta-ui item 6): ate 3, busca pelo nome na Steam, arrastar para ordenar
function renderFavsEditor() {
  const pf = draft?.perfil;
  if (!pf) return;
  pf.favs = (pf.favs || []).slice(0, 3);
  const box = $("#pcFavs");
  box.textContent = "";
  pf.favs.forEach((g, i) => {
    const it = el("div", "pc-fav");
    it.draggable = true;
    it.dataset.i = i;
    it.append(el("span", "pc-fav-n", String(i + 1)), gameCover(g.appid, "tiny"), el("b", null, g.nome));
    const x = el("button", "pc-x");
    x.type = "button";
    x.title = "Tirar dos favoritos";
    x.innerHTML = '<i class="ph-bold ph-x"></i>';
    x.onclick = () => { pf.favs.splice(i, 1); renderFavsEditor(); paintCardPreviews(); };
    it.append(x);
    it.ondragstart = (e) => { e.dataTransfer.setData("text/plain", String(i)); it.classList.add("drag"); };
    it.ondragend = () => it.classList.remove("drag");
    it.ondragover = (e) => { e.preventDefault(); it.classList.add("over"); };
    it.ondragleave = () => it.classList.remove("over");
    it.ondrop = (e) => {
      e.preventDefault();
      const from = Number(e.dataTransfer.getData("text/plain"));
      if (!Number.isInteger(from) || from === i) return renderFavsEditor();
      const [g2] = pf.favs.splice(from, 1);
      pf.favs.splice(i, 0, g2);
      renderFavsEditor();
      paintCardPreviews();
    };
    box.append(it);
  });
  if (!pf.favs.length) box.append(el("p", "hint pc-fav-empty", "Nenhum ainda. Busque abaixo."));
  const full = pf.favs.length >= 3;
  $("#pcFavSearch").disabled = full;
  $("#pcFavSearch").placeholder = full ? "Já tem 3. Tire um para trocar." : "Buscar jogo pelo nome";
  // resultados da busca na tela: o ✓ acompanha a lista (tirar um jogo volta o + nele)
  for (const b of document.querySelectorAll("#pcFavRes .pc-fav-hit")) {
    const has = pf.favs.some((x) => String(x.appid) === b.dataset.appid);
    b.disabled = has;
    const ic = b.querySelector(":scope > i");
    if (ic) ic.className = "ph " + (has ? "ph-check" : "ph-plus");
  }
}
let favSearchT = 0;
$("#pcFavSearch").addEventListener("input", () => {
  clearTimeout(favSearchT);
  const q = $("#pcFavSearch").value.trim();
  const res = $("#pcFavRes");
  if (q.length < 2) { res.hidden = true; res.textContent = ""; return; }
  favSearchT = setTimeout(() => S.socket?.emit("steam-search", q, (list) => {
    if ($("#pcFavSearch").value.trim() !== q) return;
    res.textContent = "";
    res.hidden = false;
    if (!list?.length) { res.append(el("p", "hint", "Nada encontrado na Steam com esse nome.")); return; }
    for (const g of list) {
      const b = el("button", "pc-fav-hit");
      b.type = "button";
      b.dataset.appid = g.appid;
      const has = draft?.perfil?.favs?.some((x) => x.appid === g.appid);
      b.disabled = !!has;
      b.append(gameCover(g.appid, "tiny"), el("span", null, g.nome), el("i", "ph " + (has ? "ph-check" : "ph-plus")));
      b.onclick = () => {
        const pf = draft?.perfil;
        if (!pf || (pf.favs ||= []).length >= 3 || pf.favs.some((x) => x.appid === g.appid)) return;
        pf.favs.push({ appid: g.appid, nome: g.nome });
        $("#pcFavSearch").value = "";
        res.hidden = true;
        res.textContent = "";
        renderFavsEditor();
        paintCardPreviews();
      };
      res.append(b);
    }
  }), 350);
});
$("#pcBgReset").onclick = () => { if (draft?.perfil) { draft.perfil.bg = null; renderProfileCard(); } };
$("#pcCapaAscii").onchange = (e) => { if (draft?.perfil) { draft.perfil.capaAscii = e.target.checked; renderProfileCard(); } };
// ---------- editor do cartao: o cartao grande com previa ao vivo ao lado dos ajustes ----------
function draftCardProfile() {
  return {
    name: $("#setName").value.trim() || S.me.name, color: draft.cor, style: draftStyle(),
    avatar: draft.avatar === undefined ? S.me.avatar : draft.avatar,
    banner: draft.banner === undefined ? S.me.banner : draft.banner,
    perfil: { ...draft.perfil, mural: [...(draft.perfil.mural || [])] },
  };
}
var cardPaint = 0;
function paintCardPreviews() {
  if (cardPaint || !draft?.perfil || !draft.estilo) return;
  cardPaint = setTimeout(() => {
    cardPaint = 0;
    if (!draft?.perfil) return;
    const box = $("#pfCard");
    box.replaceChildren(openUserCard(null, S.me.uid, S.me, { preview: draftCardProfile() }));
  }, 16);
}
// perfil no jeito do Discord: campos a esquerda, o cartao de verdade a direita (atualiza a cada mudanca)
for (const ev of ["input", "change", "click"]) document.querySelector("#settings .pf-form").addEventListener(ev, () => setTimeout(paintCardPreviews, 0));
$("#pcSub").addEventListener("input", paintCardPreviews);
$("#setName").addEventListener("input", renderNamePreview);
$("#avatarFile").addEventListener("change", async (e) => {
  const f = e.target.files[0];
  e.target.value = "";
  if (!f) return;
  if (/^video\/(mp4|webm)$/.test(f.type)) {
    if (f.size > 60 * 1024 * 1024) { toast("Vídeo grande demais: o limite é 60 MB (o recorte final fica bem menor)."); return; }
    const got = await videoToGif(f, 1, { as: "video" });
    if (!got) return;
    draft.avatar = got.video; draft.avatarPoster = got.poster;
    return renderSettings();
  }
  draft.avatarPoster = null;
  // foto parada: a pessoa ajusta a posicao e o zoom. GIF fica intacto para continuar animado.
  const data = await readImageFile(f, CROP.avatar);
  if (!data) return;
  draft.avatar = data;
  renderSettings();
});
$("#avatarRemove").onclick = () => { draft.avatar = null; draft.avatarPoster = null; renderSettings(); };

$("#settings").addEventListener("close", () => {
  stopMicTest();
  if (kbRecording) { kbRecording = null; syncGlobalKeys(); } // fechou no meio da gravacao: devolve os atalhos globais
  T.apply(Profile.data.tema);
  draft = null;
  refreshColors();
});
// barra "Cuidado: voce tem alteracoes..." (02-12-2026, escolha dela): Salvar grava e continua aberto; Desfazer volta tudo
$("#setUndo").onclick = () => {
  if (!draft) return;
  T.apply(Profile.data.tema);
  iniciaRascunho();
  setBase = setSnap();
  checkSetDirty();
  paintCardPreviews();
};
$("#setSave").onclick = async () => {
  if (!draft) return;
  await salvarConfig();
  setBase = setSnap();
  checkSetDirty();
  toast("Alterações salvas.");
};
async function salvarConfig() {
  const nome = $("#setName").value.trim() || S.me.name;
  const estilo = draftStyle();
  const patch = { nome, cor: draft.cor, tema: draft.tema, estilo, perfil: draft.perfil };
  if (draft.avatar !== undefined) { patch.avatar = draft.avatar; patch.avatarPoster = draft.avatarPoster || null; }
  if (draft.banner !== undefined) patch.capa = draft.banner;
  await Profile.save(patch);
  T.apply(draft.tema);
  const payload = { name: nome, color: draft.cor, style: estilo, perfil: draft.perfil };
  if (draft.avatar !== undefined) { payload.avatar = draft.avatar; if (draft.avatarPoster) payload.avatarPoster = draft.avatarPoster; }
  if (draft.banner !== undefined) payload.banner = draft.banner;
  S.socket.emit("profile", payload);
  // salvo: o rascunho continua aberto a partir do que acabou de salvar
  if (draft.avatar !== undefined) draft.avatar = undefined;
  if (draft.banner !== undefined) draft.banner = undefined;
  refreshColors();
}

// re-pinta o que usa cores de usuario depois de trocar o tema
function refreshColors() {
  renderMe();
  renderMembers();
  renderChannels();
  if (!$("#textView").hidden && S.messages[S.current]) renderMessages(true);
  // repinta so o avatar dos quadros sem video (recriar o quadro fazia ele piscar e o video ficar preto)
  for (const t of tiles.values()) if (!t.querySelector("video, .ss-box")) t.innerHTML = "";
  renderStage();
}
$("#settingsBtn").onclick = openSettings;

// ---------- escolher cor (02-12-2026, pedido dela): no maximo 5 cores prontas + a roda de cores no fim ----------
// A cor tirada da roda entra no comeco e empurra a mais antiga para fora: as 5 viram o historico daquele lugar
// (salvo neste aparelho). A cor atual sempre aparece. valor: nome de cor do tema (mauve...) ou #rrggbb.
function corPicker(box, { chave, padroes, valor, cor = T.color, pegar, previa, btnCls = "", selCls = "sel" }) {
  const k = "coresRecentes:" + chave;
  let lista = null;
  try { lista = JSON.parse(store.get(k) || "null"); } catch {}
  if (!Array.isArray(lista) || !lista.length) lista = padroes.slice(0, 5);
  lista = lista.slice(0, 5);
  if (valor && !lista.includes(valor)) lista = [valor, ...lista].slice(0, 5);
  box.innerHTML = "";
  for (const v of lista) {
    const b = el("button", btnCls || null);
    b.type = "button";
    b.style.background = cor(v);
    b.title = T.NAMES?.[v] || v;
    b.classList.toggle(selCls, v === valor);
    b.onclick = () => pegar(v);
    box.append(b);
  }
  const roda = el("label", "cor-roda");
  roda.title = "Outra cor";
  const inp = el("input");
  inp.type = "color";
  inp.setAttribute("aria-label", "Escolher outra cor");
  const atual = valor ? cor(valor) : "";
  inp.value = /^#[0-9a-f]{6}$/i.test(atual) ? atual : "#cba6f7";
  if (previa) inp.oninput = () => previa(inp.value);
  inp.onchange = () => {
    const h = inp.value.toLowerCase();
    store.set(k, JSON.stringify([h, ...lista.filter((x) => x !== h)].slice(0, 5)));
    pegar(h);
  };
  roda.append(inp);
  box.append(roda);
}
// =====================================================================
// JANELINHA DE COR DO LOBBY (beta-ui item 11, 04-12-2026): no lugar da janela de cor do Windows, em TODO o app.
// Quadrado de saturacao/brilho + barra de matiz + codigo #hex + conta-gotas + recentes. Qualquer <input type=color>
// abre ela (o valor vai para o proprio input com os eventos input/change de sempre, entao nada muda para quem usa).
// =====================================================================
const LobbyColor = (() => {
  const KEY = (chave) => "coresRecentes:" + (chave || "janela");
  const hex2rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const rgb2hex = (r, g, b) => "#" + [r, g, b].map((x) => Math.round(Math.max(0, Math.min(255, x))).toString(16).padStart(2, "0")).join("");
  const hsv2rgb = (h, s, v) => { const f = (n) => { const k = (n + h / 60) % 6; return v - v * s * Math.max(0, Math.min(k, 4 - k, 1)); }; return [f(5) * 255, f(3) * 255, f(1) * 255]; };
  const rgb2hsv = (r, g, b) => { r /= 255; g /= 255; b /= 255; const mx = Math.max(r, g, b), d = mx - Math.min(r, g, b); let h = 0;
    if (d) h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; return [(h * 60 + 360) % 360, mx ? d / mx : 0, mx]; };
  const norm = (h) => (/^#[0-9a-f]{6}$/i.test(h || "") ? h.toLowerCase() : "#cba6f7");
  // recentes: o mesmo historico do lugar (ex.: "perfil" = cor do nome da tela de entrada); nomes do tema viram #hex
  const raw = (chave) => { try { const l = JSON.parse(store.get(KEY(chave)) || "[]"); return Array.isArray(l) ? l : []; } catch { return []; } };
  const recents = (chave) => [...new Set(raw(chave).map((x) => (/^#[0-9a-f]{6}$/i.test(x) ? x.toLowerCase() : T.color(x))).filter((x) => /^#[0-9a-f]{6}$/i.test(x || "")))].slice(0, 7);
  const remember = (chave, h) => store.set(KEY(chave), JSON.stringify([h, ...raw(chave).filter((x) => x !== h && T.color(x) !== h)].slice(0, chave ? 5 : 7)));
  // o miolo (usado na janelinha solta e dentro da janela do estilo do nome)
  function panel(value, onInput, onDone, { chave } = {}) {
    const box = el("div", "lc-pick");
    let hsv = rgb2hsv(...hex2rgb(norm(value)));
    let hex = norm(value);
    const sv = el("div", "lc-sv"), svK = el("i", "lc-k");
    sv.append(svK);
    const hue = el("div", "lc-hue"), hueK = el("i", "lc-k");
    hue.append(hueK);
    const foot = el("div", "lc-foot");
    const sw = el("span", "lc-sw");
    const hx = el("input", "lc-hex");
    hx.maxLength = 7; hx.spellcheck = false; hx.autocomplete = "off";
    hx.setAttribute("aria-label", "Código da cor");
    foot.append(sw, hx);
    if (window.EyeDropper) {
      const eye = el("button", "lc-eye");
      eye.type = "button"; eye.title = "Pegar uma cor da tela";
      eye.innerHTML = '<i class="ph-bold ph-eyedropper"></i>';
      eye.onclick = async () => { try { const r = await new EyeDropper().open(); set(rgb2hsv(...hex2rgb(r.sRGBHex)), true); done(); } catch {} };
      foot.append(eye);
    }
    const rec = el("div", "lc-rec");
    const paint = () => {
      sv.style.background = `linear-gradient(transparent, #000), linear-gradient(90deg, #fff, hsl(${hsv[0]} 100% 50%))`;
      svK.style.left = hsv[1] * 100 + "%"; svK.style.top = (1 - hsv[2]) * 100 + "%"; svK.style.background = hex;
      hueK.style.left = (hsv[0] / 360) * 100 + "%"; hueK.style.background = `hsl(${hsv[0]} 100% 50%)`;
      sw.style.background = hex;
      if (document.activeElement !== hx) hx.value = hex;
    };
    const set = (v, fire) => { hsv = v; hex = rgb2hex(...hsv2rgb(...hsv)); paint(); if (fire) onInput?.(hex); };
    const done = () => { remember(chave, hex); paintRec(); onDone?.(hex); };
    const drag = (node, fn) => {
      node.onpointerdown = (e) => { e.preventDefault(); node.setPointerCapture(e.pointerId); fn(e); node.onpointermove = fn; node.onpointerup = () => { node.onpointermove = null; done(); }; };
    };
    drag(sv, (e) => { const r = sv.getBoundingClientRect(); set([hsv[0], Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), 1 - Math.min(1, Math.max(0, (e.clientY - r.top) / r.height))], true); });
    drag(hue, (e) => { const r = hue.getBoundingClientRect(); set([Math.min(359.9, Math.max(0, ((e.clientX - r.left) / r.width) * 360)), hsv[1] || 0.6, hsv[2] || 0.9], true); });
    hx.oninput = () => { const h = parseHex(hx.value); hx.classList.toggle("bad", !!hx.value.trim() && !h); if (h) { set(rgb2hsv(...hex2rgb(h)), true); } };
    hx.onchange = () => { if (parseHex(hx.value)) done(); };
    const paintRec = () => {
      const list = recents(chave);
      rec.innerHTML = "";
      rec.hidden = !list.length;
      rec.append(el("span", null, "Recentes"));
      for (const c of list) { const b = el("button"); b.type = "button"; b.style.background = c; b.title = c; b.onclick = () => { set(rgb2hsv(...hex2rgb(c)), true); done(); }; rec.append(b); }
    };
    box.append(sv, hue, foot, rec);
    paint(); paintRec();
    box.setValue = (h) => { hsv = rgb2hsv(...hex2rgb(norm(h))); hex = norm(h); paint(); };
    return box;
  }
  // janelinha solta, presa a um elemento (fica por cima de tudo, ate de janelas abertas)
  let openPop = null;
  function close() { if (!openPop) return; const p = openPop; openPop = null; p._off(); p.remove(); p._onClose?.(); }
  function float(anchor, content, onClose, cls = "") {
    close();
    const pop = el("div", "lc-pop " + cls);
    pop.setAttribute("popover", "manual");
    pop.append(content);
    // dentro da janela aberta (senao a janela "modal" deixa a janelinha sem clique)
    (anchor.closest("dialog[open]") || document.body).append(pop);
    try { pop.showPopover(); } catch {}
    const r = anchor.getBoundingClientRect(), w = pop.offsetWidth, h = pop.offsetHeight;
    pop.style.left = Math.max(8, Math.min(r.left, innerWidth - w - 8)) + "px";
    pop.style.top = (r.bottom + 8 + h > innerHeight - 8 ? Math.max(8, r.top - h - 8) : r.bottom + 8) + "px";
    const outside = (e) => { if (!pop.contains(e.target) && !anchor.contains(e.target)) close(); };
    const key = (e) => { if (e.key === "Escape") { e.stopPropagation(); e.preventDefault(); close(); } };
    setTimeout(() => document.addEventListener("pointerdown", outside, true), 0);
    document.addEventListener("keydown", key, true);
    pop._off = () => { document.removeEventListener("pointerdown", outside, true); document.removeEventListener("keydown", key, true); };
    pop._onClose = onClose;
    openPop = pop;
    return pop;
  }
  // qualquer <input type=color> do app abre a janelinha do Lobby
  document.addEventListener("click", (e) => {
    const inp = e.target.closest?.('input[type="color"]');
    if (!inp || inp.disabled) return;
    e.preventDefault();
    if (openPop?._for === inp) return close();
    const fire = (t) => inp.dispatchEvent(new Event(t, { bubbles: true }));
    let changed = false;
    const pop = float(inp.closest("label") || inp, panel(inp.value, (h) => { inp.value = h; changed = true; fire("input"); }, () => {}), () => { if (changed) fire("change"); });
    pop._for = inp;
  }, true);
  return { panel, float, close, isOpen: () => !!openPop };
})();
// ---------- configuracoes: cores personalizadas do tema ----------
// campo de codigo de cor: aceita #cba6f7, cba6f7 ou #abc (colar ou digitar)
function parseHex(t) {
  t = String(t || "").trim().replace(/^#/, "");
  if (/^[0-9a-f]{3}$/i.test(t)) t = t.split("").map((c) => c + c).join("");
  return /^[0-9a-f]{6}$/i.test(t) ? "#" + t.toLowerCase() : null;
}
function hexInput(value, onSet, onDone) {
  const i = el("input", "hex-in");
  i.type = "text";
  i.spellcheck = false;
  i.autocomplete = "off";
  i.maxLength = 7;
  i.placeholder = "#000000";
  i.value = value || "";
  i.title = "Cole ou digite um código de cor (ex.: #cba6f7)";
  i.setAttribute("aria-label", "Código da cor");
  const go = () => { const h = parseHex(i.value); i.classList.toggle("bad", !!i.value.trim() && !h); if (h) onSet(h); return h; };
  i.addEventListener("input", go);
  i.addEventListener("paste", () => setTimeout(() => { const h = go(); if (h) { i.value = h; onDone?.(); } }, 0));
  i.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); i.blur(); } });
  i.addEventListener("change", () => { const h = parseHex(i.value); if (h) { i.value = h; onDone?.(); } });
  i.addEventListener("click", (e) => { e.stopPropagation(); });
  return i;
}
// liga um campo de codigo a um seletor de cor que ja existe na tela
function attachHex(colorEl) {
  if (!colorEl || colorEl.dataset.hex) return;
  colorEl.dataset.hex = "1";
  const fire = (t) => colorEl.dispatchEvent(new Event(t, { bubbles: true }));
  const hx = hexInput(colorEl.value, (h) => { colorEl.value = h; fire("input"); }, () => fire("change"));
  hx.dataset.for = colorEl.id;
  (colorEl.closest("label") || colorEl).after(hx);
  colorEl.addEventListener("input", () => { if (document.activeElement !== hx) hx.value = colorEl.value; });
}
function syncHexInputs() {
  document.querySelectorAll(".hex-in[data-for]").forEach((h) => { const c = document.getElementById(h.dataset.for); if (c && document.activeElement !== h) { h.value = c.value; h.classList.remove("bad"); } });
}
function renderCustomColors() {
  const grid = $("#setCustom");
  grid.innerHTML = "";
  const baseColors = T.base(draft.tema);
  for (const [key, label, only] of T.CUSTOM) {
    if (only) continue;
    const row = el("label", "cc");
    const changed = !!draft.tema.custom[key];
    row.classList.toggle("changed", changed);
    const inp = el("input");
    inp.type = "color";
    inp.value = draft.tema.custom[key] || baseColors[key];
    inp.oninput = () => { draft.tema.custom[key] = inp.value; T.apply(draft.tema); row.classList.add("changed"); };
    inp.onchange = () => renderSettings();
    const reset = el("button", null, "↺");
    reset.type = "button";
    reset.title = "Voltar ao padrão";
    reset.hidden = !changed;
    reset.onclick = (e) => { e.preventDefault(); delete draft.tema.custom[key]; renderSettings(); };
    const hx = hexInput(inp.value, (h) => { inp.value = h; draft.tema.custom[key] = h; T.apply(draft.tema); row.classList.add("changed"); reset.hidden = false; }, () => renderSettings());
    inp.addEventListener("input", () => { hx.value = inp.value; });
    row.append(inp, el("span", null, label), hx, reset);
    grid.append(row);
  }
}
$("#themeReset").onclick = () => { draft.tema = { flavor: "brasa", accent: "tema", custom: {} }; renderSettings(); };
$("#themeCopy").onclick = async () => {
  const code = T.exportCode(draft.tema);
  try { await navigator.clipboard.writeText(code); toast("Código do tema copiado."); } catch { LobbyUI.prompt("Copie o código do tema:", code, { readOnly: true }); }
};
$("#themePaste").onclick = async () => {
  let text = "";
  try { text = await navigator.clipboard.readText(); } catch {}
  if (!T.importCode(text)) text = (await LobbyUI.prompt("Cole o código do tema:", "", { ok: "Usar tema" })) || "";
  const t = T.importCode(text);
  if (!t) return LobbyUI.alert("Esse código de tema não é válido.");
  draft.tema = t;
  renderSettings();
};

// ---------- configuracoes: voz e video ----------
const Settings = { recordingKey: false, testing: false };
const keyLabel = (code) => (!code ? "nenhuma" : code.replace(/^Key/, "").replace(/^Digit/, "").replace(/^Numpad/, "Num ")
  .replace("Backquote", "`").replace("ControlLeft", "Ctrl esq.").replace("ControlRight", "Ctrl dir.").replace("ShiftLeft", "Shift esq.")
  .replace("AltLeft", "Alt esq.").replace("CapsLock", "Caps Lock").replace("Space", "Espaço"));

async function fillDevices() {
  let devs = [];
  try { devs = await navigator.mediaDevices.enumerateDevices(); } catch {}
  const c = audioCfg();
  const fill = (sel, kind, cur, fallback) => {
    sel.innerHTML = "";
    const def = el("option", null, "Padrão do sistema");
    def.value = "";
    sel.append(def);
    devs.filter((d) => d.kind === kind && d.deviceId && d.deviceId !== "default" && d.deviceId !== "communications").forEach((d, i) => {
      const o = el("option", null, d.label || `${fallback} ${i + 1}`);
      o.value = d.deviceId;
      sel.append(o);
    });
    sel.value = [...sel.options].some((o) => o.value === cur) ? cur : "";
  };
  fill($("#aIn"), "audioinput", c.inputId, "Microfone");
  fill($("#aOut"), "audiooutput", c.outputId, "Saída");
  fill($("#aCam"), "videoinput", c.camId, "Câmera");
  $("#aOut").disabled = !("setSinkId" in HTMLMediaElement.prototype);
}

function renderVoicePane() {
  const c = audioCfg();
  $("#aInVol").value = c.inVol;
  $("#aInVolV").textContent = c.inVol + "%";
  $("#aOutVol").value = c.outVol;
  $("#aOutVolV").textContent = c.outVol + "%";
  document.querySelectorAll('input[name="aMode"]').forEach((r) => (r.checked = r.value === c.mode));
  $("#aVoiceBox").hidden = c.mode !== "voice";
  $("#aPttBox").hidden = c.mode !== "ptt";
  $("#aAuto").checked = c.autoSens;
  $("#aSens").value = c.sens;
  $("#aSens").disabled = c.autoSens;
  $("#aPttKey").textContent = Settings.recordingKey ? "Aperte a tecla..." : `Tecla: ${keyLabel(c.pttKey)}`;
  $("#aPttDelay").value = c.pttDelay;
  $("#aPttDelayV").textContent = c.pttDelay + " ms";
  $("#aSfxOn").checked = c.sfxOn !== false;
  $("#aSfxVol").value = c.sfxVol ?? 60;
  $("#aSfxVolV").textContent = (c.sfxVol ?? 60) + "%";
  $("#aSfxVol").disabled = c.sfxOn === false;
  $("#aSfxStyle").value = c.sfxStyle || "discord";
  $("#aSbOn").checked = c.sbOn !== false;
  $("#aVoiceMem").checked = !!c.voiceHideMembers;
  $("#aSbVol").value = c.sbVol ?? 70;
  $("#aSbVolV").textContent = (c.sbVol ?? 70) + "%";
  $("#aNoiseMode").value = noiseMode(c);
  $("#aEcho").checked = c.echo;
  $("#aAgc").checked = c.agc;
  renderVoicePreset();
  $("#aTest").textContent = Settings.testing ? "Parar teste" : "Começar teste";
  $("#aMonitor").disabled = !Settings.testing && !V.mic;
}
async function openVoicePane() {
  await fillDevices();
  renderVoicePane();
  Meter.update();
}
function stopMicTest() {
  if (!Settings.testing) return;
  Settings.testing = false;
  Mic.setMonitor(false);
  $("#aMonitor").checked = false;
  Mic.stop();
  renderVoicePane();
}
const reopenMic = () => { if (Mic.raw) Mic.openDevice(); };

$("#aIn").onchange = (e) => { saveAudio({ inputId: e.target.value }); reopenMic(); };
$("#aOut").onchange = (e) => { saveAudio({ outputId: e.target.value }); applyOutputAll(); };
$("#aCam").onchange = async (e) => {
  saveAudio({ camId: e.target.value });
  if (V.cam) { await toggleCam(); await toggleCam(); }
};
$("#aInVol").oninput = (e) => { saveAudio({ inVol: Number(e.target.value) }); Mic.applyGain(); $("#aInVolV").textContent = e.target.value + "%"; };
$("#aOutVol").oninput = (e) => { saveAudio({ outVol: Number(e.target.value) }); applyOutputAll(); $("#aOutVolV").textContent = e.target.value + "%"; };
$("#aTest").onclick = async () => {
  if (Settings.testing) return stopMicTest();
  const ok = await Mic.start();
  if (!ok) { Mic.stop(); return LobbyUI.alert("Não foi possível acessar o microfone. Verifique se ele está conectado e se o Lobby tem permissão para usá-lo."); }
  Settings.testing = true;
  await fillDevices(); // agora os nomes dos aparelhos aparecem
  renderVoicePane();
};
$("#aMonitor").onchange = (e) => Mic.setMonitor(e.target.checked);
// ---------- teste de voz: grava 8 s, toca de volta e salva o .wav (para conferir a qualidade de verdade) ----------
// chans: um Float32Array por canal (mesmo tamanho); sai WAV 16 bits intercalado
function wavBytes(chans, rate = 48000) {
  if (!Array.isArray(chans)) chans = [chans];
  const nc = chans.length, len = chans[0].length, bytes = len * nc * 2;
  const b = new ArrayBuffer(44 + bytes), v = new DataView(b);
  const w = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  w(0, "RIFF"); v.setUint32(4, 36 + bytes, true); w(8, "WAVE"); w(12, "fmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, nc, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2 * nc, true); v.setUint16(32, 2 * nc, true); v.setUint16(34, 16, true); w(36, "data"); v.setUint32(40, bytes, true);
  for (let i = 0, o = 44; i < len; i++) for (let c = 0; c < nc; c++, o += 2) v.setInt16(o, Math.max(-32768, Math.min(32767, Math.round(chans[c][i] * 32767))), true);
  return b;
}
// grava os streams por 'ms'; split = cada stream no seu canal (senao mistura tudo num canal so)
async function recordStreams(streams, ms, split = false) {
  const ctx = audioCtx();
  await ctx.resume();
  const nc = split ? streams.length : 1;
  const proc = ctx.createScriptProcessor(4096, nc, nc), chunks = [...Array(nc)].map(() => []);
  proc.onaudioprocess = (e) => { for (let c = 0; c < nc; c++) chunks[c].push(new Float32Array(e.inputBuffer.getChannelData(c))); };
  const mute = ctx.createGain(); mute.gain.value = 0;
  const merge = split ? ctx.createChannelMerger(nc) : null;
  if (merge) merge.connect(proc);
  const srcs = streams.map((s, i) => { const n = ctx.createMediaStreamSource(s); if (merge) n.connect(merge, 0, i); else n.connect(proc); return n; });
  proc.connect(mute).connect(ctx.destination);
  await new Promise((r) => setTimeout(r, ms));
  srcs.forEach((n) => n.disconnect()); merge?.disconnect(); proc.disconnect(); mute.disconnect();
  const join = (cs) => { const out = new Float32Array(cs.reduce((a, c) => a + c.length, 0)); let o = 0; for (const c of cs) { out.set(c, o); o += c.length; } return out; };
  const out = chunks.map(join);
  return split ? out : out[0];
}
// toca 'f32' e salva 'chans' (ou o proprio f32) como WAV na Area de Trabalho
async function finishRecording(btn, label, f32, fileName, chans = f32) {
  const ctx = audioCtx();
  const buf = ctx.createBuffer(1, f32.length, ctx.sampleRate); buf.copyToChannel(f32, 0);
  const s = ctx.createBufferSource(); s.buffer = buf; s.connect(ctx.destination);
  btn.innerHTML = '<i class="ph-bold ph-speaker-high"></i> Tocando a gravação...';
  s.start();
  const stamp = new Date().toLocaleString("pt-BR").replace(/[/:]/g, "-").replace(",", "");
  const saved = await window.lobbyDesktop?.saveWav?.(fileName + " " + stamp, wavBytes(chans, ctx.sampleRate)).catch(() => null);
  if (saved) toast("Gravação salva na Área de Trabalho (" + saved.split(/[\\/]/).pop() + ").");
  s.onended = () => { btn.disabled = false; btn.innerHTML = label; };
}
$("#aRecord").onclick = async () => {
  const b = $("#aRecord"), label = b.innerHTML;
  const ok = await Mic.start();
  if (!ok) { Mic.stop(); return LobbyUI.alert("Não foi possível acessar o microfone. Verifique se ele está conectado e se o Lobby tem permissão para usá-lo."); }
  b.disabled = true;
  b.innerHTML = '<i class="ph-fill ph-record"></i> Gravando... fale normalmente';
  // arquivo em estereo: esquerda = microfone direto (antes de qualquer filtro), direita = o que vai para os amigos.
  // assim da para ver se um corte vem do microfone/Windows ou do caminho do Lobby
  const [rawCh, outCh] = await recordStreams([Mic.raw, Mic.out], 8000, true);
  Mic.stop();
  finishRecording(b, label, outCh, "Lobby teste - minha voz", [rawCh, outCh]);
};
$("#aRecordIn").onclick = async () => {
  const b = $("#aRecordIn"), label = b.innerHTML;
  const streams = [...V.peers.values()].map((p) => p.audioEl?.srcObject).filter(Boolean);
  if (!V.channel || !streams.length) return LobbyUI.alert("Entre em uma chamada com alguém falando e clique novamente: a gravação registra as vozes como chegam para você.");
  b.disabled = true;
  b.innerHTML = '<i class="ph-fill ph-record"></i> Gravando o que chega...';
  const f32 = await recordStreams(streams, 8000);
  finishRecording(b, label, f32, "Lobby teste - o que eu ouço");
};
$("#aSfxOn").onchange = (e) => { saveAudio({ sfxOn: e.target.checked }); renderVoicePane(); if (e.target.checked) Sfx.play("userJoin"); };
$("#aSfxVol").oninput = (e) => { saveAudio({ sfxVol: Number(e.target.value) }); $("#aSfxVolV").textContent = e.target.value + "%"; };
$("#aSfxVol").onchange = () => Sfx.play("message");
$("#aSbOn").onchange = (e) => saveAudio({ sbOn: e.target.checked });
$("#aVoiceMem").onchange = (e) => { saveAudio({ voiceHideMembers: e.target.checked }); V.memPeek = false; applyVoiceMembers(); };
$("#aSbVol").oninput = (e) => { saveAudio({ sbVol: Number(e.target.value) }); $("#aSbVolV").textContent = e.target.value + "%"; sbRelevel(); };
$("#aSfxStyle").onchange = async (e) => { saveAudio({ sfxStyle: e.target.value }); await Sfx.loadFiles(); Sfx.play("userJoin"); };
$("#aSfxTest").onclick = async () => {
  for (const n of ["message", "join", "userJoin", "mute", "unmute", "streamStart", "userLeave", "leave"]) { Sfx.play(n); await new Promise((r) => setTimeout(r, 520)); }
};
document.querySelectorAll('input[name="aMode"]').forEach((r) => (r.onchange = () => { saveAudio({ mode: r.value }); renderVoicePane(); }));
$("#aAuto").onchange = (e) => { saveAudio({ autoSens: e.target.checked }); renderVoicePane(); };
$("#aSens").oninput = (e) => saveAudio({ sens: Number(e.target.value) });
$("#aPttDelay").oninput = (e) => { saveAudio({ pttDelay: Number(e.target.value) }); $("#aPttDelayV").textContent = e.target.value + " ms"; };
// perfil de entrada: dois prontos + personalizado (que mostra os controles finos)
const VOICE_PRESETS = { isolamento: { noiseMode: "ia", noise: true, echo: true, agc: true }, estudio: { noiseMode: "off", noise: false, echo: false, agc: false } };
function voicePresetOf(c) {
  if (c.perfilVoz === "personalizado") return "personalizado";
  for (const [k, v] of Object.entries(VOICE_PRESETS)) if (noiseMode(c) === v.noiseMode && !!c.echo === v.echo && !!c.agc === v.agc) return k;
  return "personalizado";
}
function renderVoicePreset() {
  const box = $("#aVoicePreset");
  if (!box) return;
  const cur = voicePresetOf(audioCfg());
  box.querySelectorAll("input").forEach((i) => (i.checked = i.value === cur));
  document.querySelectorAll(".vp-fine").forEach((r) => (r.hidden = cur !== "personalizado"));
}
document.querySelectorAll("#aVoicePreset input").forEach((i) => (i.onchange = () => {
  const v = VOICE_PRESETS[i.value];
  saveAudio(v ? { ...v, perfilVoz: i.value } : { perfilVoz: "personalizado" });
  const c = audioCfg();
  $("#aNoiseMode").value = noiseMode(c); $("#aEcho").checked = c.echo; $("#aAgc").checked = c.agc;
  renderVoicePreset();
  if (v) reopenMic();
}));
$("#aNoiseMode").onchange = (e) => { saveAudio({ noiseMode: e.target.value, noise: e.target.value !== "off" }); reopenMic(); };
for (const [id, key] of [["#aEcho", "echo"], ["#aAgc", "agc"]]) {
  $(id).onchange = (e) => { saveAudio({ [key]: e.target.checked }); reopenMic(); };
}
$("#aPttKey").onclick = () => {
  Settings.recordingKey = true;
  renderVoicePane();
  const grab = (e) => {
    e.preventDefault();
    e.stopPropagation();
    window.removeEventListener("keydown", grab, true);
    Settings.recordingKey = false;
    if (e.code !== "Escape") saveAudio({ pttKey: e.code });
    renderVoicePane();
  };
  window.addEventListener("keydown", grab, true);
};


// ---------- convite e app de PC ----------
async function setupInvite() {
  let link = null, codigo = null, fixo = false;
  try { const c = await (await fetch("/auth/config")).json(); link = c.convite; codigo = c.codigo; fixo = !!c.fixo; } catch {}
  // servidor na VPS: o endereco nao muda mais, entao o link basta e o atalho perde o sentido
  if (fixo && link) {
    $("#invLinkLabel").textContent = "No navegador (endereço fixo, pode salvar nos favoritos)";
    $("#invShortcutBox").hidden = true;
  }
  if (!link && location.hostname.endsWith("trycloudflare.com")) link = location.origin;
  const b = $("#inviteBtn");
  b.hidden = !codigo;
  b.title = "Convidar / atalho do navegador";
  b.onclick = () => {
    $("#invCode").textContent = codigo;
    $("#invLink").textContent = link || "";
    $("#invLinkBox").hidden = !link;
    $("#inviteDialog").showModal();
  };
  $("#inviteDialog").onclose = async () => {
    if ($("#inviteDialog").returnValue !== "copy") return;
    const text = `Você foi convidado para um servidor no Lobby.\nNo app Lobby, cole o código: ${codigo}` + (link ? `\nNo navegador: ${link}` : "");
    try { await navigator.clipboard.writeText(text); toast(authCfg.senha ? "Convite copiado. Envie a senha junto." : "Convite copiado."); }
    catch { LobbyUI.prompt("Copie o convite:", text.replace(/\n/g, " · "), { readOnly: true }); }
  };
  if (window.lobbyDesktop) {
    $("#exitBtn").hidden = false;
    $("#exitBtn").onclick = () => { leaveVoice(); window.lobbyDesktop.voltar(); };
  }
}
function toast(text) {
  const t = el("div", "toast", text);
  document.body.append(t);
  // camada de cima do navegador: aparece na frente das Configuracoes e das outras janelas
  try { t.popover = "manual"; t.showPopover(); } catch {}
  setTimeout(() => t.remove(), 2600);
}

// ---------- menus (celular) ----------
const app = $("#app");
$("#menuBtn").onclick = () => app.classList.toggle("show-side");
$("#membersBtn").onclick = () => {
  if (matchMedia("(max-width: 860px)").matches) app.classList.toggle("show-members");
  else if (voiceHidesMembers()) {
    // sala de voz com a lista escondida pela opcao: o botao mostra/esconde so nesta visita
    if (app.classList.contains("no-members")) { app.classList.remove("no-members"); V.memPeek = true; }
    else V.memPeek = !V.memPeek;
    applyVoiceMembers();
  } else app.classList.toggle("no-members");
};
// Configuracoes > Voz e video > "Esconder a lista de membros": na sala de voz a coluna da direita some
function voiceHidesMembers() { return !$("#voiceView").hidden && !!audioCfg().voiceHideMembers; }
V.memPeek = false;
function applyVoiceMembers() {
  const on = voiceHidesMembers() && !V.memPeek;
  if (app.classList.contains("voice-nomem") === on) return;
  app.classList.toggle("voice-nomem", on);
  dispatchEvent(new Event("resize")); // as larguras das colunas se ajeitam
}
$("#scrim").onclick = closeDrawers;
function closeDrawers() { app.classList.remove("show-side", "show-members"); }

// ---------- sons ----------
function audioCtx() {
  if (!V.audioCtx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    try { V.audioCtx = new AC({ sampleRate: 48000, latencyHint: "interactive" }); } catch { V.audioCtx = new AC(); }
  }
  if (V.audioCtx.state === "suspended") V.audioCtx.resume();
  return V.audioCtx;
}
// motor de audio SO do microfone (01-12-2026): a voz do Heck saia a ~70% da velocidade real (35 pacotes/s, 0% de perda).
// O microfone rodava no motor acima, que segue o relogio da saida de som escolhida (fone/caixa): se o relogio dela
// atrasa ou trava, a voz enviada atrasa junto. Este motor nao toca em nenhum aparelho ({type:"none"}): anda no
// relogio do sistema, em tempo real, seja qual for o fone/caixa. Nunca recebe o setSinkId da saida escolhida.
function micCtx() {
  if (!Mic.ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    try { Mic.ctx = new AC({ sampleRate: 48000, latencyHint: "interactive", sinkId: { type: "none" } }); }
    catch { try { Mic.ctx = new AC({ sampleRate: 48000, latencyHint: "interactive" }); } catch { Mic.ctx = new AC(); } }
    // navegador que aceita a opcao mas ignora: tenta pelo metodo
    if (typeof Mic.ctx.sinkId !== "object" && Mic.ctx.setSinkId) Mic.ctx.setSinkId({ type: "none" }).catch(() => {});
  }
  if (Mic.ctx.state === "suspended") Mic.ctx.resume();
  return Mic.ctx;
}
// Sons de interface do Lobby: sintetizados aqui mesmo (originais, estilo "plin" curto e redondo).
// Cada som e uma sequencia de notas: [frequencia Hz, quando comeca (s), duracao (s), volume relativo]
const SFX = {
  message:     [[1046.5, 0, 0.11, 0.7], [1567.98, 0.055, 0.2, 0.55]],
  join:        [[523.25, 0, 0.16, 0.8], [659.25, 0.075, 0.16, 0.8], [783.99, 0.15, 0.3, 0.9]],
  leave:       [[783.99, 0, 0.16, 0.8], [659.25, 0.075, 0.16, 0.8], [523.25, 0.15, 0.3, 0.8]],
  userJoin:    [[659.25, 0, 0.12, 0.6], [987.77, 0.07, 0.22, 0.6]],
  userLeave:   [[987.77, 0, 0.12, 0.5], [659.25, 0.07, 0.22, 0.5]],
  mute:        [[880, 0, 0.07, 0.6], [587.33, 0.05, 0.14, 0.6]],
  unmute:      [[587.33, 0, 0.07, 0.6], [880, 0.05, 0.14, 0.6]],
  deafen:      [[523.25, 0, 0.09, 0.7], [349.23, 0.07, 0.2, 0.7]],
  undeafen:    [[349.23, 0, 0.09, 0.7], [523.25, 0.07, 0.2, 0.7]],
  streamStart: [[783.99, 0, 0.1, 0.5], [1046.5, 0.05, 0.1, 0.5], [1318.51, 0.1, 0.1, 0.5], [1567.98, 0.15, 0.3, 0.55]],
  streamStop:  [[1567.98, 0, 0.1, 0.45], [1174.66, 0.06, 0.1, 0.45], [783.99, 0.12, 0.26, 0.5]],
  pttOn:       [[1318.51, 0, 0.04, 0.4]],
  pttOff:      [[987.77, 0, 0.04, 0.35]],
};
SFX.moved = SFX.join;
// estilo "Discord": arquivos de public/sounds (do repositorio lefuturiste/discord-sounds; uso pessoal entre amigos)
// os momentos sem arquivo (tela, aperte-para-falar) usam os sons sintetizados acima
const SFX_FILES = {
  message: "new-message", join: "incoming-user", leave: "deconnected", userJoin: "incoming-user", userLeave: "user-leave",
  mute: "muted", unmute: "non-muted", deafen: "deaf", undeafen: "non-deaf", moved: "user-moved",
};
// pacotes de sons em arquivo: pasta em public/sounds + qual arquivo toca em cada momento
// "Switch2 Sound": sons do menu do Nintendo Switch (repositorio TOM-BadEN/Nintendo-Switch-Sounds-Effect; uso pessoal entre amigos)
const SFX_PACKS = {
  discord: { dir: "", map: SFX_FILES },
  switch2: { dir: "switch2/", map: {
    message: "SeNewsBookmark",
    // entrar sobe, sair desce (mesmo motivo de 2 notas); quando e outra pessoa, versao mais curta e baixa
    join: "SwJoin", leave: "SwLeave", userJoin: "SwUserJoin", userLeave: "SwUserLeave", mute: "SeCheckboxOff", unmute: "SeCheckboxOn", deafen: "SeVgcCard_Status_Invisible",
    undeafen: "SeVgcCard_Status_Visible", moved: "SeIconMove", streamStart: "SeStartVgc", streamStop: "SeVgc_Deleted",
    pttOn: "SeGameIconFocus", pttOff: "SeSliderRelease",
  } },
};
const sfxPack = () => SFX_PACKS[audioCfg().sfxStyle || "discord"] || null;
const sfxBuffers = {};
const sfxLoading = {};
const Sfx = {
  loadFiles() {
    const key = audioCfg().sfxStyle || "discord";
    const pack = SFX_PACKS[key];
    if (!pack) return Promise.resolve();
    sfxLoading[key] ||= Promise.all([...new Set(Object.values(pack.map))].map(async (f) => {
      const id = pack.dir + f;
      try {
        const r = await fetch(`/sounds/${id}.mp3`);
        if (!r.ok) return; // servidor de versao antiga: fica com os sons sintetizados
        sfxBuffers[id] = await audioCtx().decodeAudioData(await r.arrayBuffer());
      } catch {}
    }));
    return sfxLoading[key];
  },
  // ctx/dest opcionais: o teste automatico renderiza num OfflineAudioContext para medir o volume
  play(name, ctxIn, destIn) {
    const notes = SFX[name];
    const c = audioCfg();
    if (!notes || c.sfxOn === false) return;
    // ensurdecido: so os sons de ligar/desligar o proprio audio tocam
    if (V.deaf && name !== "deafen" && name !== "undeafen") return;
    const pack = sfxPack();
    const file = pack?.map[name] ? pack.dir + pack.map[name] : null;
    if (file && sfxBuffers[file]) {
      try {
        const ctx = ctxIn || audioCtx();
        const src = ctx.createBufferSource();
        const g = ctx.createGain();
        src.buffer = sfxBuffers[file];
        g.gain.value = 0.62 * ((c.sfxVol ?? 60) / 100); // arquivos vem com pico em -6 dB: fica no mesmo nivel dos sintetizados
        src.connect(g).connect(destIn || ctx.destination);
        src.start();
      } catch {}
      return;
    }
    if (file) this.loadFiles(); // ainda carregando: toca o sintetizado desta vez
    try {
      const ctx = ctxIn || audioCtx();
      const master = ctx.createGain();
      master.gain.value = 0.36 * ((c.sfxVol ?? 60) / 100);
      master.connect(destIn || ctx.destination);
      const t0 = ctx.currentTime + 0.01;
      for (const [f, at, dur, vol] of notes) {
        // tom de "sininho": seno + um pouco do harmonico, ataque rapido e cauda suave
        for (const [mult, type, amt] of [[1, "sine", 1], [2, "triangle", 0.18], [3.01, "sine", 0.06]]) {
          const o = ctx.createOscillator(), g = ctx.createGain();
          o.type = type;
          o.frequency.value = f * mult;
          const s = t0 + at;
          g.gain.setValueAtTime(0.0001, s);
          g.gain.exponentialRampToValueAtTime(vol * amt, s + 0.006);
          g.gain.exponentialRampToValueAtTime(0.0001, s + dur);
          o.connect(g).connect(master);
          o.start(s);
          o.stop(s + dur + 0.02);
        }
      }
      setTimeout(() => master.disconnect(), 1500);
    } catch {}
  },
};

// =====================================================================
// VOZ, VIDEO E TELA (WebRTC em malha: cada pessoa conecta direto nas outras)
// =====================================================================
const ICE = { iceServers: [{ urls: ["stun:stun.l.google.com:19302", "stun:stun1.l.google.com:19302", "stun:stun.cloudflare.com:3478"] }] };

// tela de carregamento enquanto entra na sala; some com fade quando a conexao fecha
let loadingShownAt = 0, loadingTimer = null;
function showVoiceLoading(channelId) {
  const box = $("#voiceLoading");
  const c = S.channels.find((x) => x.id === channelId);
  const people = (S.voice[channelId] || []).filter((u) => u.id !== S.me?.id);
  $("#voiceLoadingName").textContent = c ? c.name : "";
  $("#voiceLoadingText").textContent = people.length ? "Entrando na sala…" : "Entrando na sala… ninguém aqui ainda";
  const who = $("#voiceLoadingWho");
  who.innerHTML = "";
  for (const u of people.slice(0, 6)) who.append(avatarEl(u));
  clearTimeout(loadingTimer);
  box.classList.remove("out");
  box.hidden = false;
  loadingShownAt = performance.now();
  // seguranca: se o servidor nao responder, nao deixa a tela presa
  loadingTimer = setTimeout(hideVoiceLoading, 12000);
}
function hideVoiceLoading(now = false) {
  const box = $("#voiceLoading");
  clearTimeout(loadingTimer);
  if (box.hidden) return;
  if (now) { box.hidden = true; box.classList.remove("out"); return; }
  // fica pelo menos 700 ms na tela para nao piscar, depois esmaece
  const wait = Math.max(0, 700 - (performance.now() - loadingShownAt));
  loadingTimer = setTimeout(() => {
    box.classList.add("out");
    loadingTimer = setTimeout(() => { box.hidden = true; box.classList.remove("out"); }, 470);
  }, wait);
}

async function joinVoice(channelId) {
  if (V.channel === channelId) return;
  window.lobbyDesktop?.voiceJoined?.();
  const moving = !!V.channel;
  showVoiceLoading(channelId);
  if (moving) { S.socket.emit("voice-leave"); cleanupVoice(false); }
  audioCtx();
  const ok = await Mic.start();
  V.mic = ok ? Mic.out : null;
  if (!ok) { Mic.stop(); LobbyUI.alert("Sem acesso ao microfone. Você vai entrar só ouvindo (libere o microfone nas configurações do aparelho)."); }
  // microfone e fone ficam como a pessoa deixou (no servidor ou no painel da tela inicial)
  V.micOn = !!V.mic && !audioCfg().micMudo;
  if (V.mic) V.mic.getAudioTracks()[0].enabled = V.micOn;
  if (audioCfg().surdo) setDeaf(true);
  applyOutputAll();
  V.channel = channelId;
  S.socket.emit("voice-join", channelId, async ({ peers, erro, sfu } = {}) => {
    if (erro) { V.channel = null; cleanupVoice(false); hideVoiceLoading(); renderVoiceView(); return LobbyUI.alert(erro, "Sala cheia"); }
    if (sfu) {
      // servidor com servidor de midia: todo mundo conversa por ele (nada de conexao direta)
      try { await Sfu.connect(sfu); }
      catch (e) {
        console.warn("servidor de midia", e);
        diag("sfu-falhou", { erro: String(e?.message || e).slice(0, 70) });
        S.socket.emit("voice-leave"); cleanupVoice(false); hideVoiceLoading();
        return LobbyUI.alert("Não foi possível conectar à voz do servidor. Tente entrar novamente em alguns segundos.", "Voz");
      }
    } else for (const id of peers) createPeer(id, true);
    sendMediaState();
    Sfx.play(moving ? "moved" : "join");
    window.KittyMusic?.sync();
    renderVoiceView();
    hideVoiceLoading();
  });
  renderVoiceView();
}

function leaveVoice() {
  if (Draw.on) setDrawing(false);
  Draw.strokes.clear(); Draw.mine = []; Draw.loadedKey = null;
  if (V.liveMode !== "normal") setLiveMode("normal", true);
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  if (!V.channel) return;
  S.socket.emit("voice-leave");
  cleanupVoice(true);
}

function cleanupVoice(sound) {
  setTimeout(() => window.KittyMusic?.sync(), 0);
  Sfu.disconnect();
  for (const id of [...V.peers.keys()]) closePeer(id);
  if (V.mic) Mic.stop();
  if (V.screen) { window.lobbyDesktop?.overlayStop?.(); overlayUp = false; }
  for (const s of [V.cam, V.screen]) s?.getTracks().forEach((t) => t.stop());
  // sair da call transmitindo: desliga tambem o som do computador (o capturador ficava rodando)
  stopScreenAudio();
  CardMonitor.stop();
  V.mic = V.cam = V.screen = null;
  V.screenSrc = null;
  V.ownPreview = false;
  V.levels.clear();
  V.scrLevels.clear();
  try { V.txTap?.src.disconnect(); } catch {}
  V.txTap = null;
  V.channel = null;
  if (sound) { Sfx.play("leave"); hideVoiceLoading(true); }
  renderVoiceView();
  renderMediaButtons();
}

// Opus da VOZ igual ao Discord: mono, 64 kbps, com correcao de perdas (pacote perdido e refeito pelo seguinte).
// Antes ia em 128 kbps estereo para cada pessoa da call: o dobro de envio sem ganho para um microfone mono,
// e mais pacotes perdidos quando a internet aperta (voz picotando).
// O som do jogo/transmissao (outra faixa de audio) continua estereo 128 kbps.
// O video ja comeca numa taxa boa (sem isso a tela fica borrada nos primeiros segundos)
const VOICE_KBPS = 64;
function tuneSdp(sdp) {
  let audioIdx = 0;
  // cada bloco "m=" e uma faixa; a primeira de audio e sempre a voz (criada antes de tudo em createPeer)
  return sdp.split(/(?=^m=)/m).map((sec) => {
    const isAudio = sec.startsWith("m=audio");
    const voice = isAudio && audioIdx++ === 0;
    const codec = {};
    for (const m of sec.matchAll(/^a=rtpmap:(\d+) ([\w-]+)\//gm)) codec[m[1]] = m[2].toUpperCase();
    return sec.replace(/^a=fmtp:(\d+) ([^\r\n]*)(\r?)$/gm, (line, pt, params, cr) => {
      const c = codec[pt];
      let add = null;
      if (c === "OPUS") add = voice ? { stereo: 0, "sprop-stereo": 0, maxaveragebitrate: VOICE_KBPS * 1000, useinbandfec: 1 }
        : { stereo: 1, "sprop-stereo": 1, maxaveragebitrate: 128000, useinbandfec: 1 };
      else if (/^(VP8|VP9|H264|AV1)$/.test(c)) add = { "x-google-start-bitrate": 2500, "x-google-min-bitrate": 600 };
      if (!add) return line;
      const kv = new Map(params.split(";").filter(Boolean).map((p) => p.split("=")));
      for (const [k, v] of Object.entries(add)) kv.set(k, String(v));
      return `a=fmtp:${pt} ` + [...kv].map(([k, v]) => (v === undefined ? k : `${k}=${v}`)).join(";") + cr;
    });
  }).join("");
}
async function setLocalTuned(pc) {
  const d = pc.signalingState === "have-remote-offer" ? await pc.createAnswer() : await pc.createOffer();
  await pc.setLocalDescription({ type: d.type, sdp: tuneSdp(d.sdp) });
}
function preferRed(tx) {
  try {
    const all = RTCRtpReceiver.getCapabilities("audio").codecs;
    const red = all.filter((c) => /\/red$/i.test(c.mimeType));
    if (red.length) tx.setCodecPreferences([...red, ...all.filter((c) => !/\/red$/i.test(c.mimeType))]);
  } catch (e) { console.warn("voz redundante", e); }
}
function boostAudioSender(sender, kbps) {
  try { const p = sender.getParameters(); if (!p.encodings?.length) p.encodings = [{}]; p.encodings[0].maxBitrate = kbps * 1000; p.encodings[0].priority = "high"; sender.setParameters(p).catch(() => {}); } catch {}
}

function createPeer(id, initiator) {
  const pc = new RTCPeerConnection(ICE);
  const peer = { id, pc, polite: S.me.id > id, makingOffer: false, ignoreOffer: false, senders: {}, streams: new Map(),
    audioEl: new Audio(), videoAttached: false };
  peer.audioEl.autoplay = true;
  V.peers.set(id, peer);
  applyOutput(peer);

  pc.onicecandidate = ({ candidate }) => candidate && S.socket.emit("signal", { to: id, data: { candidate } });
  pc.onnegotiationneeded = async () => {
    try {
      peer.makingOffer = true;
      await setLocalTuned(pc);
      S.socket.emit("signal", { to: id, data: { description: pc.localDescription } });
    } catch (e) { console.warn(e); } finally { peer.makingOffer = false; }
  };
  pc.ontrack = ({ track, streams, receiver }) => {
    // audio que vem junto da transmissao (som do jogo da placa de captura): toca separado da voz
    if (track.kind === "audio" && streams.length) return onRemoteGameAudio(peer, track);
    if (track.kind === "audio") return onRemoteVoice(peer, track, receiver);
    onRemoteVideo(peer, track, streams[0] || new MediaStream([track]));
  };
  pc.onconnectionstatechange = () => {
    if (pc.connectionState === "failed") pc.restartIce();
  };

  if (initiator) {
    const tx = pc.addTransceiver("audio", { direction: "sendrecv" });
    preferRed(tx);
    const t = V.mic?.getAudioTracks()[0];
    if (t) tx.sender.replaceTrack(t);
    boostAudioSender(tx.sender, VOICE_KBPS);
    attachVideo(peer);
  }
  return peer;
}

// ---------- o que chega de cada pessoa (igual na conexao direta e no servidor de midia) ----------
function onRemoteGameAudio(peer, track) {
  const id = peer.id;
  peer.gameAudioEl ||= Object.assign(new Audio(), { autoplay: true });
  peer.gameAudioEl.srcObject = new MediaStream([track]);
  // o elemento so "puxa" o audio (mudo); quem toca e o motor de audio, com volume proprio da transmissao (ate 200%)
  peer.gameAudioEl.muted = true;
  try {
    const ctx = audioCtx();
    if (peer.gameNodes) { try { peer.gameNodes.src.disconnect(); } catch {} }
    const src = ctx.createMediaStreamSource(peer.gameAudioEl.srcObject);
    const gain = ctx.createGain();
    const lim = ctx.createDynamicsCompressor();
    lim.threshold.value = -2; lim.knee.value = 0; lim.ratio.value = 20; lim.attack.value = 0.002; lim.release.value = 0.12;
    src.connect(gain).connect(lim).connect(ctx.destination);
    peer.gameNodes = { src, gain, lim };
  } catch (e) { console.warn("som da transmissao", e); peer.gameAudioEl.muted = false; }
  applyOutput(peer);
  peer.gameAudioEl.play().catch(() => {});
  track.onended = () => endRemoteGameAudio(peer);
  watchLevel(id, peer.gameAudioEl.srcObject, V.scrLevels);
  rxReport(peer, track);
  renderStage(); // o quadro da transmissao ganha o indicador de som
}
function endRemoteGameAudio(peer) {
  if (peer.gameAudioEl) peer.gameAudioEl.srcObject = null;
  try { peer.gameNodes?.src.disconnect(); } catch {}
  peer.gameNodes = null;
  V.scrLevels.delete(peer.id);
  renderStage();
}
function onRemoteVoice(peer, track, receiver) {
  // pequeno colchao contra rede instavel: menos voz "robotica" quando chegam pacotes atrasados
  try { if (receiver && "jitterBufferTarget" in receiver) receiver.jitterBufferTarget = 80; } catch {}
  const ms = new MediaStream([track]);
  peer.audioEl.srcObject = ms;
  applyOutput(peer); // volume da pessoa (pode passar de 100%)
  peer.audioEl.play().catch(() => {});
  watchLevel(peer.id, ms);
}
function onRemoteVideo(peer, track, stream, key = stream.id) {
  peer.streams.set(key, stream);
  stream.onremovetrack = () => { if (!stream.getTracks().length) peer.streams.delete(key); renderStage(); };
  track.onunmute = renderStage;
  setTimeout(renderStage, 0); // quem entra depois da live comecar: o video ja chega rodando, sem "unmute"
  renderStage();
}

// ---------- H.264 High pela placa de video (01-12-2026) ----------
// O WebRTC pede H.264 "Baseline", que as placas (NVIDIA/AMD/Intel) nao codificam: a live ia pelo processador
// (OpenH264) e travava com jogo aberto. Quando este PC tem codificador High pela placa (Electron 45+ mostra o
// perfil 64xxxx), ele vai primeiro na lista do video que sai. Medido com a CPU 100% ocupada: 1080p 57 FPS + 720p 30 FPS
// na NVIDIA, contra 9-30 FPS no processador. Sem perfil High na lista: nada muda. Electron 33 (exe antigo) tambem lista
// um High mas continua no OpenH264 do mesmo jeito (testado: transmite e assiste normal, tambem misturando 33 e 45).
const H264High = (() => {
  try {
    const caps = RTCRtpSender.getCapabilities?.("video")?.codecs || [];
    const isH = (c) => c.mimeType.toLowerCase() === "video/h264";
    const high = (c) => /profile-level-id=64/i.test(c.sdpFmtpLine || "");
    if (!caps.some((c) => isH(c) && high(c))) return { on: false };
    const order = (list) => { const h = list.filter(isH); if (!h.length) return list; h.sort((a, b) => high(b) - high(a)); return isH(list[0]) ? [...h, ...list.filter((c) => !isH(c))] : list; };
    const T = RTCRtpTransceiver.prototype, setPrefs = T.setCodecPreferences;
    // o LiveKit pode reordenar depois: o H.264 High continua na frente dentro do H.264
    T.setCodecPreferences = function (codecs) { return setPrefs.call(this, order([...codecs])); };
    const P = RTCPeerConnection.prototype, add = P.addTransceiver;
    P.addTransceiver = function (t, init) {
      const tr = add.call(this, t, init);
      const kind = typeof t === "string" ? t : t?.kind;
      if (kind === "video" && init?.direction !== "recvonly") { try { setPrefs.call(tr, order([...caps.filter(isH), ...caps.filter((c) => !isH(c))])); } catch {} }
      return tr;
    };
    return { on: true };
  } catch (e) { console.warn("H.264 High", e); return { on: false }; }
})();

// ---------- servidor de midia (LiveKit, no servidor do VPS) ----------
// Quem fala ou transmite manda UMA vez para o servidor, que repassa para todos (como no Discord).
// O microfone com IA, o som do jogo, a placa e a tela continuam os mesmos: so muda o caminho.
// Cada pessoa do LiveKit tem a "identidade" = id da conexao no Lobby, entao os quadros e volumes sao os mesmos de sempre.
const Sfu = {
  room: null, pubs: {}, lib: null, connecting: null, subs: new Map(), // subs: id da faixa de video -> { pub, track }
  on() { return !!this.room; },
  async load() {
    if (this.lib) return this.lib;
    await new Promise((ok, fail) => {
      const sc = document.createElement("script");
      sc.src = "/vendor/livekit/livekit-client.umd.js";
      sc.onload = ok; sc.onerror = () => fail(new Error("livekit-client"));
      document.head.append(sc);
    });
    return (this.lib = window.LivekitClient);
  },
  peer(id) {
    let p = V.peers.get(id);
    if (!p) {
      p = { id, sfu: true, pc: null, senders: {}, streams: new Map(), audioEl: new Audio(), videoAttached: true };
      p.audioEl.autoplay = true;
      V.peers.set(id, p);
      applyOutput(p);
    }
    return p;
  },
  async connect({ url, token }) {
    const L = await this.load();
    // sem "adaptive stream": os videos sao mostrados pelo proprio Lobby (o LiveKit acharia que ninguem esta vendo)
    const room = new L.Room({ adaptiveStream: false, dynacast: false, webAudioMix: false, disconnectOnPageLeave: true });
    const E = L.RoomEvent, S = L.Track.Source;
    room.on(E.TrackSubscribed, (track, pub, part) => {
      const peer = this.peer(part.identity), mst = track.mediaStreamTrack;
      if (pub.source === S.Microphone) return onRemoteVoice(peer, mst, track.receiver);
      if ((pub.source === S.ScreenShare || pub.source === S.ScreenShareAudio) && V.unwatched.has(part.identity + ":screen")) { try { pub.setEnabled(false); } catch {} }
      if (pub.source === S.ScreenShareAudio) return onRemoteGameAudio(peer, mst);
      if (track.kind === "video") { this.subs.set(mst.id, { pub, track, low: 0, ok: 0, q: "alta", logAt: 0 }); onRemoteVideo(peer, mst, new MediaStream([mst]), pub.trackName || pub.trackSid); }
    });
    room.on(E.TrackUnsubscribed, (track, pub, part) => {
      const peer = V.peers.get(part.identity);
      if (!peer) return;
      if (pub.source === S.Microphone) { peer.audioEl.srcObject = null; V.levels.delete(peer.id); }
      else if (pub.source === S.ScreenShareAudio) endRemoteGameAudio(peer);
      else { this.subs.delete(track.mediaStreamTrack?.id); peer.streams.delete(pub.trackName || pub.trackSid); renderStage(); }
    });
    room.on(E.ParticipantConnected, (part) => { this.peer(part.identity); renderStage(); });
    room.on(E.ParticipantDisconnected, (part) => { closePeer(part.identity); renderStage(); });
    room.on(E.Disconnected, (reason) => {
      if (this.room !== room) return;
      diag("sfu-caiu", { motivo: String(reason ?? "?") });
      this.room = null; this.pubs = {};
      // caiu sem a pessoa sair: entra de novo na mesma sala
      if (V.channel) { const ch = V.channel; cleanupVoice(false); joinVoice(ch); }
    });
    this.room = room;
    await room.connect(url, token, { autoSubscribe: true });
    for (const part of room.remoteParticipants.values()) this.peer(part.identity);
    await this.sync();
    diag("sfu-entrou", { pessoas: room.remoteParticipants.size });
  },
  disconnect() {
    const r = this.room;
    this.room = null; this.pubs = {}; this.subs.clear();
    // false: NAO parar as faixas locais. O microfone (Mic.dest) e reaproveitado na proxima entrada;
    // com o padrao do LiveKit (parar tudo) quem saia e voltava ficava mudo para os outros (01-12-2026)
    r?.disconnect(false).catch(() => {});
  },
  // deixa o que esta publicado igual ao que a pessoa tem ligado agora (microfone, camera, tela, som da tela)
  async sync() {
    const room = this.room;
    if (!room) return;
    const L = this.lib, S = L.Track.Source;
    const { res, fps } = shareCfg();
    const want = {
      mic: V.mic?.getAudioTracks()[0] || null,
      cam: V.cam?.getVideoTracks()[0] || null,
      screen: V.screen?.getVideoTracks()[0] || null,
      screenAudio: V.screen ? (V.screenAudioOut || V.screen.getAudioTracks()[0] || null) : null,
    };
    const opts = {
      mic: () => ({ source: S.Microphone, red: true, dtx: false, audioPreset: { maxBitrate: VOICE_KBPS * 1000 } }),
      cam: () => ({ source: S.Camera, name: V.cam.id, simulcast: false, videoCodec: "h264", backupCodec: false }),
      screen: () => ({
        // duas qualidades ao mesmo tempo (como no Discord): o servidor manda para cada pessoa a que a internet/PC dela aguenta
        source: S.ScreenShare, name: V.screen.id, simulcast: true,
        screenShareSimulcastLayers: [new L.VideoPreset(1280, 720, 2500 * 1000, Math.min(fps, 30))],
        videoCodec: "h264", backupCodec: false, // H.264 sempre: quase todo PC decodifica no chip de video (VP9 travava em PC mais fraco)
        screenShareEncoding: { maxBitrate: (SHARE_KBPS[res]?.[fps] || 4500) * 1000, maxFramerate: fps, priority: "high" },
        degradationPreference: "maintain-framerate", // sempre fluidez (ver SHARE_FLUIDO)
      }),
      screenAudio: () => ({ source: S.ScreenShareAudio, name: V.screen.id, red: false, dtx: false, forceStereo: true, audioPreset: { maxBitrate: 128000 } }),
    };
    for (const k of Object.keys(want)) {
      const cur = this.pubs[k], t = want[k];
      try {
        if (!t) { if (cur) { await room.localParticipant.unpublishTrack(cur.track, false); delete this.pubs[k]; } continue; }
        if (cur && cur.mst === t) continue;
        if (cur && cur.track.replaceTrack && cur.kind === t.kind) { await cur.track.replaceTrack(t, { userProvidedTrack: true }); cur.mst = t; }
        else {
          if (cur) await room.localParticipant.unpublishTrack(cur.track, false);
          const pub = await room.localParticipant.publishTrack(t, opts[k]());
          this.pubs[k] = { track: pub.track, mst: t, kind: t.kind };
        }
        if (k === "screen") { const snd = this.pubs.screen?.track?.sender; if (snd) tuneScreenSender(snd); }
      } catch (e) { console.warn("servidor de midia: " + k, e); diag("sfu-erro", { faixa: k, erro: String(e?.message || e).slice(0, 70) }); }
    }
  },
  screenSender() { return this.pubs.screen?.track?.sender || null; },
  // quem assiste: se o PC/internet nao acompanha (FPS baixo, travadas, quadros jogados fora), pede a versao 720p so para si
  // e volta sozinho para a maxima quando estabiliza (ver rxQualityStep)
  watchQuality(trackId, st, kbps, tile) {
    const s = this.subs.get(trackId);
    if (!s || !this.lib) return;
    const fps = st.framesPerSecond || 0, now = Date.now();
    const dropped = (st.framesDropped || 0) - (s.prevDropped ?? st.framesDropped ?? 0);
    const freezes = (st.freezeCount || 0) - (s.prevFreeze ?? st.freezeCount ?? 0);
    s.prevDropped = st.framesDropped || 0; s.prevFreeze = st.freezeCount || 0;
    // 02-12-2026: "quando passo o mouse em cima da live o FPS trava". Nao reproduz aqui (60 FPS com e sem o vidro
    // desfocado dos controles): registra o FPS antes e depois do mouse entrar/sair, para achar a causa no PC de quem ve
    const hover = !!tile?.matches?.(":hover");
    if (s.hover == null) s.hover = hover;
    if (hover !== s.hover) { s.hoverLog = { para: hover ? "entrou" : "saiu", antes: Math.round(s.lastFps ?? fps), jogAntes: s.lastDropped ?? 0, n: 0, fps: [], jog: 0, trav: 0 }; s.hover = hover; }
    else if (s.hoverLog && s.hoverLog.n < 3) {
      const h = s.hoverLog; h.n++; h.fps.push(Math.round(fps)); h.jog += dropped; h.trav += freezes;
      if (h.n === 3) diag("rx-hover", { mouse: h.para, fpsAntes: h.antes, fpsDepois: h.fps.join("/"), jogadosAntes: h.jogAntes, jogadosDepois: h.jog, travadas: h.trav, alt: st.frameHeight || 0, decodificador: st.decoderImplementation || "?" });
    }
    s.lastFps = fps; s.lastDropped = dropped;
    const step = rxQualityStep(s, { fps, dropped, freezes }, now);
    if (step) {
      try { s.pub.setVideoQuality(step === "LOW" ? this.lib.VideoQuality.LOW : this.lib.VideoQuality.HIGH); } catch {}
      toast(step === "LOW" ? "A transmissão estava travando. A qualidade foi reduzida para 720p só para você." : "A transmissão estabilizou. A qualidade máxima foi restaurada.");
      diag("rx-qualidade", { de: tile?.querySelector(".label span")?.textContent || "?", para: step === "LOW" ? "720p" : "maxima", fps: Math.round(fps), jogados: dropped, travadas: freezes, mbps: +(kbps / 1000).toFixed(1), decodificador: st.decoderImplementation || "?" });
    }
    if (now - s.logAt > 30000) {
      s.logAt = now;
      diag("rx-tela", { modo: "servidor", alt: st.frameHeight || 0, fps: Math.round(fps), mbps: +(kbps / 1000).toFixed(1), jogados: st.framesDropped || 0, travadas: st.freezeCount || 0, perdidos: st.packetsLost || 0, decodificador: st.decoderImplementation || "?", qualidade: s.q });
    }
  },
};

// qualidade da live para quem assiste (02-12-2026): um soluco de 6 s (alguem entrando na call) jogava a pessoa para 720p
// e ela ficava em 720p ate o fim da live, mesmo com tudo bom de novo (ro e Mahalik na live do Heck em 1080p).
// Agora: ignora os primeiros 10 s (e os 10 s depois de cada troca), so baixa com 10 s seguidos ruins, e volta para a
// maxima com 20 s seguidos bons, depois de esperar 1 min, 3 min, 10 min (cada vez que precisou baixar de novo).
// Na 4a vez que trava fica em 720p. Live a 15 FPS de proposito nao conta como "FPS baixo" (compara com o pico dela).
// Chamado a cada 2 s com o que chegou desde a ultima vez.
const RX_WARMUP_MS = 10000, RX_LOW_TICKS = 5, RX_GOOD_TICKS = 10, RX_BACK_MS = [60000, 180000, 600000], RX_FORGET_MS = 600000;
function rxQualityStep(s, { fps, dropped, freezes }, now) {
  if (s.since == null) s.since = now;
  if (now - s.since < RX_WARMUP_MS) { s.low = 0; s.good = 0; return null; }
  s.peak = Math.max(s.peak || 0, fps);
  const ruim = fps < Math.min(18, s.peak * 0.6) || dropped > 20 || freezes > 0;
  const bom = fps >= Math.min(24, s.peak * 0.8) && dropped <= 5 && freezes === 0;
  s.low = ruim ? (s.low || 0) + 1 : 0;
  s.good = bom ? (s.good || 0) + 1 : 0;
  if (s.q === "alta") {
    if (s.downs && now - s.since > RX_FORGET_MS) s.downs = 0; // ficou bem 10 min na maxima: esquece as travadas antigas
    if (s.low < RX_LOW_TICKS) return null;
    Object.assign(s, { q: "media", downs: (s.downs || 0) + 1, downAt: now, since: now, low: 0, good: 0 });
    return "LOW";
  }
  const wait = RX_BACK_MS[(s.downs || 1) - 1];
  if (wait == null || now - (s.downAt || 0) < wait || s.good < RX_GOOD_TICKS) return null;
  Object.assign(s, { q: "alta", since: now, low: 0, good: 0 });
  return "HIGH";
}

function attachVideo(peer) {
  if (peer.sfu) return;
  peer.videoAttached = true;
  const cam = V.cam?.getVideoTracks()[0];
  const scr = V.screen?.getVideoTracks()[0];
  if (cam && !peer.senders.cam) peer.senders.cam = peer.pc.addTrack(cam, V.cam);
  if (scr && !peer.senders.screen) {
    peer.senders.screen = peer.pc.addTrack(scr, V.screen);
    preferScreenCodec(peer.pc, peer.senders.screen);
    tuneScreenSender(peer.senders.screen);
  }
  // som do computador: o do capturador (sem o Lobby) ou, no plano B, o do navegador com corte durante as vozes
  let scrAudio = V.screenAudioOut || V.screen?.getAudioTracks()[0];
  if (scrAudio && !V.screenAudioOut && V.screenSrc !== "card") scrAudio = V.screenAudioOut = SysGate.wrap(scrAudio);
  if (scrAudio && !peer.senders.screenAudio) {
    const s = peer.senders.screenAudio = peer.pc.addTrack(scrAudio, V.screen);
    // som de jogo pede mais qualidade que voz
    boostAudioSender(s, 192);
  }
  if (peer.noWatch) applyWatchTo(peer);
}
// beta-ui item 2 "Parar de assistir": para quem nao esta assistindo a faixa da live fica vazia (nao gasta internet de ninguem)
function applyWatchTo(peer) {
  if (!V.screen) return;
  const vt = V.screen.getVideoTracks()[0] || null;
  const at = V.screenAudioOut || V.screen.getAudioTracks()[0] || null;
  if (peer.senders.screen) peer.senders.screen.replaceTrack(peer.noWatch ? null : vt).then(() => { if (!peer.noWatch) tuneScreenSender(peer.senders.screen); }).catch(() => {});
  if (peer.senders.screenAudio) peer.senders.screenAudio.replaceTrack(peer.noWatch ? null : at).catch(() => {});
}

// ---------- qualidade da transmissao de tela (como no Discord) ----------
const SHARE_RES = { "720": { w: 1280, h: 720, label: "720p" }, "1080": { w: 1920, h: 1080, label: "1080p" }, src: { w: 3840, h: 2160, label: "Original" } };
// taxa de dados por resolucao e FPS (kbps): mais FPS/resolucao = imagem mais nitida, mas pesa mais na internet
const SHARE_KBPS = { "720": { 15: 2000, 30: 3500, 60: 5000 }, "1080": { 15: 3500, 30: 6000, 60: 9000 }, src: { 15: 5000, 30: 9000, 60: 14000 } };
// H.264 usa a placa de video para codificar (mais nitido com menos CPU); VP9 e o plano B
function preferScreenCodec(pc, sender) {
  try {
    const tx = pc.getTransceivers().find((t) => t.sender === sender);
    // a lista tem que vir do RECEPTOR: com a do sender o Chrome 130 recusa (codec "H264" invalido),
    // o erro era engolido e a tela saia em VP8 na CPU (~1 nucleo inteiro por amigo assistindo)
    const caps = RTCRtpReceiver.getCapabilities?.("video")?.codecs;
    if (!tx?.setCodecPreferences || !caps) return;
    const fm = (c) => c.sdpFmtpLine || "";
    const h264 = (c) => (/profile-level-id=64/.test(fm(c)) ? 0 : /packetization-mode=1/.test(fm(c)) ? 1 : 2);
    // H.264 sempre primeiro: quase todo PC codifica e decodifica no chip de video (VP9 pesava em PC mais fraco)
    const rank = (c) => (/h264/i.test(c.mimeType) ? h264(c) : /vp9/i.test(c.mimeType) ? 3 : /av1/i.test(c.mimeType) ? 7 : /vp8/i.test(c.mimeType) ? 8 : 9);
    tx.setCodecPreferences([...caps].sort((a, b) => rank(a) - rank(b)));
  } catch (e) { console.warn("codec da tela", e); }
}
const shareCfg = () => ({ res: audioCfg().shareRes || "1080", fps: Number(audioCfg().shareFps || 30) });

function screenConstraints() {
  const { res, fps } = shareCfg();
  const r = SHARE_RES[res] || SHARE_RES["1080"];
  // placa de captura e "camera": pede o tamanho exato (so com max ela cai para 640x480)
  if (V.screenSrc === "card") return { width: { ideal: Math.min(r.w, 1920) }, height: { ideal: Math.min(r.h, 1080) }, frameRate: { ideal: fps } };
  return { width: { max: r.w }, height: { max: r.h }, frameRate: { ideal: fps, max: fps } };
}

// ---------- placa de captura (entra como "camera" no sistema, com o audio HDMI ao lado) ----------
async function listCaptureDevices() {
  let devs = [];
  try { devs = await navigator.mediaDevices.enumerateDevices(); } catch {}
  // sem permissao o sistema esconde os nomes: abre a camera um instante para liberar
  if (devs.some((d) => d.kind === "videoinput" && !d.label)) {
    try {
      const tmp = await navigator.mediaDevices.getUserMedia({ video: true });
      tmp.getTracks().forEach((t) => t.stop());
      devs = await navigator.mediaDevices.enumerateDevices();
    } catch {}
  }
  const real = (d) => d.deviceId && d.deviceId !== "default" && d.deviceId !== "communications";
  return { video: devs.filter((d) => d.kind === "videoinput" && real(d)), audio: devs.filter((d) => d.kind === "audioinput" && real(d)) };
}
const CARD_HINT = /capture|captura|elgato|avermedia|live gamer|hdmi|usb video|usb3|cam link|razer ripsaw|magewell|ezcap|uvc|game/i;
async function fillCaptureSelects() {
  const { video, audio } = await listCaptureDevices();
  const c = audioCfg();
  const vSel = $("#shareCard"), aSel = $("#shareCardAudio");
  vSel.innerHTML = ""; aSel.innerHTML = "";
  video.forEach((d, i) => { const o = el("option", null, d.label || `Dispositivo de vídeo ${i + 1}`); o.value = d.deviceId; o.dataset.group = d.groupId; vSel.append(o); });
  const none = el("option", null, "Sem áudio"); none.value = ""; aSel.append(none);
  audio.forEach((d, i) => { const o = el("option", null, d.label || `Entrada de áudio ${i + 1}`); o.value = d.deviceId; o.dataset.group = d.groupId; aSel.append(o); });
  const has = (sel, v) => v && [...sel.options].some((o) => o.value === v);
  vSel.value = has(vSel, c.cardId) ? c.cardId : (video.find((d) => CARD_HINT.test(d.label))?.deviceId || video[0]?.deviceId || "");
  const pickAudio = () => {
    const g = vSel.selectedOptions[0]?.dataset.group;
    const label = vSel.selectedOptions[0]?.textContent || "";
    // o audio da placa costuma ter o mesmo "grupo" (ou o mesmo nome) que o video
    const match = audio.find((d) => g && d.groupId === g) || audio.find((d) => label && d.label && d.label.split(/[ (]/)[0] === label.split(/[ (]/)[0]);
    aSel.value = match?.deviceId || "";
  };
  if (has(aSel, c.cardAudioId) && c.cardId === vSel.value) aSel.value = c.cardAudioId; else pickAudio();
  vSel.onchange = pickAudio;
  $("#shareCardHint").textContent = video.length
    ? "Ligue o console ou PC do jogo na entrada HDMI da placa. As pessoas ouvem o som do jogo junto com a imagem."
    : "Nenhuma placa encontrada. Conecte a placa no USB e abra esta janela de novo.";
  return video.length > 0;
}
function retuneScreenSenders() {
  for (const p of V.peers.values()) if (p.senders.screen) tuneScreenSender(p.senders.screen);
  const snd = Sfu.screenSender();
  if (snd) tuneScreenSender(snd);
}
async function tuneScreenSender(sender) {
  const { res, fps } = shareCfg();
  try {
    const p = sender.getParameters();
    if (!p.encodings?.length) p.encodings = [{}];
    // servidor de midia (simulcast): ha uma camada 720p + a principal. So a principal (a de maior resolucao) recebe
    // o ajuste; mexer na 720p a transformava em outra 1080p e o PC de quem transmite codificava duas (01-12-2026)
    let top = 0;
    p.encodings.forEach((e, i) => { if ((e.scaleResolutionDownBy || 1) < (p.encodings[top].scaleResolutionDownBy || 1)) top = i; });
    // escalas iguais (ainda nao preenchidas): o LiveKit ordena da menor para a maior, a principal e a ultima
    if (p.encodings.every((e) => (e.scaleResolutionDownBy || 1) === (p.encodings[0].scaleResolutionDownBy || 1))) top = p.encodings.length - 1;
    const enc = p.encodings[top];
    enc.maxBitrate = (SHARE_KBPS[res]?.[fps] || 4500) * 1000;
    enc.maxFramerate = fps;
    enc.scaleResolutionDownBy = 1;
    for (const e of p.encodings) e.priority = e.networkPriority = "high";
    // SHARE_FLUIDO (01-12-2026): sempre fluidez. Com "maintain-resolution" + "detail", quando o PC de quem transmite
    // fica sem folga (jogo aberto) o WebRTC mantinha a resolucao e derrubava os FPS (medido: 14 FPS com a CPU cheia,
    // 12 FPS na live do Heck). Com "maintain-framerate" + "motion" segura 30 FPS e so baixa a resolucao se precisar.
    p.degradationPreference = "maintain-framerate";
    await sender.setParameters(p);
  } catch (e) { console.warn("qualidade da tela", e); }
}
async function applyShareQuality() {
  const track = V.screen?.getVideoTracks()[0];
  if (!track) return;
  track.contentHint = "motion"; // SHARE_FLUIDO
  await track.applyConstraints(screenConstraints()).catch(() => {});
  retuneScreenSenders();
}

// "Jogar por aqui": o Lobby faz o papel do capture viewer, tocando o som da placa neste PC
// (a imagem ja aparece no palco; tela cheia pelo botao da transmissao)
const CardMonitor = {
  el: null,
  start() {
    this.stop();
    const a = V.screen?.getAudioTracks()[0];
    if (!a || !audioCfg().cardMonitor) return;
    this.el = new Audio();
    this.el.srcObject = new MediaStream([a]);
    const out = audioCfg().outputId;
    if (out && this.el.setSinkId) this.el.setSinkId(out).catch(() => {});
    this.el.muted = !!V.deaf;
    this.el.play().catch(() => {});
  },
  stop() { if (this.el) { this.el.pause(); this.el.srcObject = null; this.el = null; } },
};

// janela de escolha antes de compartilhar (e para trocar no meio)
function askShareQuality(live) {
  return new Promise((resolve) => {
    const d = $("#shareDialog");
    const { res, fps } = shareCfg();
    const src0 = live ? V.screenSrc : (audioCfg().shareSrc || "screen");
    d.querySelectorAll('input[name="shareSrc"]').forEach((i) => (i.checked = i.value === src0));
    d.querySelectorAll('input[name="shareRes"]').forEach((i) => (i.checked = i.value === res));
    d.querySelectorAll('input[name="shareFps"]').forEach((i) => (i.checked = Number(i.value) === fps));
    $("#shareGo").textContent = live ? "Aplicar" : "Ir ao vivo";
    $("#shareSub").textContent = live ? "Você está ao vivo. Troque a janela ou a qualidade sem interromper." : "Quem está no canal vê ao vivo";
    $("#shareStop").hidden = !live;
    $("#shareAudio").checked = audioCfg().shareAudio !== false;
    $("#shareCardMonitor").checked = !!audioCfg().cardMonitor;
    $("#shareDraw").checked = audioCfg().shareDraw !== false;
    // no meio da transmissao so muda a qualidade; trocar de fonte = parar e transmitir de novo
    $("#shareSrcBox").hidden = live;
    $("#shareSwitchBox").hidden = !(live && V.screenSrc === "screen");
    let cardsLoaded = false;
    const showSrc = async () => {
      const card = d.querySelector('input[name="shareSrc"]:checked')?.value === "card";
      $("#shareCardBox").hidden = !card || live;
      $("#shareAudioBox").hidden = card || live;
      if (card && !live && !cardsLoaded) { cardsLoaded = true; await fillCaptureSelects(); }
    };
    showSrc();
    d.querySelectorAll('input[name="shareSrc"]').forEach((i) => (i.onchange = showSrc));
    const upd = () => {
      const r = d.querySelector('input[name="shareRes"]:checked').value;
      const f = Number(d.querySelector('input[name="shareFps"]:checked').value);
      $("#shareInfo").innerHTML = `Usa cerca de <b>${((SHARE_KBPS[r][f]) / 1000).toFixed(1).replace(".", ",")} Mbps</b> de internet por pessoa assistindo`;
    };
    d.querySelectorAll('input[name="shareRes"], input[name="shareFps"]').forEach((i) => (i.onchange = upd));
    upd();
    d.onclose = () => {
      if (d.returnValue === "stop") return resolve("stop");
      if (d.returnValue === "switch") return resolve("switch");
      if (d.returnValue !== "ok") return resolve(false);
      const src = d.querySelector('input[name="shareSrc"]:checked')?.value || "screen";
      if (!live && src === "card" && !$("#shareCard").value) {
        LobbyUI.alert("Nenhuma placa de captura encontrada. Conecte a placa no USB e tente novamente.");
        return resolve(false);
      }
      saveAudio({
        shareRes: d.querySelector('input[name="shareRes"]:checked').value,
        shareFps: Number(d.querySelector('input[name="shareFps"]:checked').value),
        shareDraw: $("#shareDraw").checked,
        ...(live ? {} : { shareSrc: src, shareAudio: $("#shareAudio").checked }),
        ...(!live && src === "card" ? { cardId: $("#shareCard").value, cardAudioId: $("#shareCardAudio").value, cardMonitor: $("#shareCardMonitor").checked } : {}),
      });
      resolve(true);
    };
    sharePicker(d, live, showSrc);
    d.returnValue = "";
    d.showModal();
  });
}
// ---------- escolher a tela ou janela dentro da propria janela "Transmitir tela" (beta-ui item 2, como no Discord) ----------
// So no app de PC novo (que lista as telas). Passo 1: abas Aplicativos / Telas / Placa de captura com as miniaturas.
// Passo 2: o escolhido em cima ("Alterar" volta) + qualidade + "Ir ao vivo". No navegador fica como antes (o navegador escolhe).
const shareName = (s) => (!s.screen ? s.name : s.name === "Entire screen" ? "Tela inteira" : s.name.replace(/^Screen (\d+)$/, "Tela $1"));
function sharePicker(d, live, showSrc) {
  const D = window.lobbyDesktop;
  const can = !!D?.shareSources && !(live && V.screenSrc !== "screen");
  askShareQuality.pick = null;
  d.classList.toggle("has-pick", can);
  d.classList.remove("picking", "live-pick");
  $("#sharePick").hidden = !can;
  $("#shareChosen").hidden = true;
  if (!can) return;
  let sources = null, tab = null;
  const grid = $("#shareGrid");
  const where = S.channels.find((c) => c.id === V.channel)?.name || "sala";
  const step = (s) => {
    d.classList.toggle("picking", s === "pick");
    $("#shareChosen").hidden = s !== "cfg" || live;
    if (s === "pick") paint();
  };
  const choose = (s) => {
    askShareQuality.pick = s.id;
    if (live) return d.close("switch"); // trocar no meio da live: ja troca
    d.querySelectorAll('input[name="shareSrc"]').forEach((i) => (i.checked = i.value === "screen"));
    showSrc();
    $("#shareChosenImg").src = s.thumb;
    $("#shareChosenImg").hidden = false;
    $("#shareChosenName").textContent = shareName(s);
    $("#shareChosenWhere").textContent = `para quem está em ${where}`;
    step("cfg");
    $("#shareGo").focus();
  };
  const paint = () => {
    d.querySelectorAll(".sh-tabs [data-tab]").forEach((b) => { b.classList.toggle("on", b.dataset.tab === tab); b.setAttribute("aria-selected", b.dataset.tab === tab); b.hidden = live && b.dataset.tab === "card"; });
    grid.innerHTML = "";
    if (!sources) { grid.append(el("p", "sh-empty", "Procurando telas e janelas…")); return; }
    const shown = sources.filter((s) => s.screen === (tab === "screen"));
    if (!shown.length) grid.append(el("p", "sh-empty", tab === "screen" ? "Nenhuma tela encontrada." : "Nenhum aplicativo aberto para transmitir."));
    for (const s of shown) {
      const b = el("button", "sh-src");
      b.type = "button";
      b.title = shareName(s);
      const th = el("span", "sh-th");
      const img = el("img"); img.src = s.thumb; img.alt = "";
      th.append(img);
      const nm = el("span", "sh-nm");
      if (s.icon) { const ic = el("img"); ic.src = s.icon; ic.alt = ""; nm.append(ic); }
      else nm.append(el("i", "ph-bold " + (s.screen ? "ph-monitor" : "ph-app-window")));
      nm.append(el("span", null, shareName(s)));
      b.append(th, nm);
      b.onclick = () => choose(s);
      grid.append(b);
    }
  };
  d.querySelectorAll(".sh-tabs [data-tab]").forEach((b) => (b.onclick = () => {
    if (b.dataset.tab === "card") {
      // placa de captura: vai direto para as opcoes da placa (escolhe o aparelho la)
      d.querySelectorAll('input[name="shareSrc"]').forEach((i) => (i.checked = i.value === "card"));
      showSrc();
      $("#shareChosenImg").hidden = true;
      $("#shareChosenName").textContent = "Placa de captura";
      $("#shareChosenWhere").textContent = `para quem está em ${where}`;
      try { localStorage.setItem("lobbyShareTab", "card"); } catch {}
      return step("cfg");
    }
    tab = b.dataset.tab;
    try { localStorage.setItem("lobbyShareTab", tab); } catch {}
    paint();
  }));
  $("#shareChange").onclick = () => step("pick");
  // no meio da live, "Trocar" abre as miniaturas aqui mesmo
  const sw = $("#shareSwitchBox button");
  sw.onclick = (e) => { e.preventDefault(); d.classList.add("live-pick"); step("pick"); };
  let saved = "window";
  try { saved = localStorage.getItem("lobbyShareTab") || "window"; } catch {}
  if (live) { tab = saved === "screen" ? "screen" : "window"; d.classList.remove("picking"); }
  else if (saved === "card" || (audioCfg().shareSrc === "card")) { tab = "window"; d.querySelector('.sh-tabs [data-tab="card"]').click(); }
  else { tab = saved === "screen" ? "screen" : "window"; step("pick"); }
  // a lista demora um pouco (miniaturas): mostra "Procurando…" e preenche quando chegar. Sem o proprio Lobby na lista.
  D.shareSources().then((list) => {
    sources = (list || []).filter((s) => s && s.id && !(!s.screen && /(^|· )Lobby$|^Lobby( ·|$)/.test(s.name || "")));
    if (d.classList.contains("picking")) paint();
  }).catch(() => { sources = []; if (d.classList.contains("picking")) paint(); });
}

// de onde a pessoa esta usando o Lobby (para o diagnostico): app de PC com o numero da versao, ou navegador
async function appKind() {
  const D = window.lobbyDesktop;
  if (!D) return "navegador";
  try { return "pc " + ((await D.getBuild?.()) || "antigo"); } catch { return "pc antigo"; }
}
// a transmissao comecou sem som mesmo com "Som do computador" ligado: explica o motivo e como resolver
function noShareAudioHelp() {
  const D = window.lobbyDesktop;
  if (!D) LobbyUI.alert("No navegador, o som só é transmitido se você escolher uma aba (ou a tela inteira) e marcar \"Compartilhar áudio\" na janela do navegador. Janelas de programas não transmitem som.\n\nNo app Lobby para PC, o som é sempre transmitido.", "Transmitindo sem som");
  else if (!D.sysAudioStart) LobbyUI.alert("Esta versão do Lobby não transmite o som do computador.\n\nFeche o Lobby, abra novamente e aceite a atualização.", "Transmitindo sem som");
  else toast("Não foi possível capturar o som do computador. Transmitindo apenas a imagem.");
}
// trocar a tela ou janela transmitida SEM parar a transmissao: quem assiste continua vendo, so muda a imagem.
// A faixa de video nova entra no lugar da antiga (mesma conexao); se a pessoa cancelar a escolha, nada muda.
async function switchScreenSource() {
  if (!V.screen || V.screenSrc !== "screen" || switchScreenSource.busy) return;
  switchScreenSource.busy = true;
  try {
    // som do Windows vindo junto com a captura (plano B, sem o capturador): troca junto com a imagem
    const planB = !SysAudio.node && !!V.screenAudioOut;
    const sysAudio = { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 2 };
    let fresh;
    try { fresh = await navigator.mediaDevices.getDisplayMedia({ video: screenConstraints(), audio: planB ? sysAudio : false, systemAudio: "include" }); }
    catch (e) {
      if (!planB || e?.name === "NotAllowedError") return; // cancelou a escolha
      try { fresh = await navigator.mediaDevices.getDisplayMedia({ video: screenConstraints(), audio: false }); } catch { return; }
    }
    if (!V.screen) { fresh.getTracks().forEach((t) => t.stop()); return; } // parou de transmitir enquanto escolhia
    const track = fresh.getVideoTracks()[0];
    if (!track) { fresh.getTracks().forEach((t) => t.stop()); return; }
    track.contentHint = "motion"; // SHARE_FLUIDO
    await track.applyConstraints(screenConstraints()).catch(() => {});
    const old = V.screen.getVideoTracks()[0];
    for (const p of V.peers.values()) if (p.senders.screen && !p.noWatch) { await p.senders.screen.replaceTrack(track).catch(() => {}); tuneScreenSender(p.senders.screen); }
    // o mesmo "fluxo" continua (quem assiste acha a tela por ele): so as faixas de dentro mudam
    if (old) { old.onended = null; V.screen.removeTrack(old); old.stop(); }
    V.screen.addTrack(track);
    track.onended = stopScreen;
    if (planB) {
      const newA = fresh.getAudioTracks()[0] || null;
      const oldRaw = V.screen.getAudioTracks()[0] || null, oldOut = V.screenAudioOut;
      const out = newA ? SysGate.wrap(newA) : null;
      if (!newA) SysGate.stop();
      V.screenAudioOut = out;
      for (const p of V.peers.values()) if (p.senders.screenAudio && !p.noWatch) await p.senders.screenAudio.replaceTrack(out).catch(() => {});
      if (oldRaw) { V.screen.removeTrack(oldRaw); oldRaw.stop(); }
      oldOut?.stop();
      if (newA) V.screen.addTrack(newA);
      else noShareAudioHelp();
    }
    // moldura da transmissao: so existe quando e a tela inteira
    window.lobbyDesktop?.overlayStop?.(); overlayUp = false;
    syncDrawOverlay();
    // trocou para uma janela com o capturador: vale so o som dela, e a conferencia para
    if (!planB && (await window.lobbyDesktop?.sysAudioMode?.().catch(() => null)) === "janela") { ScreenAudioCheck.stop(); V.screenRef?.stop(); V.screenRef = null; }
    Sfu.sync();
    diag("tx-trocou-fonte", { som: V.screenAudioOut ? "sim" : "nao" });
    toast("Transmissão atualizada.");
    renderStage();
  } finally { switchScreenSource.busy = false; }
}
async function toggleScreen() {
  if (!V.channel) return;
  if (V.screen) {
    const r = await askShareQuality(true);
    if (r === "stop") stopScreen();
    else if (r === "switch") { if (askShareQuality.pick) await window.lobbyDesktop?.sharePreset?.(askShareQuality.pick).catch(() => {}); switchScreenSource(); }
    else if (r) { applyShareQuality(); syncDrawOverlay(); sendMediaState(); }
    return;
  }
  if (!(await askShareQuality(false))) return;
  const c = audioCfg();
  V.screenSrc = c.shareSrc === "card" ? "card" : "screen";
  if (V.screenSrc === "card") {
    // som do jogo cru: sem cancelamento de eco, supressor de ruido ou ganho automatico
    const audio = c.cardAudioId
      ? { deviceId: { exact: c.cardAudioId }, echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 2 }
      : false;
    try {
      V.screen = await navigator.mediaDevices.getUserMedia({ video: { deviceId: { exact: c.cardId }, ...screenConstraints() }, audio })
        .catch((e) => {
          if (!audio) throw e;
          // se o audio falhar, transmite pelo menos a imagem
          toast("Não foi possível capturar o áudio da placa. Transmitindo apenas a imagem.");
          return navigator.mediaDevices.getUserMedia({ video: { deviceId: { exact: c.cardId }, ...screenConstraints() } });
        });
    } catch {
      V.screenSrc = null;
  V.ownPreview = false;
      return LobbyUI.alert("Não foi possível abrir a placa de captura. Verifique se ela está conectada e se outro programa (como o OBS) não está usando o dispositivo.");
    }
  } else {
    if (!navigator.mediaDevices.getDisplayMedia) return LobbyUI.alert("Este aparelho não permite compartilhar a tela pelo navegador.");
    // escolhido na janela "Transmitir tela" (app de PC): o app ja sabe qual e, nao abre o seletor separado
    if (askShareQuality.pick) await window.lobbyDesktop?.sharePreset?.(askShareQuality.pick).catch(() => {});
    try {
      // som do PC junto, SEM cancelamento de eco: no som do computador ele apagava o jogo/musica (~28 dB a menos).
      // as vozes da call que entram nesse som sao abaixadas em quem assiste (atenuacao, como no Discord)
      const wantAudio = c.shareAudio !== false;
      // no app de PC o som vem do capturador que ja tira o Lobby; o navegador so pega a imagem
      const ownAudio = wantAudio && window.lobbyDesktop?.sysAudioStart ? await SysAudio.start() : null;
      V.screenAudioOut = ownAudio;
      const sysAudio = { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 2 };
      // com o capturador, o som do Windows inteiro vem junto so como conferencia (nao vai para os amigos):
      // se o capturador ficar mudo enquanto o PC toca algo, ele assume (ScreenAudioCheck)
      V.screen = await navigator.mediaDevices.getDisplayMedia({ video: screenConstraints(), audio: wantAudio ? sysAudio : false, systemAudio: "include" })
        .catch((e) => {
          if (!wantAudio || e?.name === "NotAllowedError") throw e;
          if (!ownAudio) toast("Não foi possível capturar o som do computador. Transmitindo apenas a imagem.");
          return navigator.mediaDevices.getDisplayMedia({ video: screenConstraints(), audio: false });
        });
      const ref = ownAudio ? V.screen.getAudioTracks()[0] : null;
      // so o som da janela: a conferencia contra "o Windows inteiro" nao vale (os outros programas tocam e a janela nao)
      const soJanela = ownAudio && (await window.lobbyDesktop?.sysAudioMode?.().catch(() => null)) === "janela";
      if (ref) { V.screen.removeTrack(ref); if (soJanela) ref.stop(); else { V.screenRef = ref; ScreenAudioCheck.start(ownAudio, ref); } }
      diag("tx-inicio", {
        som: !wantAudio ? "desligado" : ownAudio ? "capturador" : V.screen.getAudioTracks().length ? "windows" : "sem som",
        capturador: !wantAudio ? "-" : !window.lobbyDesktop?.sysAudioStart ? "app sem capturador" : ownAudio ? "ok" : "falhou",
        conferencia: !!ref && !soJanela, alcance: ownAudio ? (soJanela ? "so a janela" : "pc inteiro") : "-", windows: await winVersion(), app: await appKind(),
      });
      if (wantAudio) txReport();
      if (wantAudio && !ownAudio && !V.screen.getAudioTracks().length) noShareAudioHelp();
    } catch { V.screenSrc = null; stopScreenAudio(); return; }
  }
  const track = V.screen.getVideoTracks()[0];
  track.contentHint = "motion"; // SHARE_FLUIDO
  await track.applyConstraints(screenConstraints()).catch(() => {});
  track.onended = stopScreen;
  syncDrawOverlay();
  if (V.screenSrc === "card") CardMonitor.start();
  for (const p of V.peers.values()) if (p.videoAttached) attachVideo(p);
  Sfu.sync();
  Sfx.play("streamStart");
  sendMediaState();
  renderStage();
}

async function onSignal({ from, data }) {
  if (!V.channel || Sfu.on()) return;
  let peer = V.peers.get(from);
  if (!peer) {
    peer = createPeer(from, false);
  }
  const pc = peer.pc;
  try {
    if (data.description) {
      const d = data.description;
      const collision = d.type === "offer" && (peer.makingOffer || pc.signalingState !== "stable");
      peer.ignoreOffer = !peer.polite && collision;
      if (peer.ignoreOffer) return;
      await pc.setRemoteDescription(d);
      if (d.type === "offer") {
        // responde usando a faixa de audio que veio na oferta
        const t = V.mic?.getAudioTracks()[0];
        const tx = pc.getTransceivers().find((x) => x.receiver.track.kind === "audio");
        if (tx && !tx.sender.track) {
          preferRed(tx);
          if (t) await tx.sender.replaceTrack(t);
          tx.direction = "sendrecv";
          boostAudioSender(tx.sender, VOICE_KBPS);
        }
        await setLocalTuned(pc);
        S.socket.emit("signal", { to: from, data: { description: pc.localDescription } });
        if (!peer.videoAttached) attachVideo(peer);
      }
    } else if (data.reset) {
      // quem assiste vai refazer a conexao comigo: fecho a minha ponta; a oferta nova dele cria uma limpa
      diag("tx-refaz-conexao", { para: (S.voice[V.channel] || []).find((u) => u.id === from)?.name || "?" });
      closePeer(from);
      renderStage();
    } else if (data.resend) {
      if (!V.screen) return;
      if (!peer.videoAttached || !peer.senders.screen) attachVideo(peer);
      diag("tx-reenvio", { para: (S.voice[V.channel] || []).find((u) => u.id === from)?.name || "?", sinal: pc.signalingState, tinhaTela: !!peer.senders.screen });
      if (pc.signalingState === "stable" && !peer.makingOffer) {
        try { peer.makingOffer = true; await setLocalTuned(pc); S.socket.emit("signal", { to: from, data: { description: pc.localDescription } }); }
        finally { peer.makingOffer = false; }
      }
    } else if (typeof data.watch === "boolean") {
      // quem assiste parou (ou voltou) a assistir a minha live: paro de mandar a imagem e o som so para ele (como no Discord)
      peer.noWatch = !data.watch;
      applyWatchTo(peer);
    } else if (data.candidate) {
      try { await pc.addIceCandidate(data.candidate); } catch (e) { if (!peer.ignoreOffer) console.warn(e); }
    }
  } catch (e) {
    console.warn("sinalizacao", e);
  }
}

function closePeer(id) {
  const p = V.peers.get(id);
  if (!p) return;
  p.pc?.close();
  p.audioEl.srcObject = null;
  if (p.gameAudioEl) p.gameAudioEl.srcObject = null;
  V.levels.delete(id);
  V.scrLevels.delete(id);
  V.peers.delete(id);
}

function sendMediaState() {
  if (!V.channel) return;
  S.socket.emit("voice-media", {
    mic: V.micOn && !!V.mic,
    deaf: V.deaf,
    cam: !!V.cam,
    screen: !!V.screen,
    camId: V.cam?.id || null,
    screenId: V.screen?.id || null,
    draw: !!V.screen && shareDrawOn(),
    unwatch: [...(V.unwatched || [])].map((k) => k.slice(0, -7)), // beta-ui 16: quem esta assistindo cada live
  });
  renderMediaButtons();
}

function toggleMic() {
  if (V.serverMuted && !V.micOn) return toast("Um moderador silenciou você na voz. Só um moderador pode remover o silenciamento.");
  if (!V.mic) {
    if (V.channel) return LobbyUI.alert("O navegador não liberou o microfone. Clique no cadeado ao lado do endereço e permita.");
  }
  V.micOn = !V.micOn;
  if (V.micOn && V.deaf) setDeaf(false);
  V.mic?.getAudioTracks().forEach((t) => (t.enabled = V.micOn));
  Sfx.play(V.micOn ? "unmute" : "mute");
  sendMediaState();
  saveAudio({ micMudo: !V.micOn });
}
function setDeaf(on) {
  if (audioCfg().surdo !== !!on) saveAudio({ surdo: !!on });
  setTimeout(() => window.KittyMusic?.sync(), 0);
  V.deaf = on;
  for (const p of V.peers.values()) applyOutput(p);
  if (CardMonitor.el) CardMonitor.el.muted = !!on;
  if (on) { V.micOn = false; V.mic?.getAudioTracks().forEach((t) => (t.enabled = false)); }
  sendMediaState();
}

async function toggleCam() {
  if (!V.channel) return;
  if (V.cam) {
    for (const p of V.peers.values()) if (p.senders.cam) { p.pc.removeTrack(p.senders.cam); delete p.senders.cam; }
    Sfu.sync();
    V.cam.getTracks().forEach((t) => t.stop());
    V.cam = null;
  } else {
    try {
      const camId = audioCfg().camId;
      const video = { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } };
      V.cam = await navigator.mediaDevices.getUserMedia({ video: camId ? { ...video, deviceId: { exact: camId } } : video })
        .catch(() => navigator.mediaDevices.getUserMedia({ video }));
    } catch { return LobbyUI.alert("Não foi possível acessar a câmera. Verifique se ela está conectada e se outro programa não está usando o dispositivo."); }
    for (const p of V.peers.values()) if (p.videoAttached) attachVideo(p);
  Sfu.sync();
  }
  sendMediaState();
  renderStage();
}

function stopScreen() {
  if (!V.screen) return;
  for (const p of V.peers.values()) {
    if (p.senders.screen) { p.pc.removeTrack(p.senders.screen); delete p.senders.screen; }
    if (p.senders.screenAudio) { p.pc.removeTrack(p.senders.screenAudio); delete p.senders.screenAudio; }
    p.noWatch = false; // live nova: todo mundo recebe de novo
  }
  V.screen.getTracks().forEach((t) => t.stop());
  stopScreenAudio();
  window.lobbyDesktop?.overlayStop?.(); overlayUp = false;
  CardMonitor.stop();
  V.screen = null;
  V.screenSrc = null;
  V.ownPreview = false;
  Sfu.sync();
  Sfx.play("streamStop");
  sendMediaState();
  renderStage();
}

let roomSeen = { channel: null, ids: new Set() };
function onVoiceSnapshot(snap) {
  // quem entrou/saiu da MINHA sala desde a ultima lista: toca o som (gente e KittyBot)
  if (V.channel) {
    const ids = new Set((snap[V.channel] || []).map((u) => u.id).filter((id) => id !== S.me?.id));
    if (roomSeen.channel === V.channel) {
      const joined = [...ids].some((id) => !roomSeen.ids.has(id));
      const left = [...roomSeen.ids].some((id) => !ids.has(id));
      if (joined) Sfx.play("userJoin");
      else if (left) Sfx.play("userLeave");
    }
    roomSeen = { channel: V.channel, ids };
  } else roomSeen = { channel: null, ids: new Set() };
  S.voice = snap;
  const meV = V.channel && (snap[V.channel] || []).find((u) => u.id === S.me?.id);
  V.serverMuted = !!meV?.smute;
  if (V.serverMuted && V.micOn) { V.micOn = false; V.mic?.getAudioTracks().forEach((t) => (t.enabled = false)); renderMediaButtons(); toast("Você foi silenciado(a) na voz por um moderador."); }
  renderChannels();
  if (V.channel) applyOutputAll();
  const cur = S.channels.find((c) => c.id === S.current);
  if (cur?.type === "voice") renderVoiceView();
}

// ---------- tela de voz ----------
let focusKey = null;
function renderVoiceView() {
  const cur = S.channels.find((c) => c.id === S.current);
  if (!cur || cur.type !== "voice") { renderVoiceBar(); return; }
  const inThis = V.channel === cur.id;
  const people = S.voice[cur.id] || [];
  $("#voiceJoin").hidden = inThis;
  $("#controls").hidden = !inThis;
  $("#stage").hidden = !inThis;
  if (!inThis) {
    $("#voiceJoinText").textContent = people.length
      ? `${people.map((p) => p.name).join(", ")} ${people.length > 1 ? "estão" : "está"} aqui.`
      : "Ninguém na sala ainda.";
    $("#joinVoiceBtn").textContent = V.channel ? "Trocar para esta sala" : "Entrar na voz";
  }
  renderVoiceBar();
  renderStage();
}

function renderVoiceBar() {
  $("#voiceBar").hidden = !V.channel;
  const c = S.channels.find((x) => x.id === V.channel);
  // rodape padronizado (beta-ui item 8): "Sala · Servidor", igual ao Inicio
  $("#vbChannel").textContent = c ? [c.name, $("#serverName")?.textContent || ""].filter(Boolean).join(" · ") : "";
  // o Inicio mostra o mesmo painel "Voz conectada" (como no Discord, ele fica em todas as telas)
  const st = V.channel ? { canal: c?.name || "", servidor: $("#serverName")?.textContent || "" } : null;
  const key = JSON.stringify(st);
  if (key !== renderVoiceBar.last) { renderVoiceBar.last = key; window.lobbyDesktop?.voiceState?.(st); }
}
window.lobbyDesktop?.onVoiceLeaveReq?.(() => V.channel && leaveVoice());

const tiles = new Map(); // key -> element
// a tela chegou mas com outro codigo de identificacao (o quadro ficava escondido): pega o video vivo que nao e a camera
function orphanScreen(peer, u) {
  if (!peer) return null;
  for (const st of peer.streams.values()) {
    if (u.camId && st.id === u.camId) continue;
    if (st.getVideoTracks().some((t) => t.readyState === "live")) return st;
  }
  return null;
}
// quem assiste: a pessoa esta AO VIVO mas o video nao chegou em 6 s -> registra o motivo e pede para mandar de novo
const ScreenWatch = new Map(); // id -> { since, asked }
setInterval(() => {
  if (!V.channel) return ScreenWatch.clear();
  const now = Date.now();
  for (const u of S.voice[V.channel] || []) {
    if (u.id === S.me?.id || !u.screen) { ScreenWatch.delete(u.id); continue; }
    const peer = V.peers.get(u.id);
    const ok = peer && ((u.screenId && peer.streams.get(u.screenId)) || orphanScreen(peer, u));
    if (ok) {
      const w = ScreenWatch.get(u.id);
      if (w?.asked) diag("rx-tela-voltou", { de: u.name, pedidos: w.asked, codigoBate: !!peer.streams.get(u.screenId) });
      ScreenWatch.delete(u.id);
      continue;
    }
    const w = ScreenWatch.get(u.id) || { since: now, asked: 0 };
    ScreenWatch.set(u.id, w);
    if (now - w.since < 6000 * (w.asked + 1) || w.asked >= 4) continue;
    // no servidor de midia nao existe "pedir de novo" nem refazer conexao entre PCs: so registra o motivo uma vez
    if (Sfu.on()) {
      if (!w.asked) diag("rx-sem-tela", { de: u.name, modo: "servidor", pessoasNaSala: Sfu.room?.remoteParticipants.size ?? 0, fluxos: peer ? peer.streams.size : 0 });
      w.asked = 9;
      continue;
    }
    w.asked++;
    // 2 pedidos sem resultado: refaz do zero a conexao so com essa pessoa (voz volta em ~1 s)
    if (w.asked >= 3 && peer) {
      diag("rx-refaz-conexao", { de: u.name, tentativa: w.asked - 2 });
      S.socket.emit("signal", { to: u.id, data: { reset: true } });
      const id = u.id;
      setTimeout(() => { if (!V.channel) return; closePeer(id); createPeer(id, true); renderStage(); }, 600);
      continue;
    }
    const tr = peer?.pc?.getTransceivers() || [];
    diag("rx-sem-tela", {
      de: u.name, pedido: w.asked, temConexao: !!peer, rede: peer?.pc.connectionState || "-", sinal: peer?.pc.signalingState || "-",
      faixas: tr.length, videosRecebendo: tr.filter((t) => t.receiver.track?.kind === "video" && /recv/.test(t.currentDirection || "")).length,
      fluxos: peer ? peer.streams.size : 0, app: window.lobbyDesktop ? "pc" : "navegador",
    });
    if (peer) S.socket.emit("signal", { to: u.id, data: { resend: true } });
  }
}, 2000);
function renderStage() {
  const stage = $("#stage");
  if (!V.channel || stage.hidden) return;
  const people = S.voice[V.channel] || [];
  const want = [];
  for (const u of people) {
    const isMe = u.id === S.me.id;
    const peer = V.peers.get(u.id);
    const camStream = isMe ? V.cam : u.camId && peer?.streams.get(u.camId);
    const scrStream = isMe ? V.screen : (u.screenId && peer?.streams.get(u.screenId)) || (u.screen && orphanScreen(peer, u));
    if (u.screen && scrStream) want.push({ key: u.id + ":screen", u, stream: scrStream, kind: "screen", isMe });
    want.push({ key: u.id + ":cam", u, stream: u.cam ? camStream : null, kind: "cam", isMe });
  }
  if (focusKey && !want.some((w) => w.key === focusKey)) { focusKey = null; V.focusPicked = false; }
  // "Parar de assistir": a live sai do destaque e fica so o quadro com "Assistir transmissao". Quando a pessoa para de
  // transmitir, esquece (a proxima live dela aparece normal). Conexao refeita: avisa de novo quem transmite.
  for (const k of [...V.unwatched]) {
    const u = people.find((x) => x.id + ":screen" === k);
    if (!u?.screen) { V.unwatched.delete(k); const p = V.peers.get(k.slice(0, -7)); if (p) p.watchSent = undefined; continue; }
    const p = V.peers.get(u.id);
    if (p && p.watchSent !== false) sendWatch(u.id, false);
  }
  if (focusKey && V.unwatched.has(focusKey)) { focusKey = null; V.focusPicked = false; }
  // duas lives de amigos (beta-ui item 2): lado a lado, cada uma com o seu volume, ate a pessoa clicar em uma
  const lives = want.filter((w) => w.kind === "screen" && !w.isMe && !V.unwatched.has(w.key));
  const duo = lives.length >= 2 && !V.focusPicked ? lives.slice(0, 2) : null;
  if (duo) focusKey = null;
  // tela compartilhada nova ganha destaque automatico
  else if (!focusKey) { const s = lives[0]; if (s) focusKey = s.key; }

  const keep = new Set(want.map((w) => w.key));
  for (const [k, t] of tiles) if (!keep.has(k)) { parkLiveBar(t); t.remove(); tiles.delete(k); }

  // os quadros ficam no lugar: apagar e recolocar fazia todos piscarem (animacao de entrada de novo e video pausando)
  const big = !!focusKey || !!duo;
  stage.classList.toggle("has-focus", big);
  stage.classList.toggle("duo", !!duo);
  stage.classList.toggle("thumbs-hidden", big && V.hideThumbs);
  const thumbs = (renderStage.thumbs ||= el("div", "thumbs"));
  const duoBox = (renderStage.duoBox ||= el("div", "duo-box"));
  const main = [], side = [], pair = [];
  for (const w of want) {
    const t = tileFor(w);
    t.classList.toggle("focus", w.key === focusKey);
    const inDuo = !!duo?.includes(w);
    t.classList.toggle("duo", inDuo);
    if (inDuo) pair.push(t);
    else (big && w.key !== focusKey ? side : main).push(t);
  }
  if (duo) { syncChildren(duoBox, pair); main.unshift(duoBox); }
  // como no Discord: a setinha no fim da fileira de participantes esconde a fileira (fica salvo neste PC)
  const hideBtn = (renderStage.hide ||= Object.assign(el("button", "thumbs-hide"), { type: "button", innerHTML: '<i class="ph-bold ph-caret-down"></i>', onclick: () => setHideThumbs(true) }));
  hideBtn.dataset.tip = "Esconder participantes";
  hideBtn.setAttribute("aria-label", "Esconder participantes");
  if (big && !V.hideThumbs) main.push(thumbs);
  if (big && V.hideThumbs && want.length > (duo ? 2 : 1)) {
    const show = (renderStage.show ||= el("button", "thumbs-show"));
    show.type = "button";
    show.innerHTML = `<i class="ph-bold ph-users-three"></i><span>Mostrar participantes (${want.length - (duo ? 2 : 1)})</span>`;
    show.onclick = () => setHideThumbs(false);
    main.push(show);
  }
  syncChildren(thumbs, side.length ? [...side, hideBtn] : side);
  syncChildren(stage, main);
  stage.querySelectorAll("video").forEach((v) => { v.paused && v.play().catch(() => {}); if (!v._drawHook) { v._drawHook = 1; v.addEventListener("loadedmetadata", queuePaint); v.addEventListener("resize", queuePaint); } });
  for (const k of [...drawLoaded]) if (!want.some((w) => w.key === k)) drawLoaded.delete(k); // tela parou: busca de novo se voltar
  loadDrawingsFor(want.filter((w) => w.kind === "screen").map((w) => w.key));
  queuePaint();
  renderLiveBar();
}

// ---------- jeitos de ver a live (beta-ui item 2, estilo A como no Discord) ----------
// 07-12-2026 (pedido dela, como no Discord): padrao, modo cinema (C / clique duplo) e tela cheia (F). Expandir, janela
// flutuante (P) e outra janela (O) sairam da barra e dos atalhos (a janelinha flutuante ao sair da sala continua sozinha).
// O video nunca e cortado (contain). A barra fica dentro da transmissao em destaque e aparece ao passar o mouse.
V.liveMode = "normal";
const liveBarEl = $("#liveBar");
// o quadro da live vai ser refeito ou sair da tela: a barra volta para a sala antes (senao some junto)
function parkLiveBar(t) {
  if (t && t.contains(liveBarEl)) $("#voiceView").append(liveBarEl);
  if (t && t.contains(Live.awayEl)) Live.awayEl.remove();
}
function renderLiveBar() {
  const focused = focusKey && focusKey.endsWith(":screen");
  liveBarEl.hidden = !focused;
  const host = focused && document.querySelector("#stage .tile.focus .lv-bot");
  if (host && liveBarEl.parentElement !== host) host.append(liveBarEl);
  else if (!host && liveBarEl.parentElement !== $("#voiceView")) $("#voiceView").append(liveBarEl);
  if (Draw.on && (!focused || !Draw.key())) setDrawing(false);
  $("#liveDraw").hidden = !focused || !drawAllowed(focusKey);
  // ao entrar numa live, ja busca o que a galera desenhou
  if (focused && focusKey !== Draw.loadedKey) {
    Draw.loadedKey = focusKey;
    const key = focusKey;
    S.socket.emit("draw-get", key, (list) => { const map = Draw.map(key); for (const st of list || []) if (!map.has(st.sid)) map.set(st.sid, st); queuePaint(); });
  }
  queuePaint();
  if (!focused && V.liveMode !== "normal") setLiveMode("normal", true);
  liveBarEl.querySelectorAll("[data-mode]").forEach((b) => b.classList.toggle("on", b.dataset.mode === V.liveMode));
  liveBarEl.querySelector('[data-mode="cinema"]').dataset.tip = V.liveMode === "cinema" ? "Sair do modo cinema (Esc)" : "Modo cinema (C)";
  $("#liveFull").innerHTML = document.fullscreenElement ? '<i class="ph ph-arrows-in"></i>' : '<i class="ph ph-arrows-out"></i>';
  $("#liveFull").dataset.tip = document.fullscreenElement ? "Sair da tela cheia (Esc)" : "Tela cheia (F)";
  paintWatchers();
  Live.sync();
}
// beta-ui 16 (aprovado 05-12-2026, variacao E): na tela cheia, a faixa de baixo da live mostra a esquerda as bolinhas
// de quem esta assistindo + "N assistindo · live de X"; o botao de sair fica so com o icone, no canto direito.
// A faixa entra/sai deslizando (so transform + opacity, no CSS) junto com o mouse, pelo mesmo timer do wake().
function paintWatchers() {
  const tile = focusKey?.endsWith(":screen") && document.fullscreenElement ? document.querySelector("#stage .tile.focus.screen") : null;
  const bot = tile?.querySelector(":scope > .lv-bot");
  document.querySelectorAll("#stage .fs-watch").forEach((n) => { if (n.parentElement !== bot) n.remove(); });
  if (!bot) return;
  const sid = focusKey.slice(0, -7);
  const room = S.voice[V.channel] || [];
  const owner = room.find((u) => u.id === sid);
  const list = room.filter((u) => u.id !== sid && !String(u.uid || "").startsWith("bot:") && !(u.unwatch || []).includes(sid));
  let box = bot.querySelector(":scope > .fs-watch");
  if (!box) { box = el("div", "fs-watch"); bot.prepend(box); }
  const sig = list.map((u) => u.id + "|" + u.name + "|" + (u.avatar || "").length).join(",") + "#" + (owner?.name || "");
  if (box.dataset.sig === sig) return; // nada mudou: nao redesenha (sem piscar)
  box.dataset.sig = sig;
  const avs = el("div", "lw-avs");
  for (const u of list.slice(0, 5)) {
    const b = el("span", "lw-av" + (u.id === S.me.id ? " me" : ""));
    b.dataset.tip = u.id === S.me.id ? `${u.name} (você)` : u.name;
    b.append(avatarEl(u));
    avs.append(b);
  }
  if (list.length > 5) avs.append(el("span", "lw-more", "+" + (list.length - 5)));
  const t = el("span", "lw-t", `${list.length} assistindo `);
  t.append(el("small", null, "· live de " + (owner?.name || "?")));
  box.replaceChildren(avs, t);
}
// esconder os quadros das pessoas embaixo da transmissao (fica salvo neste PC)
V.hideThumbs = (() => { try { return localStorage.getItem("lobbyEsconderParticipantes") === "1"; } catch { return false; } })();
function setHideThumbs(v) {
  V.hideThumbs = v;
  try { localStorage.setItem("lobbyEsconderParticipantes", v ? "1" : "0"); } catch {}
  renderStage();
}
// ---------- "Parar de assistir" / "Assistir transmissao" (como no Discord) ----------
V.unwatched = new Set(); // chaves "<id>:screen" das lives que a pessoa parou de assistir
// avisa quem transmite (ou o servidor de midia) para parar/voltar a mandar a live so para mim
function sendWatch(id, on) {
  const peer = V.peers.get(id);
  if (Sfu.on()) {
    const part = Sfu.room?.getParticipantByIdentity?.(id) || Sfu.room?.remoteParticipants?.get(id);
    const src = Sfu.lib?.Track.Source;
    part?.trackPublications?.forEach((pub) => { if (src && (pub.source === src.ScreenShare || pub.source === src.ScreenShareAudio)) { try { pub.setEnabled(on); } catch {} } });
  } else if (peer && !peer.sfu) S.socket.emit("signal", { to: id, data: { watch: !!on } });
  if (peer) peer.watchSent = !!on;
}
function watchLive(key, on) {
  if (!key?.endsWith(":screen")) return;
  const id = key.slice(0, -7);
  if (id === S.me.id) { V.ownPreview = !!on; if (!on && focusKey === key) focusKey = null; return renderStage(); }
  if (on) {
    V.unwatched.delete(key);
    focusKey = key;
    // so conta como "escolheu uma" se tinha outra live para ver (senao a proxima live chega lado a lado, como antes)
    V.focusPicked = (S.voice[V.channel] || []).filter((u) => u.screen && u.id !== S.me.id && !V.unwatched.has(u.id + ":screen")).length > 1;
  }
  else {
    V.unwatched.add(key);
    if (focusKey === key) { focusKey = null; V.focusPicked = false; }
    if (V.liveMode !== "normal") setLiveMode("normal", true);
  }
  sendWatch(id, on);
  sendMediaState(); // beta-ui 16: o servidor fica sabendo, para a tela cheia mostrar quem esta assistindo
  applyOutputAll();
  renderStage();
}
$("#liveStop").onclick = (e) => { e.stopPropagation(); watchLive(focusKey, false); };
// clique duplo na transmissao: modo cinema (na tela cheia, sai dela); na camera de alguem: tela cheia como antes
function liveDblClick(key) {
  if (document.fullscreenElement) return document.exitFullscreen().catch(() => {});
  if (key?.endsWith(":screen") && key === focusKey) return setLiveMode(V.liveMode === "cinema" ? "normal" : "cinema");
  toggleLiveFullscreen();
}
// cinema e tela cheia: barras e cursor somem com o mouse parado e voltam ao mexer
let awakeTimer = 0;
// so mexe na classe quando muda (cada mousemove nao invalida o estilo da tela toda) e o timer e reaproveitado
let awakeAt = 0;
const wake = () => {
  const vv = $("#voiceView");
  if (!vv.classList.contains("awake")) vv.classList.add("awake");
  awakeAt = Date.now();
  if (awakeTimer) return;
  const tick = () => { const rest = 2500 - (Date.now() - awakeAt); if (rest > 0) awakeTimer = setTimeout(tick, rest); else { awakeTimer = 0; vv.classList.remove("awake"); } };
  awakeTimer = setTimeout(tick, 2500);
};
// diagnostico: FPS da live com o mouse fora e em cima (1 vez por minuto por live), vai para diag-transmissao.log
const HovFps = {
  last: new Map(),
  count(v, ms) { return new Promise((ok) => { if (!v?.requestVideoFrameCallback) return ok(null); let n = 0; const t0 = performance.now(); const f = () => { n++; if (performance.now() - t0 < ms) v.requestVideoFrameCallback(f); else ok(Math.round(n * 1000 / (performance.now() - t0))); }; v.requestVideoFrameCallback(f); setTimeout(() => ok(n ? Math.round(n * 1000 / ms) : 0), ms + 1500); }); },
  async probe(tile) {
    const key = tile.dataset.key || "";
    if (Date.now() - (this.last.get(key) || 0) < 60000) return;
    this.last.set(key, Date.now());
    const v = tile.querySelector(":scope > video");
    const dentro = await this.count(v, 2000);
    if (!tile.isConnected) return;
    if (tile.matches(":hover")) await new Promise((ok) => tile.addEventListener("mouseleave", ok, { once: true }));
    await new Promise((ok) => setTimeout(ok, 500));
    const fora = await this.count(v, 2000);
    diag("rx-hover-fps", { key: key.endsWith(":screen") && key.startsWith(S.me?.id + ":") ? "propria" : "outra", dentro, fora, modo: V.liveMode });
  },
};
$("#stage").addEventListener("mouseover", (e) => { const t = e.target.closest?.(".tile.screen"); if (t && !t.closest(".thumbs")) HovFps.probe(t); });
$("#voiceView").addEventListener("mousemove", wake);
$("#voiceView").addEventListener("mousedown", wake);
function setLiveMode(mode, quiet = false) {
  const was = V.liveMode;
  if (was === "popout" && mode !== "popout") Live.closePop();
  V.liveMode = mode;
  app.classList.toggle("live-cinema", mode === "cinema");
  app.classList.toggle("live-expand", mode === "expand");
  $("#liveChat").hidden = mode !== "chat";
  $("#voiceView").classList.toggle("with-chat", mode === "chat");
  if (mode === "chat") openLiveChat();
  if (mode === "cinema") { wake(); paintSpeakChip(); } else $("#speakChip").hidden = true;
  // bug (07-12-2026): no cinema os canais e a lista de membros somem e nao tinha como voltar sem saber o atalho
  $("#cinemaExit").hidden = mode !== "cinema";
  if (!quiet) renderStage();
  Live.sync();
}
// botoes da barra: clicar no modo ligado volta ao padrao
liveBarEl.querySelectorAll("[data-mode]").forEach((b) => (b.onclick = (e) => { e.stopPropagation(); liveAction(b.dataset.mode); }));
liveBarEl.onclick = (e) => e.stopPropagation();
liveBarEl.ondblclick = (e) => e.stopPropagation();
function liveAction(m) {
  if (m === "pip") return Live.toPip();
  if (m === "popout") return Live.popOut();
  setLiveMode(V.liveMode === m ? "normal" : m);
}
function toggleLiveFullscreen() {
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  else $("#voiceView").requestFullscreen?.().catch(() => {});
}
$("#liveFull").onclick = (e) => { e.stopPropagation(); toggleLiveFullscreen(); };
document.addEventListener("fullscreenchange", () => { $("#voiceView").classList.toggle("is-full", !!document.fullscreenElement); renderLiveBar(); });
// atalhos da live (so com a sala aberta e uma live em destaque, fora de campos de texto e janelas)
// 07-12-2026 (pedido dela, como no Discord): so 2 jeitos de ver a live, modo cinema (C) e tela cheia (F)
const LIVE_KEYS = { c: "cinema", f: "full" };
$("#cinemaExit").onclick = (e) => { e.stopPropagation(); setLiveMode("normal"); };
addEventListener("keydown", (e) => {
  if (e.ctrlKey || e.altKey || e.metaKey || e.shiftKey || liveBarEl.hidden || $("#voiceView").hidden) return;
  if (/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName) || document.activeElement?.isContentEditable || document.querySelector("dialog[open]")) return;
  if (e.key === "Escape") {
    if (Draw.on || document.fullscreenElement || V.liveMode === "popout") return;
    // duas lives e uma escolhida: Esc volta a mostrar as duas lado a lado
    if (V.liveMode === "normal") { if (V.focusPicked) { e.preventDefault(); V.focusPicked = false; renderStage(); } return; }
    e.preventDefault();
    return setLiveMode("normal");
  }
  const m = LIVE_KEYS[e.key.toLowerCase()];
  if (!m) return;
  e.preventDefault();
  if (m === "full") toggleLiveFullscreen();
  else liveAction(m);
});
$("#lcClose").onclick = () => setLiveMode("normal");
// modo cinema: "fulano esta falando" no alto (os quadros das pessoas ficam escondidos)
function paintSpeakChip() {
  const chip = $("#speakChip");
  if (V.liveMode !== "cinema" || !V.channel) { chip.hidden = true; return; }
  const who = (S.voice[V.channel] || []).filter((u) => u.id !== S.me.id && speakState.get(u.id));
  chip.hidden = !who.length;
  if (!who.length) return;
  chip.innerHTML = "";
  chip.append(avatarEl(who[0], "xs"), el("span", null, who.length > 1 ? `${who[0].name} e mais ${who.length - 1} falando` : `${who[0].name} está falando`));
}

// janela flutuante (P) e outra janela (O)
const Live = {
  pip: null, pop: null, popTimer: 0, awayEl: null, pipOff: null, lastText: null,
  stream() { return tiles.get(focusKey)?._stream || null; },
  who() { const u = (S.voice[V.channel] || []).find((x) => focusKey?.startsWith(x.id + ":")); return u || null; },
  title() { const u = this.who(); return u ? `Tela de ${u.name}` : "Transmissão"; },
  // P: vai para o ultimo canal de texto com a live num cantinho
  toPip() {
    const back = S.channels.find((c) => c.id === this.lastText && c.type === "text") || S.channels.find((c) => c.type === "text" && !c.dm);
    this.pipKey = focusKey;
    this.pipOff = null;
    if (back) openChannel(back.id);
    if (V.liveMode !== "pip") setLiveMode("pip");
  },
  // trocou de canal: saiu da sala assistindo -> vira janela flutuante (igual Discord); voltou -> fecha
  onChannel(c) {
    if (c.type === "text") this.lastText = c.id;
    if (!V.channel) return;
    if (c.id === V.channel) { this.pipOff = null; if (V.liveMode === "pip") setLiveMode("normal"); return; }
    const watching = focusKey?.endsWith(":screen") && !focusKey.startsWith(S.me.id + ":");
    if (watching && V.liveMode !== "popout" && this.pipOff !== focusKey) { this.pipKey = focusKey; if (V.liveMode !== "pip") setLiveMode("pip"); }
  },
  sync() {
    const stream = this.stream();
    // janela flutuante: so fora da sala, com a live ainda no ar
    const showPip = V.liveMode === "pip" && !!stream && S.current !== V.channel;
    if (showPip) this.paintPip(stream); else if (this.pip) { this.pip.remove(); this.pip = null; }
    // outra janela: a live vai junto quando a transmissao troca; a sala mostra "Trazer de volta pra ca"
    if (V.liveMode === "popout") {
      if (!stream || !this.pop || this.pop.closed) return;
      const v = this.pop.document.querySelector("video");
      if (v && v.srcObject !== stream) { v.srcObject = stream; v.play().catch(() => {}); }
      this.pop.document.querySelector(".pt-name").textContent = this.title();
      this.pop.document.title = this.title() + " · Lobby";
      const tile = document.querySelector("#stage .tile.focus");
      if (tile && !tile.contains(this.awayEl)) tile.append(this.awayFor());
      if (this.awayEl) this.awayEl.querySelector("b").textContent = this.title();
    } else this.awayEl?.remove();
  },
  paintPip(stream) {
    if (!this.pip) {
      const p = el("div", "live-pip");
      p.id = "livePip";
      p.innerHTML = `<video autoplay playsinline muted></video>
        <div class="pp-top"><span class="lv-pill">AO VIVO</span><span class="pp-name"></span></div>
        <div class="pp-bot">
          <button type="button" class="lb-full" data-act="back" data-tip="Voltar pra sala" aria-label="Voltar pra sala"><i class="ph ph-arrow-u-up-left"></i></button>
          <button type="button" class="lb-full" data-act="close" data-tip="Parar de assistir" aria-label="Parar de assistir"><i class="ph ph-x"></i></button>
        </div>`;
      p.querySelector('[data-act="back"]').onclick = () => openChannel(V.channel);
      p.querySelector('[data-act="close"]').onclick = () => { this.pipOff = focusKey; watchLive(focusKey, false); };
      p.ondblclick = (e) => { if (!e.target.closest("button")) openChannel(V.channel); };
      this.dragPip(p);
      document.body.append(p);
      this.pip = p;
      if (this.pipPos) this.placePip(this.pipPos.x, this.pipPos.y);
    }
    const v = this.pip.querySelector("video");
    if (v.srcObject !== stream) { v.srcObject = stream; v.play().catch(() => {}); }
    this.pip.querySelector(".pp-name").textContent = this.title();
  },
  placePip(x, y) {
    const p = this.pip, r = p.getBoundingClientRect();
    x = Math.max(8, Math.min(innerWidth - r.width - 8, x));
    y = Math.max(8, Math.min(innerHeight - r.height - 8, y));
    Object.assign(p.style, { left: x + "px", top: y + "px", right: "auto", bottom: "auto" });
    this.pipPos = { x, y };
  },
  // arrastar a janela flutuante (fica onde soltar, dentro da janela do Lobby)
  dragPip(p) {
    p.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 || e.target.closest("button")) return;
      const r = p.getBoundingClientRect(), dx = e.clientX - r.left, dy = e.clientY - r.top;
      p.setPointerCapture(e.pointerId);
      p.classList.add("grab");
      const mv = (ev) => this.placePip(ev.clientX - dx, ev.clientY - dy);
      const up = (ev) => { if (ev.type === "pointerup") mv(ev); p.classList.remove("grab"); p.removeEventListener("pointermove", mv); p.removeEventListener("pointerup", up); p.removeEventListener("pointercancel", up); };
      p.addEventListener("pointermove", mv);
      p.addEventListener("pointerup", up);
      p.addEventListener("pointercancel", up);
    });
  },
  awayFor() {
    if (!this.awayEl) {
      const a = el("div", "lv-away");
      a.id = "liveAway";
      a.innerHTML = `<i class="ph ph-arrow-square-out"></i><p>A <b></b> está aberta numa janela separada.<br>Arraste ela pro outro monitor e continue usando o Lobby aqui.</p>`;
      const btn = el("button", "btn", "Trazer de volta pra cá");
      btn.type = "button";
      btn.onclick = (e) => { e.stopPropagation(); setLiveMode("normal"); };
      a.append(btn);
      a.onclick = (e) => e.stopPropagation();
      a.ondblclick = (e) => e.stopPropagation();
      this.awayEl = a;
    }
    return this.awayEl;
  },
  // O: so a live numa janela separada (para o 2o monitor); fechar a janela devolve a live
  popOut() {
    const stream = this.stream();
    if (!stream) return;
    let w = this.pop && !this.pop.closed ? this.pop : window.open("", "lobby-live", "width=1024,height=600");
    if (!w) return toast("Não foi possível abrir outra janela.");
    this.pop = w;
    const d = w.document;
    if (!d.querySelector("video")) {
      d.open();
      d.write(`<!doctype html><html lang="pt-br"><head><meta charset="utf-8"><title>Lobby</title><style>
        html,body{margin:0;height:100%;background:#000;color:#fff;font:14px "Segoe UI",system-ui,sans-serif;overflow:hidden}
        video{position:absolute;inset:0;width:100%;height:100%;object-fit:contain;background:#000}
        .bar{position:absolute;left:0;right:0;top:0;display:flex;align-items:center;gap:8px;padding:16px 16px 32px;background:linear-gradient(rgba(0,0,0,.7),transparent);opacity:0;transition:opacity .2s}
        body:hover .bar,body.awake .bar{opacity:1}
        .pill{background:#e5484d;color:#fff;font-weight:700;font-size:11px;letter-spacing:.06em;border-radius:4px;padding:2px 8px}
        .pt-name{font-weight:600}.sp{flex:1}
        button{height:32px;padding:0 16px;border:0;border-radius:8px;background:rgba(255,255,255,.14);color:#fff;font:inherit;cursor:pointer}
        button:hover{background:rgba(255,255,255,.24)}
        </style></head><body><video autoplay playsinline muted></video>
        <div class="bar"><span class="pill">AO VIVO</span><span class="pt-name"></span><span class="sp"></span>
        <button type="button" class="full">Tela cheia (F)</button><button type="button" class="stopw">Parar de assistir</button><button type="button" class="back">Voltar pro Lobby</button></div></body></html>`);
      d.close();
      const full = () => (d.fullscreenElement ? d.exitFullscreen() : d.documentElement.requestFullscreen()).catch(() => {});
      d.querySelector(".full").onclick = full;
      d.querySelector(".back").onclick = () => w.close();
      d.querySelector(".stopw").onclick = () => watchLive(focusKey, false);
      d.querySelector("video").ondblclick = full;
      w.addEventListener("keydown", (e) => { if (e.key.toLowerCase() === "f" && !e.ctrlKey && !e.altKey) full(); });
    }
    if (V.liveMode !== "popout") setLiveMode("popout");
    else this.sync();
    w.focus();
    clearInterval(this.popTimer);
    this.popTimer = setInterval(() => {
      if (this.pop && !this.pop.closed) return;
      clearInterval(this.popTimer);
      this.pop = null;
      if (V.liveMode === "popout") { setLiveMode("normal"); toast("A live voltou pro Lobby"); }
    }, 500);
  },
  closePop() {
    clearInterval(this.popTimer);
    const w = this.pop;
    this.pop = null;
    try { if (w && !w.closed) w.close(); } catch {}
    this.awayEl?.remove();
  },
};
addEventListener("beforeunload", () => Live.closePop());

// ---------- desenhar na transmissao (como no Zoom): todo mundo da sala ve, no mesmo lugar da tela ----------
const Draw = {
  on: false, color: null, size: 7, strokes: new Map(), mine: [], cur: null, pending: [], sendTimer: 0,
  key() { return focusKey && focusKey.endsWith(":screen") && drawAllowed(focusKey) ? focusKey : null; },
  colors() { return [T.color("red"), T.color("yellow"), T.color("green"), T.color("blue"), T.color("mauve"), "#ffffff"]; },
  map(key) { if (!this.strokes.has(key)) this.strokes.set(key, new Map()); return this.strokes.get(key); },
};
// area onde o video aparece de verdade dentro do quadro (o resto e tarja preta)
function videoBox(tile) {
  const v = tile.querySelector("video");
  const r = tile.getBoundingClientRect();
  let vw = v?.videoWidth, vh = v?.videoHeight;
  if (!vw) { const st = tile._stream?.getVideoTracks?.()[0]?.getSettings?.() || {}; vw = st.width; vh = st.height; }
  if (!vw || !vh) return { x: 0, y: 0, w: r.width, h: r.height };
  const s = Math.min(r.width / vw, r.height / vh);
  const w = vw * s, h = vh * s;
  return { x: (r.width - w) / 2, y: (r.height - h) / 2, w, h };
}
function drawCanvasFor(tile) {
  let c = tile.querySelector("canvas.draw-layer");
  if (!c) {
    c = el("canvas", "draw-layer");
    c.addEventListener("pointerdown", drawDown);
    c.addEventListener("click", (e) => e.stopPropagation());
    c.addEventListener("dblclick", (e) => e.stopPropagation());
    tile.append(c);
  }
  return c;
}
function paintDrawings() {
  const live = Draw.key();
  const tiles = [...document.querySelectorAll(".tile.screen[data-key]")];
  document.querySelectorAll("canvas.draw-layer").forEach((c) => { if (!tiles.includes(c.closest(".tile"))) c.remove(); });
  for (const tile of tiles) {
    const key = tile.dataset.key;
    const map = Draw.strokes.get(key);
    const drawingHere = Draw.on && key === live && tile.classList.contains("focus");
    if (!map?.size && !drawingHere) { tile.querySelector("canvas.draw-layer")?.remove(); continue; }
    const c = drawCanvasFor(tile);
    c.classList.toggle("active", drawingHere);
    const r = tile.getBoundingClientRect(), dpr = devicePixelRatio || 1;
    if (!r.width || !r.height) continue;
    if (c.width !== Math.round(r.width * dpr) || c.height !== Math.round(r.height * dpr)) { c.width = Math.round(r.width * dpr); c.height = Math.round(r.height * dpr); }
    const g = c.getContext("2d");
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, r.width, r.height);
    const b = videoBox(tile);
    g.lineCap = g.lineJoin = "round";
    for (const st of map?.values() || []) {
      if (!st.pts.length) continue;
      g.strokeStyle = st.color;
      g.lineWidth = Math.max(1, st.size * (b.w / 1000) + (b.w > 400 ? 1 : 0.4)); // espessura acompanha o tamanho do quadro
      g.beginPath();
      st.pts.forEach(([x, y], k) => (k ? g.lineTo(b.x + x * b.w, b.y + y * b.h) : g.moveTo(b.x + x * b.w, b.y + y * b.h)));
      if (st.pts.length === 1) g.lineTo(b.x + st.pts[0][0] * b.w + 0.1, b.y + st.pts[0][1] * b.h);
      g.stroke();
    }
  }
}
// busca o que ja foi desenhado em cada tela da sala (mesmo as que estao pequenas)
const drawLoaded = new Set();
function loadDrawingsFor(keys) {
  for (const key of keys) {
    if (drawLoaded.has(key)) continue;
    drawLoaded.add(key);
    S.socket.emit("draw-get", key, (list) => { const map = Draw.map(key); for (const st of list || []) if (!map.has(st.sid)) map.set(st.sid, st); queuePaint(); });
  }
}
let paintQueued = false;
const queuePaint = () => { if (!paintQueued) { paintQueued = true; requestAnimationFrame(() => { paintQueued = false; paintDrawings(); pushOverlay(); }); } };
// ---------- camada por cima da minha tela (app desktop): mostra os desenhos e deixa eu desenhar nela ----------
const myScreenKey = () => (V.screen && V.screenSrc !== "card" && S.me ? S.me.id + ":screen" : null);
// quem transmite escolhe se a galera pode desenhar; desligado, a camada por cima da tela nem abre
const shareDrawOn = () => audioCfg().shareDraw !== false;
let overlayUp = false;
function syncDrawOverlay() {
  const want = !!V.screen && V.screenSrc !== "card" && shareDrawOn();
  if (want === overlayUp) return;
  overlayUp = want;
  if (want) window.lobbyDesktop?.overlayStart?.(); else window.lobbyDesktop?.overlayStop?.();
}
// a transmissao em destaque aceita desenho? (quem transmite pode ter desligado)
const drawAllowed = (key) => !!key && (S.voice[V.channel] || []).find((u) => u.id === key.split(":")[0])?.draw !== false;
let overlaySig = "";
function pushOverlay(force) {
  const key = myScreenKey();
  if (!key || !window.lobbyDesktop?.overlayStrokes) return;
  const strokes = [...(Draw.strokes.get(key)?.values() || [])];
  const sig = strokes.length + ":" + strokes.reduce((n, st) => n + st.pts.length, 0) + ":" + strokes.map((st) => st.sid).join();
  if (!force && sig === overlaySig) return;
  overlaySig = sig;
  window.lobbyDesktop.overlayStrokes({ strokes, colors: Draw.colors() });
}
window.lobbyDesktop?.onOverlay?.((type, d) => {
  const key = myScreenKey();
  if (!key) return;
  if (type === "ready") { S.socket.emit("draw-get", key, (list) => { const map = Draw.map(key); for (const st of list || []) if (!map.has(st.sid)) map.set(st.sid, st); pushOverlay(true); }); return; }
  if (type === "draw" && d && typeof d.sid === "string" && Array.isArray(d.pts)) {
    const map = Draw.map(key);
    let st = map.get(d.sid);
    if (!st) { st = { sid: d.sid, by: S.me.id, color: d.color, size: d.size, pts: [] }; map.set(d.sid, st); Draw.mine.push({ key, sid: d.sid }); }
    st.pts.push(...d.pts);
    S.socket.emit("draw", { key, sid: d.sid, color: st.color, size: st.size, pts: d.pts });
    queuePaint();
  } else if (type === "undo") {
    const i = Draw.mine.findLastIndex((m) => m.key === key);
    if (i < 0) return;
    const [last] = Draw.mine.splice(i, 1);
    Draw.strokes.get(key)?.delete(last.sid);
    S.socket.emit("draw-undo", last);
    queuePaint();
  } else if (type === "clear") S.socket.emit("draw-clear", { key, all: true });
});

addEventListener("resize", queuePaint);
function drawPoint(e, tile) {
  const r = tile.getBoundingClientRect(), b = videoBox(tile);
  return [(e.clientX - r.left - b.x) / b.w, (e.clientY - r.top - b.y) / b.h];
}
function drawDown(e) {
  if (!Draw.on || e.button !== 0) return;
  e.preventDefault();
  e.stopPropagation();
  const key = Draw.key(), tile = e.currentTarget.closest(".tile");
  if (!key || !tile) return;
  const sid = Math.random().toString(36).slice(2, 10);
  const st = { sid, by: S.me.id, color: Draw.color || Draw.colors()[0], size: Draw.size, pts: [drawPoint(e, tile)] };
  Draw.map(key).set(sid, st);
  Draw.mine.push({ key, sid });
  Draw.cur = { key, st, tile };
  Draw.pending = [...st.pts];
  const cv = e.currentTarget; // depois do evento o currentTarget vira null: guarda o canvas
  cv.setPointerCapture(e.pointerId);
  const move = (ev) => {
    for (const pe of ev.getCoalescedEvents?.() || [ev]) { const p = drawPoint(pe, tile); st.pts.push(p); Draw.pending.push(p); }
    queuePaint();
    if (!Draw.sendTimer) Draw.sendTimer = setTimeout(flushDraw, 40);
  };
  const up = () => { cv.removeEventListener("pointermove", move); flushDraw(); Draw.cur = null; };
  cv.addEventListener("pointermove", move);
  cv.addEventListener("pointerup", up, { once: true });
  cv.addEventListener("pointercancel", up, { once: true });
  queuePaint();
  flushDraw();
}
function flushDraw() {
  clearTimeout(Draw.sendTimer);
  Draw.sendTimer = 0;
  const cur = Draw.cur;
  if (!cur || !Draw.pending.length) return;
  S.socket.emit("draw", { key: cur.key, sid: cur.st.sid, color: cur.st.color, size: cur.st.size, pts: Draw.pending.splice(0, 200) });
  if (Draw.pending.length) Draw.sendTimer = setTimeout(flushDraw, 10);
}
function setDrawing(on) {
  Draw.on = on && !!Draw.key();
  $("#drawBar").hidden = !Draw.on;
  $("#liveDraw").classList.toggle("on", Draw.on);
  if (Draw.on) {
    const key = Draw.key();
    S.socket.emit("draw-get", key, (list) => { const map = Draw.map(key); for (const st of list || []) if (!map.has(st.sid)) map.set(st.sid, st); queuePaint(); });
    renderDrawBar();
  }
  queuePaint();
}
function renderDrawBar() {
  const box = $("#dbColors");
  box.innerHTML = "";
  Draw.color ||= Draw.colors()[0];
  for (const c of Draw.colors()) {
    const b = el("button", "db-color" + (c === Draw.color ? " on" : ""));
    b.type = "button";
    b.style.background = c;
    b.title = "Cor";
    b.onclick = () => { Draw.color = c; renderDrawBar(); };
    box.append(b);
  }
  document.querySelectorAll(".db-size").forEach((b) => b.classList.toggle("on", Number(b.dataset.size) === Draw.size));
  const key = Draw.key();
  $("#dbClearAll").hidden = !(key && (key.startsWith(S.me.id + ":") || can("manageServer")));
}
document.querySelectorAll(".db-size").forEach((b) => (b.onclick = () => { Draw.size = Number(b.dataset.size); renderDrawBar(); }));
$("#liveDraw").onclick = () => setDrawing(!Draw.on);
$("#dbDone").onclick = () => setDrawing(false);
function drawUndo() {
  const last = Draw.mine.pop();
  if (!last) return;
  Draw.strokes.get(last.key)?.delete(last.sid);
  S.socket.emit("draw-undo", last);
  queuePaint();
}
$("#dbUndo").onclick = drawUndo;
$("#dbClearMine").onclick = () => { const key = Draw.key(); if (key) S.socket.emit("draw-clear", { key, all: false }); };
$("#dbClearAll").onclick = () => { const key = Draw.key(); if (key) S.socket.emit("draw-clear", { key, all: true }); };
addEventListener("keydown", (e) => {
  if (/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName) || $("#liveBar").hidden) return;
  if (e.key.toLowerCase() === "d" && !e.ctrlKey && !e.altKey && !e.metaKey) { e.preventDefault(); setDrawing(!Draw.on); }
  else if (Draw.on && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") { e.preventDefault(); drawUndo(); }
  else if (Draw.on && e.key === "Escape" && !document.fullscreenElement) setDrawing(false);
});

// chat da sala de voz (aparece no canto da live)
function lcMessage(m) {
  const who = authorOf(m);
  const row = el("div", "lc-msg");
  const av = avatarEl(who, "xs");
  const box = el("div", "lc-box");
  const nm = styledName(who, m.authorKey, "b");
  nm.onclick = (e) => openUserCard(e, m.authorKey, who);
  const txt = el("span", "lc-text");
  linkify(txt, m.text || "");
  box.append(nm, txt);
  if (m.image) { const img = el("img", "lc-img"); img.src = m.image; img.onclick = () => openLightbox(m.image); box.append(img); }
  row.append(av, box);
  return row;
}
function renderLiveChat() {
  const list = $("#lcList");
  const msgs = (S.messages[V.channel] || []).slice(-60);
  list.innerHTML = "";
  if (!msgs.length) list.append(el("div", "lc-empty", "Nenhuma mensagem ainda. Comente a transmissão."));
  for (const m of msgs) list.append(lcMessage(m));
  list.scrollTop = list.scrollHeight;
}
function openLiveChat() {
  if (!V.channel) return;
  $("#lcTitle").textContent = "Chat de " + (S.channels.find((c) => c.id === V.channel)?.name || "sala");
  if (S.messages[V.channel]) return renderLiveChat();
  S.socket.emit("history", V.channel, (list) => { S.messages[V.channel] = list || []; renderLiveChat(); });
}
$("#lcForm").onsubmit = (e) => {
  e.preventDefault();
  const text = $("#lcInput").value.trim();
  if (!text || !V.channel) return;
  S.socket.emit("message", { channelId: V.channel, text }, (r) => { if (!r?.ok) toast(r?.erro || "Não foi possível enviar."); });
  $("#lcInput").value = "";
};
$("#lcEmoji").onclick = (e) => openEmojiPicker(e.currentTarget, (t) => insertAtCursor($("#lcInput"), t));

// poe os filhos na ordem certa mexendo so no que mudou (mover um elemento reinicia a animacao e pausa video)
function syncChildren(parent, kids) {
  kids.forEach((k, i) => { if (parent.children[i] !== k) parent.insertBefore(k, parent.children[i] || null); });
  while (parent.children.length > kids.length) parent.lastElementChild.remove();
}
function tileFor(w) {
  let t = tiles.get(w.key);
  if (!t) {
    t = el("div", "tile");
    // a entrada anima uma vez so; depois o quadro pode mudar de lugar sem piscar
    t.addEventListener("animationend", (e) => { if (e.target === t && e.animationName === "tile-in") t.classList.add("shown"); });
    t.dataset.speak = w.u.id;
    t.onclick = () => {
      if (t.classList.contains("unwatched")) return watchLive(t.dataset.key, true);
      // duas lives lado a lado: clicar em uma expande ela
      if (t.classList.contains("duo")) { focusKey = w.key; V.focusPicked = true; return renderStage(); }
      focusKey = focusKey === w.key ? null : w.key;
      V.focusPicked = !!focusKey;
      renderStage();
    };
    t.ondblclick = () => liveDblClick(t.dataset.key);
    // botao direito num quadro da call: o mesmo menu do Discord (perfil, volume, desativar video, mover, desconectar...)
    if (!w.isMe) t.oncontextmenu = (e) => { e.preventDefault(); openUserMenu(e, w.u.uid, w.u); };
    t.dataset.uid = w.u.uid || "";
    tiles.set(w.key, t);
  }
  t.classList.toggle("screen", w.kind === "screen");
  t.classList.toggle("vid-hidden", w.kind === "cam" && !w.isMe && V.hideCam.has(w.u.uid));
  t.classList.toggle("mirror", w.isMe && w.kind === "cam");
  t.dataset.key = w.key;
  t._stream = w.stream || null;
  const video = t.querySelector("video");
  // a sua propria tela (tela ou janela): mostrar ela aqui cria o efeito de espelho infinito na transmissao
  const selfScreen = w.isMe && w.kind === "screen" && V.screenSrc !== "card" && !V.ownPreview;
  t.classList.toggle("self-share", selfScreen);
  if (selfScreen) {
    if (!t.querySelector(".ss-box")) {
      parkLiveBar(t);
      t.innerHTML = "";
      const box = el("div", "ss-box");
      box.innerHTML = '<i class="ph-bold ph-monitor-arrow-up"></i>';
      box.append(el("b", null, "Você está transmitindo sua tela"), el("span", null, "A prévia fica escondida para não virar um espelho infinito"));
      // o som do computador esta indo? o alto-falante acende quando tem som saindo
      box.append(el("small", "ss-snd"));
      const show = el("button", "btn ghost sm", "Mostrar prévia");
      show.type = "button";
      show.onclick = (e) => { e.stopPropagation(); V.ownPreview = true; renderStage(); };
      box.append(show);
      t.append(box);
    }
    const ssSnd = selfScreen && t.querySelector(".ss-snd");
    if (ssSnd) {
      const has = !!(V.screenAudioOut || V.screen?.getAudioTracks().length);
      if (ssSnd.dataset.has !== String(has)) {
        ssSnd.dataset.has = has;
        ssSnd.innerHTML = has ? '<i class="ph-fill ph-speaker-high" data-snd="me"></i>Som do computador indo junto' : '<i class="ph-fill ph-speaker-slash"></i>Sem som do computador';
      }
    }
  } else if (w.stream) {
    if (!video || video.srcObject !== w.stream) {
      parkLiveBar(t);
      t.innerHTML = "";
      const v = el("video");
      v.autoplay = true; v.playsInline = true; v.muted = true;
      v.srcObject = w.stream;
      v.play().catch(() => {});
      t.append(v);
    }
  } else if (video || !t.querySelector(".avatar")) {
    parkLiveBar(t);
    t.innerHTML = "";
    t.append(crowned(avatarEl(w.u, "lg"), w.u.uid, "lg"));
  }
  t.querySelector(".label")?.remove();
  const label = el("div", "label");
  if (w.kind === "screen") label.append(el("i", "live-dot"));
  label.append(el("span", null, w.kind === "screen" ? `Tela de ${w.u.name}` : w.u.name + (w.isMe ? " (você)" : "")));
  // transmissao de um amigo: alto-falante que acende quando o som dela esta chegando (ou riscado, sem som)
  if (w.kind === "screen" && !w.isMe) {
    const st = V.scrLevels.get(w.u.id);
    const snd = el("i", "tile-snd " + (st ? "ph-fill ph-speaker-high" : "ph-fill ph-speaker-slash mute") + (st?.on ? " on" : ""));
    if (st) snd.dataset.snd = w.u.id;
    snd.title = st ? "Som da transmissão" : "Esta transmissão está sem som";
    label.append(snd);
  }
  if (w.kind === "screen") liveHud(t, w);
  else t.querySelectorAll(":scope > .lv-top, :scope > .lv-bot").forEach((n) => n.remove());
  if (w.kind === "screen" && !w.isMe) streamControls(t, w.u);
  // live que a pessoa parou de assistir (como no Discord): o quadro fica na sala com "Assistir transmissao"
  const off = w.kind === "screen" && !w.isMe && V.unwatched.has(w.key);
  t.classList.toggle("unwatched", off);
  let cov = t.querySelector(":scope > .lv-watch");
  if (off) {
    if (!cov) {
      cov = el("div", "lv-watch");
      const go = el("button", "btn primary sm lv-watch-go");
      go.type = "button";
      go.innerHTML = '<i class="ph-bold ph-eye"></i>Assistir transmissão';
      go.onclick = (e) => { e.stopPropagation(); watchLive(t.dataset.key, true); };
      cov.append(el("span", "lv-pill", "AO VIVO"), el("div", "lv-watch-av"), el("b"), go);
      t.append(cov);
    }
    if (cov.dataset.uid !== (w.u.uid || w.u.id) + w.u.name) {
      cov.dataset.uid = (w.u.uid || w.u.id) + w.u.name;
      cov.querySelector(".lv-watch-av").replaceChildren(avatarEl(w.u, "lg"));
      cov.querySelector("b").textContent = `${w.u.name} está transmitindo`;
    }
  } else cov?.remove();
  if (w.kind === "cam" && !w.u.mic) label.insertAdjacentHTML("beforeend", I.micOff);
  if (w.kind === "cam" && w.u.deaf) label.insertAdjacentHTML("beforeend", I.headOff);
  t.append(label);
  return t;
}

function renderMediaButtons() {
  const micOn = V.micOn && !V.deaf;
  const prev = renderMediaButtons.prev;
  renderMediaButtons.prev = { micOn, deaf: V.deaf };
  // rodape padronizado (beta-ui item 8): mesmo desenho do Inicio (traco), mic mutado em vermelho
  $("#micBtn").innerHTML = micOn ? '<i class="ph ph-microphone"></i>' : '<i class="ph ph-microphone-slash"></i>';
  $("#micBtn").classList.toggle("off", !micOn);
  $("#deafBtn").innerHTML = V.deaf ? '<i class="ph ph-speaker-slash"></i>' : '<i class="ph ph-headphones"></i>';
  $("#deafBtn").classList.toggle("off", V.deaf);
  $("#cMic").innerHTML = micOn ? I.mic : I.micOff;
  $("#cMic").className = "ctl" + (micOn ? "" : " off");
  $("#cDeaf").innerHTML = V.deaf ? I.headOff : I.head;
  $("#cDeaf").className = "ctl" + (V.deaf ? " off" : "");
  $("#cCam").innerHTML = I.cam;
  $("#cCam").className = "ctl" + (V.cam ? " on" : "");
  $("#cScreen").innerHTML = I.screen;
  $("#cScreen").className = "ctl" + (V.screen ? " on" : "");
  // microfone/fone mudou de estado: o botao "pula" (depois de trocar as classes, para nao perder a animacao)
  if (prev) {
    const pop = (ids) => ids.forEach((id) => { const b = document.getElementById(id); if (!b) return; b.classList.remove("toggled"); void b.offsetWidth; b.classList.add("toggled"); });
    if (prev.micOn !== micOn) pop(["micBtn", "cMic"]);
    if (prev.deaf !== V.deaf) pop(["deafBtn", "cDeaf"]);
  }
}

// =====================================================================
// AUDIO: configuracoes estilo Discord (dispositivos, volumes, sensibilidade, aperte-para-falar)
// =====================================================================
const AUDIO_DEFAULTS = {
  inputId: "", outputId: "", camId: "",
  inVol: 100, outVol: 100,
  noise: true, echo: true, agc: true,
  mode: "voice", autoSens: true, sens: -50,
  pttKey: "", pttDelay: 200,
  sfxOn: true, sfxVol: 60, sfxStyle: "discord", musicVol: 60, sbOn: true, sbVol: 70,
  voiceHideMembers: false,
  users: {},
};
const audioCfg = () => (Profile.data.audio = { ...AUDIO_DEFAULTS, ...(Profile.data.audio || {}) });
let audioSaveTimer = null;
function saveAudio(patch) {
  Object.assign(audioCfg(), patch);
  try { Mic.sync(); } catch {} // o portao do microfone pega a sensibilidade/modo novos na hora
  clearTimeout(audioSaveTimer);
  audioSaveTimer = setTimeout(() => Profile.save({ audio: Profile.data.audio }), 300);
}

// nivel do filtro de ruido (configuracoes antigas so tinham liga/desliga)
// so tres opcoes: IA (DeepFilterNet3), a do navegador e desligada. Os modos antigos viram a IA.
const noiseMode = (c) => (c.noise === false || c.noiseMode === "off" ? "off" : c.noiseMode === "navegador" ? "navegador" : "ia");

// Microfone: aparelho -> volume de entrada -> portao (sensibilidade/PTT) -> o que os amigos recebem
const Mic = {
  ctx: null, raw: null, src: null, inGain: null, gate: null, dest: null, an: null, buf: null, timer: null,
  open: false, level: -100, holdUntil: 0, floor: -70, _ptt: false, monitor: null, users: 0, wgate: false, building: null,

  // aperte-para-falar: avisa o portao no motor de audio na hora
  get ptt() { return this._ptt; },
  set ptt(v) { v = !!v; if (v === this._ptt) return; this._ptt = v; if (this.wgate) this.gate.port.postMessage({ ptt: v }); },

  get out() {
    if (this.direct && this.raw) {
      // modo direto: a faixa do proprio microfone (copia), sem passar pelo motor de audio
      const rt = this.raw.getAudioTracks()[0];
      if (rt && this.dstream?._raw !== rt) {
        this.dstream?.getTracks().forEach((t) => t.stop());
        const t = rt.clone();
        t.contentHint = "speech";
        t.enabled = false; // o portao abre (gateDirect)
        this.dstream = new MediaStream([t]);
        this.dstream._raw = rt;
      }
      if (this.dstream) return this.dstream;
    }
    // voz: o codificador usa o modo de fala do Opus
    for (const t of this.dest?.stream?.getAudioTracks() || []) if (t.contentHint !== "speech") t.contentHint = "speech";
    return this.dest?.stream || null;
  },

  // modo direto (02-12-2026): a voz da ro saia a 66-94% da velocidade real (o motor de audio do microfone andava
  // atrasado com o PC ocupado, mesmo ja no filtro mais leve; rede com 0% de perda) -> picotada para todos, "de vez em
  // quando". Ultimo degrau da protecao da voz: a faixa do microfone vai direto para a call pelo caminho nativo do
  // WebRTC (que nao depende do motor de audio), com o filtro de ruido do navegador. O motor continua rodando so para
  // decidir quando o microfone abre (portao/aperte-para-falar) e para o medidor; o portao so liga/desliga a faixa.
  direct: false, dstream: null, dtimer: null, gateAt: 0,
  // reabre o microfone: no direto com o filtro do navegador na propria faixa (a IA so age dentro do motor);
  // na volta, com o filtro de IA da pessoa de novo. A call troca a faixa sem ninguem sair.
  async setDirect(on) {
    on = !!on;
    if (on === this.direct) return;
    this.direct = on;
    clearInterval(this.dtimer);
    this.dtimer = on ? setInterval(() => this.gateDirect(), 20) : null;
    // saindo do direto: a copia do microfone fecha antes de reabrir (senao o Chrome reaproveita o tratamento do navegador
    // e a IA ficava junto com o filtro do navegador = voz robotica)
    if (!on) { this.dstream?.getTracks().forEach((t) => t.stop()); this.dstream = null; }
    if (this.raw) await this.openDevice();
    micTrackChanged();
  },
  gateDirect() {
    const t = this.direct ? this.dstream?.getAudioTracks()[0] : null;
    if (!t) return;
    // se o motor parar de responder (300 ms sem noticia do portao), segue o mudo/aperte-para-falar e manda a voz assim mesmo
    const fresh = performance.now() - this.gateAt < 300 || !this.wgate;
    const open = fresh ? this.open : audioCfg().mode === "ptt" ? this._ptt : true;
    const on = !!V.micOn && open;
    if (t.enabled !== on) t.enabled = on;
  },

  async start() {
    this.users++;
    const ctx = micCtx();
    if (!this.dest) { this.building ||= this.build(ctx); await this.building; }
    this.applyGain();
    if (!this.raw) await this.openDevice();
    this.sync();
    if (!this.wgate && !this.timer) this.timer = setInterval(() => this.tick(), 10);
    return !!this.raw;
  },

  async build(ctx) {
    if (await this.buildLinha().catch((e) => { console.warn("linha da voz", e); this.dropLinha(); return false; })) { this.building = null; return; }
    try {
      this.inGain = ctx.createGain();
      this.post = ctx.createGain();
      // atraso de 40 ms antes do corte: o microfone abre antes da palavra chegar (nao come o comeco das silabas, igual ao Discord)
      this.pre = ctx.createDelay(0.2); this.pre.delayTime.value = 0.04;
      // portao (detecao de voz) no motor de audio, como no Discord: decide a cada 2,7 ms sem depender da tela,
      // que atrasava ate 100 ms com o PC ocupado e comia o comeco das palavras. Se nao der, usa o antigo.
      try {
        await ctx.audioWorklet.addModule("/vendor/agc/gate-worklet.js");
        const g = new AudioWorkletNode(ctx, "lobby-gate", { numberOfInputs: 2, numberOfOutputs: 1, outputChannelCount: [1], channelCount: 1, channelCountMode: "explicit" });
        g.port.onmessage = (e) => { const d = e.data || {}; this.level = d.level; this.floor = d.floor; this.open = !!d.open; this.gateAt = performance.now(); this.gateDirect(); Meter.update(); };
        this.post.connect(g, 0, 0);
        this.pre.connect(g, 0, 1);
        this.gate = g; this.wgate = true;
      } catch (e) {
        console.warn("portao no motor de audio", e);
        this.gate = ctx.createGain(); this.gate.gain.value = 0;
        this.an = ctx.createAnalyser(); this.an.fftSize = 1024; this.buf = new Float32Array(this.an.fftSize);
        this.post.connect(this.an);
        this.pre.connect(this.gate);
        this.wgate = false;
      }
      const dest = ctx.createMediaStreamDestination();
      this.gate.connect(dest);
      this.post.connect(this.pre);
      this.dest = dest;
    } finally { this.building = null; }
  },

  // ===== linha propria da voz (04-12-2026, public/vendor/agc/voz-worker.js) =====
  // O microfone e tratado num worker no ritmo do proprio microfone, nao no motor de audio (que com o PC ocupado
  // pulava tempo: voz a ~65% = picotada, e a troca para o modo direto deixava passar o ruido). Mesmos filtros de antes.
  // Se nao der (navegador sem o recurso, erro), tudo continua pelo motor de audio como antes.
  linha: null, linhaT: 0, linhaOff: false,
  linhaPode() {
    return !this.linhaOff && typeof MediaStreamTrackProcessor === "function" && typeof MediaStreamTrackGenerator === "function"
      && typeof AudioData === "function" && typeof Worker === "function" && !localStorage.getItem("lobbyVozMotor");
  },
  // relogio de quem trata a voz (linha ou motor de audio), para a protecao da voz e o registro
  get motorT() { return this.linha ? this.linhaT : this.ctx?.currentTime ?? null; },
  linhaAsk(msg, want, ms = 8000) {
    const l = this.linha;
    return new Promise((ok, no) => {
      const tm = setTimeout(() => { l.wait.delete(f); no(new Error("linha sem resposta")); }, ms);
      const f = (d) => { const r = want(d); if (r === undefined) return false; clearTimeout(tm); (r instanceof Error ? no : ok)(r); return true; };
      l.wait.add(f);
      l.w.postMessage(msg);
    });
  },
  async buildLinha() {
    if (!this.linhaPode()) return false;
    const w = new Worker("/vendor/agc/voz-worker.js", { type: "module" });
    const gen = new MediaStreamTrackGenerator({ kind: "audio" });
    gen.contentHint = "speech";
    const l = this.linha = { w, gen, wait: new Set() };
    w.onmessage = (e) => this.linhaMsg(e.data || {});
    w.onerror = (e) => { console.warn("linha da voz parou", e?.message); this.linhaCaiu(); };
    w.postMessage({ writable: gen.writable }, [gen.writable]);
    await this.linhaAsk({ load: ["/vendor/agc/agc-worklet.js", "/vendor/agc/gate-worklet.js"], agcOptions: { target: -17, maxGain: 30, floor: -56 } },
      (d) => (d.from === "voz" && d.ready ? true : d.from === "voz" && d.error ? new Error(d.error) : undefined));
    const port = (to) => ({ postMessage: (msg) => w.postMessage({ to, msg }) });
    this.gate = { port: port("gate") };
    this.agc = { port: port("agc") };
    this.wgate = true;
    this.dest = { stream: new MediaStream([gen]) };
    return true;
  },
  linhaMsg(d) {
    const l = this.linha;
    if (!l) return;
    if (typeof d.t === "number") this.linhaT = d.t;
    for (const f of l.wait) if (f(d)) { l.wait.delete(f); return; }
    if (d.from === "gate" && d.data) {
      const g = d.data;
      this.level = g.level; this.floor = g.floor; this.open = !!g.open; this.gateAt = performance.now(); this.gateDirect(); Meter.update();
    } else if (d.from === "den" && d.data?.type === "slow" && !this.aiFallback) {
      console.warn("IA de ruido pesada demais neste PC: trocando pela leve", d.data);
      this.aiFallback = "leve";
      if (this.raw) this.openDevice();
    } else if (d.from === "den" && d.error) {
      console.warn("filtro de ruido parou: " + d.name, d.error);
      if (d.name) this.nodes[d.name] = null;
      if (this.raw) this.openDevice();
    } else if (d.from === "voz" && d.error) {
      console.warn("linha da voz", d.error);
      this.linhaCaiu();
    }
  },
  dropLinha() {
    try { this.linha?.w.terminate(); } catch {}
    try { this.linha?.gen.stop(); } catch {}
    this.linha = null; this.linhaOff = true;
    this.gate = this.agc = this.dest = null; this.wgate = false;
    this.agc = undefined;
  },
  // a linha caiu no meio da call: volta para o motor de audio e a call troca a faixa sem ninguem sair
  async linhaCaiu() {
    if (!this.linha) return;
    this.dropLinha();
    this.nodes = {};
    diag("voz-linha", { caiu: true });
    await this.build(micCtx());
    this.applyGain();
    if (this.raw) await this.openDevice();
    micTrackChanged();
  },
  // escolhe a IA dentro da linha (mesma ordem de reserva: ultra -> forte -> leve -> sem IA)
  wasm: {},
  async linhaDen(mode) {
    if (mode !== "forte" && mode !== "leve" && mode !== "ultra") return null;
    if (this.nodes[mode] !== undefined) return this.nodes[mode];
    this.nodes[mode] = null;
    let spec;
    try {
      if (mode === "ultra") {
        this.wasm.ultra ||= await WebAssembly.compileStreaming(fetch("/vendor/dfn3/df_bg.wasm")).catch(async () => WebAssembly.compile(await (await fetch("/vendor/dfn3/df_bg.wasm")).arrayBuffer()));
        spec = { name: "ultra", url: "/vendor/dfn3/worklet.js", cls: "deepfilternet-processor", options: { wasmModule: this.wasm.ultra, attenuationLimit: 30 } };
      } else if (mode === "forte") {
        this.wasm.forte ||= await (await fetch("/vendor/rnnoise/gtcrn.wasm")).arrayBuffer();
        spec = { name: "forte", url: "/vendor/rnnoise/gtcrnProcessor.js", cls: "@sapphi-red/web-noise-suppressor/gtcrn", options: { maxChannels: 1, wasmBinary: this.wasm.forte }, ready: "processor" };
      } else {
        const simd = WebAssembly.validate(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11]));
        this.wasm.leve ||= await (await fetch(simd ? "/vendor/rnnoise/rnnoise_simd.wasm" : "/vendor/rnnoise/rnnoise.wasm")).arrayBuffer();
        spec = { name: "leve", url: "/vendor/rnnoise/workletProcessor.js", cls: "@sapphi-red/web-noise-suppressor/rnnoise", options: { maxChannels: 1, wasmBinary: this.wasm.leve }, ready: "processor" };
      }
      await this.linhaAsk({ den: spec }, (d) => (d.from === "voz" && d.den === spec.name ? true : d.from === "den" && d.error ? new Error(d.error) : undefined), 15000);
      this.nodes[mode] = { linha: true, name: mode };
      this.linha.den = mode;
    } catch (e) {
      console.warn("filtro de ruido " + mode, e);
      this.nodes[mode] = null;
      if (mode === "ultra") return this.linhaDen("forte");
      if (mode === "forte") return this.linhaDen("leve");
    }
    return this.nodes[mode];
  },

  // manda para o portao as configuracoes atuais (modo, sensibilidade, IA ligada)
  sync() {
    if (!this.wgate) return;
    const c = audioCfg();
    this.gate.port.postMessage({ cfg: { mode: c.mode === "ptt" ? "ptt" : "voice", autoSens: !!c.autoSens, sens: Number(c.sens), aiOn: !!this.aiOn, pttDelay: (Number(c.pttDelay) || 0) / 1000 }, ptt: this._ptt });
  },

  // filtro de ruido com IA:
  //  "forte" = GTCRN (rede neural mais nova, tira ate teclado, TV e cachorro; o mais perto do Krisp do Discord)
  //  "leve"  = RNNoise (mais antigo, gasta menos o PC)
  // se a IA nao carregar, cai para o filtro do navegador
  nodes: {},
  async denoiser(mode) {
    if (this.linha) return this.linhaDen(mode);
    if (mode !== "forte" && mode !== "leve" && mode !== "ultra") return null;
    if (this.nodes[mode] !== undefined) return this.nodes[mode];
    this.nodes[mode] = null;
    const ctx = micCtx();
    if (ctx.sampleRate !== 48000 || !ctx.audioWorklet) return null;
    try {
      if (mode === "ultra") {
        // DeepFilterNet3: mesma ideia do Krisp (rede neural treinada em milhares de horas de ruido, quadros de 10 ms, filtra o espectro inteiro)
        const mod = await WebAssembly.compileStreaming(fetch("/vendor/dfn3/df_bg.wasm")).catch(async () => WebAssembly.compile(await (await fetch("/vendor/dfn3/df_bg.wasm")).arrayBuffer()));
        await ctx.audioWorklet.addModule("/vendor/dfn3/worklet.js");
        this.nodes.ultra = new AudioWorkletNode(ctx, "deepfilternet-processor", { numberOfInputs: 1, numberOfOutputs: 1, channelCount: 1, channelCountMode: "explicit", processorOptions: { wasmModule: mod, attenuationLimit: 30 } });
      } else if (mode === "forte") {
        const wasm = await (await fetch("/vendor/rnnoise/gtcrn.wasm")).arrayBuffer();
        await ctx.audioWorklet.addModule("/vendor/rnnoise/gtcrnProcessor.js");
        this.nodes.forte = new AudioWorkletNode(ctx, "@sapphi-red/web-noise-suppressor/gtcrn", { processorOptions: { maxChannels: 1, wasmBinary: wasm }, channelCount: 1, channelCountMode: "explicit" });
      } else {
        const simd = WebAssembly.validate(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11]));
        const wasm = await (await fetch(simd ? "/vendor/rnnoise/rnnoise_simd.wasm" : "/vendor/rnnoise/rnnoise.wasm")).arrayBuffer();
        await ctx.audioWorklet.addModule("/vendor/rnnoise/workletProcessor.js");
        this.nodes.leve = new AudioWorkletNode(ctx, "@sapphi-red/web-noise-suppressor/rnnoise", { processorOptions: { maxChannels: 1, wasmBinary: wasm }, channelCount: 1, channelCountMode: "explicit" });
      }
    } catch (e) {
      console.warn("filtro de ruido " + mode, e);
      this.nodes[mode] = null;
      if (mode === "ultra") return this.denoiser("forte");
      if (mode === "forte") return this.denoiser("leve");
    }
    // se a IA travar no meio da call, a voz nao fica muda: volta sozinha para o filtro do navegador
    const n = this.nodes[mode];
    if (n) n.onprocessorerror = (e) => { console.warn("filtro de ruido parou: " + mode, e); this.nodes[mode] = null; if (this.raw) this.openDevice(); };
    if (n && mode === "ultra") n.port.onmessage = (e) => {
      if (e.data?.type !== "slow" || this.aiFallback) return;
      console.warn("IA de ruido pesada demais neste PC: trocando pela leve", e.data);
      this.aiFallback = "leve";
      if (this.raw) this.openDevice();
    };
    return this.nodes[mode];
  },

  async openDevice() {
    const c = audioCfg();
    const mode = noiseMode(c);
    // maxima: GTCRN e depois RNNoise (o segundo limpa o chiado que o primeiro deixa)
    // a IA pesada (DeepFilterNet) troca sozinha pela leve (RNNoise) se este PC nao der conta dela em tempo real
    // O filtro e o RNNoise: nos testes foi o que menos mexe na voz (o DeepFilterNet engolia de 5 a 10% da fala
    // de quem tem microfone baixo e deixava a voz abafada)
    // GTCRN (medido 30-11: tira ~20 dB de ruido contra ~8 do RNNoise, sem comer fala, inclusive com microfone baixo);
    // se nao carregar, o proprio denoiser cai para o RNNoise
    // modo direto: a voz nao passa pelo motor, entao a IA nao teria efeito; fica o filtro do navegador na propria faixa
    const chain = mode === "ia" && !this.direct ? [await this.denoiser(this.aiFallback || "forte")].filter(Boolean) : [];
    let rnn = chain[0] || null;
    const constraints = (withId) => ({
      audio: {
        deviceId: withId && c.inputId ? { exact: c.inputId } : undefined,
        // com a IA ligada, o filtro do navegador fica desligado (os dois juntos deixam a voz "robotica")
        // o ajuste automatico do navegador aumenta o ruido nas pausas antes da IA; com a IA ele e feito depois dela
        // com a IA, o ajuste de volume e so o nosso (depois dela): o do navegador junto aumentava o ruido antes do filtro
        // e os dois em serie faziam o volume "bombear" (variacao de 10 dB medida contra 4,5 dB so com o nosso)
        echoCancellation: c.echo, noiseSuppression: mode !== "off" && !rnn, autoGainControl: !!c.agc && !rnn,
        channelCount: 1, sampleRate: 48000,
      },
    });
    let raw = null;
    // o Chrome reaproveita o microfone que ja esta aberto com o tratamento antigo: se o filtro/ajuste do navegador
    // muda (ex.: entrar ou sair do modo direto), fecha o antigo antes (02-12-2026: o direto saia sem filtro nenhum)
    const was = this.raw?.getAudioTracks()[0]?.getSettings?.(), want = constraints(true).audio;
    if (was && (was.noiseSuppression !== want.noiseSuppression || was.autoGainControl !== want.autoGainControl || was.echoCancellation !== want.echoCancellation)) {
      this.src?.disconnect();
      this.raw.getTracks().forEach((t) => t.stop());
    }
    try { raw = await navigator.mediaDevices.getUserMedia(constraints(true)); }
    catch { try { raw = await navigator.mediaDevices.getUserMedia(constraints(false)); } catch { raw = null; } }
    this.src?.disconnect();
    this.raw?.getTracks().forEach((t) => t.stop());
    this.raw = raw;
    if (this.linha) {
      // linha propria: o microfone vai para o worker; a IA escolhida (ou nenhuma) entra no lugar da anterior
      const l = this.linha, tr = raw?.getAudioTracks()[0];
      this.src = null;
      this.rnn = rnn;
      const want = rnn?.name || "";
      if (l.den !== want) {
        if (!want) { await this.linhaAsk({ den: null }, (d) => (d.from === "voz" && "den" in d ? true : undefined)).catch(() => {}); l.den = ""; }
        else { const keep = this.nodes[want]; this.nodes[want] = undefined; await this.linhaDen(want); if (keep && this.nodes[want]) this.nodes[want] = keep; }
      }
      this.rnn = rnn = want ? this.nodes[want] || null : null;
      l.w.postMessage({ hpOn: mode !== "off", inVol: audioCfg().inVol / 100 });
      this.agc.port.postMessage({ on: !!((rnn || (this.direct && mode === "ia")) && c.agc) });
      if (tr) { const pr = new MediaStreamTrackProcessor({ track: tr, maxBufferSize: 50 }); l.w.postMessage({ readable: pr.readable }, [pr.readable]); }
      else l.w.postMessage({ stopInput: true });
      this.aiOn = !!rnn;
      this.sync();
      if (this.direct) micTrackChanged();
      return !!raw;
    }
    this.src = raw ? micCtx().createMediaStreamSource(raw) : null;
    for (const n of Object.values(this.nodes)) { try { n?.disconnect(); } catch {} }
    this.rnn = rnn;
    const ctx = micCtx();
    // corta o zumbido grave (ventilador, ar-condicionado, fonte do PC) antes da IA
    if (!this.hp) { this.hp = ctx.createBiquadFilter(); this.hp.type = "highpass"; this.hp.frequency.value = 85; this.hp.Q.value = 0.7; }
    // ajuste automatico de volume DEPOIS da IA (como no Discord): leva a fala para um volume certo,
    // so mede enquanto a pessoa fala (o silencio nao e aumentado) e tem limitador para nao estourar
    // o no de volume fica sempre no caminho: com a IA ele ajusta o volume; sem ela so o limitador age (a voz nunca estoura,
    // nem com o volume de entrada em 200% e o ajuste do navegador ligado)
    const agc = await this.agcNode();
    // no modo direto o ajuste continua ligado como estava (nao manda nada, mas guarda o volume certo): na volta para
    // a voz normal ela ja sai no volume certo, sem ficar baixa uns segundos
    agc?.port.postMessage({ on: !!((rnn || (this.direct && mode === "ia")) && c.agc) });
    for (const n of [this.hp]) { try { n.disconnect(); } catch {} }
    try { this.inGain.disconnect(); } catch {}
    if (this.agc) { try { this.agc.disconnect(); } catch {} }
    if (agc) this.inGain.connect(agc).connect(this.post); else this.inGain.connect(this.post);
    if (this.src) {
      let node = this.src;
      if (mode !== "off") { node.connect(this.hp); node = this.hp; }
      for (const d of chain) { node.connect(d); node = d; }
      node.connect(this.inGain);
    }
    this.aiOn = !!rnn;
    this.sync();
    if (this.direct) micTrackChanged(); // modo direto: microfone novo = faixa nova na call
    return !!raw;
  },

  // no do ajuste automatico (carrega uma vez; se falhar, a voz passa direto)
  async agcNode() {
    if (this.linha) return this.agc;
    if (this.agc !== undefined) return this.agc;
    this.agc = null;
    try {
      const ctx = micCtx();
      await ctx.audioWorklet.addModule("/vendor/agc/agc-worklet.js");
      this.agc = new AudioWorkletNode(ctx, "lobby-agc", { numberOfInputs: 1, numberOfOutputs: 1, channelCount: 1, channelCountMode: "explicit", processorOptions: { target: -17, maxGain: 30, floor: -56 } });
    } catch (e) { console.warn("ajuste de volume", e); this.agc = null; }
    return this.agc;
  },

  stop(force = false) {
    this.users = Math.max(0, this.users - 1);
    if (this.users && !force) return;
    this.users = 0;
    clearInterval(this.timer);
    this.timer = null;
    this.setMonitor(false);
    this.src?.disconnect();
    this.raw?.getTracks().forEach((t) => t.stop());
    this.dstream?.getTracks().forEach((t) => t.stop());
    this.raw = this.src = this.dstream = null;
    this.open = false;
    this._ptt = false;
    if (this.wgate) this.gate.port.postMessage({ reset: true });
    else if (this.gate) this.gate.gain.value = 0;
  },

  applyGain() {
    if (this.linha) return this.linha.w.postMessage({ inVol: audioCfg().inVol / 100 });
    if (this.inGain) this.inGain.gain.value = audioCfg().inVol / 100;
  },

  threshold() {
    const c = audioCfg();
    // com a IA o fundo fica quase mudo: sem esse piso, os restinhos de ruido abriam o microfone
    return c.autoSens ? Math.min(-30, (this.aiOn ? -58 : Math.max(-65, this.floor + 10))) : c.sens;
  },

  tick() {
    if (!this.an) return;
    this.an.getFloatTimeDomainData(this.buf);
    let sum = 0;
    for (let i = 0; i < this.buf.length; i++) sum += this.buf[i] * this.buf[i];
    const db = Math.max(-100, 20 * Math.log10(Math.sqrt(sum / this.buf.length) + 1e-9));
    this.level = db;
    // ruido de fundo: desce rapido, sobe devagar (para a sensibilidade automatica)
    this.floor = db < this.floor ? this.floor * 0.9 + db * 0.1 : this.floor + 0.015;
    const c = audioCfg();
    const now = performance.now();
    let want;
    if (c.mode === "ptt") want = this.ptt || now < this.holdUntil;
    else {
      if (db > this.threshold()) this.holdUntil = now + 450;
      want = now < this.holdUntil;
    }
    if (want !== this.open) {
      this.open = want;
      this.gate.gain.setTargetAtTime(want ? 1 : 0, micCtx().currentTime, want ? 0.003 : 0.08);
    }
    Meter.update();
  },

  // ouvir o proprio microfone (teste)
  setMonitor(on) {
    // o microfone roda no motor proprio (sem saida de som): para ouvir, a voz pronta vai para o motor dos sons
    if (on && !this.monitor && this.dest) { this.monitor = audioCtx().createMediaStreamSource(this.dest.stream); this.monitor.connect(audioCtx().destination); }
    if (!on && this.monitor) { try { this.monitor.disconnect(); } catch {} this.monitor = null; }
  },
};

// aperte-para-falar (funciona com a janela do Lobby em foco)
window.addEventListener("keydown", (e) => {
  const c = audioCfg();
  if (Settings.recordingKey) return;
  if (c.mode !== "ptt" || !c.pttKey || e.code !== c.pttKey || e.repeat) return;
  const typing = /^(INPUT|TEXTAREA)$/.test(document.activeElement?.tagName) && e.key.length === 1;
  if (typing) return;
  Mic.ptt = true;
  if (V.channel) Sfx.play("pttOn");
});
window.addEventListener("keyup", (e) => {
  const c = audioCfg();
  if (c.mode === "ptt" && e.code === c.pttKey && Mic.ptt) { Mic.ptt = false; Mic.holdUntil = performance.now() + c.pttDelay; if (V.channel) Sfx.play("pttOff"); }
});
window.addEventListener("blur", () => { Mic.ptt = false; });

// saida: aparelho e volumes (geral x por pessoa)
const uidOfPeer = (peerId) => (S.voice[V.channel] || []).find((u) => u.id === peerId)?.uid;
function applyOutput(peer) {
  const c = audioCfg();
  const per = c.users[uidOfPeer(peer.id)] ?? 100;
  const v = (c.outVol / 100) * (per / 100);
  // acima de 100% (ate 200%, como no Discord): a voz passa pelo motor de audio com um limitador
  if (v > 1 && peer.audioEl.srcObject && !peer.voiceNodes) {
    try {
      const ctx = audioCtx();
      const src = ctx.createMediaStreamSource(peer.audioEl.srcObject);
      const gain = ctx.createGain();
      const lim = ctx.createDynamicsCompressor();
      lim.threshold.value = -2; lim.knee.value = 0; lim.ratio.value = 20; lim.attack.value = 0.002; lim.release.value = 0.12;
      src.connect(gain).connect(lim).connect(ctx.destination);
      peer.voiceNodes = { src, gain, lim, stream: peer.audioEl.srcObject };
    } catch (e) { console.warn("volume acima de 100%", e); }
  }
  if (peer.voiceNodes && (v <= 1 || peer.voiceNodes.stream !== peer.audioEl.srcObject)) { try { peer.voiceNodes.src.disconnect(); peer.voiceNodes.lim.disconnect(); } catch {} peer.voiceNodes = null; }
  if (peer.voiceNodes) { peer.voiceNodes.gain.gain.value = V.deaf ? 0 : v; peer.audioEl.volume = 1; peer.audioEl.muted = true; }
  else { peer.audioEl.volume = Math.max(0, Math.min(1, v)); peer.audioEl.muted = V.deaf; }
  if (peer.audioEl.setSinkId && (peer.audioEl.sinkId || "") !== (c.outputId || "")) peer.audioEl.setSinkId(c.outputId || "").catch(() => {});
  const g = peer.gameAudioEl;
  // volume da transmissao (separado da voz, como no Discord): 100% = um pouco acima do volume cru, porque o som do PC chega baixo
  const sv = V.unwatched?.has(peer.id + ":screen") ? 0 : (c.streamUsers?.[uidOfPeer(peer.id)] ?? 100) / 100;
  if (peer.gameNodes) peer.gameNodes.gain.gain.value = V.deaf ? 0 : (c.outVol / 100) * sv * 2;
  if (g) {
    g.volume = peer.gameNodes ? 1 : Math.min(1, peer.audioEl.volume * sv);
    g.muted = !!peer.gameNodes || V.deaf;
    if (g.setSinkId && (g.sinkId || "") !== (c.outputId || "")) g.setSinkId(c.outputId || "").catch(() => {});
  }
}
function applyOutputAll() {
  for (const p of V.peers.values()) applyOutput(p);
  window.KittyMusic?.applyVolume?.();
  const c = audioCfg();
  if (V.audioCtx?.setSinkId) V.audioCtx.setSinkId(c.outputId || "").catch(() => {});
}

// volume de uma pessoa (botao direito no nome ou no quadro dela)
// volume da musica da KittyBot (so para voce): botao direito nela ou no cartao dela
function setMusicVol(v) {
  saveAudio({ musicVol: Math.max(0, Math.min(100, Math.round(v))) });
  window.KittyMusic?.applyVolume?.();
  const k = $("#kittyVol"); if (k) k.value = audioCfg().musicVol;
}
function kittyVolumeControl() {
  const wrap = el("div", "kvol");
  const lab = el("label", null, "");
  const r = Object.assign(el("input"), { type: "range", min: 0, max: 100, value: audioCfg().musicVol ?? 60 });
  const mute = el("button", "icon-btn");
  mute.type = "button";
  const paint = () => {
    const v = Number(r.value);
    lab.textContent = `Volume da música: ${v}%`;
    mute.innerHTML = `<i class="ph ${v === 0 ? "ph-speaker-slash" : v < 40 ? "ph-speaker-low" : "ph-speaker-high"}"></i>`;
    mute.title = v === 0 ? "Ligar a música" : "Silenciar a música";
  };
  r.oninput = () => { setMusicVol(Number(r.value)); paint(); };
  mute.onclick = () => {
    const v = audioCfg().musicVol ?? 60;
    if (v === 0) setMusicVol(audioCfg().musicVolAntes || 60);
    else { saveAudio({ musicVolAntes: v }); setMusicVol(0); }
    r.value = audioCfg().musicVol;
    paint();
  };
  paint();
  const row = el("div", "kvol-row");
  row.append(mute, r);
  wrap.append(lab, row, el("span", "hint", "Só muda para você. A música continua para a sala."));
  return wrap;
}
function openKittyVolume(e) {
  document.querySelector(".uvol")?.remove();
  const box = el("div", "uvol");
  box.append(el("b", null, "KittyBot"), kittyVolumeControl());
  // tirar a KittyBot da chamada (para a musica e limpa a fila)
  if (V.channel && S.voice[V.channel]?.some((u) => u.uid === "bot:kitty")) {
    const out = el("button", "btn danger kvol-out");
    out.type = "button";
    out.innerHTML = '<i class="ph-bold ph-phone-disconnect"></i> Desconectar da chamada';
    out.onclick = () => { box.remove(); S.socket.emit("music-cmd", { text: "/parar" }, () => {}); };
    box.append(out);
  }
  const x = Math.min(e.clientX, innerWidth - 270), y = Math.min(e.clientY, innerHeight - 150);
  box.style.left = x + "px";
  box.style.top = y + "px";
  document.body.append(box);
  setTimeout(() => document.addEventListener("pointerdown", function off(ev) {
    if (!box.contains(ev.target)) { box.remove(); document.removeEventListener("pointerdown", off); }
  }), 0);
}


// medidor de volume na tela de configuracoes
const Meter = {
  update() {
    const bar = document.getElementById("meterFill");
    if (!bar || $("#settings")?.open !== true) return;
    const pct = (db) => Math.max(0, Math.min(100, (db + 100)));
    bar.style.width = pct(Mic.level) + "%";
    bar.classList.toggle("open", Mic.open);
    const mark = document.getElementById("meterMark");
    if (mark) mark.style.left = pct(Mic.threshold()) + "%";
  },
};

// indicador de quem esta falando (os outros) e eu (pelo portao do microfone)
function watchLevel(key, stream, map = V.levels) {
  try {
    const ctx = audioCtx();
    const src = ctx.createMediaStreamSource(stream);
    const an = ctx.createAnalyser();
    an.fftSize = 512;
    src.connect(an);
    an.fftSize = 1024;
    an.smoothingTimeConstant = 0;
    map.get(key)?.src?.disconnect();
    map.set(key, { src, an, buf: new Float32Array(an.fftSize), lvl: 0, until: 0, on: false });
  } catch {}
}
// Quem esta falando: o audio que chega ja vem "fechado" quando a pessoa fica quieta (portao do microfone dela),
// entao um limiar baixo pega ate quem fala baixinho. Acende rapido e segura 350 ms depois da ultima silaba,
// para a borda verde nao piscar entre as palavras.
const SPEAK_ON_DB = -50, SPEAK_HOLD = 350;
const speakState = new Map();
function markSpeaking(id, on) {
  if (speakState.get(id) === on) return;
  speakState.set(id, on);
  document.querySelectorAll(`[data-speak="${CSS.escape(id)}"]`).forEach((n) => { n.classList.toggle("speaking", on); AvPlay.syncIn(n); });
  if (V.liveMode === "cinema") paintSpeakChip();
}
// a lista e os quadros sao redesenhados: devolve o estado atual para os elementos novos
function reapplySpeaking() { for (const [id, on] of speakState) if (on) document.querySelectorAll(`[data-speak="${CSS.escape(id)}"]`).forEach((n) => { n.classList.add("speaking"); AvPlay.syncIn(n); }); }
function speakTick() {
  if (V.channel) {
    const now = performance.now();
    markSpeaking(S.me.id, V.micOn && !V.deaf && Mic.open);
    for (const [key, st] of V.levels) {
      st.an.getFloatTimeDomainData(st.buf);
      let sum = 0;
      for (let i = 0; i < st.buf.length; i++) sum += st.buf[i] * st.buf[i];
      const db = 20 * Math.log10(Math.sqrt(sum / st.buf.length) + 1e-9);
      if (db > SPEAK_ON_DB) st.until = now + SPEAK_HOLD;
      markSpeaking(key, now < st.until);
    }
    reapplySpeaking(); // elementos redesenhados (lista/quadros) ganham o estado atual
    // som da transmissao de cada amigo: o alto-falante do quadro acende quando tem som chegando
    // e o meu: o som do computador que esta indo na minha transmissao
    const tx = V.screen ? V.screenAudioOut || V.screen.getAudioTracks()[0] || null : null;
    if ((V.txTap?.track || null) !== tx) {
      try { V.txTap?.src.disconnect(); } catch {}
      V.txTap = null;
      if (tx) try {
        const ctx = audioCtx(), src = ctx.createMediaStreamSource(new MediaStream([tx])), an = ctx.createAnalyser();
        an.fftSize = 1024; src.connect(an);
        V.txTap = { track: tx, src, an, buf: new Float32Array(1024), until: 0, on: false };
      } catch {}
    }
    for (const [id, st] of [...V.scrLevels, ...(V.txTap ? [["me", V.txTap]] : [])]) {
      st.an.getFloatTimeDomainData(st.buf);
      let sum = 0;
      for (let i = 0; i < st.buf.length; i++) sum += st.buf[i] * st.buf[i];
      if (20 * Math.log10(Math.sqrt(sum / st.buf.length) + 1e-9) > -55) st.until = now + 250;
      const on = now < st.until;
      // aceso: confere sempre (o quadro pode ter sido redesenhado); apagado: so quando muda
      if (on || st.on !== on) document.querySelectorAll(`[data-snd="${CSS.escape(id)}"]`).forEach((n) => n.classList.toggle("on", on));
      st.on = on;
    }
    SysGate.tick(now);
  } else if (speakState.size) speakState.clear();
}
// ---------- som do computador na transmissao SEM as vozes da call ----------
// O som do PC inclui o que o proprio Lobby toca (as vozes dos amigos). Aqui no PC de quem transmite
// a gente sabe exatamente quando uma voz esta tocando: nesses momentos o som da transmissao fica MUDO.
// Ele vai com 80 ms de atraso, para o corte chegar antes da voz. Ninguem se ouve de volta.
const SysGate = {
  wrap(track) {
    this.stop();
    const ctx = audioCtx();
    const src = ctx.createMediaStreamSource(new MediaStream([track]));
    const gain = ctx.createGain();
    const dest = ctx.createMediaStreamDestination();
    src.connect(gain).connect(dest);
    this.gain = gain; this.parts = [src, gain, dest]; this.until = 0; this.open = true;
    const out = dest.stream.getAudioTracks()[0];
    out.contentHint = "music";
    return out;
  },
  tick(now) {
    if (!this.gain) return;
    // alguma voz da call tocando aqui (com folga depois da ultima silaba)
    for (const st of V.levels.values()) if (now < (st.until || 0)) { this.until = now + 450; break; }
    const open = now >= this.until;
    if (open === this.open) return;
    this.open = open;
    // fecha na hora; abre suave quando a call fica em silencio
    this.gain.gain.setTargetAtTime(open ? 1 : 0, audioCtx().currentTime, open ? 0.12 : 0.004);
  },
  stop() { for (const n of this.parts || []) { try { n.disconnect(); } catch {} } this.gain = null; this.parts = null; },
};
// som do computador SEM o som do Lobby: o capturador do Windows (sysaudio.exe) pega tudo menos o proprio app,
// entao as vozes da call nunca entram. Sem atraso nenhum. So no app de PC (Windows 10 2004+ / 11).
const SysAudio = {
  async start() {
    const D = window.lobbyDesktop;
    if (!D?.sysAudioStart) return null;
    try {
      const ctx = audioCtx();
      if (!this.loaded) { await ctx.audioWorklet.addModule("/vendor/agc/pcm-worklet.js"); this.loaded = true; }
      if (!this.hooked) {
        this.hooked = true;
        D.onSysAudio((u8) => {
          if (!this.node) return;
          const a = new Int16Array(u8.byteLength >> 1);
          new Uint8Array(a.buffer).set(u8.subarray(0, a.length * 2));
          this.node.port.postMessage(a, [a.buffer]);
        });
      }
      this.node = new AudioWorkletNode(ctx, "lobby-pcm", { numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [2] });
      this.dest = ctx.createMediaStreamDestination();
      this.node.connect(this.dest);
      const r = await D.sysAudioStart();
      if (!r?.ok) { this.stop(); return null; }
      const t = this.dest.stream.getAudioTracks()[0];
      t.contentHint = "music";
      return t;
    } catch (e) { console.warn("som do computador", e); this.stop(); return null; }
  },
  stop() {
    window.lobbyDesktop?.sysAudioStop?.();
    try { this.node?.disconnect(); } catch {}
    this.node = null; this.dest = null;
  },
};
// desliga tudo do som do computador da transmissao (parar de transmitir ou sair da call)
function stopScreenAudio() {
  ScreenAudioCheck.stop();
  V.screenRef?.stop();
  V.screenRef = null;
  V.screenAudioOut?.stop();
  V.screenAudioOut = null;
  SysGate.stop();
  SysAudio.stop();
}
// algum som do proprio Lobby tocando aqui agora (vozes, transmissao de outro amigo, soundboard, KittyBot)?
// Esses sons aparecem no "som do Windows inteiro" mas nunca no capturador, e isso nao e defeito.
function lobbyPlaying() {
  const now = performance.now();
  for (const st of V.levels.values()) if (now < (st.until || 0) + 300) return true;
  for (const st of V.scrLevels.values()) if (now < (st.until || 0) + 300) return true;
  if (sbPlaying.size) return true;
  const m = window.KittyMusic?.state?.get(V.channel);
  return !!(m?.current && !m.pausedAt);
}
// O capturador "sem o Lobby" as vezes abre mas so entrega silencio (Windows mais antigo, antivirus, driver de som).
// Conferimos contra o som do Windows inteiro: se o PC esta tocando algo, o capturador segue mudo por 3 s
// e nao e som do proprio Lobby, troca sozinho para o som do Windows (com as vozes da call cortadas, o plano B).
// Depois que o capturador mostra que funciona (2 s com som), a conferencia desliga.
const ScreenAudioCheck = {
  start(sys, ref) {
    this.stop();
    const ctx = audioCtx();
    const tap = (t) => { const s = ctx.createMediaStreamSource(new MediaStream([t])); const a = ctx.createAnalyser(); a.fftSize = 2048; s.connect(a); return { s, a, buf: new Float32Array(2048) }; };
    this.sys = tap(sys); this.ref = tap(ref);
    this.sysTrack = sys; this.refTrack = ref;
    this.bad = 0; this.good = 0; this.on = true; this.switched = false; this.lastSys = -120;
    this.timer = setInterval(() => this.tick(), 250);
  },
  db(x) { x.a.getFloatTimeDomainData(x.buf); let q = 0; for (const v of x.buf) q += v * v; return 10 * Math.log10(q / x.buf.length + 1e-12); },
  tick() {
    const sysDb = this.lastSys = this.db(this.sys), refDb = this.db(this.ref);
    if (sysDb > -70) {
      this.bad = 0;
      if ((this.good += 0.25) >= 2) {
        diag("tx-capturador-ok", { nivel: Math.round(sysDb) });
        this.stop();
        V.screenRef?.stop(); V.screenRef = null; // a conferencia nao precisa mais do som do Windows inteiro
      }
      return;
    }
    if (refDb > -50 && !lobbyPlaying()) this.bad += 0.25;
    if (this.bad >= 3) this.fallback(Math.round(refDb));
  },
  fallback(refDb) {
    const ref = this.refTrack;
    const old = this.sysTrack;
    this.stop(true);
    if (!V.screen || ref.readyState !== "live") return;
    const out = SysGate.wrap(ref);
    V.screenAudioOut = out;
    for (const p of V.peers.values()) if (!p.noWatch) p.senders.screenAudio?.replaceTrack(out).catch(() => {});
    Sfu.sync();
    SysAudio.stop();
    old?.stop();
    this.switched = true;
    diag("tx-trocou-para-windows", { windowsTodo: refDb });
  },
  // keepRef: a faixa do Windows inteiro continua (virou a que vai para os amigos, ou fica para parar junto)
  stop(keepRef) {
    clearInterval(this.timer); this.timer = 0; this.on = false;
    for (const x of [this.sys, this.ref]) { try { x?.s.disconnect(); } catch {} }
    this.sys = this.ref = null;
    if (!keepRef) this.refTrack = null;
  },
};

// ---------- diagnostico da transmissao ----------
// So numeros tecnicos (de onde vem o som, nivel em dB, versao do Windows), gravados no servidor de quem hospeda
// (data/diag-transmissao.log). Serve para achar por que alguem nao ouve a transmissao de um amigo.
function diag(ev, data = {}) { try { S.socket?.emit("diag", { ev, ...data }); } catch {} }
let winVer = null;
async function winVersion() {
  if (winVer) return winVer;
  try {
    const pv = (await navigator.userAgentData?.getHighEntropyValues?.(["platformVersion"]))?.platformVersion;
    const major = parseInt(pv);
    winVer = !pv ? "?" : `${major >= 13 ? "11" : "10"} (${pv})`;
  } catch { winVer = "?"; }
  return winVer;
}
// voz: a cada 60 s, quanto se perdeu/remendou do que chega de cada amigo e como esta o meu microfone
const voiceStat = new Map();
setInterval(async () => {
  if (!V.channel) return voiceStat.clear();
  // servidor de midia: a minha voz sai por um "sender" so (o mesmo para todos)
  let mySender = null;
  try { if (Sfu.on()) mySender = Sfu.room?.localParticipant?.getTrackPublication?.(Sfu.lib.Track.Source.Microphone)?.track?.sender || null; } catch {}
  for (const p of V.peers.values()) {
    try {
      // conexao direta: transceiver da pessoa; servidor de midia (01-12-2026): a faixa do microfone dela no LiveKit
      let receiver = null, sender = null, rede = "?";
      if (p.pc) {
        const tx = p.pc.getTransceivers()[0];
        if (!tx) continue;
        receiver = tx.receiver; sender = tx.sender; rede = p.pc.connectionState;
      } else if (p.sfu && Sfu.on()) {
        const part = Sfu.room?.remoteParticipants?.get(p.id);
        const pub = part?.getTrackPublication?.(Sfu.lib.Track.Source.Microphone);
        receiver = pub?.track?.receiver || null; sender = mySender; rede = String(Sfu.room?.state || "?");
      }
      if (!receiver) continue;
      let r = null, codec = "";
      const st = await receiver.getStats();
      st.forEach((x) => { if (x.type === "inbound-rtp" && x.kind === "audio") r = x; });
      if (!r) continue;
      st.forEach((x) => { if (x.id === r.codecId) codec = x.mimeType; });
      let rtt = null, lostOut = null;
      if (sender) (await sender.getStats()).forEach((x) => { if (x.type === "remote-inbound-rtp") { rtt = x.roundTripTime; lostOut = x.fractionLost; } });
      const prev = voiceStat.get(p.id) || { recv: 0, lost: 0, conc: 0, tot: 0 };
      const cur = { recv: r.packetsReceived, lost: r.packetsLost, conc: r.concealedSamples - (r.silentConcealedSamples || 0), tot: r.totalSamplesReceived };
      voiceStat.set(p.id, cur);
      const dr = cur.recv - prev.recv, dl = cur.lost - prev.lost, dt = cur.tot - prev.tot;
      diag("voz", {
        de: (S.voice[V.channel] || []).find((u) => u.id === p.id)?.name || "?", codec,
        perdidoPct: +(100 * dl / Math.max(1, dr + dl)).toFixed(1), remendoPct: +(100 * (cur.conc - prev.conc) / Math.max(1, dt)).toFixed(1),
        atrasoMs: Math.round(1000 * r.jitterBufferDelay / Math.max(1, r.jitterBufferEmittedCount)), jitterMs: Math.round(1000 * (r.jitter || 0)),
        idaVoltaMs: rtt == null ? null : Math.round(rtt * 1000), perdaDoMeuPct: lostOut == null ? null : +(100 * lostOut).toFixed(1),
        rede, modo: p.sfu ? "servidor" : "direto", meuMic: Math.round(Mic.level), ia: realNoiseMode(), volume: +p.audioEl.volume.toFixed(2),
      });
    } catch {}
  }
}, 60000);
// ---------- protecao da voz (01-12-2026) ----------
// A voz do Heck saia a ~68% da velocidade real (7,6 s de som em 11,3 s, sem perda na rede): picotada e robotica
// para todos. A cada 5 s confere quanto da minha voz saiu de verdade (pacotes enviados; 50 por segundo = 100%).
// Abaixo de 90% por 15 s seguidos: filtro mais leve (forte -> leve -> navegador). Quem esta bem fica sempre
// perto de 100% (medido 99,6%), entao para essas pessoas nada muda.
// 02-12-2026: a voz da ro continuava a 66-94% ja no navegador: o que atrasa e o proprio motor de audio do microfone,
// nao o filtro. E "a qualidade da voz tava otima, so picotava as vezes": entao nao rebaixa mais nada de vez.
// Picotou -> modo direto SO durante o aperto (Mic.setDirect, com o filtro do navegador); o motor voltou a andar em
// tempo real por 30 s -> volta sozinho para a voz normal com o filtro da pessoa (voiceBackStep). Espera 1, 3, 10 min
// antes de voltar; so se picotar de novo e que o filtro de IA desce um degrau (forte -> leve -> navegador).
// Vale tambem para quem nao usa a IA.
const VOICE_LOW_PCT = 90, VOICE_LOW_TICKS = 3;
const VOICE_NEXT_FILTER = { forte: "leve", ultra: "leve", leve: "navegador" };
const VOICE_BACK_MS = [60000, 180000, 600000], VOICE_BACK_OK_PCT = 97, VOICE_BACK_TICKS = 6;
// no modo direto, a cada 5 s: o motor do microfone andou quanto do tempo real? true = pode voltar para a voz normal
function voiceBackStep(g, ctxTime, now) {
  if (g.ctxT == null) { Object.assign(g, { ctxT: ctxTime, wallT: now, ok: 0 }); return false; }
  const pct = (100 * (ctxTime - g.ctxT)) / Math.max(0.001, (now - g.wallT) / 1000);
  Object.assign(g, { ctxT: ctxTime, wallT: now, ok: pct >= VOICE_BACK_OK_PCT ? (g.ok || 0) + 1 : 0 });
  const wait = VOICE_BACK_MS[Math.min(g.trips || 1, VOICE_BACK_MS.length) - 1];
  return now - (g.directAt || 0) >= wait && g.ok >= VOICE_BACK_TICKS;
}
// faixas de microfone que estao saindo de verdade para a call (servidor de midia e conexao direta)
function micSenders() {
  const out = [];
  try {
    const pub = Sfu.on() ? Sfu.room?.localParticipant?.getTrackPublication?.(Sfu.lib.Track.Source.Microphone) : null;
    if (pub?.track?.mediaStreamTrack) out.push({ onde: "servidor", track: pub.track.mediaStreamTrack, sender: pub.track.sender });
  } catch {}
  for (const p of V.peers.values()) {
    const tx = p.pc?.getTransceivers?.().find((x) => x.receiver.track.kind === "audio");
    if (tx?.sender.track) out.push({ onde: "direto", track: tx.sender.track, sender: tx.sender });
  }
  return out;
}
// trava do mudo (02-12-2026): "tem gente que muta e continua sendo ouvida". O mudo desliga a faixa do microfone;
// a cada 2 s confere se TODA faixa de microfone que sai para a call esta mesmo desligada. Se alguma estiver ligada
// com a pessoa no mudo, desliga na hora e registra de onde vazou (para achar a causa).
const MuteGuard = { at: 0 };
setInterval(() => {
  if (!V.channel || V.micOn) return;
  const mine = V.mic?.getAudioTracks()[0];
  let trocar = false;
  for (const s of micSenders()) {
    if (!s.track.enabled) continue;
    s.track.enabled = false;
    if (s.track !== mine) trocar = true; // saindo uma faixa que nao e a do app: recoloca a certa (tirar o mudo volta a valer)
    if (Date.now() - MuteGuard.at > 30000) {
      MuteGuard.at = Date.now();
      diag("mudo-vazando", { onde: s.onde, mesmaFaixa: s.track === mine, direto: !!Mic.direct, surdo: !!V.deaf, modMudo: !!V.serverMuted, faixas: micSenders().length });
    }
  }
  if (trocar) { if (Sfu.pubs?.mic) Sfu.pubs.mic.mst = null; micTrackChanged(); }
}, 2000);
// troca a faixa do microfone na call (modo direto ligou ou o microfone foi reaberto), sem sair da call
function micTrackChanged() {
  if (!V.channel || !V.mic) return;
  V.mic = Mic.out;
  const t = V.mic?.getAudioTracks()[0];
  if (!t) return;
  t.enabled = !!V.micOn;
  Mic.gateDirect();
  // conexao direta: a 1a faixa de audio de cada pessoa e a do microfone (o som da tela vem depois)
  for (const p of V.peers.values()) {
    const tx = p.pc?.getTransceivers().find((x) => x.receiver.track.kind === "audio");
    if (tx?.sender.track && tx.sender.track !== t) tx.sender.replaceTrack(t).catch(() => {});
  }
  if (Sfu.on()) Sfu.sync();
}
function voiceGuardStep(g, sent, now) {
  if (sent == null || g.t == null || sent < g.last) { Object.assign(g, { t: now, last: sent ?? 0, low: 0 }); return null; }
  const pct = (100 * (sent - g.last)) / Math.max(1, (now - g.t) / 20);
  Object.assign(g, { t: now, last: sent, low: pct < VOICE_LOW_PCT ? g.low + 1 : 0 });
  if (g.low < VOICE_LOW_TICKS) return null;
  g.low = 0;
  return Math.round(pct);
}
// trips = quantas vezes picotou nesta sessao (vale ate fechar o app); directAt = quando entrou no modo direto
const VoiceGuard = { t: null, last: 0, low: 0, trips: 0, directAt: 0, ctxT: null, wallT: 0, ok: 0 };
setInterval(async () => {
  const reset = () => Object.assign(VoiceGuard, { t: null, last: 0, low: 0, ctxT: null, ok: 0 });
  if (!V.channel || !Mic.raw) return reset();
  try {
    if (Mic.direct) {
      // aperto passou? (mede o motor do microfone, que continua rodando para o portao/medidor)
      if (Mic.motorT == null || !voiceBackStep(VoiceGuard, Mic.motorT, performance.now())) return;
      reset();
      diag("voz-protecao", { volta: "normal", vezes: VoiceGuard.trips, ia: Mic.aiFallback || "" });
      await Mic.setDirect(false);
      return;
    }
    if (!Sfu.on()) return reset();
    const pub = Sfu.room?.localParticipant?.getTrackPublication?.(Sfu.lib.Track.Source.Microphone);
    const snd = pub?.track?.sender;
    if (!snd || pub.isMuted) return reset(); // mutado: nao manda nada de proposito
    let sent = null;
    (await snd.getStats()).forEach((x) => { if (x.type === "outbound-rtp" && x.kind === "audio") sent = x.packetsSent; });
    const pct = voiceGuardStep(VoiceGuard, sent, performance.now());
    if (pct == null) return;
    VoiceGuard.trips++;
    // picotou de novo depois de voltar: quando voltar, volta com o filtro de IA um degrau mais leve
    const cur = realNoiseMode(), next = VoiceGuard.trips > 1 ? VOICE_NEXT_FILTER[cur] : null;
    if (next) Mic.aiFallback = next;
    diag("voz-protecao", { envioPct: pct, para: "direto", vezes: VoiceGuard.trips, ia: cur, depois: next || cur });
    reset();
    VoiceGuard.directAt = performance.now();
    await Mic.setDirect(true);
    if (VoiceGuard.trips === 1) toast("O PC está sobrecarregado e sua voz estava falhando. O microfone foi trocado para o modo direto até normalizar.");
  } catch {}
}, 5000);

// filtro de ruido que esta rodando de verdade (antes o registro dizia "leve" para qualquer IA)
function realNoiseMode() {
  if (!Mic.rnn) return "nao";
  return Object.entries(Mic.nodes || {}).find(([, n]) => n === Mic.rnn)?.[0] || "?";
}
// minha voz (01-12-2026): a voz do Heck saia a ~68% da velocidade real (7,6 s de som em 11,3 s, sem perda na rede).
// O microfone passa pelo motor de audio (AudioContext), que anda no relogio do dispositivo de saida: se ele atrasa,
// a voz sai devagar e picotada para todos. So mede (nao muda nada no audio): ritmo do motor, quanto da minha voz sai.
// Desde 01-12-2026 o microfone tem motor proprio (micCtx): motorPct = motor do microfone, saidaPct = motor dos sons
// (segue o fone/caixa). saidaPct baixo com motorPct ~100 = a saida de som atrasa, mas a voz ja nao sofre com isso.
const myVoice = { ctxT: 0, outT: 0, wallT: 0, sent: 0, at: 0 };
setInterval(async () => {
  if (!V.channel || !(Mic.ctx || V.audioCtx)) { myVoice.at = 0; return; }
  try {
    const ctx = Mic.ctx || V.audioCtx, out = V.audioCtx, now = performance.now();
    let sent = null;
    try {
      const snd = Sfu.on() ? Sfu.room?.localParticipant?.getTrackPublication?.(Sfu.lib.Track.Source.Microphone)?.track?.sender : null;
      if (snd) (await snd.getStats()).forEach((x) => { if (x.type === "outbound-rtp" && x.kind === "audio") sent = x.packetsSent; });
    } catch {}
    if (myVoice.at) {
      const wall = (now - myVoice.wallT) / 1000, ctxAdv = (Mic.motorT ?? ctx.currentTime) - myVoice.ctxT;
      diag("minha-voz", {
        motorPct: +(100 * ctxAdv / Math.max(0.001, wall)).toFixed(1),
        saidaPct: !out || !myVoice.outT ? null : +(100 * (out.currentTime - myVoice.outT) / Math.max(0.001, wall)).toFixed(1),
        envioPct: sent == null || !myVoice.sent ? null : +(100 * (sent - myVoice.sent) / Math.max(1, wall * 50)).toFixed(1),
        taxa: ctx.sampleRate, estado: ctx.state, latSaidaMs: Math.round(1000 * (ctx.outputLatency || 0)), latBaseMs: Math.round(1000 * (ctx.baseLatency || 0)),
        saida: audioCfg().outputId ? "escolhida" : "padrao", ia: realNoiseMode(), aiTroca: Mic.aiFallback || "", direto: !!Mic.direct, meuMic: Math.round(Mic.level),
        mudo: !V.micOn, faixaLigada: micSenders().some((s) => s.track.enabled), motor: Mic.linha ? "linha" : "audio",
      });
    }
    Object.assign(myVoice, { ctxT: Mic.motorT ?? ctx.currentTime, outT: out?.currentTime || 0, wallT: now, sent: sent ?? myVoice.sent, at: Date.now() });
  } catch {}
}, 60000);
// nivel de uma faixa de audio: o mais alto em ~1 s
function levelOf(track, ms = 1200) {
  return new Promise((res) => {
    try {
      if (!track || track.readyState !== "live") return res(null);
      const ctx = audioCtx();
      const s = ctx.createMediaStreamSource(new MediaStream([track]));
      const a = ctx.createAnalyser(); a.fftSize = 2048; s.connect(a);
      const buf = new Float32Array(2048); let max = -120;
      const iv = setInterval(() => { a.getFloatTimeDomainData(buf); let q = 0; for (const v of buf) q += v * v; max = Math.max(max, 10 * Math.log10(q / buf.length + 1e-12)); }, 50);
      setTimeout(() => { clearInterval(iv); try { s.disconnect(); } catch {} res(Math.round(max)); }, ms);
    } catch { res(null); }
  });
}
// quem transmite: o nivel do som que esta indo, aos 5, 15 e 40 s
function txReport() {
  const id = V.screen?.id;
  for (const s of [5, 15, 40]) setTimeout(async () => {
    if (!V.screen || V.screen.id !== id) return;
    diag("tx-nivel", {
      s, enviado: await levelOf(V.screenAudioOut || V.screen.getAudioTracks()[0]),
      windowsTodo: V.screenRef ? await levelOf(V.screenRef) : undefined,
      conferindo: ScreenAudioCheck.on, trocou: ScreenAudioCheck.switched,
      enviandoPara: [...V.peers.values()].filter((p) => p.senders.screenAudio).length,
    });
  }, s * 1000);
}
// quem assiste: o som da transmissao chegou e esta tocando? (aos 5 e 20 s)
function rxReport(peer, track) {
  const who = (S.voice[V.channel] || []).find((u) => u.id === peer.id)?.name || "?";
  for (const s of [5, 20]) setTimeout(async () => {
    const g = peer.gameAudioEl;
    if (!V.peers.has(peer.id) || g?.srcObject?.getAudioTracks()[0] !== track) return;
    diag("rx-nivel", { s, de: who, chegando: await levelOf(track), faixa: track.readyState, silenciada: track.muted, tocando: !g.paused, mudo: g.muted, volume: +g.volume.toFixed(2), saida: g.sinkId ? "escolhida" : "padrao", fone: V.deaf });
  }, s * 1000);
}
function levelLoop() { speakTick(); requestAnimationFrame(levelLoop); }
requestAnimationFrame(levelLoop);
// janela minimizada pausa o requestAnimationFrame: um timer leve mantem o estado certo
setInterval(() => { if (document.hidden) speakTick(); }, 250);

// ---------- atalhos de teclado (cada pessoa troca os seus em Configuracoes > Atalhos) ----------
// [id, nome, atalho padrao, funciona com o app minimizado]
const KEY_ACTIONS = [
  ["mute", "Ligar/desligar microfone", "Ctrl+Shift+KeyM", true],
  ["deaf", "Ensurdecer (desligar o som)", "Ctrl+Shift+KeyD", true],
  ["join", "Entrar na sala de voz aberta", "Ctrl+Shift+KeyJ"],
  ["leave", "Sair da sala de voz", "Ctrl+Shift+KeyE"],
  ["screen", "Transmitir tela", "Ctrl+Shift+KeyS"],
  ["cam", "Ligar/desligar câmera", "Ctrl+Shift+KeyV"],
  ["soundboard", "Abrir o soundboard", "Ctrl+Shift+KeyB"],
  ["prev", "Canal de cima", "Alt+ArrowUp"],
  ["next", "Canal de baixo", "Alt+ArrowDown"],
  ["chat", "Escrever mensagem", "Ctrl+Shift+KeyT"],
  ["members", "Mostrar/esconder membros", "Ctrl+Shift+KeyU"],
  ["settings", "Abrir configurações", "Ctrl+Comma"],
  ["theme", "Abrir aparência", "Ctrl+Shift+KeyA"],
  ["help", "Ver os atalhos", "Ctrl+Slash"],
];
const KEY_RUN = {
  mute: () => toggleMic(),
  deaf: () => { setDeaf(!V.deaf); Sfx.play(V.deaf ? "deafen" : "undeafen"); },
  join: () => { const c = S.channels.find((x) => x.id === S.current); if (c?.type === "voice" && V.channel !== c.id) joinVoice(c.id); else toast("Abra uma sala de voz para entrar."); },
  leave: () => V.channel && leaveVoice(),
  screen: () => V.channel ? toggleScreen() : toast("Entre numa sala de voz para transmitir."),
  cam: () => V.channel ? toggleCam() : toast("Entre numa sala de voz para ligar a câmera."),
  soundboard: () => toggleSoundboard($("#cSb")),
  prev: () => stepChannel(-1),
  next: () => stepChannel(1),
  chat: () => { const t = $(".composer textarea"); if (t && t.offsetParent) t.focus(); else toast("Abra um canal de texto para escrever."); },
  members: () => $("#membersBtn").click(),
  settings: () => { if (!$("#settings").open) { openSettings(); showPane("perfil"); } },
  theme: () => { if (!$("#settings").open) openSettings(); showPane("tema"); },
  help: () => { if (!$("#settings").open) openSettings(); showPane("atalhos"); },
};
function stepChannel(dir) {
  const order = V.chanOrder || S.channels.map((c) => c.id);
  const i = order.indexOf(S.current);
  const next = order[(i + dir + order.length) % order.length];
  if (next) openChannel(next);
}
const keysCfg = () => ({ ...Object.fromEntries(KEY_ACTIONS.map(([id, , def]) => [id, def])), ...(audioCfg().keys || {}) });
const MOD_CODES = /^(Control|Shift|Alt|Meta)(Left|Right)$/;
function comboOf(e) {
  if (MOD_CODES.test(e.code) || !e.code) return null;
  return [e.ctrlKey || e.metaKey ? "Ctrl" : "", e.altKey ? "Alt" : "", e.shiftKey ? "Shift" : "", e.code].filter(Boolean).join("+");
}
const KEY_NAMES = { Comma: ",", Period: ".", Slash: "/", Backslash: "\\", Semicolon: "Ç", Quote: "~", BracketLeft: "´", BracketRight: "[",
  Minus: "-", Equal: "=", Backquote: "'", ArrowUp: "↑", ArrowDown: "↓", ArrowLeft: "←", ArrowRight: "→", Space: "Espaço",
  Enter: "Enter", Tab: "Tab", Escape: "Esc", Backspace: "Backspace", Delete: "Delete", Home: "Home", End: "End", PageUp: "PgUp", PageDown: "PgDn", Insert: "Insert" };
const comboLabel = (combo) => (!combo ? "Sem atalho" : combo.split("+").map((p) => KEY_NAMES[p] || p.replace(/^Key/, "").replace(/^Digit/, "").replace(/^Numpad/, "Num ")));
let kbRecording = null;
window.addEventListener("keydown", (e) => {
  if (kbRecording || Settings.recordingKey || e.repeat) return;
  const combo = comboOf(e);
  if (!combo) return;
  // escrevendo: so atalhos com Ctrl/Alt (para nao roubar letras)
  const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName) || document.activeElement?.isContentEditable;
  if (typing && !/^(Ctrl|Alt)\+/.test(combo)) return;
  const keys = keysCfg();
  const id = Object.keys(keys).find((k) => keys[k] === combo);
  if (!id || !KEY_RUN[id]) return;
  // com uma janelinha aberta, so os atalhos de audio e de abrir as configuracoes
  const modal = document.querySelector("dialog[open]");
  if (modal && !["mute", "deaf", "help", "theme"].includes(id)) return;
  e.preventDefault();
  e.stopPropagation();
  KEY_RUN[id]();
}, true);

// atalhos globais (app minimizado / dentro do jogo): so microfone e som, pelo app de PC
function syncGlobalKeys() {
  if (!window.lobbyDesktop?.setGlobalKeys) return;
  const keys = keysCfg();
  // gravando um atalho novo: solta os globais, senao o Windows rouba a combinacao (ex.: Ctrl+Shift+D ensurdecia em vez de gravar)
  const on = audioCfg().keysGlobal !== false && V.channel && !kbRecording;
  window.lobbyDesktop.setGlobalKeys(on ? KEY_ACTIONS.filter((a) => a[3] && keys[a[0]]).map(([id]) => ({ id, combo: keys[id] })) : []);
}
window.lobbyDesktop?.onGlobalKey?.((id) => KEY_RUN[id]?.());
// atalho ocupado por outro programa: so funciona com o Lobby em foco. Avisa uma vez e marca em Atalhos
let keysBusy = [];
window.lobbyDesktop?.onKeysBusy?.((ids) => {
  const fresh = (ids || []).filter((id) => !keysBusy.includes(id));
  keysBusy = ids || [];
  if (fresh.length) {
    const keys = keysCfg();
    const names = fresh.map((id) => `${KEY_ACTIONS.find((a) => a[0] === id)?.[1] || id} (${comboLabel(keys[id]).join("+")})`);
    toast(`Atalho em uso por outro programa (o Discord usa o mesmo): ${names.join(", ")}. Com o Lobby minimizado ele não funciona. Troque em Configurações > Atalhos.`);
  }
  if ($("#settings").open) renderKeysPane();
});
setInterval(() => { const on = !!V.channel; if (on !== syncGlobalKeys.last) { syncGlobalKeys.last = on; syncGlobalKeys(); } }, 1000);

function renderKeysPane() {
  const list = $("#kbList");
  list.innerHTML = "";
  const keys = keysCfg();
  for (const [id, name, def] of KEY_ACTIONS) {
    if (id === "prev") list.append(el("h3", "sg-h kb-sec", "Navegação")); // atalhos agrupados (beta-ui item 3): Voz / Navegacao
    const row = el("div", "kb-row");
    const cap = el("button", "kb-cap" + (kbRecording === id ? " rec" : ""));
    cap.type = "button";
    if (kbRecording === id) cap.textContent = "Aperte as teclas...";
    else if (!keys[id]) cap.textContent = "Sem atalho";
    else comboLabel(keys[id]).forEach((p, i) => { if (i) cap.append(el("span", "kb-plus", "+")); cap.append(el("kbd", null, p)); });
    cap.onclick = () => { kbRecording = id; renderKeysPane(); syncGlobalKeys(); };
    const reset = el("button", "icon-btn kb-reset");
    reset.type = "button";
    reset.title = "Voltar ao padrão: " + comboLabel(def).join(" + ");
    reset.innerHTML = '<i class="ph-bold ph-arrow-counter-clockwise"></i>';
    reset.hidden = keys[id] === def;
    reset.onclick = () => setKey(id, def);
    const nm = el("span", "kb-name", name);
    if (keysBusy.includes(id)) nm.append(el("small", "kb-busy", "Em uso por outro programa: só funciona com o Lobby aberto na frente"));
    row.append(nm, cap, reset);
    list.append(row);
  }
  $("#kbGlobal").checked = audioCfg().keysGlobal !== false;
  $("#kbGlobal").disabled = !window.lobbyDesktop?.setGlobalKeys;
}
function setKey(id, combo) {
  const keys = { ...(audioCfg().keys || {}) };
  // a mesma combinacao nao pode ficar em duas acoes: tira da outra
  if (combo) for (const [k, v] of Object.entries(keysCfg())) if (v === combo && k !== id) keys[k] = "";
  keys[id] = combo;
  saveAudio({ keys });
  kbRecording = null;
  renderKeysPane();
  syncGlobalKeys();
}
window.addEventListener("keydown", (e) => {
  if (!kbRecording) return;
  e.preventDefault();
  e.stopPropagation();
  if (e.code === "Escape") { kbRecording = null; syncGlobalKeys(); return renderKeysPane(); }
  if (e.code === "Backspace" || e.code === "Delete") return setKey(kbRecording, "");
  const combo = comboOf(e);
  if (!combo) return; // so apertou Ctrl/Shift ainda
  if (!/^(Ctrl|Alt)\+/.test(combo) && !/^F\d+$|^Numpad|^(Insert|Home|End|PageUp|PageDown|Pause|ScrollLock)$/.test(combo.replace(/^Shift\+/, ""))) {
    toast("Use Ctrl ou Alt junto (ex.: Ctrl + Shift + M), senão o atalho dispara enquanto você escreve.");
    return;
  }
  setKey(kbRecording, combo);
}, true);
$("#kbReset").onclick = () => { saveAudio({ keys: {} }); kbRecording = null; renderKeysPane(); syncGlobalKeys(); };
$("#kbGlobal").onchange = (e) => { saveAudio({ keysGlobal: e.target.checked }); syncGlobalKeys(); };

// botoes
$("#joinVoiceBtn").onclick = () => joinVoice(S.current);
$("#vbLeave").onclick = leaveVoice;
$("#cLeave").onclick = leaveVoice;
// mostra o atalho no balaozinho dos botoes da chamada
for (const [sel, id] of [["#cMic", "mute"], ["#cDeaf", "deaf"], ["#cCam", "cam"], ["#cScreen", "screen"], ["#cSb", "soundboard"], ["#cLeave", "leave"]]) {
  const b = $(sel);
  if (!b) continue;
  b.addEventListener("mouseenter", () => { const k = keysCfg()[id]; const base = b.dataset.tip0 ??= b.title || ""; b.title = k ? `${base}${base ? " " : ""}(${comboLabel(k).join(" + ")})` : base; });
}
$("#cMic").onclick = $("#micBtn").onclick = toggleMic;
$("#cDeaf").onclick = $("#deafBtn").onclick = () => { setDeaf(!V.deaf); Sfx.play(V.deaf ? "deafen" : "undeafen"); };
$("#cCam").onclick = toggleCam;
$("#cScreen").onclick = toggleScreen;
$("#cSb").onclick = (e) => toggleSoundboard(e.currentTarget);
$("#vbSb").onclick = (e) => toggleSoundboard(e.currentTarget);
$("#cKitty").onclick = async () => {
  const link = await LobbyUI.prompt("Cole o link da música (YouTube, SoundCloud ou .mp3) que a KittyBot toca para a sala toda:", "", { title: "Chamar a KittyBot", ok: "Tocar" });
  if (link && link.trim()) S.socket.emit("music-cmd", { text: "/tocar " + link.trim() }, (res) => { if (res?.msgs?.length) toast(res.msgs[res.msgs.length - 1].replace(/\*\*/g, "")); });
};
window.addEventListener("beforeunload", () => V.channel && S.socket?.emit("voice-leave"));

boot();

// seletores de cor fixos da tela ganham o campo de codigo
["pcInkPick", "pcTitlePick"].forEach((id) => attachHex(document.getElementById(id)));
{ const rs = renderSettings; renderSettings = function (...a) { const r = rs.apply(this, a); syncHexInputs(); return r; }; }

// escolhas (cor, tema, estilo pronto, fundo do card): o pulinho de "selecionado" so acontece quando a escolha muda.
// Abrir a tela ou redesenhar a lista nao faz pular de novo (o observador roda antes do proximo frame).
{
  const last = new Map(); // id do grupo -> o que estava escolhido
  const keyOf = (b) => b.title || b.style.background || b.textContent.trim().slice(0, 40) || String([...b.parentElement.children].indexOf(b));
  const mo = new MutationObserver((recs) => {
    for (const box of new Set(recs.map((r) => r.target))) {
      const sel = [...box.querySelectorAll(":scope > .sel")];
      const now = sel.map(keyOf).join("|");
      const before = last.get(box.id);
      last.set(box.id, now);
      if (before === undefined || before === now) sel.forEach((b) => b.classList.add("no-pop"));
    }
  });
  for (const id of ["setAccents", "setFlavors", "pcBgs"]) {
    const n = document.getElementById(id);
    if (n) mo.observe(n, { childList: true });
  }
}

// menus e popovers saem com fade rapido (sair e mais rapido que entrar)
{
  const LEAVE = ".ctx-menu, .srv-menu, .emoji-pop, .uvol, .ucard";
  const rm = Element.prototype.remove;
  Element.prototype.remove = function () {
    if (this.nodeType === 1 && this.isConnected && !this.dataset.leaving && this.matches(LEAVE) && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
      this.dataset.leaving = "1";
      this.classList.add("leaving");
      setTimeout(() => rm.call(this), 130);
      return;
    }
    return rm.call(this);
  };
}

// ---------- largura das colunas: arrastar as divisorias (com limite, para nao quebrar o layout) ----------
{
  const app = document.getElementById("app");
  const side = app.querySelector(".sidebar");
  if (side && !side.querySelector(".col-resizer")) {
    const h = el("div", "col-resizer");
    Object.assign(h.dataset, { col: "side" });
    h.setAttribute("role", "separator"); h.setAttribute("aria-orientation", "vertical"); h.setAttribute("aria-label", "Largura da barra de canais");
    h.tabIndex = 0; h.title = "Arraste para mudar a largura · clique duplo volta ao padrão";
    side.append(h);
  }
  const DEF = { side: 264, mem: 264 }, MIN = { side: 220, mem: 180 }, MAX = { side: 360, mem: 340 }, MAIN_MIN = 440; // larguras do Discord
  let W = { ...DEF };
  try { Object.assign(W, JSON.parse(localStorage.getItem("lobbyCols") || "{}")); } catch {}
  const memOpen = () => !app.classList.contains("no-members") && !app.classList.contains("voice-nomem");
  const clamp = (col, v) => {
    const other = col === "side" ? (memOpen() ? W.mem : 0) : W.side;
    const room = window.innerWidth - other - MAIN_MIN; // o chat nunca fica mais estreito que isso
    return Math.round(Math.max(MIN[col], Math.min(MAX[col], room, v)));
  };
  const apply = () => {
    W.side = clamp("side", W.side); W.mem = clamp("mem", W.mem);
    app.style.setProperty("--side-w", W.side + "px");
    app.style.setProperty("--mem-w", W.mem + "px");
  };
  const save = () => { try { localStorage.setItem("lobbyCols", JSON.stringify(W)); } catch {} };
  apply();
  window.addEventListener("resize", apply);
  app.addEventListener("pointerdown", (e) => {
    const h = e.target.closest(".col-resizer");
    if (!h) return;
    e.preventDefault();
    const col = h.dataset.col, x0 = e.clientX, w0 = W[col];
    h.setPointerCapture(e.pointerId);
    document.body.classList.add("col-resizing");
    const move = (ev) => { const dx = ev.clientX - x0; W[col] = clamp(col, col === "side" ? w0 + dx : w0 - dx); apply(); };
    const up = () => { h.removeEventListener("pointermove", move); document.body.classList.remove("col-resizing"); save(); };
    h.addEventListener("pointermove", move);
    h.addEventListener("pointerup", up, { once: true });
    h.addEventListener("pointercancel", up, { once: true });
  });
  app.addEventListener("dblclick", (e) => { const h = e.target.closest(".col-resizer"); if (!h) return; W[h.dataset.col] = DEF[h.dataset.col]; apply(); save(); });
  app.addEventListener("keydown", (e) => {
    const h = e.target.closest?.(".col-resizer");
    if (!h || !["ArrowLeft", "ArrowRight"].includes(e.key)) return;
    e.preventDefault();
    const col = h.dataset.col, step = e.shiftKey ? 40 : 10, dir = e.key === "ArrowRight" ? 1 : -1;
    W[col] = clamp(col, W[col] + (col === "side" ? dir : -dir) * step); apply(); save();
  });
}

// ---------- altura da caixa de texto: cresce sozinha e a pessoa pode puxar a borda de cima (com limite) ----------
const COMPOSER_MIN = 40;
const composerMax = () => Math.round(Math.max(COMPOSER_MIN + 40, Math.min(320, window.innerHeight * 0.35)));
let composerH = 0; // 0 = automatico (uma linha)
try { composerH = Number(localStorage.getItem("lobbyComposerH")) || 0; } catch {}
function fitComposer() {
  const inp = $("#msgInput");
  const base = composerH ? Math.min(Math.max(composerH, COMPOSER_MIN), composerMax()) : 0;
  inp.style.height = "auto";
  const want = Math.max(inp.scrollHeight, base, 38);
  inp.style.height = Math.min(want, Math.max(180, base)) + "px";
}
{
  const grip = document.querySelector(".composer-grip");
  const setH = (h) => { composerH = h ? Math.round(Math.min(Math.max(h, COMPOSER_MIN), composerMax())) : 0; fitComposer(); try { localStorage.setItem("lobbyComposerH", String(composerH)); } catch {} };
  grip?.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    const inp = $("#msgInput"), y0 = e.clientY, h0 = inp.offsetHeight;
    grip.setPointerCapture(e.pointerId);
    document.body.classList.add("row-resizing");
    const move = (ev) => setH(h0 + (y0 - ev.clientY)); // puxar para cima = mais alto
    const up = () => { grip.removeEventListener("pointermove", move); document.body.classList.remove("row-resizing"); };
    grip.addEventListener("pointermove", move);
    grip.addEventListener("pointerup", up, { once: true });
    grip.addEventListener("pointercancel", up, { once: true });
  });
  grip?.addEventListener("dblclick", () => setH(0));
  grip?.addEventListener("keydown", (e) => {
    if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
    e.preventDefault();
    setH(($("#msgInput").offsetHeight) + (e.key === "ArrowUp" ? 20 : -20));
  });
  window.addEventListener("resize", fitComposer);
  fitComposer();
}

// ---------- se o dono sair, um amigo segura o servidor ----------
// a fila vem do servidor; os primeiros da fila guardam uma copia (pelo app) de tempos em tempos
const Succession = {
  rank: -1, lostTimer: 0, backupTimer: 0, list: [],
  update(list) {
    this.list = Array.isArray(list) ? list : [];
    this.rank = this.list.findIndex((x) => x.uid === S.me?.uid);
    window.lobbyDesktop?.hostRank?.(this.rank);
    clearInterval(this.backupTimer);
    if (this.rank >= 0 && this.rank <= 2 && window.lobbyDesktop?.hostBackup) {
      const run = () => S.socket.emit("backup-token", (t) => t && window.lobbyDesktop.hostBackup(t));
      setTimeout(run, 4000 + this.rank * 3000);
      this.backupTimer = setInterval(run, 3 * 60 * 1000);
    }
  },
  lost() {
    if (!window.lobbyDesktop?.hostLost) return;
    $("#meSub").textContent = this.rank === 0 ? "o servidor caiu, você vai segurar..." : "procurando o servidor...";
    window.lobbyDesktop.hostLost();
  },
};


// =====================================================================
// CTRL+K (2026-11-29): ir para um canal, conversa privada ou pessoa digitando o nome
// =====================================================================
function openSwitcher() {
  const old = document.querySelector("#qsDlg");
  if (old) { old.close(); return; }
  const d = el("dialog", "dialog qs");
  d.id = "qsDlg";
  const inp = Object.assign(el("input", "text-in qs-in"), { placeholder: "Para onde você quer ir?", autocomplete: "off", spellcheck: false });
  inp.setAttribute("aria-label", "Procurar canal, conversa ou pessoa");
  const list = el("div", "qs-list");
  const tip = el("div", "qs-tip");
  tip.innerHTML = "Comece com <kbd>#</kbd> para canais de texto, <kbd>!</kbd> para salas de voz, <kbd>@</kbd> para pessoas · <kbd>↑</kbd><kbd>↓</kbd> escolhe, <kbd>Enter</kbd> abre";
  d.append(el("h3", "qs-t", "Ir para um canal, conversa ou pessoa"), inp, list, tip);
  document.body.append(d);
  const all = () => {
    const out = [];
    for (const c of S.channels) {
      if (c.dm) out.push({ k: "dm", label: c.name, sub: "Conversa privada", av: S.profiles?.[c.uid] || { name: c.name }, go: () => openChannel(c.id), unread: S.unread.has(c.id) });
      else out.push({ k: c.type === "voice" ? "voice" : "text", label: c.name, sub: c.group || (c.type === "voice" ? "Sala de voz" : "Canal de texto"), go: () => openChannel(c.id), unread: S.unread.has(c.id) });
    }
    const dms = new Set(S.channels.filter((c) => c.dm).map((c) => c.uid));
    for (const u of S.users || []) {
      if (!u.uid || u.uid === S.me?.uid || u.bot || dms.has(u.uid)) continue;
      const p = S.profiles?.[u.uid] || u;
      out.push({ k: "user", label: p.name || u.name || "?", sub: "Mandar mensagem", av: p, go: () => openDm(u.uid) });
    }
    // os outros servidores (app do PC)
    for (const sv of [Nav.data?.mine, ...(Nav.data?.servers || [])]) if (sv && !sv.atual) out.push({ k: "server", label: sv.nome, sub: "Servidor", av: { name: sv.nome, avatar: sv.icone }, go: () => Nav.go(sv.id) });
    return out;
  };
  let items = [], sel = 0;
  const norm = (t) => String(t).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  const draw = () => {
    let q = inp.value.trim(), only = null;
    if (/^[#!@]/.test(q)) { only = q[0]; q = q.slice(1); }
    const n = norm(q);
    items = all().filter((it) => (!only || (only === "#" && it.k === "text") || (only === "!" && it.k === "voice") || (only === "@" && (it.k === "user" || it.k === "dm"))) && (!n || norm(it.label).includes(n)))
      .map((it) => ({ ...it, score: !n ? (it.unread ? 0 : 1) : norm(it.label).startsWith(n) ? 0 : 1 }))
      .sort((a, b) => a.score - b.score || a.label.localeCompare(b.label)).slice(0, 12);
    sel = Math.min(sel, Math.max(0, items.length - 1));
    list.textContent = "";
    if (!items.length) { list.append(el("p", "find-empty", "Nada com esse nome.")); return; }
    items.forEach((it, i) => {
      const b = el("button", "qs-item" + (i === sel ? " sel" : ""));
      b.type = "button";
      const ic = el("span", "qs-ic");
      if (it.av) ic.append(avatarEl(it.av, "xs"));
      else ic.innerHTML = it.k === "voice" ? I.speaker : "#";
      const nm = el("span", "qs-name", it.label);
      b.append(ic, nm);
      if (it.unread) b.append(el("i", "qs-dot"));
      b.append(el("small", "qs-sub", it.sub));
      b.onmouseenter = () => { sel = i; list.querySelectorAll(".qs-item").forEach((x, j) => x.classList.toggle("sel", j === sel)); };
      b.onclick = () => { d.close(); it.go(); };
      list.append(b);
    });
  };
  inp.oninput = () => { sel = 0; draw(); };
  inp.onkeydown = (e) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!items.length) return;
      sel = (sel + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
      list.querySelectorAll(".qs-item").forEach((x, j) => x.classList.toggle("sel", j === sel));
      list.querySelector(".qs-item.sel")?.scrollIntoView({ block: "nearest" });
    } else if (e.key === "Enter") { e.preventDefault(); const it = items[sel]; if (it) { d.close(); it.go(); } }
  };
  d.addEventListener("close", () => d.remove());
  d.addEventListener("click", (e) => { if (e.target === d) d.close(); });
  draw();
  d.showModal();
  inp.focus();
}
window.addEventListener("keydown", (e) => {
  if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "k" && S.me && !$("#app").hidden) {
    if (document.querySelector("dialog[open]:not(#qsDlg)")) return;
    e.preventDefault();
    e.stopPropagation();
    openSwitcher();
  }
}, true);


// =====================================================================
// LEVA 3 (2026-11-29): painel do microfone, call que ocupa a tela, caixa de entrada, eventos, favoritos
// =====================================================================
$("#cMicMore").onclick = async (e) => {
  e.stopPropagation();
  const open = document.querySelector(".mic-pop");
  if (open) return open.remove();
  try { await fillDevices(); renderVoicePane(); } catch {}
  const c = audioCfg();
  const pop = el("div", "mic-pop");
  const row = (label, node) => { const r = el("div", "mp-row"); r.append(el("span", "mp-l", label), node); pop.append(r); };
  const cloneSel = (src) => { const x = el("select"); x.innerHTML = src.innerHTML; x.value = src.value; x.onchange = () => { src.value = x.value; src.dispatchEvent(new Event("change")); }; return x; };
  const cloneRange = (src) => { const x = el("input"); x.type = "range"; x.min = src.min || 0; x.max = src.max || 100; x.value = src.value; x.oninput = () => { src.value = x.value; src.dispatchEvent(new Event("input")); }; return x; };
  row("Microfone", cloneSel($("#aIn")));
  const seg = el("div", "mp-seg");
  for (const [k, label] of [["isolamento", "Isolamento de voz"], ["estudio", "Estúdio"], ["personalizado", "Personalizado"]]) {
    const b = el("button", voicePresetOf(c) === k ? "on" : "", label);
    b.type = "button";
    b.onclick = () => { const r = document.querySelector(`#aVoicePreset input[value="${k}"]`); if (r) { r.checked = true; r.onchange(); } seg.querySelectorAll("button").forEach((x) => x.classList.toggle("on", x === b)); };
    seg.append(b);
  }
  row("Perfil de entrada", seg);
  row("Saída de áudio", cloneSel($("#aOut")));
  pop.append(el("div", "sep"));
  row("Volume do microfone", cloneRange($("#aInVol")));
  row("Volume das pessoas", cloneRange($("#aOutVol")));
  pop.append(el("div", "sep"));
  const go = el("button", "mp-link");
  go.type = "button";
  go.innerHTML = '<i class="ph-bold ph-gear"></i> Configurações de voz';
  go.onclick = () => { pop.remove(); openSettings(); showPane("voz"); };
  pop.append(go);
  document.body.append(pop);
  const r = $("#cMicMore").getBoundingClientRect();
  pop.style.left = Math.max(8, Math.min(r.left + r.width / 2 - pop.offsetWidth / 2, innerWidth - pop.offsetWidth - 8)) + "px";
  pop.style.top = Math.max(8, r.top - pop.offsetHeight - 10) + "px";
  setTimeout(() => document.addEventListener("pointerdown", function off(ev) { if (!pop.isConnected) return document.removeEventListener("pointerdown", off); if (!pop.contains(ev.target) && ev.target !== $("#cMicMore")) { pop.remove(); document.removeEventListener("pointerdown", off); } }), 0);
};

// ---- call: cor da foto no quadro de quem esta sem camera
const tintCache = new Map();
function tintTile(t, u) {
  const prof = S.profiles?.[u.uid] || {};
  const src = stillAv(u.avatar || prof.avatar);
  const fallback = T.color(u.color || prof.color);
  t.style.setProperty("--tile-tint", fallback);
  if (!src) return;
  if (tintCache.has(src)) return t.style.setProperty("--tile-tint", tintCache.get(src));
  const img = new Image();
  img.crossOrigin = "anonymous";
  img.onload = () => {
    try {
      const c = document.createElement("canvas"); c.width = c.height = 12;
      const g = c.getContext("2d"); g.drawImage(img, 0, 0, 12, 12);
      const d = g.getImageData(0, 0, 12, 12).data;
      let r = 0, gg = 0, b = 0, n = 0;
      for (let k = 0; k < d.length; k += 4) { if (d[k + 3] < 128) continue; r += d[k]; gg += d[k + 1]; b += d[k + 2]; n++; }
      if (!n) return;
      const col = `rgb(${Math.round(r / n)}, ${Math.round(gg / n)}, ${Math.round(b / n)})`;
      tintCache.set(src, col);
      t.style.setProperty("--tile-tint", col);
    } catch {}
  };
  img.src = src;
}
// ---- call: cartao "chamar pra call" quando a sala esta quase vazia
function inviteTile() {
  const box = (inviteTile.el ||= (() => {
    const d = el("div", "tile invite-tile");
    d.innerHTML = '<i class="ph-duotone ph-users-three"></i>';
    d.append(el("b", null, "Tá vazio por aqui"), el("span", null, "Convide pessoas para a chamada"));
    const row = el("div", "it-row");
    const inv = el("button", "btn primary", "Copiar convite");
    inv.type = "button";
    inv.onclick = (e) => { e.stopPropagation(); $("#inviteBtn").click(); };
    const call = el("button", "btn ghost", "Avisar no chat");
    call.type = "button";
    call.onclick = (e) => {
      e.stopPropagation();
      const txt = S.channels.find((c) => c.type === "text" && !c.dm && !c.discord && !c.private);
      const vc = S.channels.find((c) => c.id === V.channel);
      if (!txt) return;
      S.socket.emit("message", { channelId: txt.id, text: `Entrou em ${vc ? vc.name : "sala de voz"}.` }, (r) => (r?.ok ? toast(`Aviso enviado em #${txt.name}.`) : LobbyUI.alert(r?.erro || "Não foi possível enviar o aviso.")));
    };
    row.append(inv, call);
    d.append(row);
    return d;
  })());
  return box;
}
const renderStageBase = renderStage;
renderStage = function () {
  renderStageBase();
  const stage = $("#stage");
  if (!V.channel || stage.hidden) return;
  const people = S.voice[V.channel] || [];
  const alone = people.length <= 1 && !focusKey && stage.querySelectorAll(":scope > .tile:not(.invite-tile)").length <= 1;
  const inv = inviteTile();
  if (alone && inv.parentNode !== stage) stage.append(inv);
  if (!alone && inv.parentNode) inv.remove();
  stage.dataset.n = String(stage.querySelectorAll(":scope > .tile").length);
  for (const [k, t] of tiles) { if (!t._tinted) { t._tinted = 1; const u = people.find((x) => k.startsWith(x.id + ":")); if (u) tintTile(t, u); } }
  wake();
};

// ---- caixa de entrada: nao lidas e mencoes de todos os canais
function renderInboxDot() {
  const b = $("#inboxBtn");
  if (!b) return;
  const n = S.unread?.size || 0;
  b.classList.toggle("has", n > 0);
  b.title = n ? `Caixa de entrada · ${n} ${n === 1 ? "canal não lido" : "canais não lidos"}` : "Caixa de entrada";
}
function openInbox() {
  if (PP.anchor === $("#inboxBtn")) return closePopPanel();
  const body = popPanel($("#inboxBtn"), "Caixa de entrada", "inbox-pop");
  const tabs = el("div", "ib-tabs");
  const list = el("div", "ib-list");
  body.append(tabs, list);
  const show = (k) => {
    tabs.querySelectorAll("button").forEach((b) => b.classList.toggle("on", b.dataset.k === k));
    list.textContent = "";
    if (k === "unread") {
      const chans = S.channels.filter((c) => S.unread.has(c.id));
      if (!chans.length) return list.append(el("p", "find-empty", "Tudo lido por aqui."));
      for (const c of chans) {
        const msgs = S.messages[c.id] || [];
        const last = msgs[msgs.length - 1];
        const it = el("div", "ib-item");
        const go = el("button", "ib-go");
        go.type = "button";
        const h = el("div", "fi-head");
        h.append(el("b", null, c.dm ? c.name : "#" + c.name), el("span", "fi-where", c.dm ? "conversa privada" : c.group || ""));
        if (last) h.append(el("time", null, fmtDay(last.at)));
        go.append(h, el("div", "fi-text", last ? `${authorOf(last).name || last.author}: ${String(last.text || "anexo").replace(/\s+/g, " ").slice(0, 140)}` : "Mensagens novas"));
        go.onclick = () => { closePopPanel(); openChannel(c.id); };
        const ok = el("button", "icon-btn ib-ok");
        ok.type = "button";
        ok.title = "Marcar como lida";
        ok.innerHTML = '<i class="ph-bold ph-check"></i>';
        ok.onclick = () => { markChannelRead(c.id); renderInboxDot(); show("unread"); };
        it.append(go, ok);
        list.append(it);
      }
      const all = el("button", "btn ghost sm ib-all", "Marcar tudo como lido");
      all.type = "button";
      all.onclick = () => { for (const c of chans) markChannelRead(c.id); renderInboxDot(); show("unread"); };
      list.append(all);
    } else {
      const ms = [];
      for (const [cid, arr] of Object.entries(S.messages || {})) for (const m of arr || []) if (m.authorKey !== S.me?.uid && mentionsMe(m)) ms.push({ ...m, channelId: m.channelId || cid });
      ms.sort((a, b) => b.at - a.at);
      if (!ms.length) return list.append(el("p", "find-empty", "Você não tem menções."));
      for (const m of ms.slice(0, 40)) list.append(findItem(m));
    }
  };
  for (const [k, label] of [["unread", "Não lidas"], ["mentions", "Menções"]]) { const b = el("button", null, label); b.type = "button"; b.dataset.k = k; b.onclick = () => show(k); tabs.append(b); }
  show("unread");
}
$("#inboxBtn").onclick = openInbox;

// ---- favoritos: canais fixos no topo da lista
const favs = () => new Set(Profile.data.favoritos || []);
function toggleFav(id) {
  const f = favs();
  if (f.has(id)) f.delete(id); else f.add(id);
  Profile.save({ favoritos: [...f] });
  renderChannels();
}

// ---- eventos ("Jogatina sexta 21h"), com quem vai e aviso na hora
S.events = S.events || [];
const evWhen = (at) => {
  const d = new Date(at), now = new Date();
  const day = d.toDateString() === now.toDateString() ? "hoje" : d.toDateString() === new Date(Date.now() + 864e5).toDateString() ? "amanhã" : d.toLocaleDateString("pt-BR", { weekday: "long", day: "numeric", month: "short" });
  return `${day}, ${d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}`;
};
const upcomingEvents = () => (S.events || []).filter((e) => e.at > Date.now() - 2 * 3600e3).sort((a, b) => a.at - b.at);
function openEvents() {
  document.querySelector("#evDlg")?.remove();
  const d = el("dialog", "dialog ev-dlg");
  d.id = "evDlg";
  const head = el("div", "ev-head");
  head.append(el("h3", null, "Eventos"));
  const x = el("button", "icon-btn");
  x.type = "button"; x.title = "Fechar"; x.innerHTML = '<i class="ph-bold ph-x"></i>';
  x.onclick = () => d.close();
  head.append(x);
  const list = el("div", "ev-list");
  const form = el("form", "ev-form");
  form.innerHTML = `<b>Criar evento</b>
    <input class="text-in" id="evTitle" maxlength="80" placeholder="Nome (ex.: Jogatina de Valorant)" required />
    <div class="ev-when"><input class="text-in" id="evDate" type="date" required /><input class="text-in" id="evTime" type="time" required /></div>
    <input class="text-in" id="evDesc" maxlength="300" placeholder="Detalhes (opcional)" />
    <button class="btn primary" type="submit">Criar evento</button>`;
  d.append(head, list, form);
  document.body.append(d);
  const tomorrow = new Date(Date.now() + 864e5);
  form.querySelector("#evDate").value = tomorrow.toISOString().slice(0, 10);
  form.querySelector("#evTime").value = "21:00";
  form.onsubmit = (e) => {
    e.preventDefault();
    const at = new Date(`${form.querySelector("#evDate").value}T${form.querySelector("#evTime").value}`).getTime();
    S.socket.emit("event-create", { title: form.querySelector("#evTitle").value, desc: form.querySelector("#evDesc").value, at }, (r) => {
      if (!r?.ok) return LobbyUI.alert(r?.erro || "Não foi possível criar o evento.");
      form.querySelector("#evTitle").value = ""; form.querySelector("#evDesc").value = "";
      toast("Evento criado.");
    });
  };
  const draw = () => {
    list.textContent = "";
    const evs = upcomingEvents();
    if (!evs.length) list.append(el("p", "find-empty", "Nenhum evento marcado. Crie o primeiro aqui embaixo."));
    for (const ev of evs) {
      const it = el("div", "ev-item" + (ev.at <= Date.now() ? " live" : ""));
      const dt = new Date(ev.at);
      const cal = el("div", "ev-cal");
      cal.append(el("small", null, dt.toLocaleDateString("pt-BR", { month: "short" }).replace(".", "")), el("b", null, String(dt.getDate())));
      const tx = el("div", "ev-tx");
      tx.append(el("span", "ev-time", ev.at <= Date.now() ? "Acontecendo agora" : evWhen(ev.at)), el("b", "ev-title", ev.title));
      if (ev.desc) tx.append(el("span", "ev-desc", ev.desc));
      const who = el("div", "ev-who");
      for (const uid of (ev.going || []).slice(0, 6)) who.append(avatarEl(S.profiles?.[uid] || { name: "?" }, "xs"));
      who.append(el("span", null, `${(ev.going || []).length} ${(ev.going || []).length === 1 ? "vai" : "vão"}`));
      tx.append(who);
      const acts = el("div", "ev-acts");
      const going = (ev.going || []).includes(S.me?.uid);
      const rs = el("button", "btn " + (going ? "ghost" : "primary"), going ? "Não vou mais" : "Vou");
      rs.type = "button";
      rs.onclick = () => S.socket.emit("event-rsvp", ev.id);
      acts.append(rs);
      if (ev.by === S.me?.uid || can("manageServer")) {
        const del = el("button", "icon-btn danger");
        del.type = "button"; del.title = "Apagar evento"; del.innerHTML = '<i class="ph-bold ph-trash"></i>';
        del.onclick = async () => { if (await LobbyUI.confirm(`Apagar o evento "${ev.title}"?`, { ok: "Apagar", danger: true })) S.socket.emit("event-delete", ev.id); };
        acts.append(del);
      }
      it.append(cal, tx, acts);
      list.append(it);
    }
  };
  d._draw = draw;
  draw();
  d.addEventListener("close", () => d.remove());
  d.addEventListener("click", (e) => { if (e.target === d) d.close(); });
  d.showModal();
}
// aviso: 10 minutos antes e na hora (so para quem marcou "Vou")
setInterval(() => {
  if (!S.me) return;
  let seen; try { seen = JSON.parse(localStorage.getItem("lobbyEvAvisos") || "{}"); } catch { seen = {}; }
  for (const ev of S.events || []) {
    if (!(ev.going || []).includes(S.me.uid)) continue;
    const left = ev.at - Date.now();
    const k10 = ev.id + ":10", k0 = ev.id + ":0";
    if (left <= 10 * 60e3 && left > 0 && !seen[k10]) { seen[k10] = 1; toast(`Evento em breve: ${ev.title}, às ${new Date(ev.at).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}.`); cornerNotify({ title: "Evento em breve", body: ev.title }); }
    if (left <= 0 && left > -15 * 60e3 && !seen[k0]) { seen[k0] = 1; toast(`Começou: ${ev.title}`); cornerNotify({ title: "Começou agora", body: ev.title }); }
  }
  try { localStorage.setItem("lobbyEvAvisos", JSON.stringify(seen)); } catch {}
}, 20e3);

// ---- lista de canais: linha "Eventos" no topo e o pontinho da caixa de entrada
const renderChannelsBase = renderChannels;
renderChannels = function () {
  renderChannelsBase();
  const nav = $("#channels");
  const n = upcomingEvents().length;
  const row = el("button", "ev-row");
  row.type = "button";
  row.innerHTML = '<i class="ph-bold ph-calendar-blank"></i>';
  row.append(el("span", null, "Eventos"));
  if (n) row.append(el("small", "ev-n", String(n)));
  row.onclick = openEvents;
  nav.prepend(row);
  renderInboxDot();
};

// ---- arrastar arquivo para qualquer lugar do chat (com aviso na tela) e colar qualquer arquivo
const dropHint = el("div", "drop-hint");
dropHint.innerHTML = '<i class="ph-bold ph-upload-simple"></i><b>Solte para enviar</b>';
dropHint.hidden = true;
$("#textView").append(dropHint);
let dragDepth = 0;
$("#textView").addEventListener("dragenter", (e) => { if ([...(e.dataTransfer?.types || [])].includes("Files")) { dragDepth++; dropHint.hidden = false; } });
$("#textView").addEventListener("dragleave", () => { dragDepth = Math.max(0, dragDepth - 1); if (!dragDepth) dropHint.hidden = true; });
$("#textView").addEventListener("dragover", (e) => e.preventDefault());
$("#textView").addEventListener("drop", (e) => {
  e.preventDefault();
  dragDepth = 0; dropHint.hidden = true;
  if (e.target.closest("#messages")) return; // o chat ja trata
  const f = e.dataTransfer.files[0];
  if (f) attachAny(f);
});
input.addEventListener("paste", (e) => {
  const file = [...(e.clipboardData?.files || [])][0];
  if (file && !file.type.startsWith("image/")) { e.preventDefault(); attachAny(file); }
});


// =====================================================================
// LEVA 4 (2026-11-29): previa da transmissao, ausente automatico, encaminhar, agendar, atalhos (Ctrl+/)
// =====================================================================
// ---- previa da transmissao: quem transmite manda uma foto pequena da tela a cada 15 s
S.thumbs = S.thumbs || {};
// tira UMA foto e solta a imagem (antes um video escondido ficava tocando a tela inteira o tempo todo)
setInterval(async () => {
  const tr = V.screen?.getVideoTracks?.()[0];
  if (!tr || tr.readyState !== "live" || !S.socket) return;
  const v = document.createElement("video");
  v.muted = true; v.playsInline = true; v.srcObject = new MediaStream([tr]);
  try {
    await v.play();
    if (!v.videoWidth) await new Promise((r) => { v.onloadeddata = r; setTimeout(r, 1500); });
    if (!v.videoWidth) return;
    const c = document.createElement("canvas");
    c.width = 320; c.height = Math.round(320 * v.videoHeight / v.videoWidth) || 180;
    c.getContext("2d").drawImage(v, 0, 0, c.width, c.height);
    S.socket.emit("screen-thumb", c.toDataURL("image/jpeg", 0.6));
  } catch {} finally { v.pause(); v.srcObject = null; }
}, 15e3);
let thumbPop = null;
function showThumb(li, u) {
  hideThumb();
  const url = S.thumbs[u.uid];
  const p = el("div", "thumb-pop");
  if (url) { const img = el("img"); img.src = url; img.alt = ""; p.append(img); }
  else p.append(el("div", "thumb-wait", "A prévia aparece em alguns segundos"));
  p.append(el("span", null, `${u.name || "Alguém"} está transmitindo`));
  document.body.append(p);
  const r = li.getBoundingClientRect();
  p.style.left = r.right + 10 + "px";
  p.style.top = Math.max(8, Math.min(r.top - 20, innerHeight - p.offsetHeight - 8)) + "px";
  thumbPop = p;
}
function hideThumb() { thumbPop?.remove(); thumbPop = null; }

// ---- ausente automatico: 10 min sem mexer no PC vira "Ausente"; mexeu, volta para "Online"
let lastInput = Date.now();
for (const ev of ["pointermove", "keydown", "pointerdown", "wheel"]) addEventListener(ev, () => (lastInput = Date.now()), { passive: true });
setInterval(async () => {
  if (!S.me) return;
  let idle = (Date.now() - lastInput) / 1000;
  try { if (window.lobbyDesktop?.idleSeconds) idle = await window.lobbyDesktop.idleSeconds(); } catch {}
  const inCall = !!V.channel && V.micOn;
  if (statusOf(S.me) === "online" && idle >= 600 && !inCall) { S.autoAway = true; setMyStatus("away"); }
  else if (S.autoAway && statusOf(S.me) === "away" && idle < 60) { S.autoAway = false; setMyStatus("online"); }
}, 30e3);

// ---- encaminhar mensagem para outro canal ou conversa
function forwardMsg(m) {
  const anchor = document.querySelector(`#messages [data-mid="${CSS.escape(m.id)}"]`) || $("#msgInput");
  const body = popPanel($("#tbSearchBox"), "Encaminhar para…", "fwd-pop");
  const from = S.channels.find((c) => c.id === m.channelId);
  const who = authorOf(m).name || m.author || "alguém";
  for (const c of S.channels.filter((x) => x.type === "text" && !x.discord && x.id !== m.channelId)) {
    const b = el("button", "ff-item");
    b.type = "button";
    b.innerHTML = c.dm ? '<i class="ph-bold ph-chat-circle-dots"></i>' : '<i class="ph-bold ph-hash"></i>';
    const tx = el("span");
    tx.append(el("b", null, c.dm ? c.name : c.name), el("small", null, c.dm ? "conversa privada" : c.group || "canal"));
    b.append(tx);
    b.onclick = () => {
      const extra = m.image ? `\n${location.origin}${m.image}` : m.file?.url ? `\n${location.origin}${m.file.url}` : "";
      const text = `↪ Encaminhada de ${who}${from && !from.dm ? " em #" + from.name : ""}:\n${m.text || ""}${extra}`.slice(0, 4000);
      S.socket.emit("message", { channelId: c.id, text }, (r) => (r?.ok ? toast(`Encaminhada para ${c.dm ? c.name : "#" + c.name}`) : LobbyUI.alert(r?.erro || "Não foi possível encaminhar.")));
      closePopPanel();
    };
    body.append(b);
  }
  void anchor;
}

// ---- agendar mensagem (fica neste PC; o Lobby precisa estar aberto na hora)
const Scheduled = {
  list() { try { const l = JSON.parse(localStorage.getItem("lobbyAgendadas") || "[]"); return Array.isArray(l) ? l : []; } catch { return []; } },
  save(l) { try { localStorage.setItem("lobbyAgendadas", JSON.stringify(l)); } catch {} },
};
function openSchedule() {
  document.querySelector("#schDlg")?.remove();
  const d = el("dialog", "dialog sch-dlg");
  d.id = "schDlg";
  const ch = S.channels.find((c) => c.id === S.current);
  const f = el("form", "ev-form");
  f.innerHTML = `<h3>Agendar mensagem</h3><p class="sch-sub"></p>
    <textarea class="text-in" id="schText" rows="4" maxlength="4000" placeholder="O que vai ser enviado" required></textarea>
    <div class="ev-when"><input class="text-in" id="schDate" type="date" required /><input class="text-in" id="schTime" type="time" required /></div>
    <small class="sch-note">O Lobby precisa estar aberto neste PC na hora. Se estiver fechado, a mensagem vai assim que você abrir.</small>
    <div class="row"><button type="button" class="btn ghost" id="schCancel">Cancelar</button><button class="btn primary" type="submit">Agendar</button></div>`;
  d.append(f);
  document.body.append(d);
  f.querySelector(".sch-sub").textContent = ch ? `Em ${ch.dm ? ch.name : "#" + ch.name}` : "";
  f.querySelector("#schText").value = $("#msgInput").value;
  const soon = new Date(Date.now() + 3600e3);
  f.querySelector("#schDate").value = `${soon.getFullYear()}-${String(soon.getMonth() + 1).padStart(2, "0")}-${String(soon.getDate()).padStart(2, "0")}`;
  f.querySelector("#schTime").value = `${String(soon.getHours()).padStart(2, "0")}:${String(soon.getMinutes()).padStart(2, "0")}`;
  f.querySelector("#schCancel").onclick = () => d.close();
  f.onsubmit = (e) => {
    e.preventDefault();
    const at = new Date(`${f.querySelector("#schDate").value}T${f.querySelector("#schTime").value}`).getTime();
    const text = f.querySelector("#schText").value.trim();
    if (!text || !at) return;
    if (at < Date.now() + 30e3) return LobbyUI.alert("Escolha um horário daqui a pelo menos 1 minuto.");
    Scheduled.save([...Scheduled.list(), { id: Math.random().toString(36).slice(2), server: location.host, channelId: S.current, text, at }]);
    if ($("#msgInput").value.trim() === text) { $("#msgInput").value = ""; $("#msgInput").dispatchEvent(new Event("input")); }
    d.close();
    toast(`Agendada para ${new Date(at).toLocaleString("pt-BR", { weekday: "short", hour: "2-digit", minute: "2-digit" })}`);
  };
  d.addEventListener("close", () => d.remove());
  d.showModal();
}
function openScheduledList() {
  const body = popPanel($("#tbSearchBox"), "Mensagens agendadas", "sch-pop");
  const draw = () => {
    body.textContent = "";
    const mine = Scheduled.list().filter((x) => x.server === location.host).sort((a, b) => a.at - b.at);
    if (!mine.length) return body.append(el("p", "find-empty", "Nenhuma mensagem agendada."));
    for (const x of mine) {
      const ch = S.channels.find((c) => c.id === x.channelId);
      const it = el("div", "ib-item");
      const tx = el("div", "ib-go");
      const h = el("div", "fi-head");
      h.append(el("b", null, ch ? (ch.dm ? ch.name : "#" + ch.name) : "canal"), el("time", null, new Date(x.at).toLocaleString("pt-BR", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })));
      tx.append(h, el("div", "fi-text", x.text));
      const del = el("button", "icon-btn ib-ok");
      del.type = "button"; del.title = "Cancelar"; del.innerHTML = '<i class="ph-bold ph-x"></i>';
      del.onclick = () => { Scheduled.save(Scheduled.list().filter((y) => y.id !== x.id)); draw(); };
      it.append(tx, del);
      body.append(it);
    }
  };
  draw();
}
setInterval(() => {
  if (!S.me || !S.socket?.connected) return;
  const all = Scheduled.list();
  const due = all.filter((x) => x.server === location.host && x.at <= Date.now() && S.channels.some((c) => c.id === x.channelId));
  if (!due.length) return;
  Scheduled.save(all.filter((x) => !due.includes(x)));
  for (const x of due) S.socket.emit("message", { channelId: x.channelId, text: x.text }, (r) => { if (!r?.ok) toast("Uma mensagem agendada não foi enviada. " + (r?.erro || "Tente novamente.")); });
}, 15e3);

// ---- Ctrl+/ : todos os atalhos do Lobby numa janela
function openShortcuts() {
  const old = document.querySelector("#kbDlg");
  if (old) return old.close();
  const d = el("dialog", "dialog kb-dlg");
  d.id = "kbDlg";
  d.append(el("h3", null, "Atalhos do teclado"));
  const grid = el("div", "kbh-grid");
  const row = (label, parts) => { const r = el("div", "kbh-row"); r.append(el("span", null, label)); const k = el("span", "kbh-keys"); parts.forEach((p, i) => { if (i) k.append(el("span", "kb-plus", "+")); k.append(el("kbd", null, p)); }); r.append(k); grid.append(r); };
  const sec = (t) => grid.append(el("b", "kbh-sec", t));
  sec("Navegar");
  row("Ir para um canal, conversa ou pessoa", ["Ctrl", "K"]);
  row("Ver os atalhos", ["Ctrl", "/"]);
  row("Fechar janela ou menu", ["Esc"]);
  sec("Mensagens");
  row("Enviar", ["Enter"]);
  row("Nova linha", ["Shift", "Enter"]);
  row("Cancelar resposta ou edição", ["Esc"]);
  sec("Transmissão");
  row("Tela cheia", ["F"]);
  row("Desenhar na transmissão", ["D"]);
  try {
    const keys = keysCfg();
    sec("Atalhos que você configura");
    for (const [id, name] of KEY_ACTIONS) if (keys[id]) row(name, comboLabel(keys[id]));
  } catch {}
  d.append(grid);
  const foot = el("div", "row");
  const cfg = el("button", "btn ghost", "Mudar atalhos");
  cfg.type = "button";
  cfg.onclick = () => { d.close(); openSettings(); showPane("atalhos"); };
  const ok = el("button", "btn primary", "Fechar");
  ok.type = "button";
  ok.onclick = () => d.close();
  foot.append(el("span", "spacer"), cfg, ok);
  d.append(foot);
  d.addEventListener("close", () => d.remove());
  d.addEventListener("click", (e) => { if (e.target === d) d.close(); });
  document.body.append(d);
  d.showModal();
}
window.addEventListener("keydown", (e) => {
  if ((e.ctrlKey || e.metaKey) && !e.altKey && (e.key === "/" || e.code === "Slash" || e.code === "IntlRo") && S.me && !$("#app").hidden) {
    if (document.querySelector("dialog[open]:not(#kbDlg)")) return;
    e.preventDefault();
    openShortcuts();
  }
}, true);


// =====================================================================
// LEVA 5 (2026-11-29): paineis fecham ao trocar de canal, Conversas privadas, voz em secoes, fotos em grade
// =====================================================================
// ---- paineis (fixadas/busca/caixa) fecham ao trocar de canal ou abrir uma janela
const openChannelBase = openChannel;
openChannel = function (...args) { closePopPanel(); document.querySelector(".dm-pop")?.remove(); return openChannelBase.apply(this, args); };
const showModalBase = HTMLDialogElement.prototype.showModal;
HTMLDialogElement.prototype.showModal = function (...a) { closePopPanel(); document.querySelector(".dm-pop")?.remove(); return showModalBase.apply(this, a); };

// ---- Conversas privadas: um lugar so, no topo da lista
function dmLast(c) { const l = S.messages[c.id] || []; return l[l.length - 1] || null; }
function openDmPanel(anchor) {
  const old = document.querySelector(".dm-pop");
  if (old) return old.remove();
  const p = el("div", "dm-pop");
  const head = el("div", "pp-head");
  head.append(el("b", null, "Conversas"));
  const x = el("button", "icon-btn pp-x");
  x.type = "button"; x.title = "Fechar (Esc)"; x.innerHTML = '<i class="ph-bold ph-x"></i>';
  x.onclick = () => p.remove();
  head.append(x);
  const q = Object.assign(el("input", "text-in dm-q"), { placeholder: "Procurar ou começar uma conversa" });
  const list = el("div", "dm-list");
  p.append(head, q, list);
  const draw = () => {
    const t = q.value.trim().toLowerCase();
    list.textContent = "";
    const dms = S.channels.filter((c) => c.dm && (!t || c.name.toLowerCase().includes(t))).sort((a, b) => (dmLast(b)?.at || 0) - (dmLast(a)?.at || 0));
    if (dms.length) list.append(el("div", "dm-sec", "Suas conversas"));
    for (const c of dms) {
      const b = el("button", "dm-item" + (S.unread.has(c.id) ? " unread" : "") + (c.id === S.current ? " on" : ""));
      b.type = "button";
      const prof = S.profiles?.[c.uid] || { name: c.name };
      const u = S.users.find((x) => x.uid === c.uid);
      const av = avatarEl(prof);
      av.classList.add("dot", "st-" + (u ? statusOf(u) : "offline"));
      const tx = el("span", "dm-tx");
      const last = dmLast(c);
      tx.append(el("b", null, c.name), el("small", null, last ? `${last.authorKey === S.me?.uid ? "Você: " : ""}${String(last.text || "anexo").replace(/\s+/g, " ").slice(0, 60)}` : "Comece a conversa"));
      b.append(av, tx);
      if (S.unread.has(c.id)) b.append(el("i", "dm-dot"));
      b.onclick = () => { p.remove(); openChannel(c.id); };
      list.append(b);
    }
    const withDm = new Set(S.channels.filter((c) => c.dm).map((c) => c.uid));
    const people = (S.users || []).filter((u) => u.uid && u.uid !== S.me?.uid && !u.bot && !withDm.has(u.uid) && statusOf(u) !== "invisible" && (!t || (S.profiles?.[u.uid]?.name || u.name || "").toLowerCase().includes(t)));
    if (people.length) list.append(el("div", "dm-sec", "Online agora"));
    for (const u of people) {
      const b = el("button", "dm-item");
      b.type = "button";
      const prof = S.profiles?.[u.uid] || u;
      const av = avatarEl(prof);
      av.classList.add("dot", "st-" + statusOf(u));
      const tx = el("span", "dm-tx");
      tx.append(el("b", null, prof.name || u.name), el("small", null, "Mandar mensagem"));
      b.append(av, tx);
      b.onclick = () => { p.remove(); openDm(u.uid); };
      list.append(b);
    }
    if (!dms.length && !people.length) list.append(el("p", "find-empty", t ? "Ninguém com esse nome." : "Ninguém online para conversar agora."));
  };
  q.oninput = draw;
  draw();
  document.body.append(p);
  const r = anchor.getBoundingClientRect();
  p.style.left = r.right + 10 + "px";
  p.style.top = Math.max(8, Math.min(r.top, innerHeight - p.offsetHeight - 8)) + "px";
  q.focus();
  setTimeout(() => document.addEventListener("pointerdown", function off(e) { if (!p.isConnected) return document.removeEventListener("pointerdown", off); if (!p.contains(e.target) && !anchor.contains(e.target)) { p.remove(); document.removeEventListener("pointerdown", off); } }), 0);
  p.addEventListener("keydown", (e) => { if (e.key === "Escape") { e.stopPropagation(); p.remove(); } });
}
const renderChannelsLeva4 = renderChannels;
renderChannels = function () {
  renderChannelsLeva4();
  const nav = $("#channels");
  const unread = S.channels.filter((c) => c.dm && S.unread.has(c.id)).length;
  const row = el("button", "ev-row dm-row" + (String(S.current).startsWith("dm:") ? " on" : ""));
  row.type = "button";
  row.innerHTML = '<i class="ph-bold ph-chat-circle-dots"></i>';
  row.append(el("span", null, "Conversas"));
  if (unread) row.append(el("small", "ev-n red", String(unread)));
  row.onclick = () => openDmPanel(row);
  nav.prepend(row);
  // beta-ui 14 (F): Conversas e Eventos lado a lado, como 2 botoes no topo da lista
  const tiles = el("div", "side-tiles");
  tiles.append(row, ...nav.querySelectorAll(":scope > .ev-row"));
  nav.prepend(tiles);
};

// ---- Voz e video: secoes que abrem e fecham (a primeira comeca aberta)
(() => {
  const pane = document.querySelector('#settings .pane[data-pane="voz"]');
  if (!pane) return;
  let open;
  try { open = JSON.parse(localStorage.getItem("lobbyVozAbertas") || "null"); } catch {}
  const secs = [...pane.querySelectorAll(":scope > .sg")].filter((g) => g.querySelector(":scope > .sg-h"));
  secs.forEach((g, i) => {
    const h = g.querySelector(":scope > .sg-h");
    const key = h.textContent.trim();
    g.classList.add("fold");
    const isOpen = open ? open.includes(key) : i === 0;
    g.classList.toggle("closed", !isOpen);
    h.setAttribute("role", "button");
    h.tabIndex = 0;
    h.setAttribute("aria-expanded", String(isOpen));
    const toggle = () => {
      g.classList.toggle("closed");
      h.setAttribute("aria-expanded", String(!g.classList.contains("closed")));
      try { localStorage.setItem("lobbyVozAbertas", JSON.stringify(secs.filter((x) => !x.classList.contains("closed")).map((x) => x.querySelector(":scope > .sg-h").textContent.trim()))); } catch {}
    };
    h.onclick = toggle;
    h.onkeydown = (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggle(); } };
  });
})();

// ---- varias fotos seguidas da mesma pessoa: ficam lado a lado numa grade (como no Discord)
function imgOnly(row) {
  if (!row?.classList?.contains("msg") || row.classList.contains("merged")) return false;
  const body = row.querySelector(".body");
  if (body && body.textContent.trim()) return false;
  if (row.querySelector("video, .file-card, .link-card, .poll, .reply-ref")) return false;
  return row.querySelectorAll("img.att:not(.sticker)").length >= 1;
}
function groupImages() {
  const rows = [...document.querySelectorAll("#messages > .msg")];
  let anchor = null, count = 0;
  for (const row of rows) {
    if (row.classList.contains("merged")) { count++; continue; } // ja esta na grade de cima
    const prev = row.previousElementSibling;
    if (anchor && !row.classList.contains("head") && prev && (prev === anchor || prev.classList.contains("merged")) && imgOnly(row) && count < 6) {
      let grid = anchor.querySelector(".att-grid");
      if (!grid) { const first = anchor.querySelector("img.att:not(.sticker)"); grid = el("div", "att-grid"); first.before(grid); grid.append(first); }
      for (const img of row.querySelectorAll("img.att:not(.sticker)")) grid.append(img);
      row.classList.add("merged");
      count++;
      grid.dataset.n = String(grid.children.length);
      continue;
    }
    if (imgOnly(row)) { anchor = row; count = 1; } else { anchor = null; count = 0; }
  }
}
const renderMessagesLeva5 = renderMessages;
renderMessages = function (...a) { const r = renderMessagesLeva5.apply(this, a); groupImages(); return r; };
const appendMessageLeva5 = appendMessage;
appendMessage = function (...a) { const r = appendMessageLeva5.apply(this, a); groupImages(); return r; };


// =====================================================================
// STEAM (2026-11-29): capas dos jogos, "Abrir na Steam", avisos de novidades e promocoes no chat
// =====================================================================
const SteamCache = new Map();
function steamInfo(name) {
  const k = String(name || "").toLowerCase().trim();
  if (!k || !S.socket) return Promise.resolve(null);
  if (!SteamCache.has(k)) SteamCache.set(k, new Promise((res) => S.socket.emit("steam-game", name, (g) => res(g?.appid ? g : null))));
  return SteamCache.get(k);
}
const steamHeader = (appid) => `https://cdn.akamai.steamstatic.com/steam/apps/${appid}/header.jpg`;
function openSteam(appid) {
  if (window.lobbyDesktop?.steamRun) window.lobbyDesktop.steamRun(appid);
  else window.open(`https://store.steampowered.com/app/${appid}/`, "_blank", "noopener");
}
function steamDecorate(root = document) {
  // "jogando agora" no cartao e no perfil: capa grande + botao
  for (const row of root.querySelectorAll(".lc-now[data-game]:not([data-steam])")) {
    row.dataset.steam = "1";
    steamInfo(row.dataset.game).then((g) => {
      if (!g) return;
      const art = el("img", "lc-now-art");
      art.src = steamHeader(g.appid); art.alt = ""; art.loading = "lazy";
      art.onerror = () => art.remove();
      row.prepend(art);
      row.classList.add("has-art");
      const b = el("button", "btn ghost sm lc-steam");
      b.type = "button";
      b.innerHTML = '<i class="ph-fill ph-steam-logo"></i> Abrir na Steam';
      b.title = "Abre o jogo na sua Steam (ou a página da loja)";
      b.onclick = (e) => { e.stopPropagation(); openSteam(g.appid); };
      row.append(b);
    });
  }
}
// bot Ofertas (beta-ui item 4, aprovado T): ticket escuro + ficha do jogo, canhoto verde com o desconto.
// O botao abre direto a loja da promocao. So aparece o dado que a Steam deu (sem inventar).
function dealTicket(st) {
  const box = el("div", "deal-tk");
  const cov = el("a", "deal-cov");
  cov.href = st.url; cov.target = "_blank"; cov.rel = "noopener noreferrer";
  cov.setAttribute("aria-label", "Abrir " + st.title + " na loja");
  const img = el("img"); img.alt = ""; img.loading = "lazy"; img.src = steamCapsule(st.appid);
  img.onerror = () => { if (!img.dataset.f) { img.dataset.f = "1"; img.src = steamHeader(st.appid); } else img.remove(); };
  cov.append(img);
  const tk = el("div", "deal-main");
  const top = el("div", "deal-top");
  const store = el("span", "deal-store");
  store.append(el("i"), document.createTextNode("Steam"));
  top.append(store);
  if (st.ends) {
    const days = Math.ceil((st.ends - Date.now()) / 864e5);
    top.append(el("span", null, days <= 0 ? "termina hoje" : days === 1 ? "termina amanhã" : `termina em ${days} dias`));
  }
  tk.append(top, el("h3", null, st.title));
  if (st.genres?.length) { const tags = el("div", "deal-tags"); for (const g of st.genres) tags.append(el("span", null, g)); tk.append(tags); }
  const stats = [];
  if (st.reviews != null) stats.push(["Análises", `${st.reviews}% positivas`, st.reviews >= 70 ? "good" : st.reviews < 40 ? "bad" : ""]);
  if (st.metacritic) stats.push(["Metacritic", String(st.metacritic), ""]);
  if (st.year) stats.push(["Lançamento", st.year, ""]);
  if (stats.length) {
    const g = el("div", "deal-stats");
    for (const [k, v, cls] of stats) { const d = el("div"); d.append(el("small", null, k), el("b", cls, v)); g.append(d); }
    tk.append(g);
  }
  const pr = el("div", "deal-price");
  if (st.was) pr.append(el("s", null, st.was));
  pr.append(el("b", null, st.price || ""));
  const who = (st.players || []).filter((u) => S.profiles?.[u]);
  if (who.length) {
    const pl = el("span", "deal-players");
    const avs = el("span", "deal-avs");
    for (const u of who.slice(0, 3)) avs.append(avatarEl({ ...S.profiles[u], uid: u }, "xs"));
    pl.append(avs, el("span", null, who.length === 1 ? "1 amigo joga" : `${who.length} amigos jogam`));
    pl.title = who.map((u) => S.profiles[u].name).join(", ");
    pr.append(pl);
  }
  tk.append(pr);
  const stub = el("div", "deal-stub");
  const go = el("a", "deal-go");
  go.href = st.url; go.target = "_blank"; go.rel = "noopener noreferrer";
  go.innerHTML = 'abrir Steam <i class="ph-bold ph-arrow-up-right"></i>';
  stub.append(el("b", null, `-${st.off}%`), go);
  box.append(cov, tk, stub);
  return box;
}
// mensagens do bot com noticia ou promocao: cartao com a capa
function steamMsgCards() {
  const list = S.messages[S.current] || [];
  for (const row of document.querySelectorAll("#messages > .msg:not([data-steam])")) {
    row.dataset.steam = "1";
    const m = list.find((x) => x.id === row.dataset.mid);
    if (!m?.steam?.appid) continue;
    const st = m.steam;
    if (st.v === 2 && st.kind === "sale") { row.append(dealTicket(st)); row.classList.add("has-ticket"); if (!st.ping) row.classList.add("ticket-only"); continue; }
    const card = el("a", "steam-card " + (st.kind === "sale" ? "sale" : "news"));
    card.href = st.url; card.target = "_blank"; card.rel = "noopener noreferrer";
    const img = el("img"); img.src = steamHeader(st.appid); img.alt = ""; img.loading = "lazy"; img.onerror = () => img.remove();
    const tx = el("div", "sc-tx");
    tx.append(el("small", null, st.kind === "sale" ? "Promoção na Steam" : `Novidade · ${st.game || "Steam"}`), el("b", null, st.title));
    if (st.kind === "sale") { const pr = el("div", "sc-price"); pr.append(el("span", "sc-off", `-${st.off}%`), el("s", null, st.was || ""), el("b", null, st.price || "")); tx.append(pr); }
    card.append(img, tx);
    row.append(card);
    row.classList.add("has-steam");
  }
}
new MutationObserver(() => { steamDecorate(); }).observe(document.body, { childList: true, subtree: true });
const renderMessagesSteam = renderMessages;
renderMessages = function (...a) { const r = renderMessagesSteam.apply(this, a); steamMsgCards(); return r; };
const appendMessageSteam = appendMessage;
appendMessage = function (...a) { const r = appendMessageSteam.apply(this, a); steamMsgCards(); return r; };
// configuracoes do servidor: canal dos avisos da Steam
function fillSteamChannel() {
  const sel = $("#srvSteamChannel");
  if (!sel) return;
  sel.textContent = "";
  sel.append(Object.assign(el("option", null, "Desligado"), { value: "" }));
  for (const c of S.channels.filter((x) => x.type === "text" && !x.dm && !x.discord)) sel.append(Object.assign(el("option", null, "#" + c.name), { value: c.id }));
  sel.value = S.steamChannel || "";
  sel.disabled = !can("manageServer");
}
$("#srvSteamChannel").onchange = (e) => { S.socket.emit("steam-channel", e.target.value || null); toast(e.target.value ? "Avisos da Steam ativados." : "Avisos da Steam desativados."); };
const openServerSettingsSteam = openServerSettings;
openServerSettings = function (...a) { const r = openServerSettingsSteam.apply(this, a); fillSteamChannel(); return r; };

// =====================================================================
// NAVEGACAO COMO NO DISCORD (2026-11-30): barra de servidores na esquerda, voltar, canal lembrado
// (so no app do PC; no navegador nada disso aparece)
// =====================================================================
const Nav = {
  data: null,
  async load() {
    const D = window.lobbyDesktop;
    if (!D?.navList) return;
    try { this.data = await D.navList(); } catch { return; }
    this.render();
  },
  // em call: pergunta antes de sair (trocar de servidor derruba a call)
  async canLeave() {
    if (!V.channel) return true;
    const ch = S.channels.find((c) => c.id === V.channel);
    return LobbyUI.confirm(`Você vai sair da chamada${ch ? " em " + ch.name : ""}.`, { title: "Trocar de tela?", ok: "Sair e trocar", danger: true });
  },
  leaving() {
    if (document.querySelector(".nav-leave")) return;
    document.body.append(el("div", "nav-leave"));
  },
  // a pagina deste servidor continua ligada por tras (a call tambem): trocar de tela e na hora, sem carregar
  async go(id) {
    const r = await window.lobbyDesktop.navOpen(id);
    if (!r?.ok) LobbyUI.alert(r?.erro || "Não foi possível abrir este servidor.");
  },
  home() { window.lobbyDesktop.voltar(); },
  async back() {
    if (!this.data?.podeVoltar) return;
    await window.lobbyDesktop.navBack();
  },
  tip: null,
  showTip(btn, text) {
    this.hideTip();
    const t = el("div", "nav-tip", text);
    document.body.append(t);
    const r = btn.getBoundingClientRect();
    t.style.left = r.right + 12 + "px";
    t.style.top = r.top + r.height / 2 - t.offsetHeight / 2 + "px";
    this.tip = t;
  },
  hideTip() { this.tip?.remove(); this.tip = null; },
  renderSoon() { if (!this.data) return; clearTimeout(this.rt); this.rt = setTimeout(() => this.render(), 50); },
  // conversa privada nao lida: foto da pessoa com o numero (como no Discord)
  dmPill({ nome, avatar, cor, n, onClick }) {
    const b = el("button", "nav-pill dm");
    b.type = "button";
    const ic = el("span", "nav-ic");
    const foto = avatar && !/^data:video/.test(avatar) ? stillAv(avatar) : null; // foto em video: a imagem parada
    if (foto) ic.style.background = `center / cover url("${String(foto).replace(/"/g, "%22")}")`;
    else { ic.textContent = (nome || "?").trim()[0]?.toUpperCase() || "?"; ic.style.background = T.color(cor); ic.style.color = T.ink(T.color(cor)); }
    if (n > 0) ic.append(el("b", "nav-badge", n > 99 ? "99+" : String(n)));
    b.append(ic);
    b.onmouseenter = () => this.showTip(b, nome);
    b.onmouseleave = () => this.hideTip();
    b.onclick = () => { this.hideTip(); onClick(); };
    return b;
  },
  pill(item, { cls = "", tip, onClick, html } = {}) {
    const b = el("button", "nav-pill " + cls + (item?.atual ? " on" : ""));
    b.type = "button";
    const ic = el("span", "nav-ic");
    if (html) ic.innerHTML = html;
    else if (item.icone) ic.style.background = `center / cover url("${item.icone}")`;
    else if (cls.includes("mine")) { ic.textContent = (item.nome || "?").trim()[0]?.toUpperCase() || "?"; ic.style.background = "var(--accent)"; ic.style.color = "var(--accent-ink)"; } // como no Inicio
    else { ic.textContent = (item.nome || "?").trim()[0]?.toUpperCase() || "?"; ic.style.background = srvColor(item.nome); }
    // nao lidas (beta-ui item 5): tracinho branco na esquerda; mencao = numero vermelho no icone (no lugar da bolinha)
    let novas = 0, mencoes = 0;
    if (item?.atual) { for (const [id, n] of S.unreadN) if (S.unread.has(id) && notifMode(id) !== "none") { novas += n; mencoes += S.mentions.get(id) || 0; } }
    else if (item) { novas = item.novas || 0; mencoes = item.mencoes || 0; }
    if (novas > 0 && !item?.atual) b.classList.add("unread");
    if (mencoes > 0) ic.append(el("b", "nav-badge", mencoes > 99 ? "99+" : String(mencoes)));
    else if (item && item.online !== undefined) ic.append(el("i", "st" + (item.online ? " on" : ""))); // igual ao Inicio
    b.append(ic);
    b.onmouseenter = () => this.showTip(b, tip || item.nome);
    b.onmouseleave = () => this.hideTip();
    b.onclick = () => { this.hideTip(); onClick(); };
    return b;
  },
  render() {
    const d = this.data;
    let rail = document.querySelector("#navRail");
    if (!rail) { rail = el("nav", "nav-rail"); rail.id = "navRail"; rail.setAttribute("aria-label", "Servidores"); document.body.append(rail); }
    document.documentElement.classList.add("has-nav-rail");
    rail.textContent = "";
    // voltar fica na faixa de cima da janela (nao na barra): assim a barra tem os icones nos mesmos lugares do Inicio
    document.querySelector("#lobby-tb .nav-back")?.remove();
    if (d.podeVoltar) {
      const tb = document.querySelector("#lobby-tb");
      const back = el("button", "nav-back");
      back.type = "button"; back.title = "Voltar (Alt+←)";
      back.innerHTML = '<i class="ph-bold ph-arrow-left"></i>';
      back.onclick = () => this.back();
      // nunca dentro da barra (empurrava os icones e a barra pulava na troca de tela): espera a faixa de cima existir
      if (tb) tb.append(back);
      else setTimeout(() => this.renderSoon(), 200);
    }
    rail.append(this.pill(null, { cls: "home", tip: "Início", html: '<i class="ph-fill ph-house-simple"></i>', onClick: () => this.home() }));
    // conversas privadas nao lidas: as deste servidor ao vivo, as dos outros pelo app (so nome, foto e quantas)
    const own = S.channels.filter((c) => c.dm && S.unread.has(c.id)).map((c) => {
      const p = S.profiles?.[c.uid] || {};
      return this.dmPill({ nome: p.name || c.name, avatar: p.avatar, cor: p.color, n: S.dmCount?.get(c.id) || 1, onClick: () => openChannel(c.id) });
    });
    const other = (d.dms || []).map((x) => this.dmPill({ nome: x.nome, avatar: x.avatar, cor: x.cor, n: x.naoLidas, onClick: async () => { const r = await window.lobbyDesktop.navDm?.(x.id); if (r && !r.ok) LobbyUI.alert(r.erro || "Não foi possível abrir esta conversa."); } }));
    // ate 3 (como no Inicio): nao lidas primeiro, depois as conversas recentes que o Inicio mandou
    const conversas = [...own.map((b) => [b, 1]), ...other.map((b, i) => [b, (d.dms[i]?.naoLidas || 0) > 0 ? 1 : 0])];
    for (const [b] of conversas.sort((a, b) => b[1] - a[1]).slice(0, 3)) rail.append(b);
    rail.append(el("span", "nav-sep"));
    const mine = this.pill(d.mine, { cls: "mine", tip: d.mine.nome + (d.mine.online ? "" : " (desligado)"), onClick: () => (d.mine.atual ? null : this.go(d.mine.id)) });
    rail.append(mine);
    for (const s of d.servers) rail.append(this.pill(s, { onClick: () => (s.atual ? null : this.go(s.id)) }));
    rail.append(this.pill(null, { cls: "add", tip: "Entrar em um servidor", html: '<i class="ph-bold ph-plus"></i>', onClick: () => window.lobbyDesktop.navAdd?.() }));
  },
};
// cor fixa para cada servidor sem foto (a mesma na tela inicial)
function srvColor(name) {
  const cores = ["#cba6f7", "#f5c2e7", "#89b4fa", "#a6e3a1", "#fab387", "#94e2d5", "#f9e2af", "#eba0ac", "#b4befe", "#74c7ec"];
  let h = 0;
  for (const ch of String(name || "")) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return cores[h % cores.length];
}
if (window.lobbyDesktop?.navList) {
  Nav.load();
  window.lobbyDesktop.onNavBack?.(() => Nav.back());
  // voltou para a frente: atualiza a barra; conversa pedida no Inicio abre na hora
  window.lobbyDesktop.onNavShown?.(() => { Nav.load(); if (S.current) ReadMark?.force?.(S.current); });
  // troca de tela (02-12-2026, opcao 10 dela): a barra fica parada e o conteudo do servidor entra subindo (os servidores
  // ficam abaixo do Inicio na barra). Escondida, a pagina ja espera na posicao de partida: aparece sem piscar.
  document.addEventListener("visibilitychange", () => {
    const a = $("#app");
    if (document.hidden) a.classList.add("nav-out");
    else requestAnimationFrame(() => requestAnimationFrame(() => a.classList.remove("nav-out")));
  });
  window.lobbyDesktop.onNavGoto?.((id) => { if (enterVoiceFromHome(id)) return; if (id && S.channels.some((c) => c.id === id)) openChannel(id); });
  window.lobbyDesktop.onNavRefresh?.(() => Nav.load());
  // microfone/fone mudados no Inicio (ou em outro servidor): aplica aqui na hora, inclusive na call que esta ligada.
  // Antes so o icone do Inicio mudava e as pessoas continuavam ouvindo/sendo ouvidas (01-12-2026)
  window.lobbyDesktop.onAudioState?.((a) => {
    if (!a || typeof a !== "object") return;
    const c = audioCfg();
    const deaf = !!a.surdo, mudo = !!a.micMudo;
    c.surdo = deaf; c.micMudo = mudo; // ja foi salvo por quem mudou
    if (V.channel) {
      if (deaf !== !!V.deaf) { setDeaf(deaf); Sfx.play(deaf ? "deafen" : "undeafen"); }
      const on = !!V.mic && !mudo && !deaf && !V.serverMuted;
      if (on !== V.micOn) { V.micOn = on; V.mic?.getAudioTracks().forEach((t) => (t.enabled = on)); if (!deaf) Sfx.play(on ? "unmute" : "mute"); }
      sendMediaState();
    }
    renderMediaButtons();
  });
  // entrou numa call em outro servidor: sai desta
  window.lobbyDesktop.onLeaveVoice?.(() => { if (V.channel) { leaveVoice(); toast("Você saiu desta chamada porque entrou em outra."); } });
  window.addEventListener("keydown", (e) => { if (e.altKey && e.key === "ArrowLeft" && !/^(INPUT|TEXTAREA)$/.test(document.activeElement?.tagName)) { e.preventDefault(); Nav.back(); } });
  window.addEventListener("mouseup", (e) => { if (e.button === 3) { e.preventDefault(); Nav.back(); } });
  // lembra o canal aberto em cada servidor
  const openChannelNav = openChannel;
  openChannel = function (id) {
    openChannelNav.apply(this, arguments);
    const c = S.channels.find((x) => x.id === id);
    if (c && c.type !== "voice") { clearTimeout(Nav.saveT); Nav.saveT = setTimeout(() => window.lobbyDesktop.navCanalSet?.(id), 400); }
  };
}
// ao entrar: abre a conversa pedida na tela inicial, ou o canal em que a pessoa estava
async function navRestoreChannel() {
  const D = window.lobbyDesktop;
  if (!D?.navCanal) return;
  const want = (await D.navPending?.().catch(() => null)) || (await D.navCanal().catch(() => null));
  if (enterVoiceFromHome(want)) return;
  if (want && want !== S.current && S.channels.some((c) => c.id === want && c.type !== "voice")) openChannel(want);
}
// "Entrar na sala" (ou dois cliques na sala) no Inicio: chega "voz:<id da sala>" -> abre a sala e entra na call
function enterVoiceFromHome(want) {
  if (typeof want !== "string" || !want.startsWith("voz:")) return false;
  const id = want.slice(4);
  if (!S.channels.some((c) => c.id === id && c.type === "voice")) return true;
  openChannel(id);
  if (V.channel !== id) joinVoice(id);
  return true;
}

// =====================================================================
// INFO DA TRANSMISSAO (2026-11-30): resolucao, FPS e velocidade no quadro, e aviso quando a internet limita
// =====================================================================
const ShareStats = { prev: new Map(), warned: 0, limited: 0 };
setInterval(async () => {
  if (!V.channel) return;
  const reports = [];
  for (const p of V.peers.values()) { try { if (p.pc) reports.push(await p.pc.getStats()); } catch {} }
  if (Sfu.on()) {
    for (const s of Sfu.subs.values()) { try { if (s.track.receiver) reports.push(await s.track.receiver.getStats()); } catch {} }
    try { const snd = Sfu.screenSender(); if (snd) reports.push(await snd.getStats()); } catch {}
  }
  // quem assiste: info de cada tela recebida
  for (const t of document.querySelectorAll(".tile.screen")) {
    const tr = t._stream?.getVideoTracks?.()[0];
    let box = t.querySelector(".ss-info");
    if (!tr || t.classList.contains("self-share")) { box?.remove(); continue; }
    let st = null;
    for (const r of reports) r.forEach((x) => { if (x.type === "inbound-rtp" && x.kind === "video" && x.trackIdentifier === tr.id) st = x; });
    if (!st) continue;
    const prev = ShareStats.prev.get(tr.id);
    ShareStats.prev.set(tr.id, { b: st.bytesReceived, t: st.timestamp });
    if (!prev) continue;
    const kbps = ((st.bytesReceived - prev.b) * 8) / Math.max(1, st.timestamp - prev.t);
    if (!box) { box = el("div", "ss-info"); t.append(box); }
    const h = st.frameHeight || 0;
    box.textContent = `${h ? h + "p" : "?"} · ${Math.round(st.framesPerSecond || 0)} FPS · ${(kbps / 1000).toFixed(1).replace(".", ",")} Mbps`;
    box.classList.toggle("low", kbps < 1500);
    box.title = kbps < 1500 ? "Chegando pouca internet: a imagem fica borrada. Pode ser a internet de quem transmite (upload) ou a sua." : "Qualidade da transmissão chegando para você";
    if (Sfu.on()) Sfu.watchQuality(tr.id, st, kbps, t);
  }
  // quem transmite: registro a cada 30 s (codificador, o que limita, FPS capturado e enviado por camada)
  // para achar onde a live trava (01-12-2026: chegava a 12 FPS nas duas camadas, sem perda na rede)
  if (V.screen && Date.now() - (ShareStats.txLogAt || 0) > 30000) {
    ShareStats.txLogAt = Date.now();
    const camadas = [], cap = {};
    for (const r of reports) r.forEach((x) => {
      if (x.type === "media-source" && x.kind === "video") Object.assign(cap, { capFps: Math.round(x.framesPerSecond || 0), capAlt: x.height || 0 });
      if (x.type === "outbound-rtp" && x.kind === "video") {
        const d = x.qualityLimitationDurations || {}, tot = Object.values(d).reduce((a, b) => a + b, 0) || 1;
        camadas.push({ rid: x.rid || "-", alt: x.frameHeight || 0, fps: Math.round(x.framesPerSecond || 0), limita: x.qualityLimitationReason || "?",
          cpuPct: Math.round((100 * (d.cpu || 0)) / tot), redePct: Math.round((100 * (d.bandwidth || 0)) / tot),
          enc: x.encoderImplementation || "?", placa: x.powerEfficientEncoder ?? "?", msPorQuadro: x.framesEncoded ? +((1000 * (x.totalEncodeTime || 0)) / x.framesEncoded).toFixed(1) : 0 });
      }
    });
    const { res, fps } = shareCfg();
    // o registro do servidor so guarda texto/numero: uma linha curta por camada
    const linhas = {};
    camadas.slice(0, 3).forEach((c, i) => { linhas["c" + i] = `${c.rid} ${c.alt}p ${c.fps}fps lim=${c.limita} cpu${c.cpuPct}% rede${c.redePct}% ${c.msPorQuadro}ms/q placa=${c.placa} ${c.enc}`; });
    diag("tx-tela", { modo: Sfu.on() ? "servidor" : "direto", pedido: res + "p" + fps, ...cap, ...linhas });
  }
  // quem transmite: a internet esta limitando?
  if (V.screen) {
    let lim = false;
    for (const r of reports) r.forEach((x) => { if (x.type === "outbound-rtp" && x.kind === "video" && x.qualityLimitationReason === "bandwidth") lim = true; });
    ShareStats.limited = lim ? ShareStats.limited + 1 : 0;
    if (ShareStats.limited >= 3 && Date.now() - ShareStats.warned > 5 * 60e3) {
      ShareStats.warned = Date.now();
      toast("Sua internet (upload) não está dando conta da transmissão: a imagem chega borrada para quem assiste. Baixar para 720p ou 15 FPS deixa mais nítido.");
    }
  }
}, 2000);

// controles da transmissao (como no Discord): volume do som dela so para voce (0 a 200%) e tela cheia
// barra no video (beta-ui item 2, estilo A): em cima AO VIVO + quem transmite + resolucao/FPS; embaixo volume e modos
function liveHud(t, w) {
  let top = t.querySelector(":scope > .lv-top");
  if (!top) {
    top = el("div", "lv-top");
    top.append(el("span", "lv-pill", "AO VIVO"), el("span", "lv-who"), el("span", "lv-tech"));
    t.append(top, el("div", "lv-bot"));
  }
  const who = top.querySelector(".lv-who");
  if (who.dataset.uid !== (w.u.uid || w.u.id) || who.dataset.name !== w.u.name) {
    who.dataset.uid = w.u.uid || w.u.id;
    who.dataset.name = w.u.name;
    who.replaceChildren(avatarEl(w.u, "xs"), el("span", null, `Tela de ${w.u.name}` + (w.isMe ? " (você)" : "")));
  }
}
// resolucao e quadros por segundo de verdade da live (o que chega aqui, nao o que foi pedido)
setInterval(() => {
  if (!V.channel) return;
  for (const t of document.querySelectorAll("#stage .tile.screen")) {
    const v = t.querySelector("video"), tech = t.querySelector(".lv-tech");
    if (!tech) continue;
    if (!v?.videoHeight) { tech.textContent = ""; continue; }
    const n = v.getVideoPlaybackQuality?.().totalVideoFrames ?? 0, now = performance.now();
    const fps = v._lvAt ? Math.round(((n - v._lvN) * 1000) / (now - v._lvAt)) : 0;
    v._lvN = n; v._lvAt = now;
    tech.textContent = `${v.videoHeight}p` + (fps > 0 ? ` · ${fps} FPS` : "");
  }
}, 1000);
function streamControls(t, u) {
  let box = t.querySelector(".st-ctrl");
  if (!box) {
    box = el("div", "st-ctrl");
    box.onclick = (e) => e.stopPropagation();
    box.ondblclick = (e) => e.stopPropagation();
    const ic = el("button", "st-btn");
    ic.type = "button";
    const r = Object.assign(el("input", "st-vol"), { type: "range", min: 0, max: 200, step: 5 });
    const pct = el("span", "st-pct");
    box.append(ic, r, pct);
    t.querySelector(":scope > .lv-bot").prepend(box);
    box._paint = () => {
      const v = audioCfg().streamUsers?.[box._uid] ?? 100;
      r.value = v;
      pct.textContent = v + "%";
      ic.innerHTML = `<i class="ph ${v === 0 ? "ph-speaker-slash" : v < 70 ? "ph-speaker-low" : "ph-speaker-high"}"></i>`;
      ic.title = v === 0 ? "Ligar o som da transmissão" : "Silenciar a transmissão";
    };
    const set = (v) => { saveAudio({ streamUsers: { ...(audioCfg().streamUsers || {}), [box._uid]: v } }); applyOutputAll(); box._paint(); };
    r.oninput = () => set(Number(r.value));
    ic.onclick = () => { const v = audioCfg().streamUsers?.[box._uid] ?? 100; if (v) { box._antes = v; set(0); } else set(box._antes || 100); };
  }
  box._uid = u.uid;
  box._paint();
}

// versao nova: aparece a faixa no topo do app (renderUpdBar); "Depois" deixa so a pilula verde
window.lobbyDesktop?.onUpdateForcing?.((s) => {
  clearInterval(updForceT);
  updForce = s ? Date.now() + s * 1000 : 0;
  if (updForce) { updState = "update"; updBarLater = false; updForceT = setInterval(renderUpdBar, 1000); }
  else if (updBusy !== "baixando") updBusy = "";
  renderUpdBtn();
});
const offerUpdate = (u) => { if (!u) return; ghUpdate = u; updState = "update"; renderUpdBtn(); };
window.lobbyDesktop?.onUpdateAvailable?.(offerUpdate);
window.lobbyDesktop?.updateInfo?.().then(offerUpdate).catch(() => {});

// tamanho dos quadros da call medido pelo app (o navegador calculava antes de saber o tamanho da area
// e empilhava todo mundo numa coluna so): cabe o maximo possivel em 16:9, com 12 px entre os quadros
function fitStage() {
  const st = document.querySelector("#stage");
  if (!st || st.hidden || st.classList.contains("has-focus")) return;
  const cs = getComputedStyle(st);
  const cols = Number(cs.getPropertyValue("--cols")) || 1, rows = Number(cs.getPropertyValue("--rows")) || 1;
  const W = st.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
  const H = st.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
  if (W <= 0 || H <= 0) return;
  const w = Math.floor(Math.min((W - (cols - 1) * 12) / cols, ((H - (rows - 1) * 12) / rows) * 16 / 9)) - 1;
  st.style.setProperty("--tile-w", Math.max(120, w) + "px");
}
{
  const st = document.querySelector("#stage");
  if (st && window.ResizeObserver) new ResizeObserver(() => fitStage()).observe(st);
  const renderStageFit = renderStage;
  renderStage = function () { const r = renderStageFit.apply(this, arguments); fitStage(); return r; };
}

// =====================================================================
// VITROLA DA KITTY (2026-11-30): a mensagem de "tocando" vira um cartao vivo com o disco girando (capa no meio)
// e a fila num recibo. So o cartao mais novo de cada sala fica vivo; os antigos viram uma linha.
// =====================================================================
const npCover = (it) => it?.thumb || (it?.vid ? `https://i.ytimg.com/vi/${it.vid}/mqdefault.jpg` : "/kittybot.svg");
function npLiveRows() {
  // o mais novo de cada sala de voz
  const last = new Map();
  for (const row of document.querySelectorAll("#messages > .msg[data-np]")) last.set(row.dataset.np, row);
  return last;
}
function npPaint() {
  const list = S.messages[S.current] || [];
  for (const row of document.querySelectorAll("#messages > .msg:not([data-npdone])")) {
    row.dataset.npdone = "1";
    const m = list.find((x) => x.id === row.dataset.mid);
    if (!m?.np) continue;
    row.dataset.np = m.np;
    row._np = m;
    row.classList.add("has-np");
  }
  const live = npLiveRows();
  for (const row of document.querySelectorAll("#messages > .msg[data-np]")) {
    const m = row._np;
    if (!m) continue;
    const isLive = live.get(row.dataset.np) === row;
    row.querySelector(".np-card")?.remove();
    row.querySelector(".np-line")?.remove();
    // beta-ui item 1 (03-12-2026): a musica pedida de qualquer canal usa o MESMO card de vinil aprovado (antes so a Sala do
    // DJ usava; nos outros canais ficava a vitrola antiga com o recibo). O djPaint desenha o card e a linha de historico.
    if (isLive) {
      const st = window.KittyMusic?.state?.get(m.np);
      row._dj = { npDj: m.np, npItem: st?.current || row._dj?.npItem || { id: "np-" + m.id, title: m.npTitle, author: m.npAuthor } };
      continue;
    }
    // deixou de ser o card vivo: volta a ser a linha do proprio pedido ("Tocou X" / "Pediu Y"), sem repetir o mesmo "tocou"
    if (row._dj) { row._dj = null; row.querySelector(":scope > .dj-card, :scope > .dj-line")?.remove(); row.classList.remove("dj-live"); delete row.dataset.djstate; }
    if (!isLive) {
      const line = el("div", "np-line");
      line.innerHTML = '<i class="ph-fill ph-music-notes"></i>';
      line.append(el("span", null, m.npQueued ? "Pediu " : "Tocou "), el("b", null, m.npTitle || "música"));
      if (m.npAuthor) line.append(el("span", null, " — " + m.npAuthor));
      row.append(line);
      continue;
    }
    row.append(npCard(m.np));
  }
}
function npCard(ch) {
  const st = window.KittyMusic?.state?.get(ch);
  const cur = st?.current;
  const room = S.channels.find((c) => c.id === ch)?.name || "sala de voz";
  const card = el("div", "np-card" + (cur ? "" : " off") + (st?.pausedAt ? " paused" : ""));
  const vinyl = el("div", "np-vinyl");
  const disc = el("span", "np-disc");
  const label = el("span", "np-label");
  label.style.backgroundImage = `url("${npCover(cur)}")`;
  disc.append(label);
  vinyl.append(disc);
  const r = el("div", "np-r");
  const status = el("span", "np-status");
  if (cur) {
    if (!st.pausedAt) status.innerHTML = '<span class="np-eq"><i></i><i></i><i></i></span>';
    status.append(document.createTextNode(st.pausedAt ? `Pausado na vitrola da ${room}` : `Na vitrola da ${room}`));
  } else status.textContent = `A vitrola da ${room} parou`;
  r.append(status);
  if (cur) {
    r.append(el("b", "np-title", cur.title || "Música"));
    r.append(el("span", "np-by", [cur.author, cur.by ? "pedido por " + cur.by : ""].filter(Boolean).join(" · ")));
  } else r.append(el("span", "np-by", "Use /tocar com um link para começar novamente."));
  // a fila num recibo
  const q = st?.queue || [];
  if (cur) {
    const t = el("div", "np-ticket");
    t.append(el("h4", null, "SETLIST DA KITTYBOT"));
    if (!q.length) t.append(el("p", "np-empty", "fila vazia · use /tocar <link> para pedir"));
    q.slice(0, 5).forEach((it, i) => {
      const line = el("div", "np-q");
      line.append(el("span", "np-qt", `${String(i + 2).padStart(2, "0")} ${it.title || "Música"}`), el("span", "np-qb", it.by || ""));
      t.append(line);
    });
    if (q.length > 5) t.append(el("p", "np-more", `+ ${q.length - 5} músicas`));
    const total = q.reduce((a, it) => a + (it.durationMs || 0), 0);
    const tot = el("div", "np-q np-tot");
    tot.append(el("span", null, q.length ? `${q.length} na fila` : "TOTAL"), el("span", null, total ? `${Math.round(total / 60000)} min` : (q.length ? "" : "—")));
    t.append(tot);
    r.append(t);
  }
  card.append(vinyl, r);
  return card;
}
{
  const rm = renderMessages;
  renderMessages = function (...a) { const r = rm.apply(this, a); npPaint(); return r; };
  const am = appendMessage;
  appendMessage = function (...a) { const r = am.apply(this, a); npPaint(); return r; };

}

// =====================================================================
// SALA DO DJ, card de toca-discos (beta-ui item 1, estilo E): cada musica que comeca e um card no chat (disco com a
// capa girando + braco da agulha, titulo, quem pediu, progresso, pausar/pular e a fila como faixas). So o card mais
// novo fica vivo; os anteriores viram "♪ tocou X · artista · pedido por Y". Quem pede recebe a resposta curta embaixo.
// =====================================================================
const djCover = (it) => it?.cover || it?.thumb || (it?.vid ? `https://i.ytimg.com/vi/${it.vid}/mqdefault.jpg` : "") || it?.pl?.cover || "";
const djFmt = (s) => (isFinite(s) && s > 0 ? `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}` : "0:00");
const djSrc = (it) => ({ yt: "YOUTUBE", sc: "SOUNDCLOUD", spotify: "SPOTIFY", file: "ARQUIVO" })[it?.src || it?.kind] || "KITTYBOT";
function djCoverEl(url, cls) {
  const i = el("span", cls);
  if (url) i.style.backgroundImage = `url("${url}")`;
  else i.classList.add("none");
  return i;
}
function djByEl(name, uid) {
  const b = el("b", "dj-who", name || "alguém");
  const p = uid && S.profiles?.[uid];
  if (p?.color) b.style.color = T.color(p.color);
  return b;
}
// a fila: playlist vira um item so ("LABUBU · 14 faixas · Mahalik"; a que esta tocando: "mais N faixas")
function djGroups(queue, cur) {
  const out = [];
  for (const it of queue) {
    const last = out[out.length - 1];
    if (it.pl && last?.pl === it.pl.key) { last.items.push(it); continue; }
    out.push(it.pl ? { pl: it.pl.key, info: it.pl, items: [it], by: it.by, playing: cur?.pl?.key === it.pl.key } : { song: it });
  }
  return out;
}
function djCard(m) {
  const it = m.npItem;
  const st = window.KittyMusic?.state?.get(m.npDj);
  const card = el("div", "dj-card" + (it.pl ? " pl" : "") + (st?.pausedAt ? " paused" : ""));
  card.dataset.item = it.id;
  // 04-12-2026 (escolha E dela): a vitrola fica limpa, sem a capa do album/playlist por cima; a capinha vai ao lado do nome
  const deck = el("div", "dj-deck");
  const disc = el("div", "dj-disc");
  disc.append(djCoverEl(djCover(it), "dj-lbl"));
  deck.append(disc, el("i", "dj-arm"));
  const info = el("div", "dj-info");
  const kicker = el("div", "dj-kicker", it.pl ? "" : `● NO PRATO · ${djSrc(it)}`);
  // nome longo de album/playlist: corta so o nome, o "FAIXA n DE total" fica sempre visivel
  if (it.pl) kicker.append(el("span", null, `● ${it.pl.type === "album" ? "ÁLBUM" : "PLAYLIST"} `), djCoverEl(it.pl.cover || djCover(it), "dj-kc"), el("span", "dj-kn", String(it.pl.name || "").toUpperCase()), el("span", null, ` · FAIXA ${it.pl.n} DE ${it.pl.total}`));
  const title = el("div", "dj-title", it.title || "Música");
  title.title = it.title || "";
  const sub = el("div", "dj-sub");
  const plOwner = it.pl?.owner && it.pl.owner !== it.author ? `${it.pl.type === "album" ? "álbum" : "playlist"} de ${it.pl.owner}` : ""; // album do proprio artista: nao repete o nome
  sub.append(document.createTextNode([it.author, plOwner].filter(Boolean).join(" · ") + (it.author || plOwner ? " · " : "")));
  sub.append(document.createTextNode(it.pl ? "colada por " : "pedido por "), djByEl(it.by, it.byUid));
  info.append(kicker, title, sub);
  // barrinha de faixas da playlist (com muitas faixas fica so o "FAIXA n DE total" do alto)
  if (it.pl && it.pl.total > 1 && it.pl.total <= 20) {
    const tr = el("div", "dj-tracks");
    for (let i = 1; i <= it.pl.total; i++) tr.append(el("i", i < it.pl.n ? "done" : i === it.pl.n ? "cur" : ""));
    info.append(tr);
  }
  const bar = el("div", "dj-prog");
  const fill = el("i");
  const track = el("div", "dj-track");
  track.append(fill);
  bar.append(el("span", "dj-pos", "0:00"), track, el("span", "dj-dur", it.durationMs ? djFmt(it.durationMs / 1000) : "--:--"));
  const mine = it.byUid && it.byUid === S.me?.uid;
  const pause = el("button", "dj-btn");
  pause.type = "button";
  pause.innerHTML = st?.pausedAt ? '<i class="ph-fill ph-play"></i>' : '<i class="ph-fill ph-pause"></i>';
  pause.disabled = !mine;
  pause.dataset.tip = !mine ? "Só quem pediu pode pausar" : st?.pausedAt ? "Continuar" : "Pausar";
  pause.setAttribute("aria-label", pause.dataset.tip);
  pause.onclick = () => S.socket.emit("dj-pause", { channelId: m.npDj, from: S.current }); // from = canal do card (a KittyBot avisa la)
  const meta = window.KittyMusic?.djMeta?.get(m.npDj) || { votes: [], need: 1 };
  const voted = meta.votes.includes(S.me?.uid);
  const skip = el("button", "dj-btn" + (voted ? " on" : ""));
  skip.type = "button";
  skip.innerHTML = '<i class="ph-fill ph-skip-forward"></i>';
  const djRoom = !!S.channels?.find((c) => c.id === m.npDj)?.dj; // sala de voz: pula direto (igual o /pular); Sala do DJ: votacao
  skip.dataset.tip = mine ? "Pular a sua música" : !djRoom ? "Pular" : voted ? `Tirar meu voto (${meta.votes.length}/${meta.need})` : `Votar para pular (${meta.votes.length}/${meta.need})`;
  skip.setAttribute("aria-label", skip.dataset.tip);
  skip.onclick = () => S.socket.emit("dj-skip", { channelId: m.npDj, from: S.current });
  // o seu volume da musica (so para voce; antes ficava no player do topo)
  const vol = el("label", "dj-vol");
  vol.dataset.tip = "Seu volume (só para você)";
  const vIcon = el("i");
  const vIn = Object.assign(el("input"), { type: "range", min: 0, max: 100, value: audioCfg().musicVol ?? 60 });
  vIn.setAttribute("aria-label", "Volume da música");
  const vPaint = () => { const v = audioCfg().musicVol ?? 60; vIcon.className = "ph-fill " + (v == 0 ? "ph-speaker-slash" : v < 45 ? "ph-speaker-low" : "ph-speaker-high"); vIn.value = v; };
  vIn.oninput = () => { saveAudio({ musicVol: Number(vIn.value) }); window.KittyMusic?.applyVolume(); vPaint(); };
  vIcon.onclick = (e) => { e.preventDefault(); const v = audioCfg().musicVol ?? 60; saveAudio({ musicVol: v > 0 ? 0 : 60 }); window.KittyMusic?.applyVolume(); vPaint(); };
  vPaint();
  vol.append(vIcon, vIn);
  const btns = el("div", "dj-btns");
  btns.append(vol, pause, skip);
  bar.append(btns);
  info.append(bar);
  // a fila numerada como faixas (02, 03...) e o resto "na pilha de discos"
  const groups = djGroups(st?.queue || [], st?.current);
  if (groups.length) {
    const side = el("div", "dj-side");
    let n = 2;
    groups.slice(0, 3).forEach((g) => {
      const row = el("div", "dj-q");
      row.append(el("em", null, String(n).padStart(2, "0")));
      if (g.song) row.append(el("span", "dj-qt", g.song.title || "Música"), el("span", null, " · "), djByEl(g.song.by, g.song.byUid));
      else {
        row.append(djCoverEl(g.info.cover, "dj-mc"), el("b", "dj-qt", g.info.name || "Playlist"),
          el("span", null, ` · ${g.playing ? "mais " : ""}${g.items.length} ${g.items.length > 1 ? "faixas" : "faixa"} · `), djByEl(g.by, g.items[0].byUid));
      }
      n += g.song ? 1 : g.items.length;
      side.append(row);
    });
    const rest = groups.slice(3).reduce((a, g) => a + (g.song ? 1 : g.items.length), 0);
    if (rest > 0) { const row = el("div", "dj-q"); row.append(el("em", null, "+" + rest), document.createTextNode(" na pilha de discos")); side.append(row); }
    info.append(side);
  }
  card.append(deck, info);
  djTick(card);
  return card;
}
function djHistLine(it) {
  const line = el("div", "dj-line dj-hist");
  line.append(djCoverEl(djCover(it), "dj-mini"));
  const t = el("span");
  t.append(document.createTextNode("♪ tocou "), el("b", null, it.title || "música"), document.createTextNode(`${it.author ? " · " + it.author : ""} · pedido por `), djByEl(it.by, it.byUid));
  line.append(t);
  return line;
}
function djReplyLine(m) {
  const r = m.djReply;
  const line = el("div", "dj-line dj-reply" + (r.ok ? "" : " err"));
  const kitty = el("img", "dj-kitty");
  kitty.src = "/kittybot.svg";
  kitty.alt = "";
  line.append(kitty, el("span", "dj-ok", r.ok ? "✓" : "!"));
  const t = el("span", "dj-rt");
  if (!r.ok) t.textContent = String(m.text || "").replace(/\*\*/g, "");
  else if (r.pl) {
    t.append(djCoverEl(r.pl.cover, "dj-mc"), document.createTextNode(`${r.pl.type === "album" ? "Álbum" : "Playlist"} `), el("b", null, r.pl.name || ""),
      document.createTextNode(r.pl.owner ? ` de ${r.pl.owner} · ` : " · "), el("b", null, `${r.pl.count} ${r.pl.count > 1 ? "músicas" : "música"}`),
      document.createTextNode(`${r.pl.durMs ? " · " + djFmt(r.pl.durMs / 1000) : ""} · ${r.txt}`));
  } else t.append(document.createTextNode(`${r.txt} · `), el("b", null, r.title || ""));
  line.append(t);
  return line;
}
// progresso do card vivo (o mesmo horario do servidor que o player usa)
function djTick(card) {
  card ||= document.querySelector("#messages .dj-card");
  if (!card) return;
  const row = card.closest(".msg");
  const st = window.KittyMusic?.state?.get(row?._dj?.npDj);
  if (!st?.current || st.current.id !== card.dataset.item) return;
  const [pos, dur0] = window.KittyMusic.progress(row._dj.npDj);
  const dur = dur0 || (st.current.durationMs || 0) / 1000;
  card.querySelector(".dj-pos").textContent = djFmt(pos);
  if (dur) card.querySelector(".dj-dur").textContent = djFmt(dur);
  card.querySelector(".dj-track i").style.width = dur ? Math.min(100, (pos / dur) * 100) + "%" : "0%";
}
setInterval(() => djTick(), 500);
function djPaint() {
  const list = S.messages[S.current] || [];
  const rows = [...document.querySelectorAll("#messages > .msg")];
  for (const row of rows) {
    if (row.dataset.djdone) continue;
    row.dataset.djdone = "1";
    const m = list.find((x) => x.id === row.dataset.mid);
    if (!m || m.authorKey !== "bot:kitty" || !(m.npDj || m.djReply || m.djEnd)) continue;
    row._dj = m;
    row.classList.add(m.npDj ? "dj-np" : m.djReply ? "dj-rep" : "dj-endrow");
    if (m.djReply) row.append(djReplyLine(m));
    if (m.djEnd) { const e = el("div", "dj-line dj-end"); e.innerHTML = '<i class="ph-fill ph-music-notes"></i>'; e.append(el("span", null, String(m.text || "").replace(/\*\*/g, ""))); row.append(e); }
  }
  // o card mais novo vivo (se a musica dele ainda esta tocando); os outros viram historico
  const nps = rows.filter((r) => r._dj?.npDj);
  nps.forEach((row, i) => {
    const m = row._dj;
    const st = window.KittyMusic?.state?.get(m.npDj);
    const live = i === nps.length - 1 && st?.current?.id === m.npItem.id;
    const want = live ? "live:" + [st.current.id, st.pausedAt, st.queue.map((q) => q.id).join(","), (window.KittyMusic?.djMeta?.get(m.npDj)?.votes || []).join(",")].join("|") : "hist:" + (m.npItem?.id || "");
    if (row.dataset.djstate === want) return;
    row.dataset.djstate = want;
    row.querySelector(":scope > .dj-card, :scope > .dj-line")?.remove();
    row.classList.toggle("dj-live", live);
    row.append(live ? djCard(m) : djHistLine(m.npItem));
  });
}
{
  const np0 = npPaint;
  npPaint = function (...a) { const r = np0.apply(this, a); djPaint(); return r; };
}
