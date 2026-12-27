import turntable from "./turntable.js";
import decks from "./decks.js";
// Left and right on the remote go through these in order, staying inside one set. To add one, see docs/DEVELOPMENT.md.
import record from "./record.js";
import liquid from "./liquid.js";
import ink from "./ink.js";
import dust from "./dust.js";
import prism from "./prism.js";
import ferro from "./ferro.js";
import acid from "./acid.js";
import heritage from "./heritage.js";

// These run on everything, the Pi included. With a graphics card they may show more detail.
const everywhere = [record, turntable, liquid, ink, dust, prism, ferro, acid, heritage, ...decks];

// These need a graphics card. A Pi never downloads them.
const heavy = () =>
  Promise.all([import("./heavy/nebula.js"), import("./heavy/swarm.js"), import("./heavy/living/index.js")]);

export const SETS = { originals: "Originals", living: "Living Cover" };
export const setOf = (scene) => scene.set || "originals";

//   depth   can the server say how far away things on a cover are?
export async function load(strong, depth) {
  if (!strong) return everywhere;
  const more = (await heavy()).flatMap((m) => m.default).filter((s) => depth || !s.needs?.depth);
  return [...everywhere, ...more.map((s) => ({ ...s, heavy: true }))];
}
