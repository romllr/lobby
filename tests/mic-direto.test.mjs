// Regressao (02-12-2026): a voz da ro saia a 66-94% da velocidade real "de vez em quando" (rede com 0% de perda):
// o motor de audio do microfone (WebAudio) andava atrasado com o PC ocupado, mesmo ja no filtro mais leve.
// Correcao: ultimo degrau da protecao da voz = modo direto (Mic.setDirect): a faixa do proprio microfone vai para a
// call pelo caminho nativo do WebRTC; o motor so decide quando o microfone abre.
// O teste usa o app de verdade (public/ + server.js) num servidor local, microfone falso (tom de 440 Hz) e 2 pessoas:
//   1) com o motor do microfone PARADO (suspend = o caso extremo do PC sem folga): sem o modo direto a voz para;
//      com o modo direto continua saindo em tempo real;
//   2) mudo, aperte-para-falar e o portao continuam valendo no modo direto;
//   3) a outra pessoa recebe a voz pela faixa nova (troca sem sair da call);
//   4) reabrir o microfone e sair/entrar de novo continuam no modo direto, com voz.
// Precisa: Playwright do motion-studio (ou PLAYWRIGHT_PATH). Nao usa a VPS. Mudo (--mute-audio).
// Rodar: node tests/mic-direto.test.mjs
import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const PW = process.env.PLAYWRIGHT_PATH || path.join(homedir(), "motion-studio/node_modules/playwright/index.js");
const pwMod = await import(pathToFileURL(PW).href);
const { chromium } = pwMod.default ?? pwMod;

const dir = mkdtempSync(path.join(tmpdir(), "lobby-micdireto-"));
const PORT = 3400 + Math.floor(Math.random() * 200);
writeFileSync(path.join(dir, "config.json"), JSON.stringify({ nomeDoServidor: "Teste direto", senha: "", porta: PORT }));

// tom de 440 Hz, 48 kHz mono, alto o bastante para o portao abrir sempre
{
  const sr = 48000, n = sr * 4, b = Buffer.alloc(44 + n * 2);
  b.write("RIFF", 0); b.writeUInt32LE(36 + n * 2, 4); b.write("WAVEfmt ", 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22); b.writeUInt32LE(sr, 24); b.writeUInt32LE(sr * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34);
  b.write("data", 36); b.writeUInt32LE(n * 2, 40);
  // parecido com voz (o filtro do navegador corta apito constante, que e ruido): tom grave com harmonicos, entonacao
  // variando e silabas (4 por segundo), sem chegar a zero para o portao ficar aberto
  for (let i = 0; i < n; i++) { const t = i / sr, f0 = 150 + 40 * Math.sin(2 * Math.PI * 0.7 * t), ph = 2 * Math.PI * (150 * t - (40 / (2 * Math.PI * 0.7)) * Math.cos(2 * Math.PI * 0.7 * t));
    const env = 0.45 + 0.55 * Math.abs(Math.sin(Math.PI * 4 * t)); let v = 0; for (let h = 1; h <= 8; h++) v += Math.sin(h * ph) / h;
    b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, v * 0.22 * env)) * 32767), 44 + i * 2); void f0; }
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
  // este teste cobre o motor de audio (a reserva da linha propria da voz, 04-12-2026): forca o motor
  await page.evaluate(() => localStorage.setItem("lobbyVozMotor", "1"));
  await page.reload();
  await page.fill("#nameInput", "teste-motor");
  await page.locator("#loginForm").evaluate((f) => f.requestSubmit());
  await page.waitForFunction(() => typeof S !== "undefined" && S.me && S.channels?.some((c) => c.type === "voice"), null, { timeout: 20000 });
  await page.evaluate(() => joinVoice(S.channels.find((c) => c.type === "voice").id));
  await page.waitForFunction(() => V.channel && Mic.raw && V.mic, null, { timeout: 20000 });
  // o ajuste automatico de volume leva ~3-6 s para levar a voz ao volume certo (igual antes da correcao): espera
  await page.waitForTimeout(7000);

  // quanto da voz enviada (a faixa que vai para a call) sai por segundo: amostras recebidas / (48000 x tempo real),
  // e o volume dela (o tom tem que passar, nao so silencio)
  const rate = (pg = page) => pg.evaluate(async () => {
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

  const chan = () => page.evaluate(() => S.channels.find((c) => c.type === "voice").id);
  const normal = await rate();
  // so registra: com o PC ocupado o motor ja sai abaixo de 100% aqui (medido 70% em 02-12-2026 = o problema real)
  console.log(`info   antes, pelo motor de audio: ${normal.pct}% da voz, ${normal.db} dB${normal.pct < 90 ? " (o problema aconteceu agora)" : ""}`);
  check(normal.db > -40, `antes: a voz passa pelo motor (${normal.db} dB)`);

  // motor do microfone parado sem o modo direto: reproduz o problema (a voz nao sai)
  await page.evaluate(() => Mic.ctx.suspend());
  await page.waitForTimeout(400);
  const travado = await rate();
  check(travado.pct < 50 || travado.db < -60, `motor parado SEM modo direto: a voz para (reproduz o problema: ${travado.pct}%, ${travado.db} dB)`);
  await page.evaluate(() => Mic.ctx.resume());

  // liga o modo direto (o que a protecao da voz faz sozinha)
  const ids = await page.evaluate(async () => { const antes = V.mic.getAudioTracks()[0].id; await Mic.setDirect(true); return { antes, depois: V.mic.getAudioTracks()[0].id, direto: V.mic !== Mic.dest.stream }; });
  check(ids.direto && ids.antes !== ids.depois, "modo direto: a call passa a usar a faixa do proprio microfone");
  const filtro = await page.evaluate(() => ({ ns: Mic.raw.getAudioTracks()[0].getSettings().noiseSuppression, ia: !!Mic.aiOn }));
  check(filtro.ns === true && !filtro.ia, `modo direto: filtro de ruido do navegador ligado na faixa (ns=${filtro.ns}, ia=${filtro.ia})`);
  await page.waitForTimeout(500);
  const dir = await rate();
  check(dir.pct >= 90 && dir.db > -40, `modo direto: voz em tempo real (${dir.pct}%, ${dir.db} dB)`);

  // agora com o motor parado a voz continua
  await page.evaluate(() => Mic.ctx.suspend());
  await page.waitForTimeout(600);
  const dirTravado = await rate();
  check(dirTravado.pct >= 90 && dirTravado.db > -40, `modo direto com o motor PARADO: a voz continua saindo (${dirTravado.pct}%, ${dirTravado.db} dB)`);
  await page.evaluate(() => Mic.ctx.resume());
  await page.waitForTimeout(400);

  // mudo
  await page.evaluate(() => toggleMic());
  await page.waitForTimeout(300);
  const mudo = await rate();
  check(mudo.db < -60, `modo direto + mudo: nao sai voz (${mudo.db} dB)`);
  await page.evaluate(() => toggleMic());
  await page.waitForTimeout(300);
  const volta = await rate();
  check(volta.db > -40, `tirou o mudo: a voz volta (${volta.db} dB)`);

  // aperte-para-falar: fechado sem a tecla, abre com a tecla
  await page.evaluate(() => { saveAudio({ mode: "ptt" }); Mic.sync(); Mic.ptt = false; });
  await page.waitForTimeout(700);
  const pttOff = await rate();
  await page.evaluate(() => { Mic.ptt = true; });
  await page.waitForTimeout(300);
  const pttOn = await rate();
  check(pttOff.db < -60 && pttOn.db > -40, `aperte-para-falar no modo direto: solto ${pttOff.db} dB, apertado ${pttOn.db} dB`);
  await page.evaluate(() => { Mic.ptt = false; saveAudio({ mode: "voice" }); Mic.sync(); });
  await page.waitForTimeout(500);

  // segunda pessoa: recebe a voz (faixa nova, sem ninguem sair da call)
  const ctxB = await browser.newContext();
  const pageB = await ctxB.newPage();
  pageB.on("pageerror", (e) => errors.push("B: " + String(e)));
  await pageB.goto(`http://localhost:${PORT}/`);
  await pageB.fill("#nameInput", "teste-ouvinte");
  await pageB.locator("#loginForm").evaluate((f) => f.requestSubmit());
  await pageB.waitForFunction(() => typeof S !== "undefined" && S.me && S.channels?.some((c) => c.type === "voice"), null, { timeout: 20000 });
  await pageB.evaluate((id) => joinVoice(id), await chan());
  await pageB.waitForFunction(() => V.peers.size > 0, null, { timeout: 20000 });
  // A troca de microfone (reabrir) com B na call: a faixa nova chega para B
  await page.evaluate(() => Mic.openDevice());
  await page.waitForTimeout(4000);
  const envia = await page.evaluate(() => { const t = V.mic.getAudioTracks()[0]; const p = [...V.peers.values()][0]; const tx = p?.pc?.getTransceivers().find((x) => x.receiver.track.kind === "audio"); return { mesma: tx?.sender.track === t, direto: Mic.direct && V.mic === Mic.dstream, estado: p?.pc?.connectionState, tem: !!tx?.sender.track, n: V.peers.size }; });
  if (!envia.mesma) console.log("debug", JSON.stringify(envia));
  check(envia.mesma && envia.direto, "microfone reaberto com outra pessoa na call: a call usa a faixa nova do modo direto");
  const ouve = await pageB.evaluate(async () => {
    const p = [...V.peers.values()][0]; let lvl = 0, bytes = 0;
    for (let i = 0; i < 10; i++) { (await p.pc.getStats()).forEach((x) => { if (x.type === "inbound-rtp" && x.kind === "audio") { lvl = Math.max(lvl, x.audioLevel || 0); bytes = x.bytesReceived; } }); await new Promise((r) => setTimeout(r, 200)); }
    return { lvl, bytes };
  });
  check(ouve.lvl > 0.05 && ouve.bytes > 5000, `a outra pessoa ouve a voz (nivel ${ouve.lvl.toFixed(2)}, ${ouve.bytes} bytes)`);
  // trava do mudo: no mudo, uma faixa ligada saindo para a call (o bug "mutei e continuam me ouvindo") e desligada
  // em ate 2 s; se for uma faixa estranha, a certa volta para o lugar e tirar o mudo continua funcionando
  const nivelB = () => pageB.evaluate(async () => {
    const p = [...V.peers.values()][0]; let lvl = 0;
    for (let i = 0; i < 6; i++) { (await p.pc.getStats()).forEach((x) => { if (x.type === "inbound-rtp" && x.kind === "audio") lvl = Math.max(lvl, x.audioLevel || 0); }); await new Promise((r) => setTimeout(r, 200)); }
    return lvl;
  });
  await page.evaluate(() => toggleMic());
  await page.waitForTimeout(800);
  check((await nivelB()) < 0.01, "no mudo: a outra pessoa nao ouve");
  await page.evaluate(async () => { const p = [...V.peers.values()][0]; const tx = p.pc.getTransceivers().find((x) => x.receiver.track.kind === "audio"); const t = Mic.raw.getAudioTracks()[0].clone(); t.enabled = true; await tx.sender.replaceTrack(t); });
  await page.waitForTimeout(400);
  const vazou = await nivelB();
  await page.waitForTimeout(2600);
  const depois = await nivelB();
  const fix = await page.evaluate(() => { const p = [...V.peers.values()][0]; const tx = p.pc.getTransceivers().find((x) => x.receiver.track.kind === "audio"); return { certa: tx.sender.track === V.mic.getAudioTracks()[0], ligada: tx.sender.track.enabled }; });
  check(depois < 0.01 && fix.certa && !fix.ligada, `mudo vazando (simulado: ouvia ${vazou.toFixed(2)}): em 2 s para (${depois.toFixed(2)}) e a faixa certa volta`);
  await page.evaluate(() => toggleMic());
  await page.waitForTimeout(800);
  check((await nivelB()) > 0.05, "tirou o mudo depois disso: a outra pessoa volta a ouvir");
  // o aperto passou: volta para a voz normal com o filtro de IA, e a outra pessoa continua ouvindo
  const normalDeNovo = await page.evaluate(async () => { await Mic.setDirect(false); await new Promise((r) => setTimeout(r, 1500)); const p = [...V.peers.values()][0]; const tx = p.pc.getTransceivers().find((x) => x.receiver.track.kind === "audio");
    return { motor: V.mic === Mic.dest.stream, naCall: tx.sender.track === V.mic.getAudioTracks()[0], ia: !!Mic.aiOn, ns: Mic.raw.getAudioTracks()[0].getSettings().noiseSuppression }; });
  check(normalDeNovo.motor && normalDeNovo.naCall && normalDeNovo.ia && normalDeNovo.ns === false, `voltou para a voz normal: filtro de IA de volta, na call sem sair (${JSON.stringify(normalDeNovo)})`);
  check((await nivelB()) > 0.05, "depois de voltar: a outra pessoa continua ouvindo");
  await page.evaluate(() => Mic.setDirect(true));
  await ctxB.close();

  // sai e entra de novo: continua no modo direto, com voz
  await page.evaluate(() => leaveVoice());
  await page.waitForTimeout(800);
  await page.evaluate((id) => joinVoice(id), await chan());
  await page.waitForFunction(() => V.channel && Mic.raw && V.mic, null, { timeout: 20000 });
  await page.waitForTimeout(1500);
  const again = await rate();
  const still = await page.evaluate(() => Mic.direct && V.mic === Mic.dstream);
  check(still && again.pct >= 90 && again.db > -40, `saiu e entrou de novo: continua direto e com voz (${again.pct}%, ${again.db} dB)`);
  check(!errors.length, "sem erros na pagina" + (errors.length ? ": " + errors.slice(0, 3).join(" | ") : ""));
} finally {
  await browser.close();
  await stopSrv(srv).catch(() => {});
  rmSync(dir, { recursive: true, force: true });
}
console.log(fail ? "RESULTADO: FALHOU" : "RESULTADO: OK");
process.exit(fail ? 1 : 0);
