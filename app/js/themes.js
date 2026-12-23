// A look for each kind of music: the lettering, how the cover's colours are treated, how fast things move, and which
// visuals come up most. The colours themselves always come from the cover. No DOM in here except wear().
//
//   genre    which records get it, from what Shazam and Apple call them. The first theme that matches wins
//   letters  CSS for titles: font, stretch, weight, settled (weight once the reveal is over), caps, tracking, leading
//   words    the same for lyrics: font, stretch, weight
//   colour   [r, g, b] in 0..1 to the same; applied to every colour of the palette
//   pace     how fast visuals move; 1 is normal
//   likes    how much more often a visual comes up when it changes by itself
const grey = (c) => 0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2];
const vivid = (amount) => (c) => c.map((v) => Math.max(0, Math.min(1, grey(c) + (v - grey(c)) * amount)));
const towards = (to, amount) => (c) => c.map((v, i) => v + (to[i] * Math.max(...c) - v) * amount);
const HOUSE = {
  letters: {
    font: "Archivo",
    stretch: "88%",
    weight: 900,
    settled: 600,
    caps: "none",
    tracking: "-0.03em",
    leading: 0.92,
  },
  words: { font: "Archivo", stretch: "100%", weight: 600 },
  colour: (c) => c,
  pace: 1,
  likes: {},
};

export const THEMES = [
  { ...HOUSE, id: "house", name: "House" },
  {
    ...HOUSE,
    id: "hiphop",
    name: "Hip-hop",
    genre: /hip.?hop|\brap\b|trap|grime/i,
    letters: {
      font: "Anton",
      stretch: "100%",
      weight: 400,
      settled: 400,
      caps: "uppercase",
      tracking: "-0.005em",
      leading: 1.08,
    },
    words: { font: "Archivo", stretch: "80%", weight: 800 },
    colour: vivid(1.15),
    likes: { prism: 2.2, dust: 1.6, swarm: 1.6 },
  },
  {
    ...HOUSE,
    id: "jazz",
    name: "Jazz",
    genre: /jazz|^blues$|bossa|swing|big band|easy listening|lounge|^vocal/i,
    letters: {
      font: "Fraunces",
      stretch: "100%",
      weight: 700,
      settled: 600,
      caps: "none",
      tracking: "-0.035em",
      leading: 0.96,
    },
    words: { font: "Fraunces", stretch: "100%", weight: 500 },
    colour: vivid(0.88),
    pace: 0.75,
    likes: { heritage: 2.5, liquid: 2, ink: 2, nebula: 1.4, acid: 0.25 },
  },
  {
    ...HOUSE,
    id: "soul",
    name: "Soul",
    genre: /soul|r&b|funk|motown|disco|reggae|gospel|afro/i,
    letters: {
      font: "Shrikhand",
      stretch: "100%",
      weight: 400,
      settled: 400,
      caps: "none",
      tracking: "-0.01em",
      leading: 1.06,
    },
    words: { font: "Archivo", stretch: "110%", weight: 700 },
    colour: (c) => vivid(1.1)(towards([1, 0.62, 0.28], 0.14)(c)),
    pace: 0.95,
    likes: { liquid: 2.6, ferro: 1.4, prism: 1.4 },
  },
  {
    ...HOUSE,
    id: "acoustic",
    name: "Acoustic",
    genre: /folk|singer|acoustic|classical|country|americana|orchestral|opera|piano|chamber|new age|baroque/i,
    letters: {
      font: "Newsreader",
      stretch: "100%",
      weight: 600,
      settled: 500,
      caps: "none",
      tracking: "-0.03em",
      leading: 0.98,
    },
    words: { font: "Newsreader", stretch: "100%", weight: 500 },
    colour: vivid(0.78),
    pace: 0.6,
    likes: { ink: 2.4, dust: 2, nebula: 2, heritage: 1.4, acid: 0.15, swarm: 0.6 },
  },
  {
    ...HOUSE,
    id: "electronic",
    name: "Electronic",
    genre: /electro|dance|house|techno|trance|ambient|downtempo|drum.?.?n?.?bass|dubstep|synth|idm|industrial/i,
    letters: {
      font: "Archivo",
      stretch: "125%",
      weight: 200,
      settled: 300,
      caps: "none",
      tracking: "-0.045em",
      leading: 0.96,
    },
    words: { font: "Archivo", stretch: "125%", weight: 300 },
    colour: vivid(1.3),
    pace: 1.15,
    likes: { ferro: 2.4, swarm: 2.4, prism: 1.8, acid: 1.4, heritage: 0.3 },
  },
  {
    ...HOUSE,
    id: "rock",
    name: "Rock",
    genre: /rock|metal|punk|alternative|indie|grunge|hardcore|prog/i,
    letters: {
      font: "Archivo",
      stretch: "62%",
      weight: 900,
      settled: 800,
      caps: "uppercase",
      tracking: "-0.02em",
      leading: 0.88,
    },
    words: { font: "Archivo", stretch: "72%", weight: 800 },
    pace: 1.1,
    likes: { acid: 1.8, ferro: 1.5, swarm: 1.5, liquid: 0.7 },
  },
];

const byId = (id) => THEMES.find((t) => t.id === id);
// want: a theme's id, or "auto" to go by the record.
export const themeFor = (want, genre) =>
  byId(want) || THEMES.find((t) => t.genre && t.genre.test(genre || "")) || THEMES[0];

export function treat(palette, theme) {
  if (theme.id === "house") return palette;
  const { colour } = theme;
  return { accent: colour(palette.accent), second: colour(palette.second), list: palette.list.map(colour) };
}

// Lettering has to be there before a title is measured.
export const fontsFor = ({ letters, words }) =>
  Promise.all([
    document.fonts.load(`${letters.weight} 80px ${letters.font}`),
    document.fonts.load(`${words.weight} 80px ${words.font}`),
  ]).catch(() => {});

export function wear(root, { letters, words }) {
  const values = {
    "title-font": `${letters.font}, Archivo, Arial, sans-serif`,
    "title-stretch": letters.stretch,
    "title-weight": letters.weight,
    "title-settled": letters.settled,
    "title-caps": letters.caps,
    "title-tracking": letters.tracking,
    "title-leading": letters.leading,
    "words-font": `${words.font}, Archivo, Arial, sans-serif`,
    "words-stretch": words.stretch,
    "words-weight": words.weight,
  };
  for (const [k, v] of Object.entries(values)) root.style.setProperty("--" + k, v);
}
