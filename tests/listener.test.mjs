// Plays made-up music into the listener and checks what it hears.
import test from "node:test";
import assert from "node:assert/strict";
import { Listener } from "../app/js/listener.js";
import { sample } from "../app/js/demo.js";
import { fromPixels } from "../app/js/palette.js";

const RATE = 48000;
let seed = 7;
const noise = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
const play = (l, seconds, at = () => 0) =>
  l.push(Float32Array.from({ length: RATE * seconds }, (_, i) => at(i / RATE) + 0.002 * noise()));
const ready = () => {
  const l = Listener(RATE);
  l.calibrate(3);
  play(l, 4);
  return l;
};

test("stays quiet in a quiet room", () => {
  const l = ready();
  play(l, 5);
  assert.equal(l.music, false);
});

for (const bpm of [76, 93, 120, 140])
  for (const gain of [1, 0.08])
    test(`hears ${bpm} BPM at ${gain === 1 ? "normal" : "very low"} volume`, () => {
      const l = ready();
      play(l, 14, (t) => gain * sample(t, bpm));
      assert.equal(l.music, true);
      assert.ok(Math.abs(l.bpm - bpm) < 1.5, `heard ${l.bpm.toFixed(1)}`);
      let off = l.phase() - (((14 * bpm) / 60) % 1);
      off = ((off - Math.round(off)) * 60) / bpm;
      assert.ok(Math.abs(off) < 0.06, `beat was ${(off * 1000).toFixed(0)} ms out`);
    });

test("a gap between songs is not the end of the side", () => {
  const l = ready();
  play(l, 6, (t) => sample(t));
  play(l, 3);
  assert.equal(l.music, true);
  play(l, 5);
  assert.equal(l.music, false);
});

test("the visuals get values between 0 and 1", () => {
  const l = ready();
  play(l, 5, (t) => sample(t));
  for (const v of [...Object.values(l.env(0)), ...Object.values(l.env(3)), ...l.bands(48)])
    assert.ok(v >= 0 && v <= 1.01, `${v}`);
  assert.equal(l.wave(1024).length, 1024);
});

test("a cover's colours are found, vivid ones first", () => {
  const paint = (parts) => parts.flatMap(([n, ...c]) => Array.from({ length: n }, () => [...c, 255]).flat());
  const p = fromPixels(
    paint([
      [900, 5, 5, 8],
      [40, 230, 40, 30],
      [40, 40, 90, 230],
    ]),
  );
  assert.equal(p.list.length, 2);
  assert.ok(p.list.some((c) => c[0] > 0.9) && p.list.some((c) => c[2] > 0.9));
  assert.equal(fromPixels(paint([[500, 120, 120, 120]])).list.length, 1);
});

test("a full band reads as livelier than a held note", () => {
  const l = ready();
  play(l, 25, (t) => sample(t, 120) * 0.5);
  const band = l.energy;
  play(l, 25, (t) => 0.06 * Math.sin(6.283 * 330 * t));
  assert.ok(l.music);
  assert.ok(band > l.energy + 0.25, `${band.toFixed(2)} and then ${l.energy.toFixed(2)}`);
});
