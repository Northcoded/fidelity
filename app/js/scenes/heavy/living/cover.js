// What a cover is made of: a smooth relief, the order its parts are in by light and by colour, and where its light would spill.
import * as T from "/vendor/three.module.min.js";

export const tex = (data, n, type) => {
  const q = new T.DataTexture(data, n, n, T.RGBAFormat, type);
  q.wrapS = q.wrapT = T.MirroredRepeatWrapping;
  q.minFilter = q.magFilter = T.LinearFilter;
  q.flipY = false;
  q.needsUpdate = true;
  return q;
};
export function study(c, U) {
  const n = 160,
    m = document.createElement("canvas");
  m.width = m.height = n;
  const a = m.getContext("2d");
  a.imageSmoothingQuality = "high";
  a.translate(0, n);
  a.scale(1, -1);
  a.drawImage(c, 0, 0, n, n);
  const d = a.getImageData(0, 0, n, n).data,
    N = n * n,
    L = new Float32Array(N),
    W = new Float32Array(N);
  let mean = 0;
  for (let i = 0; i < N; i++) {
    const r_ = d[i * 4] / 255,
      g = d[i * 4 + 1] / 255,
      b = d[i * 4 + 2] / 255;
    L[i] = 0.3 * r_ + 0.6 * g + 0.1 * b;
    mean += L[i] / N;
    W[i] = r_ - b;
  }
  const lin = (v) => (v < 0.04 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4),
    G = Array.from({ length: 15 }, (_, i) => Math.exp(-((i - 7) ** 2) / 12.5));
  let sum = 0;
  for (const g of G) sum += g;
  const blur = (q) => {
      for (const st of [1, n]) {
        const o = new Float32Array(N);
        for (let y = 0; y < n; y++)
          for (let x = 0; x < n; x++) {
            let v = 0;
            for (let k = -7; k < 8; k++) {
              const p = Math.abs((st === 1 ? x : y) + k),
                z = p >= n ? 2 * n - 1 - p : p;
              v += G[k + 7] * q[st === 1 ? y * n + z : z * n + x];
            }
            o[y * n + x] = v / sum;
          }
        q = o;
      }
      return q;
    },
    R_ = blur(L),
    so = Float32Array.from(R_).sort(),
    lo = so[(N * 0.02) | 0],
    hi = so[(N * 0.985) | 0],
    gain = Math.min(3, Math.max(1, 0.85 / Math.max(0.05, hi - lo)));
  const rank = (f) => {
      const id = Array.from({ length: N }, (_, i) => i),
        v = new Float32Array(N);
      for (let i = 0; i < N; i++) v[i] = f(i);
      id.sort((p, q) => v[p] - v[q]);
      const o = new Float32Array(N);
      id.forEach((p, k) => (o[p] = k / (N - 1)));
      return o;
    },
    rad = (i) => Math.hypot((i % n) / n - 0.5, ((i / n) | 0) / n - 0.5),
    byLight = rank((i) => Math.round(L[i] * 24) - rad(i)),
    byHue = rank((i) => Math.round(W[i] * 18) + rad(i) * 0.9);
  const h = new Uint16Array(N * 4),
    H_ = T.DataUtils.toHalfFloat;
  for (let i = 0; i < N; i++) {
    h[i * 4] = H_(Math.min(1.15, Math.max(0, (R_[i] - lo * 0.6) * gain)));
    h[i * 4 + 1] = H_(byLight[i]);
    h[i * 4 + 2] = H_(byHue[i]);
    h[i * 4 + 3] = H_(1);
  }
  U.relief.value?.dispose();
  U.relief.value = tex(h, n, T.HalfFloatType);
  // light spills from the bright and the colourful onto whatever is near it
  const k = 40,
    src = [];
  for (let i = 0; i < k * k; i++) {
    const x = Math.floor((((i % k) + 0.5) * n) / k),
      y = Math.floor(((((i / k) | 0) + 0.5) * n) / k);
    let R0 = 0,
      G0 = 0,
      B0 = 0,
      w0 = 0;
    for (let v = -2; v < 2; v++)
      for (let u = -2; u < 2; u++) {
        const p = ((y + v) * n + x + u) * 4,
          r_ = d[p] / 255,
          g = d[p + 1] / 255,
          b = d[p + 2] / 255,
          mx = Math.max(r_, g, b),
          sa = mx - Math.min(r_, g, b),
          w = mx * mx * (0.35 + 1.6 * sa);
        R0 += lin(r_) * w;
        G0 += lin(g) * w;
        B0 += lin(b) * w;
        w0 += w;
      }
    if (w0 > 0.02) src.push([i % k, (i / k) | 0, R0, G0, B0, w0]);
  }
  const o = new Uint16Array(k * k * 4);
  for (let i = 0; i < k * k; i++) {
    const x = i % k,
      y = (i / k) | 0;
    let R0 = 0,
      G0 = 0,
      B0 = 0,
      w0 = 0,
      near = 0;
    for (const e of src) {
      const q = ((x - e[0]) ** 2 + (y - e[1]) ** 2) / (k * k),
        w = 1 / (q + 0.0006) ** 3;
      R0 += e[2] * w;
      G0 += e[3] * w;
      B0 += e[4] * w;
      w0 += e[5] * w;
      near = Math.max(near, Math.exp(-q * 22) * Math.min(1, e[5]));
    }
    const mx = Math.max(R0, G0, B0, 1e-6);
    [R0, G0, B0].forEach((v, z) => (o[i * 4 + z] = H_(src.length ? (v / mx) ** 1.7 : 0.6)));
    o[i * 4 + 3] = H_(near);
  }
  U.spill.value?.dispose();
  U.spill.value = tex(o, k, T.HalfFloatType);
  const z = Math.max(0, Math.min(1, (0.3 - mean) / 0.17));
  U.dark.value = z * z * (3 - 2 * z);
}

// The two strongest colours, for the wall behind.
export function wall(c, pal) {
  const e = document.createElement("canvas");
  e.width = e.height = 32;
  const y = e.getContext("2d");
  y.drawImage(c, 0, 0, 32, 32);
  const d = y.getImageData(0, 0, 32, 32).data,
    b = Array.from({ length: 12 }, () => [0, 0, 0, 0]);
  for (let k = 0; k < d.length; k += 4) {
    const [r, g, l] = [d[k], d[k + 1], d[k + 2]],
      m = Math.max(r, g, l),
      n = Math.min(r, g, l);
    if (m - n < 14) continue;
    const h = (m === r ? ((g - l) / (m - n) + 6) % 6 : m === g ? (l - r) / (m - n) + 2 : (r - g) / (m - n) + 4) * 2,
      w = ((m - n) ** 2 * m) / 1e6,
      j = b[Math.floor(h) % 12];
    j[0] += w;
    j[1] += r * w;
    j[2] += g * w;
    j[3] += l * w;
  }
  const o = b
      .map((v, k) => [...v, k])
      .filter((v) => v[0] > 0)
      .sort((p, q) => q[0] - p[0]),
    col = (v) => {
      const m = Math.max(v[1], v[2], v[3]),
        lo = Math.min(v[1], v[2], v[3]) * 0.75;
      return new T.Color().setRGB(
        ...[1, 2, 3].map((n) => Math.max(0, (v[n] - lo) / (m - lo)) * 0.92),
        T.SRGBColorSpace,
      );
    };
  if (o.length) {
    const far = (v) => {
      const q = Math.abs(v[4] - o[0][4]);
      return Math.min(q, 12 - q) > 2;
    };
    pal[0].copy(col(o[0]));
    pal[1].copy(col(o.find(far) || o[0]));
  }
}
