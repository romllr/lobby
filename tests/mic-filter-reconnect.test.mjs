// Regressao (01-12-2026): o servidor reiniciou (deploy da 2.15) e a call de todo mundo ficou SEM supressao de ruido.
// Ao reconectar, o app faz cleanupVoice + joinVoice, que fecha e reabre o microfone.
// O teste usa o app de verdade (public/ + server.js) num servidor local e um microfone falso tocando so ruido:
//   1) entra na call e mede quanto ruido passa pelo filtro (depois da IA, antes do portao);
//   2) reinicia o servidor (processo novo, igual ao systemctl restart), espera a call voltar sozinha;
//   3) mede de novo: o ruido tem que continuar filtrado.
// Precisa: Playwright do motion-studio (ou PLAYWRIGHT_PATH). Nao usa a VPS. Mudo (--mute-audio).
// Rodar: node tests/mic-filter-reconnect.test.mjs
import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const PW = process.env.PLAYWRIGHT_PATH || path.join(homedir(), "motion-studio/node_modules/playwright/index.js");
const pwMod = await import(pathToFileURL(PW).href);
const { chromium } = pwMod.default ?? pwMod;

const dir = mkdtempSync(path.join(tmpdir(), "lobby-micfiltro-"));
const PORT = 3400 + Math.floor(Math.random() * 200); // fora das portas que o Chromium bloqueia (ex.: 4045)
writeFileSync(path.join(dir, "config.json"), JSON.stringify({ nomeDoServidor: "Teste filtro", senha: "", porta: PORT }));

// ruido branco de 48 kHz mono (o microfone falso do Chromium repete o arquivo)
{
  const sr = 48000, n = sr * 4, b = Buffer.alloc(44 + n * 2);
  b.write("RIFF", 0); b.writeUInt32LE(36 + n * 2, 4); b.write("WAVEfmt ", 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22); b.writeUInt32LE(sr, 24); b.writeUInt32LE(sr * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34);
  b.write("data", 36); b.writeUInt32LE(n * 2, 40);
  let s = 12345; const rnd = () => ((s = (s * 1103515245 + 12345) >>> 0) / 4294967296) * 2 - 1;
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(rnd() * 0.3 * 32767), 44 + i * 2);
  writeFileSync(path.join(dir, "ruido.wav"), b);
}

const runner = path.join(dir, "run.mjs");
writeFileSync(runner, `import { startServer } from ${JSON.stringify(pathToFileURL(path.join(ROOT, "server.js")).href)};
const s = await startServer({ configPath: ${JSON.stringify(path.join(dir, "config.json"))}, dataDir: ${JSON.stringify(path.join(dir, "data"))}, tunnel: false, log: () => {} });
console.log("PRONTO"); process.on("SIGTERM", () => { s.close(); process.exit(0); });`);
const startSrv = () => new Promise((res, rej) => {
  const p = spawn(process.execPath, [runner], { stdio: ["ignore", "pipe", "inherit"], env: { ...process.env, PUBLIC_URL: "", ANNOUNCE: "" } });
  p.stdout.on("data", (d) => { if (String(d).includes("PRONTO")) res(p); });
  p.on("exit", (c) => rej(new Error("servidor saiu " + c)));
});
const stopSrv = (p) => new Promise((r) => { p.once("exit", r); p.kill(); });

let fail = 0;
const check = (ok, msg) => { console.log((ok ? "ok    " : "FALHOU") + " " + msg); if (!ok) fail++; };

let srv = await startSrv();
const browser = await chromium.launch({ headless: true, args: ["--mute-audio", "--autoplay-policy=no-user-gesture-required",
  "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", `--use-file-for-fake-audio-capture=${path.join(dir, "ruido.wav")}`] });
try {
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(`http://localhost:${PORT}/`);
  // este teste cobre o motor de audio (a reserva da linha propria da voz, 04-12-2026): forca o motor
  await page.evaluate(() => localStorage.setItem("lobbyVozMotor", "1"));
  await page.reload();
  await page.fill("#nameInput", "teste-filtro");
  await page.locator("#loginForm").evaluate((f) => f.requestSubmit());
  await page.waitForFunction(() => typeof S !== "undefined" && S.me && S.channels?.some((c) => c.type === "voice"), null, { timeout: 20000 });

  // mede o ruido que sai do filtro: analisador ligado no fim da cadeia antes do volume/portao (Mic.inGain)
  const measure = () => page.evaluate(async () => {
    const ctx = micCtx(), an = ctx.createAnalyser(); an.fftSize = 2048; // o filtro roda no motor do microfone
    Mic.inGain.connect(an);
    const buf = new Float32Array(an.fftSize); let sum = 0, k = 0;
    for (let i = 0; i < 30; i++) { await new Promise((r) => setTimeout(r, 50)); an.getFloatTimeDomainData(buf); for (const v of buf) { sum += v * v; k++; } }
    try { Mic.inGain.disconnect(an); } catch {}
    const t = Mic.raw?.getAudioTracks()[0];
    return { db: Math.round(10 * Math.log10(sum / k + 1e-12)), aiOn: !!Mic.aiOn, ns: t?.getSettings().noiseSuppression, live: t?.readyState };
  });

  await page.evaluate(() => joinVoice(S.channels.find((c) => c.type === "voice").id));
  await page.waitForFunction(() => V.channel && Mic.raw && Mic.aiOn !== undefined, null, { timeout: 20000 });
  await page.waitForTimeout(1500);
  const before = await measure();
  check(before.aiOn, `antes do reinicio: filtro de IA ligado (aiOn=${before.aiOn}, ruido ${before.db} dB)`);
  // referencia: o mesmo ruido sem filtro nenhum (mostra que o teste enxerga a diferenca), depois volta o filtro
  await page.evaluate(async () => { audioCfg().noiseMode = "off"; await Mic.openDevice(); });
  await page.waitForTimeout(1000);
  const raw = await measure();
  await page.evaluate(async () => { delete audioCfg().noiseMode; await Mic.openDevice(); });
  await page.waitForTimeout(1000);
  check(raw.db > before.db + 20, `referencia sem filtro: ${raw.db} dB (o teste enxerga a diferenca)`);
  const limit = Math.round((before.db + raw.db) / 2);

  // servidor fora do ar por alguns segundos (reinicio lento): a primeira tentativa de reconectar falha
  await stopSrv(srv);
  await page.waitForFunction(() => !S.socket.connected, null, { timeout: 10000 });
  await page.waitForTimeout(4000);
  srv = await startSrv();
  const back = await page.waitForFunction(() => S.socket.connected, null, { timeout: 30000 }).then(() => true, () => false);
  check(back, "servidor fora do ar 4 s: o app continua tentando e reconecta sozinho");
  if (!back) throw new Error("nao reconectou (socket.active=" + await page.evaluate(() => S.socket.active) + ")");
  await page.waitForFunction(() => V.channel && Mic.raw?.getAudioTracks()[0]?.readyState === "live", null, { timeout: 20000 });
  await page.waitForTimeout(2500);
  const after = await measure();
  check(after.live === "live", "depois do reinicio: voltou para a call com o microfone aberto");
  check(after.aiOn, `depois do reinicio: filtro de IA continua ligado (aiOn=${after.aiOn})`);
  check(after.db < limit, `depois do reinicio: ruido continua filtrado (${before.db} dB -> ${after.db} dB; sem filtro seria ${raw.db} dB)`);
  check(!errors.length, "sem erros na pagina" + (errors.length ? ": " + errors.slice(0, 3).join(" | ") : ""));
} finally {
  await browser.close();
  await stopSrv(srv).catch(() => {});
  rmSync(dir, { recursive: true, force: true });
}
console.log(fail ? "RESULTADO: FALHOU" : "RESULTADO: OK");
process.exit(fail ? 1 : 0);
