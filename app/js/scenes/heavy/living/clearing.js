// No DOM and no graphics in here, so it runs in tests.

// How far away a point is that is this near, as the shader in inside.js has it when the photo is fully open.
export const away = (y) => 1 / (1 / 190 + (1 / 38 - 1 / 190) * Math.min(1, y * 1.25));

// Where on the cover do words fit? Somewhere with one thing standing in front at most, and most of the rest far off.
//   near   512 x 512 from the top, 0 far .. 1 near
// Gives { y: 0 top .. 1 bottom, far: how far away }.
export function clearing(near) {
  let best = null;
  for (let y = 0.16; y <= 0.62; y += 0.04) {
    const there = [];
    for (let j = Math.floor((y - 0.115) * 512); j < (y + 0.115) * 512; j += 4)
      for (let i = 26; i < 486; i += 4) there.push(away(near[j * 512 + i]));
    there.sort((a, b) => a - b);
    // Just in front of nearly everything here, but behind the little that stands out.
    for (const part of [0.01, 0.03, 0.06, 0.1]) {
      const far = Math.min(150, there[Math.floor(there.length * part)] * 0.95),
        hidden = there.filter((d) => d < far).length / there.length,
        score = -Math.abs(hidden - 0.02) * 12 - Math.abs(y - 0.36) * 1.2 + Math.min(far, 120) / 300;
      if (!best || score > best.score) best = { y, far, hidden, score };
    }
  }
  return best;
}
