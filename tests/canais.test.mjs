// Canais do servidor (beta-ui item 7, estilo Discord), no navegador, servidor local com dados temporarios, tudo mudo:
//  - servidor antigo: categorias viram de verdade (mesma ordem) e o canal privado por cargos vira permissao (Bia nao ve)
//  - menu do servidor: Cargos, Criar canal, Criar categoria; criar categoria privada e canal dentro (herda o cadeado)
//  - + no titulo da categoria (passando o mouse); cadeado amarelo
//  - arrastar canal (linha verde), arrastar para dentro de outra categoria, arrastar a categoria inteira: todos veem
//  - clique direito no canal e na categoria; renomear direto na lista (F2)
//  - configuracoes do canal: Simples (quem escreve) e Avancado (negar/herdar/permitir), Sincronizar com a categoria
//  - o servidor confere: sem "enviar" o campo trava e o servidor recusa; sem "reagir" a reacao nao entra;
//    sem "entrar" a sala recusa; sem "falar" a pessoa entra muda
//  - excluir categoria: canais ficam no topo, sem categoria; link do canal (#canal=) abre o canal; sem erros
// Bia entra como pelo tunel (fora "do PC da dona"), como um amigo de verdade. SHOTS=<pasta> salva as telas.
// Rodar: node tests/canais.test.mjs
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const PW = process.env.PLAYWRIGHT_PATH || path.join(os.homedir(), "motion-studio/node_modules/playwright/index.js");
const pwMod = await import(pathToFileURL(PW).href);
const { chromium } = pwMod.default ?? pwMod;
const SHOTS = process.env.SHOTS || "";
const shot = async (p, name) => { if (SHOTS) await p.screenshot({ path: path.join(SHOTS, name + ".png") }); };

const PORT = 3094;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lobby-canais-"));
fs.mkdirSync(path.join(tmp, "data"), { recursive: true });
const RO_KEY = "chave-ro-canais-000000000001", BIA_KEY = "chave-bia-canais-00000000001";
const uidOf = (k) => "u:" + crypto.createHash("sha256").update(k).digest("hex").slice(0, 20);
// servidor "antigo": categoria por nome e canal privado por lista de cargos
fs.writeFileSync(path.join(tmp, "data", "db.json"), JSON.stringify({
  channels: [
    { id: "geral", name: "geral", type: "text" },
    { id: "memes", name: "memes", type: "text" },
    { id: "jogos", name: "jogos", type: "text" },
    { id: "staff", name: "staff", type: "text", group: "Equipe", roles: ["r1"] },
    { id: "voz-1", name: "Sala de Voz", type: "voice" },
    { id: "voz-2", name: "Jogatina", type: "voice" },
  ],
  messages: {},
  roles: [{ id: "r1", name: "staff", color: "#89b4fa" }],
  memberRoles: {},
}));
fs.writeFileSync(path.join(tmp, "config.json"), JSON.stringify({ nomeDoServidor: "Lobby", senha: "teste", porta: PORT }, null, 2));
const { startServer } = await import(pathToFileURL(path.join(ROOT, "server.js")).href);
const srv = await startServer({ configPath: path.join(tmp, "config.json"), dataDir: path.join(tmp, "data"), log: () => {} });

let fails = 0;
const ok = (cond, msg) => { console.log((cond ? "  ok   " : "  FALHA ") + msg); if (!cond) fails++; };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await chromium.launch({ args: ["--mute-audio", "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"] });
async function login(host, key, name, friend = false) {
  // amiga: chega como pelo tunel (cf-connecting-ip), igual a um amigo de verdade; sem isso todo mundo daqui vira "dona"
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 }, reducedMotion: "reduce", permissions: ["clipboard-read", "clipboard-write"], extraHTTPHeaders: friend ? { "cf-connecting-ip": "203.0.113.7" } : {} });
  const p = await ctx.newPage();
  p.errs = [];
  p.on("pageerror", (e) => p.errs.push(e.message));
  await p.goto(`http://${host}:${PORT}`);
  await p.evaluate((k) => { localStorage.setItem("perfil", JSON.stringify({ chave: k })); localStorage.setItem("lobbySeenNotes", "99"); }, key);
  await p.goto(`http://${host}:${PORT}`);
  await p.waitForSelector("#login:not([hidden]) #nameInput", { state: "visible" });
  await p.fill("#nameInput", name);
  await p.fill("#passInput", "teste");
  await p.click("#loginForm button[type=submit]");
  await p.waitForSelector("#app:not([hidden])", { timeout: 15000 });
  await p.waitForFunction(() => typeof S !== "undefined" && S.me?.uid && S.channels?.length);
  await p.evaluate(() => document.querySelectorAll("dialog[open]").forEach((d) => d.close()));
  return p;
}
// a lista como a pessoa ve: [categoria, [canais...]]
const listOf = (p) => p.evaluate(() => {
  const out = [];
  for (const n of document.querySelector("#channels").children) {
    if (n.classList.contains("cat")) out.push([n.hidden ? "" : n.querySelector(".cat-toggle span").textContent, []]);
    else if (n.classList.contains("chan")) { if (!out.length) out.push(["", []]); out[out.length - 1][1].push(n.querySelector(".chan-name").textContent); }
  }
  return out;
});
const catNames = async (p) => (await listOf(p)).map((x) => x[0]).filter(Boolean);
const chansIn = async (p, cat) => (await listOf(p)).find((x) => x[0] === cat)?.[1] || [];
const until = async (fn, ms = 4000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await fn()) return true; await wait(100); } return false; };
const menuItems = (p) => p.$$eval(".ctx-menu > button", (b) => b.map((x) => x.textContent.trim()));

try {
  const ro = await login("localhost", RO_KEY, "Ro");
  const bia = await login("localhost", BIA_KEY, "Bia", true);
  ok(await ro.evaluate(() => !!S.me.owner) && !(await bia.evaluate(() => !!S.me.owner)), "Ro e a dona; Bia e amiga (sem poderes)");

  // 1) servidor antigo virou categorias de verdade, na mesma ordem; privado por cargo virou permissao
  ok((await catNames(ro)).join() === "Canais de texto,Equipe,Canais de voz", "categorias de verdade na ordem de antes: " + (await catNames(ro)).join(", "));
  ok((await chansIn(ro, "Equipe")).join() === "staff", "staff na categoria Equipe");
  ok(await ro.$eval('.chan[data-id="staff"] .chan-lk i', (i) => getComputedStyle(i).color === "rgb(249, 226, 175)"), "canal privado com cadeado amarelo");
  ok(!(await bia.$('.chan[data-id="staff"]')) && !(await catNames(bia)).includes("Equipe"), "Bia nao ve o canal privado (nem a categoria vazia para ela)");
  const r = await bia.evaluate(() => new Promise((res) => S.socket.emit("message", { channelId: "staff", text: "oi" }, res)));
  ok(r?.ok === false, "servidor recusa mensagem da Bia no canal privado");
  await ro.evaluate((u) => S.socket.emit("member-role", { uid: u, roleId: "r1", on: true }), uidOf(BIA_KEY));
  const gotRole = await until(async () => !!(await bia.$('.chan[data-id="staff"]')));
  ok(gotRole, "com o cargo staff, Bia passa a ver o canal staff");

  // 2) menu do servidor
  await ro.click("#serverMenuBtn");
  const srvItems = await ro.$$eval(".srv-menu > button", (b) => b.map((x) => x.textContent.trim()));
  ok(["Cargos", "Criar canal", "Criar categoria"].every((t) => srvItems.includes(t)), "menu do servidor: " + srvItems.join(" / "));
  await shot(ro, "canais-1-menu-servidor");
  await ro.click('.srv-menu > button:has-text("Criar categoria")');
  await ro.waitForSelector("#newCategory[open]");
  await ro.fill("#newCatName", "Jogos");
  await ro.click("#newCategory .cc-tg");
  await ro.click('#newCategory .cc-chip:has-text("staff")');
  await shot(ro, "canais-2-criar-categoria");
  await ro.click('#newCategory button[type=submit]');
  ok(await until(async () => (await catNames(ro)).includes("Jogos")), "categoria Jogos criada (aparece vazia para a dona)");
  ok(await ro.$eval('.cat[data-cat] .cat-lock', () => true).catch(() => false), "categoria privada com cadeado");

  // 3) + no titulo (passando o mouse) cria canal la dentro, ja privado (herda)
  const jogosCat = ro.locator('.cat:has(.cat-toggle span:text-is("Jogos"))');
  await jogosCat.hover();
  await wait(200);
  ok(await jogosCat.locator(".cat-add").evaluate((b) => getComputedStyle(b).opacity === "1"), "+ aparece ao passar o mouse na categoria");
  await jogosCat.locator(".cat-add").click();
  await ro.waitForSelector("#newChannel[open]");
  ok(/em Jogos/.test(await ro.textContent("#newChannel .cc-mt small")), "Criar canal: 'em Jogos'");
  ok(await ro.$eval("#newChannel .cc-tg input", (i) => i.checked), "canal novo em categoria privada ja vem privado");
  await ro.click('#newChannel .cc-type[data-type="voice"]');
  ok(await ro.$eval("#newChannel .cc-pre i", (i) => i.className.includes("speaker")) && (await ro.$eval("#newChannel .cc-type.on", (b) => b.dataset.type)) === "voice", "tipo Voz: marca Voz e o nome ganha o alto-falante");
  await ro.click('#newChannel .cc-type[data-type="text"]');
  const tsel = await ro.$$eval("#newChannel .cc-type", (bs) => bs.map((b) => b.dataset.type + ":" + b.classList.contains("on") + ":" + b.getAttribute("aria-checked")).join(" "));
  ok(tsel === "text:true:true voice:false:false", "tipo Texto: so Texto marcado (" + tsel + ")");
  await ro.fill("#newChannelName", "cla");
  await shot(ro, "canais-3-criar-canal");
  const dlg = await ro.$eval("#newChannel", (d) => { const r = d.getBoundingClientRect(); return { w: r.width, over: d.querySelector("form").scrollWidth > d.querySelector("form").clientWidth + 1 }; });
  ok(dlg.w <= 482 && !dlg.over, `janela Criar canal com 480px e nada saindo (${Math.round(dlg.w)})`);
  await ro.click('#newChannel button[type=submit]');
  ok(await until(async () => (await chansIn(ro, "Jogos")).includes("cla")), "canal cla criado dentro de Jogos");
  const claId = await ro.evaluate(() => S.channels.find((c) => c.name === "cla")?.id);
  ok(await ro.evaluate((id) => { const c = S.channels.find((x) => x.id === id); return c.private && c.synced; }, claId), "cla segue a categoria (sincronizado) e e privado");
  ok(await until(async () => (await chansIn(bia, "Jogos")).includes("cla")), "Bia (staff) ve Jogos > cla");

  // o canal novo abre sozinho logo depois de criado: espera abrir antes de arrastar (uma pessoa nao arrasta nesse meio segundo)
  ok(await until(() => ro.evaluate((id) => S.current === id, claId)), "canal novo abre sozinho para quem criou");
  await wait(400);
  // 4) arrastar: linha verde, mudar a ordem, levar para outra categoria, mover a categoria inteira
  const box = async (p, sel) => (await p.$(sel)).boundingBox();
  const drag = async (fromSel, toSel, frac, shotName, want = "line") => {
    // como uma pessoa: rola a lista ate o destino ficar no meio (na borda a lista rola sozinha enquanto arrasta)
    await ro.$eval(toSel, (x) => x.scrollIntoView({ block: "center", behavior: "instant" }));
    await wait(100);
    const a = await box(ro, fromSel), b = await box(ro, toSel);
    await ro.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
    if (process.env.DEBUG) await ro.evaluate(() => { window.__ev = []; if (!window.__inst) { window.__inst = 1; const n = document.querySelector("#channels"); for (const t of ["pointerdown", "pointerup", "pointercancel", "dragstart", "dragover", "drop", "dragend"]) n.addEventListener(t, (e) => { const l = window.__ev; const s = t + ":" + (e.target.className || e.target.tagName) + "@" + Math.round(e.clientY) + (e.target.isConnected ? "" : "(solto)"); if (l[l.length - 1] !== s) l.push(s); }, true); const r0 = renderChannels; renderChannels = function () { window.__ev.push("render"); return r0.apply(this, arguments); }; } });
    await ro.mouse.down();
    await ro.mouse.move(a.x + a.width / 2, a.y + a.height / 2 + 6, { steps: 3 });
    await ro.mouse.move(b.x + b.width / 2, b.y + b.height * frac, { steps: 8 });
    // o dragover de onde o mouse parou so chega no proximo movimento: um tremidinho de 1px, como a mao faz
    await ro.mouse.move(b.x + b.width / 2 + 1, b.y + b.height * frac);
    // o dragover chega um pouco depois do movimento: espera a marca aparecer (linha ou categoria)
    let marks;
    for (let i = 0; i < 10; i++) { marks = await ro.evaluate(() => ({ line: !!document.querySelector("#channels .cc-drop"), into: !!document.querySelector("#channels .cc-into"), lineColor: document.querySelector("#channels .cc-drop") ? getComputedStyle(document.querySelector("#channels .cc-drop")).backgroundColor : "" })); if (marks[want]) break; await wait(50); }
    if (shotName) await shot(ro, shotName);
    await ro.mouse.up();
    if (process.env.DEBUG) { await wait(200); console.log("   EV", (await ro.evaluate(() => window.__ev)).slice(-18).join(" | ")); }
    return marks;
  };
  let mk = await drag('.chan[data-id="memes"]', '.chan[data-id="geral"]', 0.2, "canais-4-arrastando");
  ok(mk.line && mk.lineColor === "rgb(166, 227, 161)", "arrastando: linha verde mostra onde cai");
  ok(await until(async () => (await chansIn(bia, "Canais de texto")).join() === "memes,geral,jogos"), "memes subiu para antes de geral (Bia ve): " + (await chansIn(bia, "Canais de texto")).join(", "));
  mk = await drag('.chan[data-id="jogos"]', '.cat:has(.cat-toggle span:text-is("Jogos"))', 0.5, "canais-4b-soltar-na-categoria", "into");
  ok(mk.into, "soltar no titulo da categoria marca a categoria inteira");
  ok(await until(async () => (await chansIn(ro, "Jogos")).join() === "jogos,cla"), "jogos foi para dentro de Jogos (no topo): " + (await chansIn(ro, "Jogos")).join(", "));
  await drag('.cat:has(.cat-toggle span:text-is("Canais de voz"))', '.cat:has(.cat-toggle span:text-is("Canais de texto"))', 0.2);
  ok(await until(async () => (await catNames(bia))[0] === "Canais de voz"), "categoria Canais de voz arrastada para o topo (Bia ve): " + (await catNames(bia)).join(", "));
  // amiga sem poderes nao arrasta
  ok(!(await bia.$('#channels [draggable="true"]')), "Bia (sem gerenciar canais) nao arrasta nada");

  // 5) clique direito no canal e na categoria
  await ro.click('.chan[data-id="geral"]', { button: "right" });
  const chItems = await menuItems(ro);
  ok(["Copiar link do canal", "RenomearF2", "Editar canal e permissões", "Duplicar canal", "Criar canal em Canais de texto", "Excluir #geral"].every((t) => chItems.includes(t)), "menu do canal: " + chItems.join(" / "));
  await shot(ro, "canais-5-clique-direito");
  await ro.click('.ctx-menu > button:has-text("Copiar link do canal")');
  const link = await ro.evaluate(() => navigator.clipboard.readText());
  ok(/#canal=geral$/.test(link), "link do canal copiado: " + link);
  await ro.click('.chan[data-id="geral"]', { button: "right" });
  await ro.click('.ctx-menu > button:has-text("Renomear")');
  ok(!!(await ro.$("#channels .cc-ren")), "renomear: campo direto na lista");
  await ro.fill("#channels .cc-ren", "geral-2");
  await ro.keyboard.press("Enter");
  ok(await until(async () => !!(await bia.$('.chan[data-id="geral"] .chan-name:text-is("geral-2")'))), "renomeado para geral-2 (Bia ve)");
  await ro.click('.chan[data-id="geral"]');
  await ro.click("#messages");
  await ro.keyboard.press("F2");
  ok(!!(await ro.$("#channels .cc-ren")), "F2 renomeia o canal aberto");
  await ro.keyboard.press("Escape");
  ok(!(await ro.$("#channels .cc-ren")), "Esc cancela o renomear");
  await ro.click('.cat:has(.cat-toggle span:text-is("Jogos"))', { button: "right" });
  const catItems = await menuItems(ro);
  ok(["Recolher categoria", "Criar canal", "RenomearF2", "Editar categoria e permissões", "Excluir categoria"].every((t) => catItems.includes(t)), "menu da categoria: " + catItems.join(" / "));
  await ro.keyboard.press("Escape");
  await ro.mouse.click(900, 500);
  await bia.click('.cat:has(.cat-toggle span:text-is("Jogos"))', { button: "right" });
  ok((await menuItems(bia)).join() === "Recolher categoria", "amiga: menu da categoria so com Recolher");
  await bia.mouse.click(900, 500);

  // 6) configuracoes: Simples - so a dona escreve em #geral-2
  // engrenagem: aparece passando o mouse num canal que nao e o aberto (visual aprovado)
  await ro.click('.chan[data-id="memes"]');
  await ro.hover('.chan[data-id="geral"]');
  await ro.click('.chan[data-id="geral"] .chan-gear');
  await ro.waitForSelector("#chanCfg[open]");
  await ro.click('#chanCfg .cc-seg button[data-mode="simple"]');
  ok((await ro.textContent("#chanCfg .cc-cb")).includes("Quem vê este canal") && (await ro.textContent("#chanCfg .cc-cb")).includes("Quem pode escrever"), "Simples: quem ve / quem pode escrever");
  ok((await ro.textContent("#chanCfg .cc-sync")).includes("Segue as permissões da categoria"), "aviso: segue a categoria");
  await ro.click('#chanCfg .cc-card:has-text("Quem pode escrever") .cc-o[data-v="1"]');
  ok((await ro.textContent("#chanCfg .cc-sync")).includes("deixa de seguir"), "mudou: avisa que deixa de seguir a categoria");
  await shot(ro, "canais-6-config-simples");
  const cfg = await ro.$eval("#chanCfg", (d) => { const r = d.getBoundingClientRect(); const cb = d.querySelector(".cc-cb"); return { w: Math.round(r.width), over: cb.scrollWidth > cb.clientWidth + 1, fits: r.bottom <= innerHeight && r.top >= 0 }; });
  ok(cfg.w <= 882 && !cfg.over && cfg.fits, `configuracoes com ate 880px, cabe na tela e nada sai para os lados (${cfg.w})`);
  await ro.click('#chanCfg button[type=submit]');
  ok(await until(() => bia.evaluate(() => S.channels.find((c) => c.id === "geral")?.my?.enviar === false)), "Bia perdeu o 'enviar' em #geral-2");
  await bia.click('.chan[data-id="geral"]');
  ok(await bia.$eval("#msgInput", (i) => i.disabled && /não tem permissão/.test(i.placeholder)), "campo de mensagem travado com aviso para a Bia");
  const r2 = await bia.evaluate(() => new Promise((res) => S.socket.emit("message", { channelId: "geral", text: "fura" }, res)));
  ok(r2?.ok === false && /permissão/.test(r2.erro || ""), "servidor recusa a mensagem dela: " + (r2?.erro || ""));
  const r3 = await ro.evaluate(() => new Promise((res) => S.socket.emit("message", { channelId: "geral", text: "aviso da dona" }, res)));
  ok(r3?.ok === true, "a dona continua escrevendo");

  // 7) Avancado: @todos sem reagir em #memes; Bia tenta reagir
  await ro.evaluate(() => new Promise((res) => S.socket.emit("message", { channelId: "memes", text: "reage aqui" }, res)));
  // engrenagem: aparece passando o mouse num canal que nao e o aberto (visual aprovado)
  await ro.click('.chan[data-id="geral"]');
  await ro.hover('.chan[data-id="memes"]');
  await ro.click('.chan[data-id="memes"] .chan-gear');
  await ro.waitForSelector("#chanCfg[open]");
  await ro.click('#chanCfg .cc-seg button[data-mode="adv"]');
  await ro.click('#chanCfg .cc-rl:has-text("@todos")');
  await ro.click('#chanCfg .cc-pr[data-perm="reagir"] button[data-v="-1"]');
  ok(await ro.$eval('#chanCfg .cc-pr[data-perm="reagir"] button.on', (b) => b.dataset.v === "-1"), "Avancado: reagir = negar para @todos");
  const tri = await ro.$eval('#chanCfg .cc-pr[data-perm="reagir"] .cc-tri', (t) => [...t.children].map((b) => `${Math.round(b.getBoundingClientRect().width)}x${Math.round(b.getBoundingClientRect().height)}`).join(","));
  ok(tri === "32x32,32x32,32x32", "botoes negar/herdar/permitir 32x32 (" + tri + ")");
  ok(!(await ro.textContent("#chanCfg .cc-perms")).includes("Entrar na sala"), "canal de texto nao mostra permissoes de voz");
  await shot(ro, "canais-7-config-avancado");
  await ro.click('#chanCfg button[type=submit]');
  await until(() => bia.evaluate(() => S.channels.find((c) => c.id === "memes")?.my?.reagir === false));
  const mid = await bia.evaluate(() => new Promise((res) => S.socket.emit("history", "memes", (l) => res(l[l.length - 1].id))));
  await bia.evaluate((id) => S.socket.emit("react", { channelId: "memes", id, emoji: "😂" }), mid);
  await wait(400);
  const reacted = await bia.evaluate((id) => new Promise((res) => S.socket.emit("history", "memes", (l) => res(!!l.find((m) => m.id === id)?.reactions))), mid);
  ok(!reacted, "servidor nao deixa a Bia reagir em #memes");

  // 8) sincronizar com a categoria de novo
  // engrenagem: aparece passando o mouse num canal que nao e o aberto (visual aprovado)
  await ro.click('.chan[data-id="memes"]');
  await ro.hover('.chan[data-id="geral"]');
  await ro.click('.chan[data-id="geral"] .chan-gear');
  await ro.waitForSelector("#chanCfg[open]");
  ok(!!(await ro.$("#chanCfg .cc-sync .cc-syncbtn")), "canal com permissoes proprias: botao Sincronizar");
  await ro.click("#chanCfg .cc-sync .cc-syncbtn");
  await ro.click('#chanCfg button[type=submit]');
  ok(await until(() => bia.evaluate(() => S.channels.find((c) => c.id === "geral")?.my?.enviar === true)), "sincronizou: Bia volta a escrever em #geral-2");

  // 9) voz: sem "entrar" a sala recusa; sem "falar" entra muda
  await ro.evaluate(() => S.socket.emit("channel-update", { id: "voz-2", perms: { "@all": { conectar: -1 } } }));
  await ro.evaluate(() => S.socket.emit("channel-update", { id: "voz-1", perms: { "@all": { falar: -1 } } }));
  await wait(400);
  const j2 = await bia.evaluate(() => new Promise((res) => S.socket.emit("voice-join", "voz-2", res)));
  ok(/permissão/.test(j2?.erro || ""), "sala sem 'entrar': recusa (" + (j2?.erro || "") + ")");
  await bia.evaluate(() => new Promise((res) => S.socket.emit("voice-join", "voz-1", res)));
  ok(await until(() => ro.evaluate((u) => !!S.voice["voz-1"]?.find((x) => x.uid === u)?.smute, uidOf(BIA_KEY))), "sala sem 'falar': Bia entra muda (smute)");

  // 10) excluir a categoria Jogos: canais ficam no topo, sem categoria, e continuam privados
  await ro.click('.cat:has(.cat-toggle span:text-is("Jogos"))', { button: "right" });
  await ro.click('.ctx-menu > button:has-text("Excluir categoria")');
  await ro.click('.lui-box .lui-btn:has-text("Excluir categoria")');
  ok(await until(async () => !(await catNames(ro)).includes("Jogos")), "categoria Jogos excluida");
  const topList = (await listOf(ro))[0];
  ok(topList[0] === "" && topList[1].includes("cla") && topList[1].includes("jogos"), "canais dela ficam no topo, sem categoria: " + topList[1].join(", "));
  ok(await ro.evaluate((id) => S.channels.find((c) => c.id === id)?.private, claId), "cla continua privado");
  await shot(ro, "canais-8-lista-final");

  // 11) link do canal: clicando no chat abre o canal dentro do Lobby; abrindo o endereco, o Lobby ja abre nele
  await bia.click('.chan[data-id="geral"]');
  await ro.evaluate((u) => new Promise((res) => S.socket.emit("message", { channelId: "geral", text: "olha: " + u }, res)), link.replace("geral", "memes"));
  await bia.click('#messages a[href*="#canal=memes"]');
  ok(await until(() => bia.evaluate(() => S.current === "memes")), "clicar no link do canal no chat abre o canal");
  await bia.goto("about:blank");
  await bia.goto(`http://localhost:${PORT}/#canal=jogos`);
  await bia.waitForSelector("#login:not([hidden]) #nameInput, #app:not([hidden])", { timeout: 15000 });
  if (await bia.$("#login:not([hidden])")) { await bia.fill("#passInput", "teste"); await bia.click("#loginForm button[type=submit]"); }
  ok(await until(() => bia.evaluate(() => typeof S !== "undefined" && S.current === "jogos"), 15000), "abrir o endereco com #canal=jogos ja abre o canal");

  ok(ro.errs.length === 0 && bia.errs.length === 0, "sem erros na pagina" + (ro.errs.length + bia.errs.length ? ": " + [...ro.errs, ...bia.errs].join(" | ") : ""));
} catch (e) { ok(false, "erro no teste: " + e.stack); }
finally {
  await browser.close();
  srv.close?.();
  fs.rmSync(tmp, { recursive: true, force: true });
}
console.log(fails ? `\n${fails} FALHA(S)` : "\nTudo ok");
process.exit(fails ? 1 : 0);
