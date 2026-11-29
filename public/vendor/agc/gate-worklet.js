// Portao do microfone (detecao de voz) rodando no motor de audio, como no Discord:
// decide a cada 2,7 ms se o microfone esta aberto, sem depender da tela do app (que atrasa quando o PC esta ocupado
// e comia o comeco das palavras). Entrada 0 = sinal para medir (volume de entrada), entrada 1 = voz que sai
// (ja atrasada 40 ms, para o microfone abrir antes da silaba chegar). Saida = voz com o portao aplicado.
class LobbyGate extends AudioWorkletProcessor {
  constructor() {
    super();
    this.cfg = { mode: "voice", autoSens: true, sens: -60, aiOn: false, hold: 0.9, pttDelay: 0.2 };
    this.ptt = false;
    this.pttHold = 0;
    this.holdUntil = 0;
    this.open = false;
    this.g = 0;
    this.floor = -70;
    this.win = new Float32Array(1024); // ultimos ~21 ms (mesma janela do medidor antigo)
    this.wi = 0;
    this.sum = 0;
    this.n = 0;
    this.lastPost = 0;
    this.level = -100;
    this.port.onmessage = (e) => {
      const d = e.data || {};
      if (d.cfg) Object.assign(this.cfg, d.cfg);
      if ("ptt" in d) {
        if (this.ptt && !d.ptt) this.pttHold = currentTime + (this.cfg.pttDelay || 0);
        this.ptt = !!d.ptt;
      }
      if (d.reset) { this.open = false; this.g = 0; this.holdUntil = 0; this.pttHold = 0; this.ptt = false; }
    };
  }
  threshold() {
    const c = this.cfg;
    // com a IA o fundo fica quase mudo: piso fixo; sem ela, acompanha o ruido do ambiente
    return c.autoSens ? Math.min(-30, c.aiOn ? -58 : Math.max(-65, this.floor + 10)) : c.sens;
  }
  process(inputs, outputs) {
    const det = inputs[0]?.[0];
    const x = inputs[1]?.[0];
    const y = outputs[0]?.[0];
    if (!y) return true;
    // nivel: media movel dos quadrados nos ultimos 1024 pontos
    if (det) {
      for (let i = 0; i < det.length; i++) {
        const s = det[i] * det[i];
        this.sum += s - this.win[this.wi];
        this.win[this.wi] = s;
        this.wi = (this.wi + 1) & 1023;
      }
    } else {
      for (let i = 0; i < 128; i++) { this.sum -= this.win[this.wi]; this.win[this.wi] = 0; this.wi = (this.wi + 1) & 1023; }
    }
    if (this.sum < 0) this.sum = 0;
    const db = Math.max(-100, 10 * Math.log10(this.sum / 1024 + 1e-18));
    this.level = db;
    // ruido de fundo: desce rapido, sobe devagar (a cada ~10 ms, igual ao de antes)
    if (++this.n % 4 === 0) this.floor = db < this.floor ? this.floor * 0.9 + db * 0.1 : this.floor + 0.015;
    const t = currentTime;
    let want;
    if (this.cfg.mode === "ptt") want = this.ptt || t < this.pttHold;
    else {
      if (db > this.threshold()) this.holdUntil = t + (this.cfg.hold || 0.9);
      want = t < this.holdUntil;
    }
    this.open = want;
    // abre em ~3 ms, fecha em ~80 ms (sem estalo)
    const k = want ? 1 - Math.exp(-1 / (0.003 * sampleRate)) : 1 - Math.exp(-1 / (0.08 * sampleRate));
    const target = want ? 1 : 0;
    let g = this.g;
    if (x) for (let i = 0; i < y.length; i++) { g += (target - g) * k; y[i] = x[i] * g; }
    else { for (let i = 0; i < y.length; i++) g += (target - g) * k; y.fill(0); }
    if (g < 1e-6 && !want) g = 0;
    this.g = g;
    for (let c = 1; c < outputs[0].length; c++) outputs[0][c].set(y);
    // avisa a tela ~30 vezes por segundo (medidor e borda verde de quem fala)
    if (t - this.lastPost >= 0.033) { this.lastPost = t; this.port.postMessage({ level: db, open: want, floor: this.floor }); }
    return true;
  }
}
registerProcessor("lobby-gate", LobbyGate);
