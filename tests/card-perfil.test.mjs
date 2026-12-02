// Card de perfil v1 (01-12-2026, escolha dela entre 10 propostas): "Discord refinado".
// Checa no navegador (servidor local, dados temporarios, mudo):
//  - card pequeno: capa em degrade, foto redonda por cima da capa, balao de status, e Sobre mim / Membro desde /
//    Cargos / Nota numa caixa so; campo de mensagem embaixo;
//  - perfil completo: capa larga, duas colunas (caixa fixa a esquerda, abas Atividade/Fotos a direita), botao Mensagem;
//  - nada sai do card (sem rolagem lateral) e nenhum erro na pagina.
// SHOTS=<pasta> salva as telas para revisao.  Rodar: node tests/card-perfil.test.mjs
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const PW = process.env.PLAYWRIGHT_PATH || path.join(os.homedir(), "motion-studio/node_modules/playwright/index.js");
const pwMod = await import(pathToFileURL(PW).href);
const { chromium } = pwMod.default ?? pwMod;
const SHOTS = process.env.SHOTS || "";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lobby-card-"));
const PORT = 3081;
fs.writeFileSync(path.join(tmp, "config.json"), JSON.stringify({ nomeDoServidor: "Lobby", senha: "teste", porta: PORT }, null, 2));
const { startServer } = await import(pathToFileURL(path.join(ROOT, "server.js")).href);
const srv = await startServer({ configPath: path.join(tmp, "config.json"), dataDir: path.join(tmp, "data"), log: () => {} });

let fails = 0;
const ok = (cond, msg) => { console.log((cond ? "  ok   " : "  FALHA ") + msg); if (!cond) fails++; };
const browser = await chromium.launch({ args: ["--mute-audio"] });
async function login(name, chave) {
  const p = await (await browser.newContext({ viewport: { width: 1280, height: 820 } })).newPage();
  p.errs = [];
  p.on("pageerror", (e) => p.errs.push(e.message));
  await p.goto(`http://localhost:${PORT}`);
  await p.evaluate((k) => { localStorage.setItem("perfil", JSON.stringify({ chave: k })); localStorage.setItem("lobbySeenNotes", "99"); }, chave);
  await p.goto(`http://localhost:${PORT}`);
  await p.waitForSelector("#login:not([hidden]) #nameInput", { state: "visible" });
  await p.fill("#nameInput", name);
  await p.fill("#passInput", "teste");
  await p.click("#loginForm button[type=submit]");
  await p.waitForSelector("#app:not([hidden])", { timeout: 15000 });
  await p.waitForFunction(() => typeof S !== "undefined" && S.me?.uid);
  await p.evaluate(() => document.querySelectorAll("dialog[open]").forEach((d) => d.close()));
  return p;
}
try {
  const ro = await login("Ro", "chave-ro-card-000000000000000001");
  const bia = await login("Bia", "chave-bia-card-00000000000000002");
  // Bia: bio, frase de status e cor; Ro (dona) da um cargo para ela
  await bia.evaluate(() => new Promise((ok) => S.socket.emit("profile", { color: "peach", perfil: { bio: "Viciada em Stardew e café gelado. Chama pra call que eu topo 🎮", sub: "lvl 30 em procrastinação ✨" } }, ok)));
  await ro.evaluate(() => new Promise((ok) => S.socket.emit("role-create", { name: "Moderadora", color: "#cba6f7" }, ok)));
  await ro.waitForTimeout(400);
  const biaUid = await bia.evaluate(() => S.me.uid);
  await ro.evaluate((u) => { const r = S.roles.roles.find((x) => x.name === "Moderadora"); S.socket.emit("member-role", { uid: u, roleId: r.id, on: true }); }, biaUid);
  await ro.waitForTimeout(600);

  // card pequeno: clique de verdade no nome da Bia na lista de membros
  const member = ro.locator(".members .member, #members .member, .mem-row").filter({ hasText: "Bia" }).first();
  await member.click();
  await ro.waitForSelector(".ucard.lbc", { timeout: 4000 });
  await ro.waitForTimeout(700);
  const c = await ro.evaluate(() => {
    const card = document.querySelector(".ucard.lbc");
    const box = card.querySelector(".lc-box");
    const cover = card.querySelector(".lbc-cover").getBoundingClientRect();
    const av = card.querySelector(".lc-av").getBoundingClientRect();
    const heads = [...box.querySelectorAll(".lc-h")].map((h) => h.textContent.trim().toLowerCase());
    return { heads, grad: card.querySelector(".lbc-cover").classList.contains("grad"), avOverCover: av.top < cover.bottom && av.bottom > cover.bottom,
      round: getComputedStyle(card.querySelector(".lc-av")).borderRadius, bubble: !!card.querySelector(".lc-bubble-st"), dm: !!card.querySelector(".lc-dm input"),
      bubbleBeside: (() => { const r = card.querySelector(".lc-bubble-st")?.getBoundingClientRect(); return !!r && r.left >= av.right - 4 && r.top < av.bottom && r.bottom > cover.bottom - 4; })(),
      gapAfterName: card.querySelector(".lc-box").getBoundingClientRect().top - card.querySelector(".lc-id").getBoundingClientRect().bottom,
      overflow: card.scrollWidth > card.clientWidth + 1, inView: card.getBoundingClientRect().bottom <= innerHeight && card.getBoundingClientRect().right <= innerWidth };
  });
  ok(c.grad, "capa em degrade na cor da pessoa (sem capa enviada)");
  ok(c.avOverCover, "foto por cima da borda da capa");
  ok(c.round === "50%", "foto redonda (" + c.round + ")");
  ok(c.bubble && c.bubbleBeside, "balao com a frase de status ao lado da foto");
  ok(c.gapAfterName >= 12 && c.gapAfterName <= 24, "caixa logo embaixo do nome (espaco " + Math.round(c.gapAfterName) + " px)");
  ok(["sobre mim", "membro desde", "cargos", "nota"].every((h) => c.heads.includes(h)), "Sobre mim, Membro desde, Cargos e Nota numa caixa so: " + c.heads.join(", "));
  ok(c.dm, "campo Mandar mensagem embaixo");
  ok(!c.overflow && c.inView, "nada sai do card e o card cabe na tela");
  if (SHOTS) { const b = await ro.locator(".ucard.lbc").boundingBox(); await ro.screenshot({ path: path.join(SHOTS, "v1-card.png"), clip: { x: Math.max(0, b.x - 16), y: Math.max(0, b.y - 16), width: b.width + 32, height: b.height + 32 } }); }

  // perfil completo: clique na foto do card
  await ro.click(".ucard.lbc .lc-av");
  await ro.waitForSelector(".ucard.big.lbp2", { timeout: 4000 });
  await ro.waitForTimeout(800);
  const b = await ro.evaluate(() => {
    const card = document.querySelector(".ucard.big.lbp2");
    const cols = card.querySelector(".lbp-cols");
    const kids = [...cols.children].map((x) => x.getBoundingClientRect());
    return { twoCols: kids.length === 2 && kids[0].right <= kids[1].left + 1 && Math.abs(kids[0].top - kids[1].top) < 4,
      left: [...cols.querySelector(".lbp-box").querySelectorAll(".lc-h")].map((h) => h.textContent.trim().toLowerCase()),
      tabs: [...card.querySelectorAll(".lbp-tabs button")].map((x) => x.textContent), msg: !!card.querySelector(".lbp-btn.primary"),
      coverW: card.querySelector(".lbp-cover").getBoundingClientRect().width, cardW: card.clientWidth,
      overflow: card.scrollWidth > card.clientWidth + 1 };
  });
  ok(b.twoCols, "perfil completo em duas colunas lado a lado");
  ok(["sobre mim", "membro desde", "cargos", "nota"].every((h) => b.left.includes(h)), "coluna fixa: " + b.left.join(", "));
  ok(b.tabs.join() === "Atividade,Fotos", "abas: " + b.tabs.join(", "));
  ok(b.msg, "botao Mensagem");
  ok(Math.abs(b.coverW - b.cardW) < 2, "capa ocupa a largura toda");
  ok(!b.overflow, "nada sai para os lados");
  if (SHOTS) { const bb = await ro.locator(".ucard.big.lbp2").boundingBox(); await ro.screenshot({ path: path.join(SHOTS, "v1-perfil.png"), clip: { x: bb.x - 16, y: Math.max(0, bb.y - 16), width: bb.width + 32, height: Math.min(bb.height + 32, 820) } }); }
  await ro.click(".lbp-tabs button:has-text('Fotos')");
  ok(await ro.isVisible(".lbp2 .lbp-pane:not([hidden]) .lc-empty"), "aba Fotos troca o conteudo");
  await ro.keyboard.press("Escape");
  ok(await ro.isHidden(".ucard.big"), "Esc fecha o perfil");
  // animacoes de nome novas (01-12-2026, escolha dela): Degrade correndo e Estrelinhas
  const nomeDaBia = () => ro.evaluate(() => {
    const n = [...document.querySelectorAll(".members li.member .nick")].find((x) => x.textContent.includes("Bia"));
    if (!n) return null;
    const nt = n.querySelector(".nt");
    return { cls: n.className, anim: getComputedStyle(nt).animationName, g: n.style.getPropertyValue("--g"), sp: n.querySelectorAll(".sp").length };
  });
  await bia.evaluate(() => new Promise((ok) => S.socket.emit("profile", { style: { gradient: ["#f4b28b", "#cba6f7"], anim: "flow" } }, ok)));
  await ro.waitForTimeout(600);
  let nb = await nomeDaBia();
  ok(nb && /a-flow/.test(nb.cls) && nb.anim === "nick-flow", "Degradê correndo no nome da Bia: " + JSON.stringify(nb));
  ok(/f4b28b.*cba6f7.*f4b28b/i.test(nb?.g || ""), "degradê repete a primeira cor no fim (volta sem emenda)");
  await bia.evaluate(() => new Promise((ok) => S.socket.emit("profile", { style: { gradient: [], anim: "sparkle" } }, ok)));
  await ro.waitForTimeout(600);
  nb = await nomeDaBia();
  ok(nb && /a-sparkle/.test(nb.cls) && nb.sp === 3, "Estrelinhas: 3 estrelinhas em volta do nome: " + JSON.stringify(nb));
  ok(await bia.evaluate(() => [...document.querySelectorAll('input[name="nsAnim"]')].map((i) => i.value).join()) === "none,shimmer,rainbow,glow,wave,breathe,flow,sparkle", "editor de perfil lista as 2 animacoes novas");
  await bia.evaluate(() => new Promise((ok) => S.socket.emit("profile", { style: { anim: "inventada" } }, ok)));
  await ro.waitForTimeout(400);
  nb = await nomeDaBia();
  ok(nb && !/a-inventada/.test(nb.cls), "o servidor recusa animacao que nao existe");
  // capa em letrinhas (01-12-2026, escolha dela): a capa vira ASCII na cor da pessoa
  await bia.evaluate(() => new Promise((ok) => {
    const cv = Object.assign(document.createElement("canvas"), { width: 640, height: 200 });
    const g = cv.getContext("2d");
    const grd = g.createLinearGradient(0, 0, 0, 200); grd.addColorStop(0, "#f8a"); grd.addColorStop(1, "#203");
    g.fillStyle = grd; g.fillRect(0, 0, 640, 200); g.fillStyle = "#ffe"; g.beginPath(); g.arc(460, 90, 50, 0, 7); g.fill();
    S.socket.emit("profile", { banner: cv.toDataURL("image/png"), perfil: { ...(S.me.perfil || {}), capaAscii: true } }, ok);
  }));
  await ro.waitForTimeout(700);
  await ro.mouse.click(600, 420); // fecha o card clicando fora
  await ro.locator(".members li.member").filter({ hasText: "Bia" }).first().click();
  await ro.waitForSelector(".ucard.lbc .lc-ascii-cv", { timeout: 4000 });
  await ro.waitForTimeout(800);
  const asc = await ro.evaluate(() => {
    const cover = document.querySelector(".ucard.lbc .lbc-cover");
    const cv = cover.querySelector(".lc-ascii-cv");
    const d = cv.getContext("2d").getImageData(0, 0, cv.width, cv.height).data;
    let on = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 0) on++;
    return { on, total: d.length / 4, bgImg: cover.style.backgroundImage, saved: S.profiles[Object.keys(S.profiles).find((k) => S.profiles[k].name === "Bia")]?.perfil?.capaAscii };
  });
  ok(asc.saved === true, "o servidor guarda a opcao Capa em letrinhas");
  ok(asc.on > asc.total * 0.05 && !asc.bgImg, `capa desenhada em letrinhas (${asc.on} de ${asc.total} pixels pintados) no lugar da imagem`);
  if (SHOTS) { const bx = await ro.locator(".ucard.lbc").boundingBox(); await ro.screenshot({ path: path.join(SHOTS, "capa-ascii.png"), clip: { x: Math.max(0, bx.x - 16), y: Math.max(0, bx.y - 16), width: bx.width + 32, height: 220 } }); }
  await bia.evaluate(() => new Promise((ok) => S.socket.emit("profile", { perfil: { ...(S.me.perfil || {}), capaAscii: false } }, ok)));
  await ro.waitForTimeout(600);
  await ro.mouse.click(600, 420); // fecha o card clicando fora
  await ro.locator(".members li.member").filter({ hasText: "Bia" }).first().click();
  await ro.waitForSelector(".ucard.lbc .lbc-cover", { timeout: 4000 });
  ok(await ro.evaluate(() => !document.querySelector(".ucard.lbc .lc-ascii-cv") && /uploads/.test(document.querySelector(".ucard.lbc .lbc-cover").style.backgroundImage)), "desligando, a capa volta a ser a imagem normal");
  ok(await bia.evaluate(() => !!document.querySelector("#pcCapaAscii")), "editor de perfil tem a opcao Capa em letrinhas");
  // GIF: as letrinhas acompanham os quadros (GIF de 2 quadros: metade branca troca de lado a cada 150 ms)
  const GIF2 = "data:image/gif;base64,R0lGODlhQAAUAIEAAP///wAAAAAAAAAAACH/C05FVFNDQVBFMi4wAwEAAAAh+QQADwAAACwAAAAAQAAUAAAIcwABCBxIsKDBgwQDKFzIsKHDhwwRSpxYEKLFiw0papSIsaPFjSArehwZMaRJkigDmDyZcuTKkC1dvtwY0+NMmjUx3tSYU+fOiT0v/gQaFOJQjkUfHkWYVOlSg00dPoUateTUgVWtXgWQdeFWrF1VfuUaNiAAIfkEAQ8AAgAsAAAAAEAAFACB////AAAAAAAAAAAACHMAAwgcSLCgwYMEAShcyLChw4cMEUqcWBCixYsNKWqUiLGjxY0gK3ocGTGkSZIoAZg8mXLkypAtXb7cGNPjTJo1Md7UmFPnzok9L/4EGhTiUI5FHx5FmFTpUoNNHT6FGrXk1IFVrV4NkHXhVqxdVX7lGjYgADs=";
  await bia.evaluate((g) => new Promise((ok) => S.socket.emit("profile", { banner: g, perfil: { ...(S.me.perfil || {}), capaAscii: true } }, ok)), GIF2);
  await ro.waitForTimeout(600);
  await ro.mouse.click(600, 420);
  await ro.locator(".members li.member").filter({ hasText: "Bia" }).first().click();
  await ro.waitForSelector(".ucard.lbc .lc-ascii-cv", { timeout: 4000 });
  await ro.waitForTimeout(500);
  const quadro = () => ro.evaluate(() => { const cv = document.querySelector(".ucard.lbc .lc-ascii-cv"); const d = cv.getContext("2d").getImageData(0, 0, cv.width, cv.height).data; let h = 0; for (let i = 3; i < d.length; i += 4) h = (h * 31 + (d[i] > 0 ? 1 : 0)) >>> 0; return h; });
  const vistos = new Set();
  for (let i = 0; i < 8; i++) { vistos.add(await quadro()); await ro.waitForTimeout(90); }
  ok(vistos.size >= 2, `capa em GIF continua se mexendo em letrinhas (${vistos.size} desenhos diferentes em 0,7 s)`);
  // o meu proprio card (painel de baixo) continua com os botoes de editar
  ok(ro.errs.length === 0 && bia.errs.length === 0, "sem erros na pagina" + (ro.errs.length ? ": " + ro.errs.join(" | ") : ""));
} catch (e) { ok(false, "erro no teste: " + e.stack); }
finally {
  await browser.close();
  srv.close?.();
  fs.rmSync(tmp, { recursive: true, force: true });
}
console.log(fails ? `\n${fails} FALHA(S)` : "\nTudo ok");
process.exit(fails ? 1 : 0);
