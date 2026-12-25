// Two sheets out of one photo. Runs as a worker, because it takes a second or so. No DOM in here, so it runs in tests.
//   y     384 x 384, how near everything is, 0 to 1
//   rgb   the cover at 512 x 512, cs the same at 256 x 256, as the bytes of a canvas
// Gives near: 512 x 512, sharp at the outlines; and behind: 256 x 256, colour (as light, not sRGB) and nearness of what's
// behind the near things. The photo doesn't show that, so it's grown from what is beside them.
export function layers(y, rgb, cs) {
  const n = 512,
    N = n * n,
    Y = new Float32Array(N);
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      const M = 384,
        u = Math.min(M - 8, Math.max(7, ((i + 0.5) * M) / n - 0.5)),
        v = Math.min(M - 8, Math.max(7, ((j + 0.5) * M) / n - 0.5)),
        a = u | 0,
        b = v | 0,
        f = u - a,
        g = v - b,
        k = b * M + a;
      Y[j * n + i] = (y[k] * (1 - f) + y[k + 1] * f) * (1 - g) + (y[k + M] * (1 - f) + y[k + M + 1] * f) * g;
    }
  for (let k = 0; k < N; k++) if (Y[k] > 0.45) Y[k] = 0.45 + (Y[k] - 0.45) * 0.38; // close things keep together
  // the guess is soft at outlines: there, each pixel sides with whichever neighbour, near or far, it looks like
  const E = (q, w, rad, op) => {
      for (const st of [1, w]) {
        const o = new Float32Array(w * w);
        for (let j = 0; j < w; j++)
          for (let i = 0; i < w; i++) {
            const p = st === 1 ? i : j,
              base = j * w + i;
            let v = q[base];
            for (let k = -rad; k <= rad; k++) {
              const z = p + k;
              if (z >= 0 && z < w) v = op(v, q[base + k * st]);
            }
            o[base] = v;
          }
        q = o;
      }
      return q;
    },
    cut = (Y, R, thr) => {
      const near_ = E(Y, n, 4, Math.max),
        far_ = E(Y, n, 4, Math.min),
        step_ = E(
          Float32Array.from(near_, (v, k) => (v - far_[k] > 0.075 ? 1 : 0)),
          n,
          R - 3,
          Math.max,
        ),
        lo = E(Y, n, R, Math.min),
        hi = E(Y, n, R, Math.max),
        out = Y.slice(),
        st = R > 9 ? 3 : 2;
      for (let j = 0; j < n; j++)
        for (let i = 0; i < n; i++) {
          const k = j * n + i,
            L = lo[k],
            H = hi[k];
          if (H - L < thr || !step_[k]) continue;
          let a = [0, 0, 0, 1e-4],
            b = [0, 0, 0, 1e-4];
          const c0 = rgb[k * 4],
            c1 = rgb[k * 4 + 1],
            c2 = rgb[k * 4 + 2];
          for (let v = -R; v <= R; v += st)
            for (let u = -R; u <= R; u += st) {
              const x = i + u,
                z = j + v;
              if (x < 0 || z < 0 || x >= n || z >= n) continue;
              const q = z * n + x,
                t = (Y[q] - L) / (H - L),
                e = t > 0.62 ? b : t < 0.38 ? a : null;
              if (!e) continue;
              const d = (rgb[q * 4] - c0) ** 2 + (rgb[q * 4 + 1] - c1) ** 2 + (rgb[q * 4 + 2] - c2) ** 2,
                w = Math.exp(-(u * u + v * v) / (R * R * 0.9) - d / 1100);
              e[3] += w;
            }
          // votes from pixels of the same colour nearby, near side against far side, with the guess itself as tie-break
          const t = (Y[k] - L) / (H - L),
            vote = b[3] / (a[3] + b[3]),
            near = 0.62 * vote + 0.38 * t > 0.5;
          out[k] = near ? Math.max(Y[k], H - (H - L) * 0.06) : Math.min(Y[k], L + (H - L) * 0.06);
        }
      return out;
    };
  let out = cut(Y, 10, 0.1);
  out = cut(out, 4, 0.08);
  // stray pixels follow the crowd
  const F = new Float32Array(N),
    nine = [];
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      nine.length = 0;
      for (let v = -2; v < 3; v++)
        for (let u = -2; u < 3; u++)
          nine.push(out[Math.min(n - 1, Math.max(0, j + v)) * n + Math.min(n - 1, Math.max(0, i + u))]);
      nine.sort((p, q) => p - q);
      F[j * n + i] = nine[12];
    }
  // what is behind the near things: their depth taken away, the hole filled in from its edges
  const w = 256,
    sm = new Float32Array(w * w);
  for (let j = 0; j < w; j++)
    for (let i = 0; i < w; i++) sm[j * w + i] = Math.min(F[j * 2 * n + i * 2], F[(j * 2 + 1) * n + i * 2 + 1]);
  const base = new Float32Array(w);
  for (let j = 0; j < w; j++) base[j] = Float32Array.from(sm.subarray(j * w, j * w + w)).sort()[(w * 0.3) | 0];
  for (let e = 0; e < 3; e++) for (let j = 1; j < w - 1; j++) base[j] = (base[j - 1] + base[j] * 2 + base[j + 1]) / 4;
  const O = E(
      E(
        Float32Array.from(sm, (v, k) => v - base[(k / w) | 0]),
        w,
        32,
        Math.min,
      ),
      w,
      32,
      Math.max,
    ).map((v, k) => v + base[(k / w) | 0]),
    up = E(
      // A small step in nearness is a long way when it's far off, so ask how much further away it would end up, too.
      Float32Array.from(sm, (v, k) =>
        v - O[k] > 0.05 || (0.2 + v * 1.25) / (0.2 + Math.max(0, O[k]) * 1.25) > 1.09 ? 1 : 0,
      ),
      w,
      6,
      Math.max,
    ),
    lin = (v) => {
      v /= 255;
      return v < 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    };
  let P = [{ w, d: new Float32Array(w * w * 5) }];
  for (let k = 0; k < w * w; k++) {
    const g = up[k] ? 0 : 1;
    P[0].d.set([lin(cs[k * 4]) * g, lin(cs[k * 4 + 1]) * g, lin(cs[k * 4 + 2]) * g, O[k] * g, g], k * 5);
  }
  for (let j = 0; j < w; j++) {
    const a = P[0].d,
      row = [];
    for (let i = 0; i < w; i++) if (!up[j * w + i]) row.push(i);
    if (!row.length) continue;
    for (let i = 0; i < w; i++) {
      if (!up[j * w + i]) continue;
      let l = -1,
        g = -1;
      for (const x of row) {
        if (x < i) l = x;
        else {
          g = x;
          break;
        }
      }
      const side = (x, dir) => {
          if (x < 0) return null;
          const o = [0, 0, 0, 0];
          let c = 0,
            lowest = 9;
          for (let e = 0; e < 7; e++) {
            const z = x + dir * e;
            if (z < 0 || z >= w || up[j * w + z]) break;
            c++;
            for (let q = 0; q < 4; q++) o[q] += a[(j * w + z) * 5 + q];
          }
          return o.map((v) => v / c);
        },
        L = side(l, -1),
        G = side(g, 1),
        wl = L ? Math.exp(-L[3] * 5) / (i - l) : 0,
        wg = G ? Math.exp(-G[3] * 5) / (g - i) : 0;
      a[(j * w + i) * 5 + 3] = ((L ? L[3] * wl : 0) + (G ? G[3] * wg : 0)) / (wl + wg);
      // the texture beside the hole, mirrored into it
      const mir = (x, dir, d) => {
          let run = 0;
          while (run < 46 && x + dir * (run + 1) >= 0 && x + dir * (run + 1) < w && !up[j * w + x + dir * (run + 1)])
            run++;
          if (run < 4) return null;
          const z = d % (2 * run),
            e = x + dir * (z <= run ? z : 2 * run - z);
          return e;
        },
        ml = L ? mir(l, -1, i - l) : null,
        mg = G ? mir(g, 1, g - i) : null,
        vl = ml === null ? wl * 0.02 : wl ** 1.7,
        vg = mg === null ? wg * 0.02 : wg ** 1.7;
      for (let q = 0; q < 3; q++)
        a[(j * w + i) * 5 + q] =
          ((L ? (ml === null ? L[q] : a[(j * w + ml) * 5 + q]) * vl : 0) +
            (G ? (mg === null ? G[q] : a[(j * w + mg) * 5 + q]) * vg : 0)) /
          (vl + vg);
      a[(j * w + i) * 5 + 4] = 1;
    }
  }
  {
    const a = P[0].d,
      b = a.slice();
    for (let pass = 0; pass < 1; pass++) {
      for (let j = 0; j < w; j++)
        for (let i = 0; i < w; i++) {
          const k = j * w + i;
          if (!a[k * 5 + 4]) continue; // nothing here yet: that comes from further away, below
          for (let q = 0; q < 4; q++) {
            if (q < 3 && !up[k]) continue;
            let v = 0,
              c = 0;
            const R_ = q < 3 ? 1 : 4;
            for (let e = -R_; e <= R_; e++)
              for (const [x, z] of q < 3
                ? [[i, j + e]]
                : [
                    [i, j + e],
                    [i + e, j],
                  ])
                if (x >= 0 && z >= 0 && x < w && z < w && a[(z * w + x) * 5 + 4]) {
                  v += a[(z * w + x) * 5 + q];
                  c++;
                }
            b[k * 5 + q] = v / c;
          }
        }
      a.set(b);
    }
  }
  while (P.at(-1).w > 1) {
    const a = P.at(-1),
      m = a.w / 2,
      d = new Float32Array(m * m * 5);
    for (let j = 0; j < a.w; j++)
      for (let i = 0; i < a.w; i++)
        for (let e = 0; e < 5; e++) d[((j >> 1) * m + (i >> 1)) * 5 + e] += a.d[(j * a.w + i) * 5 + e];
    for (let k = 0; k < m * m; k++) {
      const t = d[k * 5 + 4],
        z = t > 1 ? 1 / t : 1;
      for (let e = 0; e < 5; e++) d[k * 5 + e] *= z;
    }
    P.push({ w: m, d });
  }
  for (let l = P.length - 2; l >= 0; l--) {
    const a = P[l],
      b = P[l + 1];
    for (let j = 0; j < a.w; j++)
      for (let i = 0; i < a.w; i++) {
        const k = (j * a.w + i) * 5,
          g = a.d[k + 4];
        if (g >= 1) continue;
        const u = Math.min(b.w - 1, Math.max(0, (i - 0.5) / 2)),
          v = Math.min(b.w - 1, Math.max(0, (j - 0.5) / 2)),
          x = u | 0,
          z = v | 0,
          x1 = Math.min(b.w - 1, x + 1),
          z1 = Math.min(b.w - 1, z + 1),
          f = u - x,
          h = v - z;
        for (let e = 0; e < 5; e++)
          a.d[k + e] +=
            (1 - g) *
            ((b.d[(z * b.w + x) * 5 + e] * (1 - f) + b.d[(z * b.w + x1) * 5 + e] * f) * (1 - h) +
              (b.d[(z1 * b.w + x) * 5 + e] * (1 - f) + b.d[(z1 * b.w + x1) * 5 + e] * f) * h);
      }
  }
  const B = new Float32Array(w * w * 4);
  for (let k = 0; k < w * w; k++) for (let e = 0; e < 4; e++) B[k * 4 + e] = P[0].d[k * 5 + e];
  return { near: F, behind: B };
}

if (typeof document === "undefined" && typeof self !== "undefined" && self.postMessage)
  self.onmessage = ({ data }) => {
    const out = layers(data.y, data.rgb, data.cs);
    self.postMessage(out, [out.near.buffer, out.behind.buffer]);
  };
