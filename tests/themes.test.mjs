import test from "node:test";
import assert from "node:assert/strict";
import { THEMES, themeFor, treat } from "../app/js/themes.js";
import { director } from "../app/js/director.js";

test("each kind of music finds its look", () => {
  const looks = {
    Jazz: "jazz", Blues: "jazz", "R&B/Soul": "soul", "Alternative R&B": "soul", Funk: "soul", Reggae: "soul",
    Rock: "rock", Alternative: "rock", "Hard Rock": "rock", "Indie Rock": "rock", "Blues-Rock": "rock", Metal: "rock",
    Electronic: "electronic", House: "electronic", "Drum & Bass": "electronic", Ambient: "electronic",
    "Hip-Hop/Rap": "hiphop", "Singer/Songwriter": "acoustic", "Indie Folk": "acoustic", Classical: "acoustic",
    Pop: "house", Soundtrack: "house", "": "house",
  }; // prettier-ignore
  for (const [genre, id] of Object.entries(looks)) assert.equal(themeFor("auto", genre).id, id, genre);
  assert.equal(themeFor("auto", undefined).id, "house");
  assert.equal(themeFor("soul", "Jazz").id, "soul", "your own choice comes first");
});

test("a theme leans the cover's colours but keeps them colours", () => {
  const palette = { accent: [0.95, 0.4, 0.1], second: [0.1, 0.3, 0.55], list: [[0.95, 0.4, 0.1], [0, 0, 1]] }; // prettier-ignore
  for (const theme of THEMES)
    for (const c of treat(palette, theme).list.concat([treat(palette, theme).accent])) {
      assert.equal(c.length, 3);
      assert.ok(
        c.every((v) => v >= 0 && v <= 1),
        `${theme.id} ${c}`,
      );
    }
});

test("a theme's favourite visuals come up more", () => {
  const scenes = ["record", "acid", "ink"].map((id) => ({ id, energy: 0.5 }));
  let ink = 0;
  for (let i = 0; i < 200; i++) {
    let clock = 0;
    const d = director(
      scenes,
      () => clock,
      () => (i + 0.5) / 200,
    );
    d.side();
    clock = 100;
    d.song();
    if (d.tick({ current: "record", energy: 0.5, likes: { ink: 3 } }) === "ink") ink++;
  }
  assert.ok(ink > 140 && ink < 160, `${ink}`);
});
