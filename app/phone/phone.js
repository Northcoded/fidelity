// The remote in your hand. It shows what the TV says it is showing, and sends back what you press.
const app = document.getElementById("app");
// The key is in the address, after the #. It stays there, so a shortcut on the home screen keeps working.
let key = location.hash.slice(1);
try {
  if (key) localStorage.fidelity = key;
  else key = localStorage.fidelity || "";
} catch {}

let power = false;
let stage = null, // what's on the TV; null when it isn't showing Fidelity
  problem = key ? "Looking for the TV" : "scan";

const headers = { "X-Fidelity-Key": key };
async function send(what) {
  navigator.vibrate?.(8);
  try {
    const reply = await fetch("/api/do", { method: "POST", headers, body: JSON.stringify(what) });
    if (what.do === "power" && !reply.ok) alert("The Pi declined the power request.");
    if (reply.status === 401) ((problem = "scan"), (stage = null), draw());
  } catch {
    // the next look will say the TV can't be reached
  }
}

// ---------- drawing

function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props))
    if (k === "class") node.className = v;
    else if (k.startsWith("on")) node[k] = v;
    else node.setAttribute(k, v);
  node.append(...children.filter((c) => c != null && c !== false));
  return node;
}
const button = (label, press, cls = "wide", more = {}) =>
  el("button", { class: cls, type: "button", onclick: press, ...more }, label);
function arrow(way) {
  const NS = "http://www.w3.org/2000/svg",
    svg = document.createElementNS(NS, "svg"),
    path = document.createElementNS(NS, "path");
  for (const [k, v] of Object.entries({ viewBox: "0 0 24 24", width: 24, height: 24, "aria-hidden": true, fill: "none", stroke: "currentColor", "stroke-width": 2.6 })) svg.setAttribute(k, v); // prettier-ignore
  path.setAttribute(
    "d",
    { left: "M15 5l-7 7 7 7", right: "M9 5l7 7-7 7", up: "M5 15l7-7 7 7", down: "M5 9l7 7 7-7" }[way],
  );
  svg.append(path);
  return svg;
}

// Covers need the key, which an <img> can't send.
const covers = new Map(),
  have = new Map(); // these are here already, so they don't blink
function cover(address) {
  const image = el("img", { alt: "" });
  if (/^https:/.test(address)) return ((image.src = address), image);
  if (have.has(address)) return ((image.src = have.get(address)), image);
  if (!covers.has(address))
    covers.set(
      address,
      fetch(address, { headers })
        .then((r) => (r.ok ? r.blob() : Promise.reject()))
        .then((b) => URL.createObjectURL(b))
        .then((src) => (have.set(address, src), src))
        .catch(() => (covers.delete(address), "")),
    );
  covers.get(address).then((src) => (src ? (image.src = src) : image.remove()));
  return image;
}

// What you press shows at once. If the TV doesn't agree in a moment, it goes back.
let before = null;
function already(change, what) {
  before ??= structuredClone(stage);
  change();
  draw();
  send(what);
  const mine = before;
  setTimeout(() => before === mine && ((stage = before), (before = null), draw()), 3000);
}

function hero() {
  const playing = stage.now_playing, r = playing || stage.record;
  if (!r) return el("header", { class: "quiet" }, el("h1", {}, stage.music ? "Listening" : "Waiting for the needle"));
  return el(
    "header",
    {},
    r.cover && el("div", { class: "cover" }, cover(r.cover)),
    el("h1", {}, r.title),
    el("p", { class: "artist" }, r.artist),
    el("p", {}, [r.album !== r.title && r.album, r.year, playing?.side || stage.side].filter(Boolean).join(", ")),
    playing?.verified === false && el("p", {}, "Checking this track"),
    playing?.next && el("p", {}, (playing.album_matches >= 2 ? "Next on this album: " : "Likely next: ") + playing.next.title),
  );
}

function row(r) {
  const { name, value, on } = r;
  if (typeof on === "boolean")
    return el(
      "button",
      { class: "row", type: "button", role: "switch", "aria-checked": on, onclick: () => already(() => (r.on = !on), { do: "row", name, by: 1 }) }, // prettier-ignore
      el("span", {}, name),
      el("span", { class: "switch" }),
    );
  if (value == null) return button(name, () => send({ do: "row", name, by: 1 }), "row");
  const step = (by, way, label) =>
    button(arrow(way), () => send({ do: "row", name, by }), "", { "aria-label": `${label} ${name.toLowerCase()}` });
  return el(
    "div",
    { class: "row" },
    el("span", {}, name),
    el("span", { class: "step" }, step(-1, "left", "Previous"), el("b", {}, value), step(1, "right", "Next")),
  );
}
const MAIN = ["Set", "Lyrics"]; // the web version doesn't say what belongs together
const group = (r) => r.group ?? (MAIN.includes(r.name) ? "" : "Settings");
const rows = (which) => stage.rows.filter((r) => group(r) === which).map(row);

function visuals() {
  const drawn = ["amplifier", "scope", "liquid-light", "interference"];
  return el(
    "div",
    { class: stage.visuals.length > 4 ? "visuals many" : "visuals" },
    ...stage.visuals.map(({ id, name }) =>
      el(
        "button",
        { type: "button", "aria-pressed": id === stage.visual, onclick: () => already(() => (stage.visual = id), { do: "scene", id }) }, // prettier-ignore
        // This one is your cover, so that's what it looks like.
        id === "living-build" && stage.record?.cover
          ? cover(stage.record.cover)
          : el("img", { src: `/phone/${id}.${drawn.includes(id) ? "svg" : "jpg"}`, alt: "" }),
        el("span", {}, name),
      ),
    ),
  );
}

function albums() {
  const found = stage.albums;
  return [
    !found && el("p", {}, "Looking for albums with this song"),
    found?.list.length === 0 && el("p", {}, "No others found."),
    ...(found?.list ?? []).map((a) =>
      el(
        "button",
        { class: "choice", type: "button", "aria-pressed": a.id === found.here, onclick: () => (send({ do: "album", id: a.id }), open(null)) }, // prettier-ignore
        a.picture && cover(a.picture),
        el("span", {}, a.album, el("small", {}, a.year || "")),
      ),
    ),
  ];
}

function pad() {
  const press = (k, face, label, cls = "") =>
    button(face, () => send({ do: "key", key: k }), cls, label ? { "aria-label": label } : {});
  const gap = () => el("span");
  return [
    el(
      "div",
      { class: "pad" },
      ...[gap(), press("up", arrow("up"), "Up"), gap()],
      ...[press("left", arrow("left"), "Left"), press("ok", "OK", "", "ok"), press("right", arrow("right"), "Right")],
      ...[gap(), press("down", arrow("down"), "Down"), gap()],
    ),
    el("div", { class: "pair" }, press("back", "Back", "", "wide"), press("menu", "Menu", "", "wide")),
  ];
}

function settings() {
  const stop = (action, label) =>
    button(label, () => {
      if (confirm(label + "? This stops the entire Pi.")) send({ do: "power", action, confirm: true });
    });
  return [
    ...rows("Settings"),
    stage.diagnostics && el("p", {}, stage.diagnostics),
    power && el("div", { class: "pair" }, stop("reboot", "Restart Pi"), stop("poweroff", "Shut down Pi")),
  ];
}

// ---------- what slides up from below

const SHEETS = { pad: ["TV buttons", pad], settings: ["Settings", settings], albums: ["Which album is it?", albums] };
let sheet = null,
  fresh = false; // only slides when it opens, not each time something in it changes
function open(which) {
  [sheet, fresh] = [which, true];
  if (which === "albums") send({ do: "albums" });
  draw();
}
function drawSheet() {
  const [title, inside] = SHEETS[sheet];
  return el(
    "div",
    { class: fresh ? "over fresh" : "over", onclick: (e) => e.target === e.currentTarget && open(null) },
    el(
      "section",
      { role: "dialog", "aria-modal": true, "aria-label": title },
      el("div", { class: "title" }, el("h2", {}, title), button("Done", () => open(null), "done")),
      el("div", { class: "inside" }, ...inside().filter(Boolean)),
    ),
  );
}
addEventListener("keydown", (e) => e.key === "Escape" && sheet && open(null));

function page() {
  if (problem === "scan")
    return [
      el("h1", {}, "Scan the code on the TV"),
      el("p", {}, "On the TV, open the menu and choose Phone remote. Then point this phone’s camera at the code."),
    ];
  if (!stage)
    return [
      el("h1", {}, problem || "The TV isn’t showing Fidelity"),
      el("p", {}, "This page will carry on when it is."),
    ];
  if (stage.screen)
    return [
      el("div", {}, el("h1", {}, stage.screen.title || "Fidelity"), el("p", {}, stage.screen.text || "")),
      el(
        "div",
        { class: "stack" },
        ...stage.screen.actions.map((label, at) =>
          button(label, () => send({ do: "action", at }), at ? "wide" : "wide main"),
        ),
      ),
    ];
  return [
    hero(),
    stage.asking &&
      el(
        "div",
        { class: "stack" },
        el("div", {}, "Name your records? Short clips go to Shazam and are never kept."),
        el(
          "div",
          { class: "pair" },
          button("Yes", () => send({ do: "names", allowed: true }), "wide main"),
          button("No", () => send({ do: "names", allowed: false })),
        ),
      ),
    visuals(),
    el(
      "div",
      { class: "rows" },
      ...rows(""),
      ...rows("This record"),
      stage.named && button("Wrong album?", () => open("albums"), "row"),
    ),
    el("nav", {}, button("TV buttons", () => open("pad")), button("Settings", () => open("settings"))),
    sheet && drawSheet(),
  ];
}

function draw() {
  const root = document.documentElement.style;
  if (stage?.accent) root.setProperty("--accent", stage.accent);
  if (stage?.card) root.setProperty("--card", stage.card);
  if (!stage || stage.screen || (sheet === "albums" && !stage.named)) sheet = null;
  // Everything is drawn again, so remember where you were.
  const at = () => [...app.querySelectorAll("button")],
    was = at().indexOf(document.activeElement),
    many = at().length,
    down = app.querySelector(".inside")?.scrollTop ?? 0;
  app.replaceChildren(...page().filter(Boolean));
  document.body.classList.toggle("held", Boolean(sheet));
  if (!fresh && was >= 0 && at().length === many) at()[was].focus({ preventScroll: true });
  if (fresh && sheet) app.querySelector(".done").focus({ preventScroll: true });
  const inside = app.querySelector(".inside");
  if (inside && !fresh) inside.scrollTop = down;
  fresh = false;
}

// ---------- keeping up with the TV

async function watch() {
  let count = -1;
  while (problem !== "scan") {
    try {
      const reply = await fetch("/api/stage?after=" + count, { headers, signal: AbortSignal.timeout(40000) });
      if (reply.status === 401) problem = "scan";
      else {
        const seen = await reply.json(),
          same = seen.power === power && seen.count === count && Boolean(seen.stage) === Boolean(stage);
        ({ count, stage, power } = seen);
        before = null;
        problem = "";
        if (same) continue;
      }
    } catch {
      [stage, count, problem] = [null, -1, "Can’t reach Fidelity"];
      await new Promise((r) => setTimeout(r, 2000));
    }
    draw();
  }
}
// Another code scanned while this page is open.
addEventListener("hashchange", () => location.reload());

draw();
if (key) (send({ do: "hello" }), watch());
