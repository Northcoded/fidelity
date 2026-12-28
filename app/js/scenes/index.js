import projectm from "./projectm.js";
import feedback, {profiles} from "./feedback.js";
import turntable from "./turntable.js";
import amplifier from "./amplifier.js";
import scope from "./oscilloscope.js";
import liquidLight from "./liquid-light.js";
import { extendVisuals } from "./plugins.js";
import { packs } from "./visual-packs.js";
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
const everywhere = extendVisuals([record, turntable, amplifier, scope, liquidLight, liquid, ink, dust, prism, ferro, acid, heritage, ...decks, ...feedback], packs);

// These need a graphics card. A Pi never downloads them.
const heavy = () =>
  Promise.all([import("./heavy/nebula.js"), import("./heavy/swarm.js"), import("./heavy/living/index.js")]);

export const SETS = { originals: "Originals", feedback: "Feedback", projectm: "projectM", living: "Living Cover" };
export const setOf = (scene) => scene.set || "originals";

//   depth   can the server say how far away things on a cover are?
export async function load(strong, depth) {
  let local=[];
  try {
    const response=await fetch("/api/feedback",{signal:AbortSignal.timeout(1000)});
    if (response.ok) local=profiles(await response.json());
  } catch { /* Optional local pack. */ }
  const base=[...everywhere,...local,projectm];
  if (!strong) return base;
  const more = (await heavy()).flatMap((m) => m.default).filter((s) => depth || !s.needs?.depth);
  return [...base, ...more.map((s) => ({ ...s, heavy: true }))];
}
