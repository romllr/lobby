// Linha propria da voz (04-12-2026): o microfone e tratado aqui, fora do motor de audio do navegador.
// Antes a voz passava por um AudioContext ligado a uma saida "muda": com o PC ocupado (jogo, live) o relogio dele
// atrasava e PULAVA tempo (a voz saia a ~65% da velocidade real = picotada, "artefato do nada"), e a protecao trocava
// para o modo direto com o filtro fraco do navegador (o ruido de fundo passava).
// Aqui quem manda e o relogio do proprio microfone: cada pedaco que o microfone entrega e tratado e devolvido para a
// call, nenhum e pulado; se o PC engasgar, os pedacos esperam na fila e sao tratados logo depois.
// Os filtros sao EXATAMENTE os mesmos de antes (mesmos arquivos dos worklets: corte de grave, IA de ruido, volume de
// entrada, ajuste automatico de volume, portao com 40 ms de antecedencia), rodados em blocos de 128 como no motor.
const SR = 48000, Q = 128;
let frames = 0; // amostras tratadas (o "relogio" dos filtros)
globalThis.sampleRate = SR;
Object.defineProperty(globalThis, "currentFrame", { get: () => frames });
Object.defineProperty(globalThis, "currentTime", { get: () => frames / SR });
const classes = {};
globalThis.registerProcessor = (name, cls) => { classes[name] = cls; };
globalThis.AudioWorkletProcessor = class {
  constructor() {
    const ch = new MessageChannel();
    this.port = ch.port1;
    this.port.start();
    this._outer = ch.port2;
  }
};
const loaded = new Map();
const load = (url) => { if (!loaded.has(url)) loaded.set(url, import(url)); return loaded.get(url); };
// cria um filtro do jeito que o motor criaria; o que ele manda pela porta vai para a tela com o nome dele
function make(name, cls, options) {
  const p = new classes[cls](options);
  p._name = name;
  p._outer.onmessage = (e) => postMessage({ from: name, data: e.data, t: frames / SR });
  return p;
}

// corte de grave igual ao BiquadFilterNode "highpass" (formula da especificacao do Web Audio: Q em dB)
function highpass(f0, qDb) {
  const w0 = 2 * Math.PI * f0 / SR, a = Math.sin(w0) / (2 * Math.pow(10, qDb / 20)), c = Math.cos(w0), a0 = 1 + a;
  const b0 = (1 + c) / 2 / a0, b1 = -(1 + c) / a0, b2 = (1 + c) / 2 / a0, a1 = -2 * c / a0, a2 = (1 - a) / a0;
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  return (buf) => { for (let i = 0; i < buf.length; i++) { const x = buf[i], y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2; x2 = x1; x1 = x; y2 = y1; y1 = y; buf[i] = y; } };
}

const st = {
  hpOn: true, hp: highpass(85, 0.7), den: null, denName: "", inVol: 1, agc: null, gate: null,
  pre: new Float32Array(1920), pi: 0, // 40 ms de antecedencia do portao (DelayNode de antes)
  reader: null, writer: null, gen: 0, t0: null, sent: 0,
  inQ: new Float32Array(Q), inN: 0, outQ: new Float32Array(4800), outN: 0,
  stall: 0, chunks: 0, // so para teste: trava a linha N ms a cada meio segundo (simula o PC engasgando)
};
const a = { x: new Float32Array(Q), den: new Float32Array(Q), agc: new Float32Array(Q), pre: new Float32Array(Q), out: new Float32Array(Q) };

function quantum() {
  const x = a.x;
  x.set(st.inQ);
  if (st.hpOn) st.hp(x);
  let cur = x;
  if (st.den) {
    // como no motor: a saida comeca zerada (a IA nao escreve nada enquanto junta o primeiro quadro)
    a.den.fill(0);
    try { st.den.process([[cur]], [[a.den]], {}); cur = a.den; }
    catch (e) { postMessage({ from: "den", error: String(e?.message || e), name: st.denName }); st.den = null; }
  }
  if (st.inVol !== 1) for (let i = 0; i < Q; i++) cur[i] *= st.inVol;
  if (st.agc) { st.agc.process([[cur]], [[a.agc]], {}); cur = a.agc; }
  // antecedencia de 40 ms: o portao mede a voz agora e aplica na voz de 40 ms atras
  for (let i = 0; i < Q; i++) { a.pre[i] = st.pre[st.pi]; st.pre[st.pi] = cur[i]; st.pi = (st.pi + 1) % st.pre.length; }
  if (st.gate) st.gate.process([[cur], [a.pre]], [[a.out]], {});
  else a.out.set(a.pre);
  frames += Q;
  if (st.outN + Q > st.outQ.length) { const n = new Float32Array(st.outQ.length * 2); n.set(st.outQ.subarray(0, st.outN)); st.outQ = n; }
  st.outQ.set(a.out, st.outN); st.outN += Q;
}

function flush() {
  // devolve em pedacos de 10 ms (o tamanho que a call usa)
  while (st.outN >= 480) {
    const data = st.outQ.slice(0, 480);
    st.outQ.copyWithin(0, 480, st.outN); st.outN -= 480;
    const ts = st.t0 + Math.round(st.sent * 1e6 / SR);
    st.sent += 480;
    try { st.writer?.write(new AudioData({ format: "f32-planar", sampleRate: SR, numberOfFrames: 480, numberOfChannels: 1, timestamp: ts, data })); } catch {}
  }
}

async function pump(gen) {
  const reader = st.reader;
  let buf = new Float32Array(960);
  for (;;) {
    let r;
    try { r = await reader.read(); } catch { break; }
    if (r.done || gen !== st.gen) { r.value?.close(); break; }
    const ad = r.value;
    if (ad.sampleRate !== SR) { ad.close(); postMessage({ from: "voz", error: "taxa " + ad.sampleRate }); break; }
    if (st.t0 == null) st.t0 = ad.timestamp;
    const n = ad.numberOfFrames;
    if (buf.length < n) buf = new Float32Array(n);
    try { ad.copyTo(buf, { planeIndex: 0, format: "f32-planar" }); } catch { ad.close(); continue; }
    ad.close();
    for (let i = 0; i < n; i++) { st.inQ[st.inN++] = buf[i]; if (st.inN === Q) { st.inN = 0; quantum(); } }
    flush();
    if (st.stall && ++st.chunks % 50 === 0) { const until = performance.now() + st.stall; while (performance.now() < until); }
  }
}

onmessage = async (e) => {
  const d = e.data || {};
  try {
    if (d.writable) st.writer = d.writable.getWriter();
    if (d.load) {
      for (const u of d.load) await load(u);
      if (!st.agc && classes["lobby-agc"]) st.agc = make("agc", "lobby-agc", { processorOptions: d.agcOptions || {} });
      if (!st.gate && classes["lobby-gate"]) st.gate = make("gate", "lobby-gate", {});
      postMessage({ from: "voz", ready: true });
    }
    if (d.den !== undefined) {
      // troca do filtro de IA (null = sem IA); o antigo e desmontado
      try { st.den?.destroy?.(); } catch {}
      st.den = null; st.denName = "";
      if (d.den) {
        await load(d.den.url);
        st.den = make("den", d.den.cls, { processorOptions: d.den.options || {} });
        st.denName = d.den.name;
        // os filtros carregam o wasm sem esperar: espera ficar pronto antes de usar (ate 5 s)
        for (let i = 0; i < 250 && d.den.ready && !st.den[d.den.ready]; i++) await new Promise((r) => setTimeout(r, 20));
        if (d.den.ready && !st.den[d.den.ready]) throw new Error("filtro nao carregou");
      }
      postMessage({ from: "voz", den: st.denName });
    }
    if ("hpOn" in d) st.hpOn = !!d.hpOn;
    if (typeof d.inVol === "number") st.inVol = d.inVol;
    if (typeof d.stall === "number") st.stall = d.stall;
    if (d.to && d.msg !== undefined) { const p = d.to === "gate" ? st.gate : d.to === "agc" ? st.agc : d.to === "den" ? st.den : null; p?._outer.postMessage(d.msg); }
    if (d.readable) {
      // microfone novo: a linha passa a ler dele (o antigo para)
      st.gen++;
      try { await st.reader?.cancel(); } catch {}
      st.reader = d.readable.getReader();
      st.inN = 0;
      pump(st.gen);
    }
    if (d.stopInput) { st.gen++; try { await st.reader?.cancel(); } catch {} st.reader = null; }
    if (d.ask === "clock") postMessage({ from: "voz", clock: frames / SR, at: d.at });
  } catch (err) {
    postMessage({ from: d.den ? "den" : "voz", error: String(err?.message || err), name: d.den?.name });
  }
};
