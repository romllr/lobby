// Avisos e confirmacoes no estilo do Lobby (no lugar dos alert/confirm/prompt do navegador e do Windows).
(function () {
  const css = `
  .lui-back { position: fixed; inset: 0; z-index: 1000; display: grid; place-items: center; padding: 16px;
    background: color-mix(in srgb, var(--bg0, #11111b) 70%, transparent); backdrop-filter: blur(6px);
    animation: lui-fade .18s ease both; }
  /* e um <dialog> aberto como modal: fica na camada de cima do navegador, na frente de qualquer janela do app
     (antes era um bloco comum e aparecia ATRAS das Configuracoes) */
  dialog.lui-back { width: 100vw; height: 100dvh; max-width: none; max-height: none; margin: 0; border: 0; color: inherit; overflow: hidden; }
  dialog.lui-back::backdrop { background: transparent; }
  .lui-box { width: min(420px, 100%); background: var(--bg1, #181825); color: var(--text, #cdd6f4);
    border: 1px solid var(--line, #313244); border-radius: 16px; padding: 22px; box-shadow: 0 24px 60px rgba(0,0,0,.45);
    font: 15px/1.5 var(--font, "Geist", system-ui, sans-serif); animation: lui-pop .24s cubic-bezier(.2,.8,.2,1) both; }
  .lui-icon { width: 40px; height: 40px; border-radius: 12px; display: grid; place-items: center; margin-bottom: 12px;
    background: color-mix(in srgb, var(--accent, #cba6f7) 18%, transparent); color: var(--accent, #cba6f7); font-size: 20px; }
  .lui-box.danger .lui-icon { background: color-mix(in srgb, var(--red, #f38ba8) 18%, transparent); color: var(--red, #f38ba8); }
  .lui-title { font: 600 20px/1.25 var(--font-display, "Source Serif Pro", Georgia, serif); margin: 0 0 6px; }
  .lui-text { color: var(--muted, #a6adc8); margin: 0; white-space: pre-wrap; }
  .lui-input { width: 100%; margin-top: 14px; background: var(--bg0, #11111b); color: var(--text, #cdd6f4); border: 1px solid var(--line, #313244);
    border-radius: 9px; padding: 10px 12px; font: inherit; outline: none; box-sizing: border-box; }
  textarea.lui-input { min-height: 112px; padding: 12px; resize: vertical; line-height: 1.45; }
  .lui-note { margin: 8px 0 0; font-size: 12px; color: var(--faint, #8a8fa7); }
  .lui-input:focus { border-color: var(--accent, #cba6f7); }
  .lui-row { display: flex; justify-content: flex-end; gap: 8px; margin-top: 20px; flex-wrap: wrap; }
  .lui-btn { border: 0; border-radius: 10px; padding: 10px 16px; font: 600 14px var(--font, "Geist", system-ui, sans-serif); cursor: pointer;
    background: var(--bg3, #313244); color: var(--text, #cdd6f4); transition: transform .12s, filter .15s; }
  .lui-btn:hover { filter: brightness(1.12); }
  .lui-btn:active { transform: scale(.96); }
  .lui-btn.primary { background: var(--accent, #cba6f7); color: var(--accent-ink, #11111b); }
  .lui-btn.danger { background: var(--red, #f38ba8); color: #11111b; }
  @keyframes lui-fade { from { opacity: 0; } to { opacity: 1; } }
  @keyframes lui-pop { from { opacity: 0; transform: scale(.94) translateY(8px); } to { opacity: 1; transform: none; } }
  @media (prefers-reduced-motion: reduce) { .lui-back, .lui-box { animation: none; } }`;
  const style = document.createElement("style");
  style.textContent = css;
  (document.head || document.documentElement).append(style);

  let open = null;
  function show({ title = "", text = "", icon = "i", danger = false, input = null, buttons }) {
    return new Promise((resolve) => {
      open?.close(undefined);
      const back = document.createElement("dialog");
      back.className = "lui-back";
      const box = document.createElement("div");
      box.className = "lui-box" + (danger ? " danger" : "");
      box.setAttribute("role", "dialog");
      box.setAttribute("aria-modal", "true");
      const ic = document.createElement("div");
      ic.className = "lui-icon";
      ic.textContent = icon;
      const h = document.createElement("h3");
      h.className = "lui-title";
      h.textContent = title;
      const p = document.createElement("p");
      p.className = "lui-text";
      p.textContent = text;
      box.append(ic);
      if (title) box.append(h);
      if (text) box.append(p);
      let field = null;
      if (input !== null) {
        field = document.createElement(input.multiline ? "textarea" : "input");
        if (input.max) field.maxLength = input.max;
        field.className = "lui-input";
        field.value = input.value || "";
        field.placeholder = input.placeholder || "";
        if (input.readOnly) field.readOnly = true;
        box.append(field);
        if (input.note) { const n = document.createElement("p"); n.className = "lui-note"; n.textContent = input.note; box.append(n); }
      }
      const row = document.createElement("div");
      row.className = "lui-row";
      const close = (v) => {
        if (!back.isConnected) return;
        back.remove();
        document.removeEventListener("keydown", onKey, true);
        open = null;
        resolve(v);
      };
      let main = null;
      for (const b of buttons) {
        const el = document.createElement("button");
        el.type = "button";
        el.className = "lui-btn" + (b.kind ? " " + b.kind : "");
        el.textContent = b.label;
        el.onclick = () => close(b.value === "__input" ? field.value : b.value);
        row.append(el);
        if (b.main) main = el;
      }
      box.append(row);
      back.append(box);
      back.addEventListener("pointerdown", (e) => { if (e.target === back) close(buttons.find((b) => b.cancel)?.value); });
      const onKey = (e) => {
        if (e.key === "Escape") { e.preventDefault(); close(buttons.find((b) => b.cancel)?.value); }
        if (e.key === "Enter" && main && !(e.target?.tagName === "TEXTAREA" && !e.ctrlKey)) { e.preventDefault(); main.click(); }
      };
      document.addEventListener("keydown", onKey, true);
      back.addEventListener("cancel", (e) => { e.preventDefault(); close(buttons.find((b) => b.cancel)?.value); });
      (document.body || document.documentElement).append(back);
      try { back.showModal(); } catch {}
      open = { close };
      setTimeout(() => (field ? (field.focus(), field.select?.()) : main?.focus()), 30);
    });
  }

  const UI = {
    alert: (text, title = "") => show({ title, text, icon: "!", buttons: [{ label: "Ok", value: true, kind: "primary", main: true, cancel: true }] }),
    confirm: (text, { title = "", ok = "Confirmar", cancel = "Cancelar", danger = false } = {}) =>
      show({ title, text, icon: danger ? "!" : "?", danger, buttons: [
        { label: cancel, value: false, cancel: true },
        { label: ok, value: true, kind: danger ? "danger" : "primary", main: true },
      ] }),
    // texto longo (feedback): Enter quebra linha, Ctrl+Enter envia
    text: (text, { title = "", ok = "Enviar", placeholder = "", max = 2000, note = "", icon = "✎" } = {}) =>
      show({ title, text, icon, input: { multiline: true, placeholder, max, note }, buttons: [
        { label: "Cancelar", value: null, cancel: true },
        { label: ok, value: "__input", kind: "primary", main: true },
      ] }),
    prompt: (text, value = "", { title = "", ok = "Ok", readOnly = false } = {}) =>
      show({ title, text, icon: "✎", input: { value, readOnly }, buttons: [
        { label: "Cancelar", value: null, cancel: true },
        { label: ok, value: "__input", kind: "primary", main: true },
      ] }),
  };
  window.LobbyUI = UI;

  // o app de PC pede confirmacao ao fechar enquanto hospeda: mostra aqui, no estilo do app
  window.addEventListener("lobby:confirm-close", async () => {
    const D = window.lobbyDesktop;
    if (!D?.closeShown) return;
    D.closeShown();
    const yes = await UI.confirm("Se fechar o app, todo mundo cai da conversa. As conversas ficam salvas para a próxima vez.", {
      title: "Você está hospedando o servidor",
      ok: "Fechar e desligar",
      cancel: "Continuar aqui",
      danger: true,
    });
    D.answerClose(!!yes);
  });
})();
