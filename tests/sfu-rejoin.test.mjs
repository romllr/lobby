// Regressao (01-12-2026): sair da call e entrar de novo deixava o microfone mudo para os outros.
// Causa: Sfu.disconnect() chamava room.disconnect() sem argumento, e o LiveKit PARA as faixas locais por padrao.
// A faixa do microfone (Mic.dest) e reaproveitada na proxima entrada -> publicada ja "ended" -> nenhum pacote de voz.
//
// O teste usa o LiveKit de verdade (servidor da VPS), numa sala separada que nao aparece no Lobby:
//   A: faixa de "microfone" vinda de um MediaStreamDestination (igual ao Mic do app), entra, sai com a MESMA
//      chamada de disconnect do app (lida de public/app.js), entra de novo e publica a mesma faixa.
//   B: escuta e mede o volume que chega de A.
// Precisa: chave SSH da VPS (~/.ssh/lobby_vps) e o Playwright do motion-studio (ou PLAYWRIGHT_PATH).
// Rodar: node tests/sfu-rejoin.test.mjs
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const PW = process.env.PLAYWRIGHT_PATH || path.join(homedir(), "motion-studio/node_modules/playwright/index.js");
const pwMod = await import(pathToFileURL(PW).href);
const { chromium } = pwMod.default ?? pwMod;

// 1) a chamada de disconnect que o app usa de verdade
const app = readFileSync(path.join(ROOT, "public/app.js"), "utf8");
const m = app.match(/disconnect\(\)\s*\{[\s\S]{0,300}?r\?\.disconnect\(([^)]*)\)/);
if (!m) throw new Error("nao achei Sfu.disconnect em public/app.js");
const DISCONNECT_ARGS = m[1].trim();

// 2) tokens de teste gerados na VPS (os segredos nunca saem de la)
const ROOM = "regressao-teste:rejoin-" + Date.now();
const mint = `
import { AccessToken } from "livekit-server-sdk";
const k = process.env.LIVEKIT_API_KEY, s = process.env.LIVEKIT_API_SECRET, out = {};
for (const id of ["teste-falante", "teste-ouvinte"]) {
  const t = new AccessToken(k, s, { identity: id, ttl: 600 });
  t.addGrant({ room: ${JSON.stringify(ROOM)}, roomJoin: true, canPublish: true, canSubscribe: true });
  out[id] = await t.toJwt();
}
console.log(JSON.stringify({ url: process.env.LIVEKIT_URL, ...out }));`;
const ssh = ["-i", path.join(homedir(), ".ssh/lobby_vps"), "-o", "ConnectTimeout=10", "root@189.24.35.144",
  `cd /opt/lobby/app && set -a && . /etc/lobby/livekit.env && set +a && f=_mint_$$.mjs && cat > $f && node $f; rc=$?; rm -f $f; exit $rc`];
const tok = JSON.parse(execFileSync("ssh", ssh, { input: mint, encoding: "utf8" }).trim().split("\n").pop());

// 3) servidor local so para entregar a biblioteca do LiveKit para o navegador
const lib = readFileSync(path.join(ROOT, "public/vendor/livekit/livekit-client.umd.js"));
const srv = createServer((req, res) => {
  if (req.url === "/lk.js") { res.writeHead(200, { "content-type": "text/javascript" }); return res.end(lib); }
  res.writeHead(200, { "content-type": "text/html" }); res.end("<!doctype html><script src=/lk.js></script>");
}).listen(0);
const base = `http://localhost:${srv.address().port}/`;

const browser = await chromium.launch({ headless: true, args: ["--mute-audio", "--autoplay-policy=no-user-gesture-required"] });
let failed = false;
try {
  const [pa, pb] = await Promise.all([browser.newPage(), browser.newPage()]);
  await Promise.all([pa.goto(base), pb.goto(base)]);

  // ouvinte: mede o pico de volume da faixa de A
  await pb.evaluate(async ({ url, token }) => {
    const L = window.LivekitClient, room = new L.Room();
    window.peak = 0;
    room.on(L.RoomEvent.TrackSubscribed, (track) => {
      if (track.kind !== "audio") return;
      const ctx = new AudioContext(), an = ctx.createAnalyser(); an.fftSize = 1024;
      ctx.resume(); setInterval(() => { window.ctxState = ctx.state; }, 200);
      const el = new Audio(); el.muted = true; el.srcObject = new MediaStream([track.mediaStreamTrack]); el.play().catch(() => {});
      ctx.createMediaStreamSource(new MediaStream([track.mediaStreamTrack])).connect(an);
      const buf = new Float32Array(an.fftSize);
      window.peak = 0;
      setInterval(() => { an.getFloatTimeDomainData(buf); for (const v of buf) window.peak = Math.max(window.peak, Math.abs(v)); }, 50);
    });
    await room.connect(url, token, { autoSubscribe: true });
    window.room = room;
  }, { url: tok.url, token: tok["teste-ouvinte"] });

  const firstPeak = pb.waitForFunction(() => window.peak > 0.05, null, { timeout: 15000 }).then(() => true, () => false);
  // falante: "microfone" persistente (como Mic.dest), entra, sai como o app, entra de novo
  const r = await pa.evaluate(async ({ url, token, args }) => {
    const L = window.LivekitClient, ctx = new AudioContext();
    const osc = ctx.createOscillator(), dest = ctx.createMediaStreamDestination();
    osc.connect(dest); osc.start();
    const mic = dest.stream.getAudioTracks()[0];
    const join = async () => {
      const room = new L.Room();
      await room.connect(url, token, { autoSubscribe: true });
      await room.localParticipant.publishTrack(mic, { source: L.Track.Source.Microphone, dtx: false });
      return room;
    };
    const first = await join();
    await new Promise((ok) => setTimeout(ok, 3000));
    window.firstDone = true;
    await new Function("r", `return r?.disconnect(${args})`)(first); // mesma chamada do app
    const afterLeave = mic.readyState;
    window.room = await join();
    return { afterLeave };
  }, { url: tok.url, token: tok["teste-falante"], args: DISCONNECT_ARGS });

  const okFirst = await firstPeak;
  console.log("primeira entrada chegou som:", okFirst, "| ctx ouvinte:", await pb.evaluate(() => window.ctxState));
  await pb.evaluate(() => { window.peak = 0; });
  await new Promise((ok) => setTimeout(ok, 4000));
  const peak = await pb.evaluate(() => window.peak);

  console.log(`disconnect(${DISCONNECT_ARGS}) | faixa do mic depois de sair: ${r.afterLeave} | volume que chega depois de entrar de novo: ${peak.toFixed(3)}`);
  if (r.afterLeave !== "live") { console.log("FALHOU: sair da call desligou a faixa do microfone"); failed = true; }
  if (!(peak > 0.05)) { console.log("FALHOU: depois de entrar de novo, nenhum som chega para o outro"); failed = true; }
  await Promise.all([pa.evaluate(() => window.room?.disconnect()), pb.evaluate(() => window.room?.disconnect())]);
} finally {
  await browser.close();
  srv.close();
}
console.log(failed ? "RESULTADO: FALHOU" : "RESULTADO: OK");
process.exit(failed ? 1 : 0);
