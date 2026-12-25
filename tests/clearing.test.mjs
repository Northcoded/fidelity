import test from "node:test";
import assert from "node:assert/strict";
import { away, clearing } from "../app/js/scenes/heavy/living/clearing.js";

const photo = (near) =>
  Float32Array.from({ length: 512 * 512 }, (_, i) => near((i % 512) / 512, Math.floor(i / 512) / 512));

test("words go behind what stands out, and in front of what is far off", () => {
  // Sky, then hills from the middle down, and a pole that reaches up into the sky.
  const spot = clearing(photo((x, y) => (Math.abs(x - 0.6) < 0.02 && y > 0.25 ? 0.6 : y > 0.55 ? 0.3 : 0.02)));
  assert.ok(spot.far > away(0.6) * 1.3, "behind the pole");
  assert.ok(spot.far < away(0.02), "in front of the sky");
  assert.ok(spot.y < 0.5, `up in the sky, not in the hills: ${spot.y}`);
  assert.ok(spot.hidden < 0.12, "and almost all of it can be read");
});

test("a photo that is all one distance still has room for words", () => {
  const spot = clearing(photo(() => 0.4));
  assert.ok(spot.far < away(0.4));
  assert.equal(spot.hidden, 0);
});
