import test from "node:test";
import assert from "node:assert/strict";
import { director } from "../app/js/director.js";

const scenes = [
  { id: "record", energy: 0.45 },
  { id: "liquid", energy: 0.25 },
  { id: "dust", energy: 0.6 },
  { id: "acid", energy: 0.85 },
];
function set(random) {
  const clock = { t: 100 },
    d = director(scenes, () => clock.t, random);
  d.side();
  const tick = (more) => d.tick({ current: "record", energy: 0.5, quiet: false, busy: false, ...more });
  return { clock, d, tick };
}

test("changes when a song begins, and not in the middle of one", () => {
  const { clock, d, tick } = set();
  clock.t += 200;
  assert.equal(tick(), null);
  d.song();
  assert.notEqual(tick(), null);
  clock.t += 30;
  assert.equal(tick(), null, "that song is under way now");
});

test("a new side keeps the record on screen for a while", () => {
  const { clock, d, tick } = set();
  clock.t += 20;
  d.song();
  assert.equal(tick(), null);
  clock.t += 30;
  assert.equal(tick(), null, "and doesn't jump as soon as the wait is over");
});

test("never interrupts a reveal", () => {
  const { clock, d, tick } = set();
  clock.t += 200;
  d.song();
  assert.equal(tick({ busy: true }), null);
});

test("a scene you chose stays until the next side", () => {
  const { clock, d, tick } = set();
  d.hold();
  clock.t += 500;
  d.song();
  assert.equal(tick({ quiet: true }), null);
  d.side();
  clock.t += 100;
  d.song();
  assert.notEqual(tick(), null);
});

test("a very long song changes in a quiet moment", () => {
  const { clock, tick } = set();
  clock.t += 500;
  assert.equal(tick(), null);
  assert.notEqual(tick({ quiet: true }), null);
});

test("quiet music mostly gets calm scenes, loud music lively ones, and never the same one again", () => {
  const count = (energy) => {
    const seen = {};
    for (let i = 0; i < 400; i++) {
      const { clock, d, tick } = set(() => (i + 0.5) / 400);
      clock.t += 100;
      d.song();
      const id = tick({ energy });
      seen[id] = (seen[id] || 0) + 1;
    }
    return seen;
  };
  const [calm, loud] = [count(0.1), count(0.95)];
  assert.ok(calm.liquid > 250, JSON.stringify(calm));
  assert.ok(loud.acid > 250, JSON.stringify(loud));
  assert.ok(!calm.record && !loud.record);
});

test("a set that turns into itself may change in the middle of a song, and opens with its own scene", () => {
  const clock = { t: 0 },
    set = ["build", "planet", "city"].map((id) => ({ id, energy: 0.5 })),
    d = director(
      set,
      () => clock.t,
      () => 0.5,
      { first: "build", stay: 40, least: 50, anytime: true },
    );
  assert.equal(d.side(), "build");
  d.song();
  const ask = (current) => d.tick({ current, energy: 0.5, quiet: false, busy: false });
  clock.t = 39;
  assert.equal(ask("build"), null);
  clock.t = 41;
  const next = ask("build");
  assert.ok(["planet", "city"].includes(next));
  d.changed(next);
  clock.t = 90;
  assert.equal(ask(next), null);
  clock.t = 92;
  assert.ok(ask(next));
});

test("a chorus is worth changing for, once the one that's on has had a turn", () => {
  const clock = { t: 0 },
    set = [
      ["build", 0.55],
      ["planet", 0.25],
      ["shatter", 0.95],
    ].map(([id, energy]) => ({ id, energy })),
    d = director(
      set,
      () => clock.t,
      () => 0.5,
      { first: "build", stay: 40, least: 50, anytime: true },
    ),
    ask = (current, moment, more) => d.tick({ current, energy: 0.5, quiet: false, busy: false, moment, ...more });
  d.side();
  clock.t = 30;
  assert.equal(ask("build", "up"), null, "not while the record is being introduced");
  clock.t = 41;
  assert.equal(ask("build", "up"), "shatter", "something lively as it opens up");
  d.changed("shatter");
  clock.t = 50;
  assert.equal(ask("shatter", "down"), null, "not straight away again");
  clock.t = 63;
  assert.equal(ask("shatter", "down"), "planet", "something calm as it falls back");
  assert.equal(ask("shatter", "down", { busy: true }), null);
  d.hold();
  assert.equal(ask("shatter", "down"), null, "and never when someone chose what's on");
});
