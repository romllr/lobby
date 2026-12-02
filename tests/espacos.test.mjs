// Espacamento e alinhamento (02-12-2026, pedido dela: "sempre deixar tudo alinhado, fazendo sentido com o resto do app").
// Abre as telas e janelas do Lobby no navegador (servidor local, dados temporarios, mudo) e mede, em cada uma:
//  - campos (input, textarea, select): texto nunca colado na borda (respiro de 8 px ou mais; textarea tambem em cima);
//  - espaco entre blocos vizinhos (um embaixo do outro ou lado a lado) sempre em multiplos de 4 px;
//  - bordas esquerdas quase alinhadas (1 a 6 px de diferenca entre irmaos de uma pilha) = desalinhado;
//  - icone grudado no texto dentro de botao/link (menos de 4 px);
//  - nada saindo para fora da tela.
// SHOTS=<pasta> salva as telas. AUDIT=1 lista tudo sem falhar.  Rodar: node tests/espacos.test.mjs
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const PW = process.env.PLAYWRIGHT_PATH || path.join(os.homedir(), "motion-studio/node_modules/playwright/index.js");
const pwMod = await import(pathToFileURL(PW).href);
const { chromium } = pwMod.default ?? pwMod;
const SHOTS = process.env.SHOTS || "";
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lobby-espacos-"));
const PORT = 3099;
fs.writeFileSync(path.join(tmp, "config.json"), JSON.stringify({ nomeDoServidor: "Lobby", senha: "teste", porta: PORT }, null, 2));
const { startServer } = await import(pathToFileURL(path.join(ROOT, "server.js")).href);
await startServer({ configPath: path.join(tmp, "config.json"), dataDir: path.join(tmp, "data"), log: () => {} });

// roda dentro da pagina: devolve a lista de problemas da area "raiz"
function auditar(rootSel) {
  const roots = [...document.querySelectorAll(rootSel)].filter((r) => r.getClientRects().length);
  const out = [];
  const vis = (e) => { if (!e.getClientRects().length) return false; const st = getComputedStyle(e); return st.visibility !== "hidden" && st.display !== "contents" && Number(st.opacity) > 0.05; };
  const nome = (e) => { let s = e.tagName.toLowerCase(); if (e.id) s += "#" + e.id; else if (e.classList.length) s += "." + [...e.classList].slice(0, 2).join("."); const p = e.parentElement; return (p && p !== document.body ? (p.id ? "#" + p.id : p.classList[0] ? "." + p.classList[0] : p.tagName.toLowerCase()) + " > " : "") + s; };
  const fora = (e) => { const st = getComputedStyle(e); return st.position === "absolute" || st.position === "fixed" || st.float !== "none"; };
  const off = (v) => { const r = Math.round(v * 2) / 2; return r > 2 && Math.abs(r - Math.round(r / 4) * 4) > 0.6; };
  for (const root of roots) {
    const todos = [root, ...root.querySelectorAll("*")].filter(vis);
    for (const e of todos) {
      const st = getComputedStyle(e);
      // campos
      if (/^(INPUT|TEXTAREA|SELECT)$/.test(e.tagName) && !/^(checkbox|radio|range|color|file|hidden)$/.test(e.type) && e.getBoundingClientRect().width > 40) {
        if (parseFloat(st.paddingLeft) + parseFloat(st.borderLeftWidth) < 8 && st.backgroundColor !== "rgba(0, 0, 0, 0)") out.push(`campo sem respiro a esquerda (${st.paddingLeft}): ${nome(e)}`);
        if (e.tagName === "TEXTAREA" && parseFloat(st.paddingTop) < 6 && st.backgroundColor !== "rgba(0, 0, 0, 0)") out.push(`textarea sem respiro em cima (${st.paddingTop}): ${nome(e)}`);
      }
      // icone grudado no texto
      if (/^(BUTTON|A|LABEL)$/.test(e.tagName)) {
        const i = e.querySelector(":scope > i[class*='ph']");
        const txt = [...e.childNodes].find((n) => n.nodeType === 3 && n.textContent.trim());
        if (i && txt && vis(i)) {
          const r = document.createRange(); r.selectNodeContents(txt); const tr = r.getBoundingClientRect(), ir = i.getBoundingClientRect();
          const d = tr.left >= ir.right ? tr.left - ir.right : ir.left - tr.right;
          if (d < 4 && Math.abs(tr.top - ir.top) < 20) out.push(`icone grudado no texto (${d.toFixed(1)} px): ${nome(e)} "${txt.textContent.trim().slice(0, 24)}"`);
        }
      }
      // pilhas de irmaos
      const kids = [...e.children].filter((k) => vis(k) && !fora(k) && k.getBoundingClientRect().height > 0);
      if (kids.length < 2 || /^(P|SPAN|B|SMALL|LABEL|H1|H2|H3|BUTTON|A|LI|UL|OL|SUMMARY)$/.test(e.tagName) && st.display.includes("inline")) continue;
      const flex = st.display.includes("flex") || st.display.includes("grid");
      const dir = flex && st.display.includes("flex") ? (st.flexDirection.startsWith("column") ? "v" : "h") : "v";
      const rs = kids.map((k) => k.getBoundingClientRect());
      const solto = /space-|center/.test(st.justifyContent) || kids.some((k) => { const ks = getComputedStyle(k); return ks.marginLeft === "auto" || ks.marginRight === "auto" || k.classList.contains("spacer") || ks.flexGrow !== "0"; });
      for (let n = 1; n < kids.length; n++) {
        const a = rs[n - 1], b = rs[n];
        if (dir === "v" && b.top >= a.bottom - 0.5 && Math.abs(b.left - a.left) < 200) {
          const g = b.top - a.bottom;
          if (!(dir === "v" && /space-/.test(st.justifyContent)) && off(g)) out.push(`espaco fora da grade (${g.toFixed(1)} px) entre ${nome(kids[n - 1])} e ${nome(kids[n])}`);
          const dl = Math.abs(b.left - a.left);
          if (dl >= 1 && dl <= 6 && Math.abs(b.width - a.width) > 0.5 === false) out.push(`desalinhado (${dl.toFixed(1)} px) a esquerda: ${nome(kids[n - 1])} / ${nome(kids[n])}`);
        }
        if (dir === "h" && b.left >= a.right - 0.5 && Math.abs(b.top - a.top) < 40) {
          const g = b.left - a.right;
          if (flex && !solto && g < 64 && off(g)) out.push(`espaco fora da grade (${g.toFixed(1)} px) lado a lado: ${nome(kids[n - 1])} | ${nome(kids[n])}`);
        }
      }
    }
    // configuracoes: titulo da tela nao se repete logo abaixo; barra de salvar no pe
    if (root.matches(".settings")) {
      const tt = root.querySelector(".set-title")?.textContent.trim().toLowerCase();
      const pane = [...root.querySelectorAll(".pane")].find((p) => !p.hidden);
      if (pane && tt) for (const h of pane.querySelectorAll(".sg-h, .ap-head h3, summary, .pf-h, .sv-h")) {
        const t = [...h.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join("").trim().toLowerCase();
        if (vis(h) && t && t === tt) out.push(`titulo repetido logo abaixo do titulo da tela: "${t}"`);
      }
      const bar = root.querySelector("footer.set-save");
      if (bar && vis(bar) && Number(getComputedStyle(bar).opacity) > 0.5) { const fb = root.getBoundingClientRect().bottom - bar.getBoundingClientRect().bottom; if (fb > 40) out.push(`barra de salvar solta no meio (${Math.round(fb)} px acima do pe)`); }
    }
    const rr = root.getBoundingClientRect();
    if (rr.right > innerWidth + 1 || rr.left < -1) out.push(`sai da tela: ${nome(root)}`);
  }
  return [...new Set(out)];
}

let fails = 0;
const AUDIT = !!process.env.AUDIT;
const relatorio = [];
const browser = await chromium.launch({ args: ["--mute-audio"] });
async function login(name, chave, vp = { width: 1440, height: 900 }) {
  const p = await (await browser.newContext({ viewport: vp, reducedMotion: "reduce" })).newPage();
  p.errs = [];
  p.on("pageerror", (e) => p.errs.push(e.message));
  await p.goto(`http://localhost:${PORT}`);
  await p.evaluate((k) => { localStorage.setItem("perfil", JSON.stringify({ chave: k, cor: "mauve" })); localStorage.setItem("lobbySeenNotes", "99"); }, chave);
  await p.goto(`http://localhost:${PORT}`);
  await p.waitForSelector("#login:not([hidden]) #nameInput", { state: "visible" });
  await p.waitForSelector("#boot", { state: "detached", timeout: 5000 }).catch(() => {});
  if (name === "Ro") await checa(p, "entrada", "#login .login-card");
  await p.fill("#nameInput", name);
  await p.fill("#passInput", "teste");
  await p.click("#loginForm button[type=submit]");
  await p.waitForSelector("#app:not([hidden])", { timeout: 15000 });
  await p.waitForFunction(() => typeof S !== "undefined" && S.me?.uid);
  await p.waitForTimeout(400);
  await p.evaluate(() => document.querySelectorAll("dialog[open]").forEach((d) => d.close()));
  return p;
}
async function checa(p, nomeTela, sel) {
  await p.evaluate(() => document.fonts.ready);
  await p.waitForTimeout(350);
  const r = await p.evaluate(auditar, sel);
  if (SHOTS) await p.screenshot({ path: path.join(SHOTS, nomeTela.replace(/[^\w ()+-]+/g, "_") + ".png") });
  relatorio.push([nomeTela, r]);
  if (AUDIT) { console.log(`\n== ${nomeTela}: ${r.length}`); r.forEach((x) => console.log("   " + x)); }
  else { if (r.length) { fails++; console.log(`  FALHA ${nomeTela}:\n     ` + r.join("\n     ")); } else console.log(`  ok   ${nomeTela}`); }
}
const fecha = (p) => p.evaluate(() => { document.querySelectorAll("dialog[open]").forEach((d) => d.close()); document.querySelectorAll(".ucard, .ctx-menu, .srv-menu, .lui-back").forEach((e) => e.remove()); });
try {
  const ro = await login("Ro", "chave-ro-espacos-00000000000001");
  const bia = await login("Bia", "chave-bia-espacos-0000000000002");
  await bia.evaluate(() => new Promise((ok) => S.socket.emit("profile", { color: "peach", perfil: { bio: "Viciada em Stardew e café gelado.", sub: "lvl 30 em procrastinação" } }, ok)));
  const txt = await ro.evaluate(() => S.channels.find((c) => c.type === "text").id);
  for (const [w, t] of [[bia, "oi gente!! alguém on hoje?"], [ro, "eu! bora jogar mais tarde"], [bia, "bora, 21h? **fechado**"]]) { await w.evaluate(([id, t]) => { openChannel(id); S.socket.emit("message", { channelId: id, text: t }); }, [txt, t]); await ro.waitForTimeout(150); }
  await ro.evaluate((id) => openChannel(id), txt);
  await checa(ro, "canal", "#app");
  await ro.click("#serverMenuBtn"); await checa(ro, "menu do servidor", ".srv-menu"); await fecha(ro);
  await ro.evaluate(() => openSettings());
  await checa(ro, "configuracoes: perfil", "#settings");
  await ro.evaluate(() => { const m = document.querySelector("#settings .set-main"); m.scrollTop = m.scrollHeight; });
  await checa(ro, "configuracoes: perfil (embaixo)", "#settings");
  for (const pane of ["tema", "voz", "atalhos", "avisos"]) {
    await ro.evaluate((n) => showPane(n), pane);
    await checa(ro, "configuracoes: " + pane, "#settings");
  }
  await ro.evaluate(() => showPane("perfil"));
  await ro.fill("#setName", "Ro2");
  await ro.waitForTimeout(300);
  await checa(ro, "configuracoes: barra de salvar", "#settings footer.set-save");
  await ro.click("#setUndo");
  await ro.evaluate(() => { openFeedback(); });
  await checa(ro, "janela enviar feedback", ".lui-box");
  await fecha(ro);
  await ro.evaluate(() => { LobbyUI.confirm("Tem certeza que quer sair do servidor?", { title: "Sair do servidor", ok: "Sair", danger: true }); });
  await checa(ro, "janela confirmar", ".lui-box"); await fecha(ro);
  await ro.evaluate(() => { LobbyUI.prompt("Nome da categoria:", "", { title: "Criar categoria" }); });
  await checa(ro, "janela com campo", ".lui-box"); await fecha(ro);
  await ro.evaluate(() => openServerSettings());
  await ro.evaluate(() => showServerPane("geral"));
  await checa(ro, "servidor: visao geral", "#serverSettings");
  for (const pane of ["cargos", "bans", "feedback"]) { await ro.evaluate((n) => showServerPane(n), pane); await checa(ro, "servidor: " + pane, "#serverSettings"); }
  await fecha(ro);
  await ro.evaluate(() => document.querySelector("#newChannel")?.showModal()); await checa(ro, "criar canal", "#newChannel"); await fecha(ro);
  await ro.evaluate(() => openPatchNotes(true)); await checa(ro, "novidades", "#patchDialog"); await fecha(ro);
  await ro.evaluate(() => openSwitcher()); await checa(ro, "ctrl+k", "dialog[open]"); await fecha(ro);
  await ro.locator(".members .member, #members .member, .mem-row").filter({ hasText: "Bia" }).first().click();
  await ro.waitForSelector(".ucard.lbc", { timeout: 4000 });
  await checa(ro, "card de perfil", ".ucard.lbc"); await fecha(ro);
  ok: { const n = [ro, bia].flatMap((p) => p.errs); if (n.length) { fails++; console.log("  FALHA erros na pagina: " + n.join(" | ")); } }
} catch (e) { console.log("ERRO", e.stack); fails++; }
await browser.close();
const total = relatorio.reduce((n, [, r]) => n + r.length, 0);
console.log(AUDIT ? `\n${total} problema(s) em ${relatorio.length} telas` : fails ? `\n${fails} FALHA(S)` : "\nTudo ok");
process.exit(!AUDIT && fails ? 1 : 0);
