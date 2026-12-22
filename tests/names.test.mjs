// Following a record from the first clip to the last song, with a pretend clock.
import test from "node:test";
import assert from "node:assert/strict";
import { follow, plain } from "../app/js/names.js";

const ALBUM = {
  id: "1",
  album: "Album",
  artist: "Band",
  tracks: [
    { title: "One", seconds: 100 },
    { title: "Two", seconds: 100 },
  ],
};
function room(answers) {
  let clock = 0;
  const log = [],
    listener = { music: false, gaps: 0 };
  const f = follow({
    listener,
    now: () => clock,
    identify: async () => {
      const a = answers(clock, listener);
      log.push(`ask ${clock}`);
      if (a instanceof Error) throw a;
      return { song: a, at: clock - 10 };
    },
    albumFor: async () => ({ album: ALBUM, others: [] }),
    onalbum: (a, s) => log.push(`album ${s.title} ${clock}`),
    ontrack: (s) => log.push(`track ${s.title} ${clock}`),
  });
  return {
    f,
    log,
    listener,
    async run(seconds) {
      for (let i = 0; i < seconds; i++) {
        clock++;
        f.tick();
        await new Promise(setImmediate);
      }
    },
    get clock() {
      return clock;
    },
  };
}
const song = (title, offset, artist = "Band") => ({ title, artist, offset });

test("names the record after two matching answers, then follows it", async () => {
  // needle at 1 s; One plays for 100 s, then Two
  const r = room((t) => (t < 101 ? song("One", t - 11) : song("Two (Remastered)", t - 111)));
  r.listener.music = true;
  await r.run(200);
  assert.deepEqual(
    r.log.filter((l) => !l.startsWith("ask")),
    ["album One 15", "track Two 109"],
  );
  assert.ok(r.log.length <= 6, `asked too often: ${r.log}`);
  assert.ok(Math.abs(r.f.position() - (200 - 101)) < 1.5, `${r.f.position()}`);
});

test("one odd answer changes nothing", async () => {
  let n = 0;
  const r = room((t) => (++n === 3 ? song("Wrong", 5, "Other") : song("One", t - 11)));
  r.listener.music = true;
  await r.run(130);
  assert.equal(r.log.filter((l) => l.startsWith("album")).length, 1);
  assert.equal(r.f.song.title, "One");
});

test("asks less and less when it doesn't know", async () => {
  const r = room(() => null);
  r.listener.music = true;
  await r.run(600);
  assert.ok(r.log.length < 16, `${r.log.length}`);
  assert.equal(r.f.state, "Not recognised yet");
});

test("no internet is said once and tried again", async () => {
  const r = room((t) => (t < 100 ? new Error("offline") : song("One", t - 11)));
  r.listener.music = true;
  await r.run(20);
  assert.equal(r.f.state, "offline");
  await r.run(200);
  assert.equal(r.f.album, ALBUM);
});

test("a pause makes it listen again, and the end of the side forgets", async () => {
  const r = room((t) => song(t < 60 ? "One" : "Two", 5));
  r.listener.music = true;
  await r.run(60);
  r.listener.gaps++;
  await r.run(10);
  assert.ok(r.log.includes("track Two 67") || r.log.includes("track Two 68"), `${r.log}`);
  r.listener.music = false;
  await r.run(2);
  assert.equal(r.f.album, null);
  assert.equal(r.f.position(), null);
});

test("titles match across editions, accents and guests", () => {
  assert.equal(plain("Déjà Vu (feat. Someone)"), "deja vu");
  assert.equal(plain("The Boxer"), plain("Boxer"));
  assert.equal(plain("(Untitled)"), "(untitled)");
  assert.notEqual(plain("東京"), plain("大阪"));
});
