// Regressao (02-12-2026): o botao "Atualizacao disponivel" aparecia e sumia do nada (ate 5 min depois).
// Causa: a versao nova vem do GitHub (offerUpdate), mas checkAppUpdate (a cada 5 min) pergunta ao servidor, que na VPS
// responde {build:0} (nao guarda o .exe) -> "nao tem versao nova" -> apagava o botao do GitHub.
// Testa as funcoes de verdade do app.js com um DOM minimo. Rodar: node tests/botao-atualizar.test.mjs
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const app = readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "../public/app.js"), "utf8");
const grab = (re, what) => { const m = app.match(re); if (!m) throw new Error("nao achei " + what); return m[0]; };
const src = [
  grab(/let updState = null;[\s\S]*?\nfunction renderUpdBtn\(\) \{[\s\S]*?\n\}/, "updState/renderUpdBtn"),
  grab(/async function checkAppUpdate\(\) \{[\s\S]*?\n\}/, "checkAppUpdate"),
  grab(/const offerUpdate = [^\n]*\n/, "offerUpdate"),
  grab(/function renderUpdBar\(\) \{[\s\S]*?\n\}/, "renderUpdBar"),
].join("\n");

let fail = 0;
const check = (ok, msg) => { console.log((ok ? "ok    " : "FALHOU") + " " + msg); if (!ok) fail++; };
const fakeEl = () => ({ hidden: false, disabled: false, innerHTML: "", title: "", type: "", parentNode: null,
  classList: { toggle() {} }, append(c) { c.parentNode = this; }, querySelector: () => ({ textContent: "" }) });
const make = (serverBuild) => new Function("el", "document", "window", "fetch", "patchNotesReady", "PATCH_NOTES", "toast",
  src + "\nreturn { checkAppUpdate, offerUpdate, btn: updBtn, state: () => updState, depois: () => { updBarLater = true; renderUpdBtn(); } };")(
  fakeEl, { getElementById: () => null, querySelector: () => fakeEl() },
  { lobbyDesktop: { getBuild: async () => 100 } },
  async () => ({ json: async () => ({ build: serverBuild, download: serverBuild ? "/app/Lobby.exe" : null }) }),
  Promise.resolve(), [{ v: "2.18" }], () => {});

{ const t = make(0);
  t.offerUpdate({ versao: "2.19" });
  // desde 04-12-2026 (U3) a versao nova aparece na faixa do topo; a pilula verde so volta depois do "Depois"
  check(t.btn.hidden && t.state() === "update", "GitHub avisou versao nova: oferece (faixa no topo, sem a pilula)");
  await t.checkAppUpdate(); await t.checkAppUpdate();
  check(t.state() === "update", "servidor da VPS responde build 0 (conferencia de 5 min): a oferta continua");
  t.depois();
  check(!t.btn.hidden && /Atualiza/.test(t.btn.innerHTML), "Depois: fica a pilula verde 'Atualizacao disponivel'"); }
{ const t = make(200);
  await t.checkAppUpdate();
  check(t.state() === "update", "servidor com versao nova (dono com exe mais novo): oferece a atualizacao");
  const t2 = make(0); await t2.checkAppUpdate();
  // desde a 2.18 (pedido dela) o "Novidades" fica sempre na barra quando nao tem versao nova
  check(t2.state() !== "update" && !/Atualiza/.test(t2.btn.innerHTML), "sem versao nova em lugar nenhum: nao oferece atualizacao (fica o Novidades)"); }
console.log(fail ? "RESULTADO: FALHOU" : "RESULTADO: OK");
process.exit(fail ? 1 : 0);
