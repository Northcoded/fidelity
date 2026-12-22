// Colour comes from the cover. A palette is { accent, second, list }, each colour being [r, g, b] in 0..1.
export const HOUSE = { accent: [0.89, 0.627, 0.294], second: [0.18, 0.34, 0.4], list: [[0.89, 0.627, 0.294]] };

export const css = (c, a = 1) => `rgb(${c.map((v) => Math.round(Math.min(1, v) * 255)).join(" ")} / ${a})`;
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
const light = (c) => 0.2126 * c[0] ** 2.2 + 0.7152 * c[1] ** 2.2 + 0.0722 * c[2] ** 2.2;
const apart = (a, b) => Math.min(Math.abs(a - b), 360 - Math.abs(a - b));

// Up to five distinct hues, weighted by how vivid they are rather than how much of the cover they fill.
export function fromImage(image) {
  const N = 64,
    canvas = document.createElement("canvas");
  canvas.width = canvas.height = N;
  const ctx = canvas.getContext("2d");
  ctx.drawImage(image, 0, 0, N, N);
  return fromPixels(ctx.getImageData(0, 0, N, N).data);
}

export function fromPixels(data) {
  const bins = Array.from({ length: 24 }, (_, i) => ({ weight: 0, sum: [0, 0, 0], hue: i * 15 + 7.5 }));
  for (let i = 0; i < data.length; i += 4) {
    const [r, g, b] = [data[i] / 255, data[i + 1] / 255, data[i + 2] / 255];
    const max = Math.max(r, g, b),
      range = max - Math.min(r, g, b);
    if (max < 0.16 || range < 0.07) continue;
    const hue = (max === r ? ((g - b) / range + 6) % 6 : max === g ? (b - r) / range + 2 : (r - g) / range + 4) * 60;
    const bin = bins[Math.floor(hue / 15) % 24],
      w = range * range * max;
    bin.weight += w;
    [r, g, b].forEach((v, k) => (bin.sum[k] += v * w));
  }
  const ranked = bins.filter((b) => b.weight).sort((a, b) => b.weight - a.weight),
    picked = [];
  for (const b of ranked)
    if (picked.length < 5 && b.weight > ranked[0].weight * 0.045 && picked.every((p) => apart(p.hue, b.hue) >= 28))
      picked.push(b);
  if (!picked.length) return { accent: [0.9, 0.88, 0.82], second: [0.34, 0.34, 0.33], list: [[0.9, 0.88, 0.82]] };

  const lift = (b, to) => {
    const c = b.sum.map((v) => v / b.weight),
      m = Math.max(...c);
    return c.map((v) => (v / m) * to);
  };
  const far = picked.slice(1).sort((a, b) => apart(b.hue, picked[0].hue) - apart(a.hue, picked[0].hue))[0];
  const ordered = picked.length < 4 ? picked : [...picked].sort((a, b) => ((a.hue + 30) % 360) - ((b.hue + 30) % 360));
  return {
    accent: lift(picked[0], 0.95),
    second: lift(far || picked[0], far ? 0.55 : 0.32),
    list: ordered.map((b) => lift(b, 0.95)),
  };
}

// Text and panel colours that stay readable whatever the cover does.
export function readable(p) {
  let text = p.accent,
    panel = mix([0.05, 0.05, 0.045], p.second, 0.3);
  for (let i = 0; i < 12 && light(text) < 0.42; i++) text = mix(text, [1, 0.98, 0.94], 0.12);
  for (let i = 0; i < 12 && light(panel) > 0.035; i++) panel = panel.map((v) => v * 0.85);
  return { text: css(text), panel: css(panel) };
}

// Five stops, flattened, for a shader.
export function stops({ list }) {
  return new Float32Array(
    [0, 1, 2, 3, 4].flatMap((i) => {
      const x = (i / 4) * (list.length - 1),
        j = Math.floor(x);
      return mix(list[j], list[Math.min(j + 1, list.length - 1)], x - j);
    }),
  );
}
