// Regressao (02-12-2026): na live do Heck em 1080p, ro e Mahalik ficaram em 720p ate o fim.
// Um soluco de ~6 s (alguem entrando na call: 7 FPS e 0 FPS) disparava a troca para 720p e ela nunca voltava.
// Testa rxQualityStep do app.js: soluco curto nao baixa, 10 s ruins baixam, volta sozinho depois de estabilizar,
// espera mais a cada nova travada, na 4a fica em 720p, live a 15 FPS de proposito nao conta como travando.
// Rodar: node tests/rx-qualidade.test.mjs
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const app = readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "../public/app.js"), "utf8");
const grab = (re, what) => { const m = app.match(re); if (!m) throw new Error("nao achei " + what); return m[0]; };
const src = [grab(/const RX_WARMUP_MS[^\n]*\n/, "RX_WARMUP_MS"), grab(/function rxQualityStep\(s, \{ fps, dropped, freezes \}, now\) \{[\s\S]*?\n\}/, "rxQualityStep")].join("\n");
const { rxQualityStep } = new Function(src + "\nreturn { rxQualityStep };")();

let fail = 0;
const check = (ok, msg) => { console.log((ok ? "ok    " : "FALHOU") + " " + msg); if (!ok) fail++; };
const BOM = { fps: 55, dropped: 0, freezes: 0 }, RUIM = { fps: 7, dropped: 28, freezes: 1 }, M720 = { fps: 30, dropped: 0, freezes: 0 };
// simula a verificacao a cada 2 s; devolve as trocas com o segundo em que aconteceram
const sim = (plan) => {
  const s = { q: "alta", low: 0 }; const out = []; let now = 0;
  for (const [n, sample] of plan) for (let i = 0; i < n; i++) {
    now += 2000;
    const x = typeof sample === "function" ? sample(s) : sample;
    const r = rxQualityStep(s, x, now);
    if (r) out.push(r + "@" + now / 1000);
  }
  return { out, s };
};
// enquanto esta em 720p o que chega e 30 FPS
const segue = (s) => (s.q === "alta" ? BOM : M720);

check(sim([[300, BOM]]).out.length === 0, "live boa por 10 min: nunca troca");
check(sim([[3, RUIM], [300, BOM]]).out.length === 0, "comeco da live travado (primeiros 6 s): nao troca");
check(sim([[60, BOM], [3, RUIM], [300, BOM]]).out.length === 0, "caso real: soluco de 6 s no meio (alguem entrou): nao baixa mais");
{ const { out } = sim([[60, BOM], [5, RUIM], [300, segue]]);
  check(out[0] === "LOW@130", `10 s ruins seguidos: baixa para 720p (${out[0]})`);
  check(out[1] === "HIGH@190", `estabilizou: volta para a maxima 1 min depois (${out[1]})`);
  check(out.length === 2, "e fica na maxima depois disso"); }
{ // trava de novo toda vez que volta: espera 1 min, 3 min, 10 min, e na 4a fica em 720p
  // PC que nao aguenta 1080p: 30 s depois de voltar para a maxima trava de novo (10 s), em 720p fica bem
  let alta = 0;
  const fraco = (s) => { if (s.q !== "alta") { alta = 0; return M720; } return ++alta > 15 ? RUIM : BOM; };
  const plan = [[60, BOM], [2000, fraco]];
  const { out, s } = sim(plan);
  const lows = out.filter((x) => x.startsWith("LOW")).length, highs = out.filter((x) => x.startsWith("HIGH")).map((x) => +x.split("@")[1]);
  const downs = out.filter((x) => x.startsWith("LOW")).map((x) => +x.split("@")[1]);
  check(lows === 4 && highs.length === 3, `travou 4 vezes: voltou 3 vezes e ficou em 720p (${out.join(" ")})`);
  check(highs[0] - downs[0] === 60 && highs[1] - downs[1] === 180 && highs[2] - downs[2] === 600, `esperas crescentes: ${highs.map((h, i) => h - downs[i]).join("s, ")}s`);
  check(s.q === "media", "no fim continua em 720p"); }
{ const { out } = sim([[60, BOM], [5, RUIM], [20, segue], [5, RUIM], [300, segue]]);
  check(out.filter((x) => x.startsWith("LOW")).length === 1, "ja em 720p e travando: nao troca de novo a toa"); }
check(sim([[300, { fps: 15, dropped: 0, freezes: 0 }]]).out.length === 0, "live a 15 FPS de proposito: nao conta como travando");
check(sim([[60, BOM], [4, RUIM], [1, BOM], [4, RUIM], [300, BOM]]).out.length === 0, "dois soluços de 8 s separados: nao baixa (precisa de 10 s seguidos)");
console.log(fail ? "RESULTADO: FALHOU" : "RESULTADO: OK");
process.exit(fail ? 1 : 0);
