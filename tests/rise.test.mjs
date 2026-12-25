import test from "node:test";
import assert from "node:assert/strict";
import { Listener } from "../app/js/listener.js";
import { rise } from "../app/js/scenes/heavy/living/rise.js";

const RATE = 48000;
let seed = 3;
const noise = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;

// A verse is a voice and a soft beat. A chorus is everything at once.
function band(t, chorus) {
  const beat = (t * 112) / 60,
    f = ((beat % 1) * 60) / 112,
    tau = Math.PI * 2;
  let v = (chorus ? 0.75 : 0.4) * Math.exp(-f * 18) * Math.sin(tau * 55 * f + 3 * Math.exp(-f * 40));
  v += 0.14 * Math.sin(tau * 330 * t + Math.sin(t * 5));
  if (chorus) {
    for (const hz of [110, 220, 277, 415, 554, 831]) v += 0.1 * Math.sin(tau * hz * t + hz);
    v += 0.3 * Math.exp(-(((beat * 2) % 1) * 0.27) * 30) * noise() + 0.06 * noise();
  }
  return v * 0.25;
}

//   parts   [[seconds, chorus]]
function play(parts) {
  const l = Listener(RATE),
    r = rise(),
    lifts = [],
    moments = [];
  l.room({ floor: -60, b: 0, m: 0, h: 0 });
  let n = 0,
    end = 0;
  for (const [seconds, chorus] of parts) {
    end += seconds;
    while (n / RATE < end) {
      const block = new Float32Array(RATE / 20);
      for (let i = 0; i < block.length; i++) block[i] = band((n + i) / RATE, chorus);
      n += block.length;
      l.push(block);
      r.hear(l, 0.05);
      const m = r.moment();
      if (m) moments.push([m, n / RATE]);
      lifts.push(r.lift);
    }
  }
  return { moments, at: (s) => lifts[Math.round(s * 20)] };
}

test("a chorus opens up, the verse after it holds back", () => {
  const { moments, at } = play([[30, false], [24, true], [28, false], [24, true]]); // prettier-ignore
  assert.ok(at(44) > 0.75, `chorus ${at(44)}`);
  assert.ok(at(68) < 0.4, `verse ${at(68)}`);
  const said = moments.map(([m]) => m).join(" ");
  assert.match(said, /up down up/, JSON.stringify(moments));
  const [, first] = moments.find(([m, t]) => m === "up" && t > 29);
  assert.ok(first < 38, `hears the first chorus within eight seconds, not after ${first - 30}`);
});

test("a song that never changes makes no fuss", () => {
  const { moments, at } = play([[90, true]]);
  assert.deepEqual(moments.filter(([, t]) => t > 20), []); // prettier-ignore
  assert.ok(Math.abs(at(80) - 0.55) < 0.25, String(at(80)));
});
