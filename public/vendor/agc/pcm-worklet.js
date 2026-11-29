// Toca o som do computador que chega do capturador (sysaudio.exe) como uma faixa de audio da transmissao.
// Recebe PCM 16 bits estereo 48 kHz em pedacos; segura ~30 ms de folga e nunca deixa acumular mais de ~120 ms
// (se acumular, pula para frente: a transmissao fica sempre em tempo real, sem atraso crescendo).
class LobbyPcm extends AudioWorkletProcessor {
  constructor() {
    super();
    this.cap = 48000;
    this.L = new Float32Array(this.cap);
    this.R = new Float32Array(this.cap);
    this.w = 0; this.r = 0; this.n = 0; this.started = false;
    this.port.onmessage = (e) => {
      const s = e.data;
      if (!(s instanceof Int16Array)) return;
      const frames = s.length >> 1;
      for (let i = 0; i < frames; i++) {
        this.L[this.w] = s[2 * i] / 32768;
        this.R[this.w] = s[2 * i + 1] / 32768;
        this.w = (this.w + 1) % this.cap;
        if (this.n < this.cap) this.n++; else this.r = (this.r + 1) % this.cap;
      }
      if (this.n > 5760) { const drop = this.n - 1920; this.r = (this.r + drop) % this.cap; this.n -= drop; }
    };
  }
  process(_inputs, outputs) {
    const out = outputs[0];
    const l = out[0], r = out[1] || out[0];
    if (!l) return true;
    if (!this.started) {
      if (this.n >= 1440) this.started = true;
      else { l.fill(0); if (r !== l) r.fill(0); return true; }
    }
    for (let i = 0; i < l.length; i++) {
      if (this.n > 0) { l[i] = this.L[this.r]; r[i] = this.R[this.r]; this.r = (this.r + 1) % this.cap; this.n--; }
      else { l[i] = 0; r[i] = 0; this.started = false; }
    }
    return true;
  }
}
registerProcessor("lobby-pcm", LobbyPcm);
