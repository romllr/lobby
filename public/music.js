"use strict";
// KittyBot: player do "ouvir junto". Cada pessoa toca o mesmo link no player oficial
// (YouTube / SoundCloud / arquivo de audio), no mesmo ponto, pelo horario do servidor.
// Nada e baixado nem passa pela chamada de voz.
const KittyMusic = (() => {
  const state = new Map(); // channelId -> { current, startedAt, pausedAt, queue }
  let skew = 0;            // horario do servidor - horario daqui
  let loaded = null;       // { itemId, kind, player }
  let ytApi = null, scApi = null;
  let syncTimer = null;

  const now = () => Date.now() + skew;
  // o que esta tocando para mim: a Sala do DJ aberta na tela; senao, a sala de voz onde estou
  const djChannel = () => { const c = S.channels?.find((x) => x.id === S.current); return c?.type === "text" && c.dj ? c.id : null; };
  const listenKey = () => V.channel || djChannel() || null; // em chamada, a musica e a da chamada
  const mine = () => { const k = listenKey(); return k ? state.get(k) : null; };
  const expectedPos = (m) => Math.max(0, ((m.pausedAt || now()) - m.startedAt) / 1000);
  // volume da musica: o da KittyBot (botao direito nela), vezes o volume dela como pessoa e o "Volume dos amigos"
  // (como no Discord, qualquer um desses abaixa o bot)
  const vol = () => {
    if (V.deaf) return 0;
    const c = audioCfg();
    return Math.max(0, Math.min(100, Math.round((c.musicVol ?? 60) * ((c.outVol ?? 100) / 100) * ((c.users?.["bot:kitty"] ?? 100) / 100))));
  };

  function loadScript(src, ready) {
    return new Promise((res) => {
      if (ready()) return res();
      const s = document.createElement("script");
      s.src = src;
      s.onload = () => (src.includes("youtube") ? null : res());
      document.head.append(s);
      if (src.includes("youtube")) window.onYouTubeIframeAPIReady = () => res();
    });
  }
  const loadYT = () => (ytApi ||= loadScript("https://www.youtube.com/iframe_api", () => window.YT?.Player));
  const loadSC = () => (scApi ||= loadScript("https://w.soundcloud.com/player/api.js", () => window.SC?.Widget));

  function onState(d) {
    skew = d.now - Date.now();
    const prev = state.get(d.channelId);
    if (d.current) state.set(d.channelId, d);
    else state.delete(d.channelId);
    if (d.dj) djMeta.set(d.channelId, { votes: d.votes || [], need: d.need || 1 });
    // o servidor reenvia o estado quando alguem so troca de canal: so "pula" para o ponto certo se a musica
    // mudou de verdade (outra faixa, pausou, voltou ou avancou); senao o pulo dava um corte no som
    const changed = !prev || prev.current?.id !== d.current?.id || prev.pausedAt !== d.pausedAt || Math.abs((prev.startedAt || 0) - (d.startedAt || 0)) > 500;
    if (d.channelId === listenKey()) sync(changed);
    render();
  }

  function unload() {
    if (!loaded) return;
    try {
      if (loaded.kind === "yt") loaded.player.destroy();
      if (loaded.kind === "sc") loaded.frame.remove();
      if (loaded.kind === "file") { loaded.player.pause(); loaded.player.remove(); }
    } catch {}
    $("#kittyVideo").innerHTML = "";
    loaded = null;
  }

  function ended(error = false) {
    const m = mine();
    if (m?.current && loaded?.itemId === m.current.id) S.socket.emit("music-ended", { channelId: listenKey(), itemId: m.current.id, error });
  }

  async function load(m) {
    unload();
    const it = m.current;
    const box = $("#kittyVideo");
    const start = expectedPos(m);
    if (it.kind === "yt") {
      await loadYT();
      const holder = el("div");
      box.append(holder);
      const player = new YT.Player(holder, {
        width: "100%", height: "100%", videoId: it.vid,
        playerVars: { autoplay: m.pausedAt ? 0 : 1, controls: 0, disablekb: 1, modestbranding: 1, playsinline: 1, rel: 0, start: Math.floor(start), origin: location.origin },
        events: {
          onReady: (e) => { e.target.setVolume(vol()); if (!m.pausedAt) e.target.playVideo(); sync(); },
          onStateChange: (e) => { if (e.data === YT.PlayerState.ENDED) ended(); },
          onError: () => ended(true),
        },
      });
      loaded = { itemId: it.id, kind: "yt", player };
    } else if (it.kind === "sc") {
      await loadSC();
      const frame = el("iframe");
      frame.allow = "autoplay";
      frame.src = `https://w.soundcloud.com/player/?url=${encodeURIComponent(it.url)}&auto_play=${m.pausedAt ? "false" : "true"}&visual=true&show_comments=false&buying=false&sharing=false&show_user=false`;
      box.append(frame);
      const w = SC.Widget(frame);
      w.bind(SC.Widget.Events.READY, () => { w.setVolume(vol()); w.seekTo(expectedPos(mine() || m) * 1000); if (!m.pausedAt) w.play(); });
      w.bind(SC.Widget.Events.FINISH, () => ended());
      w.bind(SC.Widget.Events.ERROR, () => ended(true));
      loaded = { itemId: it.id, kind: "sc", player: w, frame };
    } else {
      const a = el("audio");
      a.src = it.url;
      a.preload = "auto";
      a.volume = vol() / 100;
      a.onended = () => ended();
      a.onerror = () => ended(true);
      a.onloadedmetadata = () => { a.currentTime = expectedPos(mine() || m); if (!m.pausedAt) a.play().catch(() => {}); };
      box.append(Object.assign(el("div", "kitty-disc"), { innerHTML: '<img src="/kittybot.svg" alt="">' }), a);
      loaded = { itemId: it.id, kind: "file", player: a };
    }
  }

  // acerta o player com o horario do servidor (todo mundo no mesmo segundo da musica)
  async function sync(changed = false) {
    const m = mine();
    if (!m?.current) { unload(); return; }
    if (!loaded || loaded.itemId !== m.current.id) { await load(m); return; }
    const want = expectedPos(m);
    const p = loaded.player;
    try {
      if (loaded.kind === "yt") {
        p.setVolume(vol());
        if (vol() === 0) p.mute?.(); else if (p.isMuted?.()) p.unMute?.();
        if (m.pausedAt) p.pauseVideo(); else if (p.getPlayerState() !== YT.PlayerState.PLAYING && p.getPlayerState() !== YT.PlayerState.BUFFERING) p.playVideo();
        if (Math.abs(p.getCurrentTime() - want) > (changed ? 0.8 : 2)) p.seekTo(want, true);
      } else if (loaded.kind === "sc") {
        p.setVolume(vol());
        if (m.pausedAt) p.pause(); else p.play();
        p.getPosition((ms) => { if (Math.abs(ms / 1000 - want) > (changed ? 0.8 : 2)) p.seekTo(want * 1000); });
      } else {
        p.volume = vol() / 100;
        if (m.pausedAt) p.pause(); else p.play().catch(() => {});
        if (Math.abs(p.currentTime - want) > (changed ? 0.8 : 2)) p.currentTime = want;
      }
    } catch {}
  }

  function position() {
    const m = mine();
    if (!m?.current) return [0, 0];
    let dur = 0;
    try {
      if (loaded?.kind === "yt") dur = loaded.player.getDuration?.() || 0;
      if (loaded?.kind === "file") dur = loaded.player.duration || 0;
    } catch {}
    return [expectedPos(m), dur];
  }
  const fmt = (s) => (isFinite(s) && s > 0 ? `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}` : "0:00");

  // painel "tocando agora" (acima do aviso de voz conectada)
  function render() {
    renderDj();
    const m = V.channel && listenKey() === V.channel ? state.get(V.channel) : null;
    const box = $("#kittyPanel");
    box.hidden = !m?.current;
    if (!m?.current) return;
    $("#kittyTitle").textContent = m.current.title;
    $("#kittyBy").textContent = `${m.current.author ? m.current.author + " · " : ""}${m.current.src === "spotify" ? "do Spotify · " : ""}pedido por ${m.current.by}`;
    $("#kittyQueue").textContent = m.queue.length ? `+${m.queue.length} na fila` : "";
    $("#kittyPlay").innerHTML = m.pausedAt ? '<i class="ph-fill ph-play"></i>' : '<i class="ph-fill ph-pause"></i>';
    $("#kittyPlay").title = m.pausedAt ? "Continuar" : "Pausar";
    $("#kittyVol").value = audioCfg().musicVol ?? 60;
  }
  function tick() {
    const m = mine();
    if (!m?.current) return;
    const [pos, dur] = position();
    if (djChannel()) {
      $("#djTime").textContent = fmt(pos);
      $("#djDur").textContent = dur ? fmt(dur) : "--:--";
      $("#djProg").style.setProperty("--p", dur ? Math.min(1, pos / dur) : 0);
    }
    $("#kittyTime").textContent = dur ? `${fmt(pos)} / ${fmt(dur)}` : fmt(pos);
    $("#kittyBar").style.width = dur ? Math.min(100, (pos / dur) * 100) + "%" : "0%";
  }

  const cmd = (text) => S.socket.emit("music-cmd", { text }, (r) => { if (r?.msgs?.length) toast(r.msgs[r.msgs.length - 1].replace(/\*\*/g, "")); });
  $("#kittyPlay").onclick = () => cmd(mine()?.pausedAt ? "/continuar" : "/pausar");
  $("#kittySkip").onclick = () => cmd("/pular");
  $("#kittyStop").onclick = () => cmd("/parar");
  // so o volume (sem reposicionar a musica)
  function applyVolume() {
    if (!loaded) return;
    try {
      if (loaded.kind === "yt") { loaded.player.setVolume(vol()); if (vol() === 0) loaded.player.mute?.(); else loaded.player.unMute?.(); }
      else if (loaded.kind === "sc") loaded.player.setVolume(vol());
      else loaded.player.volume = vol() / 100;
    } catch {}
  }
  $("#kittyVol").oninput = (e) => { saveAudio({ musicVol: Number(e.target.value) }); applyVolume(); };
  $("#kittyAdd").onclick = async () => {
    const link = await LobbyUI.prompt("Cole o link da música (YouTube, SoundCloud ou .mp3):", "", { title: "Pedir música para a KittyBot", ok: "Tocar" });
    if (link && link.trim()) cmd("/tocar " + link.trim());
  };

  // ---------- player da Sala do DJ (fica no topo do chat) ----------
  const djMeta = new Map(); // canal -> { votes: [uid], need }
  // letreiro do visor: o texto passa da direita para a esquerda, em loop (duas copias para nao ter pulo)
  function setMarquee(text) {
    const box = $("#djTitle");
    const t = String(text || "").toUpperCase();
    if (box.dataset.text === t) return;
    box.dataset.text = t;
    box.innerHTML = "";
    const run = el("span", "amp-run");
    for (let k = 0; k < 2; k++) run.append(el("span", null, t + "  ***  "));
    run.style.setProperty("--amp-dur", Math.max(8, Math.round(t.length * 0.32)) + "s");
    box.append(run);
  }
  function renderDj() {
    const ch = djChannel();
    const bar = $("#djBar");
    bar.hidden = !ch;
    if (!ch) return;
    const m = state.get(ch);
    bar.classList.toggle("idle", !m?.current);
    bar.classList.toggle("paused", !!m?.pausedAt);
    $("#djVol").value = audioCfg().musicVol ?? 60;
    $("#djVolIcon").className = "ph-bold " + ((audioCfg().musicVol ?? 60) == 0 ? "ph-speaker-slash" : (audioCfg().musicVol ?? 60) < 45 ? "ph-speaker-low" : "ph-speaker-high");
    if (!m?.current) {
      setMarquee("NADA TOCANDO · COLE UM LINK DO YOUTUBE, SOUNDCLOUD OU SPOTIFY AQUI NO CHAT");
      $("#djSub").textContent = "esperando um pedido";
      $("#djTime").textContent = "--:--";
      $("#djDur").textContent = "--:--";
      $("#djQueue").textContent = "0";
      $("#djArt").src = "/kittybot.svg";
      $("#djArt").classList.add("kitty");
      return;
    }
    const it = m.current;
    setMarquee(`${it.title}${it.author ? " - " + it.author : ""}`);
    $("#djTitle").title = it.title;
    $("#djSub").textContent = `pedido por ${it.by}`;
    $("#djQueue").textContent = String(m.queue.length);
    const thumb = it.thumb || (it.kind === "yt" && it.vid ? `https://i.ytimg.com/vi/${it.vid}/mqdefault.jpg` : "");
    $("#djArt").src = thumb || "/kittybot.svg";
    $("#djArt").classList.toggle("kitty", !thumb);
    const isMine = it.byUid && it.byUid === S.me?.uid;
    const pb = $("#djPause");
    pb.hidden = !isMine;
    pb.innerHTML = m.pausedAt ? '<i class="ph-fill ph-play"></i><span>Tocar</span>' : '<i class="ph-fill ph-pause"></i><span>Pausar</span>';
    pb.title = m.pausedAt ? "Continuar" : "Pausar (só quem pediu)";
    const meta = djMeta.get(ch) || { votes: [], need: 1 };
    const voted = meta.votes.includes(S.me?.uid);
    const sk = $("#djSkip");
    sk.classList.toggle("on", voted);
    sk.title = isMine ? "Pular a sua música" : voted ? "Remover meu voto" : "Votar para pular";
    $("#djVotes").textContent = isMine ? "Pular" : `${meta.votes.length}/${meta.need}`;
  }
  $("#djPause").onclick = () => S.socket.emit("dj-pause", { channelId: djChannel() });
  $("#djSkip").onclick = () => S.socket.emit("dj-skip", { channelId: djChannel() });
  $("#djVol").oninput = (e) => { saveAudio({ musicVol: Number(e.target.value) }); applyVolume(); renderDj(); };
  $("#djVolIcon").onclick = (e) => { e.preventDefault(); const v = audioCfg().musicVol ?? 60; saveAudio({ musicVol: v > 0 ? 0 : 60 }); applyVolume(); renderDj(); };
  // abriu/saiu de um canal: avisa o servidor (conta quem esta ouvindo) e troca o que toca
  let watching = null;
  function onChannel() {
    const ch = djChannel();
    if (ch !== watching || ch) { watching = ch; S.socket?.emit("dj-watch", ch); } // sempre que abre, o servidor manda o estado atual
    sync(true);
    render();
  }

  setInterval(() => { tick(); }, 500);
  syncTimer = setInterval(() => { if (mine()?.current) sync(); }, 4000);

  // saiu da sala / entrou em outra / mudou o ensurdecer: acerta o player
  return { onState, sync: () => { sync(true); render(); }, render, state, applyVolume, onChannel };
})();

// deixa o player visivel para o app.js (const no topo nao vira window.KittyMusic)
window.KittyMusic = KittyMusic;
