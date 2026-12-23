// Left and right on the remote go through these in order. To add one, see docs/DEVELOPMENT.md.
import record from "./record.js";
import liquid from "./liquid.js";
import ink from "./ink.js";
import dust from "./dust.js";
import prism from "./prism.js";
import ferro from "./ferro.js";
import acid from "./acid.js";
import heritage from "./heritage.js";

// These run on everything, the Pi included. With a graphics card they may show more detail.
const everywhere = [record, liquid, ink, dust, prism, ferro, acid, heritage];

// These need a graphics card. A Pi never downloads them.
const heavy = () => Promise.all([import("./heavy/nebula.js"), import("./heavy/swarm.js")]);

export const load = async (strong) =>
  strong ? [...everywhere, ...(await heavy()).map((m) => ({ ...m.default, heavy: true }))] : everywhere;
