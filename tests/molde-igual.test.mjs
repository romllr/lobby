// Molde igual dentro do servidor (beta-ui item 22, pedido dela 06-12-2026: "a unica coisa que muda e o conteudo").
// Trocando entre canal de texto, canal sem topico, canal de musica, conversa privada e sala de voz (fora e dentro da call):
//  - a barra lateral (largura, fundo, topo, painel de baixo) e a barra de cima (altura, botoes) ficam no mesmo lugar e com a mesma cor;
//  - o nome do canal no topo fica sempre no mesmo x (o icone #, @, nota ou alto-falante numa caixa fixa);
//  - a area principal tem o mesmo fundo no texto e na voz;
//  - o icone do canal de musica na lista tem a mesma cor dos outros canais.
// Servidor local, dados temporarios, mudo.  Rodar: node tests/molde-igual.test.mjs
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const SHOTS = process.env.SHOTS || "";
const PW = process.env.PLAYWRIGHT_PATH || path.join(os.homedir(), "motion-studio/node_modules/playwright/index.js");
const pwMod = await import(pathToFileURL(PW).href);
const { chromium } = pwMod.default ?? pwMod;

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lobby-molde-"));
const PORT = 3094;
fs.writeFileSync(path.join(tmp, "config.json"), JSON.stringify({ nomeDoServidor: "Lobby", senha: "teste", porta: PORT }, null, 2));
const { startServer } = await import(pathToFileURL(path.join(ROOT, "server.js")).href);
const srv = await startServer({ configPath: path.join(tmp, "config.json"), dataDir: path.join(tmp, "data"), log: () => {} });

let fails = 0;
const ok = (cond, msg) => { console.log((cond ? "  ok   " : "  FALHA ") + msg); if (!cond) fails++; };
const browser = await chromium.launch({ args: ["--mute-audio", "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"] });
async function login(name, chave) {
  const p = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" })).newPage();
  p.errs = [];
  p.on("pageerror", (e) => p.errs.push(e.message));
  await p.goto(`http://localhost:${PORT}`);
  await p.evaluate((k) => { localStorage.setItem("perfil", JSON.stringify({ chave: k })); localStorage.setItem("lobbySeenNotes", "99"); }, chave);
  await p.goto(`http://localhost:${PORT}`);
  await p.waitForSelector("#login:not([hidden]) #nameInput", { state: "visible" });
  await p.fill("#nameInput", name); await p.fill("#passInput", "teste"); await p.click("#loginForm button[type=submit]");
  await p.waitForSelector("#app:not([hidden])", { timeout: 15000 });
  await p.waitForFunction(() => typeof S !== "undefined" && S.me?.uid && S.channels?.length);
  await p.evaluate(() => document.querySelectorAll("dialog[open]").forEach((d) => d.close()));
  return p;
}
// pecas fixas da tela: posicao, tamanho e cor (o que nao pode mudar entre secoes)
const molde = (p) => p.evaluate(() => {
  const R = (s) => { const e = document.querySelector(s); if (!e) return null; const b = e.getBoundingClientRect(), c = getComputedStyle(e);
    return [Math.round(b.left), Math.round(b.top), Math.round(b.width), Math.round(b.height), c.backgroundColor, c.borderRightColor, c.borderTopColor].join(" "); };
  // fundo de verdade atras de um elemento (sobe ate achar uma cor que nao seja transparente)
  const fundo = (e) => { for (; e; e = e.parentElement) { const c = getComputedStyle(e).backgroundColor; if (!/rgba\(0, 0, 0, 0\)|transparent/.test(c)) return c; } return "nenhum"; };
  const view = document.querySelector("#textView").hidden ? document.querySelector("#voiceView") : document.querySelector("#textView");
  const icon = document.querySelector("#chanIcon").getBoundingClientRect();
  return {
    sidebar: R("#sidebar"), head: R(".server-head"), me: R(".me-panel"), topbar: R(".topbar"), members: R("#memberList"),
    botoes: [...document.querySelectorAll(".topbar .icon-btn, .topbar .tb-search")].filter((b) => b.offsetParent).map((b) => { const r = b.getBoundingClientRect(); return b.id + "@" + Math.round(r.left) + "," + Math.round(r.width); }).join(" "),
    nomeX: Math.round(document.querySelector("#chanName").getBoundingClientRect().left), iconW: Math.round(icon.width), iconX: Math.round(icon.left),
    fundo: fundo(view),
  };
});

try {
  const ro = await login("Ro", "chave-ro-molde-0000000000000001");
  const levi = await login("Levi", "chave-levi-molde-00000000000002");
  const leviUid = await levi.evaluate(() => S.me.uid);
  await ro.evaluate(() => new Promise((r) => S.socket.emit("create-channel", { name: "musica", type: "text" }, r)));
  await ro.waitForFunction(() => S.channels.some((c) => c.id === "musica"));
  await ro.evaluate(() => { S.socket.emit("channel-update", { id: "musica", dj: true }); S.socket.emit("channel-update", { id: "geral", topic: "papo geral" }); });
  await ro.waitForFunction(() => S.channels.find((c) => c.id === "musica")?.dj);
  await levi.evaluate(() => new Promise((r) => S.socket.emit("message", { channelId: "geral", text: "oi" }, r)));

  const telas = {};
  const vai = async (nome, fn, arg) => { await ro.evaluate(fn, arg); await ro.waitForTimeout(500); telas[nome] = await molde(ro); if (SHOTS) await ro.screenshot({ path: path.join(SHOTS, nome + ".png") }); };
  await vai("texto", () => openChannel("geral"));
  await vai("texto sem tópico", () => openChannel("memes"));
  await vai("música", () => openChannel("musica"));
  await vai("conversa privada", (u) => openDm(u), leviUid);
  await vai("sala de voz", () => openChannel("voz-1"));
  await ro.evaluate(() => joinVoice("voz-1"));
  await ro.waitForFunction(() => V.channel === "voz-1");
  await vai("na call", () => openChannel("voz-1"));
  await vai("texto na call", () => openChannel("geral"));

  const base = telas["texto"];
  for (const [nome, t] of Object.entries(telas)) {
    if (nome === "texto") continue;
    // na call aparece o "Voz conectada" em cima do painel: o painel de baixo nao sobe nem muda
    const dif = ["sidebar", "head", "me", "topbar", "members", "botoes", "nomeX", "iconW", "iconX", "fundo"].filter((k) => t[k] !== base[k]).map((k) => `${k}: ${base[k]} × ${t[k]}`);
    ok(!dif.length, `${nome}: mesmo molde do canal de texto${dif.length ? " (" + dif.join("; ") + ")" : ""}`);
  }
  // icone do canal de musica na lista: mesma cor dos outros (fora do canal aberto)
  await ro.evaluate(() => openChannel("memes"));
  await ro.waitForTimeout(300);
  const cores = await ro.evaluate(() => {
    const cor = (id) => { const b = document.querySelector(`#channels .chan[data-id="${id}"] .hash`) || [...document.querySelectorAll("#channels .chan")].find((x) => x.textContent.trim() === id)?.querySelector(".hash"); const i = b?.querySelector("i"); return b ? getComputedStyle(i || b).color : null; };
    return { jogos: cor("jogos"), musica: cor("musica"), voz: cor("Jogatina") };
  });
  ok(cores.musica && cores.musica === cores.jogos && cores.voz === cores.jogos, `ícones da lista com a mesma cor (texto ${cores.jogos}, música ${cores.musica}, voz ${cores.voz})`);
  for (const [n, p] of [["Ro", ro], ["Levi", levi]]) ok(!p.errs.length, `sem erros na página (${n}) ${p.errs.join(" | ")}`);
} catch (e) {
  console.log("  FALHA " + (e.stack || e.message)); fails++;
} finally {
  await browser.close();
  await srv?.close?.();
  console.log(fails ? `\n${fails} falha(s)` : "\ntudo ok");
  process.exit(fails ? 1 : 0);
}
