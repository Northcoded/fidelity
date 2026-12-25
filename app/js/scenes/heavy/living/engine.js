// Living Cover: the cover itself is the visual. One engine for the whole set, so going from one shape to another is a change
// of form and not a cut. The cover's colours are shown exactly as they are; music only moves things.
import * as T from "/vendor/three.module.min.js";
import { BAR, BEAT } from "./time.js";
import { blocks } from "./blocks.js";
import { study, tex, wall } from "./cover.js";
import { grains } from "./grains.js";
import { gaze, inside } from "./inside.js";
import { lens } from "./lens.js";
import { rise } from "./rise.js";
import { room } from "./room.js";
import { surface } from "./surface.js";
import { RIDE, swarm } from "./swarm.js";
import { words } from "./words.js";

// The numbers are the shaders' names for the shapes. For each: camera height, distance, where it looks, and the floor.
export const SHAPES = {
  melt: [0, 0.04, 66, -3, -24.6],
  shatter: [1, 0.06, 68, 0, -26],
  shred: [2, 0.1, 68, 0, -25],
  hole: [3, 0.12, 52, 0, 0],
  tunnel: [4, 0, 52, 0, 0],
  sing: [5, 0.02, 60, -1, -25],
  hair: [6, 0.16, 72, 0, 0],
  relief: [7, 0.08, 49, 0, -18.2],
  city: [8, 0.6, 41, -2, -4.1],
  tornado: [9, 0.08, 66, 0, -19.8],
  planet: [10, 0.12, 43, 0, -17.6],
  ocean: [11, 0.2, 50, 1, 0],
  build: [12, 0.05, 58, -1.5, -19.2],
  alive: [13, 0.05, 58, -1.5, -19.2],
  inside: [14, 0, 58, 0, 0],
};
const [HOLE, TUNNEL, RELIEF, CITY, OCEAN, BUILD, ALIVE, INSIDE] = [3, 4, 7, 8, 11, 12, 13, 14];
const FORMS = Object.values(SHAPES).sort((a, b) => a[0] - b[0]);

// These six are one smooth skin (surface.js), the ones below BUILD that aren't are blocks (blocks.js).
const SMOOTH = [0, 3, 4, 5, 10, 11];

// How finely the cover is cut: blocks across, grains across, corners of the photo's sheets across, shadow, corners of the
// smooth skin.
const DETAIL = [
  [200, 500, 299, 1024, [300, 200]],
  [320, 900, 511, 2048, [480, 300]],
  [440, 1400, 767, 2048, [720, 420]],
];
const SHARPEST = 1440; // lines drawn; a bigger screen gets these enlarged, which nobody sees in something that moves
const PAST = 256, // how much of the last seconds the waves can reach back to
  STEP = 0.0136;
const CYCLE = 40 * BEAT; // one whole build, from the first grain to the wind

const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));
const smooth = (x) => ((x = clamp(x)), x * x * (3 - 2 * x));
const between = (x, a, b) => smooth((x - a) / (b - a));
const near = (dt, speed) => 1 - Math.exp(-dt * speed);

export function living({ canvas, signal, record, saved, pace }, shape) {
  const renderer = new T.WebGLRenderer({ canvas, antialias: false, powerPreference: "high-performance" });
  if (!renderer.getContext().getExtension("EXT_color_buffer_float")) {
    renderer.dispose();
    throw new Error("This graphics card can’t move this many grains");
  }
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFSoftShadowMap;
  renderer.autoClear = false;

  const scene = new T.Scene(),
    cam = new T.PerspectiveCamera(46, 16 / 9, 0.5, 600);
  const past = new Uint8Array(PAST * 4),
    history = new T.DataTexture(past, PAST, 1, T.RGBAFormat);
  history.minFilter = history.magFilter = T.LinearFilter;
  // The same with the corners taken off, for what is smooth: a drum is sudden, and would leave a crease.
  const round_ = new Uint8Array(PAST * 4),
    even_ = new T.DataTexture(round_, PAST, 1, T.RGBAFormat);
  even_.minFilter = even_.magFilter = T.LinearFilter;
  // What every shader may use. A and B are the shapes it's going from and to, go is how far along that is.
  const U = Object.fromEntries(
    Object.entries({
      cover: null, relief: null, spill: null, dark: 0, stay: 0, H: history, Hs: even_, px: 1,
      T: 0, go: 1, A: 0, B: 0, ta: 9, tb: 0, wild: 0, snare: 0, kick: 0, bass: 0, voice: 0, spin: 0, glow: 0, lift: 0.5,
    }).map(([name, value]) => [name, { value }]), // prettier-ignore
  );
  const side = { value: 900 },
    place = room(scene),
    solid = blocks(U, scene),
    floor = solid.floor,
    built = grains(U, scene, floor, side),
    herd = swarm(U, scene, floor, side),
    deep = inside(U, scene),
    skin = surface(U, scene, floor),
    sung = words(scene, canvas),
    song = rise(),
    glass = lens(renderer, scene, cam, 2);

  // ---------- size and detail

  const seats = new T.BufferGeometry();
  let size = 0,
    detail = -1;
  function fit() {
    if (canvas.height === size) return;
    size = canvas.height;
    const h = Math.min(size, SHARPEST),
      w = Math.round((h * 16) / 9);
    renderer.setViewport(0, 0, canvas.width, canvas.height);
    glass.resize(w, h);
    U.px.value = h / (2 * Math.tan((cam.fov * Math.PI) / 360));
    const want = h >= 1080 ? 2 : h >= 720 ? 1 : 0;
    if (want === detail) return;
    detail = want;
    const [cut, dots, sheet, shadow, corners] = DETAIL[detail];
    solid.detail(cut);
    deep.detail(sheet);
    skin.detail(...corners);
    side.value = dots;
    // The grains need no corners, only a count.
    seats.dispose();
    seats.setAttribute("position", new T.BufferAttribute(new Uint8Array(dots ** 2), 1));
    seats.boundingSphere = new T.Sphere();
    built.points.geometry = built.under.geometry = herd.flock.geometry = herd.mirror.geometry = seats;
    herd.size(dots);
    place.sun.shadow.mapSize.setScalar(shadow);
    place.sun.shadow.map?.dispose();
    place.sun.shadow.map = null;
  }

  // ---------- the cover

  let dressed = null,
    reading = 0, // counts covers, so a late answer about the last one is ignored
    known = false, // is the depth of this cover known?
    amount = 0; // how far the photo has opened up
  const worker = new Worker(new URL("./layers.js", import.meta.url), { type: "module" });

  function dress(next) {
    if (!next?.image || dressed === next.cover) return;
    dressed = next.cover;
    const { image } = next,
      square = (n) => {
        const c = Object.assign(document.createElement("canvas"), { width: n, height: n }),
          x = c.getContext("2d", { willReadFrequently: n < 1000 }),
          s = Math.min(image.naturalWidth, image.naturalHeight);
        x.imageSmoothingQuality = "high";
        x.drawImage(image, (image.naturalWidth - s) / 2, (image.naturalHeight - s) / 2, s, s, 0, 0, n, n);
        return c;
      };
    const whole = square(clamp(image.naturalWidth, 512, 2048));
    const cover = new T.CanvasTexture(whole);
    cover.colorSpace = T.SRGBColorSpace;
    cover.wrapS = cover.wrapT = T.MirroredRepeatWrapping;
    cover.minFilter = T.LinearMipmapLinearFilter;
    cover.anisotropy = 8;
    U.cover.value?.dispose();
    U.cover.value = cover;
    study(whole, U);
    wall(whole, place.pal);
    known = false;
    amount = 0;
    sung.settle(null);
    read(next.cover, ++reading, square);
  }

  async function read(cover, mine, square) {
    try {
      const answer = await fetch("/api/depth?cover=" + encodeURIComponent(cover));
      if (!answer.ok) throw new Error((await answer.json()).error);
      const y = Float32Array.from(new Uint16Array(await answer.arrayBuffer()), (v) => v / 65535);
      if (mine !== reading) return;
      const bytes = (n) => square(n).getContext("2d").getImageData(0, 0, n, n).data;
      worker.onmessage = ({ data }) => mine === reading && open(data);
      worker.postMessage({ y, rgb: bytes(512), cs: bytes(256) });
    } catch (e) {
      console.warn("Depth:", e.message);
    }
  }
  function open({ near: front, behind }) {
    const half = T.DataUtils.toHalfFloat,
      sheet = (n, fill) => {
        const data = new Uint16Array(n * n * 4);
        fill(data);
        const t = tex(data, n, T.HalfFloatType);
        t.wrapS = t.wrapT = T.ClampToEdgeWrapping;
        return t;
      };
    deep.u.D.value?.dispose();
    deep.u.Bk.value?.dispose();
    deep.u.D.value = sheet(512, (d) => front.forEach((v, i) => (d[i * 4] = half(v))));
    // Past the edge of the sleeve it's read more and more coarsely.
    deep.u.D.value.minFilter = T.LinearMipmapLinearFilter;
    deep.u.D.value.generateMipmaps = true;
    deep.u.Bk.value = sheet(256, (d) => behind.forEach((v, i) => (d[i] = half(v))));
    sung.settle(front);
    // The other shapes may know about depth too: it travels along with the relief, which is upside down.
    const relief = U.relief.value,
      { width: n, data } = relief.image;
    for (let j = 0; j < n; j++)
      for (let i = 0; i < n; i++)
        data[(j * n + i) * 4 + 3] = half(
          front[Math.floor(((n - 0.5 - j) * 512) / n) * 512 + Math.floor(((i + 0.5) * 512) / n)],
        );
    relief.needsUpdate = true;
    known = true;
    ages[INSIDE] = Math.min(ages[INSIDE], 1);
  }

  // ---------- shapes

  const ages = { [BUILD]: 0, [INSIDE]: 0 };
  let whole = false, // was it standing there as the finished cover when it was asked to change?
    after = null, // the shape to go on to when a new record has been introduced
    style = Math.floor(Math.random() * 4);
  const onBar = (t) => (t % BAR < BAR / 2 ? t % BAR : (t % BAR) - BAR);

  function become(to) {
    const { A, B, go, ta, tb } = U;
    if (to === BUILD) {
      style = (style + 1) % 4;
      ages[BUILD] = onBar(clock);
    }
    if (to === B.value && go.value >= 1) return;
    whole =
      (B.value === ALIVE && herd.now === 0 && herd.since > 2) ||
      (B.value === BUILD && ages[BUILD] > 18.5 * BEAT && ages[BUILD] < 36 * BEAT);
    if (to === ALIVE) herd.begin();
    if (to === INSIDE) ages[INSIDE] = amount = 0;
    if (go.value > 0.5) A.value = B.value;
    ta.value = tb.value;
    B.value = to;
    go.value = tb.value = 0;
  }

  // ---------- music

  let clock = Math.random() * BAR * 16, // in our own time, where a beat always takes BEAT
    voiceAt = 0.4,
    played = 0; // 1 while music plays
  const heard = { kick: 0, hat: 0, bass: 0, voice: 0, keys: 0 };
  // The listener's kick rests around a half while a bass plays; only what stands out above that is a drum.
  const drum = (kick) => between(kick, 0.42, 0.95),
    sing = (horn) => clamp((horn - voiceAt * 0.72) * 2.1);

  function listen(dt, real) {
    const e = signal.env(0);
    song.hear(signal, real);
    U.lift.value = song.lift;
    // A verse barely stirs it; a chorus gets everything there is.
    const all = 0.45 + 0.85 * song.lift;
    voiceAt += (e.horn - voiceAt) * near(real, 0.12);
    played += ((signal.music ? 1 : 0) - played) * near(real, 0.8);
    heard.kick = clamp(drum(e.kick) * all + song.surge * 0.5);
    heard.hat = between(e.hat, 0.45, 1) * 0.7;
    heard.voice += (sing(e.horn) - heard.voice) * near(real, 9);
    heard.keys = e.pad * 0.6;
    heard.bass += (e.kick * 0.8 - heard.bass) * near(real, e.kick * 0.8 > heard.bass ? 16 : 3.5);
    for (let i = 0; i < PAST; i++) {
      const p = signal.env(i * STEP),
        hat = between(p.hat, 0.45, 1) * 0.35;
      past[i * 4] = 255 * clamp(Math.max(drum(p.kick), hat) * all);
      past[i * 4 + 1] = 255 * clamp(p.kick * 0.8 * all);
      past[i * 4 + 2] = 255 * sing(p.horn);
      past[i * 4 + 3] = 255 * p.pad * 0.6;
    }
    history.needsUpdate = true;
    ease(past, round_);
    even_.needsUpdate = true;
    clock += dt;
    // Lean towards the record's own beat. Never jump, so a wrong guess doesn't show.
    const phase = signal.phase();
    if (phase >= 0) {
      const off = ((((clock / BEAT - phase) % 1) + 1.5) % 1) - 0.5;
      clock = Math.max(0, clock - off * BEAT * near(real, 1.5));
    }
  }
  // A running average of a running average of a third.
  const lane = new Float32Array(PAST);
  function ease(from, to) {
    for (let c = 0; c < 3; c++) {
      for (let i = 0; i < PAST; i++) lane[i] = from[i * 4 + c];
      for (let pass = 0; pass < 3; pass++) {
        const R = 7;
        let sum = lane[0] * (R + 1),
          keep = [];
        for (let i = 0; i < R; i++) sum += lane[i];
        for (let i = 0; i < PAST; i++) {
          keep.push(lane[i]);
          sum += lane[Math.min(PAST - 1, i + R)] - (i > R ? keep[i - R - 1] : keep[0]);
          lane[i] = sum / (2 * R + 1);
        }
      }
      for (let i = 0; i < PAST; i++) to[i * 4 + c] = Math.min(255, lane[i] * 1.35);
    }
  }
  // How fast our time runs. Twice or half the tempo is the same beat, so take whichever suits; calm music gets the slower.
  function tempo() {
    let bpm = signal.bpm || 96;
    const least = pace < 0.8 ? 50 : 72;
    while (bpm >= least * 2) bpm /= 2;
    while (bpm < least) bpm *= 2;
    return bpm / 96;
  }

  // ---------- every frame

  let motion = Math.random() * 60,
    calm = 1,
    turn = 0.4,
    yaw = 0,
    up = 0.1,
    far = 95,
    aim = 0,
    tilt = 0,
    punch = 0,
    occlusion = 0;

  function step(dt, real) {
    listen(dt, real);
    motion += dt * (0.62 + 0.72 * song.lift);
    const { A, B, go } = U,
      to = B.value,
      from = A.value,
      k = heard.kick,
      G = glass.look,
      ground = FORMS[to][4];
    calm += ((to > 6 ? 1 : 0) - calm) * near(dt, 2);
    go.value = Math.min(1, go.value + dt / (1.3 + 0.9 * calm));
    U.ta.value += dt;
    U.tb.value += dt;
    U.T.value = motion;
    U.kick.value = k;
    U.snare.value = heard.hat;
    U.bass.value = heard.bass;
    U.voice.value = heard.voice;
    U.spin.value += dt * (0.35 + 0.5 * heard.bass);
    U.wild.value = wildness() * (1 - calm);
    punch += ((k > 0.8 ? 1 : 0) - punch) * near(dt, k > 0.8 ? 30 : 5);

    // Build
    ages[BUILD] += dt;
    const off = ((((ages[BUILD] - clock) % BEAT) + BEAT * 1.5) % BEAT) - BEAT / 2;
    ages[BUILD] -= off * near(dt, 3);
    if (to === BUILD && ages[BUILD] > CYCLE) {
      ages[BUILD] -= CYCLE;
      style = (style + 1) % 4;
    }
    if (after !== null && ages[BUILD] > 34 * BEAT) {
      become(after);
      after = null;
    }
    built.u.age.value = ages[BUILD];
    built.u.style.value = style;
    built.u.seen.value =
      to === BUILD ? Math.min(1, go.value * 2.6) : from === BUILD ? Math.max(0, 1 - go.value * (whole ? 4.5 : 2.6)) : 0;
    const beats = ages[BUILD] / BEAT,
      finished = smooth((beats - 15) / 5) * (1 - smooth((beats - 36) / 3));

    // Alive
    if (to === ALIVE || (from === ALIVE && go.value < 1))
      herd.step(glass.draw, dt, clock, song.surge > 0.9 ? 1 : k, to !== ALIVE, known);
    herd.u.seen2.value = to === ALIVE ? smooth(go.value * 1.8) : from === ALIVE ? 1 - smooth(go.value * 3) : 0;
    herd.flock.visible = herd.u.seen2.value > 0.01;

    // Inside
    const D = deep.u;
    if (to === INSIDE) ages[INSIDE] += dt;
    if (to === INSIDE || from === INSIDE)
      amount += ((known && (to === INSIDE || go.value < 0.3) ? 1 : 0) - amount) * near(dt, to === INSIDE ? 1.6 : 9);
    D.amt.value = amount < 0.002 ? 0 : amount;
    D.seen3.value = to === INSIDE ? smooth(go.value * 1.8) : from === INSIDE ? 1 - smooth(go.value * 3) : 0;
    deep.front.visible = D.seen3.value > 0.01 && Boolean(D.D.value);
    deep.behind.visible = deep.motes.visible = deep.front.visible && amount > 0.02;
    for (const m of deep.beyond) m.visible = deep.behind.visible;
    sung.step(real, singing());

    // The smooth ones. They grow out of the flat cover, or straight out of each other.
    const even = (n) => SMOOTH.includes(n),
      face = skin.u;
    face.a_.value = even(from) ? from : from === RELIEF || from >= BUILD || !even(to) ? RELIEF : to;
    face.b_.value = even(to) ? to : face.a_.value;
    face.mix_.value = even(to) ? go.value : 1;
    face.ta_.value = U.ta.value;
    face.tb_.value = even(to) ? U.tb.value : U.ta.value;
    face.seen4.value = even(to)
      ? even(from)
        ? 1
        : smooth(go.value * 2.4)
      : even(from)
        ? 1 - smooth(go.value * 2.2)
        : 0;
    skin.skin.visible = face.seen4.value > 0.01;

    // Blocks are whatever isn't grains, sheets or skin, and shrink to nothing where those take over.
    const loose = (n) => n === BUILD || n === ALIVE || even(n) || (n === INSIDE && Boolean(D.D.value));
    U.stay.value = loose(to) && !loose(from) ? 1 : 0;
    solid.size.value = loose(to)
      ? 1 - smooth((go.value - 0.18) * 1.75)
      : loose(from)
        ? whole
          ? Math.min(1, 0.55 + go.value * 4)
          : smooth(go.value * 1.9)
        : 1;
    solid.pieces.visible = !(loose(to) && (loose(from) || go.value > 0.78));
    built.points.visible = built.u.seen.value > 0.01;
    floor.value = ground || -60;
    solid.glass.visible = Boolean(ground) && solid.pieces.visible;
    built.under.visible = Boolean(ground) && built.points.visible;
    skin.under.visible = Boolean(ground) && skin.skin.visible;
    herd.mirror.visible = herd.flock.visible && herd.u.mir.value > 0.02;

    // The room
    place.sun.intensity = 1.5 + 1.7 * calm;
    const own = 1 - 0.75 * calm * (1 - U.dark.value);
    place.left.intensity = (30 + 120 * heard.bass) * own;
    place.right.intensity = (30 + 130 * k) * own;
    const sky = place.sky;
    sky.k.value += (heard.keys + 0.3 * heard.bass - sky.k.value) * near(dt, 6);
    sky.t.value = motion;
    sky.beat.value = punch;
    sky.spill.value = U.spill.value;
    sky.dark.value = U.dark.value;
    sky.cover.value = U.cover.value;

    // The camera
    const ride = to === ALIVE ? RIDE[herd.now] : null,
      [height, distance, look] = ride
        ? [ride[0], ride[1] * (1.1 - 0.2 * Math.min(1, herd.since / 5)), ride[2]]
        : [FORMS[to][1], to === BUILD ? 80 - 23 * finished : FORMS[to][2], FORMS[to][3]],
      ease = near(dt, ride ? 1.35 : 1.7),
      round = to > RELIEF && to < BUILD;
    if (round) turn += dt * 0.13;
    const swing = to === TUNNEL ? 0.12 : to === BUILD ? 0.8 : !ride ? 1 : herd.now === 5 ? 0.14 : 1 + ride[4] * 1.2,
      facing = round
        ? turn
        : 0.42 * Math.sin(motion * 0.24) * swing * (0.45 + 0.9 * song.lift) +
          (ride && herd.now > 0 && herd.now < 4 ? 0.55 * Math.sin(herd.since * 0.62) : 0);
    // Close and still while the song holds back, wide and restless when it opens up.
    const wide = 0.88 + 0.2 * song.lift + 0.1 * song.surge;
    yaw += Math.atan2(Math.sin(facing - yaw), Math.cos(facing - yaw)) * near(dt, 2.2);
    up += (height - up) * ease;
    far += (distance * (to === TUNNEL || to === HOLE ? 1 : wide) - far) * ease;
    aim += (look - aim) * ease;
    if (to === INSIDE) {
      // In no hurry: first it's simply the cover.
      const open_ = smooth((ages[INSIDE] - 1.2) / 3.5) * Math.min(1, amount * 1.2),
        [x, y, z, ax, ay, az, focus] = gaze((clock / (BAR * 2)) % 8);
      cam.position.set(x * open_, y * open_, 58 + (z - 58) * open_ - 1.6 * punch * open_ * played);
      cam.lookAt(ax * open_, ay * open_, az * open_);
      cam.rotation.z += 0.03 * open_ * Math.sin(motion * 0.3);
      D.off.value = Math.min(1, Math.hypot(cam.position.x, cam.position.y, cam.position.z - 58) / 6);
      // Words are there to be read, so the focus stays with them.
      const read = sung.distance(cam.position);
      G.focus.value += ((read || focus) - G.focus.value) * near(dt, read ? 3 : 6);
      G.open_.value += ((read ? 0.22 : 0.5) * open_ * D.off.value - G.open_.value) * near(dt, 4);
    } else {
      const e = clamp(up + 0.05 * Math.sin(motion * 0.4), 0.03, 1.5),
        d = far * (1 - (0.045 - 0.028 * calm) * punch);
      cam.position.set(Math.sin(yaw) * Math.cos(e) * d, aim + Math.sin(e) * d, Math.cos(yaw) * Math.cos(e) * d);
      cam.lookAt(0, aim, 0);
      const middle =
        to === TUNNEL
          ? 48
          : to === HOLE
            ? 44
            : far - (to === OCEAN ? 14 : to === BUILD ? 0 : ride ? (herd.now === 4 ? 6 : 0) : 7);
      G.focus.value += (middle - G.focus.value) * near(dt, 3);
      G.open_.value = ride ? (herd.now === 5 ? 0.35 : 0.9) : to === TUNNEL || to === HOLE ? 0.5 : 1.15;
    }
    tilt +=
      ((ride && herd.now === 5 ? 0.45 * Math.sin(motion * 0.5) : ride && herd.now === 1 ? 0.12 : 0) - tilt) *
      near(dt, 1.2);
    cam.rotation.z +=
      tilt +
      0.05 * (1 - calm) * Math.sin(motion * 0.31) +
      0.05 * punch * U.wild.value * (Math.floor(clock / BEAT) % 2 ? 1 : -1);
    cam.updateMatrixWorld();
    const m = cam.matrixWorld.elements;
    sky.rt.value.set(m[0], m[1], m[2]);
    sky.up_.value.set(m[4], m[5], m[6]);
    sky.to.value.set(-m[8], -m[9], -m[10]);

    // The lens
    occlusion += ((even(to) ? 0.55 : loose(to) ? 0 : 1) - occlusion) * near(dt, 4);
    G.ao.value = occlusion * (to === RELIEF ? 1 - go.value : 1);
    G.t.value = (motion * 7.13) % 1;
    const R = glass.trail;
    R.t.value = motion;
    R.kick.value = k;
    R.snare.value = heard.hat;
    R.voice.value = heard.voice;
    // Tearing suits what is in pieces, not what is smooth.
    R.wild.value = even(to) ? 0 : U.wild.value * 0.8;
    // Trails that light up a dark cover would hide the black pieces flying through them.
    const silk =
      to === ALIVE && go.value > 0.5
        ? 0.62 * Math.exp(-Math.max(0, herd.since - 1.2) * 1.1)
        : to === BUILD
          ? 0.86 * (1 - finished) * smooth(beats / 2)
          : 0;
    R.silk.value = Math.pow(silk * (1 - U.dark.value), dt * 60);
    glass.lamp.value = 0.45 + 0.55 * smooth(played);
  }

  const wildness = () => saved.get("wildness") ?? 0.6;
  // Is this a moment when the words stand in the scene, and not in the corner?
  const singing = () => U.B.value === INSIDE && sung.placed && amount > 0.55 && ages[INSIDE] > 4;

  // ---------- begin

  const number = (id) => SHAPES[id][0];
  U.A.value = U.B.value = number(shape);
  fit();
  dress(record);
  if (number(shape) === ALIVE) herd.begin();
  played = signal.music ? 1 : 0;
  // Everything once, so the first change of shape doesn't stumble over a shader that isn't ready.
  scene.traverse((o) => (o.visible = true));
  renderer.compile(scene, cam);

  return {
    become(id) {
      after = null;
      become(number(id));
    },
    frame(t, real) {
      fit();
      const dt = Math.min(0.05, real);
      if (dt > 0) step(dt * tempo(), dt);
      glass.render();
    },
    // A new record: it builds itself first.
    drop(next) {
      if (!next?.image) return;
      const wanted = after ?? U.B.value;
      dress(next);
      become(BUILD);
      after = wanted === BUILD ? null : wanted;
    },
    settle() {},
    lyric: (text) => sung.say(text),
    sings: singing,
    moment: () => song.moment(),
    busy: () => after !== null && ages[BUILD] < 20 * BEAT,
    options: () =>
      U.B.value < RELIEF
        ? [
            {
              name: "Wildness",
              value: `${Math.round(wildness() * 100)}%`,
              change: (by) => saved.set("wildness", clamp(Math.round((wildness() + by * 0.1) * 10) / 10, 0.1, 1)),
            },
          ]
        : [],
    dispose() {
      worker.terminate();
      reading++;
      herd.dispose();
      sung.dispose();
      glass.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
    },
  };
}
