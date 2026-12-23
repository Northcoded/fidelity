import test from "node:test";
import assert from "node:assert/strict";
import { layers } from "../app/js/scenes/heavy/living/layers.js";

// A made-up photo: a red post standing in front of green ground and blue sky. "near" is what the network would say.
function photo(post) {
  const y = new Float32Array(384 * 384),
    picture = (n) => {
      const out = new Uint8ClampedArray(n * n * 4);
      for (let j = 0; j < n; j++)
        for (let i = 0; i < n; i++)
          out.set(
            post(i / n, j / n) ? [220, 30, 30, 255] : j < n / 2 ? [60, 120, 220, 255] : [40, 140, 50, 255],
            (j * n + i) * 4,
          );
      return out;
    };
  for (let j = 0; j < 384; j++)
    for (let i = 0; i < 384; i++) {
      const v = j / 384;
      y[j * 384 + i] = post(i / 384, v) ? 0.6 : Math.max(0, v - 0.5) * 0.9;
    }
  return layers(y, picture(512), picture(256));
}

test("a thing in front is cut out, and what is behind it is carried on from beside it", () => {
  const { near, behind } = photo((x, y) => x > 0.45 && x < 0.55 && y > 0.2 && y < 0.7);
  const at = (x, y) => near[Math.floor(y * 512) * 512 + Math.floor(x * 512)];
  assert.ok(at(0.5, 0.4) - at(0.4, 0.4) > 0.3, "the post stands in front of the sky");
  assert.ok(at(0.455, 0.4) - at(0.44, 0.4) > 0.3, "with a sharp edge");
  const [r, g, b] = behind.slice((Math.floor(0.4 * 256) * 256 + 128) * 4);
  assert.ok(b > r * 3, `sky behind the post, not more post: ${[r, g, b]}`);
});

test("whatever the photo, nothing gets brighter than white or nearer than near", () => {
  for (const post of [
    () => false,
    (x, y) => y > 0.45 && y < 0.6,
    (x) => x < 0.8,
    (x, y) => (Math.floor(x * 9) + Math.floor(y * 9)) % 2 === 0,
  ]) {
    const { near, behind } = photo(post);
    for (const list of [near, behind]) assert.ok(list.every((v) => v >= -1e-4 && v <= 1.001));
  }
});
