// Regressao (01-12-2026): voz do Heck saindo a ~68% da velocidade real (picotada para todos).
// Testa a protecao da voz do app.js: voz normal nunca troca o filtro; voz lenta por 15 s troca; um soluco nao troca.
// Rodar: node tests/voice-guard.test.mjs
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const app = readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "../public/app.js"), "utf8");
const grab = (re, what) => { const m = app.match(re); if (!m) throw new Error("nao achei " + what); return m[0]; };
const src = [grab(/const VOICE_LOW_PCT[^\n]*\n/, "VOICE_LOW_PCT"), grab(/const VOICE_NEXT_FILTER[^\n]*\n/, "VOICE_NEXT_FILTER"),
  grab(/function voiceGuardStep\(g, sent, now\) \{[\s\S]*?\n\}/, "voiceGuardStep")].join("\n");
const { voiceGuardStep, VOICE_NEXT_FILTER } = new Function(src + "\nreturn { voiceGuardStep, VOICE_NEXT_FILTER };")();

let fail = 0;
const check = (ok, msg) => { console.log((ok ? "ok    " : "FALHOU") + " " + msg); if (!ok) fail++; };
// simula N verificacoes de 5 s, mandando `rate` pacotes por segundo (50 = voz normal)
const run = (rates) => { const g = { t: null, last: 0, low: 0 }; let sent = 0, now = 0; const fired = [];
  voiceGuardStep(g, sent, now);
  for (const r of rates) { now += 5000; sent += r * 5; const p = voiceGuardStep(g, sent, now); if (p != null) fired.push(p); }
  return fired; };

check(run(Array(60).fill(50)).length === 0, "voz normal (50 pacotes/s) por 5 minutos: nunca troca o filtro");
check(run(Array(60).fill(49.8)).length === 0, "voz a 99,6% (medido em quem esta bem): nunca troca");
const heck = run([34, 34, 34]);
check(heck.length === 1 && heck[0] === 68, `voz do Heck (68%) por 15 s: troca o filtro (disparou com ${heck[0]}%)`);
check(run([50, 30, 50, 30, 50, 50]).length === 0, "soluco isolado (5 s ruins no meio de bons): nao troca");
check(run([34, 34]).length === 0, "so 10 s lentos: ainda nao troca");
{ const g = { t: null, last: 0, low: 0 }; voiceGuardStep(g, 1000, 0); check(voiceGuardStep(g, 10, 5000) === null && g.low === 0, "contador voltou para tras (reconectou): recomeca a contar"); }
check(VOICE_NEXT_FILTER.forte === "leve" && VOICE_NEXT_FILTER.leve === "navegador" && VOICE_NEXT_FILTER.navegador === "direto" && !VOICE_NEXT_FILTER.direto, "ordem: forte -> leve -> navegador -> direto (microfone sem o motor de audio) -> para");
console.log(fail ? "RESULTADO: FALHOU" : "RESULTADO: OK");
process.exit(fail ? 1 : 0);
