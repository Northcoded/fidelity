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
// A computer with a graphics card shares it with other work, so one slow moment there says little:
// it gets its lines back, and waits longer each time that turns out to be too many.
export const PI = { fine: 29, slow: 25, pause: 90000, steps: [360,450,540,720,900,1080] };
export const STRONG = { fine: 48, slow: 42, pause: 120000, longest: 3600000, steps: [540,720,900,1080,1440,1800,2160] };
export function quality({ fine, slow, pause, longest = pause, steps } = PI) {
  const limits = new Map(), raised = new Map(), waits = new Map();
  let active, good = 0;
  return (key, height, ceiling, fps, now, playing) => {
    if (active !== key) { active = key; good = 0; }
    if (fps < slow) {
      if (now - (raised.get(key) ?? -Infinity) < 120000) {
        raised.delete(key);
        waits.set(key, Math.min(longest, (waits.get(key) || pause) * 2));
      }
      limits.set(key, now + Math.min(longest, waits.get(key) || pause));
    }
    if (!playing || fps < fine || now < (limits.get(key) || 0)) {
      good = 0;
      return height;
    }
    if (++good < 20) return height;
    good = 0;
    const higher = steps.find(h=>h>height && h<=ceiling) || Math.max(height, ceiling);
    if (higher > height) raised.set(key, now);
    return higher;
  };
}
