// Tema "Cinza" (beta-ui item 21, aprovado 06-12-2026): todo cinza, escuro e com contraste baixo para nao cansar a vista.
//  - aparece na grade de temas das Configuracoes; escolher + Salvar aplica e guarda no perfil;
//  - fundo #191919, texto #838383 (contraste ~4,6:1), destaque cinza;
//  - cores de nome e cor de cargo ficam cinza; etiquetas ADMIN/MOD/BOT cinza;
//  - online (verde) e alerta (vermelho) tem cor propria, apagada, e nao saem das cores de nome;
//  - voltar para outro tema devolve as cores (cargo azul volta a ser azul).
// Servidor local, dados temporarios, mudo.  Rodar: node tests/tema-cinza.test.mjs
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const SHOTS = process.env.SHOTS || "";
const PW = process.env.PLAYWRIGHT_PATH || path.join(os.homedir(), "motion-studio/node_modules/playwright/index.js");
const pwMod = await import(pathToFileURL(PW).href);
const { chromium } = pwMod.default ?? pwMod;

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lobby-cinza-"));
const PORT = 3093;
fs.writeFileSync(path.join(tmp, "config.json"), JSON.stringify({ nomeDoServidor: "Lobby", senha: "teste", porta: PORT }, null, 2));
const { startServer } = await import(pathToFileURL(path.join(ROOT, "server.js")).href);
const srv = await startServer({ configPath: path.join(tmp, "config.json"), dataDir: path.join(tmp, "data"), log: () => {} });

let fails = 0;
const ok = (cond, msg) => { console.log((cond ? "  ok   " : "  FALHA ") + msg); if (!cond) fails++; };
const browser = await chromium.launch({ args: ["--mute-audio"] });
async function login(name, chave) {
  const p = await (await browser.newContext({ viewport: { width: 1280, height: 860 }, reducedMotion: "reduce" })).newPage();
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
// cinza = os 3 canais quase iguais
const rgbOf = (c) => { const m = (c.match(/[0-9.]+/g) || []).map(Number); return c.startsWith("color(") ? m.slice(0, 3).map((x) => Math.round(x * 255)) : m.slice(0, 3); };
const spread = (c) => { const v = rgbOf(c); return Math.max(...v) - Math.min(...v); };
const lum = (v) => { const l = v.map((x) => x / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)); return 0.2126 * l[0] + 0.7152 * l[1] + 0.0722 * l[2]; };
const contrast = (a, b) => { const [x, y] = [lum(rgbOf(a)), lum(rgbOf(b))].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
// escolhe um tema pela grade das Configuracoes, salva e fecha (como a pessoa faz)
async function escolheTema(p, label) {
  await p.evaluate(() => openSettings());
  await p.waitForSelector("#settings[open]");
  const achou = await p.evaluate((label) => { const b = [...document.querySelectorAll("#setFlavors .flavor")].find((x) => x.textContent.includes(label)); b?.click(); return !!b; }, label);
  await p.evaluate(() => $("#setSave").click());
  await p.waitForTimeout(400);
  await p.evaluate(() => $("#settings").close());
  await p.waitForTimeout(400);
  return achou;
}
const cores = (p) => p.evaluate(() => {
  const cs = getComputedStyle(document.documentElement), c = (sel, prop = "color") => { const e = document.querySelector(sel); return e ? getComputedStyle(e)[prop] : null; };
  const levi = [...document.querySelectorAll("#memberList li.member")].find((li) => /Levi/.test(li.textContent));
  return { mono: document.documentElement.dataset.mono || "", main: cs.getPropertyValue("--g-main").trim(), text: cs.getPropertyValue("--g-text").trim(), acc: cs.getPropertyValue("--g-acc").trim(),
    green: cs.getPropertyValue("--green").trim(), red: cs.getPropertyValue("--red").trim(), bodyText: c(".msg .body"), bg: c("#app .chat, #textView", "backgroundColor"),
    leviNick: levi && getComputedStyle(levi.querySelector(".nick")).color, nicks: [...document.querySelectorAll("#memberList .nick")].map((n) => getComputedStyle(n).color),
    tags: [...document.querySelectorAll("#memberList .staff-badge")].map((b) => [b.textContent, getComputedStyle(b).color, getComputedStyle(b).borderTopColor]),
    online: (() => { const a = document.querySelector("#memberList li.member .avatar.dot.st-online, #memberList li.member .dot.st-online"); return a ? getComputedStyle(a, "::after").backgroundColor : null; })() };
});

try {
  const ro = await login("Ro", "chave-ro-cinza-0000000000000001"); // primeira a entrar = dona (ADMIN)
  const levi = await login("Levi", "chave-levi-cinza-00000000000002");
  const leviUid = await levi.evaluate(() => S.me.uid);
  // Levi com cargo azul que expulsa (= MOD, nome azul)
  await ro.evaluate((u) => new Promise((res) => S.socket.emit("role-create", { name: "Mod", color: "#3498db" }, (r) => {
    S.socket.emit("role-update", { id: r.id, name: "Mod", color: "#3498db", hoist: false, admin: false, perms: { kick: true } });
    S.socket.emit("member-role", { uid: u, roleId: r.id, on: true }); res();
  })), leviUid);
  await levi.evaluate(() => new Promise((r) => S.socket.emit("message", { channelId: S.current, text: "oi" }, r)));
  await ro.waitForFunction(() => [...document.querySelectorAll("#memberList .staff-badge.is-mod")].length > 0, null, { timeout: 5000 }).catch(() => {});

  const antes = await cores(ro);
  ok(antes.mono === "" && /rgb\(52, 152, 219\)/.test(antes.leviNick || ""), "tema padrao: cargo azul deixa o nome do Levi azul (" + antes.leviNick + ")");

  ok(await escolheTema(ro, "Cinza"), "o tema Cinza aparece na grade das Configuracoes");
  const c = await cores(ro);
  ok(await ro.evaluate(() => Profile.data.tema?.flavor) === "cinza", "escolher + Salvar guarda o Cinza no perfil");
  ok(c.mono === "1", "Cinza marca a pagina como 'mono'");
  ok(c.main === "#191919" && c.text === "#838383", `fundo #191919 e texto #838383 (${c.main} / ${c.text})`);
  const k = contrast(c.bodyText || c.text, c.main === "#191919" ? "rgb(25, 25, 25)" : c.main);
  ok(k > 4.4 && k < 5, `contraste baixo do texto da mensagem: ${k.toFixed(2)}:1 (os outros temas tem 10 a 12:1)`);
  ok(spread(c.acc.startsWith("#") ? `rgb(${[1, 3, 5].map((i) => parseInt(c.acc.slice(i, i + 2), 16)).join(", ")})` : c.acc) === 0, "destaque cinza " + c.acc);
  ok(c.leviNick && spread(c.leviNick) <= 12, "cor de cargo (azul) vira cinza no nome " + c.leviNick);
  ok(c.nicks.length >= 3 && c.nicks.every((n) => spread(n) <= 12), "todos os nomes da lista em cinza " + JSON.stringify(c.nicks));
  ok(c.tags.length >= 3 && c.tags.every(([, col, bord]) => spread(col) <= 6 && spread(bord) <= 6), "etiquetas ADMIN/MOD/BOT cinza " + JSON.stringify(c.tags.map((t) => t[0])));
  ok(c.green === "#64806a" && c.red === "#7e6a6a", `online e alerta com cor propria apagada (${c.green} / ${c.red})`);
  ok(!c.online || /100, 128, 106/.test(c.online), "bolinha de online verde apagada " + c.online);
  // T.color("green") (cor de nome) continua cinza, separada do verde do online
  ok(await ro.evaluate(() => { const g = LobbyTheme.color("green"); return g !== getComputedStyle(document.documentElement).getPropertyValue("--green").trim(); }), "cor de nome 'verde' nao e o verde do online");
  if (SHOTS) await ro.screenshot({ path: path.join(SHOTS, "cinza.png") });

  // voltar para o Brasa devolve as cores
  ok(await escolheTema(ro, "Brasa"), "volta para o Brasa pela grade");
  const d = await cores(ro);
  ok(d.mono === "" && /rgb\(52, 152, 219\)/.test(d.leviNick || "") && d.main !== "#191919", "fora do Cinza o cargo volta azul e o fundo muda (" + d.leviNick + ")");

  for (const [n, p] of [["Ro", ro], ["Levi", levi]]) ok(!p.errs.length, `sem erros na pagina (${n}) ${p.errs.join(" | ")}`);
} catch (e) {
  console.log("  FALHA " + (e.stack || e.message)); fails++;
} finally {
  await browser.close();
  await srv?.close?.();
  console.log(fails ? `\n${fails} falha(s)` : "\ntudo ok");
  process.exit(fails ? 1 : 0);
}
