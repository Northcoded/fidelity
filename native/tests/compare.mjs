// Plays the same sound to the web listener and the native one, and checks that they hear the same.
//   node native/tests/compare.mjs native/out/fidelity-native sound.wav
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { Listener } from "../../app/js/listener.js";

const [program, wav] = process.argv.slice(2),
  bytes = readFileSync(wav),
  sound = Float32Array.from({ length: (bytes.length - 44) / 2 }, (_, i) => bytes.readInt16LE(44 + i * 2) / 32768),
  native = execFileSync(program, ["--wav", wav, "--hear"], { maxBuffer: 1e8 }).toString().trim().split("\n").map((l) => JSON.parse(l));
const web = Listener(48000),
  names = ["dB", "room", "kick", "hat", "tune", "pad", "bpm", "music", "gaps"],
  allowed = [0.01, 0.01, 0.01, 0.01, 0.01, 0.01, 0.2, 0, 0],
  worst = names.map(() => 0);
native.forEach((heard, i) => {
  web.push(sound.subarray(i * 4800, (i + 1) * 4800));
  const e = web.env(0);
  [web.db, web.floor, e.kick, e.hat, e.horn, e.pad, web.bpm, Number(web.music), web.gaps].forEach(
    (v, k) => (worst[k] = Math.max(worst[k], Math.abs(v - heard[k]))),
  );
});
console.log(`${native.length / 10} seconds, last tempo ${native.at(-1)[6]} (web ${web.bpm.toFixed(2)}). Biggest differences:`);
console.log(names.map((n, k) => `${n} ${worst[k].toFixed(4)}`).join(", "));
if (!native.some((h) => h[7]) || worst.some((v, k) => v > allowed[k])) {
  console.error("They don't hear the same.");
  process.exit(1);
}
