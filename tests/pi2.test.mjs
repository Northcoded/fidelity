import test from "node:test";
import assert from "node:assert/strict";
import { benchmark, sample } from "../app/js/benchmark.js";
import { sides } from "../app/js/sides.js";
import { motion } from "../app/js/scenes/turntable.js";

test("timings discard warm-up and outliers and prefer actual playback for each release", () => {
  const read = sample(), saved = new Map();
  assert.deepEqual([1, 27, 2, 30].map(read), [null, null, null, 27]);
  const run = benchmark(saved, "one");
  run.record("ink", 16, 360, true);
  run.record("ink", 30, 360, false);
  run.done();
  const restored = benchmark(saved, "one").data;
  assert.equal(restored.complete, true);
  assert.equal(restored.rows.ink.fps, 16);
  assert.deepEqual(benchmark(saved, "two").data.rows, {});
  run.reset();
  assert.equal(run.data.complete, false);
});

test("side estimates require a consecutive song near a flip, manual marks survive restarts", () => {
  const saved = new Map(), deck = sides(saved), album = {id:"lp", tracks:[{}, {}, {}, {}]};
  deck.track(album, 0, 8, 10);
  deck.stop(90, 30);
  assert.equal(deck.track(album, 1, 4, 60).letter, "A");
  deck.stop(3, 210);
  assert.deepEqual(deck.track(album, 2, 6, 250), {letter:"B", estimated:true, index:2, start:2, end:4});
  deck.mark("B");
  const again = sides(saved);
  assert.equal(again.track(album, 0, 2, 300).end, 2);
  assert.equal(again.track(album, 3, 3, 310).estimated, false);
  assert.equal(again.track({...album,id:"other"}, 3, 3, 320).letter, "A");
});

test("the turntable spins up at the same speed at different frame rates and coasts down", () => {
  function speed(rate) {
    let rpm = 0;
    for (let i=0; i<rate; i++) rpm = motion(rpm, true, 1/rate);
    return rpm;
  }
  assert.ok(Math.abs(speed(12)-speed(60)) < .001);
  assert.ok(speed(30) > 30 && speed(30) < 100/3);
  assert.ok(motion(speed(30), false, 1) < 7);
});
