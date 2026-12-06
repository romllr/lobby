// Barra lateral F + fonte 14 (beta-ui item 14 e regras gerais, aprovado 05-12-2026), no navegador de verdade
// (servidor local, dados temporarios, mudo):
//  - barra de canais: Conversas e Eventos como 2 botoes lado a lado no topo; canais em linhas de 36 px com bolinha
//    de 28 px e texto 14 px; titulo da secao 11 px maiusculo com setinha que gira ao fechar; selecionado com o
//    tracinho rosa 4x20 encostado na borda; nao lido continua com o tracinho 4x8;
//  - configuracoes do usuario e do servidor: mesma largura da barra de canais, mesmas linhas de 36 px com bolinha
//    de 28 px, titulo 11 px maiusculo com setinha que fecha a secao (sem esconder a aba aberta), mesmo tracinho rosa;
//    o titulo da pagina continua so com o nome da aba (o icone nao entra no texto);
//  - texto principal em 14 px (nomes, mensagens, canais, membros); subtextos menores e titulos grandes nao mudam;
//  - nenhum erro na pagina.
// SHOTS=<pasta> salva as telas.  Rodar: node tests/barra-lateral.test.mjs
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

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lobby-barra-"));
const PORT = 3095;
fs.writeFileSync(path.join(tmp, "config.json"), JSON.stringify({ nomeDoServidor: "Lobby", senha: "teste", porta: PORT }, null, 2));
const { startServer } = await import(pathToFileURL(path.join(ROOT, "server.js")).href);
const srv = await startServer({ configPath: path.join(tmp, "config.json"), dataDir: path.join(tmp, "data"), log: () => {} });

let fails = 0;
const ok = (cond, msg) => { console.log((cond ? "  ok   " : "  FALHA ") + msg); if (!cond) fails++; };
const browser = await chromium.launch({ args: ["--mute-audio"] });
const pages = [];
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
  await p.waitForFunction(() => typeof S !== "undefined" && S.me?.uid && S.channels?.length);
  await p.evaluate(() => document.querySelectorAll("dialog[open]").forEach((d) => d.close()));
  pages.push(p);
  return p;
}
const R = (b) => ({ x: Math.round(b.left), y: Math.round(b.top), w: Math.round(b.width), h: Math.round(b.height) });
try {
  const ro = await login("Ro", "chave-ro-barra-000000000000000001");
  const bia = await login("Bia", "chave-bia-barra-00000000000000002");
  for (let i = 0; i < 3; i++) await bia.evaluate((i) => new Promise((ok) => S.socket.emit("message", { channelId: "geral", text: "oi " + i }, ok)), i);
  await ro.evaluate(() => openChannel("geral"));
  await bia.evaluate(() => openChannel("geral"));
  await ro.waitForTimeout(500);
  if (SHOTS) await ro.locator("#sidebar").screenshot({ path: path.join(SHOTS, "barra-canais.png") });

  // ---- barra de canais
  const side = await ro.evaluate(() => {
    const sb = document.querySelector("#sidebar").getBoundingClientRect();
    const t = [...document.querySelectorAll("#channels > .side-tiles > .ev-row")];
    const chans = [...document.querySelectorAll("#channels .chan")];
    const act = document.querySelector("#channels .chan.active");
    const bar = act && getComputedStyle(act, "::before");
    const cat = document.querySelector("#channels .cat:not([hidden]) .cat-toggle span");
    const cs = cat && getComputedStyle(cat);
    return {
      sbx: Math.round(sb.left),
      tiles: t.map((x) => ({ txt: x.querySelector("span")?.textContent, ...JSON.parse(JSON.stringify(x.getBoundingClientRect())) })),
      rows: chans.map((c) => Math.round(c.getBoundingClientRect().height)),
      ic: chans.map((c) => Math.round(c.querySelector(".hash").getBoundingClientRect().width)),
      fs: chans.map((c) => getComputedStyle(c.querySelector(".chan-name")).fontSize),
      bar: bar && { w: bar.width, h: bar.height, x: Math.round(act.getBoundingClientRect().left + parseFloat(bar.left)) },
      cat: cs && { fs: cs.fontSize, tt: cs.textTransform },
      caret: !!document.querySelector("#channels .cat-pm i.ph-caret-down"),
    };
  });
  ok(side.tiles.length === 2 && side.tiles[0].txt === "Conversas" && side.tiles[1].txt === "Eventos", "Conversas e Eventos como 2 botoes no topo");
  ok(side.tiles.length === 2 && Math.round(side.tiles[0].top) === Math.round(side.tiles[1].top) && Math.abs(side.tiles[0].width - side.tiles[1].width) < 1 && Math.round(side.tiles[1].left - side.tiles[0].right) === 8, "os 2 botoes lado a lado, mesma largura, 8 px entre eles");
  ok(side.rows.length > 1 && side.rows.every((h) => h === 36), `linhas dos canais com 36 px (${[...new Set(side.rows)].join(", ")})`);
  ok(side.ic.every((w) => w === 28), `bolinha do icone com 28 px (${[...new Set(side.ic)].join(", ")})`);
  ok(side.fs.every((f) => f === "14px"), `nome do canal em 14 px (${[...new Set(side.fs)].join(", ")})`);
  ok(side.bar && side.bar.w === "4px" && side.bar.h === "20px" && side.bar.x === side.sbx, `selecionado: tracinho rosa 4x20 encostado na borda (${side.bar?.w}x${side.bar?.h} em x=${side.bar?.x}, barra em ${side.sbx})`);
  ok(side.cat && side.cat.fs === "11px" && side.cat.tt === "uppercase" && side.caret, `titulo da secao 11 px maiusculo com setinha (${side.cat?.fs} ${side.cat?.tt})`);
  // fechar a secao: setinha gira e os canais somem; abrir de novo
  const catName = await ro.evaluate(() => document.querySelector("#channels .cat:not([hidden]) .cat-toggle span")?.textContent);
  const before = await ro.$$eval("#channels .chan", (l) => l.length);
  await ro.click("#channels .cat:not([hidden]) .cat-pm");
  await ro.waitForTimeout(350);
  const closed = await ro.evaluate(() => { const c = document.querySelector("#channels .cat.closed"); const i = c?.querySelector(".cat-pm i"); return { n: document.querySelectorAll("#channels .chan").length, rot: i ? getComputedStyle(i).transform : "" }; });
  ok(closed.n < before && closed.rot !== "none" && closed.rot !== "", `secao "${catName}" fecha: canais somem e a setinha gira (${before} -> ${closed.n})`);
  await ro.click("#channels .cat.closed .cat-pm");
  await ro.waitForTimeout(350);
  ok((await ro.$$eval("#channels .chan", (l) => l.length)) === before, "abrir de novo: canais voltam");
  // nao lido: tracinho 4x8 (o item 5 continua)
  await bia.evaluate(() => new Promise((ok) => S.socket.emit("message", { channelId: S.channels.find((c) => c.type === "text" && c.id !== "geral").id, text: "novidade" }, ok)));
  await ro.waitForTimeout(500);
  const un = await ro.evaluate(() => { const b = document.querySelector("#channels .chan.unread:not(.active)"); if (!b) return null; const p = getComputedStyle(b, "::before"); return { w: p.width, h: p.height, peso: +getComputedStyle(b).fontWeight }; });
  ok(un && un.w === "4px" && un.h === "8px" && un.peso >= 600, `canal nao lido em negrito com o tracinho 4x8 (${un?.w}x${un?.h}, peso ${un?.peso})`);

  // ---- texto principal 14 px (subtexto e titulos nao mudam)
  const f = await ro.evaluate(() => {
    const fs = (s) => { const e = document.querySelector(s); return e ? getComputedStyle(e).fontSize : null; };
    return { body: getComputedStyle(document.body).fontSize, msg: fs(".msg .body"), nick: fs(".msg .nick .nt, .msg .nick"), mem: fs(".members li.member .m-name"), time: fs(".msg .meta time"), topo: fs(".topbar h3"), comp: fs("#composer textarea, .composer textarea") };
  });
  ok(f.body === "14px" && f.msg === "14px" && f.nick === "14px" && f.mem === "14px" && f.comp === "14px", `texto principal em 14 px (corpo ${f.body}, mensagem ${f.msg}, nome ${f.nick}, membros ${f.mem}, caixa ${f.comp})`);
  ok(f.time === "12px" && parseFloat(f.topo) >= 20, `subtexto e titulo nao mudam (horario ${f.time}, titulo do canal ${f.topo})`);

  // ---- configuracoes do usuario: mesmo padrao
  const sideW = await ro.evaluate(() => Math.round(document.querySelector("#sidebar").getBoundingClientRect().width));
  await ro.evaluate(() => document.querySelector("#settings").showModal());
  await ro.click('#settings .tabs button[data-pane="tema"]');
  await ro.waitForTimeout(400);
  if (SHOTS) await ro.screenshot({ path: path.join(SHOTS, "config-usuario.png") });
  const set = await ro.evaluate(() => {
    const s = document.querySelector("#settings .set-side").getBoundingClientRect();
    const tabs = [...document.querySelectorAll("#settings .tabs.vertical button")].filter((b) => b.offsetParent);
    const on = document.querySelector("#settings .tabs.vertical button.on");
    const bar = getComputedStyle(on, "::before");
    const cat = getComputedStyle(document.querySelector("#settings .set-cat"));
    return { w: Math.round(s.width), x: Math.round(s.left), rows: tabs.map((b) => Math.round(b.getBoundingClientRect().height)), ic: tabs.map((b) => Math.round(b.querySelector(".tab-ic")?.getBoundingClientRect().width || 0)),
      fs: tabs.map((b) => getComputedStyle(b).fontSize), bar: { w: bar.width, h: bar.height, x: Math.round(on.getBoundingClientRect().left + parseFloat(bar.left)) }, cat: { fs: cat.fontSize, tt: cat.textTransform }, title: document.querySelector("#setTitle").textContent };
  });
  ok(set.w === sideW, `configuracoes: barra com a mesma largura da barra de canais (${set.w} x ${sideW})`);
  ok(set.rows.every((h) => h === 36) && set.ic.every((w) => w === 28) && set.fs.every((x) => x === "14px"), `configuracoes: linhas 36 px, bolinha 28 px, texto 14 px (${[...new Set(set.rows)]} / ${[...new Set(set.ic)]} / ${[...new Set(set.fs)]})`);
  ok(set.bar.w === "4px" && set.bar.h === "20px" && set.bar.x === set.x, `configuracoes: aba aberta com o tracinho rosa 4x20 na borda (${set.bar.w}x${set.bar.h}, x=${set.bar.x} / ${set.x})`);
  ok(set.cat.fs === "11px" && set.cat.tt === "uppercase", `configuracoes: titulo da secao 11 px maiusculo (${set.cat.fs})`);
  ok(set.title === "Aparência", `titulo da pagina so com o nome da aba ("${set.title}")`);
  // fechar "Minha conta" (a aba aberta e outra): some o Perfil; fechar a secao da aba aberta nao esconde a aba
  await ro.click("#settings .set-cat >> nth=0");
  await ro.waitForTimeout(250);
  const perfilVis = await ro.evaluate(() => !!document.querySelector('#settings .tabs button[data-pane="perfil"]').offsetParent);
  await ro.click("#settings .set-cat >> nth=1");
  await ro.waitForTimeout(250);
  const temaVis = await ro.evaluate(() => !!document.querySelector('#settings .tabs button[data-pane="tema"]').offsetParent);
  ok(!perfilVis && temaVis, "titulo da secao fecha as abas dela, sem esconder a aba aberta");
  await ro.click("#settings .set-cat >> nth=0");
  await ro.evaluate(() => document.querySelector("#settings").close());

  // ---- configuracoes do servidor: mesmo padrao
  await ro.evaluate(() => openServerSettings());
  await ro.waitForTimeout(300);
  await ro.click('#serverSettings .tabs button[data-pane="cargos"]');
  await ro.waitForTimeout(300);
  if (SHOTS) await ro.screenshot({ path: path.join(SHOTS, "config-servidor.png") });
  const srvSet = await ro.evaluate(() => {
    const tabs = [...document.querySelectorAll("#serverSettings .tabs.vertical button")].filter((b) => b.offsetParent);
    return { w: Math.round(document.querySelector("#serverSettings .set-side").getBoundingClientRect().width), rows: tabs.map((b) => Math.round(b.getBoundingClientRect().height)), title: document.querySelector("#srvSetTitle").textContent };
  });
  ok(srvSet.w === sideW && srvSet.rows.every((h) => h === 36), `servidor: mesma largura e linhas de 36 px (${srvSet.w}, ${[...new Set(srvSet.rows)]})`);
  ok(srvSet.title === "Cargos", `servidor: titulo so com o nome da aba ("${srvSet.title}")`);
  const errs = pages.flatMap((p) => p.errs);
  ok(!errs.length, "nenhum erro na pagina" + (errs.length ? ": " + errs.join(" | ") : ""));
} catch (e) {
  console.log("  FALHA " + e.message);
  fails++;
}
await browser.close();
await srv?.close?.();
console.log(fails ? `\n${fails} falha(s)` : "\ntudo ok");
process.exit(fails ? 1 : 0);
