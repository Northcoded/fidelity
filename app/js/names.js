// Works out what's playing and keeps up with it.
//
// Soon after the music starts it sends a short clip to be named, then another. Two answers have to agree before a new
// record goes on the TV. After that it knows the track list, so it follows along and only checks now and then.
//
//   onalbum(album, song, others)   a new record; song is what's playing, others are albums it could also be
//   ontrack(song)                  the next song on the same record
//   position()                     seconds into the song, or null when unsure
const FIRST = 7,
  AGAIN = 7,
  RESYNC = 120,
  PATIENCE = [6, 8, 12, 20, 40, 60]; // seconds

export const plain = (s) =>
  (s || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[([].*?[)\]]/g, " ")
    .replace(/\b(feat|ft|featuring)\b.*/, " ")
    .replace(/-/g, " ")
    .replace(/[^\p{L}\p{N} ]/gu, "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^the /, "") || (s || "").toLowerCase();
const same = (a, b) => a && b && plain(a.title) === plain(b.title) && plain(a.artist) === plain(b.artist);

export function follow({ identify, albumFor, listener, onalbum, ontrack, now = () => performance.now() / 1000 }) {
  let album = null,
    song = null,
    others = [],
    candidate = null,
    started = 0,
    next = Infinity,
    misses = 0,
    busy = false,
    problem = "",
    wasMusic = false,
    gaps = 0,
    visit = 0;

  const trackOf = (s) => album?.tracks.find((t) => plain(t.title) === plain(s.title));
  const later = (seconds) => (next = now() + seconds);

  function settle(found, at) {
    // Shazam says how far into the song the clip began, so we know where the song is now.
    const track = trackOf(found);
    song = {
      ...found,
      title: track?.title || found.title,
      seconds: track?.seconds || 0,
      began: found.offset == null ? null : at - found.offset,
    };
    misses = 0;
    candidate = null;
    problem = "";
    const left = song.seconds && song.began != null ? song.began + song.seconds - now() : Infinity;
    later(Math.min(RESYNC, left > 0 ? left + FIRST + 1 : AGAIN * 2));
  }

  async function ask() {
    busy = true;
    const mine = visit;
    let answer;
    try {
      answer = await identify(Math.min(10, now() - started));
    } catch (e) {
      answer = { problem: e.message || String(e) };
    }
    if (mine !== visit) return; // the side ended while we were waiting
    busy = false;
    if (answer.off || answer.wait || answer.problem) {
      problem = answer.problem || "";
      return later(answer.wait ? 5 : 45);
    }
    const found = answer.song;
    if (!found) return later(PATIENCE[Math.min(misses++, PATIENCE.length - 1)]);
    if (song && same(found, song)) return settle(found, answer.at);
    if (album && trackOf(found) && plain(found.artist) === plain(album.artist)) {
      settle(found, answer.at);
      return ontrack(song);
    }
    if (!same(found, candidate)) {
      candidate = found;
      return later(AGAIN);
    }
    busy = true;
    try {
      const result = await albumFor(found);
      if (mine !== visit) return;
      ({ album, others } = result);
      settle(found, answer.at);
      onalbum(album, song, others);
    } catch (e) {
      problem = e.message || String(e);
      later(30);
    } finally {
      if (mine === visit) busy = false;
    }
  }

  return {
    tick() {
      if (listener.music !== wasMusic) {
        wasMusic = listener.music;
        visit++;
        busy = false;
        album = song = candidate = null;
        others = [];
        misses = 0;
        if (wasMusic) ((started = now()), later(FIRST));
        else next = Infinity;
      }
      // A short silence usually means the next song. Listen to a fresh clip, not one with both songs in it.
      if (listener.gaps !== gaps) {
        gaps = listener.gaps;
        if (wasMusic && album) ((started = now()), (next = Math.min(next, now() + FIRST)));
      }
      if (wasMusic && !busy && now() >= next) ask();
    },
    // You picked a different album in the menu.
    correct(right, rest) {
      album = right;
      others = rest;
      if (song) song = { ...song, seconds: trackOf(song)?.seconds || 0 };
    },
    retry: () => wasMusic && !busy && later(0),
    position: () => (song?.began == null ? null : now() - song.began),
    get album() {
      return album;
    },
    get song() {
      return song;
    },
    get others() {
      return others;
    },
    get problem() {
      return problem;
    },
    get state() {
      if (song) return `${song.artist}, ${song.title}`;
      return (
        problem ||
        (candidate
          ? `Is it ${candidate.artist}?`
          : wasMusic
            ? misses > 2
              ? "Not recognised yet"
              : "Finding out what this is"
            : "")
      );
    },
  };
}

// ---------- the server's side of it

async function post(path, body) {
  const reply = await fetch(path, { method: "POST", body });
  const result = await reply.json();
  if (result.error) throw new Error(result.error);
  return result;
}

export const fromServer = (input) => ({
  async identify(seconds) {
    const clip = await input.clip(seconds);
    return { ...(await post("/api/identify", clip.wav)), at: clip.from };
  },
  albumFor: (song) => post("/api/album", JSON.stringify({ song })),
  others: (song) => post("/api/album", JSON.stringify({ song, others: true })).then((r) => r.others),
  correct: (song, wrong, right) => post("/api/album", JSON.stringify({ song, wrong, right })).then((r) => r.album),
  async lyrics(album, song) {
    const q = new URLSearchParams({
      artist: song.artist,
      title: song.title,
      album: album.album,
      seconds: song.seconds || 0,
    });
    const r = await (await fetch("/api/lyrics?" + q)).json();
    if (r.error) throw new Error(r.error);
    return r;
  },
});

// Mono, 16 kHz: all a fingerprint needs, and a tenth of the size.
export async function toWav(samples, rate) {
  const RATE = 16000,
    offline = new OfflineAudioContext(1, Math.floor((samples.length * RATE) / rate), RATE),
    buffer = offline.createBuffer(1, samples.length, rate);
  buffer.copyToChannel(samples, 0);
  const source = offline.createBufferSource();
  source.buffer = buffer;
  source.connect(offline.destination);
  source.start();
  const out = (await offline.startRendering()).getChannelData(0);
  const loudest = out.reduce((m, v) => Math.max(m, Math.abs(v)), 1e-4),
    gain = Math.min(30, 0.9 / loudest); // cheap microphones are quiet
  const view = new DataView(new ArrayBuffer(44 + out.length * 2)),
    text = (at, s) => [...s].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
  text(0, "RIFF");
  view.setUint32(4, 36 + out.length * 2, true);
  text(8, "WAVEfmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, RATE, true);
  view.setUint32(28, RATE * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  text(36, "data");
  view.setUint32(40, out.length * 2, true);
  out.forEach((v, i) => view.setInt16(44 + i * 2, Math.max(-1, Math.min(1, v * gain)) * 32767, true));
  return view.buffer;
}
