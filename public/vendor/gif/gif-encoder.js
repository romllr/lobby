// Codificador de GIF animado (feito para o Lobby, sem dependencias).
// Uma paleta so para todos os quadros (median cut sobre uma amostra), para as cores nao piscarem entre quadros.
// Uso: const bytes = await LobbyGif.encode(frames, w, h, { delay: 8 }); frames = [Uint8ClampedArray RGBA...]
(function () {
  // ---- paleta: median cut em RGB ----
  function buildPalette(frames, max = 256) {
    const total = frames.length * (frames[0].length / 4);
    const step = Math.max(1, Math.floor(total / 60000));
    const px = [];
    let k = 0;
    for (const f of frames) for (let i = 0; i < f.length; i += 4) { if (k++ % step === 0) px.push((f[i] << 16) | (f[i + 1] << 8) | f[i + 2]); }
    let boxes = [px];
    while (boxes.length < max) {
      // divide a caixa com a maior variacao
      let bi = -1, bestRange = -1, bestCh = 0;
      boxes.forEach((b, i) => {
        if (b.length < 2) return;
        for (let ch = 0; ch < 3; ch++) {
          const sh = 16 - ch * 8;
          let lo = 255, hi = 0;
          for (const c of b) { const v = (c >> sh) & 255; if (v < lo) lo = v; if (v > hi) hi = v; }
          if (hi - lo > bestRange) { bestRange = hi - lo; bi = i; bestCh = sh; }
        }
      });
      if (bi < 0 || bestRange <= 0) break;
      const b = boxes[bi].sort((x, y) => ((x >> bestCh) & 255) - ((y >> bestCh) & 255));
      const mid = b.length >> 1;
      boxes.splice(bi, 1, b.slice(0, mid), b.slice(mid));
    }
    const pal = boxes.filter((b) => b.length).map((b) => {
      let r = 0, g = 0, bl = 0;
      for (const c of b) { r += (c >> 16) & 255; g += (c >> 8) & 255; bl += c & 255; }
      return [Math.round(r / b.length), Math.round(g / b.length), Math.round(bl / b.length)];
    });
    while (pal.length < max) pal.push([0, 0, 0]);
    return pal;
  }
  // ---- cor -> indice (cache de 15 bits) ----
  function mapper(pal) {
    const cache = new Int16Array(32768).fill(-1);
    return (r, g, b) => {
      const key = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
      let v = cache[key];
      if (v >= 0) return v;
      let best = 0, bd = 1e9;
      for (let i = 0; i < pal.length; i++) {
        const p = pal[i], dr = p[0] - r, dg = p[1] - g, db = p[2] - b;
        const d = dr * dr * 2 + dg * dg * 4 + db * db * 3;
        if (d < bd) { bd = d; best = i; }
      }
      cache[key] = best;
      return best;
    };
  }
  // ---- LZW do GIF ----
  function lzw(indices, out) {
    const minCode = 8, clear = 256, eoi = 257;
    out.push(minCode);
    let buf = [], cur = 0, nbits = 0;
    const emit = (code, size) => {
      cur |= code << nbits; nbits += size;
      while (nbits >= 8) { buf.push(cur & 255); cur >>>= 8; nbits -= 8; if (buf.length === 255) { out.push(255, ...buf); buf = []; } }
    };
    let dict = new Map(), next = 258, size = 9;
    emit(clear, size);
    let prefix = indices[0];
    for (let i = 1; i < indices.length; i++) {
      const c = indices[i], key = prefix * 256 + c;
      const hit = dict.get(key);
      if (hit !== undefined) { prefix = hit; continue; }
      emit(prefix, size);
      if (next < 4096) {
        dict.set(key, next++);
        if (next > (1 << size) && size < 12) size++;
      } else {
        emit(clear, size);
        dict = new Map(); next = 258; size = 9;
      }
      prefix = c;
    }
    emit(prefix, size);
    emit(eoi, size);
    if (nbits > 0) buf.push(cur & 255);
    if (buf.length) out.push(buf.length, ...buf);
    out.push(0);
  }
  async function encode(frames, w, h, { delay = 8, onProgress } = {}) {
    const pal = buildPalette(frames);
    const map = mapper(pal);
    const out = [];
    const str = (s) => { for (const ch of s) out.push(ch.charCodeAt(0)); };
    const u16 = (v) => out.push(v & 255, (v >> 8) & 255);
    str("GIF89a"); u16(w); u16(h);
    out.push(0xf7, 0, 0); // paleta global de 256 cores
    for (const p of pal) out.push(p[0], p[1], p[2]);
    out.push(0x21, 0xff, 11); str("NETSCAPE2.0"); out.push(3, 1, 0, 0, 0); // repete para sempre
    const idx = new Uint8Array(w * h);
    for (let f = 0; f < frames.length; f++) {
      const d = frames[f];
      for (let i = 0, j = 0; j < idx.length; i += 4, j++) idx[j] = map(d[i], d[i + 1], d[i + 2]);
      out.push(0x21, 0xf9, 4, 0, delay & 255, (delay >> 8) & 255, 0, 0);
      out.push(0x2c); u16(0); u16(0); u16(w); u16(h); out.push(0);
      const block = [];
      lzw(idx, block);
      for (let i = 0; i < block.length; i += 50000) out.push(...block.slice(i, i + 50000));
      onProgress?.((f + 1) / frames.length);
      await new Promise((r) => setTimeout(r, 0));
    }
    out.push(0x3b);
    return new Uint8Array(out);
  }
  window.LobbyGif = { encode };
})();
