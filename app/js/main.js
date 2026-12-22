// The host: starts the microphone, runs one scene at a time, keeps it smooth, and handles the remote.
import scenes from "./scenes/index.js";
import { openMic } from "./mic.js";
import { openDemo } from "./demo.js";
import { HOUSE } from "./palette.js";
import { loadRecords, prepare } from "./records.js";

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

let input = null; // microphone or pretend record: { listener, name, id, list, close }
let records = [];
let live = null; // the running scene: { scene, run, canvas, height }
let wantScene = Math.max(
  0,
  scenes.findIndex((s) => s.id === (params.get("scene") || saved.get("scene"))),
);
let wantRecord = saved.get("record"); // a cover's address, "none", or null when never chosen
let details = saved.get("details") ?? false;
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

function screen(title, text, actions = []) {
  const root = $("screen");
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
  tip(next ? `${next.artist}, ${next.album}` : "No record chosen");
  prepare(next).then(() => {
    if (next !== chosen() || !live) return;
    if (live.run.drop) input.listener.music && live.run.drop(next);
    else show(); // other scenes take the new colours by starting again
  });
}

// ---------- scenes

function stopScene() {
  live?.run?.dispose?.();
  live = null;
  $("scene").replaceChildren();
}

function show() {
  const scene = scenes[wantScene],
    music = input.listener.music,
    record = chosen()?.palette ? chosen() : null;
  const height = scene.fixed ? scene.height : Math.min(scene.height, saved.get("height." + scene.id) || scene.height);
  stopScene();
  const canvas = Object.assign(document.createElement("canvas"), {
    className: "fill",
    height,
    width: (height * 16) / 9,
  });
  $("scene").append(canvas);
  const run = scene.create({
    stage: $("scene"),
    canvas,
    signal: input.listener,
    palette: record?.palette || HOUSE,
    record,
  });
  live = { scene, run, canvas, height, slow: 0, warm: 3 };
  if (music) run.settle?.(record);
}

function changeScene(by) {
  wantScene = (wantScene + by + scenes.length) % scenes.length;
  saved.set("scene", scenes[wantScene].id);
  show();
  tip(scenes[wantScene].name, 1800);
}

// Draw fewer pixels when the hardware can't keep up. The page around the visual stays sharp.
function keepSmooth() {
  if (live.scene.fixed || document.hidden) return;
  if (live.warm-- > 0) return;
  live.slow = fps < 42 ? live.slow + 1 : 0;
  if (live.slow < 3 || live.height <= 540) return;
  const height = live.height > 720 ? 720 : 540;
  saved.set("height." + live.scene.id, height);
  if (live.scene.id === "record")
    (Object.assign(live, { height, slow: 0, warm: 3 }),
      (live.canvas.height = height),
      (live.canvas.width = (height * 16) / 9));
  else show();
}

let wasMusic = false,
  last = 0,
  frames = 0,
  since = 0,
  quietSince = 0;
function frame(now) {
  requestAnimationFrame(frame);
  if (!live) return void (last = 0);
  const dt = last ? (now - last) / 1000 : 0,
    { listener } = input;
  last = now;
  if (listener.music !== wasMusic) {
    wasMusic = listener.music;
    if (wasMusic) ($("tip").classList.remove("on"), live.run.drop?.(chosen()?.palette ? chosen() : null));
    else ((quietSince = now), live.run.end?.());
  }
  live.run.frame(now / 1000, dt);
  if (!window.booted) ((window.booted = true), beat());

  frames++;
  if (now - since < 1000) return;
  fps = (1000 * frames) / (now - since);
  [frames, since] = [0, now];
  keepSmooth();
  drawDetails();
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
    version.slice(0, 12),
  ].join("\n");
}

// ---------- listening

const PROBLEMS = {
  NotAllowedError: "The browser wasn’t allowed to use the microphone. Allow it for this page, then try again.",
  NotFoundError: "No microphone found. Plug it in, wait a few seconds and try again.",
  NotReadableError: "Another program is using the microphone. Close it and try again.",
  Insecure: "Browsers only allow the microphone on localhost or https.",
  Lost: "The microphone was unplugged. Plug it back in and it will start again by itself.",
};

function home() {
  attempt++;
  stopScene();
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
  const mine = ++attempt;
  window.waiting = true;
  stopScene();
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
    reportFailure(e.name === "Error" ? e : ""); // a missing microphone is not a broken version
    return trouble(e);
  }
  if (mine !== attempt) return opened.close();
  input = opened;
  input.onlost = () => trouble({ name: "Lost" });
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
  const bar = setInterval(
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
  $("screen").hidden = true;
  wasMusic = false;
  show();
  if (!input.listener.music) tip(input.demo ? "Pretend record. It starts in a moment." : "Drop the needle.", 6000);
}

function trouble(e) {
  stopScene();
  input?.close();
  input = null;
  window.booted = true; // the app itself is fine
  beat();
  screen("Can’t hear the room", PROBLEMS[e.name] || `The microphone didn’t start: ${e.message || e.name}`, [
    ["Try again", () => listen()],
    ["Back", home],
  ]);
}
// Plugging a microphone back in is enough; nobody should need a keyboard for that.
navigator.mediaDevices?.addEventListener("devicechange", () => {
  if (!input && !$("screen").hidden && $("screen").textContent.startsWith("Can’t hear")) setTimeout(listen, 1500);
});

// ---------- remote and keyboard

addEventListener("keydown", (e) => {
  const buttons = [...$("screen").querySelectorAll("button")],
    arrow = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[e.key];
  if (["Escape", "Backspace", "BrowserBack", "GoBack"].includes(e.key)) return (e.preventDefault(), home());
  if (!$("screen").hidden) {
    if (arrow && buttons.length)
      (e.preventDefault(),
        buttons[(buttons.indexOf(document.activeElement) + arrow + buttons.length) % buttons.length].focus());
    return;
  }
  if (arrow) (e.preventDefault(), /Left|Right/.test(e.key) ? changeScene(arrow) : changeRecord(arrow));
  else if (e.key === "Enter") ((details = !details), saved.set("details", details), drawDetails());
});

// ---------- the server: new versions, new covers, and "still alive"

function beat() {
  const l = input?.listener;
  const body = {
    version,
    ok: true,
    fps: Math.round(fps),
    scene: live?.scene.id,
    height: live?.height,
    mic: input?.name,
    music: l?.music,
    bpm: l && Math.round(l.bpm),
    sound: l && Math.round(l.db),
    room: l && Math.round(l.floor),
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

records = await loadRecords();
await prepare(chosen());
if (params.has("demo")) listen({ demo: true });
else if (params.has("listen")) listen();
else {
  home();
  window.booted = true;
  beat();
}
