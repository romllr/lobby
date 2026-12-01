// Regressao (01-12-2026): a voz do Heck saia a ~70% da velocidade real (35 pacotes/s em vez de 50, 0% de perda,
// medido no servidor) -> picotada e robotica para todos. O microfone (filtro de IA, portao, volume) rodava no MESMO
// motor de audio que toca os sons e segue o relogio da saida de som escolhida (fone/caixa). Se esse relogio
// atrasa ou trava, a voz enviada atrasa junto.
// Correcao: o microfone tem um motor de audio proprio, ligado a uma saida "muda" ({type:"none"}), que anda no
// relogio do sistema e nao depende de nenhum fone/caixa.
// O teste usa o app de verdade (public/ + server.js) num servidor local e um microfone falso (tom de 440 Hz):
//   1) entra na call e mede quanto da voz sai por segundo (amostras da faixa enviada / tempo real);
//   2) trava o motor da saida de som (suspend = o caso extremo de um fone com relogio lento) e mede de novo:
//      a voz tem que continuar saindo em tempo real;
//   3) o teste de "ouvir o proprio microfone" continua funcionando e a cadeia do filtro continua ligada.
// Precisa: Playwright do motion-studio (ou PLAYWRIGHT_PATH). Nao usa a VPS. Mudo (--mute-audio).
// Rodar: node tests/mic-motor-proprio.test.mjs
import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const PW = process.env.PLAYWRIGHT_PATH || path.join(homedir(), "motion-studio/node_modules/playwright/index.js");
const pwMod = await import(pathToFileURL(PW).href);
const { chromium } = pwMod.default ?? pwMod;

const dir = mkdtempSync(path.join(tmpdir(), "lobby-micmotor-"));
const PORT = 3400 + Math.floor(Math.random() * 200);
writeFileSync(path.join(dir, "config.json"), JSON.stringify({ nomeDoServidor: "Teste motor", senha: "", porta: PORT }));

// tom de 440 Hz, 48 kHz mono, alto o bastante para o portao abrir sempre
{
  const sr = 48000, n = sr * 4, b = Buffer.alloc(44 + n * 2);
  b.write("RIFF", 0); b.writeUInt32LE(36 + n * 2, 4); b.write("WAVEfmt ", 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22); b.writeUInt32LE(sr, 24); b.writeUInt32LE(sr * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34);
  b.write("data", 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(Math.sin((2 * Math.PI * 440 * i) / sr) * 0.4 * 32767), 44 + i * 2);
  writeFileSync(path.join(dir, "tom.wav"), b);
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
  "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", `--use-file-for-fake-audio-capture=${path.join(dir, "tom.wav")}`] });
try {
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(`http://localhost:${PORT}/`);
  await page.fill("#nameInput", "teste-motor");
  await page.locator("#loginForm").evaluate((f) => f.requestSubmit());
  await page.waitForFunction(() => typeof S !== "undefined" && S.me && S.channels?.some((c) => c.type === "voice"), null, { timeout: 20000 });
  await page.evaluate(() => joinVoice(S.channels.find((c) => c.type === "voice").id));
  await page.waitForFunction(() => V.channel && Mic.raw && V.mic, null, { timeout: 20000 });
  // o ajuste automatico de volume leva ~3-6 s para levar a voz ao volume certo (igual antes da correcao): espera
  await page.waitForTimeout(7000);

  // quanto da voz enviada (a faixa que vai para a call) sai por segundo: amostras recebidas / (48000 x tempo real),
  // e o volume dela (o tom tem que passar, nao so silencio)
  const rate = () => page.evaluate(async () => {
    const track = V.mic.getAudioTracks()[0];
    const reader = new MediaStreamTrackProcessor({ track: track.clone() }).readable.getReader();
    let samples = 0, sum = 0, k = 0;
    const t0 = performance.now(), end = t0 + 3000;
    const stop = setTimeout(() => reader.cancel().catch(() => {}), 3600);
    while (performance.now() < end) {
      const r = await Promise.race([reader.read(), new Promise((res) => setTimeout(() => res({ timeout: true }), 600))]);
      if (r.timeout) continue;
      if (r.done) break;
      const f = r.value;
      samples += f.numberOfFrames;
      const buf = new Float32Array(f.numberOfFrames);
      try { f.copyTo(buf, { planeIndex: 0, format: "f32-planar" }); for (const v of buf) { sum += v * v; k++; } } catch {}
      f.close();
    }
    const wall = (performance.now() - t0) / 1000;
    clearTimeout(stop); reader.cancel().catch(() => {});
    return { pct: Math.round((100 * samples) / (48000 * wall)), db: Math.round(10 * Math.log10(sum / Math.max(1, k) + 1e-12)) };
  });

  const before = await rate();
  check(before.pct >= 90 && before.db > -40, `normal: a voz sai em tempo real (${before.pct}% , ${before.db} dB)`);

  // a saida de som trava (fone/caixa com relogio lento ou parado)
  await page.evaluate(() => V.audioCtx.suspend());
  await page.waitForTimeout(500);
  const stalled = await rate();
  check(stalled.pct >= 90 && stalled.db > -40, `saida de som travada: a voz continua saindo em tempo real (${stalled.pct}%, ${stalled.db} dB)`);
  await page.evaluate(() => V.audioCtx.resume());

  // filtro de IA continua na cadeia e o motor do microfone nao segue a saida escolhida
  const st = await page.evaluate(() => ({ aiOn: !!Mic.aiOn, sep: Mic.ctx && Mic.ctx !== V.audioCtx, sink: typeof Mic.ctx?.sinkId === "object" ? Mic.ctx.sinkId.type : String(Mic.ctx?.sinkId) }));
  check(st.aiOn, `filtro de IA ligado (aiOn=${st.aiOn})`);
  check(st.sep, "o microfone tem motor de audio proprio (separado dos sons/saida)");
  check(st.sink === "none", `motor do microfone sem saida de som (sinkId=${st.sink})`);

  // trocar a saida de som nas configuracoes nao mexe no motor do microfone
  await page.evaluate(() => applyOutputAll());
  await page.waitForTimeout(300);
  const st2 = await page.evaluate(() => (typeof Mic.ctx?.sinkId === "object" ? Mic.ctx.sinkId.type : String(Mic.ctx?.sinkId)));
  check(st2 === "none", `depois de aplicar a saida de som: motor do microfone continua sem saida (${st2})`);

  // ouvir o proprio microfone (teste nas configuracoes) liga e desliga sem erro
  const mon = await page.evaluate(async () => {
    try { Mic.setMonitor(true); await new Promise((r) => setTimeout(r, 300)); const on = !!Mic.monitor; Mic.setMonitor(false); return { on, off: !Mic.monitor }; }
    catch (e) { return { err: String(e) }; }
  });
  check(mon.on && mon.off, "ouvir o proprio microfone liga e desliga" + (mon.err ? ": " + mon.err : ""));

  // sai e entra de novo: a voz volta em tempo real
  await page.evaluate(() => leaveVoice());
  await page.waitForTimeout(800);
  await page.evaluate(() => joinVoice(S.channels.find((c) => c.type === "voice").id));
  await page.waitForFunction(() => V.channel && Mic.raw && V.mic, null, { timeout: 20000 });
  await page.waitForTimeout(7000);
  const again = await rate();
  check(again.pct >= 90 && again.db > -40, `saiu e entrou de novo: voz em tempo real (${again.pct}%, ${again.db} dB)`);
  check(!errors.length, "sem erros na pagina" + (errors.length ? ": " + errors.slice(0, 3).join(" | ") : ""));
} finally {
  await browser.close();
  await stopSrv(srv).catch(() => {});
  rmSync(dir, { recursive: true, force: true });
}
console.log(fail ? "RESULTADO: FALHOU" : "RESULTADO: OK");
process.exit(fail ? 1 : 0);
