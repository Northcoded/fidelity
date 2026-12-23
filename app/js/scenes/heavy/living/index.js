// The Living Cover set, in the order the remote goes through it. Energy is how lively the music should be for each.
import { living } from "./engine.js";

const SET = [
  ["build", "Build", 0.45],
  ["inside", "Inside", 0.3],
  ["alive", "Alive", 0.7],
  ["relief", "Relief", 0.25],
  ["city", "City", 0.7],
  ["tornado", "Tornado", 0.65],
  ["planet", "Planet", 0.4],
  ["ocean", "Ocean", 0.35],
  ["melt", "Melt", 0.35],
  ["shatter", "Shatter", 0.95],
  ["shred", "Shred", 0.8],
  ["hole", "Black Hole", 0.6],
  ["tunnel", "Tunnel", 0.85],
  ["sing", "Sing", 0.6],
  ["hair", "Hair", 0.55],
];

export default SET.map(([shape, name, energy]) => ({
  id: "living-" + shape,
  shape,
  name,
  energy,
  set: "living",
  engine: "living", // one engine shows them all, so changing between them needs no restart
  height: 1080,
  card: true,
  resizes: true,
  needs: { cover: true, depth: shape === "inside" },
  create: (stage) => living(stage, shape),
}));
