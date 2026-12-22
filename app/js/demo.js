// A pretend record, for working without a turntable: quiet, then music, then the side ends, and round again.
// It goes through the real Listener, so everything behaves as it would with a microphone.
import { Listener } from "./listener.js";

const RATE = 48000,
  BPM = 104,
  QUIET = 3,
  SIDE = 60,
  GAP = 9;

let seed = 1;
const noise = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;

export function sample(t, bpm = BPM) {
  const beat = (t * bpm) / 60,
    s = 60 / bpm,
    f = (beat % 1) * s,
    inBar = Math.floor(beat) % 4,
    tau = Math.PI * 2;
  let v =
    inBar % 2 ? 0.6 * Math.exp(-f * 22) * noise() : Math.exp(-f * 18) * Math.sin(tau * 55 * f + 3 * Math.exp(-f * 40));
  v += 0.18 * Math.exp(((-((beat * 2) % 1) * s) / 2) * 70) * noise();
  v += 0.22 * Math.sin(tau * 110 * t);
  v +=
    0.2 *
    Math.sin(tau * [330, 392, 440, 349][Math.floor(beat / 4) % 4] * t + Math.sin(t * 5)) *
    (0.6 + 0.4 * Math.sin(t * 0.9));
  return v * 0.25;
}

export function openDemo() {
  const listener = Listener(RATE);
  listener.room({ floor: -60, b: 0, m: 0, h: 0 });
  const start = performance.now();
  let done = 0;
  const id = setInterval(() => {
    const until = Math.floor(((performance.now() - start) / 1000) * RATE);
    if (until - done > RATE) done = until - RATE; // the tab was asleep
    const out = new Float32Array(until - done);
    for (let i = 0; i < out.length; i++) {
      const t = (done + i) / RATE - QUIET,
        inSide = ((t % (SIDE + GAP)) + SIDE + GAP) % (SIDE + GAP);
      out[i] = 0.001 * noise() + (t >= 0 && inSide < SIDE ? sample(inSide) : 0);
    }
    done = until;
    listener.push(out);
  }, 20);
  return {
    listener,
    list: [],
    id: "demo",
    name: "Pretend record",
    onlost: null,
    demo: true,
    close: () => clearInterval(id),
  };
}
