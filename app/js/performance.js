// Interval samples include GPU scheduling and browser stalls, not just JS draw time.
export function profile() {
  const intervals = [];
  let remote = null;
  return {
    frame(ms) {
      intervals.push(ms);
      if (intervals.length > 180) intervals.shift();
    },
    remote(ms) { remote = Math.round(ms); },
    report() {
      const sorted = intervals.slice().sort((a,b)=>a-b);
      return { frame_p95: Math.round(sorted[Math.ceil(sorted.length*.95)-1] || 0),
        frame_max: Math.round(sorted.at(-1) || 0), remote_frame: remote };
    },
  };
}

// Try one step after sustained playback. Back off after a failed probe.
export function quality() {
  const limits = new Map();
  let active, good = 0;
  return (key, height, ceiling, fps, now, playing) => {
    if (active !== key) { active = key; good = 0; }
    if (fps < 25) limits.set(key, now + 90000);
    if (!playing || fps < 29 || now < (limits.get(key) || 0)) {
      good = 0;
      return height;
    }
    if (++good < 20) return height;
    good = 0;
    return [360,450,540,720,900,1080].find(h=>h>height && h<=ceiling) || height;
  };
}
