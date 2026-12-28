// Following a record from the first clip to the last song, with a pretend clock.
import test from "node:test";
import assert from "node:assert/strict";
import { follow, plain, sameRecording } from "../app/js/names.js";

const ALBUM = {
  id: "1",
  album: "Album",
  artist: "Band",
  tracks: [
    { title: "One", seconds: 100 },
    { title: "Two", seconds: 100 },
  ],
};
function room(answers, known = false, albumFor = async () => ({ album: ALBUM, others: [] })) {
  let clock = 0;
  const log = [],
    listener = { music: false, gaps: 0, db:-20, floor:-60 };
  const f = follow({
    listener,
    now: () => clock,
    identify: async (seconds) => {
      const a = answers(clock, listener);
      log.push(`ask ${clock}`);
      if (a instanceof Error) throw a;
      if (a?.problem) return a;
      return { song: a && {...a,offset: a.offset==null?null:Math.max(0,a.offset+10-seconds)}, at: clock-seconds, duration:seconds, known };
    },
    albumFor,
    expect: (s) => log.push(`expect ${s.title} ${clock}`),
    onsoon: (s) => log.push(`soon ${s.title} ${clock}`),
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
    ["expect One 4", "album One 8", "soon Two 8", "track Two 103", "expect Two (Remastered) 109"],
  );
  assert.ok(r.log.filter((l) => l.startsWith("ask")).length <= 6, `asked too often: ${r.log}`);
  assert.ok(Math.abs(r.f.position() - (200 - 101)) < 1.5, `${r.f.position()}`);
});

test("even a known record needs two answers", async () => {
  const r = room((t) => song("One", t - 11), true);
  r.listener.music = true;
  await r.run(4);
  assert.equal(r.f.verified,null);
  await r.run(4);
  assert.ok(r.log.includes("album One 8"), `${r.log}`);
});

test("the next song is there as soon as it begins", async () => {
  // One runs 1..101 with a pause at the end; the record turns slowly, so Two begins at 104
  const r = room((t) => (t < 104 ? song("One", t - 11) : song("Two", t - 114)));
  r.listener.music = true;
  await r.run(100);
  Object.assign(r.listener, { db: -80, floor: -60 });
  await r.run(3);
  assert.equal(r.f.song.title, "One", "a silence could be the end of the side");
  Object.assign(r.listener, { db: -20, gaps: 1 });
  await r.run(1);
  assert.equal(r.f.song.title, "Two");
  assert.ok(r.f.position() < 1);
  await r.run(20);
  assert.equal(r.log.filter((l) => l.startsWith("track")).length, 1, "the check agreed");
});

test("a wrong guess is put right", async () => {
  // someone lifted the needle near the end and played One again
  const r = room((t) => (t < 96 ? song("One", t - 11) : song("One", t - 106)));
  r.listener.music = true;
  await r.run(95);
  r.listener.gaps++;
  await r.run(2);
  assert.equal(r.f.song.title, "Two");
  await r.run(10);
  assert.equal(r.f.song.title, "One");
});

test("a greatest hits is found by the songs on it, and then followed", async () => {
  const HITS = {
    ...ALBUM,
    id: "2",
    album: "Hits",
    tracks: ["One", "Seven", "Nine"].map((title) => ({ title, seconds: 100 })),
  };
  const asked = [];
  const songs = ["One", "Seven", "Nine"];
  const r = room(
    (t) => song(songs[Math.floor((t - 1) / 100)], ((t - 1) % 100) - 10),
    false,
    async (found, heard, wrong) => {
      asked.push([found.title, heard.map((h) => h.title), wrong]);
      return heard.length ? { album: HITS, others: [], together: true } : { album: ALBUM, others: [] };
    },
  );
  r.listener.music = true;
  await r.run(290);
  assert.deepEqual(asked, [
    ["One", [], null],
    ["Seven", ["One"], "1"],
  ]);
  assert.equal(r.f.album.album, "Hits");
  assert.ok(r.log.includes("track Nine 203") || r.log.includes("track Nine 202"), `${r.log}`);
});

test("one odd answer changes nothing", async () => {
  let n = 0;
  const r = room((t) => (++n === 3 ? song("Wrong", 5, "Other") : t < 101 ? song("One", t - 11) : song("Two", t - 111)));
  r.listener.music = true;
  await r.run(130);
  assert.equal(r.log.filter((l) => l.startsWith("album")).length, 1);
  assert.equal(r.f.song.title, "Two");
});

test("a longer pressing of a song doesn't flicker between two titles", async () => {
  const r = room((t) => song("One", t - 11)); // still One, long after 100 s
  r.listener.music = true;
  await r.run(170);
  assert.equal(r.f.song.title, "One");
  assert.ok(r.log.filter((l) => l.startsWith("track")).length <= 2, `${r.log}`);
});

test("asks less and less when it doesn't know", async () => {
  const r = room(() => null);
  r.listener.music = true;
  await r.run(600);
  assert.ok(r.log.length < 19, `${r.log.length}`);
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
  const r = room((t) => song(t < 60 ? "One" : "Two", t < 60 ? t-11 : t-71));
  r.listener.music = true;
  await r.run(60);
  r.listener.gaps++;
  await r.run(10);
  assert.ok(r.log.includes("track Two 68"), `${r.log}`);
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

test("silence suppresses lookups and a gap discards the old candidate", async () => {
  const r = room(t => song("One", t-11));
  Object.assign(r.listener, {music:true, db:-70, floor:-60});
  await r.run(8);
  assert.deepEqual(r.log, []);
  Object.assign(r.listener, {db:-20, gaps:1});
  await r.run(4);
  assert.ok(r.log.includes("ask 12"));
  r.listener.gaps++;
  await r.run(4);
  assert.equal(r.f.album, null);
  await r.run(4);
  assert.equal(r.f.album, ALBUM);
});

test("different provider recordings do not confirm each other",()=>{
  assert.equal(sameRecording({title:"One",artist:"Band",provider_id:"1"},{title:"One",artist:"Band",provider_id:"2"}),false);
  assert.equal(sameRecording(song("One (Live)",0),song("One",0)),false);
});
test("offset inconsistency requires fresh evidence", async()=>{
  const r=room(t=>song("One",t<8?t-11:t-1));
  r.listener.music=true;
  await r.run(8);
  assert.equal(r.f.verified,null);
  await r.run(4);
  assert.ok(r.f.verified);
});
test("prediction is not verification and a replay gets a fresh occurrence",async()=>{
  const r=room(t=>song("One",t<96?t-11:t-106));
  r.listener.music=true;
  await r.run(95);
  const id=r.f.verified.id;
  r.listener.gaps++;
  await r.run(2);
  assert.equal(r.f.song.title,"Two");
  assert.equal(r.f.verified,null);
  await r.run(17);
  assert.equal(r.f.verified.song.title,"One");
  assert.notEqual(r.f.verified.id,id);
});
test("late recognition cannot cross a gap",async()=>{
  let clock=0, resolve;
  const listener={music:true,gaps:0,db:-20,floor:-60};
  const f=follow({listener,now:()=>clock,identify:()=>new Promise(r=>resolve=r),albumFor:async()=>({album:ALBUM,others:[]}),ontrack(){},onalbum(){}});
  f.tick(); clock=3; f.tick();
  listener.gaps++; clock=4; f.tick();
  resolve({song:song("One",0),at:0,duration:3});
  await new Promise(setImmediate);
  assert.equal(f.verified,null);
  assert.equal(f.album,null);
});

test("provider retry-after and catalogue failure recover without losing identification",async()=>{
  const r=room(t=>t<9?{problem:"provider unavailable",retry_after:8}:song("One",t-11),false,async()=>{throw Error("catalogue offline");});
  r.listener.music=true;
  await r.run(11);
  assert.deepEqual(r.log.filter(x=>x.startsWith("ask")),["ask 4"]);
  await r.run(10);
  assert.equal(r.f.verified.song.title,"One");
  assert.equal(r.f.song.seconds,0);
  assert.ok(r.f.album);
});

test("successful periodic resync preserves the occurrence",async()=>{
  const r=room(t=>song("One",t-11));
  r.listener.music=true;
  await r.run(10);
  const id=r.f.verified.id;
  await r.run(80);
  assert.equal(r.f.verified.id,id);
  assert.ok(r.f.verified.verifiedAt>75);
});
