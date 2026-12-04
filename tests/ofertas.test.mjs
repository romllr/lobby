// Bot Ofertas (beta-ui item 4, aprovado T: ticket escuro + ficha, canhoto verde), no navegador, servidor local,
// tudo mudo e SEM internet (a Steam e as capas sao de mentira, servidas pelo proprio teste):
//  - ?quero <jogo> anota na lista de desejos; ja em promocao -> o bot posta o ticket no canal das promocoes e marca quem quer
//  - ticket: capa, loja, "termina em N dias", nome, generos, analises/metacritic/lancamento, preco antigo e novo,
//    quem do grupo joga, canhoto -55% com "abrir Steam" que vai DIRETO para a loja (nunca gg.deals)
//  - medidas: 700px, capa 144, canhoto 112, nada sai do cartao; sem dado da Steam, o quadradinho nao aparece
//  - ?desejos lista; ?naoquero tira; jogo que nao existe: avisa; jogo sem promocao: nao posta; sem erros
// SHOTS=<pasta> salva as telas.  Rodar: node tests/ofertas.test.mjs
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const PW = process.env.PLAYWRIGHT_PATH || path.join(os.homedir(), "motion-studio/node_modules/playwright/index.js");
const pwMod = await import(pathToFileURL(PW).href);
const { chromium } = pwMod.default ?? pwMod;
const SHOTS = process.env.SHOTS || "";

// ---- Steam de mentira (o servidor roda neste mesmo processo e usa o fetch global)
const ELDEN = 1245620, STARDEW = 413150;
const steamCalls = [];
const realFetch = globalThis.fetch;
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { "Content-Type": "application/json" } });
globalThis.fetch = async (url, opts) => {
  const u = String(url);
  if (!/steampowered\.com/.test(u)) return realFetch(url, opts);
  steamCalls.push(u);
  if (u.includes("storesearch")) {
    const term = decodeURIComponent(new URL(u).searchParams.get("term") || "").toLowerCase();
    if (term.includes("elden")) return json({ items: [{ id: ELDEN, name: "ELDEN RING" }] });
    if (term.includes("stardew")) return json({ items: [{ id: STARDEW, name: "Stardew Valley" }] });
    return json({ items: [] });
  }
  if (u.includes("appdetails") && u.includes("filters=price_overview")) {
    const out = {};
    if (u.includes(String(ELDEN))) out[ELDEN] = { success: true, data: { price_overview: { discount_percent: 55, final: 10345, initial: 22990, final_formatted: "R$ 103,45", initial_formatted: "R$ 229,90" } } };
    if (u.includes(String(STARDEW))) out[STARDEW] = { success: true, data: { price_overview: { discount_percent: 0, final: 2499, initial: 2499, final_formatted: "R$ 24,99", initial_formatted: "R$ 24,99" } } };
    return json(out);
  }
  if (u.includes("appdetails")) return json({ [ELDEN]: { success: true, data: { genres: [{ description: "Ação" }, { description: "RPG" }], release_date: { date: "24 fev. 2022" }, metacritic: { score: 94 } } } });
  if (u.includes("appreviews")) return json({ query_summary: { total_positive: 920, total_reviews: 1000 } });
  if (u.includes("IStoreBrowseService")) return json({ response: { store_items: [{ best_purchase_option: { active_discounts: [{ discount_end_date: Math.floor(Date.now() / 1000 + 2.5 * 86400) }] } }] } });
  if (u.includes("GetNewsForApp")) return json({ appnews: { newsitems: [] } });
  return json({}, 404);
};

const PORT = 3097;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lobby-ofertas-"));
fs.writeFileSync(path.join(tmp, "config.json"), JSON.stringify({ nomeDoServidor: "Lobby", senha: "teste", porta: PORT }, null, 2));
const { startServer } = await import(pathToFileURL(path.join(ROOT, "server.js")).href);
const srv = await startServer({ configPath: path.join(tmp, "config.json"), dataDir: path.join(tmp, "data"), log: () => {} });

let fails = 0;
const ok = (cond, msg) => { console.log((cond ? "  ok   " : "  FALHA ") + msg); if (!cond) fails++; };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 5000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await fn()) return true; await wait(100); } return false; };
// capa de mentira (as capas vem do CDN da Steam; no teste nada sai daqui)
const COVER = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="600" height="900"><rect width="600" height="900" fill="#3b2a14"/><text x="40" y="200" font-size="80" fill="#f9e2af">ELDEN</text></svg>`);
const browser = await chromium.launch({ args: ["--mute-audio"] });
async function login(key, name, friend) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 }, reducedMotion: "reduce", extraHTTPHeaders: friend ? { "cf-connecting-ip": "203.0.113.9" } : {} });
  await ctx.route(/steamstatic\.com|steampowered\.com/, (r) => r.fulfill({ status: 200, contentType: "image/svg+xml", body: COVER }));
  const p = await ctx.newPage();
  p.errs = [];
  p.on("pageerror", (e) => p.errs.push(e.message));
  await p.goto(`http://localhost:${PORT}`);
  await p.evaluate((k) => { localStorage.setItem("perfil", JSON.stringify({ chave: k })); localStorage.setItem("lobbySeenNotes", "99"); }, key);
  await p.goto(`http://localhost:${PORT}`);
  await p.waitForSelector("#login:not([hidden]) #nameInput", { state: "visible" });
  await p.fill("#nameInput", name);
  await p.fill("#passInput", "teste");
  await p.click("#loginForm button[type=submit]");
  await p.waitForSelector("#app:not([hidden])", { timeout: 15000 });
  await p.waitForFunction(() => typeof S !== "undefined" && S.me?.uid && S.channels?.length);
  await p.evaluate(() => document.querySelectorAll("dialog[open]").forEach((d) => d.close()));
  return p;
}
const send = async (p, text) => { await p.fill("#msgInput", text); await p.keyboard.press("Enter"); };
// ultima resposta do bot Ofertas que aparece na tela (mensagens seguidas do mesmo bot ficam agrupadas, sem o nome)
const lastBot = (p) => p.evaluate(() => { const m = (S.messages[S.current] || []).filter((x) => x.authorKey === "bot:ofertas").pop(); if (!m) return ""; const r = document.querySelector(`#messages [data-mid="${CSS.escape(m.id)}"]`); return r ? r.innerText : ""; });

try {
  const ro = await login("chave-ro-ofertas-000000000001", "Ro");
  const bia = await login("chave-bia-ofertas-00000000001", "Bia", true);
  // a dona escolhe o canal das promocoes (configuracoes do servidor); Bia esta jogando Elden Ring
  await ro.evaluate(() => S.socket.emit("steam-channel", "geral"));
  await bia.evaluate(() => S.socket.emit("activity", { name: "Elden Ring" }));
  await ro.click('.chan[data-id="geral"]');
  await bia.click('.chan[data-id="geral"]');

  // ?quero de um jogo que nao existe
  await send(ro, "?quero xyzjogoinexistente");
  ok(await until(async () => /Não achei/.test(await lastBot(ro))), "?quero de jogo que nao existe: o bot avisa");
  // ?quero de jogo sem promocao: anota e nao posta cartao
  await send(bia, "?quero Stardew Valley");
  ok(await until(async () => /Anotado, Bia/.test(await lastBot(bia))), "?quero Stardew Valley: anotado");
  await wait(600);
  ok(!(await ro.$("#messages .deal-tk")), "jogo sem promocao: nenhum cartao");
  // ?quero de jogo em promocao: anota e posta o ticket marcando quem quer
  await send(ro, "?quero Elden Ring");
  ok(await until(async () => !!(await ro.$("#messages .deal-tk"))), "Elden Ring em promocao: o bot Ofertas posta o ticket");
  ok(await until(async () => !!(await bia.$("#messages .deal-tk"))), "todo mundo do canal ve o ticket");
  const row = await ro.evaluate(() => { const r = document.querySelector("#messages .deal-tk").closest("[data-mid]"); const m = S.messages[S.current].find((x) => x.id === r.dataset.mid); return { author: m.authorKey, shown: r.innerText, html: r.outerHTML.replace(/<div class="deal-tk">[\s\S]*$/, "").slice(0, 900), mtext: m.text }; });
  if (process.env.DEBUG) console.log(row.mtext, "|", row.html);
  ok(row.author === "bot:ofertas" && /@Ro o jogo da sua lista entrou em promoção!/.test(row.shown), "marca quem pediu (bot Ofertas): " + row.shown.split(/\n/).find((l) => /@Ro/.test(l)));
  ok(await ro.evaluate(() => S.messages[S.current].some((m) => m.authorKey === "bot:ofertas" && (m.mentions || []).includes(S.me.uid))), "a mensagem menciona a Ro (notificacao de mencao)");
  const tk = await ro.evaluate(() => {
    const t = document.querySelector("#messages .deal-tk");
    const R = (s) => t.querySelector(s)?.getBoundingClientRect();
    const go = t.querySelector(".deal-go");
    return {
      w: Math.round(t.getBoundingClientRect().width), cov: Math.round(R(".deal-cov").width), stub: Math.round(R(".deal-stub").width),
      top: t.querySelector(".deal-top").textContent, title: t.querySelector("h3").textContent, tags: [...t.querySelectorAll(".deal-tags span")].map((x) => x.textContent).join(","),
      stats: [...t.querySelectorAll(".deal-stats div")].map((d) => d.textContent).join(" | "), was: t.querySelector(".deal-price s")?.textContent, now: t.querySelector(".deal-price > b").textContent,
      off: t.querySelector(".deal-stub > b").textContent, href: go.href, tgt: go.target, covHref: t.querySelector(".deal-cov").href, players: t.querySelector(".deal-players")?.textContent || "", avH: (() => { const a = t.querySelector(".deal-avs .avatar"); return a && getComputedStyle(a).visibility === "visible" ? a.getBoundingClientRect().height : 0; })(),
      over: [...t.querySelectorAll("*")].some((x) => x.scrollWidth > x.clientWidth + 1 && getComputedStyle(x).overflow !== "visible" && !["S", "B", "SMALL"].includes(x.tagName)),
      stubColor: getComputedStyle(t.querySelector(".deal-stub")).backgroundColor, h: Math.round(t.getBoundingClientRect().height), covH: Math.round(R(".deal-cov").height),
    };
  });
  ok(tk.w <= 700 && tk.cov === 144 && tk.stub === 112, `medidas: ${tk.w}px, capa ${tk.cov}, canhoto ${tk.stub}`);
  ok(tk.covH === tk.h, `capa na altura do ticket (${tk.covH}/${tk.h})`);
  ok(/STEAM/i.test(tk.top) && /termina em [23] dias/i.test(tk.top), "loja e prazo: " + tk.top);
  ok(tk.title === "ELDEN RING" && tk.tags === "Ação,RPG", `nome e generos: ${tk.title} / ${tk.tags}`);
  ok(tk.stats === "Análises92% positivas | Metacritic94 | Lançamento2022", "ficha: " + tk.stats);
  ok(tk.was === "R$ 229,90" && tk.now === "R$ 103,45" && tk.off === "-55%", `preco: ${tk.was} -> ${tk.now} (${tk.off})`);
  ok(tk.href === `https://store.steampowered.com/app/${ELDEN}/` && tk.covHref === tk.href && tk.tgt === "_blank" && !/gg\.deals/.test(tk.href + tk.covHref), "abrir Steam vai direto para a loja: " + tk.href);
  ok(/1 amigo joga/.test(tk.players), "quem do grupo joga: " + tk.players);
  ok(tk.avH >= 20, "avatar de quem joga aparece (altura " + tk.avH + ")");
  ok(tk.stubColor === "rgb(166, 227, 161)", "canhoto verde");
  ok(!tk.over, "nada sai do cartao");
  if (SHOTS) { await (await ro.$("#messages .deal-tk")).scrollIntoViewIfNeeded(); await ro.screenshot({ path: path.join(SHOTS, "ofertas-1-ticket.png") }); }

  // o mesmo desconto nao posta de novo
  const n0 = await ro.$$eval("#messages .deal-tk", (x) => x.length);
  await send(bia, "?quero Elden Ring");
  await until(async () => /Anotado, Bia/.test(await lastBot(bia)));
  await wait(600);
  ok((await ro.$$eval("#messages .deal-tk", (x) => x.length)) === n0, "a mesma promocao nao e postada duas vezes");
  // ?desejos e ?naoquero
  await send(ro, "?desejos");
  ok(await until(async () => /Lista de desejos do grupo: .*Stardew Valley \(Bia\).*ELDEN RING \(Ro, Bia\)|Lista de desejos do grupo: .*ELDEN RING \(Ro, Bia\).*Stardew Valley \(Bia\)/.test(await lastBot(ro))), "?desejos lista o grupo: " + (await lastBot(ro)).slice(0, 120));
  await send(bia, "?naoquero Stardew Valley");
  ok(await until(async () => /Tirei Stardew Valley/.test(await lastBot(bia))), "?naoquero tira da lista");
  // reabrir: o ticket continua (fica salvo); sem dado da Steam o quadradinho nao aparece
  await ro.reload();
  await ro.waitForFunction(() => typeof S !== "undefined" && S.me?.uid && S.channels?.length);
  await ro.evaluate(() => document.querySelectorAll("dialog[open]").forEach((d) => d.close()));
  await ro.click('.chan[data-id="geral"]');
  ok(await until(async () => !!(await ro.$("#messages .deal-tk"))), "depois de recarregar o ticket continua");
  const less = await ro.evaluate(() => { const st = { kind: "sale", v: 2, appid: 1, title: "Sem Ficha", url: "https://store.steampowered.com/app/1/", price: "R$ 1,00", was: "R$ 2,00", off: 50 }; const t = dealTicket(st); document.body.append(t); const r = { stats: t.querySelectorAll(".deal-stats div").length, tags: !!t.querySelector(".deal-tags"), ends: /termina/.test(t.textContent) }; t.remove(); return r; });
  ok(less.stats === 0 && !less.tags && !less.ends, "sem dado da Steam: nada inventado (sem quadradinhos, generos ou prazo)");
  ok(!steamCalls.some((u) => /gg\.deals/.test(u)), "nenhuma chamada ao gg.deals");
  ok(ro.errs.length === 0 && bia.errs.length === 0, "sem erros na pagina" + (ro.errs.length + bia.errs.length ? ": " + [...ro.errs, ...bia.errs].join(" | ") : ""));
} catch (e) { ok(false, "erro no teste: " + e.stack); }
finally {
  await browser.close();
  srv.close?.();
  fs.rmSync(tmp, { recursive: true, force: true });
}
console.log(fails ? `\n${fails} FALHA(S)` : "\nTudo ok");
process.exit(fails ? 1 : 0);
