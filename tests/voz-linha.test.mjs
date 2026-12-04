// Linha propria da voz (04-12-2026). A voz da Ro picotava "do nada" e deixava passar muito ruido de fundo:
// o microfone era tratado num motor de audio (AudioContext com saida muda) cujo relogio, com o PC ocupado, PULAVA
// tempo (minha-voz motorPct ~65% no log) e a protecao trocava para o modo direto com o filtro fraco do navegador.
// Agora a voz e tratada num worker no ritmo do proprio microfone, com os MESMOS filtros (IA, volume, portao).
// O teste usa o app de verdade e um microfone falso (voz sintetica + ruido de fundo) e compara a linha nova com o
// caminho antigo (localStorage lobbyVozMotor=1):
//   1) a voz sai em tempo real e com a IA ligada na linha nova;
//   2) o volume da voz e o mesmo do caminho antigo (nada de voz baixa) e o ruido que sobra nao e maior;
//   3) com a linha travando 200 ms a cada meio segundo (PC engasgando), nenhuma parte da voz se perde;
//   4) desligar/ligar a IA, mudar o volume de entrada e sair/entrar na call continuam funcionando.
// Mudo (--mute-audio). Nao usa a VPS. Rodar: node tests/voz-linha.test.mjs
import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const PW = process.env.PLAYWRIGHT_PATH || path.join(homedir(), "motion-studio/node_modules/playwright/index.js");
const pwMod = await import(pathToFileURL(PW).href);
const { chromium } = pwMod.default ?? pwMod;

const dir = mkdtempSync(path.join(tmpdir(), "lobby-vozlinha-"));
const PORT = 3400 + Math.floor(Math.random() * 200);
writeFileSync(path.join(dir, "config.json"), JSON.stringify({ nomeDoServidor: "Teste linha", senha: "", porta: PORT }));

// fala de verdade (tests/fixtures/fala-tts.wav: voz do Windows, 48 kHz mono) + ruido de fundo constante (-45 dBFS),
// com 1 s de pausa no fim (para medir o ruido que sobra entre as falas)
{
  const src = readFileSync(path.join(ROOT, "tests/fixtures/fala-tts.wav"));
  const off = src.indexOf("data") + 8, ns = (src.length - off) >> 1, sr = 48000, n = ns + sr, b = Buffer.alloc(44 + n * 2);
  b.write("RIFF", 0); b.writeUInt32LE(36 + n * 2, 4); b.write("WAVEfmt ", 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22); b.writeUInt32LE(sr, 24); b.writeUInt32LE(sr * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34);
  b.write("data", 36); b.writeUInt32LE(n * 2, 40);
  let seed = 7; const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296) * 2 - 1;
  for (let i = 0; i < n; i++) {
    const v = (i < ns ? src.readInt16LE(off + i * 2) / 32768 * 0.7 : 0) + rnd() * 0.0056 * 1.73;
    b.writeInt16LE(Math.max(-32767, Math.min(32767, Math.round(v * 32767))), 44 + i * 2);
  }
  writeFileSync(path.join(dir, "voz.wav"), b);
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

const srv = await startSrv();
const browser = await chromium.launch({ headless: true, args: ["--mute-audio", "--autoplay-policy=no-user-gesture-required",
  "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", `--use-file-for-fake-audio-capture=${path.join(dir, "voz.wav")}`] });

// mede a faixa que vai para a call por ~4 s: quanto sai por segundo, volume da voz (10% mais altos dos trechos de
// 10 ms) e o ruido que sobra (mediana dos 30% mais baixos)
const measure = (page, ms = 6000) => page.evaluate(async (ms) => {
  const track = V.mic.getAudioTracks()[0];
  const reader = new MediaStreamTrackProcessor({ track: track.clone() }).readable.getReader();
  let samples = 0; const dbs = []; let acc = 0, accN = 0;
  const t0 = performance.now(), end = t0 + ms;
  const stop = setTimeout(() => reader.cancel().catch(() => {}), ms + 800);
  while (performance.now() < end) {
    const r = await Promise.race([reader.read(), new Promise((res) => setTimeout(() => res({ timeout: true }), 600))]);
    if (r.timeout) continue;
    if (r.done) break;
    const f = r.value; samples += f.numberOfFrames;
    const buf = new Float32Array(f.numberOfFrames);
    try { f.copyTo(buf, { planeIndex: 0, format: "f32-planar" }); for (const v of buf) { acc += v * v; if (++accN === 480) { dbs.push(10 * Math.log10(acc / 480 + 1e-12)); acc = 0; accN = 0; } } } catch {}
    f.close();
  }
  const wall = (performance.now() - t0) / 1000;
  clearTimeout(stop); reader.cancel().catch(() => {});
  dbs.sort((a, b) => a - b);
  const top = dbs.slice(Math.floor(dbs.length * 0.9)), low = dbs.slice(0, Math.floor(dbs.length * 0.3));
  const mean = (a) => a.reduce((x, y) => x + y, 0) / Math.max(1, a.length);
  return { pct: Math.round((100 * samples) / (48000 * wall)), voz: +mean(top).toFixed(1), fundo: +(low[Math.floor(low.length / 2)] ?? -120).toFixed(1) };
}, ms);

async function open(motorAntigo) {
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(`http://localhost:${PORT}/`);
  await page.evaluate((m) => { if (m) localStorage.setItem("lobbyVozMotor", "1"); else localStorage.removeItem("lobbyVozMotor"); }, motorAntigo);
  await page.reload();
  await page.fill("#nameInput", motorAntigo ? "teste-antigo" : "teste-linha");
  await page.locator("#loginForm").evaluate((f) => f.requestSubmit());
  await page.waitForFunction(() => typeof S !== "undefined" && S.me && S.channels?.some((c) => c.type === "voice"), null, { timeout: 20000 });
  await page.evaluate(() => joinVoice(S.channels.find((c) => c.type === "voice").id));
  await page.waitForFunction(() => V.channel && Mic.raw && V.mic, null, { timeout: 20000 });
  await page.waitForTimeout(8000); // ajuste automatico de volume assentar (igual nos dois caminhos)
  return { page, errors };
}

try {
  // caminho antigo (referencia de volume e ruido)
  const old = await open(true);
  const ref = await measure(old.page);
  const oldInfo = await old.page.evaluate(() => ({ linha: !!Mic.linha, ia: realNoiseMode() }));
  check(!oldInfo.linha && oldInfo.ia === "forte", `referencia: caminho antigo com a IA (${oldInfo.ia})`);
  await old.page.evaluate(() => leaveVoice());
  await old.page.close();

  const { page, errors } = await open(false);
  const info = await page.evaluate(() => ({ linha: !!Mic.linha, ia: realNoiseMode(), aiOn: !!Mic.aiOn, motor: Mic.motorT }));
  check(info.linha, "a voz passa pela linha propria (worker), nao pelo motor de audio");
  check(info.ia === "forte" && info.aiOn, `filtro de IA ligado na linha (${info.ia})`);
  const now = await measure(page);
  console.log(`      antigo: ${JSON.stringify(ref)} | linha: ${JSON.stringify(now)}`);
  check(now.pct >= 95, `voz sai em tempo real (${now.pct}%)`);
  check(Math.abs(now.voz - ref.voz) <= 1.5, `volume da voz igual ao de antes (${now.voz} dB x ${ref.voz} dB)`);
  check(now.voz > -30, `voz com volume bom (${now.voz} dB)`);
  check(now.fundo <= ref.fundo + 2, `ruido de fundo nao aumenta (${now.fundo} dB x ${ref.fundo} dB)`);

  // PC engasgando: a linha trava 200 ms a cada meio segundo (40% do tempo parada) e nao pode perder voz
  await page.evaluate(() => Mic.linha.w.postMessage({ stall: 200 }));
  await page.waitForTimeout(500);
  const busy = await measure(page, 5000);
  await page.evaluate(() => Mic.linha.w.postMessage({ stall: 0 }));
  check(busy.pct >= 95, `PC engasgando: nenhuma parte da voz se perde (${busy.pct}%)`);
  check(Math.abs(busy.voz - ref.voz) <= 2, `PC engasgando: volume continua igual (${busy.voz} dB)`);
  const clk = await page.evaluate(async () => { const a = Mic.motorT, t = performance.now(); await new Promise((r) => setTimeout(r, 2000)); return Math.round(100 * (Mic.motorT - a) / ((performance.now() - t) / 1000)); });
  check(clk >= 90 && clk <= 110, `relogio da linha anda em tempo real para a protecao da voz (${clk}%)`);

  // desligar a IA e ligar de novo
  await page.evaluate(async () => { audioCfg().noiseMode = "off"; await Mic.openDevice(); });
  const off = await page.evaluate(() => ({ ia: realNoiseMode(), den: Mic.linha?.den }));
  await page.evaluate(async () => { audioCfg().noiseMode = "ia"; await Mic.openDevice(); });
  await page.waitForTimeout(6000);
  const on = await page.evaluate(() => ({ ia: realNoiseMode(), den: Mic.linha?.den }));
  const back = await measure(page);
  check(off.ia === "nao" && off.den === "" && on.ia === "forte" && on.den === "forte" && back.pct >= 95 && Math.abs(back.voz - ref.voz) <= 1.5,
    `desliga e liga a IA: volta com a IA e o mesmo volume (${JSON.stringify(off)} -> ${JSON.stringify(on)}, ${back.voz} dB)`);

  // volume de entrada 50% abaixa ~6 dB antes do ajuste automatico (que depois compensa): so confere que chega na linha
  await page.evaluate(() => { audioCfg().agc = false; Mic.openDevice(); audioCfg().inVol = 50; Mic.applyGain(); });
  await page.waitForTimeout(1500);
  const half = await measure(page, 2500);
  await page.evaluate(() => { audioCfg().inVol = 100; Mic.applyGain(); });
  await page.waitForTimeout(1500);
  const full = await measure(page, 2500);
  await page.evaluate(() => { audioCfg().agc = true; Mic.openDevice(); });
  check(full.voz - half.voz > 4 && full.voz - half.voz < 8, `volume de entrada vale na linha (100%: ${full.voz} dB, 50%: ${half.voz} dB)`);

  // ouvir o proprio microfone
  const mon = await page.evaluate(async () => { try { Mic.setMonitor(true); await new Promise((r) => setTimeout(r, 300)); const on = !!Mic.monitor; Mic.setMonitor(false); return { on, off: !Mic.monitor }; } catch (e) { return { err: String(e) }; } });
  check(mon.on && mon.off, "ouvir o proprio microfone liga e desliga" + (mon.err ? ": " + mon.err : ""));

  // sai e entra de novo
  await page.evaluate(() => leaveVoice());
  await page.waitForTimeout(800);
  await page.evaluate(() => joinVoice(S.channels.find((c) => c.type === "voice").id));
  await page.waitForFunction(() => V.channel && Mic.raw && V.mic, null, { timeout: 20000 });
  await page.waitForTimeout(6000);
  const again = await measure(page);
  check(again.pct >= 95 && Math.abs(again.voz - ref.voz) <= 1.5, `saiu e entrou de novo: voz em tempo real e no mesmo volume (${again.pct}%, ${again.voz} dB)`);

  // se a linha cair, volta sozinha para o motor de audio e a voz continua
  await page.evaluate(() => Mic.linhaCaiu());
  await page.waitForTimeout(8000);
  await measure(page, 2000);
  const fb = await measure(page);
  const fbi = await page.evaluate(() => ({ linha: !!Mic.linha, ia: realNoiseMode() }));
  // (o motor de audio e a reserva antiga: com o PC carregado ele mesmo anda a ~70%, o problema que a linha resolve)
  check(!fbi.linha && fbi.ia === "forte" && fb.pct >= 50 && Math.abs(fb.voz - ref.voz) <= 1.5, `linha caiu: volta para o motor de audio com a IA, sem a voz sumir (${fb.pct}%, ${fb.voz} dB)`);
  check(!errors.length, "sem erros na pagina" + (errors.length ? ": " + errors.slice(0, 3).join(" | ") : ""));
} finally {
  await browser.close();
  await stopSrv(srv).catch(() => {});
  rmSync(dir, { recursive: true, force: true });
}
console.log(fail ? "RESULTADO: FALHOU" : "RESULTADO: OK");
process.exit(fail ? 1 : 0);
