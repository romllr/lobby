// Tela cheia da live (beta-ui item 16, aprovado 05-12-2026, variacao E), no navegador de verdade
// (servidor local, dados temporarios, mudo). 4 pessoas na sala, a Bia transmite, a Ro assiste em tela cheia:
//  - mexendo o mouse: faixa embaixo com as bolinhas de quem esta assistindo + "N assistindo · live de Bia" (esquerda)
//    e o botao de sair so com o icone (direita), dica "Sair da tela cheia (Esc)", 24 px das bordas, alinhados pelo meio;
//  - quando alguem para de assistir, o numero cai para todo mundo (o servidor espalha quem parou);
//  - mouse parado 2,5 s: a faixa some (sai deslizando: so transform + opacity, sem desfoque);
//  - quem parou de assistir continua vendo "Assistir transmissao" no quadro (nao some com a faixa nova);
//  - saindo da tela cheia a faixa de quem assiste some; nenhum erro na pagina.
// SHOTS=<pasta> salva as telas.  Rodar: node tests/tela-cheia-assistindo.test.mjs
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

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lobby-telacheia-"));
const PORT = 3094;
fs.writeFileSync(path.join(tmp, "config.json"), JSON.stringify({ nomeDoServidor: "Lobby", senha: "teste", porta: PORT }, null, 2));
const { startServer } = await import(pathToFileURL(path.join(ROOT, "server.js")).href);
const srv = await startServer({ configPath: path.join(tmp, "config.json"), dataDir: path.join(tmp, "data"), log: () => {} });

let fails = 0;
const ok = (cond, msg) => { console.log((cond ? "  ok   " : "  FALHA ") + msg); if (!cond) fails++; };
const browser = await chromium.launch({ args: ["--mute-audio", "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", "--autoplay-policy=no-user-gesture-required"] });
const pages = [];
async function login(name, chave) {
  const p = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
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
async function join(p, share) {
  await p.evaluate(async (share) => {
    const vc = S.channels.find((c) => c.type === "voice");
    openChannel(vc.id);
    await joinVoice(vc.id);
    if (!share) return;
    navigator.mediaDevices.getDisplayMedia = async () => {
      const c = Object.assign(document.createElement("canvas"), { width: 1280, height: 720 });
      const g = c.getContext("2d"); let n = 0;
      setInterval(() => { g.fillStyle = "hsl(200 50% 28%)"; g.fillRect(0, 0, 1280, 720); g.fillStyle = "#fff"; g.fillRect((n++ * 9) % 1240, 600, 40, 40); }, 33);
      return c.captureStream(30);
    };
    audioCfg().shareAudio = false;
    window.askShareQuality = async () => true;
    await toggleScreen();
  }, share);
}
const faixa = (p) => p.evaluate(() => document.querySelector("#stage .tile.focus > .lv-bot > .fs-watch")?.textContent || "");
const geo = (p) => p.evaluate(() => {
  const r = (s) => { const e = document.querySelector(s); if (!e) return null; const b = e.getBoundingClientRect(); return { l: Math.round(b.left), r: Math.round(innerWidth - b.right), b: Math.round(b.bottom), cy: Math.round(b.top + b.height / 2), w: Math.round(b.width), h: Math.round(b.height) }; };
  const bot = document.querySelector("#stage .tile.focus > .lv-bot");
  const cs = bot && getComputedStyle(bot);
  return { exit: r("#stage .tile.focus #liveFull"), av: r("#stage .tile.focus .fs-watch .lw-av"), tile: r("#stage .tile.focus"), op: cs ? +cs.opacity : -1, tf: cs?.transform || "",
    trans: cs?.transitionProperty || "", blur: cs ? cs.backdropFilter !== "none" && cs.backdropFilter !== "" : false, exitText: document.querySelector("#stage .tile.focus #liveFull")?.textContent.trim() || "", tip: document.querySelector("#liveFull")?.dataset.tip };
});
try {
  const ro = await login("Ro", "chave-ro-telacheia-0000000000001");
  const bia = await login("Bia", "chave-bia-telacheia-000000000002");
  const levi = await login("Levi", "chave-levi-telacheia-00000000003");
  const mah = await login("Mahalik", "chave-mah-telacheia-00000000004");
  // todo mundo entra antes da Bia transmitir: quem entra DEPOIS de a live comecar as vezes nao recebe a imagem
  // (problema que ja existia antes do beta, 06-12-2026, anotado em beta-ui/LISTA.md); aqui o teste e so da tela cheia
  await join(ro, false);
  await join(levi, false);
  await join(mah, false);
  await join(bia, true);
  await ro.waitForFunction(() => document.querySelector("#stage .tile.focus.screen video")?.videoWidth > 0, null, { timeout: 20000 });
  await ro.waitForTimeout(600);
  ok(!(await faixa(ro)), "fora da tela cheia: sem a faixa de quem esta assistindo");
  await ro.evaluate(() => document.querySelector("#voiceView").requestFullscreen());
  await ro.waitForFunction(() => !!document.fullscreenElement);
  await ro.mouse.move(700, 400);
  await ro.mouse.move(720, 420);
  await ro.waitForTimeout(400);
  if (SHOTS) await ro.screenshot({ path: path.join(SHOTS, "tela-cheia-mouse.png") });
  ok(/^3 assistindo · live de Bia$/.test((await faixa(ro)).replace(/^[A-Z]+/, "")), `faixa: "3 assistindo · live de Bia" (${await faixa(ro)})`);
  ok((await ro.$$("#stage .tile.focus .fs-watch .lw-av")).length === 3, "3 bolinhas (Ro, Levi, Mahalik; a Bia transmite)");
  let g = await geo(ro);
  ok(g.op === 1 && g.tf === "none", `mouse mexendo: faixa aparece no lugar (opacidade ${g.op}, ${g.tf})`);
  ok(g.exit && g.exit.r === 24 && g.av && g.av.l === 24, `24 px das bordas (bolinhas ${g.av?.l}, sair ${g.exit?.r})`);
  ok(g.exit && g.av && Math.abs(g.exit.cy - g.av.cy) <= 1 && g.exit.w === 40 && g.exit.h === 40, `sair 40x40 e alinhado pelo meio com as bolinhas (${g.exit?.cy} x ${g.av?.cy})`);
  ok(g.exitText === "" && g.tip === "Sair da tela cheia (Esc)", `botao de sair so com o icone, dica "${g.tip}"`);
  ok(/transform/.test(g.trans) && /opacity/.test(g.trans) && !g.blur, `animacao leve: so transform + opacity, sem desfoque (${g.trans})`);
  // dica com o nome em cima da bolinha
  const tipAv = await ro.evaluate(() => [...document.querySelectorAll("#stage .tile.focus .fs-watch .lw-av")].map((b) => b.dataset.tip));
  ok(tipAv.includes("Ro (você)") && tipAv.includes("Levi"), `nome de cada um na dica da bolinha (${tipAv.join(", ")})`);

  // Levi para de assistir: o numero cai para a Ro. Antes, espera a live chegar no Levi (na vida real so da para
  // clicar em "Parar de assistir" num quadro que ja chegou; sem esperar, as vezes o teste parava antes da imagem chegar)
  const chegou = await levi.waitForFunction(() => !!document.querySelector("#stage .tile.screen"), null, { timeout: 15000 }).then(() => true, () => false);
  if (!chegou) console.log("DIAG levi", await levi.evaluate(() => { const u = (S.voice[V.channel] || []).find((x) => x.screen); const p = u && V.peers.get(u.id);
    return JSON.stringify({ screenId: u?.screenId, peer: !!p, net: p?.pc.connectionState, sig: p?.pc.signalingState, streams: p ? [...p.streams.keys()] : [], noWatch: p?.noWatch,
      tr: p ? p.pc.getTransceivers().map((t) => [t.receiver.track?.kind, t.currentDirection, t.mid]) : [], unw: [...V.unwatched], sfu: typeof SFU !== "undefined" ? !!SFU?.on : "-" }); }));
  ok(chegou, "a live da Bia chegou no Levi");
  await levi.evaluate(() => { const k = (S.voice[V.channel] || []).find((u) => u.screen).id + ":screen"; watchLive(k, false); });
  const caiu = await ro.waitForFunction(() => /2 assistindo/.test(document.querySelector("#stage .tile.focus .fs-watch")?.textContent || ""), null, { timeout: 5000 }).then(() => true, () => false);
  ok(caiu, `Levi parou de assistir: "2 assistindo" para a Ro (${await faixa(ro)})`);
  // espera o quadro do Levi se redesenhar (a volta do servidor pode chegar depois da Ro ver o numero cair)
  const leviVe = await levi.waitForFunction(() => !!document.querySelector("#stage .tile.screen.unwatched .lv-watch .lv-watch-go"), null, { timeout: 3000 }).then(() => true, () => false);
  const leviDiag = leviVe ? "" : await levi.evaluate(() => JSON.stringify({ unw: [...V.unwatched], focus: focusKey, tiles: [...document.querySelectorAll("#stage .tile")].map((t) => [t.dataset.key, t.className, !!t.querySelector(".lv-watch")]) }));
  ok(leviVe, "Levi continua vendo \"Assistir transmissão\" no quadro " + leviDiag);
  // volta a assistir: 3 de novo
  await levi.evaluate(() => { const k = (S.voice[V.channel] || []).find((u) => u.screen).id + ":screen"; watchLive(k, true); });
  const voltou = await ro.waitForFunction(() => /3 assistindo/.test(document.querySelector("#stage .tile.focus .fs-watch")?.textContent || ""), null, { timeout: 5000 }).then(() => true, () => false);
  ok(voltou, "Levi voltou a assistir: \"3 assistindo\"");

  // mouse parado: some (sai deslizando)
  await ro.waitForTimeout(3000);
  g = await geo(ro);
  if (SHOTS) await ro.screenshot({ path: path.join(SHOTS, "tela-cheia-parado.png") });
  ok(g.op === 0 && g.tf !== "none", `mouse parado 2,5 s: faixa some deslizando (opacidade ${g.op}, ${g.tf})`);
  // sair da tela cheia
  await ro.evaluate(() => document.exitFullscreen());
  await ro.waitForFunction(() => !document.fullscreenElement);
  await ro.waitForTimeout(200);
  ok(!(await faixa(ro)), "saiu da tela cheia: a faixa de quem assiste some");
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
