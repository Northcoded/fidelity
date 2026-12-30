// "Motion: Gentle". The same visuals at about half speed, swelling with the music instead of jumping on every beat.
// It wraps what the visuals listen to, so none of them has to know.
export const SLOW = 0.45;
const SPAN = [0, 0.14, 0.28, 0.42, 0.56, 0.7]; // seconds to average over

export function gentleSignal(signal) {
  const calm = Object.create(signal); // everything not named here is read from the real one
  calm.env = (ago = 0) => {
    const sum = { kick: 0, hat: 0, horn: 0, pad: 0 };
    for (const back of SPAN) {
      const e = signal.env(Math.max(0, ago) + back);
      for (const k in sum) sum[k] += (e[k] || 0) / SPAN.length;
    }
    return { kick: sum.kick * 0.6, hat: sum.hat * 0.3, horn: sum.horn * 0.8, pad: sum.pad };
  };
  calm.wave = (n) => signal.wave(n).map((v) => 128 + (v - 128) * 0.45);
  calm.phase = () => -1; // no beat to land on
  Object.defineProperty(calm, "bpm", { value: 0 });
  return calm;
}

export function gentleAudio(audio, clock = () => performance.now() / 1000) {
  const slow = { bass: 0, mid: 0, treble: 0, level: 0, motion: 0, onset: 0 };
  let from = null, last = clock(), made = null;
  return {
    get current() {
      const now = audio.current;
      if (now === from) return made;
      const t = clock(), step = 1 - Math.exp(-Math.min(0.2, Math.max(0, t - last)) / 0.6);
      [from, last] = [now, t];
      for (const k in slow) slow[k] += ((now[k] || 0) - slow[k]) * step;
      return (made = {
        ...now, ...slow,
        motion: slow.motion * 0.4, onset: slow.onset * 0.3, phase: -1, bpm: 0, prediction: null,
        waveform: now.waveform.map((v) => 128 + (v - 128) * 0.45),
        structure: { event: null, build: 0, bar: now.structure?.bar || 0 },
      });
    },
  };
}
