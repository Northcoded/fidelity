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
  tab = "visuals",
  choosing = false, // the list of other albums is open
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
const covers = new Map();
function cover(address) {
  const image = el("img", { alt: "" });
  if (!address) return image;
  if (/^https:/.test(address)) return ((image.src = address), image);
  if (!covers.has(address))
    covers.set(
      address,
      fetch(address, { headers })
        .then((r) => (r.ok ? r.blob() : Promise.reject()))
        .then((b) => URL.createObjectURL(b))
        .catch(() => (covers.delete(address), "")),
    );
  covers.get(address).then((src) => (src ? (image.src = src) : image.remove()));
  return image;
}

function header() {
  const r = stage.record;
  if (!r)
    return el(
      "div",
      { class: "record" },
      el("div", {}, el("h1", {}, stage.music ? "Listening" : "Waiting for the needle"), el("p", {}, "Fidelity")),
    );
  return el(
    "div",
    { class: "record" },
    r.cover && cover(r.cover),
    el(
      "div",
      {},
      el("h1", {}, r.title),
      el("p", { class: "artist" }, r.artist),
      r.album !== r.title && el("p", { class: "album" }, [r.album, r.year].filter(Boolean).join(", ")),
    ),
  );
}

function row({ name, value, on }) {
  if (typeof on === "boolean")
    return el(
      "button",
      {
        class: "row",
        type: "button",
        role: "switch",
        "aria-checked": on,
        onclick: () => send({ do: "row", name, by: 1 }),
      },
      el("span", {}, name),
      el("span", { class: "switch" }),
    );
  const step = (by, way, label) =>
    button(arrow(way), () => send({ do: "row", name, by }), "", { "aria-label": `${label} ${name.toLowerCase()}` });
  return el(
    "div",
    { class: "row" },
    el("span", {}, name),
    el("span", { class: "step" }, step(-1, "left", "Previous"), el("b", {}, value ?? ""), step(1, "right", "Next")),
  );
}

function describe({fps, height, playing}) {
  return [fps + " fps", height + "p", fps < 25 ? "Slow" : "", playing ? "" : "Quiet"].filter(Boolean).join(" · ");
}
function visuals() {
  // Which set of visuals comes first: it decides what the pictures below it are.
  const set = stage.rows.find((r) => r.name === "Set"),
    // And lyrics are what gets switched most, so they're up here too.
    lyrics = stage.rows.find((r) => r.name === "Lyrics");
  return [
    stage.diagnostics && el("p", {}, stage.diagnostics),
    lyrics && row(lyrics),
    set && row(set),
    el(
      "div",
      { class: "visuals" },
      ...stage.visuals.map(({ id, name }) =>
        el(
          "button",
          { type: "button", "aria-pressed": id === stage.visual, onclick: () => send({ do: "scene", id }) },
          el("img", { src: `/phone/${id}.${["amplifier","scope","liquid-light","interference"].includes(id) ? "svg" : "jpg"}`, alt: "" }),
          el("span", {}, name),
          stage.timings?.[id] && el("small", {}, describe(stage.timings[id])),
        ),
      ),
    ),
    stage.named &&
      button("Wrong album?", () => {
        choosing = true;
        send({ do: "albums" });
        draw();
      }),
    el("div", {}, ...stage.rows.filter((r) => r !== set && r !== lyrics).map(row)),
    el("p", {}, el("a", {href:"https://www.geisswerks.com/cantrip/",target:"_blank",rel:"noopener noreferrer"},
      "Cantrip technology preview (desktop browser)")),
  ];
}

function albums() {
  const found = stage.albums;
  const close = () => ((choosing = false), draw());
  return [
    el("h1", {}, "Which album is it?"),
    !found && el("p", {}, "Looking for albums with this song"),
    found?.list.length === 0 && el("p", {}, "No others found."),
    found &&
      el(
        "div",
        {},
        ...found.list.map((a) =>
          el(
            "button",
            {
              class: "choice",
              type: "button",
              "aria-pressed": a.id === found.here,
              onclick: () => (send({ do: "album", id: a.id }), close()),
            },
            a.picture && cover(a.picture),
            el("span", {}, a.album, el("small", {}, a.year || "")),
          ),
        ),
      ),
    button("Back", close),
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
  if (choosing && stage.named) return albums();
  const tabs = el(
    "div",
    { class: "tabs" },
    ...[
      ["visuals", "Visuals"],
      ["pad", "TV remote"],
    ].map(([id, name]) => button(name, () => ((tab = id), draw()), "", { "aria-pressed": tab === id })),
  );
  return [
    header(),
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
    tabs,
    ...(tab === "visuals" ? visuals() : pad()),
    power && tab === "pad" && el("div", { class: "pair" },
      ...["reboot", "poweroff"].map(action => {
        const label = action === "reboot" ? "Restart Pi" : "Shut down Pi";
        return button(label, () => {
          if (confirm(label + "? This stops the entire Pi.")) send({ do: "power", action, confirm: true });
        });
      })),

  ];
}

function draw() {
  const root = document.documentElement.style;
  if (stage?.accent) root.setProperty("--accent", stage.accent);
  if (stage?.card) root.setProperty("--card", stage.card);
  app.replaceChildren(...page().filter(Boolean));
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
        problem = "";
        if (same) continue;
      }
    } catch {
      [stage, count, problem] = [null, -1, "Can’t reach Fidelity"];
      await new Promise((r) => setTimeout(r, 2000));
    }
    if (!stage) choosing = false;
    draw();
  }
}
// Another code scanned while this page is open.
addEventListener("hashchange", () => location.reload());

draw();
if (key) (send({ do: "hello" }), watch());
