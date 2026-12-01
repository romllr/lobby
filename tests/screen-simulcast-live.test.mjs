// Regressao (01-12-2026): transmissao a 4-6 FPS e "720p" chegando em 1080p (ver screen-simulcast.test.mjs).
// Aqui com o LiveKit de verdade (servidor da VPS, sala separada que nao aparece no Lobby): publica uma tela
// 1080p60 com as mesmas opcoes do app, roda o tuneScreenSender do app e confere a resolucao REAL de cada
// camada que sai. Esperado: uma 1080p e uma 720p (antes saiam duas 1080p60).
// Precisa: chave SSH da VPS (~/.ssh/lobby_vps) e o Playwright do motion-studio (ou PLAYWRIGHT_PATH).
// Rodar: node tests/screen-simulcast-live.test.mjs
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

const app = readFileSync(path.join(ROOT, "public/app.js"), "utf8");
const KBPS = app.match(/const SHARE_KBPS = \{[^\n]*\};/)[0];
const TUNE = app.match(/async function tuneScreenSender\(sender\) \{[\s\S]*?\n\}/)[0];

// 2) tokens de teste gerados na VPS (os segredos nunca saem de la)
const ROOM = "regressao-teste:tela-" + Date.now();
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

const lib = readFileSync(path.join(ROOT, "public/vendor/livekit/livekit-client.umd.js"));
const srv = createServer((req, res) => {
  if (req.url === "/lk.js") { res.writeHead(200, { "content-type": "text/javascript" }); return res.end(lib); }
  res.writeHead(200, { "content-type": "text/html" }); res.end("<!doctype html><script src=/lk.js></script>");
}).listen(0);
const browser = await chromium.launch({ headless: true, args: ["--mute-audio"] });
let failed = false;
try {
  const pa = await browser.newPage();
  await pa.goto(`http://localhost:${srv.address().port}/`);
  const r = await pa.evaluate(async ({ url, token, KBPS, TUNE }) => {
    const L = window.LivekitClient;
    const shareCfg = () => ({ res: "1080", fps: 60 });
    const tuneScreenSender = new Function("shareCfg", `${KBPS}
${TUNE}
return tuneScreenSender;`)(shareCfg);
    const c = Object.assign(document.createElement("canvas"), { width: 1920, height: 1080 });
    const g = c.getContext("2d"); let n = 0;
    setInterval(() => { g.fillStyle = `hsl(${n++ % 360} 80% 50%)`; g.fillRect(0, 0, 1920, 1080); g.fillStyle = "#fff"; g.fillRect((n * 17) % 1900, 300, 20, 400); }, 16);
    const track = c.captureStream(60).getVideoTracks()[0];
    const room = new L.Room({ adaptiveStream: false, dynacast: false });
    await room.connect(url, token);
    const fps = 60, S = L.Track.Source;
    const pub = await room.localParticipant.publishTrack(track, {
      source: S.ScreenShare, name: "t", simulcast: true,
      screenShareSimulcastLayers: [new L.VideoPreset(1280, 720, 2500 * 1000, Math.min(fps, 30))],
      videoCodec: "h264", backupCodec: false,
      screenShareEncoding: { maxBitrate: 9000 * 1000, maxFramerate: fps, priority: "high" },
    });
    const snd = pub.track.sender;
    const before = snd.getParameters().encodings.map((e) => ({ rid: e.rid, esc: e.scaleResolutionDownBy, kbps: e.maxBitrate / 1000, fps: e.maxFramerate }));
    await tuneScreenSender(snd);
    const after = snd.getParameters().encodings.map((e) => ({ rid: e.rid, esc: e.scaleResolutionDownBy, kbps: e.maxBitrate / 1000, fps: e.maxFramerate }));
    await new Promise((ok) => setTimeout(ok, 5000));
    const out = [];
    (await snd.getStats()).forEach((x) => { if (x.type === "outbound-rtp") out.push({ rid: x.rid, alt: x.frameHeight, enc: x.encoderImplementation }); });
    await room.disconnect();
    return { before, after, out };
  }, { url: tok.url, token: tok["teste-falante"], KBPS, TUNE });
  console.log("camadas do LiveKit :", JSON.stringify(r.before));
  console.log("depois do ajuste   :", JSON.stringify(r.after));
  console.log("saindo de verdade  :", JSON.stringify(r.out));
  const alts = r.out.map((o) => o.alt).filter(Boolean).sort((a, b) => a - b);
  if (alts.length < 2) { console.log("FALHOU: esperava 2 camadas saindo"); failed = true; }
  else if (alts[0] >= alts[1]) { console.log("FALHOU: as duas camadas saem na mesma resolucao (" + alts.join(", ") + ")"); failed = true; }
} finally { await browser.close(); srv.close(); }
console.log(failed ? "RESULTADO: FALHOU" : "RESULTADO: OK");
process.exit(failed ? 1 : 0);
