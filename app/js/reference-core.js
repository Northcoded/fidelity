// Compact spectral envelopes only; no PCM is transferred to the matcher.
// Version 1: six log-energy bands, 20 frames/sec, matching tools/reference.py.
export const RATE = 20, WIDTH = 6, WINDOW = 120, MAX_FRAMES = RATE * 60 * 20;
export const EDGES = [45, 150, 350, 800, 1800, 4000, 9000];

export function parseReference(data) {
  if (data?.version !== 1 || data.rate !== RATE || data.width !== WIDTH ||
      !Array.isArray(data.frames) || data.frames.length % WIDTH ||
      data.frames.length < WINDOW * WIDTH || data.frames.length > MAX_FRAMES * WIDTH ||
      !data.frames.every(x => Number.isFinite(x) && x >= -113 && x <= 40))
    throw new Error("Invalid reference timeline");
  return Float32Array.from(data.frames);
}

// Match change over time in each band, not absolute volume or speaker EQ.
export function matchReference(reference, live, hint = null) {
  const n = live.length / WIDTH, length = reference.length / WIDTH;
  if (n !== WINDOW || length < n) return null;
  function scorer(stride) {
    const centered = new Float32Array(live.length), scales = new Float32Array(WIDTH);
    const count = Math.ceil(n / stride);
    let usable = 0;
    for (let b = 0; b < WIDTH; b++) {
      let sum = 0, square = 0;
      for (let i = 0; i < n; i += stride) sum += live[i*WIDTH+b];
      const mean = sum / count;
      for (let i = 0; i < n; i += stride) {
        const v = live[i*WIDTH+b] - mean;
        centered[i*WIDTH+b] = v;
        square += v*v;
      }
      if (square / count > 1.5) { scales[b] = 1 / Math.sqrt(square); usable++; }
    }
    if (usable < 3) return () => -1;
    return (end, speed) => {
      const start = end - (n-1)*speed;
      if (start < 0 || end >= length-1) return -1;
      let score = 0;
      for (let b = 0; b < WIDTH; b++) {
        if (!scales[b]) continue;
        let sum = 0, square = 0, cross = 0;
        for (let i = 0; i < n; i += stride) {
          const at = start + i*speed, j = Math.floor(at), f = at-j;
          const v = reference[j*WIDTH+b]*(1-f) + reference[(j+1)*WIDTH+b]*f;
          sum += v; square += v*v; cross += v*centered[i*WIDTH+b];
        }
        const variance = square - sum*sum/count;
        if (variance > count) score += cross*scales[b]/Math.sqrt(variance);
      }
      return score / usable;
    };
  }
  const score = scorer(3), fine = scorer(1);
  const lo = Number.isFinite(hint) ? Math.max(n-5, Math.floor(hint*RATE-1-12*RATE)) : n-5;
  const hi = Number.isFinite(hint) ? Math.min(length-2, Math.ceil(hint*RATE-1+12*RATE)) : length-2;
  const best = [];
  // Keep competing locations rather than letting adjacent samples crowd them out.
  for (let end = lo; end <= hi; end += 2) {
    for (const speed of [.97, 1, 1.03]) {
      const value = score(end, speed);
      if (value < .35) continue;
      const near = best.findIndex(x => Math.abs(x.end-end) < RATE*.65);
      if (near >= 0) {
        if (value <= best[near].score) continue;
        best.splice(near,1);
      }
      best.push({end,speed,score:value});
      best.sort((a,b)=>b.score-a.score);
      if (best.length > 8) best.pop();
    }
  }
  const refined = best.map(candidate => {
    let result = {...candidate,score:-1};
    for (let end = candidate.end-2; end <= candidate.end+2; end += .5)
      for (let s = 0; s <= 12; s++) {
        const speed = .97+s*.005, value = fine(end,speed);
        if (value > result.score) result = {end,speed,score:value};
      }
    return result;
  }).sort((a,b)=>b.score-a.score);
  const winner = refined[0];
  if (!winner) return null;
  const rival = refined.find(x=>Math.abs(x.end-winner.end)>RATE*.65);
  return {position:(winner.end+1)/RATE, speed:winner.speed, score:winner.score,
    margin:winner.score-(rival?.score ?? 0)};
}

// Two independent windows must agree on a moving position. No prediction on uncertainty.
export function acceptMatch(previous, next, at) {
  if (!next || next.score < .72 || next.margin < .07) return null;
  const consistent = previous && at > previous.at &&
    Math.abs(next.position - previous.position - (at-previous.at)*previous.speed) < .23;
  return {...next, at, locked:Boolean(consistent)};
}

// Predict the next spectral rise from the reference rather than replaying its waveform.
// Keep this modest; actual loudness, meters and recognition still use live audio.
export function referencePulse(reference, position) {
  const i = Math.round(position*RATE)-1, length = reference.length/WIDTH;
  if (i < 3 || i+1 >= length) return 0;
  let rise = 0;
  for (let b=0; b<WIDTH; b++) {
    const before = (reference[(i-2)*WIDTH+b]+reference[(i-3)*WIDTH+b])/2;
    const after = Math.max(reference[i*WIDTH+b], reference[(i+1)*WIDTH+b]);
    rise += Math.max(0,after-before)*(b<2?1.5:1);
  }
  return Math.min(1,rise/60);
}
