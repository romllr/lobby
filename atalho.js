// Gera o "atalho para o navegador": um .html que acha o servidor pelo codigo (o link muda a cada vez que liga).
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

export function atalhoHtml(codigo, nome) {
  const code = String(codigo || "").toLowerCase().replace(/[^a-z0-9-]/g, "");
  const name = esc(nome || "Lobby");
  return `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${name} · Lobby</title>
<style>
  :root { --bg0:#11111b; --bg1:#181825; --line:#313244; --text:#cdd6f4; --muted:#a6adc8; --accent:#cba6f7; --pink:#f5c2e7; --peach:#fab387; --red:#f38ba8; }
  * { box-sizing: border-box; }
  html, body { margin: 0; height: 100%; background: var(--bg0); color: var(--text); font: 15px/1.5 "Segoe UI", system-ui, sans-serif; }
  body { display: grid; place-items: center; padding: 16px; }
  .card { width: min(440px, 100%); background: var(--bg1); border: 1px solid var(--line); border-radius: 18px; padding: 28px; text-align: center; }
  pre { margin: 0 auto 18px; font: 13px/1.05 Consolas, ui-monospace, monospace; color: var(--accent); min-height: 9.5em; white-space: pre; }
  h1 { margin: 0 0 4px; font-size: 24px; }
  p { margin: 0; color: var(--muted); }
  .code { margin-top: 10px; font: 600 13px Consolas, monospace; color: var(--muted); }
  button { margin-top: 18px; border: 0; border-radius: 10px; padding: 10px 18px; background: var(--accent); color: #11111b; font: 600 14px inherit; cursor: pointer; }
  .err { color: var(--red); }
</style>
</head>
<body>
<div class="card">
  <pre id="art"></pre>
  <h1>${name}</h1>
  <p id="msg">Procurando o servidor...</p>
  <div class="code">código ${esc(code)}</div>
  <button id="again" hidden>Tentar de novo</button>
</div>
<script>
const CODE = ${JSON.stringify(code)};
const TOPIC = "https://ntfy.sh/lobby-" + CODE.replace(/-/g, "");
const art = document.getElementById("art"), msg = document.getElementById("msg"), again = document.getElementById("again");
// orbe ASCII pulsando enquanto procura
const RAMP = " .:-=+*#%@";
let t = 0;
setInterval(() => {
  t += 0.08;
  let out = "";
  for (let y = -4; y <= 4; y++) {
    for (let x = -12; x <= 12; x++) {
      const d = Math.hypot(x * 0.5, y) / 4.2;
      const v = d > 1 ? 0 : Math.max(0, Math.cos(d * 3 - t * 2) * 0.5 + 0.5) * (1 - d * 0.6);
      out += RAMP[Math.min(RAMP.length - 1, Math.floor(v * RAMP.length))];
    }
    out += "\\n";
  }
  art.textContent = out;
}, 60);

async function find() {
  again.hidden = true;
  msg.className = "";
  msg.textContent = "Procurando o servidor...";
  try {
    const r = await fetch(TOPIC + "/json?poll=1&since=all");
    let latest = null;
    for (const line of (await r.text()).split("\\n")) {
      try { const ev = JSON.parse(line); if (ev.event === "message") latest = ev.message; } catch {}
    }
    if (!latest || !/^https:\\/\\/[a-z0-9-]+\\.trycloudflare\\.com$/.test(latest)) throw new Error("off");
    for (let i = 0; i < 4; i++) {
      try {
        const c = await (await fetch(latest + "/auth/config")).json();
        if (c.codigo === CODE) { msg.textContent = "Achei! Abrindo..."; location.href = latest; return; }
      } catch {}
      await new Promise((ok) => setTimeout(ok, 2500));
    }
    throw new Error("off");
  } catch {
    msg.className = "err";
    msg.textContent = "O servidor está desligado agora. Assim que o dono ligar, esta página entra sozinha.";
    again.hidden = false;
    setTimeout(find, 15000);
  }
}
again.onclick = find;
find();
</script>
</body>
</html>`;
}
