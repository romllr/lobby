// Regressao (01-12-2026): transmissao travando (4-6 FPS) e "720p" chegando em 1080p.
// Causa: tuneScreenSender ajustava sempre encodings[0]. No servidor de midia (simulcast) encodings[0] e a camada
// 720p: ela virava 1080p (scaleResolutionDownBy = 1) com o bitrate da 1080p -> o PC de quem transmite
// codificava DUAS 1080p e engasgava.
// Rodar: node tests/screen-simulcast.test.mjs
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const app = readFileSync(path.join(ROOT, "public/app.js"), "utf8");
const grab = (re, what) => { const m = app.match(re); if (!m) throw new Error("nao achei " + what); return m[0]; };
const kbps = grab(/const SHARE_KBPS = \{[^\n]*\};/, "SHARE_KBPS");
const fn = grab(/async function tuneScreenSender\(sender\) \{[\s\S]*?\n\}/, "tuneScreenSender");

const make = (cfg) => new Function("shareCfg", `${kbps}\n${fn}\nreturn tuneScreenSender;`)(() => cfg);
const sender = (encodings) => {
  let p = { encodings: structuredClone(encodings) };
  return { getParameters: () => structuredClone(p), setParameters: async (np) => { p = np; }, get p() { return p; } };
};

let fail = 0;
const check = (ok, msg) => { console.log((ok ? "ok    " : "FALHOU") + " " + msg); if (!ok) fail++; };

// 1) simulcast como o LiveKit cria (baixa -> alta): 720p (escala 1.5) + 1080p
{
  const tune = make({ res: "1080", fps: 60 });
  const s = sender([
    { rid: "q", scaleResolutionDownBy: 1.5, maxBitrate: 2500000, maxFramerate: 30 },
    { rid: "h", scaleResolutionDownBy: 1, maxBitrate: 9000000, maxFramerate: 60 },
  ]);
  await tune(s);
  const [low, high] = s.p.encodings;
  check(low.scaleResolutionDownBy === 1.5, `camada 720p continua 720p (escala ${low.scaleResolutionDownBy})`);
  check(low.maxBitrate === 2500000, `camada 720p continua com 2,5 Mbps (${low.maxBitrate / 1e6})`);
  check(low.maxFramerate === 30, `camada 720p continua a 30 FPS (${low.maxFramerate})`);
  check(high.scaleResolutionDownBy === 1 && high.maxBitrate === 9000000 && high.maxFramerate === 60, "camada 1080p recebe o ajuste escolhido");
}
// 2) conexao direta (uma camada so): continua igual a antes
{
  const tune = make({ res: "720", fps: 30 });
  const s = sender([{ scaleResolutionDownBy: 2, maxBitrate: 1000 }]);
  await tune(s);
  const e = s.p.encodings[0];
  check(e.scaleResolutionDownBy === 1 && e.maxBitrate === 3500000 && e.maxFramerate === 30, "conexao direta: uma camada ajustada como antes");
  check(s.p.degradationPreference === "maintain-framerate", "30 FPS segura a fluidez (SHARE_FLUIDO: nunca derruba FPS para manter resolucao)");
}
// 3) sem encodings (navegador ainda nao preencheu)
{
  const tune = make({ res: "1080", fps: 60 });
  const s = sender(undefined);
  await tune(s);
  check(s.p.encodings?.[0]?.maxBitrate === 9000000, "sem encodings: cria uma e ajusta");
  check(s.p.degradationPreference === "maintain-framerate", "60 FPS segura a fluidez");
}
// 4) nenhuma faixa de tela marcada como "detail" (no PC sem folga o WebRTC derrubava os FPS)
const code = app.split("\n").map((l) => l.replace(/\/\/.*$/, "")).join("\n"); // so codigo, sem comentarios
check(!/contentHint = [^;]*"detail"/.test(code) && !/"maintain-resolution"/.test(code), "tela sempre \"motion\" + maintain-framerate no app.js");
console.log(fail ? "RESULTADO: FALHOU" : "RESULTADO: OK");
process.exit(fail ? 1 : 0);
