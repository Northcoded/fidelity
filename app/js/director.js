// Changes the visual by itself: between songs rather than in the middle of one, calmer for quiet music and
// bigger for loud, and rarely the same thing twice in a row. No DOM in here, so it runs in tests.
const FIRST = 45, // a new side keeps the Record scene at least this long
  LEAST = 60, // then never change sooner than this
  MOST = 420, // in a very long song, change at the next quiet moment after this
  FRESH = 8; // a song that began longer ago than this is already under way

//   scenes   [{ id, energy }], energy 0 calm .. 1 lively
//   first    the scene that opens a side, and how long it stays
//   anytime  may it change in the middle of a song? For a set whose scenes turn into each other
export function director(
  scenes,
  now = () => performance.now() / 1000,
  random = Math.random,
  { first = "record", stay = FIRST, least = LEAST, anytime = false } = {},
) {
  let since = 0,
    began = -Infinity,
    held = false,
    recent = [];

  // Every scene can come up. The ones that suit the music, and haven't been on lately, come up more.
  function pick(current, energy, likes = {}) {
    const odds = scenes
      .filter((s) => s.id !== current && !s.experimental)
      .map((s) => [
        s.id,
        (Math.exp(-(((s.energy - energy) / 0.28) ** 2)) + 0.03) *
          (recent.includes(s.id) ? 0.15 : 1) *
          (likes[s.id] ?? 1),
      ]);
    let roll = random() * odds.reduce((sum, [, o]) => sum + o, 0);
    return (odds.find(([, o]) => (roll -= o) <= 0) || odds.at(-1))?.[0] || null;
  }

  return {
    // The needle drops: back to the scene that does the introductions.
    side() {
      since = now();
      began = -Infinity;
      held = false;
      recent = [];
      return first;
    },
    song: () => void (began = now()), // the next song has begun
    hold: () => void (held = true), // someone chose a scene: leave it alone until the next side
    // A different scene is on, whoever chose it.
    changed(id) {
      since = now();
      recent = [id, ...recent.filter((r) => r !== id)].slice(0, 2);
    },
    get held() {
      return held;
    },
    // Call every frame. Gives the id of a scene to change to, or null.
    //   moment   "up" as the song breaks open, "down" as it falls back, otherwise nothing
    tick({ current, energy, likes, quiet, busy, moment, event }) {
      const been = now() - since;
      // Preserve manual choices and the opening sleeve. Let a confident drop
      // cue Originals too, while faster sets may also follow phrase changes.
      if (!held && !busy && been >= (current === first ? stay : least)) {
        if (event === "drop") return pick(current,.95,likes);
        if (event === "breakdown") return pick(current,.18,likes);
        if (anytime && event === "phrase") return pick(current,energy,likes);
      }
      if (event === "rise" || event === "fall") moment = event === "rise" ? "up" : "down";
      // A chorus is worth changing for, if this one has had a fair turn. So is the quiet after it.
      if (moment && anytime && !held && !busy && been >= (current === first ? stay : least * 0.4))
        return pick(current, moment === "up" ? 0.9 : 0.25, likes);
      if (held || busy || been < (current === first ? stay : least)) return null;
      if (!anytime && now() - began > FRESH && !(been > MOST && quiet)) return null;
      return pick(current, energy, likes);
    },
  };
}
