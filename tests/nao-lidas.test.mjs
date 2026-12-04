// Nao lidas nos canais (beta-ui item 5, A estilo Discord), no navegador de verdade (servidor local, dados temporarios, mudo):
//  - mensagem nova em outro canal: nome branco + tracinho; mencao = numero vermelho; "(N)" no titulo
//  - fica salvo no servidor: recarregar a pagina mantem; o que chega com o app fechado tambem conta
//  - abrir o canal: faixa "N mensagens novas desde HH:MM · Marcar como lida" + linha NOVAS; marcar como lida limpa e continua limpo
//  - canal silenciado nao mostra nada; canal novo para a pessoa comeca lido (sem enxurrada)
// SHOTS=<pasta> salva as telas.  Rodar: node tests/nao-lidas.test.mjs
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const PW = process.env.PLAYWRIGHT_PATH || path.join(os.homedir(), "motion-studio/node_modules/playwright/index.js");
const pwMod = await import(pathToFileURL(PW).href);
const { chromium } = pwMod.default ?? pwMod;
const SHOTS = process.env.SHOTS || "";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lobby-naolidas-"));
const PORT = 3087;
fs.writeFileSync(path.join(tmp, "config.json"), JSON.stringify({ nomeDoServidor: "Lobby", senha: "teste", porta: PORT }, null, 2));
const { startServer } = await import(pathToFileURL(path.join(ROOT, "server.js")).href);
const srv = await startServer({ configPath: path.join(tmp, "config.json"), dataDir: path.join(tmp, "data"), log: () => {} });

let fails = 0;
const ok = (cond, msg) => { console.log((cond ? "  ok   " : "  FALHA ") + msg); if (!cond) fails++; };
const browser = await chromium.launch({ args: ["--mute-audio"] });
async function login(name, chave, ctx) {
  ctx ||= await browser.newContext({ viewport: { width: 1280, height: 820 } });
  const p = await ctx.newPage();
  p.errs = [];
  p.on("pageerror", (e) => p.errs.push(e.message));
  await p.goto(`http://localhost:${PORT}`);
  await p.evaluate((k) => { localStorage.setItem("perfil", JSON.stringify({ chave: k })); localStorage.setItem("lobbySeenNotes", "99"); }, chave);
  await p.goto(`http://localhost:${PORT}`);
  const form = await p.waitForSelector("#login:not([hidden]) #nameInput", { state: "visible", timeout: 5000 }).catch(() => null);
  if (form) {
    await p.fill("#nameInput", name);
    await p.fill("#passInput", "teste");
    await p.click("#loginForm button[type=submit]");
  }
  await p.waitForSelector("#app:not([hidden])", { timeout: 15000 });
  await p.waitForFunction(() => typeof S !== "undefined" && S.me?.uid);
  await p.evaluate(() => document.querySelectorAll("dialog[open]").forEach((d) => d.close()));
  p.ctx = ctx;
  return p;
}
const send = (p, channelId, text) => p.evaluate(([c, t]) => new Promise((r) => S.socket.emit("message", { channelId: c, text: t }, r)), [channelId, text]);
const row = (p, id) => p.evaluate((id) => {
  const b = [...document.querySelectorAll(".chan")].find((x) => x.querySelector(".chan-name")?.textContent === id);
  if (!b) return null;
  const pill = getComputedStyle(b, "::before");
  return { unread: b.classList.contains("unread"), mention: b.querySelector(".chan-mention")?.textContent || "", pillH: pill.height, pillW: pill.width, weight: getComputedStyle(b).fontWeight };
}, id);
try {
  let ro = await login("Ro", "chave-ro-naolidas-0000000000001");
  const bia = await login("Bia", "chave-bia-naolidas-000000000002");
  await ro.evaluate(() => openChannel("geral"));
  await bia.evaluate(() => openChannel("memes"));
  await ro.waitForTimeout(300);
  ok((await row(ro, "memes"))?.unread === false, "canal novo para a pessoa comeca lido (sem enxurrada)");

  // 3 mensagens no #memes, uma me mencionando
  await send(bia, "memes", "oi gente");
  await send(bia, "memes", "olha esse meme");
  await send(bia, "memes", "@Ro vem ver");
  await ro.waitForTimeout(500);
  let r = await row(ro, "memes");
  ok(r?.unread && r.pillH === "8px" && r.pillW === "4px" && Number(r.weight) >= 600, `#memes nao lido: branco, negrito e tracinho 4x8 (${r?.pillW}x${r?.pillH}, peso ${r?.weight})`);
  ok(r?.mention === "1", `mencao mostra numero vermelho "1" (veio "${r?.mention}")`);
  ok((await ro.title()).startsWith("(3) "), `"(3)" no titulo (${await ro.title()})`);
  if (SHOTS) await ro.screenshot({ path: path.join(SHOTS, "naolidas-lista.png") });

  // reabrir o app (recarregar): continua nao lido, com o numero certo
  await ro.reload();
  await ro.waitForFunction(() => typeof S !== "undefined" && S.me?.uid);
  await ro.waitForTimeout(500);
  r = await row(ro, "memes");
  ok(r?.unread && r.mention === "1", "recarregou: #memes continua nao lido e com a mencao");
  ok((await ro.title()).startsWith("(3) "), "recarregou: titulo continua (3)");

  // app fechado: chegam mais 2; ao abrir de novo, conta 5
  const ctx = ro.ctx;
  await ro.close();
  await send(bia, "memes", "mais uma");
  await send(bia, "memes", "e outra");
  ro = await login("Ro", "chave-ro-naolidas-0000000000001", ctx);
  await ro.waitForTimeout(500);
  ok((await ro.title()).startsWith("(5) "), `chegou com o app fechado: conta 5 (${await ro.title()})`);

  // abrir o canal: faixa azul + linha NOVAS
  await ro.evaluate(() => openChannel("memes"));
  await ro.waitForSelector("#messages .msg", { timeout: 5000 });
  await ro.waitForTimeout(400);
  const band = await ro.evaluate(() => {
    const b = document.querySelector("#unreadBand");
    const r = b?.getBoundingClientRect();
    return { shown: !!b && !b.hidden, txt: b?.querySelector(".ub-txt")?.textContent || "", btn: b?.querySelector(".ub-read")?.textContent || "", h: r?.height, bg: b && getComputedStyle(b).backgroundColor,
      divider: document.querySelector("#messages .new-divider span")?.textContent || "", noOverflow: b ? b.scrollWidth <= b.clientWidth + 1 : false };
  });
  ok(band.shown && /^5 mensagens novas desde \d\d:\d\d$/.test(band.txt) && band.btn === "Marcar como lida", `faixa: "${band.txt} · ${band.btn}"`);
  ok(band.h === 32 && band.bg === "rgb(59, 91, 219)" && band.noOverflow, `faixa azul de 32px sem cortar (${band.h}px, ${band.bg})`);
  ok(band.divider === "NOVAS", `linha NOVAS onde parei ("${band.divider}")`);
  ok(!(await ro.title()).startsWith("("), "abriu o canal: titulo sem numero");
  if (SHOTS) await ro.screenshot({ path: path.join(SHOTS, "naolidas-faixa.png") });
  await ro.click("#unreadBand .ub-read");
  await ro.waitForTimeout(300);
  ok(await ro.evaluate(() => document.querySelector("#unreadBand").hidden && !document.querySelector("#messages .new-divider")), "Marcar como lida: faixa e linha somem");

  // lido fica salvo: sai do canal, recarrega e continua lido
  await ro.evaluate(() => openChannel("geral"));
  await ro.reload();
  await ro.waitForFunction(() => typeof S !== "undefined" && S.me?.uid);
  await ro.waitForTimeout(500);
  ok((await row(ro, "memes"))?.unread === false, "recarregou depois de ler: #memes continua lido");

  // silenciado: nao mostra nada nem conta no titulo
  await ro.evaluate(() => setNotifMode("jogos", "none"));
  await send(bia, "jogos", "alguem joga?");
  await ro.waitForTimeout(500);
  r = await row(ro, "jogos");
  ok(r && r.pillH !== "8px" && !r.mention, "canal silenciado: sem tracinho nem numero");
  ok(!(await ro.title()).startsWith("("), "canal silenciado nao conta no titulo");

  ok(ro.errs.length === 0 && bia.errs.length === 0, "sem erros na pagina" + (ro.errs.length ? ": " + ro.errs.join(" | ") : ""));
} catch (e) { ok(false, "erro no teste: " + e.stack); }
finally {
  await browser.close();
  srv.close?.();
  fs.rmSync(tmp, { recursive: true, force: true });
}
console.log(fails ? `\n${fails} FALHA(S)` : "\nTudo ok");
process.exit(fails ? 1 : 0);
