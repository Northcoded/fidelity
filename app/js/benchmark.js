// Ignore compilation and the first second of a new visual. Take the median
// of three one-second windows so a stray scheduling delay cannot set quality.
export function sample() {
  const windows = [];
  let warm = true;
  return fps => {
    if (warm) { warm = false; return null; }
    windows.push(fps);
    if (windows.length < 3) return null;
    return Math.round(windows.splice(0).sort((a,b) => a-b)[1]);
  };
}

export function benchmark(saved, version) {
  const previous = saved.get("timings");
  const rows = previous?.rows && typeof previous.rows === "object" ? previous.rows : {};
  const retained = Object.fromEntries(Object.entries(rows).filter(([key,row]) => key.startsWith("acid:") && slowPreset(row)));
  const data = previous?.version === version ? {...previous, rows} : {version, rows: retained, complete: false};
  // A long-running projectM playlist must stay within the heartbeat/remote payload budget.
  const recent=Object.keys(data.rows).filter(id=>id.startsWith("projectm:"));
  const save = () => saved.set("timings", data);
  return {
    data,
    record(id, fps, height, playing) {
      const old = data.rows[id];
      if (!playing && old?.playing) return;
      if (old && old.height === height && old.playing === playing && Math.abs(old.fps - fps) < 3 &&
          (old.fps < 19) === (fps < 19) && (old.fps < 25) === (fps < 25)) return;
      if (!old && id.startsWith("projectm:")) {
        recent.push(id);
        while (recent.length>48) delete data.rows[recent.shift()];
      }
      data.rows[id] = {fps, height, playing};
      save();
    },
    done() { data.complete = true; save(); },
    reset() { recent.length=0; data.complete = false; data.rows = {}; save(); },
  };
}

// Keep measured failures across app updates until the owner retests visuals.
// A slow preset doesn't mean the whole Acid renderer is too slow.
export const slowPreset = row => row?.playing === true && row.height <= 360 && row.fps < 19;

export function presetIndex(names, start, by, blocked, favourites = []) {
  // If every favourite is too slow, use the remaining healthy presets.
  const allowed = names.map(([key]) => !blocked(key));
  const preferred = allowed.some((ok,i) => ok && favourites.includes(names[i][0]));
  for (let n=0; n<names.length; n++) {
    const i = (start + n*by + names.length) % names.length;
    if (allowed[i] && (!preferred || favourites.includes(names[i][0]))) return i;
  }
  return -1;
}
