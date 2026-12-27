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
  const data = previous?.version === version ? previous : {version, rows: {}, complete: false};
  const save = () => saved.set("timings", data);
  return {
    data,
    record(id, fps, height, playing) {
      const old = data.rows[id];
      if (!playing && old?.playing) return;
      if (old && old.height === height && old.playing === playing && Math.abs(old.fps - fps) < 3 &&
          (old.fps < 25) === (fps < 25)) return;
      data.rows[id] = {fps, height, playing};
      save();
    },
    done() { data.complete = true; save(); },
    reset() { data.complete = false; data.rows = {}; save(); },
  };
}
