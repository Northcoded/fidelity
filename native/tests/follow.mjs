// Three hundred pretend evenings, half of them awkward, through the web version's follow() and the native one's. They have to
// do the same things at the same moments.
import { spawnSync } from "node:child_process";
import { follow } from "../../app/js/names.js";

let seed = 7;
const roll = (n) => ((seed = (seed * 16807) % 2147483647), seed % n);
const NAMES = ["One", "Two (Remastered 2011)", "Café & Friends", "Four - Part 2", "Thé Fifth", "Six (feat. Someone)", "7", "夜に駆ける"];
function evening() {
  const albums = ["a", "b"].map((id) => ({ id, album: "Album " + id, artist: roll(4) ? "The Band" : "Band & Co", known: !roll(2), together: !roll(3),
    tracks: NAMES.slice(roll(3), 5 + roll(4)).map((title) => ({ title, seconds: roll(8) ? 40 + roll(60) : 0 })) }));
  const answers = [], seconds = [];
  let gaps = 0, album = albums[0], at = 0, into = 0, quiet = 5;
  for (let t = 0; t <= 420; t++) {
    const track = album.tracks[at], length = (track.seconds || 50) + roll(3) - 1;
    let music = quiet <= 0, db = -20;
    if (quiet > 0) quiet--;
    else if (++into > length) {
      into = 0;
      at++;
      if (roll(3)) { gaps++; db = -80; }
      if (at >= album.tracks.length || !roll(9)) { quiet = 8 + roll(20); at = roll(2) ? at % album.tracks.length : 0; if (at >= album.tracks.length) at = 0; if (!roll(2)) album = albums[1]; at %= album.tracks.length; }
    } else if (!roll(90)) gaps++;
    seconds.push([music, gaps, db]);
    const kind = roll(20), title = album.tracks[at].title;
    answers.push(kind === 0 ? null : kind === 1 ? { problem: "busy", retry_after: roll(30) } : kind === 2 ? { throw: true } : kind === 3 ? { wait: true } : kind === 4 && !roll(4) ? { off: true }
      : { title: kind === 5 ? NAMES[roll(NAMES.length)] : roll(3) ? title : title.toUpperCase(), artist: roll(5) ? "The Band" : "Band", offset: roll(6) ? into - 10 : null, provider_id: roll(3) ? undefined : title, album: "Somewhere" });
  }
  return { albums, answers: [null, ...answers], seconds };
}

async function web({ albums, answers, seconds }) {
  let clock = 0;
  const log = [], listener = { music: false, gaps: 0, db: -20, floor: -60 };
  const f = follow({
    listener, now: () => clock,
    identify: async (s) => {
      log.push(`ask ${clock}`);
      const a = answers[clock];
      if (a?.throw) throw new Error("no");
      if (a?.problem || a?.wait || a?.off) return a;
      return { song: a && { ...a, offset: a.offset == null ? null : Math.max(0, a.offset + 10 - s) }, at: clock - s, duration: s };
    },
    albumFor: async (song, heard, wrong) => {
      log.push(`look ${song.title} ${heard.length} ${wrong ?? "None"}`);
      const a = albums.find((a) => a.tracks.some((t) => t.title === song.title));
      if (!a) throw new Error("none");
      return { album: a, others: [], known: a.known, together: a.together };
    },
    onalbum: (a, s) => log.push(`album ${a.id} ${s.title} ${clock}`), ontrack: (s) => log.push(`track ${s.title} ${clock}`), onsoon: (s) => log.push(`soon ${s.title} ${clock}`),
    expect: (s, h) => log.push(`expect ${s.title} ${h.length}`), confirm: (s) => log.push(`confirm ${s.title}`),
  });
  for (const [music, gaps, db] of seconds) {
    clock++;
    Object.assign(listener, { music, gaps, db });
    f.tick();
    await new Promise(setImmediate);
    const p = f.position();
    log.push(`${f.state}|${p == null ? "" : Math.round(p * 100)}|${f.index}|${f.verified ? "True" : "False"}`);
  }
  return log;
}

const evenings = Array.from({ length: 300 }, evening);
const done = spawnSync("python3", [new URL("follow.py", import.meta.url).pathname], { input: JSON.stringify(evenings), maxBuffer: 1e9, encoding: "utf8" });
if (done.status) throw new Error(done.stderr);
const native = JSON.parse(done.stdout);
let wrong = 0, things = 0;
for (const [i, e] of evenings.entries()) {
  const log = await web(e);
  things += log.filter((l) => !l.includes("|")).length;
  const at = log.findIndex((l, k) => l !== native[i][k]);
  if (at >= 0 || log.length !== native[i].length) {
    if (wrong++ < 4) console.log(`evening ${i}, line ${at}:\n  web    ${log.slice(at - 1, at + 2).join("\n         ")}\n  native ${native[i].slice(at - 1, at + 2).join("\n         ")}`);
  }
}
console.log(`${evenings.length - wrong} of ${evenings.length} evenings the same, with ${things} decisions in them`);
process.exit(wrong ? 1 : 0);
