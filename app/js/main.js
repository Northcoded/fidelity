// The host: starts the microphone, runs one scene at a time, keeps it smooth, and handles the remote.
import { load, setOf, SETS } from "./scenes/index.js";
import { profile, quality, PI, STRONG } from "./performance.js";
import { openMic } from "./mic.js";
import { openDemo, demoNames } from "./demo.js";
import { follow, fromServer } from "./names.js";
import { playHistory } from "./play-history.js";
import { lyricsView } from "./lyrics.js";
import { menu as makeMenu } from "./menu.js";
import { director } from "./director.js";
import { HOUSE, readable } from "./palette.js";
import { loadRecords, prepare } from "./records.js";
import { invite } from "./invite.js";
import { fontsFor, themeFor, THEMES, treat, wear } from "./themes.js";

import { benchmark, sample, slowPreset } from "./benchmark.js";
import { referenceSync } from "./reference-sync.js";
import { audioFeatures, visualEnergy } from "./audio-features.js";
import { sides } from "./sides.js";
import { cardTimer, pacer, tune } from "./listening.js";
import { gentleAudio, gentleSignal, SLOW } from "./gentle.js";

const $ = (id) => document.getElementById(id);
const version = document.querySelector("meta[name=version]").content;
const params = new URLSearchParams(location.search);
const saved = {
  get: (k) => {
    try {
      return JSON.parse(localStorage["fidelity." + k]);
    } catch {
      return null;
    }
  },
  set: (k, v) => {
    try {
      localStorage["fidelity." + k] = JSON.stringify(v);
    } catch {}
  },
};

// Is this a Pi, or a computer without a graphics card? Then it gets the lighter version of everything.
const gpu = graphics();
const modest = !params.has("strong") && (params.has("pi") || /V3D|VideoCore|llvmpipe|SwiftShader|Mali/i.test(gpu));
function graphics() {
  const gl = document.createElement("canvas").getContext("webgl"),
    more = gl?.getExtension("WEBGL_debug_renderer_info"),
    name = gl ? String(gl.getParameter(more ? more.UNMASKED_RENDERER_WEBGL : gl.RENDERER)) : "";
  gl?.getExtension("WEBGL_lose_context")?.loseContext();
  return name;
}
const depth =
  !modest &&
  (await fetch("/api/depth")
    .then((r) => r.json())
    .then((d) => d.ready)
    .catch(() => false));
const scenes = [...await load(!modest, depth)];

const stats = profile(), upgrade = quality(modest ? PI : STRONG);
let lastDraw = 0, menuFrame = false, uiInteractionAt=-Infinity;
const card = cardTimer(), due = pacer(), skipped = new Set();
const timing = benchmark(saved, version), vinyl = sides(saved);
for (const [id, row] of Object.entries(timing.data.rows)) {
  if (!id.startsWith("acid:") && row?.fps < 19 && id !== "vu" && (row.height <= 360 || scenes.find(s => s.id === id)?.fixed)) skipped.add(id);
}
let sweep = null, autoTried = false;
const options = { "Motion": ["Full", "Gentle"], "Now playing": ["Automatic", "Periodic", "Always", "Minimal"], "Idle": ["Clock", "Black", "Visual"], "Reference sync": ["Off", "Named tracks", "Manual"] };
const settings = Object.fromEntries(Object.entries(options).map(([key, values]) => {
  const old = saved.get(key);
  return [key, values.includes(old) ? old : values[0]];
}));
if (!saved.get("Motion") && matchMedia("(prefers-reduced-motion: reduce)").matches) settings.Motion = "Gentle";
const gentle = () => settings.Motion === "Gentle";
$("stage").classList.toggle("gentle", gentle());
let awakeUntil = 0, idle = false, lastCover = "", minute = -1;
function rest(now, music) {
  const mode = settings.Idle;
  idle = !sweep && !music && mode !== "Visual" && now > Math.max(quietSince + 90000, awakeUntil) && !menu.open && !invitation.open;
  const panel = $("idle");
  panel.classList.toggle("on", idle);
  if (!idle) return;
  panel.classList.toggle("black", mode === "Black");
  const stamp = Math.floor(Date.now() / 60000);
  if (minute !== stamp) {
    minute = stamp;
    const date = new Date();
    panel.querySelector("time").textContent = date.toLocaleTimeString([], {hour:"2-digit", minute:"2-digit"});
  }
  const image = panel.querySelector("img");
  image.hidden = !lastCover;
  if (lastCover && image.getAttribute("src") !== lastCover) image.src = lastCover;
}

let input = null; // microphone or pretend record: { listener, name, id, list, close }
let records = [];
let live = null; // the running scene: { scene, run, canvas, height }
let wantScene = Math.max(
  0,
  scenes.findIndex((s) => s.id === (params.get("scene") || saved.get("scene") || (params.has("pi") && "feedback-afterglow"))),
);
let wantRecord = saved.get("record"); // a cover's address, "none", or null when never chosen
let details = saved.get("details") ?? false;
let wantTheme = saved.get("theme") || "auto";
let wantLyrics = saved.get("lyrics") ?? true;
let directing = saved.get("directing") ?? true; // may the visual change by itself?
let naming = { allowed: false, ready: false, problem: "" }; // may records be named? allowed is null until someone is asked
let source = null; // who answers questions about the music: the server, or the pretend record
let historyEnabled = saved.get("listening-history") === true;
let history = null;
let follower = null; // what's playing, when records are being named
let lyricsRequest = 0; // a visual change doesn't change the song or its outstanding lyrics
let named = null; // the record being played, as the scenes want it
let fps = 0,
  updateWaiting = null,
  attempt = 0;

// ---------- stage

function fit() {
  const s = Math.min(innerWidth / 1920, innerHeight / 1080);
  $("stage").style.transform =
    `translate(${(innerWidth - 1920 * s) / 2}px, ${(innerHeight - 1080 * s) / 2}px) scale(${s})`;
}
addEventListener("resize", fit);
fit();

// How many lines to draw: as many as the screen has, up to 4K. A Pi gets what each scene was made for.
function tallest(scene) {
  if (params.has("height")) return +params.get("height");
  if (modest) return Math.min(scene.height, scene.fixed ? 1080 : scene.id === "acid" ? 540 : 720);
  const lines = Math.min(innerWidth / 16, innerHeight / 9) * 9 * devicePixelRatio;
  return Math.max(720, Math.min(2160, Math.round(lines / 9) * 9));
}
// The window was made bigger or smaller, or went full screen.
addEventListener("resize", () => {
  clearTimeout(tallest.timer);
  tallest.timer = setTimeout(() => live && !changing && live.full !== tallest(live.scene) && show(), 600);
});

function screen(title, text, actions = []) {
  const root = $("screen");
  if (root.hidden) screenSince = performance.now();
  root.classList.toggle("starting", title === "Waiting for the microphone" || title === "Starting");
  root.hidden = false;
  root.innerHTML = "<h1></h1><p></p>";
  root.firstChild.textContent = title;
  root.lastChild.textContent = text;
  if (!actions.length) return root;
  const row = root.appendChild(document.createElement("div"));
  row.className = "actions";
  for (const [label, act] of actions)
    row.append(Object.assign(document.createElement("button"), { textContent: label, onclick: act }));
  row.firstChild.focus();
  return root;
}

// Nothing bright may sit still for hours on an OLED. The card and the start screen wander a little, too slowly
// to notice, and a start screen that nobody is using goes dim.
let screenSince = 0;
setInterval(() => {
  const now = performance.now(), t = now / 1000;
  $("stage").style.setProperty("--x", (40 * Math.sin(t / 47)).toFixed(1) + "px");
  $("stage").style.setProperty("--y", (26 * Math.sin(t / 61)).toFixed(1) + "px");
  $("screen").classList.toggle("resting", !$("screen").hidden && now - Math.max(screenSince, uiInteractionAt) > 120000);
}, 1000);

function tip(text, ms = 4000) {
  $("tip").textContent = text;
  $("tip").classList.add("on");
  clearTimeout(tip.timer);
  tip.timer = setTimeout(() => $("tip").classList.remove("on"), ms);
}

// ---------- records

const chosen = () => (wantRecord === "none" ? null : records.find((r) => r.cover === wantRecord) || records[0] || null);

function changeRecord(by) {
  if (!records.length)
    return tip("No covers yet. Add pictures named Artist - Album (Year).jpg to the covers folder.", 7000);
  const all = [...records, null],
    next = all[(all.indexOf(chosen()) + by + all.length) % all.length];
  wantRecord = next ? next.cover : "none";
  saved.set("record", wantRecord);
  prepare(next).then(() => next === chosen() && !follower && present());
}

// What the scenes should show now: the record that was recognised, or the one you chose if naming is off.
function current() {
  const r = follower ? named : chosen();
  if (!r?.palette) return null;
  const theme = themeFor(wantTheme, r.genre);
  if (r.theme !== theme) {
    r.own ??= r.palette;
    r.palette = treat(r.own, theme);
    r.theme = theme;
  }
  return r;
}
const theme = () => themeFor(wantTheme, current()?.genre);

function changeTheme(by) {
  const all = ["auto", ...THEMES.map((t) => t.id)];
  wantTheme = all[(all.indexOf(wantTheme) + by + all.length) % all.length];
  saved.set("theme", wantTheme);
  fontsFor(theme()).then(() => {
    dress();
    words.fit();
    if (live && !live.run.busy?.()) show();
  });
}

function updateSide() {
  if (!named || !follower?.album) return;
  const mark = vinyl.track(follower.album, follower.index, follower.position(), performance.now()/1000);
  named.side = mark ? "Side " + mark.letter + (mark.estimated ? "?" : "") : "";
}
function playhead() {
  const mark = vinyl.read(), position = follower?.position();
  if (!mark || position == null || !follower?.album) return null;
  const lengths = follower.album.tracks.slice(mark.start, mark.end).map(t => t.seconds);
  if (!lengths.length || !lengths.every(n => n > 0)) return null;
  const sum = (a,b) => a+b;
  return Math.max(0,Math.min(1,(lengths.slice(0,mark.index-mark.start).reduce(sum,0)+position)/lengths.reduce(sum,0)));
}
function markSide(by) {
  const labels = ["Clear", ..."ABCDEFGH"];
  const here = vinyl.read();
  if (!here || !named) return;
  const at = labels.indexOf(here.letter);
  vinyl.mark(labels[(at + by + labels.length) % labels.length]);
  updateSide();
  card.song(performance.now());
  dress();
  live?.run.side?.(named);
}

function dress() {
  const r = current(),
    colours = readable(r?.palette || HOUSE);
  wear($("stage"), theme());
  $("stage").style.setProperty("--accent", colours.text);
  $("stage").style.setProperty("--card", colours.panel);
  if (!r) return;
  const [picture, title, artist, year] = ["img", ".title", ".artist", ".year"].map((q) => $("card").querySelector(q));
  if (r.cover && picture.getAttribute("src") !== r.cover) picture.src = r.cover;
  picture.style.visibility = r.image ? "visible" : "hidden";
  title.textContent = r.track || r.album;
  artist.textContent = r.artist;
  year.textContent = [r.track && r.album, r.year, r.side].filter(Boolean).join(", ");
}

// A different record: let the scene reveal it, or start the scene again in its colours.
function present() {
  card.song(performance.now());
  dress();
  if (!live) return;
  if (sweep) return;
  if (live.scene !== wanted()) goTo(scenes[wantScene].id, 0.5, true);
  else if (live.run.artwork) live.run.artwork(current());
  else if (live.run.drop) input.listener.music && live.run.drop(pictured());
  else show();
}
const pictured = () => (current()?.image ? current() : null);

// ---------- naming what's playing

function startNaming() {
  lyricsRequest++;
  history?.clear();
  history = null;
  follower = null;
  named = null;
  words.set([]);
  if (!input || (!input.demo && !naming.allowed)) return;
  source = input.demo ? demoNames(input.listener, records) : fromServer(input);
  if (!input.demo) history = playHistory({save:source.listen});
  follower = follow({
    ...source,
    listener: input.listener,
    async onalbum(album, song) {
      const r = { ...album, genre: album.genre || song.genre, track: song.title, ready: undefined };
      if (r.cover) await prepare(r);
      else r.palette = HOUSE;
      await fontsFor(themeFor(wantTheme, r.genre));
      if (follower?.album !== album) return; // it changed while the picture loaded
      named = r;
      r.track = follower.song.title;
      updateSide();
      present();
      sing();
    },
    onsoon: (song) => source.lyrics(follower.album, song).catch(() => {}),
    ontrack(song) {
      if (!named) return;
      card.song(performance.now());
      named.track = song.title;
      updateSide();
      live?.run.side?.(named);
      dress();
      live?.run.track?.(song.title);
      songBegan();
      sing();
    },
  });
}

async function sing() {
  const owner = follower, song = owner.song, request = ++lyricsRequest;
  words.set([]);
  try {
    const { lines } = await source.lyrics(owner.album, song);
    if (follower === owner && request === lyricsRequest) words.set(lines);
  } catch (e) {
    console.warn("Lyrics:", e.message);
  }
}

let choosing = false;
async function changeAlbum(by, pick) {
  const { song, album } = follower;
  if (!song || choosing) return;
  choosing = true;
  try {
    const others = follower.others.length ? follower.others : await source.others(song);
    if (others.length < 2) return tip("This song isn’t on any other album I can find.");
    const next = pick
      ? others.find((o) => o.id === pick)
      : others[(others.findIndex((o) => o.id === album.id) + by + others.length) % others.length];
    if (!next) return;
    const right = await source.correct(song, album.id, next);
    if (follower?.album !== album || follower.song !== song) return;
    follower.correct(right, others);
    const r = { ...right, genre: right.genre || follower.song.genre, track: follower.song.title };
    if (r.cover) await prepare(r);
    else r.palette = HOUSE;
    await fontsFor(themeFor(wantTheme, r.genre));
    if (follower?.album !== right) return;
    named = r;
    r.track = follower.song.title;
    updateSide();
    present();
    sing();
  } catch (e) {
    tip("Couldn’t change the album: " + e.message);
  } finally {
    choosing = false;
    menu.draw();
  }
}

async function askNaming(allowed) {
  $("tip").classList.remove("on");
  naming = await (await fetch("/api/names", { method: "POST", body: JSON.stringify({ allowed }) })).json();
  startNaming();
  if (live) present();
  tip(
    allowed
      ? "Fidelity will name your records. The first time, it needs a minute to get ready."
      : "Records won’t be named. You can change this in the menu.",
    6000,
  );
}

const words = lyricsView($("lyrics"));

// ---------- scenes

function stopScene() {
  $("stage").classList.remove("deck");
  $("idle").classList.remove("on");
  idle = false;
  const old = live;
  live = null;
  try { old?.run?.dispose?.(); } catch (error) { console.warn("Scene cleanup", error); }
  $("scene").replaceChildren();
}

// How far a scene had to come down on this hardware. A new version may be faster, so it gets a fresh try.
const lowered = (scene) => {
  const was = saved.get("height." + (scene.engine || scene.id));
  return was?.version === version ? was.height : 0;
};

// A scene made from the cover can't start without one. Until the record has a name, the Record scene stands in.
function wanted() {
  const scene = scenes[wantScene];
  if (!scene.needs?.cover || pictured() || (live && live.scene.engine === scene.engine)) return scene;
  return scenes.find((s) => s.id === "record");
}

// needle: the record has just started, so the scene may make an entrance
function recoverScene(scene, error) {
  console.warn(scene.name, error);
  if(live?.scene===scene&&live.run.retryMain?.()) {
    tip("Dedicated renderer unavailable · Using main thread",3500);
    return show();
  }
  if (live?.scene === scene) live.run.fault?.(error);
  skipped.add(scene.id);
  const safe = (scene.id === "projectm" ? ["vu", "turntable"] : ["turntable", "vu"]).map(id => scenes.find(s => s.id === id))
    .find(s => s && !skipped.has(s.id));
  if (!safe) {
    resetSession();
    stopScene();
    screen("Visual unavailable", "Choose another visual or restart listening.", [["Start screen", home]]);
    return;
  }
  clearTimeout(changing);
  changing = null;
  $("scene").style.opacity = 1;
  sweep = null;
  wantScene = scenes.indexOf(safe);
  crew().hold();
  tip(scene.name + " unavailable · Switched to " + safe.name, 6000);
  show();
  menu.draw();
}

function show(needle = false) {
  const scene = wanted(),
    music = input.listener.music,
    record = current();
  dress(); // titles are measured, so the lettering comes first
  const full = tallest(scene),
    height = scene.fixed ? full : Math.min(full, lowered(scene) || full);
  stopScene();
  const canvas = Object.assign(document.createElement("canvas"), {
    className: "fill",
    height,
    width: (height * 16) / 9,
  });
  $("scene").append(canvas);
  let run;
  try {
    run = scene.create({
      stage: $("scene"),
      canvas,
      signal: gentle() ? gentleSignal(input.listener) : input.listener,
      audio: gentle() && input.audio ? gentleAudio(input.audio) : input.audio,
      timing,
      playhead,
      palette: record?.palette || HOUSE,
      record,
      saved,
      refresh:()=>show(),
      kiosk: params.has("pi") && ["localhost", "127.0.0.1"].includes(location.hostname),
      rich: !modest,
      pace: theme().pace,
    });
  } catch (e) {
    return recoverScene(scene,e);
  }
  canvas.addEventListener("webglcontextlost", () => {
    if (live?.canvas === canvas) recoverScene(live.scene, Error("Graphics context lost"));
  }, {once:true});
  lastDraw = 0;
  live = { scene, run, canvas, height, full, slow: 0, warm: 3, sample: sample() };
  frames = 0;
  since = performance.now();
  $("stage").classList.toggle("deck", scene.id === "turntable");
  $("stage").classList.toggle("bare", Boolean(scene.needs?.cover));
  try { if (music) needle ? run.drop?.(pictured()) : run.settle?.(pictured()); }
  catch (error) { return recoverScene(scene, error); }
}

// Each set of visuals has a director of its own, who only knows that set.
const sets = Object.fromEntries(Object.keys(SETS).map((set) => [set, scenes.filter((s) => setOf(s) === set)]));
const crews = {
  originals: director(sets.originals),
  projectm: director(sets.projectm, undefined, undefined, {first:"projectm"}),
  feedback: director(sets.feedback, undefined, undefined,
    { first:"feedback-afterglow", stay:16, least:24, anytime:true }),
  living: director(sets.living, undefined, undefined, { first: "living-build", stay: 40, least: 50, anytime: true }),
};
const here = () => setOf(scenes[wantScene]);
const crew = () => crews[here()];
const songBegan = () => Object.values(crews).forEach((c) => c.song());

// Down, change, and up again: two visuals at once would be too much for a Pi.
let changing = null;
function goTo(id, seconds, needle = false) {
  wantScene = scenes.findIndex((s) => s.id === id);
  crew().changed(id);
  const scene = scenes[wantScene];
  // The same engine, already running: it turns into the next one.
  if (scene.engine && live?.scene.engine === scene.engine && !changing) {
    live.scene = scene;
    if (needle && pictured() && live.run.drop) return live.run.drop(pictured());
    live.sample = sample(); live.warm = 2; live.slow = 0;
    return live.run.become(scene.shape);
  }
  clearTimeout(changing);
  $("scene").style.transition = `opacity ${seconds}s`;
  $("scene").style.opacity = 0;
  changing = setTimeout(() => {
    changing = null;
    if (live) {
      show(needle);
      menu.draw();
      publishStage();
    }
    $("scene").style.opacity = 1;
  }, seconds * 1000);
}

// Use the real renderer in the kiosk. Leave the saved selection and director alone.
function startSweep(manual) {
  if (sweep) return endSweep(false);
  if (!live || changing || asking()) return;
  menu.hide();
  autoTried = true;
  const queue = [...sets.originals, ...sets.feedback].filter(s => (manual || !s.experimental) && (manual || !timing.data.rows[s.id])).map(s => s.id);
  if (!queue.length) return timing.done();
  if (manual) {
    timing.reset();
    skipped.clear();
    for (const id of queue) saved.set("height." + (scenes.find(s=>s.id===id)?.engine || id), null);
  }
  sweep = { queue, count: queue.length, previous: scenes[wantScene].id, manual };
  nextSample();
}
function nextSample() {
  const id = sweep.queue.shift();
  if (!id) return endSweep(true);
  wantScene = scenes.findIndex(s => s.id === id);
  if (wantScene < 0) return nextSample();
  show();
  if (!sweep || !live) return;
  tip(`Testing ${sweep.count - sweep.queue.length}/${sweep.count} · ${live.scene.name} · Back to stop`, 30000);
}
function endSweep(complete) {
  const {previous} = sweep;
  sweep = null;
  if (complete) timing.done();
  wantScene = Math.max(0, scenes.findIndex(s => s.id === previous));
  if (live) show();
  tip(complete ? "Visual test complete · Results in the phone remote" : "Visual test stopped");
}
function measure() {
  if (!modest || document.hidden || changing || menu.open || idle || live.run.busy?.()) return;
  const preset = live.run.presetKey?.();
  if (preset !== live.samplePreset) {
    live.samplePreset = preset;
    live.presetSample = sample();
  }
  const presetMeasured = preset ? live.presetSample(fps) : null;
  if(presetMeasured != null) timing.record(preset,presetMeasured,live.height,input.listener.music);
  const measured = live.sample(fps);
  const {scene, height} = live;
  if (!sweep && scene.id !== "projectm" && preset && presetMeasured != null && slowPreset(timing.data.rows[preset])) {
    if (!live.run.skipSlow?.()) return recoverScene(scene, Error("No suitable presets"));
    live.sample = sample();
    live.warm = 2;
    live.slow = 0;
    return;
  }
  if (measured == null) return;
  timing.record(scene.id, measured, height, input.listener.music);
  if (measured >= 25 && input.listener.music) skipped.delete(scene.id);
  if (!sweep) return;
  if (measured < 25 && !scene.fixed && height > 360) {
    saved.set("height." + (scene.engine || scene.id), {version, height:tune(height,measured,true)});
    show();
    return;
  }
  if (measured < 19 && scene.id !== "vu") skipped.add(scene.id);
  nextSample();
}
function direct() {
  const l = input.listener;
  if (sweep || !directing || changing || menu.open || !l.music) return;
  const quiet = l.env(0).pad < 0.25;
  const to = crew().tick({
    current: scenes[wantScene].id,
    energy: Math.min(gentle() ? 0.35 : 1, input.audio ? visualEnergy(input.audio.current) : l.energy),
    likes: gentle() ? { ...theme().likes, acid: 0 } : theme().likes, // nobody can say how wild its next preset is
    quiet,
    busy: live.scene !== scenes[wantScene] || live.run.busy?.(),
    moment: gentle() ? undefined : live.run.moment?.(),
    event: gentle() ? undefined : input.audio?.current.structure?.event,
  });
  if (to) {
    const next = skipped.has(to) ? (skipped.has("vu") || live.scene.id === "vu" ? live.scene.id : "vu") : to;
    if (next !== live.scene.id) goTo(next, 0.9);
  }
}

function changeScene(by) {
  if (here()==="projectm") return live?.run.nextPreset?.(by);
  const list = sets[here()];
  choose(list[(list.indexOf(scenes[wantScene]) + by + list.length) % list.length].id);
}
function changeSet(by) {
  const all = Object.keys(SETS).filter((s) => sets[s].length),
    to = all[(all.indexOf(here()) + by + all.length) % all.length];
  if (to === here()) return;
  saved.set("last." + here(), scenes[wantScene].id);
  const last = saved.get("last." + to);
  goTo((sets[to].find((s) => s.id === last) || sets[to][0]).id, modest ? 0.1 : 0.4);
  saved.set("scene", scenes[wantScene].id);
  tip(SETS[to], 1800);
}
function choose(id) {
  goTo(id, modest ? 0.08 : 0.25);
  crew().hold();
  saved.set("scene", scenes[wantScene].id);
  tip(scenes[wantScene].name, 1800);
}

// Draw fewer pixels when the hardware can't keep up. The page around the visual stays sharp.
function keepSmooth() {
  if (live.scene.fixed || document.hidden || changing || idle || menu.open || invitation.open || live.run.busy?.()) {
    live.slow = 0;
    return;
  }
  if (live.warm-- > 0) return;
  live.slow = fps < (modest ? 25 : 42) ? live.slow + 1 : 0;
  const key = live.scene.engine || live.scene.id;
  const higher = !params.has("height")
    ? upgrade(key,live.height,live.full,fps,performance.now(),input.listener.music) : live.height;
  if (higher === live.height && live.slow < (modest ? 3 : 6)) return;
  const height = higher > live.height ? higher : tune(live.height, fps, modest);
  if (height === live.height) {
    if (modest && fps < 19 && live.slow >= 5 && live.scene.id !== "vu" && live.scene.id !== "projectm" && !crew().held && directing) {
      skipped.add(live.scene.id);
      goTo("vu", 0.4);
    }
    return;
  }
  saved.set("height." + key, height === live.full ? null : { version, height });
  // On a computer, one that would have to start again to get sharper waits until it next comes up.
  if (height > live.height && !live.scene.resizes && !modest) return;
  if (live.scene.resizes) {
    Object.assign(live, { height, slow: 0, warm: 3, sample: sample() });
    if(live.scene.id==="projectm"&&live.run.resize)live.run.resize(Math.round(height*16/9),height);
    else {live.canvas.height=height;live.canvas.width=height*16/9;}
  } else show();
}

let wasMusic = false,
  last = 0,
  frames = 0,
  since = 0,
  quietSince = 0,
  gaps = 0;
function frame(now) {
  requestAnimationFrame(frame);
  if (!live) return void (last = 0);
  if (!due(now, modest ? 30 : 0)) return;
  if (!last) { since = now; frames = 0; }
  if (idle && !input.listener.music && now > awakeUntil && !menu.open && !invitation.open && now - last < 250) return;
  const dt = last ? Math.min(.1, (now - last) / 1000) : 0,
    { listener } = input;
  last = now;
  if (sweep && !sweep.manual && listener.music) endSweep(false);
  if (!live) return;
  if (modest && !autoTried && !timing.data.complete && !input.demo && !listener.music &&
      now - quietSince > 25000 && now - quietSince < 35000 && !document.hidden &&
      settings.Idle === "Clock" && !menu.open && !invitation.open && !changing && now > awakeUntil)
    startSweep(false);
  if (!live) return;
  if (listener.music !== wasMusic) {
    wasMusic = listener.music;
    live.sample = sample();
    if (wasMusic) {
      card.song(now);
      $("tip").classList.remove("on");
      named = null;
      dress();
      const opening = crew().side();
      const first = opening === "record" && saved.get("scene") === "turntable" ? "turntable" : opening;
      if (!sweep && directing && scenes[wantScene].id !== first) goTo(first, 0.5, true);
      else live.run.drop?.(pictured());
      if (naming.allowed == null && !input.demo)
        tip("Name your records? Short clips go to Shazam and are never kept.  OK: yes   Back: no", 1e9);
    } else {
      const position = follower?.position(), length = follower?.song?.seconds;
      vinyl.stop(length && position != null ? length-position : null, now/1000);
      quietSince = now;
      live.run.end?.();
      words.set([]);
    }
  }
  follower?.tick();
  history?.tick({now:now/1000, verified:follower?.verified, album:follower?.album,
    audible:listener.music && listener.db>=listener.floor+6, enabled:historyEnabled && !!follower && !!naming.allowed && !input.demo});
  const prediction = input.sync?.update(settings["Reference sync"], follower?.verified?.song, follower?.position(), now/1000);
  if (!idle || listener.music || now <= awakeUntil) input.audio?.update(now / 1000, dt, prediction);
  // Without names, the pause between songs is the clue.
  if (listener.gaps !== gaps) {
    gaps = listener.gaps;
    if (!follower) card.song(now);
    songBegan();
  }
  if (listener.music && named?.image) lastCover = named.cover;
  else if (listener.music && !follower && chosen()?.image) lastCover = chosen().cover;
  const asleep = idle;
  rest(now, listener.music);
  if (idle) {
    if (updateWaiting) location.reload();
    return;
  }
  if (asleep) { lastDraw = 0; since = now; frames = 0; live.warm = 2; live.run.resume?.(); }
  direct();
  // A scene may show the line itself, and one that only sometimes does says when.
  const itself = live.run.lyric && (live.run.sings?.() ?? true),
    line = words.show(follower?.position() ?? null, wantLyrics && !itself && !live.run.busy?.());
  live.run.lyric?.(wantLyrics ? line : "");
  const visible = card.visible(now, settings["Now playing"]);
  $("card").classList.toggle(
    "on",
    Boolean(visible && current() && listener.music && (live.scene.card || (live.run.drop && !pictured()))),
  );
  if (live.scene.available && !live.scene.available()) {
    disableGPU("WebGPU device lost");
    return;
  }
  // Keep the normal frame cadence. Exclude overlays from quality decisions.
  const navigating = menu.open || invitation.open;
  if (navigating !== menuFrame) {
    menuFrame = navigating;
    frames = 0; since = now; lastDraw = 0;
    live.sample = sample(); live.presetSample = sample();
    live.measuredAt = 0; live.warm=3;
  }
  // Worker projectM owns its own GL context; the other renderers release
  // frame slots while the menu is visible or a control is being painted.
  // A computer with a graphics card has plenty for both.
  live.run.priority?.(navigating && modest);
  if(navigating&&modest&&!live.run.priority && (now-uiInteractionAt<100 || (lastDraw&&now-lastDraw<65)))return;
  if (lastDraw && !navigating && !changing && !document.hidden) stats.frame(now-lastDraw);
  const elapsed = lastDraw ? Math.min(.2,(now-lastDraw)/1000) : dt;
  lastDraw = now;
  // projectM runs on its own clock, and only needs ours to know when to change preset.
  const slower = gentle() && live.scene.id !== "projectm" ? SLOW : 1;
  live.clock = (live.clock ?? now / 1000) + elapsed * slower;
  try { live.run.frame(slower < 1 ? live.clock : now / 1000, elapsed * slower, visible); }
  catch (error) {
    if (live.scene.experimental) disableGPU("WebGPU error");
    else recoverScene(live.scene, error);
    return;
  }
  if (!window.booted) ((window.booted = true), beat());

  frames++;
  if (now - since < 1000) return;
  fps = live.run.renderFps?.() ?? (1000 * frames) / (now - since);
  if (navigating) {
    frames=0; since=now;
    return;
  }
  live.measuredAt = now;
  live.measuredHeight = live.height;
  [frames, since] = [0, now];
  const measured = live;
  try { measure(); }
  catch (error) { return recoverScene(measured.scene, error); }
  if (!sweep && live === measured) keepSmooth();
  drawDetails();
  menu.draw();
  // A new version waits for the side to end.
  if (updateWaiting && !listener.music && now - quietSince > 1500) location.reload();
}
requestAnimationFrame(frame);

function drawDetails() {
  $("details").hidden = !details || !live;
  if ($("details").hidden) return;
  const l = input.listener;
  $("details").innerHTML = "<b></b><span></span>";
  $("details").firstChild.textContent = !l.music ? "Quiet" : l.bpm ? Math.round(l.bpm) + " BPM" : "Music";
  $("details").lastChild.textContent = [
    input.name,
    `Sound ${l.db.toFixed(0)} dB, room ${l.floor.toFixed(0)} dB`,
    `${fps.toFixed(0)} fps, ${live.height}p`,
    input.health,
    input.audio?.current.structure?.bar ? "Bar " + input.audio.current.structure.bar : "",
    follower?.state,
    input.sync && settings["Reference sync"] !== "Off" && "Reference: " + input.sync.status,
    follower?.album && follower.took && `Named in ${follower.took.toFixed(0)} s`,
    version.slice(0, 12),
  ]
    .filter(Boolean)
    .join("\n");
}

// ---------- listening

const PROBLEMS = {
  NotAllowedError: "The browser wasn’t allowed to use the microphone. Allow it for this page, then try again.",
  NotFoundError: "No microphone found. Plug it in, wait a few seconds and try again.",
  NotReadableError: "Another program is using the microphone. Close it and try again.",
  Insecure: "Browsers only allow the microphone on localhost or https.",
  Lost: "The microphone was unplugged. Plug it back in and it will start again by itself.",
};

let calibrationTimer;
function resetSession() {
  clearInterval(calibrationTimer);
  clearTimeout(changing);
  changing = null;
  sweep = null;
  $("scene").style.opacity = 1;
  history?.clear();
  history = null;
}
function home() {
  resetSession();
  attempt++;
  stopScene();
  menu.hide();
  follower = null;
  input?.sync?.close();
  input?.close();
  input = null;
  drawDetails();
  screen(
    "Fidelity",
    "Put the microphone near a speaker. The first time, lift the needle so Fidelity can learn how quiet the room is.",
    [
      ["Start listening", () => listen()],
      ["Learn the room again", () => listen({ learn: true })],
      ["Try it with a pretend record", () => listen({ demo: true })],
    ],
  );
}

async function listen({ demo = false, learn = false, mic = saved.get("mic") } = {}) {
  resetSession();
  const mine = ++attempt;
  window.waiting = true;
  stopScene();
  menu.hide();
  follower = null;
  input?.sync?.close();
  input?.close();
  input = null;
  screen(demo ? "Starting" : "Waiting for the microphone", demo ? "" : "If the browser asks, choose Allow.");
  let opened;
  try {
    opened = demo ? openDemo() : await openMic(mic);
  } catch (e) {
    if (mine !== attempt) return;
    if (e.name === "NeedsKey")
      return screen("Ready to listen", "Press OK to start.", [["Start listening", () => listen({ learn, mic })]]);
    if (e.name === "Error") reportFailure(e); // a missing microphone is not a broken version
    return trouble(e);
  }
  if (mine !== attempt) return opened.close();
  input = opened;
  input.onlost = () => { if (input === opened) trouble({ name: "Lost" }); };
  if (demo) return begin();

  saved.set("mic", input.id);
  const known = saved.get("room." + input.id);
  if (known && !learn) return (input.listener.room(known), begin());

  const others = input.list.filter((d) => d.deviceId !== input.id);
  const root = screen(
    "Quiet for a moment",
    `Learning the sound of the room with ${input.name}.`,
    others.length
      ? [
          [
            "Use a different microphone",
            () => {
              const i = input.list.findIndex((d) => d.deviceId === input.id);
              listen({ learn, mic: input.list[(i + 1) % input.list.length].deviceId });
            },
          ],
        ]
      : [],
  );
  root.children[1].insertAdjacentHTML("afterend", '<div class="progress"><i></i></div>');
  const l = input.listener;
  const bar = calibrationTimer = setInterval(
    () => (root.querySelector(".progress i") || {}).style?.setProperty("transform", `scaleX(${l.calibrating()})`),
    50,
  );
  l.calibrate(4, (floor) => {
    clearInterval(bar);
    if (mine !== attempt) return;
    if (floor > -40) tip("This room is quite loud, so quiet records may be missed.", 8000);
    else saved.set("room." + input.id, l.room());
    begin();
  });
}

function begin() {
  quietSince = performance.now();
  $("screen").hidden = true;
  wasMusic = false;
  gaps = input.listener.gaps;
  input.audio = audioFeatures(input.listener);
  if (!input.demo) input.sync = referenceSync(input.listener);
  startNaming();
  show();
  if (!input.listener.music) tip(input.demo ? "Pretend record. It starts in a moment." : "Drop the needle.", 6000);
}

let reconnect;
function retryMic(delay) {
  clearTimeout(reconnect);
  const generation = attempt;
  reconnect = setTimeout(() => {
    if (generation === attempt && !input && !$("screen").hidden) listen();
  }, delay);
}
function trouble(e) {
  resetSession();
  stopScene();
  menu.hide();
  follower = null;
  input?.sync?.close();
  input?.close();
  input = null;
  if (/^(Lost|NotFoundError|NotReadableError)$/.test(e.name)) retryMic(12000);
  window.booted = true; // the app itself is fine
  beat();
  screen("Can’t hear the room", PROBLEMS[e.name] || `The microphone didn’t start: ${e.message || e.name}`, [
    ["Try again", () => listen()],
    ["Back", home],
  ]);
}
// Plugging a microphone back in is enough; nobody should need a keyboard for that.
navigator.mediaDevices?.addEventListener("devicechange", () => {
  if (!input && !$("screen").hidden && $("screen").textContent.startsWith("Can’t hear")) retryMic(1500);
});

// ---------- the remote: a TV's own, a USB one, or a keyboard

const onOff = (v) => (v ? "On" : "Off");
let gpuState="Off", gpuScene=null, gpuEpoch=0;
function disableGPU(reason="Off") {
  gpuEpoch++;
  const was = gpuScene;
  gpuState=reason;
  if (!was) return;
  const chosen = scenes[wantScene];
  // Stop the active renderer before releasing its device.
  if (live?.scene===was || chosen===was) {
    clearTimeout(changing); changing=null;
    $("scene").style.opacity=1;
    wantScene=scenes.findIndex(s=>s.id==="record");
    if(live)show();
    saved.set("scene","record");
  }
  for(const list of [scenes,sets.originals]) {
    const i=list.indexOf(was);
    if(i>=0)list.splice(i,1);
  }
  if(chosen!==was && chosen)wantScene=scenes.indexOf(chosen);
  was.close();
  gpuScene=null;
  menu.draw();
}
async function toggleGPU() {
  if(gpuState==="Checking" || gpuScene) return disableGPU();
  const mine=++gpuEpoch;
  gpuState="Checking";
  menu.draw();
  let scene;
  try {scene=await (await import("./scenes/webgpu.js")).webgpuScene();}
  catch {}
  if(mine!==gpuEpoch){scene?.close();return;}
  if(!scene){gpuState="Unavailable";tip("WebGPU is unavailable on this device",3500);menu.draw();return;}
  gpuScene=scene; gpuState="Available";
  scenes.push(scene); sets.originals.push(scene);
  tip("Interference is available in Originals",3500);
  menu.draw();
}

function toggleLyrics() {
  saved.set("lyrics", (wantLyrics = !wantLyrics));
}
const groups = {
  "Now playing": ["Now playing", "Lyrics", "Album", "Record", "Side starts here"],
  Listening: ["Reconnect microphone", "Name my records", "Listening history", "Reference sync"],
  System: ["Idle", "Phone remote", "Details", "Test visuals", "GPU lab", "Start screen"],
};
const menu = makeMenu($("menu"), () => [
  ...(sets.living.length || sets.feedback.length ? [{ name: "Set", value: SETS[here()], change: changeSet }] : []),
  ...(here()==="projectm" ? [] : [{ name: "Visual", value: scenes[wantScene].name, change: changeScene }]),
  { name: "GPU lab", value: gpuState, change: toggleGPU },
  ...(live?.scene === scenes[wantScene] ? live.run.options?.() || [] : []),
  ...(modest ? [{ name: "Test visuals", value: sweep ? "Stop" : "Run", change: () => startSweep(true) }] : []),
  ...(named && vinyl.read() ? [{ name: "Side starts here", value: named.side, change: markSide }] : []),
  ...Object.entries(options).map(([name, values]) => ({
    name, value: settings[name], change(by) {
      settings[name] = values[(values.indexOf(settings[name]) + by + values.length) % values.length];
      saved.set(name, settings[name]);
      if (name === "Now playing") card.song(performance.now());
      if (name === "Motion") {
        $("stage").classList.toggle("gentle", gentle());
        if (live && !changing) show();
      }
      if (name === "Reference sync") {
        input?.sync?.close();
        if (input?.sync && settings[name] !== "Off") tip("Reference: " + settings[name], 2500);
      }
    },
  })),
  { name: "Lyrics", value: onOff(wantLyrics), on: wantLyrics, change: toggleLyrics },
  ...(here()==="projectm" ? [] : [{
    name: "Change by itself",
    on: directing,
    value: directing && crew().held ? "From the next side" : onOff(directing),
    change: () => saved.set("directing", (directing = !directing)),
  }]),
  { name: "Theme", value: wantTheme === "auto" ? `Auto (${theme().name})` : theme().name, change: changeTheme },
  follower
    ? {
        name: "Album",
        value: choosing
          ? "Changing"
          : follower.album?.album || (input.listener.music ? "Finding out" : "Nothing playing"),
        change: changeAlbum,
      }
    : { name: "Record", value: chosen() ? chosen().album : "None", change: changeRecord },
  {
    name: "Name my records",
    value: onOff(naming.allowed),
    on: !!naming.allowed,
    change: () => askNaming(!naming.allowed),
  },
  {
    name: "Listening history",
    value: onOff(historyEnabled),
    on: historyEnabled,
    change: () => { saved.set("listening-history", (historyEnabled=!historyEnabled)); if(!historyEnabled) history?.clear(); },
  },
  {
    name: "Details",
    value: onOff(details),
    on: details,
    change: () => (saved.set("details", (details = !details)), drawDetails()),
  },
  ...(input && !input.demo ? [{name:"Reconnect microphone", change:()=>listen()}] : []),
  { name: "Phone remote", change: () => (menu.hide(), invitation.show()) },
  { name: "Start screen", change: home },
].map(row => ({...row, group:Object.keys(groups).find(key => groups[key].includes(row.name)) || "Visuals"})), {
  caption: () => scenes[wantScene].name + (input?.listener.music ? "  ·  Listening" : "  ·  Quiet"),
  onerror: error => tip("Couldn’t change setting · " + error.message),
});

setInterval(()=>{
  if(menu.open){menu.draw();drawDetails();}
},250);

function press(key) {
  uiInteractionAt=performance.now();
  if (sweep) return endSweep(false);
  awakeUntil = performance.now() + 15000;
  if (!$("screen").hidden) {
    const buttons = [...$("screen").querySelectorAll("button")],
      by = { left: -1, up: -1, right: 1, down: 1 }[key];
    if (by && buttons.length)
      buttons[(buttons.indexOf(document.activeElement) + by + buttons.length) % buttons.length].focus();
    else if (key === "ok") (buttons.includes(document.activeElement) ? document.activeElement : buttons[0])?.click();
    else if (key === "back") home();
    return;
  }
  if (invitation.open) return invitation.hide();
  if (menu.open && key !== "info" && key !== "lyrics") return menu.key(key);
  if (asking() && (key === "ok" || key === "back")) return askNaming(key === "ok");
  if (key === "ok" && current() && input?.listener.music && !card.visible(performance.now(), settings["Now playing"])) {
    card.recall(performance.now());
    return;
  }
  if (key === "left" || key === "right") changeScene(key === "right" ? 1 : -1);
  else if (key === "lyrics") (toggleLyrics(), tip(`Lyrics ${onOff(wantLyrics).toLowerCase()}`, 1500));
  else if (key === "info") ((details = !details), saved.set("details", details), drawDetails());
  else if (key !== "back") menu.show();
}

const KEYS = {
  ArrowUp: "up",
  ArrowDown: "down",
  ArrowLeft: "left",
  ArrowRight: "right",
  Enter: "ok",
  Escape: "back",
  Backspace: "back",
  BrowserBack: "back",
  GoBack: "back",
  ContextMenu: "menu",
  m: "menu",
  i: "info",
  l: "lyrics",
  Subtitle: "lyrics",
  ColorF3Blue: "lyrics",
};
addEventListener("keydown", (e) => {
  if (e.repeat && ["ok","menu","back"].includes(KEYS[e.key])) return e.preventDefault();
  if (!KEYS[e.key] || e.ctrlKey || e.altKey || e.metaKey) return;
  e.preventDefault();
  const received=performance.now();
  press(KEYS[e.key]);
  requestAnimationFrame(()=>stats.remote(performance.now()-received));
  publishStage();
});

// ---------- the server: new versions, new covers, and "still alive"

function beat() {
  const l = input?.listener;
  const body = {
    version,
    kiosk: params.has("pi"),
    frame_age: live && !idle && !menu.open && !invitation.open && !document.hidden && lastDraw ? Math.round(performance.now()-lastDraw) : undefined,
    projectm: live?.run.diagnostics?.(),
    menu_open: menu.open || invitation.open,
    ok: true,
    idle,
    ...stats.report(), gpu, display: innerWidth+"×"+innerHeight+" @"+devicePixelRatio,
    capture: input?.capture, mic_health: input?.health,
    timings: modest ? timing.data.rows : undefined,
    fps: idle ? 0 : Math.round(fps),
    target_fps: modest ? 30 : 60,
    render_sample: Boolean(live && live.measuredAt && performance.now() - live.measuredAt < 2000 &&
      live.measuredHeight === live.height && !idle && !sweep && !changing && !document.hidden &&
      !menu.open && !input?.demo && !live.run.busy?.()),
    scene: live?.scene.id,
    height: live?.height,
    mic: input?.name,
    music: l?.music,
    bpm: l && Math.round(l.bpm),
    sound: l && Math.round(l.db),
    room: l && Math.round(l.floor),
    song: follower?.song && follower.state + (follower.album ? ` (${follower.album.album})` : ""),
    recognition_error: follower?.problem || undefined,
    names: follower?.state || (naming.allowed ? naming.problem : "") || (naming.allowed ? "" : "not naming records"),
    waiting: updateWaiting,
  };
  fetch("/api/heartbeat", { method: "POST", body: JSON.stringify(body) }).catch(() => {});
}
setInterval(() => window.booted && beat(), 10000);

const events = new EventSource("/api/events");
events.addEventListener("version", (e) => {
  const next = JSON.parse(e.data);
  if (next.version === version) return void (updateWaiting = null);
  if (next.now || !live) location.reload();
  else ((updateWaiting = next.version), beat());
});
events.addEventListener("records", async () => {
  records = await loadRecords();
  prepare(chosen());
});
events.addEventListener("names", async () => {
  const before = naming;
  await loadNaming();
  if (input && before.allowed !== naming.allowed) startNaming();
  if (naming.problem && naming.problem !== before.problem) tip(naming.problem, 10000);
  if (naming.ready && !before.ready) follower?.retry();
});
// Buttons on the TV's own remote arrive through the server.
let lastKey = -Infinity;
events.addEventListener("key", (e) => {
  if (e.data === "ok" && performance.now() - lastKey < 400) return; // held down
  lastKey = e.data === "ok" ? performance.now() : -Infinity;
  const received = performance.now();
  press(e.data);
  if (e.data !== "up" && e.data !== "down") publishStage();
  requestAnimationFrame(()=>stats.remote(performance.now()-received));
});

// ---------- phones

const invitation = invite($("invite"));
let albums = null; // the records this song is on, when a phone has asked

const asking = () => naming.allowed == null && Boolean(input?.listener.music) && !input.demo;
const NOT_ON_PHONES = ["Visual", "Album", "Phone remote", "Start screen"];

function whatIsOn() {
  const look = (name) => $("stage").style.getPropertyValue(name).trim();
  const r = live && current();
  const song = follower?.song, album = follower?.album, next = follower?.nextSong;
  // A library might still be loading the artwork; the recognition result is already known.
  const playing = input?.listener.music && song && album ? {
    title: song.title, artist: song.artist, album: album.album, year: album.year, cover: album.cover,
    album_id: album.id, recording_id: song.provider_id ?? null,
    started_at: song.began == null ? null : Math.round(performance.timeOrigin + song.began * 1000) / 1000,
    duration: song.seconds || null, verified: Boolean(follower.verified), side: named?.side || "",
    album_matches: follower.sequenceMatches,
    next: next ? {title: next.title, artist: next.artist || song.artist, duration: next.seconds || null} : null,
  } : null;
  return {
    accent: look("--accent"),
    card: look("--card"),
    screen: $("screen").hidden
      ? null
      : {
          title: $("screen").querySelector("h1")?.textContent,
          text: $("screen").querySelector("p")?.textContent,
          actions: [...$("screen").querySelectorAll("button")].map((b) => b.textContent),
        },
    asking: Boolean(live) && asking(),
    music: Boolean(input?.listener.music),
    record: playing ? {title: playing.title, artist: playing.artist, album: playing.album, year: playing.year, cover: playing.cover}
      : r && { title: r.track || r.album, artist: r.artist, album: r.album, year: r.year, cover: r.cover },
    now_playing: playing,
    timings: modest ? timing.data.rows : undefined,
    diagnostics: live && ((idle ? "Idle" : Math.round(fps) + " fps · " + live.height + "p") +
      (input.sync && settings["Reference sync"] !== "Off" ? " · " + input.sync.status : "")),
    visual: scenes[wantScene].id,
    visuals: sets[here()].map(({ id, name }) => ({ id, name })),
    rows: live
      ? menu
          .rows()
          .filter((row) => !NOT_ON_PHONES.includes(row.name))
          .map(({ name, value, on }) => ({ name, value, on }))
      : [],
    named: Boolean(live && follower?.album),
    albums: albums && follower?.song === albums.song ? { here: follower.album.id, list: albums.list } : null,
  };
}
let told = "",
  toldAt = 0, telling = false, pending = false;
function publishStage() {
  if (telling) { pending=true; return; }
  const now = JSON.stringify(whatIsOn());
  if (now === told && performance.now() - toldAt < 10000) return;
  [told, toldAt] = [now, performance.now()];
  telling = true;
  fetch("/api/stage", { method: "POST", body: now, signal: AbortSignal.timeout(4000) })
    .then(reply => { if (!reply.ok) told = ""; })
    .catch(() => (told = "")).finally(() => {
      telling=false;
      if (pending) { pending=false; publishStage(); }
    });
}
setInterval(publishStage, 500);

const BUTTONS = {
  hello() {
    if (!invitation.open) return;
    invitation.hide();
    tip("Phone connected.");
  },
  key: ({ key }) => Object.values(KEYS).includes(key) && press(key),
  scene({ id }) {
    if (!live || !scenes.some((s) => s.id === id)) return;
    awakeUntil = performance.now() + 15000;
    if (sweep) endSweep(false);
    choose(id);
  },
  row({ name, by }) {
    if (sweep && name !== "Test visuals") endSweep(false);
    awakeUntil = performance.now() + 15000;
    if (!live || NOT_ON_PHONES.includes(name)) return;
    menu
      .rows()
      .find((r) => r.name === name)
      ?.change(by < 0 ? -1 : 1);
    menu.draw();
  },
  action: ({ at }) => $("screen").hidden || $("screen").querySelectorAll("button")[at]?.click(),
  names: ({ allowed }) => asking() && askNaming(Boolean(allowed)),
  async albums() {
    const song = follower?.song;
    if (!song) return;
    try {
      const list = follower.others.length ? follower.others : await source.others(song);
      albums = { song, list: list.map(({ id, album, year, picture }) => ({ id, album, year, picture })) };
    } catch (e) {
      tip("Couldn’t look for other albums: " + e.message);
    }
  },
  async album({ id }) {
    if (!follower?.album) return;
    await changeAlbum(0, id);
    albums = null;
  },
};
events.addEventListener("phone", (e) => {
  const pressed = JSON.parse(e.data);
  const received=performance.now();uiInteractionAt=received;
  BUTTONS[pressed.do]?.(pressed);
  publishStage();
  requestAnimationFrame(()=>stats.remote(performance.now()-received));
});

async function loadNaming() {
  try {
    naming = await (await fetch("/api/names")).json();
  } catch {}
}
await loadNaming();

records = await loadRecords();
await prepare(chosen());
if (params.has("demo")) listen({ demo: true });
else if (params.has("listen")) listen();
else {
  home();
  window.booted = true;
  beat();
}
