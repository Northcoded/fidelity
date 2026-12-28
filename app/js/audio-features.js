import { structure } from "./structure.js";
// One derived music state per visual frame. Uses the FFT Fidelity already runs
// in Listener: no second microphone, browser AudioContext or FFT is created.
// This is the interface for future Meyda/CAVA/predictive adapters.
const clamp = x => Math.max(0, Math.min(1, Number.isFinite(x) ? x : 0));
const smooth = (from, to, dt, attack, release) =>
  from + (to - from) * (1 - Math.exp(-Math.max(0, dt) / (to > from ? attack : release)));

export function audioFeatures(signal) {
  const track = structure();
  let bass = 0, brightness = 0, motion = 0, previous = 0, last = null;
  const silence = {bass:0, mid:0, treble:0, level:0, brightness:0, motion:0,
    onset:0, energy:0, bpm:0, phase:-1, music:false, bands:[], waveform:new Uint8Array(0)};
  return {
    update(t, dt = 1/30, prediction = null) {
      // Idempotent for multiple scene consumers within the same animation frame.
      if (t === last) return this.current;
      last = t;
      const envelope = signal.env(0), bands = signal.bands(32),
        level = clamp(signal.level()), music = Boolean(signal.music);
      const average = bands.reduce((a,b) => a + b, 0) / (bands.length || 1);
      const high = bands.slice(18).reduce((a,b) => a + b, 0) / 14;
      const target = clamp(high / Math.max(0.06, average * 1.6));
      bass = smooth(bass, clamp(envelope.kick), dt, .055, .34);
      brightness = smooth(brightness, target, dt, .17, .65);
      const change = Math.max(0, level - previous);
      previous = level;
      motion = smooth(motion, clamp(change * 4.5 + envelope.hat * .3), dt, .055, .35);
      this.current = {
        bass, mid:clamp(envelope.horn), treble:clamp(envelope.hat), level,
        brightness, motion, onset:clamp(change * 5 + envelope.kick * .65),
        energy:clamp(signal.energy), bpm:signal.bpm || 0,
        phase:typeof signal.phase === 'function' ? signal.phase() : -1,
        music, bands, waveform:signal.wave(256),
        prediction: music ? prediction : null,
      };
      this.current.structure = track(t,this.current);
      return this.current;
    },
    get current() { return this._current || silence; },
    set current(value) { this._current = value; },
  };
}

export function visualEnergy(features) {
  // Bright, transient-rich music is a little livelier than sustained loud music.
  return clamp(.70 * features.energy + .18 * features.motion + .12 * features.brightness);
}
