// All clocks here use the monotonic animation timestamp in milliseconds.
export function cardTimer() {
  let started = -Infinity, recalled = -Infinity;
  return {
    song(now) { started = now; recalled = -Infinity; },
    recall(now) { recalled = now; },
    visible(now, mode) {
      const age = now - started;
      if (now - recalled < 15000 || mode === "Always") return true;
      if (mode === "Minimal") return false;
      return mode === "Periodic" ? age % 120000 < 15000 : age < 60000;
    },
  };
}

// Keep the fractional deadline on 50/60 Hz TVs. Never catch up by rendering a burst.
export function pacer() {
  let next = 0;
  return (now, rate) => {
    if (!rate) { next = 0; return true; }
    if (now + 1 < next) return false;
    const step = 1000 / rate;
    next = (next && now - next < step ? next : now) + step;
    return true;
  };
}

export function tune(height, fps, modest) {
  const floor = modest ? 360 : 540;
  if (height <= floor) return height;
  const limit = height * Math.sqrt(fps / (modest ? 30 : 50));
  return [1800,1440,1080,900,720,540,450,360].find(h => h >= floor && h < height && h <= limit) || floor;
}
