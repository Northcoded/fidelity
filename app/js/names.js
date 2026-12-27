// Works out what's playing and keeps up with it.
//
// Soon after the music starts it sends a short clip to be named. A record you've played before goes straight on the TV.
// For a new one, a second clip has to agree first, and the album is looked up while that one is recorded.
// If a later song isn't on that album, it looks for the record that has all the songs heard this side: a greatest hits.
// Once it knows the track list, so it changes to the next song as it begins, and only checks now and then.
//
//   onalbum(album, song, others)   a new record; song is what's playing, others are albums it could also be
//   ontrack(song)                  the next song on the same record
//   onsoon(song)                   the song after this one, early enough to fetch its lyrics
//   position()                     seconds into the song, or null when unsure
const FIRST = 3,
  AGAIN = 4,
  CLOSE = 15, // a pause this near the end of a song is the end of it
  UNDERWAY = 6, // into the next song, so a long clip hasn't much of the last one in it
  RESYNC = 120,
  PATIENCE = [3, 4, 8, 12, 20, 40, 60]; // seconds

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

export function follow({
  identify,
  expect,
  albumFor,
  listener,
  onalbum,
  ontrack,
  onsoon,
  now = () => performance.now() / 1000,
}) {
  let album = null,
    song = null,
    others = [],
    heard = [], // the songs Shazam has named on this side, in order
    guessed = false, // the album was picked from one song, and never played before
    candidate = null,
    asked = 0, // when the candidate was heard: the next clip starts there, so it is a second opinion
    lastRequest = -Infinity,
    took = 0,
    started = 0,
    next = Infinity,
    misses = 0,
    busy = false,
    problem = "",
    wasMusic = false,
    gaps = 0,
    visit = 0;

  const alike = (a, b) => ((a = plain(a)), (b = plain(b)), a.includes(b) || b.includes(a));
  const trackOf = (s) =>
    album?.tracks.find((t) => plain(t.title) === plain(s.title) && alike(t.artist || album.artist, s.artist || ""));
  const later = (seconds) => (next = now() + seconds);

  const nextTrack = () => {
    const here = song && trackOf(song);
    return here ? album.tracks[album.tracks.indexOf(here) + 1] : null;
  };
  const ends = () => (song?.seconds && song.began != null ? song.began + song.seconds : Infinity);

  // The next song on the record, without waiting to be told. A clip checks it soon after.
  function turnTo(track, began) {
    song = { title: track.title, artist: track.artist || song.artist, seconds: track.seconds, began };
    misses = 0;
    candidate = null;
    started = began;
    later(UNDERWAY);
    ontrack(song);
    soon();
  }
  function soon() {
    const track = song && trackOf(song) && nextTrack();
    if (track) onsoon?.({ title: track.title, artist: track.artist || song.artist, seconds: track.seconds });
  }

  function settle(found, at) {
    // Shazam says how far into the song the clip began, so we know where the song is now.
    const track = trackOf(found);
    song = {
      ...found,
      title: track?.title || found.title,
      seconds: track?.seconds || 0,
      began: found.offset == null ? null : at - found.offset,
    };
    if (!same(heard.at(-1), song)) heard = [...heard, { title: song.title, artist: song.artist }].slice(-12);
    misses = 0;
    candidate = null;
    problem = "";
    const left = ends() - now();
    song.longer = left <= 0; // this pressing runs longer than the catalogue says, so there is no telling when it ends
    later(Math.min(RESYNC, left > 0 ? left + UNDERWAY : AGAIN * 3));
  }

  async function ask() {
    busy = true;
    const mine = visit,
      asking = now(),
      about = song;
    lastRequest = asking;
    let answer;
    try {
      answer = await identify(Math.min(10, now() - Math.max(started, candidate ? asked : 0)));
    } catch (e) {
      answer = { problem: e.message || String(e) };
    }
    if (mine !== visit) return; // the side ended while we were waiting
    if (song !== about) return void ((busy = false), later(UNDERWAY)); // the next song began meanwhile
    busy = false;
    if (answer.off || answer.wait || answer.problem) {
      problem = answer.problem || "";
      return later(answer.wait ? 5 : 45);
    }
    const found = answer.song;
    if (!found) return later(PATIENCE[Math.min(misses++, PATIENCE.length - 1)]);
    if (song && same(found, song)) return settle(found, answer.at);
    if (trackOf(found)) {
      settle(found, answer.at);
      ontrack(song);
      return soon();
    }
    if (!same(found, candidate) && (album || !answer.known)) {
      candidate = found;
      asked = asking;
      expect?.(found, heard);
      return (next = Math.max(now(), asking + AGAIN));
    }
    busy = true;
    try {
      const before = album?.id,
        result = await albumFor(found, heard, guessed ? before : null);
      if (mine !== visit || song !== about) return;
      ({ album, others } = result);
      guessed = !result.known;
      if (!result.together) heard = [];
      settle(found, answer.at);
      if (before === album.id) {
        ontrack(song);
        return soon();
      }
      took = now() - started;
      onalbum(album, song, others);
      soon();
    } catch (e) {
      if (mine !== visit || song !== about) return;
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
        others = heard = [];
        guessed = false;
        misses = 0;
        if (wasMusic) ((started = now()), later(FIRST));
        else next = Infinity;
      }
      // A short silence usually means the next song. Listen to a fresh clip, not one with both songs in it.
      if (listener.gaps !== gaps) {
        gaps = listener.gaps;
        if (wasMusic) {
          // Discard a reply or unconfirmed match from before the gap.
          visit++;
          busy = false;
          candidate = null;
          started = now();
          next = Math.max(started + FIRST, lastRequest + AGAIN);
          if (problem || misses > 2) next = Math.max(next, lastRequest + 12);
        }
        if (wasMusic && album) {
          const track = nextTrack(),
            early = now() - song.began;
          if (track && Math.abs(ends() - now()) < CLOSE) turnTo(track, now());
          else if (song.began != null && early < CLOSE && song.guess) song.began = started = now();
        }
      }
      // Songs that run together have no pause. In a silence, wait: it could be the end of the side.
      const silent = listener.db < listener.floor + 6;
      if (wasMusic && now() > ends() + 1 && !silent && !song.longer && nextTrack()) {
        turnTo(nextTrack(), ends());
        song.guess = true; // a pause in the next few seconds is where it really began
      }
      if (wasMusic && !silent && !busy && now() >= next) ask();
    },
    // You picked a different album in the menu.
    correct(right, rest) {
      album = right;
      others = rest;
      guessed = false;
      if (song) song = { ...song, seconds: trackOf(song)?.seconds || 0 };
    },
    retry: () => wasMusic && !busy && later(0),
    position: () => (song?.began == null ? null : now() - song.began),
    get album() {
      return album;
    },
    get index() {
      return album && song ? album.tracks.indexOf(trackOf(song)) : -1;
    },
    get song() {
      return song;
    },
    get others() {
      return others;
    },
    // How long the record took to name, in seconds.
    get took() {
      return took;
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
  // Probably this one: look its album up now, to have it ready.
  expect: (song, heard) => post("/api/album", JSON.stringify({ song, heard, maybe: true })).catch(() => {}),
  albumFor: (song, heard, wrong) => post("/api/album", JSON.stringify({ song, heard, wrong })),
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
