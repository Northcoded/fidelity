// A catalogue usually has no side boundaries. Only infer a flip from consecutive
// tracks on the same album, separated by a real stop near the end of the song.
export function sides(saved) {
  let last = null, album = null, index = -1, starts = {};
  const key = () => "sides." + album.id;
  const letters = "ABCDEFGH";
  function read() {
    const marks = Object.keys(starts).map(Number).sort((a,b) => a-b);
    const at = marks.filter(i => i <= index).at(-1);
    if (at == null) return null;
    const mark = starts[at];
    return { ...mark, start: at, index, end: marks.find(i => i > index) ?? album.tracks.length };
  }
  return {
    stop(remaining, now) {
      last = album && index >= 0 ? { id: album.id, index, remaining, now, side: read() } : null;
      album = null;
      index = -1;
    },
    track(record, place, offset, now) {
      album = record;
      index = place;
      starts = { 0: { letter: "A", estimated: true }, ...saved.get(key()) };
      if (last && place > 0 && last.id === album.id && last.index + 1 === place &&
          last.remaining != null && Math.abs(last.remaining) <= 15 && now - last.now < 240 &&
          offset != null && offset < 18 && !starts[place] && last.side) {
        const letter = letters[letters.indexOf(last.side.letter) + 1];
        if (letter && !Object.values(starts).some(s => s.letter === letter)) {
          starts[place] = { letter, estimated: true };
          saved.set(key(), starts);
        }
      }
      last = null;
      return read();
    },
    mark(letter) {
      if (!album || index < 0) return null;
      if (letter === "Clear") {
        delete starts[index];
        if (!index) starts[0] = { letter: "A", estimated: true };
      } else {
        for (const [at, value] of Object.entries(starts))
          if (value.letter === letter) delete starts[at];
        starts[index] = { letter, estimated: false };
      }
      saved.set(key(), starts);
      return read();
    },
    read,
  };
}
