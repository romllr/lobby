// Paleta Catppuccin (catppuccin.com/palette), o sabor "Anos 2000" (visual em skin-y2k.css) e aplicacao do tema escolhido.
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
    carvao: { label: "Carvão", kind: "preto e rosa", dark: true, nv: true, fam: "carvao", acc: "#fda3bd", g: {"deep": "#121212", "side": "#161616", "main": "#191919", "surf": "#262626", "input": "#1f1f1f", "text": "#eae7dc", "muted": "#9aa09b", "faint": "#7f8580", "acc": "#fda3bd", "ink": "#222728", "strong": "#f4f1e8", "shadow": "rgba(0,0,0,.4)", "lc": "#fda3bd", "lp": "11%"},
      rosewater: "#f5e0dc", flamingo: "#f2cdcd", pink: "#f5c2e7", mauve: "#cba6f7", red: "#f38ba8", maroon: "#eba0ac", peach: "#fab387", yellow: "#f9e2af", green: "#a6e3a1", teal: "#94e2d5", sky: "#89dceb", sapphire: "#74c7ec", blue: "#89b4fa", lavender: "#b4befe",
      text: "#eae7dc", subtext1: "#9aa09b", subtext0: "#9aa09b", overlay0: "#7f8580", surface1: "#262626", surface0: "#262626",
      base: "#191919", mantle: "#161616", crust: "#121212" },
    musgo: { label: "Musgo", kind: "verde-oliva", dark: true, nv: true, fam: "musgo", acc: "#a9b98a", g: {"deep": "#1a1c18", "side": "#1f221d", "main": "#232621", "surf": "#333730", "input": "#2a2d27", "text": "#ebe7da", "muted": "#9ea397", "faint": "#848a7d", "acc": "#a9b98a", "ink": "#1a1c18", "strong": "#f4f1e6", "shadow": "rgba(0,0,0,.35)", "lc": "#a9b98a", "lp": "12%"},
      rosewater: "#f5e0dc", flamingo: "#f2cdcd", pink: "#f5c2e7", mauve: "#cba6f7", red: "#f38ba8", maroon: "#eba0ac", peach: "#fab387", yellow: "#f9e2af", green: "#a6e3a1", teal: "#94e2d5", sky: "#89dceb", sapphire: "#74c7ec", blue: "#89b4fa", lavender: "#b4befe",
      text: "#ebe7da", subtext1: "#9ea397", subtext0: "#9ea397", overlay0: "#848a7d", surface1: "#333730", surface0: "#333730",
      base: "#232621", mantle: "#1f221d", crust: "#1a1c18" },
    neblina: { label: "Neblina", kind: "azul-ardósia", dark: true, nv: true, fam: "neblina", acc: "#8fb3bc", g: {"deep": "#161a1c", "side": "#1b2022", "main": "#1f2427", "surf": "#2f363a", "input": "#252b2e", "text": "#e6e6e0", "muted": "#9aa3a6", "faint": "#7f898d", "acc": "#8fb3bc", "ink": "#161a1c", "strong": "#f1f1ec", "shadow": "rgba(0,0,0,.38)", "lc": "#8fb3bc", "lp": "12%"},
      rosewater: "#f5e0dc", flamingo: "#f2cdcd", pink: "#f5c2e7", mauve: "#cba6f7", red: "#f38ba8", maroon: "#eba0ac", peach: "#fab387", yellow: "#f9e2af", green: "#a6e3a1", teal: "#94e2d5", sky: "#89dceb", sapphire: "#74c7ec", blue: "#89b4fa", lavender: "#b4befe",
      text: "#e6e6e0", subtext1: "#9aa3a6", subtext0: "#9aa3a6", overlay0: "#7f898d", surface1: "#2f363a", surface0: "#2f363a",
      base: "#1f2427", mantle: "#1b2022", crust: "#161a1c" },
    ambar: { label: "Âmbar", kind: "café e pêssego", dark: true, nv: true, fam: "ambar", acc: "#e0a476", g: {"deep": "#1c1714", "side": "#221c18", "main": "#27201c", "surf": "#3a302a", "input": "#2e2621", "text": "#efe4d2", "muted": "#a8998a", "faint": "#8d7f72", "acc": "#e0a476", "ink": "#1c1714", "strong": "#f8eedd", "shadow": "rgba(0,0,0,.35)", "lc": "#e0a476", "lp": "12%"},
      rosewater: "#f5e0dc", flamingo: "#f2cdcd", pink: "#f5c2e7", mauve: "#cba6f7", red: "#f38ba8", maroon: "#eba0ac", peach: "#fab387", yellow: "#f9e2af", green: "#a6e3a1", teal: "#94e2d5", sky: "#89dceb", sapphire: "#74c7ec", blue: "#89b4fa", lavender: "#b4befe",
      text: "#efe4d2", subtext1: "#a8998a", subtext0: "#a8998a", overlay0: "#8d7f72", surface1: "#3a302a", surface0: "#3a302a",
      base: "#27201c", mantle: "#221c18", crust: "#1c1714" },
  };
  // temas antigos salvos no perfil viram o novo mais parecido
  const OLD = { mocha: "lobby", latte: "lobby", mix: "lobby", mixDay: "lobby", y2k: "neblina", y2kNight: "neblina", w98: "carvao", w98Night: "carvao", heart: "brasa", heartNight: "brasa" };
  const DEF = "lobby";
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
    ["title", "Barras de título", "y2k"], ["win", "Janelinhas e popups", "y2k"],
  ];
  // nomes mais claros no tema Anos 2000 (onde cada cor aparece)
  const LABELS_HEART = { bg0: "Fundo da área de trabalho", bg1: "Molduras das janelas", bg2: "Dentro das janelas", bg3: "Botões e campos", accent: "Destaque (botão OK)" };
  const LABELS_PIXEL = { bg0: "Céu do fundo", bg1: "Painéis", bg2: "Fundo do chat", bg3: "Botões e campos", accent: "Destaque" };
  const LABELS_W98 = { bg0: "Área de trabalho", bg1: "Janelas", bg2: "Fundo do chat e dos campos", bg3: "Botões", accent: "Barras de título e seleção" };
  const LABELS_Y2K = { bg0: "Céu do fundo", bg1: "Fundo das janelas laterais", bg2: "Fundo da janela do chat", bg3: "Botões e campos", accent: "Destaque (botões de gel)" };
  const LABELS_DUO = { bg0: "Fundo (cor 1)", bg1: "Painéis laterais", bg2: "Painel do chat", bg3: "Botões e campos", accent: "Tinta (cor 2): texto, bordas e barras" };
  const isHex = (v) => /^#[0-9a-f]{6}$/i.test(v || "");
  // mistura duas cores (k = quanto da segunda)
  const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const mix = (a, b, k) => "#" + rgb(a).map((v, i) => Math.round(v + (rgb(b)[i] - v) * k).toString(16).padStart(2, "0")).join("");

  // cores do sabor + destaque, antes da personalizacao
  function base(t) {
    const c = P[pick(t?.flavor)];
    return { bg0: c.crust, bg1: c.mantle, bg2: c.base, bg3: c.surface0, text: c.text, muted: c.subtext0,
      accent: t?.accent && t.accent !== "tema" && c[t.accent] ? c[t.accent] : c.acc, link: c.blue, green: c.green, red: c.red, faint: c.overlay0, line2: c.surface1, discord: c.blue, title: c.acc, win: c.mantle };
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
    if (custom.title) { root.style.setProperty("--y-title-c", custom.title); root.style.setProperty("--y-title-ink", ink(custom.title)); }
    else { root.style.removeProperty("--y-title-c"); root.style.removeProperty("--y-title-ink"); }
    if (custom.win) { root.style.setProperty("--y-win-c", custom.win); root.style.setProperty("--y-win-ink", ink(custom.win)); }
    else { root.style.removeProperty("--y-win-c"); root.style.removeProperty("--y-win-ink"); }
    delete root.dataset.skin;
    delete root.dataset.tone;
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

  window.LobbyTheme = { P, ACCENTS, NAMES, CUSTOM, LABELS_Y2K, LABELS_W98, LABELS_PIXEL, LABELS_HEART, LABELS_DUO, base, apply, color, ink, exportCode, importCode, get current() { return current; } };
})();
