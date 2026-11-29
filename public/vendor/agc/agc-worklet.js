// Ajuste automatico de volume da voz (depois do filtro de ruido), no espirito do AGC do Discord/WebRTC:
// - mede o nivel SO enquanto a pessoa fala (acima do piso), entao o silencio/ruido nunca e aumentado
// - leva a fala para um nivel alvo (padrao -20 dBFS), subindo no maximo +24 dB e descendo no maximo -12 dB
// - muda o ganho devagar (sem "bombear") e tem um limitador suave no fim para nunca estourar
class LobbyAgc extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const o = options?.processorOptions || {};
    this.target = o.target ?? -20;   // dBFS (media em dB dos trechos com fala)
    this.maxGain = o.maxGain ?? 24;  // dB
    this.minGain = o.minGain ?? -12; // dB
    this.floor = o.floor ?? -50;     // abaixo disso e silencio/ruido: nao mede
    this.level = o.start ?? -32;     // nivel de fala estimado (dB)
    this.cur = 1;                    // ganho atual (linear)
    this.env = 0;                    // pico recente (limitador)
    this.lg = 1;                     // ganho do limitador (suave)
    this.dl = new Float32Array(96);  // 2 ms de antecedencia: o limitador abaixa ANTES do pico chegar
    this.di = 0;
    this.on = true;
    this.port.onmessage = (e) => {
      const d = e.data || {};
      if ("on" in d) this.on = !!d.on;
      if (typeof d.target === "number") this.target = d.target;
    };
  }
  process(inputs, outputs) {
    const out = outputs[0];
    const y = out?.[0];
    if (!y) return true;
    const x = inputs[0]?.[0];
    if (!x) { for (const ch of out) ch.fill(0); return true; }
    let s = 0;
    for (let i = 0; i < x.length; i++) s += x[i] * x[i];
    const db = 10 * Math.log10(s / x.length + 1e-12);
    // nivel de fala: sobe rapido (~130 ms) quando a voz fica mais alta, desce devagar (~700 ms); ignora silencio
    if (db > this.floor) this.level += (db - this.level) * (db > this.level ? 0.02 : 0.002);
    const wantDb = this.on ? Math.max(this.minGain, Math.min(this.maxGain, this.target - this.level)) : 0;
    const want = Math.pow(10, wantDb / 20);
    for (let i = 0; i < x.length; i++) {
      this.cur += (want - this.cur) * 0.0002; // ~100 ms: o volume muda devagar, sem "bombear"
      let v = x[i] * this.cur;
      // limitador limpo: quando um pico passaria de -1 dBFS, abaixa o volume por um instante (solta em ~100 ms)
      // em vez de amassar a onda (o antigo distorcia as silabas mais fortes)
      const a = v < 0 ? -v : v;
      this.env = a > this.env ? a : this.env * 0.9998;
      const g = this.env > 0.85 ? 0.85 / this.env : 1;
      this.lg += (g - this.lg) * (g < this.lg ? 0.06 : 0.002);
      const d = this.dl[this.di]; this.dl[this.di] = v; this.di = (this.di + 1) % 96;
      v = d * this.lg;
      y[i] = v > 0.98 ? 0.98 : v < -0.98 ? -0.98 : v;
    }
    for (let k = 1; k < out.length; k++) out[k].set(y);
    return true;
  }
}
registerProcessor("lobby-agc", LobbyAgc);
