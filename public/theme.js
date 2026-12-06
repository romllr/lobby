// Paleta Catppuccin (catppuccin.com/palette) e aplicacao do tema escolhido.
(function () {
  // temas (2026-11-29): todos escuros e confortaveis, no estilo do keyfla.me. Cada um tem a cor de destaque dele.
  // g = cores do layout novo (--g-*); os nomes de cor (pink, mauve...) sao as cores de nome das pessoas.
  const P = {
    lobby: { label: "Lobby", kind: "padrão", dark: true, nv: true, fam: "lobby", acc: "#cba6f7", g: {"deep": "#11111b", "side": "#181825", "main": "#1e1e2e", "surf": "#313244", "input": "#252536", "text": "#cdd6f4", "muted": "#a6adc8", "faint": "#9399b2", "acc": "#cba6f7", "ink": "#11111b", "strong": "#eef1fd", "shadow": "rgba(0,0,0,.35)", "lc": "#cdd6f4", "lp": "9%"},
      rosewater: "#f5e0dc", flamingo: "#f2cdcd", pink: "#f5c2e7", mauve: "#cba6f7", red: "#f38ba8", maroon: "#eba0ac", peach: "#fab387", yellow: "#f9e2af", green: "#a6e3a1", teal: "#94e2d5", sky: "#89dceb", sapphire: "#74c7ec", blue: "#89b4fa", lavender: "#b4befe",
      text: "#cdd6f4", subtext1: "#bac2de", subtext0: "#a6adc8", overlay0: "#9399b2", surface1: "#45475a", surface0: "#313244",
      base: "#1e1e2e", mantle: "#181825", crust: "#11111b" },
    saturno: { label: "Saturno", kind: "lilás", dark: true, nv: true, fam: "saturno", acc: "#908ed6", g: {"deep": "#121212", "side": "#161616", "main": "#191919", "surf": "#262626", "input": "#1f1f1f", "text": "#eae7dc", "muted": "#9aa09b", "faint": "#7f8580", "acc": "#908ed6", "ink": "#121212", "strong": "#f4f1e8", "shadow": "rgba(0,0,0,.4)", "lc": "#908ed6", "lp": "13%"},
      rosewater: "#f5e0dc", flamingo: "#f2cdcd", pink: "#f5c2e7", mauve: "#cba6f7", red: "#f38ba8", maroon: "#eba0ac", peach: "#fab387", yellow: "#f9e2af", green: "#a6e3a1", teal: "#94e2d5", sky: "#89dceb", sapphire: "#74c7ec", blue: "#89b4fa", lavender: "#b4befe",
      text: "#eae7dc", subtext1: "#9aa09b", subtext0: "#9aa09b", overlay0: "#7f8580", surface1: "#262626", surface0: "#262626",
      base: "#191919", mantle: "#161616", crust: "#121212" },
    brasa: { label: "Brasa", kind: "marrom quente", dark: true, nv: true, fam: "brasa", acc: "#fda3bd", g: {"deep": "#2b2725", "side": "#312d2b", "main": "#35312e", "surf": "#423c39", "input": "#393431", "text": "#ede5d4", "muted": "#a09890", "faint": "#8c847c", "acc": "#fda3bd", "ink": "#2f2b29", "strong": "#f6efe0", "shadow": "rgba(0,0,0,.28)", "lc": "#fda3bd", "lp": "12%"},
      rosewater: "#f5e0dc", flamingo: "#f2cdcd", pink: "#f5c2e7", mauve: "#cba6f7", red: "#f38ba8", maroon: "#eba0ac", peach: "#fab387", yellow: "#f9e2af", green: "#a6e3a1", teal: "#94e2d5", sky: "#89dceb", sapphire: "#74c7ec", blue: "#89b4fa", lavender: "#b4befe",
      text: "#ede5d4", subtext1: "#a09890", subtext0: "#a09890", overlay0: "#8c847c", surface1: "#423c39", surface0: "#423c39",
      base: "#35312e", mantle: "#312d2b", crust: "#2b2725" },
    // 01-12-2026: temas aprovados por ela: Oceano e Breu (texto >= 12:1, nenhum branco puro)
    oceano: { label: "Oceano", kind: "azul-marinho", dark: true, nv: true, fam: "oceano", acc: "#5fd0e6", g: {"deep": "#0d1626", "side": "#111c30", "main": "#152238", "surf": "#22324d", "input": "#1a2942", "text": "#dbe7f5", "muted": "#8fa5c2", "faint": "#7a90ad", "acc": "#5fd0e6", "ink": "#0b1422", "strong": "#eef5fd", "shadow": "rgba(0,0,0,.4)", "lc": "#5fd0e6", "lp": "12%"},
      rosewater: "#f5e0dc", flamingo: "#f2cdcd", pink: "#f5c2e7", mauve: "#cba6f7", red: "#f38ba8", maroon: "#eba0ac", peach: "#fab387", yellow: "#f9e2af", green: "#a6e3a1", teal: "#94e2d5", sky: "#89dceb", sapphire: "#74c7ec", blue: "#89b4fa", lavender: "#b4befe",
      text: "#dbe7f5", subtext1: "#8fa5c2", subtext0: "#8fa5c2", overlay0: "#7a90ad", surface1: "#2b3d5c", surface0: "#22324d",
      base: "#152238", mantle: "#111c30", crust: "#0d1626" },
    // preto do modo "dark" do keyfla.me (#121212), texto creme e destaque cinza
    breu: { label: "Breu", kind: "preto", dark: true, nv: true, fam: "breu", acc: "#bdbdbd", g: {"deep": "#121212", "side": "#161616", "main": "#1a1a1a", "surf": "#2a2a2a", "input": "#212121", "text": "#eae7dc", "muted": "#9aa09b", "faint": "#80857f", "acc": "#bdbdbd", "ink": "#121212", "strong": "#f4f1e8", "shadow": "rgba(0,0,0,.45)", "lc": "#bdbdbd", "lp": "12%"},
      rosewater: "#f5e0dc", flamingo: "#f2cdcd", pink: "#e0a8c0", mauve: "#a48eaa", red: "#cf8d83", maroon: "#cf8d83", peach: "#c99672", yellow: "#bfa872", green: "#94ad8e", teal: "#86a5af", sky: "#86a5af", sapphire: "#8e94b4", blue: "#8e94b4", lavender: "#8e94b4",
      text: "#eae7dc", subtext1: "#9aa09b", subtext0: "#9aa09b", overlay0: "#80857f", surface1: "#333333", surface0: "#2a2a2a",
      base: "#1a1a1a", mantle: "#161616", crust: "#121212" },
    // 06-12-2026 (beta-ui 21, aprovado por ela): todo cinza, escuro e com contraste baixo (texto 4,6:1) para nao cansar a vista.
    // mono = cor de cargo e etiquetas ADMIN/MOD/BOT tambem cinza; online e alerta tem cor propria (as cores de nome ficam cinza)
    cinza: { label: "Cinza", kind: "cinza", dark: true, nv: true, fam: "cinza", acc: "#797979", mono: true, online: "#64806a", alert: "#7e6a6a", g: {"deep": "#141414", "side": "#161616", "main": "#191919", "surf": "#222222", "input": "#1d1d1d", "text": "#838383", "muted": "#6c6c6c", "faint": "#5e5e5e", "acc": "#797979", "ink": "#141414", "strong": "#8c8c8c", "shadow": "rgba(0,0,0,.3)", "lc": "#797979", "lp": "12%"},
      rosewater: "#848383", flamingo: "#858282", pink: "#868285", mauve: "#85828a", red: "#7e8484", maroon: "#7e8484", peach: "#87827e", yellow: "#858380", green: "#7e8484", teal: "#7e8484", sky: "#7e8486", sapphire: "#7c8487", blue: "#7f838a", lavender: "#828389",
      text: "#838383", subtext1: "#6c6c6c", subtext0: "#6c6c6c", overlay0: "#5e5e5e", surface1: "#222222", surface0: "#222222",
      base: "#191919", mantle: "#161616", crust: "#141414" },
  };
  // temas antigos salvos no perfil viram o novo mais parecido
  const OLD = { mocha: "lobby", latte: "lobby", mix: "lobby", mixDay: "lobby", y2k: "lobby", y2kNight: "lobby", w98: "lobby", w98Night: "lobby", win98: "lobby", heart: "brasa", heartNight: "brasa", carvao: "saturno", musgo: "lobby", neblina: "lobby", ambar: "brasa" };
  const DEF = "brasa"; // tema padrao (01-12-2026, escolha dela); quem salvou outro tema continua com o seu
  const pick = (f) => (P[f] ? f : OLD[f] || DEF);
  const ACCENTS = ["rosewater", "flamingo", "pink", "mauve", "red", "maroon", "peach", "yellow", "green", "teal", "sky", "sapphire", "blue", "lavender"];
  const NAMES = { rosewater: "Rosewater", flamingo: "Flamingo", pink: "Pink", mauve: "Mauve", red: "Red", maroon: "Maroon", peach: "Peach",
    yellow: "Yellow", green: "Green", teal: "Teal", sky: "Sky", sapphire: "Sapphire", blue: "Blue", lavender: "Lavender" };

  let current = { flavor: DEF, accent: "mauve" };

  // texto escuro ou branco, o que tiver mais contraste em cima da cor
  const lum = (hex) => {
    const v = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2];
  };
  const contrast = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
  function ink(bg) {
    if (!/^#[0-9a-f]{6}$/i.test(bg || "")) return "#11111b";
    return contrast(bg, "#11111b") >= contrast(bg, "#ffffff") ? "#11111b" : "#ffffff";
  }

  // cores que cada um pode trocar livremente (por cima do sabor escolhido)
  const CUSTOM = [
    ["bg0", "Fundo do app"], ["bg1", "Barras laterais"], ["bg2", "Área do chat"], ["bg3", "Botões e campos"],
    ["text", "Texto"], ["muted", "Texto secundário"], ["accent", "Destaque"], ["link", "Links"],
    ["green", "Online / falando"], ["red", "Alertas"],
    // so no tema Anos 2000
  ];
  // nomes mais claros no tema Anos 2000 (onde cada cor aparece)
  const isHex = (v) => /^#[0-9a-f]{6}$/i.test(v || "");
  // mistura duas cores (k = quanto da segunda)
  const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const mix = (a, b, k) => "#" + rgb(a).map((v, i) => Math.round(v + (rgb(b)[i] - v) * k).toString(16).padStart(2, "0")).join("");

  // cores do sabor + destaque, antes da personalizacao
  function base(t) {
    const c = P[pick(t?.flavor)];
    return { bg0: c.crust, bg1: c.mantle, bg2: c.base, bg3: c.surface0, text: c.text, muted: c.subtext0,
      accent: t?.accent && t.accent !== "tema" && c[t.accent] ? c[t.accent] : c.acc, link: c.blue, green: c.online || c.green, red: c.alert || c.red, faint: c.overlay0, line2: c.surface1, discord: c.blue, title: c.acc, win: c.mantle };
  }

  function apply(t) {
    const custom = {};
    for (const [k] of CUSTOM) if (isHex(t?.custom?.[k])) custom[k] = t.custom[k];
    current = {
      flavor: pick(t?.flavor),
      accent: ACCENTS.includes(t?.accent) ? t.accent : "tema",
      custom,
    };
    const v = { ...base(current), ...custom };
    const vars = {
      "--bg0": v.bg0, "--bg1": v.bg1, "--bg2": v.bg2, "--bg3": v.bg3, "--line": v.bg3, "--line2": v.line2,
      "--text": v.text, "--muted": v.muted, "--faint": custom.muted ? v.muted : `color-mix(in srgb, ${v.muted} 80%, ${v.bg1})`,
      "--accent": v.accent, "--accent-ink": ink(v.accent), "--on-color": ink(v.accent), "--on-green": ink(v.green),
      "--green": v.green, "--red": v.red, "--discord": v.discord, "--link": v.link,
    };
    const root = document.documentElement;
    // troca de tema: as cores mudam suaves (so por um instante, para nao pesar)
    if (root.dataset.themeReady) { root.classList.add("theme-anim"); clearTimeout(apply.t); apply.t = setTimeout(() => root.classList.remove("theme-anim"), 450); }
    root.dataset.themeReady = "1";
    for (const [k, val] of Object.entries(vars)) root.style.setProperty(k, val);
    // cores extras do Anos 2000: so existem quando a pessoa escolhe
    // tema com visual proprio (o 98 tem janelas em relevo): style.css, bloco "TEMA 98"
    if (P[current.flavor]?.skin) root.dataset.skin = P[current.flavor].skin; else delete root.dataset.skin;
    delete root.dataset.tone;
    // tema todo cinza (Cinza): style.css bloco "BETA-UI 21" apaga etiquetas; app.js nameColor apaga a cor de cargo
    if (P[current.flavor]?.mono) root.dataset.mono = "1"; else delete root.dataset.mono;
    // layout novo: as cores do tema vao para as variaveis --g-* (style.css, bloco "LAYOUT NOVO")
    // cores do tema no layout novo; o que a pessoa personalizou passa por cima
    const g = { ...P[current.flavor].g };
    if (custom.bg0) g.deep = custom.bg0;
    if (custom.bg1) g.side = custom.bg1;
    if (custom.bg2) { g.main = custom.bg2; g.input = mix(custom.bg2, "#ffffff", 0.04); }
    if (custom.bg3) g.surf = custom.bg3;
    if (custom.text) { g.text = custom.text; g.strong = custom.text; }
    if (custom.muted) { g.muted = custom.muted; g.faint = custom.muted; }
    if (v.accent !== P[current.flavor].acc) { g.acc = v.accent; g.ink = ink(v.accent); g.lc = v.accent; }
    for (const [k, val] of Object.entries(g)) root.style.setProperty("--g-" + k, val);
    root.dataset.layout = "g";
    root.style.colorScheme = lum(v.bg2) < 0.4 ? "dark" : "light";
    return current;
  }

  // codigo para compartilhar o tema (texto curto)
  const exportCode = (t) => "LOBBY-TEMA:" + btoa(JSON.stringify({ f: t.flavor, a: t.accent, c: t.custom || {} }));
  function importCode(code) {
    const m = /LOBBY-TEMA:([A-Za-z0-9+/=]+)/.exec(String(code || ""));
    if (!m) return null;
    try {
      const j = JSON.parse(atob(m[1]));
      const custom = {};
      for (const [k] of CUSTOM) if (isHex(j.c?.[k])) custom[k] = j.c[k];
      return { flavor: pick(j.f), accent: ACCENTS.includes(j.a) ? j.a : "tema", custom };
    } catch { return null; }
  }

  // cor de usuario: nome de cor do Catppuccin vira a versao do sabor atual
  function color(name) {
    if (!name) return P[current.flavor].mauve;
    return P[current.flavor][name] || name;
  }

  // tema todo cinza (beta-ui 21): a cor de nome vira cinza no brilho do texto, com so um fio da cor original.
  // Fica aqui (e nao no app.js) para o Inicio e a pagina do servidor pintarem o nome igual (beta-ui 22)
  function mono(c) {
    if (!isHex(c)) return c;
    const v = rgb(c);
    const y = 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2], g = Math.min(122, Math.max(100, y));
    return "#" + v.map((x) => Math.max(0, Math.min(255, Math.round(g + (x - y) * 0.06))).toString(16).padStart(2, "0")).join("");
  }
  // cor de nome no tema atual (no Cinza, apagada)
  const nick = (c) => (P[current.flavor]?.mono ? mono(c) : c);

  window.LobbyTheme = { P, ACCENTS, NAMES, CUSTOM, base, apply, color, ink, mono, nick, exportCode, importCode, get current() { return current; } };
})();
