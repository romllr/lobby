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

  // beta-ui item 6 (03-12-2026): Bia jogando agora e com 3 jogos favoritos; Ro com 1
  await bia.evaluate(() => new Promise((ok) => S.socket.emit("profile", { perfil: { ...(S.me.perfil || {}), favs: [{ appid: 1086940, nome: "Baldur's Gate 3" }, { appid: 1245620, nome: "ELDEN RING" }, { appid: 413150, nome: "Stardew Valley" }, { appid: 730, nome: "quarto (o servidor corta)" }] } }, ok)));
  await bia.evaluate(() => S.socket.emit("activity", { type: "playing", name: "Stardew Valley", since: Date.now() - 72 * 60000 }));
  await ro.waitForTimeout(600);
  ok(await ro.evaluate(() => { const f = Object.values(S.profiles).find((p) => p.name === "Bia")?.perfil?.favs || []; return f.length === 3 && f[0].appid === 1086940; }), "o servidor guarda ate 3 jogos favoritos, na ordem");

  // card compacto C: clique de verdade no nome da Bia na lista de membros
  const member = ro.locator(".members .member, #members .member, .mem-row").filter({ hasText: "Bia" }).first();
  await member.click();
  await ro.waitForSelector(".ucard.lbc.c5", { timeout: 4000 });
  await ro.waitForTimeout(900);
  const c = await ro.evaluate(() => {
    const card = document.querySelector(".ucard.lbc.c5");
    const r = card.getBoundingClientRect();
    const cover = card.querySelector(".lbc-cover").getBoundingClientRect();
    const av = card.querySelector(".lc-av").getBoundingClientRect();
    const bub = card.querySelector(".lc-bubble-st")?.getBoundingClientRect();
    const heads = [...card.querySelectorAll(".c5-h")].map((h) => h.textContent.trim().toLowerCase());
    const secs = [...card.querySelector(".c5-in").children].map((x) => x.getBoundingClientRect());
    const gaps = secs.slice(1).map((s, i) => Math.round(s.top - secs[i].bottom));
    return { w: Math.round(r.width), h: Math.round(r.height), heads, grad: card.querySelector(".lbc-cover").classList.contains("grad"), avOverCover: av.top < cover.bottom && av.bottom > cover.bottom,
      avW: Math.round(av.width), round: getComputedStyle(card.querySelector(".lc-av")).borderRadius, bubbleBeside: !!bub && bub.left >= av.right && bub.bottom <= av.bottom + 1,
      favs: !!card.querySelector(".gcov.big, .r3-fav3"), play: card.querySelector(".c5-play-t b")?.textContent || "", dm: !!card.querySelector(".c5-acts .lc-dm input"), gaps,
      overflow: card.scrollWidth > card.clientWidth + 1, inView: r.bottom <= innerHeight && r.right <= innerWidth };
  });
  ok(c.w === 360, "card compacto com 360 px de largura (" + c.w + ")");
  ok(c.h <= 560, "card compacto curto (" + c.h + " px de altura; antes ~850)");
  ok(c.grad, "capa em degrade na cor da pessoa (sem capa enviada)");
  ok(c.avOverCover && c.avW >= 96 && c.avW <= 110 && c.round === "50%", `foto redonda de 96 px por cima da borda da capa (${c.avW}px, ${c.round})`);
  ok(c.bubbleBeside, "recado num balao ao lado da foto");
  ok(c.heads.join() === "jogando agora,membro desde,cargos", "blocos com titulo: " + c.heads.join(", "));
  ok(c.play === "Stardew Valley", "jogando agora: " + c.play);
  ok(!c.favs, "sem jogos favoritos no card compacto (ficam so no perfil completo)");
  ok(c.dm, "campo de mensagem embaixo, depois de uma linha");
  ok(c.gaps.every((g) => g === 16), "respiro de 16 px entre os blocos: " + c.gaps.join(", "));
  ok(!c.overflow && c.inView, "nada sai do card e o card cabe na tela");
  if (SHOTS) { const b = await ro.locator(".ucard.lbc.c5").boundingBox(); await ro.screenshot({ path: path.join(SHOTS, "c5-card-outro.png"), clip: { x: Math.max(0, b.x - 16), y: Math.max(0, b.y - 16), width: b.width + 32, height: b.height + 32 } }); }

  // perfil completo R3/E2: clique na foto do card
  await ro.click(".ucard.lbc .lc-av");
  await ro.waitForSelector(".ucard.big.r3", { timeout: 4000 });
  await ro.waitForTimeout(1200);
  const b = await ro.evaluate(() => {
    const card = document.querySelector(".ucard.big.r3");
    const two = card.querySelector(".r3-two");
    const kids = [...two.children].map((x) => x.getBoundingClientRect());
    const strip = card.querySelector(".r3-strip");
    const favs = [...card.querySelectorAll(".r3-fav .gcov.big")].map((x) => Math.round(x.getBoundingClientRect().width));
    const hd = card.querySelector(".r3-l1");
    return { twoCols: kids.length === 2 && kids[0].right <= kids[1].left + 1 && Math.abs(kids[0].top - kids[1].top) < 4,
      strip: strip ? [...strip.querySelectorAll(".r3-chip span")].map((s) => s.textContent) : [], stripRoles: !!strip?.querySelector(".lc-tags"),
      vr: strip?.querySelectorAll(".r3-vr").length || 0, state: hd.querySelector(".r3-state")?.textContent || "", favs, favNames: [...card.querySelectorAll(".r3-fav b")].map((x) => x.textContent),
      now: card.querySelector(".r3-now-t b")?.textContent || "", nowH: Math.round(card.querySelector(".r3-now")?.getBoundingClientRect().height || 0),
      about: [...card.querySelectorAll(".r3-left .r3-lbl, .r3-left .lc-h")].map((x) => x.textContent.trim().toLowerCase()),
      msg: [...card.querySelectorAll(".r3-glass")].some((x) => x.textContent.includes("Mensagem")),
      coverW: card.querySelector(".lbp-cover").getBoundingClientRect().width, cardW: card.clientWidth, overflow: card.scrollWidth > card.clientWidth + 1 };
  });
  ok(b.twoCols, "perfil completo em duas colunas lado a lado");
  ok(b.state === "Online", "cabecalho: nome + Online (" + b.state + ")");
  ok(b.stripRoles && b.vr === 2 && /^Desde \d/.test(b.strip[0] || "") && /mensage/.test(b.strip[1] || ""), "faixa: cargos | desde | mensagens: " + b.strip.join(" | "));
  ok(b.favs.length === 3 && b.favs.every((w) => w === 104), "3 favoritos com capas de 104 px: " + b.favs.join(", "));
  ok(b.favNames.join() === "Baldur's Gate 3,ELDEN RING,Stardew Valley", "favoritos na ordem escolhida: " + b.favNames.join(", "));
  ok(b.now === "Stardew Valley" && b.nowH <= 96, `Jogando agora numa faixa fina (${b.nowH}px)`);
  ok(b.about.includes("sobre mim") && b.about.includes("nota"), "Sobre mim e Nota embaixo do Jogando agora: " + b.about.join(", "));
  ok(b.msg, "botao Mensagem no canto da capa");
  ok(Math.abs(b.coverW - b.cardW) < 2, "capa ocupa a largura toda");
  ok(!b.overflow, "nada sai para os lados");
  if (SHOTS) { const bb = await ro.locator(".ucard.big.r3").boundingBox(); await ro.screenshot({ path: path.join(SHOTS, "r3-perfil-outro.png"), clip: { x: bb.x - 16, y: Math.max(0, bb.y - 16), width: bb.width + 32, height: Math.min(bb.height + 32, 820) } }); }
  await ro.keyboard.press("Escape");
  ok(await ro.isHidden(".ucard.big"), "Esc fecha o perfil");

  // o meu: card compacto com Editar + Online lado a lado; perfil completo com Editar perfil e "editar" nos favoritos
  await bia.evaluate(() => document.querySelector(".me-panel #meAvatar").click());
  await bia.waitForSelector(".ucard.lbc.c5.me", { timeout: 4000 });
  await bia.waitForTimeout(600);
  const mine = await bia.evaluate(() => {
    const card = document.querySelector(".ucard.c5.me");
    const a = card.querySelector(".c5-acts");
    const k = [...a.children].map((x) => x.getBoundingClientRect());
    return { two: k.length === 2 && Math.abs(k[0].top - k[1].top) < 2 && Math.abs(k[0].height - 40) < 1 && Math.abs(k[1].height - 40) < 1, txt: a.textContent };
  });
  ok(mine.two && /Editar/.test(mine.txt) && /Online/.test(mine.txt), "meu card: Editar e Online lado a lado, 40 px (" + mine.txt + ")");
  if (SHOTS) { const bb = await bia.locator(".ucard.c5.me").boundingBox(); await bia.screenshot({ path: path.join(SHOTS, "c5-card-meu.png"), clip: { x: Math.max(0, bb.x - 16), y: Math.max(0, bb.y - 16), width: bb.width + 32, height: bb.height + 32 } }); }
  await bia.click(".ucard.c5.me .lc-av");
  await bia.waitForSelector(".ucard.big.r3.me", { timeout: 4000 });
  await bia.waitForTimeout(1200);
  ok(await bia.evaluate(() => { const c = document.querySelector(".ucard.r3.me"); return /Editar perfil/.test(c.querySelector(".r3-edit")?.textContent || "") && !!c.querySelector(".r3-l1 .st-pick") && !!c.querySelector(".r3-link"); }), "meu perfil completo: Editar perfil no canto, Online para trocar e 'editar' nos favoritos");
  if (SHOTS) { const bb = await bia.locator(".ucard.big.r3").boundingBox(); await bia.screenshot({ path: path.join(SHOTS, "r3-perfil-meu.png"), clip: { x: bb.x - 16, y: Math.max(0, bb.y - 16), width: bb.width + 32, height: Math.min(bb.height + 32, 820) } }); }
  await bia.keyboard.press("Escape");

  // editor: buscar e adicionar jogo (resultado de busca simulado: sem depender da internet)
  await bia.evaluate(() => { openSettings(); showPane("perfil"); });
  await bia.waitForTimeout(500);
  const ed = await bia.evaluate(() => ({ n: document.querySelectorAll("#pcFavs .pc-fav").length, full: document.querySelector("#pcFavSearch").disabled }));
  ok(ed.n === 3 && ed.full, "editor mostra os 3 favoritos e trava a busca com 3");
  await bia.click("#pcFavs .pc-fav:nth-child(3) .pc-x");
  await bia.evaluate(() => { const emit = S.socket.emit.bind(S.socket); S.socket.emit = (ev, ...a) => (ev === "steam-search" ? a[a.length - 1]([{ appid: 1145360, nome: "Hades" }]) : emit(ev, ...a)); });
  await bia.fill("#pcFavSearch", "hades");
  await bia.waitForSelector("#pcFavRes .pc-fav-hit", { timeout: 3000 });
  // bug 03-12-2026: a capa do resultado ficava com 240 x 360 px (pegava o "flex: 1" do nome)
  const hit = await bia.evaluate(() => { const r = document.querySelector("#pcFavRes .pc-fav-hit .gcov").getBoundingClientRect(), h = document.querySelector("#pcFavRes .pc-fav-hit").getBoundingClientRect(); return { w: Math.round(r.width), h: Math.round(h.height) }; });
  ok(hit.w <= 32 && hit.h <= 64, `resultado da busca de jogo pequeno (capa ${hit.w}px, linha ${hit.h}px)`);
  ok(await bia.evaluate(() => ![...document.querySelectorAll("#settings .pf-form .sg-l b")].some((b) => b.textContent.trim() === "Fotos" && b.getClientRects().length)), "editor sem a parte de Fotos (tirada a pedido)");
  await bia.click("#pcFavRes .pc-fav-hit");
  ok(await bia.evaluate(() => draft.perfil.favs.map((f) => f.nome).join()) === "Baldur's Gate 3,ELDEN RING,Hades", "tirar e adicionar pela busca");
  // bug 03-12-2026: com a busca aberta, tirar um jogo deixava o ✓ nele (parecia ainda escolhido)
  await bia.click("#pcFavs .pc-fav:nth-child(3) .pc-x");
  await bia.fill("#pcFavSearch", "hades");
  await bia.waitForSelector("#pcFavRes .pc-fav-hit", { timeout: 3000 });
  await bia.click("#pcFavRes .pc-fav-hit");
  await bia.evaluate(() => { document.querySelector("#pcFavRes").hidden = false; }); // resultado ainda na tela
  await bia.evaluate(() => { const r = document.querySelector("#pcFavRes"); if (!r.querySelector(".pc-fav-hit")) { const b = el("button", "pc-fav-hit"); b.dataset.appid = "1145360"; b.disabled = true; b.append(el("span"), el("i", "ph ph-check")); r.append(b); } });
  await bia.click("#pcFavs .pc-fav:nth-child(3) .pc-x");
  const back = await bia.evaluate(() => { const b = document.querySelector('#pcFavRes .pc-fav-hit[data-appid="1145360"]'); return { dis: b.disabled, ic: b.querySelector(":scope > i").className }; });
  ok(!back.dis && /ph-plus/.test(back.ic), "tirar um jogo volta o + no resultado da busca");
  await bia.fill("#pcFavSearch", "hades");
  await bia.waitForSelector('#pcFavRes .pc-fav-hit:not(:disabled)', { timeout: 3000 });
  await bia.click("#pcFavRes .pc-fav-hit");
  if (SHOTS) { const bb = await bia.locator("#settings .pf-form").boundingBox(); await bia.screenshot({ path: path.join(SHOTS, "editor-favs.png"), clip: { x: bb.x, y: Math.max(0, bb.y + bb.height - 420), width: bb.width, height: 420 } }); }
  await bia.evaluate(() => document.querySelectorAll("dialog[open]").forEach((d) => d.close()));
  // animacoes de nome novas (01-12-2026, escolha dela): Degrade correndo e Estrelinhas
  const nomeDaBia = () => ro.evaluate(() => {
    const n = [...document.querySelectorAll(".members li.member .nick")].find((x) => x.textContent.includes("Bia"));
    if (!n) return null;
    const nt = n.querySelector(".nt");
    return { cls: n.className, anim: getComputedStyle(nt).animationName, g: n.style.getPropertyValue("--g"), sp: n.querySelectorAll(".sp").length };
  });
  await bia.evaluate(() => new Promise((ok) => S.socket.emit("profile", { style: { gradient: ["#f4b28b", "#cba6f7"], anim: "flow" } }, ok)));
  await ro.waitForTimeout(600);
  // leveza (06-12-2026, escolha dela): na lista o efeito fica parado e so anima com o mouse em cima da linha
  await ro.mouse.move(640, 5);
  let nb = await nomeDaBia();
  ok(nb && /a-flow/.test(nb.cls) && nb.anim === "none", "Degradê correndo parado sem o mouse em cima: " + JSON.stringify(nb));
  await ro.locator(".members li.member", { hasText: "Bia" }).first().hover();
  nb = await nomeDaBia();
  ok(nb && /a-flow/.test(nb.cls) && nb.anim === "nick-flow", "Degradê correndo no nome da Bia (mouse em cima): " + JSON.stringify(nb));
  await ro.mouse.move(640, 5);
  ok(/f4b28b.*cba6f7.*f4b28b/i.test(nb?.g || ""), "degradê repete a primeira cor no fim (volta sem emenda)");
  await bia.evaluate(() => new Promise((ok) => S.socket.emit("profile", { style: { gradient: [], anim: "sparkle" } }, ok)));
  await ro.waitForTimeout(600);
  nb = await nomeDaBia();
  ok(nb && /a-sparkle/.test(nb.cls) && nb.sp === 3, "Estrelinhas: 3 estrelinhas em volta do nome: " + JSON.stringify(nb));
  ok(await bia.evaluate(() => NS_ANIMS.map((a) => a[0]).join()) === "none,shimmer,rainbow,glow,wave,breathe,flow,sparkle", "editor de perfil lista as 2 animacoes novas");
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

  // espacamento (03-12-2026, "espacamento ruim"): menu de status, rotulo -> valor no cartao, previa longe do X
  await ro.keyboard.press("Escape");
  await ro.setViewportSize({ width: 1366, height: 768 });
  await ro.evaluate(() => { document.querySelectorAll(".ucard, .st-menu").forEach((e) => e.remove()); openUserCard(null, S.me.uid, S.me); });
  await ro.waitForTimeout(400);
  await ro.locator(".st-pick").first().click();
  await ro.waitForTimeout(300);
  const stm = await ro.evaluate(() => { const its = [...document.querySelectorAll(".st-menu .st-item")].map((i) => i.getBoundingClientRect()); const pad = parseFloat(getComputedStyle(document.querySelector(".st-menu .st-item")).paddingTop); return { pad, gaps: its.slice(1).map((r, i) => Math.round(r.top - its[i].bottom)) }; });
  ok(stm.pad >= 8 && stm.gaps.every((g) => g >= 4), `menu de status com respiro entre Online/Ausente/Invisível (padding ${stm.pad}px, entre eles ${stm.gaps.join("/")}px)`);
  await ro.keyboard.press("Escape");
  await ro.evaluate(() => { document.querySelectorAll(".ucard, .st-menu").forEach((e) => e.remove()); openSettings(); showPane("perfil"); });
  await ro.waitForTimeout(500);
  const pv = await ro.evaluate(() => {
    document.querySelector("#settings .set-main").scrollTop = 99999;
    const c = document.querySelector("#pfCard .ucard").getBoundingClientRect(), x = document.querySelector("#settings .set-close button").getBoundingClientRect();
    const sec = document.querySelector("#pfCard .lc-sec"), h = sec.querySelector(".c5-h").getBoundingClientRect(), v = sec.children[1].getBoundingClientRect();
    return { lado: Math.round(x.left - c.right), sobre: c.right > x.left && c.top < x.bottom, rot: Math.round(v.top - h.bottom) };
  });
  ok(!pv.sobre && pv.lado >= 16, `prévia do perfil longe do X de fechar (${pv.lado}px)`);
  ok(pv.rot === 8, `cartão: rótulo -> valor com 8px (${pv.rot}px)`);
  await ro.evaluate(() => document.querySelector("#settings").close());
  ok(ro.errs.length === 0 && bia.errs.length === 0, "sem erros na pagina" + (ro.errs.length ? ": " + ro.errs.join(" | ") : ""));
} catch (e) { ok(false, "erro no teste: " + e.stack); }
finally {
  await browser.close();
  srv.close?.();
  fs.rmSync(tmp, { recursive: true, force: true });
}
console.log(fails ? `\n${fails} FALHA(S)` : "\nTudo ok");
process.exit(fails ? 1 : 0);
