// Canais do servidor (beta-ui item 7, estilo Discord): arrastar canais e categorias (linha verde mostra onde cai),
// menu da categoria, renomear na lista (F2), criar canal / criar categoria, e as configuracoes do canal com
// permissoes Simples (quem ve / quem escreve) e Avancado (negar / herdar / permitir por cargo ou pessoa).
// O servidor guarda a ordem, as categorias e as permissoes e confere tudo (server.js: chAllowed).
(() => {
  const PERM_GROUPS = [
    ["geral", "Geral", [["ver", "Ver canal", "Aparece na lista e pode abrir"], ["gerenciar", "Gerenciar canal", "Renomear, mudar tópico, apagar"], ["perm", "Gerenciar permissões", "Mudar quem pode o quê aqui"]]],
    ["texto", "Texto", [["enviar", "Enviar mensagens", ""], ["arquivos", "Enviar arquivos e imagens", ""], ["reagir", "Reagir", ""], ["todos", "Mencionar @todos", "Notifica todo mundo"]]],
    ["voz", "Voz", [["conectar", "Entrar na sala", ""], ["falar", "Falar", "Sem isso, a pessoa entra muda"]]],
  ];
  const clone = (o) => JSON.parse(JSON.stringify(o || {}));
  const roleList = () => S.roles?.roles || [];
  const catOf = (id) => (id && (S.cats || []).find((k) => k.id === id)) || null;
  const chanOf = (id) => S.channels.find((c) => c.id === id) || null;
  const profName = (uid) => S.profiles?.[uid]?.name || "Alguém";
  const whoLabel = (w) => (w === "@all" ? "@todos" : w.startsWith("r:") ? roleList().find((r) => "r:" + r.id === w)?.name || "cargo" : profName(w.slice(2)));
  const whoColor = (w) => (w.startsWith("r:") && roleList().find((r) => "r:" + r.id === w)?.color) || "var(--muted)";
  const prune = (p) => { for (const w of Object.keys(p)) if (!p[w] || !Object.keys(p[w]).length) delete p[w]; return p; };
  const manage = () => can("manageChannels");
  const btnEl = (cls, html, label) => { const b = el("button", cls); b.type = "button"; if (html) b.innerHTML = html; if (label) { b.setAttribute("aria-label", label); b.dataset.tip = label; } return b; };

  // ---------- "so quem eu escolher" (modo simples): @todos negado + quem foi escolhido liberado ----------
  const restricted = (p, key) => p["@all"]?.[key] === -1;
  function setRestricted(p, key, on) {
    if (on) (p["@all"] ||= {})[key] = -1;
    else { if (p["@all"]) delete p["@all"][key]; for (const w of Object.keys(p)) if (p[w][key] === 1) delete p[w][key]; }
    prune(p);
  }
  function chipsEl(p, key, onChange) {
    const box = el("div", "cc-chips");
    const draw = () => {
      box.textContent = "";
      const people = Object.keys(p).filter((w) => w.startsWith("u:"));
      for (const w of [...roleList().map((r) => "r:" + r.id), ...people]) {
        const on = p[w]?.[key] === 1;
        const b = btnEl("cc-chip" + (on ? " on" : ""));
        b.setAttribute("aria-pressed", String(on));
        if (w.startsWith("u:")) b.append(avatarEl(S.profiles?.[w.slice(2)] || { name: profName(w.slice(2)) }, "xs"));
        else { const d = el("i", "c"); d.style.background = whoColor(w); b.append(d); }
        b.append(el("span", null, whoLabel(w)));
        if (on) b.insertAdjacentHTML("beforeend", '<i class="ph-bold ph-check"></i>');
        b.onclick = () => { const row = (p[w] ||= {}); if (row[key] === 1) delete row[key]; else row[key] = 1; prune(p); draw(); onChange?.(); };
        box.append(b);
      }
      const add = btnEl("cc-chip add", '<i class="ph-bold ph-user-plus"></i><span>pessoa</span>');
      add.onclick = async () => {
        const uid = await pickMember(add, people.map((w) => w.slice(2)));
        if (!uid) return;
        (p["u:" + uid] ||= {})[key] = 1;
        draw();
        onChange?.();
      };
      box.append(add);
    };
    draw();
    return box;
  }
  // escolher uma pessoa do servidor (lista com busca)
  function pickMember(anchor, exclude = []) {
    return new Promise((res) => {
      document.querySelector(".cc-pick")?.remove();
      const m = el("div", "cc-pick");
      const q = Object.assign(el("input", "text-in"), { placeholder: "Buscar pessoa", type: "text" });
      q.setAttribute("aria-label", "Buscar pessoa");
      const list = el("div", "cc-pick-list");
      const all = Object.entries(S.profiles || {}).filter(([uid, pr]) => pr?.name && !uid.startsWith("bot:") && !exclude.includes(uid));
      const done = (v) => { m.remove(); document.removeEventListener("pointerdown", off, true); res(v); };
      const off = (e) => { if (!m.contains(e.target)) done(null); };
      const draw = () => {
        list.textContent = "";
        const t = q.value.trim().toLowerCase();
        const hits = all.filter(([, pr]) => pr.name.toLowerCase().includes(t)).slice(0, 30);
        if (!hits.length) list.append(el("small", "cc-empty", "Ninguém com esse nome."));
        for (const [uid, pr] of hits) { const b = btnEl(""); b.append(avatarEl(pr, "xs"), el("span", null, pr.name)); b.onclick = () => done(uid); list.append(b); }
      };
      q.oninput = draw;
      q.onkeydown = (e) => {
        if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); done(null); }
        if (e.key === "Enter") { e.preventDefault(); list.querySelector("button")?.click(); }
      };
      m.append(q, list);
      draw();
      (anchor.closest("dialog") || document.body).append(m);
      const r = anchor.getBoundingClientRect();
      m.style.left = Math.max(8, Math.min(r.left, innerWidth - m.offsetWidth - 8)) + "px";
      m.style.top = (r.bottom + 8 + m.offsetHeight > innerHeight - 8 ? Math.max(8, r.top - 8 - m.offsetHeight) : r.bottom + 8) + "px";
      setTimeout(() => document.addEventListener("pointerdown", off, true), 0);
      q.focus();
    });
  }

  // ---------- janelas (mesmo esqueleto: titulo, corpo, rodape) ----------
  function modal(id, cls) {
    let d = document.getElementById(id);
    if (!d) { d = el("dialog"); d.id = id; document.body.append(d); }
    d.className = "cc-modal " + (cls || "");
    d.innerHTML = "";
    d.onclose = null;
    return d;
  }
  function head(d, title, sub, iconHtml) {
    const h = el("div", "cc-mh");
    if (iconHtml) { const b = el("span", "cc-bub"); b.innerHTML = iconHtml; h.append(b); }
    const t = el("div", "cc-mt");
    t.append(el("h2", null, title));
    if (sub) t.append(el("small", null, sub));
    const x = btnEl("cc-x", '<i class="ph-bold ph-x"></i>', "Fechar");
    x.onclick = () => d.close("cancel");
    h.append(t, x);
    return h;
  }
  const label = (text, forId) => { const l = el("label", "cc-fl", text); if (forId) l.htmlFor = forId; return l; };
  function inputBox(iconHtml, input) { const b = el("div", "cc-inp"); if (iconHtml) b.insertAdjacentHTML("beforeend", iconHtml); b.append(input); return b; }
  function toggleRow(icon, title, sub, on, onChange) {
    const row = el("label", "cc-tg");
    const tx = el("span", "cc-tg-tx");
    const b = el("b");
    b.innerHTML = icon;
    b.append(el("span", null, title));
    tx.append(b, el("small", null, sub));
    const sw = Object.assign(el("input", "sw"), { type: "checkbox", checked: !!on });
    sw.onchange = () => onChange(sw.checked);
    row.append(tx, sw);
    return row;
  }
  const lockIcon = '<i class="ph-bold ph-lock-simple"></i>';
  const chanIcon = (c) => (c.type === "voice" ? '<i class="ph-bold ph-speaker-high"></i>' : c.dj ? '<i class="ph-bold ph-music-notes-simple"></i>' : '<i class="ph-bold ph-hash"></i>');

  // ---------- criar canal ----------
  function openNewChannel(type = "text", cat = null) {
    if (cat && !catOf(cat)) cat = (S.cats || []).find((k) => k.name === cat)?.id || null; // nome antigo da categoria
    const d = modal("newChannel", "cc-sm");
    const st = { type, cat, priv: !!catOf(cat)?.private, perms: clone(catOf(cat)?.private ? catOf(cat).perms : {}), touched: false };
    const f = el("form");
    f.method = "dialog";
    const sub = el("small");
    const h = head(d, "Criar canal", " ");
    h.querySelector("small").replaceWith(sub);
    const paintSub = () => { sub.textContent = "em " + (catOf(st.cat)?.name || "Sem categoria"); };
    paintSub();
    const body = el("div", "cc-mb");
    // tipo
    const types = el("div", "cc-types");
    types.setAttribute("role", "radiogroup");
    types.setAttribute("aria-label", "Tipo do canal");
    const nameIcon = el("span", "cc-pre");
    const paintType = () => {
      for (const b of types.children) { const on = b.dataset.type === st.type; b.classList.toggle("on", on); b.setAttribute("aria-checked", String(on)); }
      nameIcon.innerHTML = st.type === "voice" ? '<i class="ph-bold ph-speaker-high"></i>' : '<i class="ph-bold ph-hash"></i>';
    };
    for (const [t, ic, nm, ds] of [["text", "ph-hash", "Texto", "Mensagens, imagens, GIFs e links"], ["voice", "ph-speaker-high", "Voz", "Conversar, transmitir a tela e ouvir música juntos"]]) {
      const b = btnEl("cc-type");
      b.dataset.type = t;
      b.setAttribute("role", "radio");
      b.innerHTML = `<span class="cc-bub"><i class="ph-bold ${ic}"></i></span><span class="cc-ty-tx"><b>${nm}</b><small>${ds}</small></span><span class="cc-rd"></span>`;
      b.onclick = () => { st.type = t; paintType(); };
      types.append(b);
    }
    // nome
    const name = Object.assign(el("input"), { id: "newChannelName", maxLength: 40, placeholder: "novo-canal", required: true, autocomplete: "off" });
    // categoria
    const sel = Object.assign(el("select"), { id: "newChannelCat" });
    sel.append(Object.assign(el("option", null, "Sem categoria"), { value: "" }));
    for (const k of S.cats || []) sel.append(Object.assign(el("option", null, k.name), { value: k.id, selected: k.id === st.cat }));
    // privado
    const chipsBox = el("div");
    const paintChips = () => { chipsBox.textContent = ""; if (st.priv) chipsBox.append(chipsEl(st.perms, "ver", () => { st.touched = true; })); };
    const tg = toggleRow(lockIcon, "Canal privado", "Só os cargos e pessoas escolhidos veem este canal", st.priv, (on) => {
      st.priv = on; st.touched = true;
      setRestricted(st.perms, "ver", on);
      paintChips();
    });
    sel.onchange = () => {
      st.cat = sel.value || null; paintSub();
      if (!st.touched) { st.priv = !!catOf(st.cat)?.private; st.perms = clone(st.priv ? catOf(st.cat).perms : {}); tg.querySelector("input").checked = st.priv; paintChips(); }
    };
    const fType = el("div", "cc-field"); fType.append(el("div", "cc-fl", "Tipo"), types);
    const fName = el("div", "cc-field"); fName.append(label("Nome do canal", "newChannelName"), inputBox("", name)); fName.querySelector(".cc-inp").prepend(nameIcon);
    const fCat = el("div", "cc-field"); fCat.append(label("Categoria", "newChannelCat"), inputBox('<i class="ph-bold ph-folder"></i>', sel));
    const fPriv = el("div", "cc-field"); fPriv.append(tg, chipsBox);
    body.append(fType, fName, fCat, fPriv);
    const foot = el("div", "cc-mf");
    const cancel = btnEl("btn ghost", null); cancel.textContent = "Cancelar"; cancel.onclick = () => d.close("cancel");
    const ok = Object.assign(el("button", "btn primary", "Criar canal"), { type: "submit", value: "ok" });
    foot.append(cancel, ok);
    f.append(h, body, foot);
    f.onsubmit = (e) => {
      e.preventDefault();
      const n = name.value.trim();
      if (!n) return name.focus();
      // nao mexeu no "privado": o canal segue a categoria; mexeu: leva as proprias permissoes
      let perms;
      if (st.touched) perms = st.priv ? st.perms : catOf(st.cat)?.private ? { "@all": { ver: 1 } } : null;
      S.socket.emit("create-channel", { name: n, type: st.type, cat: st.cat, perms }, (r) => {
        if (r?.ok && r.id) setTimeout(() => { if (chanOf(r.id)?.type === "text") openChannel(r.id); }, 150);
      });
      d.close("ok");
    };
    d.append(f);
    paintType();
    paintChips();
    d.showModal();
    name.focus();
  }

  // ---------- criar categoria ----------
  function openNewCategory() {
    const d = modal("newCategory", "cc-sm");
    const st = { priv: false, perms: {} };
    const f = el("form");
    f.method = "dialog";
    const body = el("div", "cc-mb");
    const name = Object.assign(el("input"), { id: "newCatName", maxLength: 40, placeholder: "ex.: Jogos", required: true, autocomplete: "off" });
    const chipsBox = el("div");
    const tg = toggleRow(lockIcon, "Categoria privada", "Os canais criados dentro herdam quem pode ver", false, (on) => {
      st.priv = on;
      setRestricted(st.perms, "ver", on);
      chipsBox.textContent = "";
      if (on) chipsBox.append(chipsEl(st.perms, "ver"));
    });
    const fName = el("div", "cc-field"); fName.append(label("Nome da categoria", "newCatName"), inputBox('<i class="ph-bold ph-folder"></i>', name));
    const fPriv = el("div", "cc-field"); fPriv.append(tg, chipsBox);
    body.append(fName, fPriv);
    const foot = el("div", "cc-mf");
    const cancel = btnEl("btn ghost"); cancel.textContent = "Cancelar"; cancel.onclick = () => d.close("cancel");
    const ok = Object.assign(el("button", "btn primary", "Criar categoria"), { type: "submit", value: "ok" });
    foot.append(cancel, ok);
    f.append(head(d, "Criar categoria", "Agrupa canais. Dá para arrastar depois."), body, foot);
    f.onsubmit = (e) => {
      e.preventDefault();
      const n = name.value.trim();
      if (!n) return name.focus();
      S.socket.emit("category-create", { name: n, perms: st.priv ? st.perms : null });
      d.close("ok");
    };
    d.append(f);
    d.showModal();
    name.focus();
  }

  // ---------- configuracoes do canal / da categoria (pagina corrida: Visao geral + Permissoes) ----------
  function openChanCfg(id, isCat = false) {
    const c = isCat ? catOf(id) : chanOf(id);
    if (!c) return;
    const k = isCat ? null : catOf(c.cat);
    const voice = !isCat && c.type === "voice";
    const canPerm = manage() || !!c.my?.perm;
    const st = { perms: clone(isCat ? c.perms : c.synced ? k?.perms : c.perms), dirty: false, sync: false, sel: "@all", extra: new Set(), mode: localStorage.getItem("lobbyPermModo") === "avancado" ? "adv" : "simple" };
    const d = modal("chanCfg", "cc-cfg");
    const f = el("form");
    f.method = "dialog";
    const icon = isCat ? '<i class="ph-bold ph-folder"></i>' : chanIcon(c);
    const h = head(d, c.name, isCat ? "Configurações da categoria" : "Configurações do canal" + (k ? " · " + k.name : ""), icon + (c.private ? '<span class="cc-lk"><i class="ph-fill ph-lock-simple"></i></span>' : ""));
    const body = el("div", "cc-cb");

    // visao geral
    const ov = el("section", "cc-sec");
    ov.append(el("h3", null, "Visão geral"));
    const g = el("div", "cc-g2");
    const name = Object.assign(el("input"), { id: "cfgName", maxLength: 40, value: c.name, required: true, autocomplete: "off" });
    const fName = el("div", "cc-field"); fName.append(label(isCat ? "Nome da categoria" : "Nome", "cfgName"), inputBox(isCat ? '<i class="ph-bold ph-folder"></i>' : voice ? '<i class="ph-bold ph-speaker-high"></i>' : '<i class="ph-bold ph-hash"></i>', name));
    g.append(fName);
    let topic = null, limit = null, dj = null;
    if (voice) {
      limit = Object.assign(el("input"), { id: "cfgLimit", type: "number", min: 0, max: 99, value: c.limit || 0 });
      const fl = el("div", "cc-field"); fl.append(label("Limite de pessoas (0 = sem limite)", "cfgLimit"), inputBox('<i class="ph-bold ph-users"></i>', limit));
      g.append(fl);
    }
    ov.append(g);
    if (!isCat && !voice) {
      topic = Object.assign(el("input"), { id: "cfgTopic", maxLength: 200, value: c.topic || "", placeholder: "Do que se fala aqui", autocomplete: "off" });
      const ft = el("div", "cc-field"); ft.append(label("Tópico", "cfgTopic"), inputBox("", topic));
      ov.append(ft);
      if (!c.discord) {
        dj = toggleRow('<i class="ph-bold ph-music-notes-simple"></i>', "Sala do DJ", "Este canal vira o chat da KittyBot: links de música enviados aqui tocam para todos no canal.", !!c.dj, () => {});
        dj.id = "cfgDjBox";
        ov.append(dj);
      }
    }
    body.append(ov);

    // permissoes
    if (canPerm) {
      const ps = el("section", "cc-sec");
      const h3 = el("h3", null, "Permissões");
      const seg = el("div", "cc-seg");
      seg.setAttribute("role", "tablist");
      const area = el("div", "cc-parea");
      for (const [m, t] of [["simple", "Simples"], ["adv", "Avançado"]]) {
        const b = btnEl("", null); b.textContent = t; b.dataset.mode = m; b.setAttribute("role", "tab");
        b.onclick = () => { st.mode = m; localStorage.setItem("lobbyPermModo", m === "adv" ? "avancado" : "simples"); paint(); };
        seg.append(b);
      }
      h3.append(seg);
      ps.append(h3);
      const note = el("div", "cc-sync");
      if (k) ps.append(note);
      ps.append(area);
      const changed = () => { st.dirty = true; st.sync = false; paintNote(); };
      const paintNote = () => {
        note.textContent = "";
        note.insertAdjacentHTML("beforeend", '<i class="ph-bold ph-lock-simple"></i>');
        const tx = el("span");
        const following = (c.synced && !st.dirty) || st.sync;
        tx.append(following ? "Segue as permissões da categoria " : st.dirty && c.synced ? "Mudou aqui: deixa de seguir a categoria " : "Tem permissões próprias, diferentes da categoria ", el("b", null, k.name), following ? ". Mudou aqui, deixa de seguir." : ".");
        note.append(tx);
        if (!following) {
          const sb = btnEl("btn ghost cc-syncbtn"); sb.textContent = "Sincronizar";
          sb.onclick = () => { st.perms = clone(k.perms); st.sync = true; st.dirty = false; paint(); };
          note.append(sb);
        }
      };
      const simple = () => {
        const wrap = el("div", "cc-who");
        const card = (title, key, opts) => {
          const box = el("div", "cc-card");
          box.append(el("div", "cc-fl", title));
          const row = el("div", "cc-opt");
          const chips = el("div");
          const draw = () => {
            const on = restricted(st.perms, key);
            for (const b of row.children) { const sel = (b.dataset.v === "1") === on; b.classList.toggle("on", sel); b.setAttribute("aria-pressed", String(sel)); }
            chips.textContent = "";
            if (on) chips.append(chipsEl(st.perms, key, changed));
          };
          for (const [v, t, s] of opts) {
            const b = btnEl("cc-o"); b.dataset.v = v;
            b.append(el("b", null, t), el("small", null, s));
            b.onclick = () => { setRestricted(st.perms, key, v === "1"); changed(); draw(); };
            row.append(b);
          }
          box.append(row, chips);
          draw();
          return box;
        };
        wrap.append(card(isCat ? "Quem vê os canais desta categoria" : "Quem vê este canal", "ver", [["0", "Todo mundo", isCat ? "Categoria pública" : "Canal público do servidor"], ["1", "Só quem eu escolher", isCat ? "Categoria privada, com cadeado" : "Canal privado, com cadeado"]]));
        if (voice) wrap.append(card("Quem pode falar", "falar", [["0", "Todos que entram", "Sala normal"], ["1", "Só alguns cargos", "Os outros entram e só ouvem"]]));
        else wrap.append(card("Quem pode escrever", "enviar", [["0", "Todos que veem", "Conversa normal"], ["1", "Só alguns cargos", "Os outros só leem (bom p/ avisos)"]]));
        return wrap;
      };
      const adv = () => {
        const wrap = el("div", "cc-adv");
        const left = el("div", "cc-roles");
        left.append(el("div", "cc-fl", "Cargos e pessoas"));
        const who = ["@all", ...roleList().map((r) => "r:" + r.id), ...new Set([...Object.keys(st.perms).filter((w) => w.startsWith("u:")), ...st.extra])];
        if (!who.includes(st.sel)) st.sel = "@all";
        for (const w of who) {
          const b = btnEl("cc-rl" + (w === st.sel ? " on" : ""));
          b.setAttribute("aria-pressed", String(w === st.sel));
          if (w.startsWith("u:")) b.append(avatarEl(S.profiles?.[w.slice(2)] || { name: profName(w.slice(2)) }, "xs"));
          else { const dot = el("i", "c"); dot.style.background = w === "@all" ? "var(--faint)" : whoColor(w); b.append(dot); }
          b.append(el("span", null, whoLabel(w)));
          if (Object.keys(st.perms[w] || {}).length) b.append(el("small", "cc-n", String(Object.keys(st.perms[w]).length)));
          b.onclick = () => { st.sel = w; paint(); };
          left.append(b);
        }
        const add = btnEl("cc-rl add", '<i class="ph-bold ph-plus"></i><span>Adicionar pessoa</span>');
        add.onclick = async () => { const uid = await pickMember(add, who.filter((w) => w.startsWith("u:")).map((w) => w.slice(2))); if (!uid) return; st.extra.add("u:" + uid); st.sel = "u:" + uid; paint(); };
        left.append(add);
        const right = el("div", "cc-perms");
        const legend = el("div", "cc-legend");
        legend.innerHTML = '<span><i class="tri-s n"><i class="ph-bold ph-x"></i></i>negar</span><span><i class="tri-s i">/</i>herdar (segue o cargo / a categoria)</span><span><i class="tri-s y"><i class="ph-bold ph-check"></i></i>permitir</span>';
        right.append(legend);
        for (const [gk, gname, list] of PERM_GROUPS) {
          if (!isCat && ((voice && gk === "texto") || (!voice && gk === "voz"))) continue;
          right.append(el("div", "cc-pg", gname));
          for (const [key, t, s] of list) {
            const row = el("div", "cc-pr");
            row.dataset.perm = key;
            const tx = el("div"); tx.append(el("b", null, t)); if (s) tx.append(el("small", null, s));
            const tri = el("div", "cc-tri");
            tri.setAttribute("role", "group");
            tri.setAttribute("aria-label", t + " para " + whoLabel(st.sel));
            const cur = st.perms[st.sel]?.[key] ?? 0;
            for (const [v, cls, ic, lab] of [[-1, "n", '<i class="ph-bold ph-x"></i>', "Negar"], [0, "i", "/", "Herdar"], [1, "y", '<i class="ph-bold ph-check"></i>', "Permitir"]]) {
              const b = btnEl(cls + (cur === v ? " on" : ""), ic, lab);
              b.dataset.v = String(v);
              b.setAttribute("aria-pressed", String(cur === v));
              b.onclick = () => {
                const r = (st.perms[st.sel] ||= {});
                if (v === 0) delete r[key]; else r[key] = v;
                prune(st.perms);
                changed();
                paint();
              };
              tri.append(b);
            }
            row.append(tx, tri);
            right.append(row);
          }
        }
        wrap.append(left, right);
        return wrap;
      };
      const paint = () => {
        for (const b of seg.children) { const on = b.dataset.mode === st.mode; b.classList.toggle("on", on); b.setAttribute("aria-selected", String(on)); }
        if (k) paintNote();
        const y = body.scrollTop;
        area.textContent = "";
        area.append(st.mode === "adv" ? adv() : simple());
        body.scrollTop = y;
      };
      paint();
      body.append(ps);
    }

    const foot = el("div", "cc-mf");
    const del = btnEl("btn ghost danger-txt cc-del", '<i class="ph-bold ph-trash"></i>');
    del.append(isCat ? "Excluir categoria" : "Excluir canal");
    del.onclick = async () => {
      if (isCat) {
        if (!(await LobbyUI.confirm(`Excluir a categoria "${c.name}"? Os canais dela continuam, sem categoria, no topo da lista.`, { ok: "Excluir categoria", danger: true }))) return;
        S.socket.emit("category-delete", c.id, (r) => { if (r?.ok) { d.close("deleted"); toast("Categoria excluída."); } else LobbyUI.alert(r?.erro || "Não foi possível excluir."); });
        return;
      }
      if (!(await LobbyUI.confirm(`Excluir o canal "${c.name}"? ${c.type === "text" ? "As mensagens dele somem junto." : ""}`, { ok: "Excluir canal", danger: true }))) return;
      S.socket.emit("channel-delete", c.id, (r) => { if (r?.ok) { d.close("deleted"); toast("Canal excluído."); } else LobbyUI.alert(r?.erro || "Não foi possível excluir."); });
    };
    if (!manage() && !(c.my?.gerenciar)) del.hidden = true;
    const sp = el("span", "cc-sp");
    const cancel = btnEl("btn ghost"); cancel.textContent = "Cancelar"; cancel.onclick = () => d.close("cancel");
    const save = Object.assign(el("button", "btn primary", "Salvar"), { type: "submit", value: "ok" });
    foot.append(del, sp, cancel, save);
    f.append(h, body, foot);
    f.onsubmit = (e) => {
      e.preventDefault();
      const n = name.value.trim();
      if (!n) return name.focus();
      if (isCat) S.socket.emit("category-update", { id: c.id, name: n, perms: st.dirty ? st.perms : undefined });
      else {
        const up = { id: c.id, name: n };
        if (topic) up.topic = topic.value.trim();
        if (limit) up.limit = Number(limit.value) || 0;
        if (dj) up.dj = dj.querySelector("input").checked;
        if (st.dirty) up.perms = st.perms;
        else if (st.sync) up.sync = true;
        S.socket.emit("channel-update", up);
      }
      d.close("ok");
      toast(isCat ? "Categoria salva." : "Canal salvo.");
    };
    d.append(f);
    d.showModal();
  }

  // ---------- renomear direto na lista (F2) ----------
  const R = { on: false };
  function rename(kind, id) {
    const nav = $("#channels");
    const row = kind === "cat" ? nav.querySelector(`.cat[data-cat="${CSS.escape(id)}"]`) : nav.querySelector(`.chan[data-id="${CSS.escape(id)}"]`);
    const obj = kind === "cat" ? catOf(id) : chanOf(id);
    if (!row || !obj) return;
    R.on = true;
    const inp = Object.assign(el("input", "cc-ren"), { value: obj.name, maxLength: 40 });
    inp.setAttribute("aria-label", kind === "cat" ? "Novo nome da categoria" : "Novo nome do canal");
    const nr = nav.getBoundingClientRect(), rr = row.getBoundingClientRect();
    inp.style.top = rr.top - nr.top + nav.scrollTop + "px";
    inp.style.left = rr.left - nr.left + "px";
    inp.style.width = rr.width + "px";
    inp.style.height = rr.height + "px";
    nav.append(inp);
    inp.focus();
    inp.select();
    let done = false;
    const finish = (save) => {
      if (done) return;
      done = true;
      const v = inp.value.trim();
      inp.remove();
      R.on = false;
      if (save && v && v !== obj.name) S.socket.emit(kind === "cat" ? "category-update" : "channel-update", { id, name: v });
      flush(true);
    };
    inp.onkeydown = (e) => {
      if (e.key === "Enter") { e.preventDefault(); finish(true); }
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); finish(false); }
    };
    inp.onblur = () => finish(true);
  }
  document.addEventListener("keydown", (e) => {
    if (e.key !== "F2" || e.ctrlKey || e.altKey || e.metaKey || document.querySelector("dialog[open]")) return;
    if (e.target.closest?.("input, textarea, [contenteditable]")) return;
    const c = chanOf(S.current);
    if (!c || c.dm || c.discord || !(manage() || c.my?.gerenciar)) return;
    e.preventDefault();
    rename("chan", c.id);
  });

  // ---------- menu da categoria (botao direito no titulo) ----------
  function catMenu(e, grp, toggle) {
    e.preventDefault();
    e.stopPropagation();
    document.querySelector(".ctx-menu")?.remove();
    const m = el("div", "ctx-menu");
    const close = () => m.remove();
    const btn = (lab, icon, run, cls = "") => {
      const b = el("button", cls);
      b.type = "button";
      const ic = el("span", "mi");
      ic.innerHTML = `<i class="${icon}"></i>`;
      b.append(el("span", null, lab), ic);
      b.onclick = () => { close(); run(); };
      m.append(b);
      return b;
    };
    const sep = () => m.append(el("div", "sep"));
    const closed = closedCats.has(grp.name);
    btn(closed ? "Mostrar canais" : "Recolher categoria", closed ? "ph-bold ph-caret-down" : "ph-bold ph-caret-up", toggle);
    const k = grp.cat;
    if (k && (manage() || k.my?.gerenciar)) {
      sep();
      if (manage()) btn("Criar canal", "ph-bold ph-plus-circle", () => openNewChannel("text", k.id));
      const rn = btn("Renomear", "ph-bold ph-pencil-simple", () => rename("cat", k.id));
      rn.firstChild.append(el("kbd", "cc-kbd", "F2"));
      btn("Editar categoria e permissões", "ph-bold ph-gear", () => openChanCfg(k.id, true));
      if (manage()) {
        sep();
        btn("Excluir categoria", "ph-bold ph-trash", async () => {
          if (!(await LobbyUI.confirm(`Excluir a categoria "${k.name}"? Os canais dela continuam, sem categoria, no topo da lista.`, { ok: "Excluir categoria", danger: true }))) return;
          S.socket.emit("category-delete", k.id, (r) => (r?.ok ? toast("Categoria excluída.") : LobbyUI.alert(r?.erro || "Não foi possível excluir.")));
        }, "danger");
      }
    }
    document.body.append(m);
    const x0 = e.clientX || 0, y0 = e.clientY || 0;
    m.style.left = Math.max(8, Math.min(x0, innerWidth - m.offsetWidth - 8)) + "px";
    m.style.top = Math.max(8, Math.min(y0, innerHeight - m.offsetHeight - 8)) + "px";
    setTimeout(() => document.addEventListener("pointerdown", function off(ev) { if (!m.isConnected) return document.removeEventListener("pointerdown", off); if (!m.contains(ev.target)) { m.remove(); document.removeEventListener("pointerdown", off); } }), 0);
  }

  // ---------- arrastar (canal ou categoria inteira), linha verde mostra onde cai ----------
  const D = { cur: null };
  let pending = false;
  const nav = $("#channels");
  const yOf = (node, bottom) => { const r = node.getBoundingClientRect(), n = nav.getBoundingClientRect(); return (bottom ? r.bottom : r.top) - n.top + nav.scrollTop; };
  const rowsOfCat = (id) => [...nav.children].filter((x) => x.dataset.catof === id && !x.classList.contains("cc-drop"));
  const clearMarks = () => { nav.querySelector(".cc-drop")?.remove(); nav.querySelectorAll(".cc-into").forEach((x) => x.classList.remove("cc-into")); };
  function target(e) {
    const node = e.target.closest?.(".chan, .cat, .vusers");
    if (!node || !nav.contains(node)) return null;
    if (D.cur.kind === "chan") {
      if (node.classList.contains("cat")) {
        if (!node.dataset.cat) return null; // favoritos / categorias do Discord
        const first = rowsOfCat(node.dataset.cat).find((x) => x.classList.contains("chan"));
        return { cat: node.dataset.cat, before: first?.dataset.id || null, into: node };
      }
      const row = node.classList.contains("vusers") ? node.previousElementSibling : node;
      if (!row?.classList.contains("chan") || row.dataset.movable !== "1") return null;
      const after = node.classList.contains("vusers") || e.clientY > row.getBoundingClientRect().top + row.offsetHeight / 2;
      if (!after) return { cat: row.dataset.catof, before: row.dataset.id, y: yOf(row, false) - 2 };
      const end = row.nextElementSibling?.classList.contains("vusers") ? row.nextElementSibling : row;
      return { cat: row.dataset.catof, before: row.dataset.next || null, y: yOf(end, true) + 2 };
    }
    const catId = node.dataset.catof;
    if (!catId || !catOf(catId)) return null;
    const block = rowsOfCat(catId);
    const headEl = block[0], last = block[block.length - 1];
    if (e.clientY < (headEl.getBoundingClientRect().top + last.getBoundingClientRect().bottom) / 2) return { before: catId, y: yOf(headEl, false) - 4 };
    const i = S.cats.findIndex((k) => k.id === catId);
    return { before: S.cats[i + 1]?.id || null, y: yOf(last, true) + 4 };
  }
  nav.addEventListener("dragstart", (e) => {
    clearTimeout(pressTimer);
    D.press = false;
    const row = e.target.closest?.('[draggable="true"]');
    if (!row || !nav.contains(row)) return;
    D.cur = row.classList.contains("cat") ? { kind: "cat", id: row.dataset.cat } : { kind: "chan", id: row.dataset.id };
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("text/plain", D.cur.id);
    setTimeout(() => row.classList.add("cc-dragging"), 0);
  });
  nav.addEventListener("dragover", (e) => {
    if (!D.cur) return;
    const t = target(e);
    clearMarks();
    if (!t) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    if (t.into) { t.into.classList.add("cc-into"); return; }
    const l = el("div", "cc-drop");
    l.style.top = Math.round(t.y - 1) + "px";
    nav.append(l);
  });
  // saiu da lista de verdade (o Chromium manda dragleave sem relatedTarget ao passar de um filho para outro)
  nav.addEventListener("dragleave", (e) => { const r = nav.getBoundingClientRect(); if (e.clientX < r.left || e.clientX >= r.right || e.clientY < r.top || e.clientY >= r.bottom) clearMarks(); });
  nav.addEventListener("drop", (e) => {
    if (!D.cur) return;
    e.preventDefault();
    const t = target(e);
    const cur = D.cur;
    end();
    if (!t || t.before === cur.id) return; // caiu no mesmo lugar
    if (cur.kind === "chan") S.socket.emit("channel-place", { id: cur.id, cat: t.cat || null, before: t.before });
    else S.socket.emit("category-place", { id: cur.id, before: t.before });
  });
  const end = () => {
    D.cur = null;
    clearMarks();
    nav.querySelectorAll(".cc-dragging").forEach((x) => x.classList.remove("cc-dragging"));
    flush();
  };
  nav.addEventListener("dragend", end);
  // apertou o mouse num item arrastavel: segura o redesenho ate soltar (redesenhar entre o clique e o comeco do
  // arrasto troca o elemento e o arrasto nao comeca; acontece quando alguem entra na voz, por exemplo)
  let pressTimer = 0;
  const unpress = () => { clearTimeout(pressTimer); if (D.press) { D.press = false; setTimeout(flush, 0); } };
  nav.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || !e.target.closest?.('[draggable="true"]')) return;
    D.press = true;
    clearTimeout(pressTimer);
    pressTimer = setTimeout(unpress, 2000); // soltou fora da janela: nao deixa a lista presa
  });
  addEventListener("pointerup", unpress, true);
  addEventListener("pointercancel", () => { if (!D.cur) unpress(); }, true);
  // enquanto arrasta ou renomeia, a lista nao e redesenhada (senao a linha/campo some); redesenha no fim
  function hold() { if (D.cur || D.press || R.on) { pending = true; return true; } return false; }
  function flush(force) { if ((pending || force) && !D.cur && !D.press && !R.on) { pending = false; renderChannels(); } }

  // link do canal (#canal=id): abre o canal dentro do Lobby
  document.addEventListener("click", (e) => {
    const a = e.target.closest?.("a[href]");
    if (!a) return;
    let u;
    try { u = new URL(a.href); } catch { return; }
    const id = u.origin === location.origin && new URLSearchParams(u.hash.slice(1)).get("canal");
    if (!id) return;
    e.preventDefault();
    if (chanOf(id)) openChannel(id); else toast("Você não tem acesso a esse canal.");
  }, true);

  window.Canais = { hold, rename, catMenu, newCategory: openNewCategory, catOf };
  window.openNewChannel = openNewChannel;
  window.openChannelEdit = (c) => openChanCfg(c.id);
  window.openCategoryEdit = (id) => openChanCfg(id, true);
})();
