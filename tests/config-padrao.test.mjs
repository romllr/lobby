// Configuracoes com um padrao so (beta-ui item 3, C pagina corrida sem indice), no navegador (servidor local, dados temporarios):
//  - toda aba: titulo + 1 linha de subtitulo; secoes com titulo serifado; conteudo com ate 720px
//  - toda opcao e uma linha de 64px (nome a esquerda, controle a direita); campos/selects 280x40, botoes 40, toggles 44x24
//  - Atalhos agrupados (Geral / Voz / Navegacao); Voz: Gravar 8 segundos numa linha com dois botoes
//  - nada sai para os lados; sem erros
// SHOTS=<pasta> salva as telas.  Rodar: node tests/config-padrao.test.mjs
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const PW = process.env.PLAYWRIGHT_PATH || path.join(os.homedir(), "motion-studio/node_modules/playwright/index.js");
const pwMod = await import(pathToFileURL(PW).href);
const { chromium } = pwMod.default ?? pwMod;
const SHOTS = process.env.SHOTS || "";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lobby-config-"));
const PORT = 3089;
fs.writeFileSync(path.join(tmp, "config.json"), JSON.stringify({ nomeDoServidor: "Lobby", senha: "teste", porta: PORT }, null, 2));
const { startServer } = await import(pathToFileURL(path.join(ROOT, "server.js")).href);
const srv = await startServer({ configPath: path.join(tmp, "config.json"), dataDir: path.join(tmp, "data"), log: () => {} });

let fails = 0;
const ok = (cond, msg) => { console.log((cond ? "  ok   " : "  FALHA ") + msg); if (!cond) fails++; };
const browser = await chromium.launch({ args: ["--mute-audio", "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"] });
try {
  const p = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" })).newPage();
  p.errs = [];
  p.on("pageerror", (e) => p.errs.push(e.message));
  await p.goto(`http://localhost:${PORT}`);
  await p.evaluate(() => { localStorage.setItem("perfil", JSON.stringify({ chave: "chave-ro-config-00000000000001" })); localStorage.setItem("lobbySeenNotes", "99"); });
  await p.goto(`http://localhost:${PORT}`);
  await p.waitForSelector("#login:not([hidden]) #nameInput", { state: "visible" });
  await p.fill("#nameInput", "Ro");
  await p.fill("#passInput", "teste");
  await p.click("#loginForm button[type=submit]");
  await p.waitForSelector("#app:not([hidden])", { timeout: 15000 });
  await p.waitForFunction(() => typeof S !== "undefined" && S.me?.uid);
  await p.evaluate(() => document.querySelectorAll("dialog[open]").forEach((d) => d.close()));
  await p.evaluate(() => openSettings());
  for (const pane of ["perfil", "tema", "voz", "atalhos", "avisos"]) {
    await p.evaluate((n) => showPane(n), pane);
    await p.waitForTimeout(500);
    const r = await p.evaluate(() => {
      const root = document.querySelector("#settings");
      const pn = [...root.querySelectorAll(".pane")].find((x) => !x.hidden);
      const vis = (e) => e && e.offsetParent !== null && e.getBoundingClientRect().height > 0;
      const form = pn.querySelector(".pf-form") || pn;
      const rows = [...pn.querySelectorAll(".sg-row, .kb-row")].filter(vis);
      const short = rows.filter((x) => x.getBoundingClientRect().height < 63.5).map((x) => (x.querySelector(".sg-l b, .kb-name")?.textContent || x.className).trim().slice(0, 30));
      const ctl = [...pn.querySelectorAll(".sg-c select, .sg-row > .sg-c > .text-in")].filter(vis).map((x) => [Math.round(x.getBoundingClientRect().width), Math.round(x.getBoundingClientRect().height)]);
      const btns = [...pn.querySelectorAll(".sg .btn, .ap-sec .btn")].filter(vis).map((x) => Math.round(x.getBoundingClientRect().height));
      const tg = [...pn.querySelectorAll("input.sw")].filter(vis).map((x) => `${Math.round(x.getBoundingClientRect().width)}x${Math.round(x.getBoundingClientRect().height)}`);
      const heads = [...pn.querySelectorAll(".sg-h:not(.sg-hx), .sg-hx h3, .ap-head h3")].filter(vis);
      return { sub: root.querySelector("#setSub").textContent.trim(), title: root.querySelector("#setTitle").textContent.trim(), formW: Math.round(form.getBoundingClientRect().width),
        short, ctl, btns, tg, heads: heads.map((h) => h.childNodes[0]?.textContent?.trim() || h.textContent.trim()), headFonts: heads.map((h) => getComputedStyle(h).fontFamily.includes("Serif")),
        cards: [...pn.querySelectorAll(".sg")].filter((x) => getComputedStyle(x).backgroundColor !== "rgba(0, 0, 0, 0)").length,
        overflow: root.querySelector(".set-main").scrollWidth > root.querySelector(".set-main").clientWidth + 1 };
    });
    ok(r.sub.length > 10, `${r.title}: subtitulo "${r.sub.slice(0, 50)}"`);
    ok(r.formW <= 720, `${r.title}: conteudo com ate 720px (${r.formW})`);
    ok(r.heads.length >= 1 && r.headFonts.every(Boolean), `${r.title}: secoes com titulo serifado (${r.heads.join(" / ")})`);
    ok(r.cards === 0, `${r.title}: sem cartoes (pagina corrida)`);
    ok(!r.short.length, `${r.title}: toda linha com 64px ou mais` + (r.short.length ? " (curtas: " + r.short.join(", ") + ")" : ""));
    ok(r.ctl.every(([w, h]) => w === 280 && h === 40), `${r.title}: campos/selects 280x40 (${r.ctl.map((x) => x.join("x")).join(", ") || "nenhum"})`);
    ok(r.btns.every((h) => h === 40), `${r.title}: botoes com 40px (${r.btns.join(", ") || "nenhum"})`);
    ok(r.tg.every((x) => x === "44x24"), `${r.title}: toggles 44x24 (${r.tg.join(", ") || "nenhum"})`);
    ok(!r.overflow, `${r.title}: nada sai para os lados`);
    if (pane === "atalhos") ok(r.heads.join() === "Geral,Voz,Navegação", "Atalhos agrupados: " + r.heads.join(", "));
    if (pane === "voz") ok(await p.evaluate(() => { const row = document.querySelector("#aRecord").closest(".sg-row"); return row.contains(document.querySelector("#aRecordIn")) && /Gravar 8 segundos/.test(row.textContent); }), "Voz: Gravar 8 segundos numa linha com dois botoes");
    if (SHOTS) await p.screenshot({ path: path.join(SHOTS, `config-${pane}.png`), fullPage: false });
  }
  ok(p.errs.length === 0, "sem erros na pagina" + (p.errs.length ? ": " + p.errs.join(" | ") : ""));
} catch (e) { ok(false, "erro no teste: " + e.stack); }
finally {
  await browser.close();
  srv.close?.();
  fs.rmSync(tmp, { recursive: true, force: true });
}
console.log(fails ? `\n${fails} FALHA(S)` : "\nTudo ok");
process.exit(fails ? 1 : 0);
