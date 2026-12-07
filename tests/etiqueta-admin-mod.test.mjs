// Etiqueta ADMIN / MOD animada ao lado do nome (beta-ui item 20, variacao 13 · Neon, escolhida 06-12-2026).
//  - ADMIN: dona do servidor ou quem tem cargo com Administrador. Neon rosa que pulsa e falha de vez em quando.
//  - MOD: quem tem cargo que expulsa, bane ou silencia (e nao e admin). Contorno azul com brilho leve.
//  - aparece na lista de membros e no nome das mensagens; nunca em bot; some na hora quando tiram o cargo.
//  - Leveza (regressao 06-12-2026): o brilho pulsava animando text-shadow/box-shadow = janela repintada a cada quadro,
//    Lobby a 180% de CPU so aberto. As etiquetas so podem animar opacidade/posicao (a placa de video faz, sem repintar)
//    e, como animacao sem fim desenha 145 quadros por segundo mesmo assim, etiquetas e efeitos de nome ficam PARADOS e so
//    animam com o mouse em cima (escolha dela). A previa de quem escolhe o efeito do nome anima sempre.
// Servidor local, dados temporarios, mudo.  Rodar: node tests/etiqueta-admin-mod.test.mjs
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const SHOTS = process.env.SHOTS || "";
const PW = process.env.PLAYWRIGHT_PATH || path.join(os.homedir(), "motion-studio/node_modules/playwright/index.js");
const pwMod = await import(pathToFileURL(PW).href);
const { chromium } = pwMod.default ?? pwMod;

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lobby-staff-"));
const PORT = 3091;
fs.writeFileSync(path.join(tmp, "config.json"), JSON.stringify({ nomeDoServidor: "Lobby", senha: "teste", porta: PORT }, null, 2));
const { startServer } = await import(pathToFileURL(path.join(ROOT, "server.js")).href);
const srv = await startServer({ configPath: path.join(tmp, "config.json"), dataDir: path.join(tmp, "data"), log: () => {} });

let fails = 0;
const ok = (cond, msg) => { console.log((cond ? "  ok   " : "  FALHA ") + msg); if (!cond) fails++; };
const browser = await chromium.launch({ args: ["--mute-audio"] });
async function login(name, chave, motion = "reduce") {
  const p = await (await browser.newContext({ viewport: { width: 1280, height: 860 }, reducedMotion: motion })).newPage();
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
// etiqueta de cada pessoa na lista de membros: { nome: "ADMIN" | "MOD" | "" } (a BOT tem o mesmo visual, mas fica de fora daqui)
const memberTags = (p) => p.evaluate(() => Object.fromEntries([...document.querySelectorAll("#memberList li.member")].map((li) => [
  li.querySelector(".m-top .name, .m-top b, .m-top span")?.textContent.trim(), li.querySelector(".staff-badge:not(.is-bot)")?.textContent || ""])));
const tagOf = async (p, name) => { const t = await memberTags(p); const k = Object.keys(t).find((x) => x?.startsWith(name)); return k ? t[k] : undefined; };
const newRole = (p, name, perms) => p.evaluate(([name, perms]) => new Promise((res) => S.socket.emit("role-create", { name, color: "#3498db" }, (r) => {
  S.socket.emit("role-update", { id: r.id, name, color: "#3498db", hoist: false, admin: !!perms.admin, perms });
  res(r.id);
})), [name, perms]);
const setRole = (p, uid, roleId, on) => p.evaluate(([uid, roleId, on]) => S.socket.emit("member-role", { uid, roleId, on }), [uid, roleId, on]);

try {
  const ro = await login("Ro", "chave-ro-staff-0000000000000001", "no-preference"); // primeira a entrar = dona
  const bia = await login("Bia", "chave-bia-staff-000000000000002");
  const levi = await login("Levi", "chave-levi-staff-00000000000003");
  const kai = await login("Kai", "chave-kai-staff-000000000000004");
  const uid = Object.fromEntries(await Promise.all([["Ro", ro], ["Bia", bia], ["Levi", levi], ["Kai", kai]].map(async ([n, p]) => [n, await p.evaluate(() => S.me.uid)])));
  ok(await ro.evaluate(() => S.roles.owner === S.me.uid), "Ro e a dona do servidor");
  await bia.waitForFunction(() => document.querySelectorAll("#memberList li.member").length >= 4);

  // 1) so a dona tem etiqueta no comeco
  ok(await tagOf(bia, "Ro") === "ADMIN", "dona aparece com ADMIN na lista (vista pela Bia)");
  ok(await tagOf(bia, "Bia") === "" && await tagOf(bia, "Levi") === "" && await tagOf(bia, "Kai") === "", "quem nao tem cargo fica sem etiqueta");

  // 2) cargos: Moderacao (expulsar) -> MOD; Chefe (Administrador) -> ADMIN; Enfeite (so apelidos) -> nada
  const mod = await newRole(ro, "Moderação", { kick: true });
  const chefe = await newRole(ro, "Chefe", { admin: true });
  const enfeite = await newRole(ro, "Enfeite", { manageNicknames: true });
  await setRole(ro, uid.Levi, mod, true);
  await setRole(ro, uid.Bia, chefe, true);
  await setRole(ro, uid.Kai, enfeite, true);
  await bia.waitForFunction(() => document.querySelector("#memberList .staff-badge.is-mod"), null, { timeout: 5000 }).catch(() => {});
  ok(await tagOf(bia, "Levi") === "MOD", "cargo que expulsa = MOD");
  ok(await tagOf(levi, "Bia") === "ADMIN", "cargo Administrador = ADMIN (visto pelo Levi)");
  ok(await tagOf(bia, "Kai") === "", "cargo que so mexe em apelido nao ganha etiqueta");
  // quem e admin e tambem tem cargo de moderacao continua ADMIN (uma etiqueta so)
  await setRole(ro, uid.Bia, mod, true);
  await ro.waitForTimeout(400);
  ok(await ro.evaluate(() => [...document.querySelectorAll("#memberList li.member")].filter((li) => /Bia/.test(li.textContent)).map((li) => li.querySelectorAll(".staff-badge").length).join()) === "1"
    && await tagOf(ro, "Bia") === "ADMIN", "admin com cargo de moderacao junto mostra so ADMIN");

  // 3) visual: 18 px, centrada com o nome, fonte da interface (nao a mono das outras etiquetas), animacao certa
  const geo = await ro.evaluate(() => [...document.querySelectorAll("#memberList .staff-badge")].map((b) => {
    const r = b.getBoundingClientRect(), top = b.closest(".m-top").getBoundingClientRect(), cs = getComputedStyle(b);
    return { t: b.textContent, h: Math.round(r.height), d: Math.round((r.top + r.height / 2) - (top.top + top.height / 2)), font: cs.fontFamily, anim: cs.animationName, brilho: getComputedStyle(b, "::after").animationName, bord: cs.borderTopWidth };
  }));
  ok(geo.length >= 3 && geo.every((g) => g.h === 18 && Math.abs(g.d) <= 1 && /Geist/.test(g.font) && g.bord === "1px"), "18 px, centrada com o nome, fonte Geist, contorno 1 px " + JSON.stringify(geo.map((g) => [g.t, g.h, g.d, g.font, g.bord])));
  // leveza (escolha dela, 06-12-2026): sem o mouse em cima, NADA anima (animacao sem fim = 145 quadros por segundo)
  const animsEm = (p, sel) => p.evaluate((sel) => document.getAnimations().filter((a) => a.playState === "running" && a.effect?.target?.closest?.(sel)).length, sel);
  await ro.mouse.move(640, 5);
  await ro.waitForTimeout(200);
  ok(geo.every((g) => g.anim === "none" && g.brilho === "none") && await animsEm(ro, ".staff-badge") === 0, "sem o mouse em cima: etiquetas paradas, nenhuma animacao rodando " + JSON.stringify(geo.map((g) => [g.t, g.anim, g.brilho])));
  const anima = (p, sel) => p.evaluate((sel) => [...document.querySelectorAll(sel)].map((b) => [b.textContent, getComputedStyle(b).animationName, getComputedStyle(b, "::after").animationName]), sel);
  // mouse na linha da ADMIN: so ela anima (neon pulsando + falhadinha); as outras continuam paradas
  await ro.locator("#memberList li.member", { has: ro.locator(".staff-badge.is-admin") }).first().hover();
  await ro.waitForTimeout(200);
  const comMouse = await anima(ro, "#memberList .staff-badge");
  ok(comMouse.filter(([, a, b]) => a !== "none" || b !== "none").length === 1 && comMouse.some(([t, a, b]) => t === "ADMIN" && a === "staff-flicker" && b === "staff-pulse"), "mouse na linha da ADMIN: neon pulsando + falhadinha so nela " + JSON.stringify(comMouse));
  // leveza: o que anima com o mouse (inclusive a camada do brilho) mexe so em opacidade/posicao, nunca em sombra
  const leve = await ro.evaluate(() => {
    const anims = document.getAnimations().filter((a) => a.effect?.target?.closest?.(".staff-badge"));
    const props = anims.flatMap((a) => a.effect.getKeyframes().flatMap((k) => Object.keys(k)));
    return { n: anims.length, pesadas: [...new Set(props.filter((p) => !["offset", "easing", "composite", "computedOffset", "opacity", "transform"].includes(p)))] };
  });
  ok(leve.n === 2 && leve.pesadas.length === 0, `leveza: com o mouse, a etiqueta so anima opacidade, sem repintar a janela (${leve.n} animacoes; pesadas: ${JSON.stringify(leve.pesadas)})`);
  await ro.locator("#memberList li.member", { has: ro.locator(".staff-badge.is-mod") }).first().hover();
  await ro.waitForTimeout(200);
  ok((await anima(ro, "#memberList .staff-badge.is-mod")).some(([, a, b]) => a === "none" && b === "staff-pulse"), "MOD com o mouse: mais calma, so o brilho leve");
  await ro.mouse.move(640, 5);
  await ro.waitForTimeout(200);
  ok(await animsEm(ro, ".staff-badge") === 0, "tirou o mouse: volta a ficar parada");
  // efeitos de nome: parados na lista e nas mensagens, animam com o mouse; a previa de quem escolhe o efeito anima sempre
  const nomes = await ro.evaluate(() => {
    const li = document.createElement("li"); li.id = "tNick"; li.style.cssText = "position:fixed;left:400px;top:300px;z-index:9999;padding:8px;background:#000";
    for (const anim of ["shimmer", "rainbow", "glow", "wave", "breathe", "flow", "sparkle"]) li.append(styledName({ name: "Teste", style: { anim, gradient: [] } }, "t-" + anim));
    document.body.append(li);
    const pv = document.createElement("div"); pv.className = "ns-pv-nm"; pv.id = "tPrev"; pv.append(styledName({ name: "Prev", style: { anim: "shimmer", gradient: [] } }, "t-prev"));
    document.body.append(pv);
    const n = (sel) => document.getAnimations().filter((a) => a.playState === "running" && a.effect?.target?.closest?.(sel)).length;
    return { lista: n("#tNick"), previa: n("#tPrev") };
  });
  ok(nomes.lista === 0, "efeitos de nome parados sem o mouse (" + nomes.lista + " animacoes)");
  ok(nomes.previa >= 1, "previa do efeito (escolhendo o estilo) anima sem precisar do mouse");
  await ro.hover("#tNick");
  await ro.waitForTimeout(200);
  ok(await animsEm(ro, "#tNick") >= 7, "efeitos de nome animam com o mouse em cima (" + await animsEm(ro, "#tNick") + " animacoes)");
  await ro.mouse.move(640, 5);
  await ro.evaluate(() => { document.getElementById("tNick")?.remove(); document.getElementById("tPrev")?.remove(); });
  ok(await bia.evaluate(() => [...document.querySelectorAll("#memberList .staff-badge")].every((b) => getComputedStyle(b).animationName === "none" && getComputedStyle(b, "::after").animationName === "none")), "quem usa 'menos animacao' ve a etiqueta parada");
  // a etiqueta MOD tem contraste com o fundo (texto azul, sem fundo cheio)
  const modCor = await ro.evaluate(() => { const b = document.querySelector("#memberList .staff-badge.is-mod"); return [getComputedStyle(b).color, getComputedStyle(b).backgroundColor]; });
  ok(/^(rgba?|color)\(/.test(modCor[0]) && /rgba\(0, 0, 0, 0\)|transparent/.test(modCor[1]), "MOD: sem fundo, texto colorido " + modCor.join(" / "));

  // 4) chat: etiqueta no nome da mensagem, nunca em bot
  await levi.evaluate(() => new Promise((r) => S.socket.emit("message", { channelId: S.current, text: "oi do levi" }, r)));
  await ro.evaluate(() => new Promise((r) => S.socket.emit("message", { channelId: S.current, text: "oi da ro" }, r)));
  await bia.waitForFunction(() => [...document.querySelectorAll(".msg.head")].some((m) => /oi da ro/.test(m.textContent)), null, { timeout: 5000 }).catch(() => {});
  const chat = await bia.evaluate(() => [...document.querySelectorAll(".msg.head")].map((m) => [m.querySelector(".who")?.textContent, m.querySelector(".meta .staff-badge:not(.is-bot)")?.textContent || "", !!m.querySelector(".meta .is-bot")]));
  ok(chat.some(([n, t]) => /Levi/.test(n) && t === "MOD") && chat.some(([n, t]) => /Ro/.test(n) && t === "ADMIN"), "chat: Levi com MOD e Ro com ADMIN no nome " + JSON.stringify(chat));
  ok(chat.filter(([, , bot]) => bot).every(([, t]) => t === ""), "mensagem de bot nao ganha ADMIN/MOD");
  const chatGeo = await bia.evaluate(() => { const b = document.querySelector(".msg .meta .staff-badge"); const r = b.getBoundingClientRect(), w = b.parentElement.querySelector(".who").getBoundingClientRect(); return [Math.round(r.height), Math.round((r.top + r.height / 2) - (w.top + w.height / 2))]; });
  ok(chatGeo[0] === 18 && Math.abs(chatGeo[1]) <= 2, "no chat: 18 px e alinhada com o nome " + JSON.stringify(chatGeo));
  // KittyBot: so a etiqueta BOT, no mesmo padrao das novas (18 px, Geist, contorno 1 px, brilho leve), e nunca ADMIN/MOD
  const kitty = await ro.evaluate(() => { const li = [...document.querySelectorAll("#memberList li.member")].find((x) => /KittyBot/.test(x.textContent));
    const b = li?.querySelectorAll(".badge"); const t = li?.querySelector(".is-bot"); const cs = t && getComputedStyle(t), r = t?.getBoundingClientRect(), top = t?.closest(".m-top").getBoundingClientRect();
    return t && { n: b.length, txt: t.textContent, h: Math.round(r.height), d: Math.round((r.top + r.height / 2) - (top.top + top.height / 2)), font: cs.fontFamily, bord: cs.borderTopWidth, anim: getComputedStyle(t, "::after").animationName, bg: cs.backgroundColor }; });
  ok(kitty && kitty.n === 1 && kitty.txt === "BOT", "KittyBot so tem a etiqueta BOT " + JSON.stringify(kitty));
  ok(kitty && kitty.h === 18 && Math.abs(kitty.d) <= 1 && /Geist/.test(kitty.font) && kitty.bord === "1px" && kitty.anim === "none" && /rgba\(0, 0, 0, 0\)/.test(kitty.bg), "BOT no padrao novo: 18 px, Geist, contorno, brilho leve, sem fundo cheio");

  // 5) tirou o cargo: some na hora, na lista e no chat
  await setRole(ro, uid.Levi, mod, false);
  await bia.waitForFunction(() => ![...document.querySelectorAll("#memberList li.member")].some((li) => /Levi/.test(li.textContent) && li.querySelector(".staff-badge")), null, { timeout: 5000 }).catch(() => {});
  ok(await tagOf(bia, "Levi") === "", "tirou o cargo: MOD some da lista na hora");
  ok(await bia.evaluate(() => [...document.querySelectorAll(".msg.head")].filter((m) => /Levi/.test(m.querySelector(".who")?.textContent)).every((m) => !m.querySelector(".staff-badge"))), "e some do nome nas mensagens");

  // 6) a etiqueta HOST saiu (06-12-2026, "nao tem mais utilidade"): aqui todo mundo entra pelo localhost, entao antes todos tinham HOST
  ok(await ro.evaluate(() => !document.querySelector(".host-badge") && ![...document.querySelectorAll("#memberList .badge, .vusers .badge")].some((b) => /HOST/.test(b.textContent))), "ninguem tem mais etiqueta HOST");

  if (SHOTS) {
    await setRole(ro, uid.Levi, mod, true);
    await ro.waitForTimeout(600);
    await ro.locator("#memberList").screenshot({ path: path.join(SHOTS, "membros.png") });
    await ro.locator("#messages, .messages").first().screenshot({ path: path.join(SHOTS, "chat.png") }).catch(() => {});
  }
  for (const [n, p] of [["Ro", ro], ["Bia", bia], ["Levi", levi], ["Kai", kai]]) ok(!p.errs.length, `sem erros na pagina (${n}) ${p.errs.join(" | ")}`);
} catch (e) {
  console.log("  FALHA " + (e.stack || e.message)); fails++;
} finally {
  await browser.close();
  await srv?.close?.();
  console.log(fails ? `\n${fails} falha(s)` : "\ntudo ok");
  process.exit(fails ? 1 : 0);
}
