// Feedback e "Novidades" (02-12-2026). Checa no navegador (servidor local, dados temporarios, mudo):
//  - POST /app/feedback guarda; texto vazio volta erro; mais de 6 envios em 10 min de um endereco: 429;
//  - Configuracoes > "Enviar feedback": a pessoa escreve, envia, ve o aviso e o servidor guarda (origem web);
//  - Configuracoes do servidor > Feedbacks: so a dona ve a aba; lista o que chegou; "Resolvido" fica salvo;
//    quem nao e dona nao consegue ler pelo socket;
//  - o botao "Novidades" fica sempre na barra de cima, mesmo depois de abrir as novidades;
//  - Novidades (opcao 2): capa em letrinhas animada, uma linha por novidade (clica e abre), versoes antigas fechadas,
//    e com muitas novidades a janela continua cabendo na tela (a lista rola);
//  - popup do servidor (opcao 5): clicar no nome abre a capa com nome, online/membros, fotos, Convidar e o menu embaixo.
// Rodar: node tests/feedback.test.mjs
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const SHOTS = process.env.SHOTS || "";
const PW = process.env.PLAYWRIGHT_PATH || path.join(os.homedir(), "motion-studio/node_modules/playwright/index.js");
const pwMod = await import(pathToFileURL(PW).href);
const { chromium } = pwMod.default ?? pwMod;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lobby-fb-"));
const PORT = 3094;
fs.writeFileSync(path.join(tmp, "config.json"), JSON.stringify({ nomeDoServidor: "Lobby", senha: "teste", porta: PORT }, null, 2));
const { startServer } = await import(pathToFileURL(path.join(ROOT, "server.js")).href);
await startServer({ configPath: path.join(tmp, "config.json"), dataDir: path.join(tmp, "data"), log: () => {} });
const FILE = path.join(tmp, "data", "feedback.jsonl");
const lidos = () => { try { return fs.readFileSync(FILE, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };

let fails = 0;
const ok = (cond, msg) => { console.log((cond ? "  ok   " : "  FALHA ") + msg); if (!cond) fails++; };
const post = (body, ip) => fetch(`http://localhost:${PORT}/app/feedback`, { method: "POST", headers: { "content-type": "application/json", ...(ip ? { "x-forwarded-for": ip } : {}) }, body: JSON.stringify(body) });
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
  await p.waitForTimeout(400);
  await p.evaluate(() => document.querySelectorAll("dialog[open]").forEach((d) => d.close()));
  return p;
}
try {
  // ---- endpoint ----
  let r = await post({ tipo: "ideia", texto: "um modo escuro mais escuro", nome: "Caio", build: 123 }, "10.0.0.1");
  ok(r.status === 200 && (await r.json()).ok && lidos().at(-1)?.texto === "um modo escuro mais escuro", "POST guarda o feedback");
  r = await post({ texto: "   " }, "10.0.0.1");
  ok(r.status === 400, "texto vazio: erro 400");
  for (let i = 0; i < 5; i++) await post({ texto: "spam " + i }, "10.0.0.2");
  const ultimo = await post({ texto: "spam 6" }, "10.0.0.2");
  const setimo = await post({ texto: "spam 7" }, "10.0.0.2");
  ok(ultimo.status === 200 && setimo.status === 429, "mais de 6 envios em 10 minutos: 429");
  r = await post({ texto: "x".repeat(5000), detalhes: "y".repeat(20000), tipo: "<script>" }, "10.0.0.3");
  const grande = lidos().at(-1);
  ok(r.status === 200 && grande.texto.length === 2000 && grande.detalhes.length === 8000 && grande.tipo === "bug", "texto cortado nos limites e tipo invalido vira bug");

  const ro = await login("Ro", "chave-ro-fb-0000000000000000001");
  const bia = await login("Bia", "chave-bia-fb-000000000000000002");
  // ---- Novidades sempre na barra ----
  await ro.waitForTimeout(800);
  const pill = () => ro.evaluate(() => { const b = document.querySelector(".topbar .upd-pill"); return b && !b.hidden ? b.textContent.trim() : null; });
  const antes = await pill();
  ok(/Novidades da v/.test(antes || ""), "botao Novidades na barra de cima: " + antes);
  await ro.click(".topbar .upd-pill");
  await ro.waitForTimeout(500);
  await ro.evaluate(() => document.querySelectorAll("dialog[open]").forEach((d) => d.close()));
  ok(/Novidades da v/.test((await pill()) || ""), "continua na barra depois de abrir as novidades");

  // ---- Enviar feedback (Bia, pelas configuracoes) ----
  await bia.evaluate(() => openSettings());
  await bia.click("#feedbackBtn");
  await bia.waitForSelector(".lui-box textarea", { timeout: 3000 });
  const fonte = await bia.evaluate(() => getComputedStyle(document.querySelector(".lui-title")).fontFamily);
  ok(/Source Serif/.test(fonte), "janela de feedback com o titulo na fonte do Lobby");
  await bia.fill(".lui-box textarea", "o som some quando eu entro na call\nsegunda linha");
  await bia.click(".lui-box .lui-btn.primary");
  await bia.waitForTimeout(800);
  const fb = lidos().find((x) => /o som some/.test(x.texto));
  ok(!!fb && fb.origem === "web" && fb.nome === "Bia" && /segunda linha/.test(fb.texto) && /navegador:/.test(fb.detalhes), "feedback da Bia chegou (com quebra de linha e detalhes)");
  ok(await bia.evaluate(() => /Recebemos seu feedback/i.test(document.body.innerText)), "Bia ve o aviso de enviado");

  // ---- aba Feedbacks: so a dona ----
  await bia.evaluate(() => { document.querySelectorAll("dialog[open]").forEach((d) => d.close()); });
  const biaLe = await bia.evaluate(() => new Promise((ok) => S.socket.emit("feedback-list", ok)));
  ok(biaLe && !biaLe.ok && !biaLe.itens, "quem nao e dona nao le os feedbacks");
  await ro.evaluate(() => openServerSettings());
  ok(await ro.evaluate(() => !document.querySelector("#srvFeedbackTab").hidden), "dona ve a aba Feedbacks");
  await ro.click("#srvFeedbackTab");
  await ro.waitForFunction(() => document.querySelectorAll("#fbList .role-row").length > 0, null, { timeout: 4000 });
  const lista = await ro.evaluate(() => [...document.querySelectorAll("#fbList .role-row")].map((r) => r.innerText));
  ok(lista.length === lidos().length && /o som some/.test(lista[0]) && /Bia/.test(lista[0]), `lista os ${lista.length} feedbacks, o mais novo primeiro`);
  await ro.locator("#fbList .role-row").first().locator("input[type=checkbox]").check();
  await ro.waitForTimeout(400);
  const marcado = await ro.evaluate(() => new Promise((ok) => S.socket.emit("feedback-list", (r) => ok(r.itens[0].feito))));
  ok(marcado === true, "Resolvido fica salvo");
  // ---- janela de Novidades (N2, 04-12-2026): a primeira em destaque, as outras em cartoes de 2 colunas ----
  await ro.evaluate(() => { document.querySelectorAll("dialog[open]").forEach((d) => d.close()); PATCH_NOTES[0] = { ...PATCH_NOTES[0], itens: [{ t: "Toca-discos", i: "vinyl-record", d: "Cada musica vira um disco." }, ...Array.from({ length: 4 }, (_, i) => ({ t: "Item " + (i + 2), i: "sparkle", d: "Explicacao " + (i + 2) }))] }; openPatchNotes(true); });
  await ro.waitForTimeout(600);
  const nv = await ro.evaluate(() => { const d = document.querySelector("#patchDialog"), cards = [...d.querySelectorAll(".pd-now .pd-it")]; return { eyebrow: d.querySelector("#pdEyebrow").textContent, titulo: d.querySelector("#pdTitle").textContent, lead: d.querySelector("#pdLead").textContent,
    art: d.querySelector("#pdArtIc").className, cards: cards.length, cols: new Set(cards.map((c) => Math.round(c.getBoundingClientRect().left))).size, textoInteiro: cards.every((c) => c.querySelector(".pd-it-d")?.textContent),
    antigasVisiveis: !d.querySelector(".pd-olds").hidden, antigas: d.querySelectorAll("details.pd-old").length, versoes: PATCH_NOTES.length, fonte: getComputedStyle(d.querySelector("#pdTitle")).fontFamily }; });
  ok(/atualizou/i.test(nv.eyebrow) && /v\d/.test(nv.eyebrow) && nv.titulo === "Toca-discos" && /disco/.test(nv.lead) && /ph-vinyl-record/.test(nv.art) && /Source Serif/.test(nv.fonte), "Novidades N2: destaque com a 1a novidade (titulo em serifa, texto, icone dela) e a versao no alto: " + nv.eyebrow);
  ok(nv.cards === 4 && nv.cols === 2 && nv.textoInteiro, `Novidades N2: as outras ${nv.cards} em cartoes de 2 colunas com o texto inteiro`);
  ok(!nv.antigasVisiveis && nv.antigas === nv.versoes - 1, "versoes anteriores escondidas ate clicar");
  await ro.click("#pdOldBtn");
  ok(await ro.evaluate(() => !document.querySelector(".pd-olds").hidden && /Esconder/.test(document.querySelector("#pdOldBtn").textContent)), "Ver versoes anteriores mostra a lista");
  if (SHOTS) await ro.screenshot({ path: path.join(SHOTS, "novidades-n2.png") });
  // versao com muita coisa: 30 novidades
  await ro.evaluate(() => { document.querySelector("#patchDialog").close(); const p = PATCH_NOTES[0]; PATCH_NOTES[0] = { ...p, itens: Array.from({ length: 30 }, (_, i) => ({ t: "Novidade " + (i + 1), d: "Uma explicacao comprida o bastante para ocupar mais de uma linha quando a janela fica estreita no app." })) }; openPatchNotes(false); });
  await ro.waitForTimeout(500);
  const muito = await ro.evaluate(() => { const r = document.querySelector("#patchDialog").getBoundingClientRect(), l = document.querySelector("#patchList"), f = document.querySelector(".pd-foot").getBoundingClientRect();
    return { cabe: r.top >= 0 && r.bottom <= innerHeight, rola: l.scrollHeight > l.clientHeight, botao: f.bottom <= r.bottom + 1 }; });
  ok(muito.cabe && muito.rola && muito.botao, "30 novidades: a janela cabe na tela, a lista rola e o Continuar fica visivel");
  await ro.click("#patchDialog .pd-foot .btn");
  ok(await ro.evaluate(() => !document.querySelector("#patchDialog").open), "Continuar fecha");
  await ro.evaluate(() => location.reload());
  await ro.waitForFunction(() => typeof S !== "undefined" && S.me?.uid);
  await ro.waitForTimeout(800);
  await ro.evaluate(() => document.querySelectorAll("dialog[open]").forEach((d) => d.close()));

  // ---- popup do servidor ----
  await ro.evaluate(() => document.querySelectorAll("dialog[open]").forEach((d) => d.close()));
  await ro.click("#serverMenuBtn");
  await ro.waitForSelector(".srv-menu .srv-card", { timeout: 3000 });
  const pop = await ro.evaluate(() => { const m = document.querySelector(".srv-menu"), c = m.querySelector(".srv-card"); const r = m.getBoundingClientRect();
    return { nome: c.querySelector(".srv-card-name").textContent, st: c.querySelector(".srv-card-st").innerText.replace(/\s+/g, " "), avs: c.querySelectorAll(".avatar").length,
      botoes: [...c.querySelectorAll("button")].map((b) => b.title || b.textContent.trim()), menu: [...m.querySelectorAll(":scope > button")].map((b) => b.textContent.trim()),
      fonte: getComputedStyle(c.querySelector(".srv-card-name")).fontFamily, cabe: r.bottom <= innerHeight && r.right <= innerWidth }; });
  ok(pop.nome === "Lobby" && /Source Serif/.test(pop.fonte), "popup: nome do servidor na fonte de titulo");
  ok(/2 online/.test(pop.st) && /2 membros/.test(pop.st) && pop.avs === 2, "popup: online, membros e fotos de quem esta aqui (" + pop.st + ")");
  ok(pop.botoes.some((b) => /Convidar/.test(b)) && pop.botoes.includes("Copiar código do servidor") && pop.botoes.includes("Configurações do servidor"), "popup: Convidar, copiar codigo e configuracoes");
  ok(pop.menu.includes("Criar canal") && !pop.menu.includes("Convidar pessoas") && pop.cabe, "menu continua embaixo, sem repetir os botoes, e cabe na tela");
  await ro.click(".srv-card .icon-btn[title='Configurações do servidor']");
  await ro.waitForTimeout(300);
  const eng = await ro.evaluate(() => ({ aberto: document.querySelector("#serverSettings").open, menu: !!document.querySelector(".srv-menu") }));
  ok(eng.aberto && !eng.menu, "engrenagem abre as configuracoes e fecha o popup " + JSON.stringify(eng));
  ok(!ro.errs.length && !bia.errs.length, "nenhum erro na pagina " + [...ro.errs, ...bia.errs].join(" | "));
} catch (e) { console.log("ERRO", e.stack); fails++; }
await browser.close();
console.log(fails ? `\n${fails} FALHA(S)` : "\nTudo ok");
process.exit(fails ? 1 : 0);
