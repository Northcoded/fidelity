// Ink: coloured ink in dark water, and a real one: the water is simulated. The bass pushes it, the melody pours it.
import { modern } from "../gl.js";
import { stops, HOUSE } from "../palette.js";

// How finely the water and the ink are worked out, and how many rounds the pressure gets.
const PI = { water: 90, ink: 360, rounds: 10 },
  CARD = { water: 216, ink: 1080, rounds: 28 };
const DROPPERS = 5;

const HEAD = "in vec2 uv; out vec4 o; uniform sampler2D A, B; uniform vec2 cell;\n";
const AROUND =
  "vec4 l = texture(A, uv - vec2(cell.x, 0.)), r = texture(A, uv + vec2(cell.x, 0.)), b = texture(A, uv - vec2(0., cell.y)), t = texture(A, uv + vec2(0., cell.y));\n";
const SHADERS = {
  // carry A along with the water B
  carry: "uniform float dt, keep; void main(){ o = texture(A, uv - dt * texture(B, uv).xy * vec2(.5625, 1.)) * keep; }",
  curl: `void main(){ ${AROUND} o = vec4(.5 * (r.y - l.y - t.x + b.x), 0., 0., 1.); }`,
  // droppers push the water, and B, its curl, keeps the small swirls alive
  push: `uniform vec4 D[${DROPPERS}]; uniform float swirl, dt; void main(){
    vec2 v = texture(A, uv).xy;
    float c = texture(B, uv).x;
    vec2 n = vec2(abs(texture(B, uv + vec2(0., cell.y)).x) - abs(texture(B, uv - vec2(0., cell.y)).x), abs(texture(B, uv - vec2(cell.x, 0.)).x) - abs(texture(B, uv + vec2(cell.x, 0.)).x));
    v += swirl * dt * c * n / (length(n) + 1e-4);
    for (int i = 0; i < ${DROPPERS}; i++) { vec2 d = (uv - D[i].xy) * vec2(1.7778, 1.); v += D[i].zw * exp(-dot(d, d) / .0035); }
    vec2 edge = smoothstep(vec2(0.), vec2(.012), uv) * smoothstep(vec2(0.), vec2(.012), 1. - uv);
    o = vec4(clamp(v * edge.x * edge.y, -4., 4.), 0., 1.); }`,
  spread: `void main(){ ${AROUND} o = vec4(.5 * (r.x - l.x + t.y - b.y), 0., 0., 1.); }`,
  press: `void main(){ ${AROUND} o = vec4((l.x + r.x + t.x + b.x - texture(B, uv).x) * .25, 0., 0., 1.); }`,
  settle: `void main(){ ${AROUND} o = vec4(texture(B, uv).xy - .5 * vec2(r.x - l.x, t.x - b.x), 0., 1.); }`,
  pour: `uniform vec4 D[${DROPPERS}]; uniform vec3 C[${DROPPERS}]; uniform float much; void main(){
    vec3 c = texture(A, uv).rgb;
    for (int i = 0; i < ${DROPPERS}; i++) { vec2 d = (uv - D[i].xy) * vec2(1.7778, 1.); c += C[i] * much * exp(-dot(d, d) / .0016); }
    o = vec4(min(c, 6.), 1.); }`,
  show: `uniform float lamp, T; uniform vec3 deep; uniform bool rich; void main(){
    vec3 c = texture(A, uv).rgb;
    float thick = max(c.r, max(c.g, c.b));
    if (rich) { // light from one side, so the folds have a shape
      ${AROUND}
      vec2 g = vec2(max(r.r, max(r.g, r.b)) - max(l.r, max(l.g, l.b)), max(t.r, max(t.g, t.b)) - max(b.r, max(b.g, b.b)));
      vec3 n = normalize(vec3(-g * 1.6, .55));
      c *= .62 + .55 * max(0., dot(n, normalize(vec3(-.5, .6, .62))));
      c += vec3(1., .97, .92) * pow(max(0., dot(n, normalize(vec3(-.35, .45, .82)))), 42.) * .22 * smoothstep(.15, 1., thick);
    }
    c = 1. - exp(-c * 2.1);
    vec2 q = uv - .5;
    c += deep * (1. - .9 * smoothstep(.0, .75, length(q))) * (1. - min(1., thick));
    c *= lamp * (1.1 - .7 * dot(q, q));
    c += (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233)) + T) * 43758.5453) - .5) * .014;
    o = vec4(c, 1.); }`,
};

const ease = (from, to, dt, seconds) => from + (to - from) * (1 - Math.exp(-dt / seconds));

export default {
  id: "ink",
  name: "Ink",
  height: 1080, // only the last step is drawn at this size
  resizes: true,
  card: true,
  energy: 0.35,

  create({ canvas, signal, palette, rich, pace }) {
    const view = modern(canvas),
      { gl } = view,
      size = rich ? CARD : PI;
    if (!gl.getExtension("EXT_color_buffer_float") && !gl.getExtension("EXT_color_buffer_half_float"))
      throw new Error("This graphics chip can’t simulate water");
    const wide = (h) => Math.round((h * 16) / 9),
      half = gl.HALF_FLOAT,
      pair = (h, inside, format) => {
        const two = [0, 1].map(() => view.target(wide(h), h, inside, format, half));
        return { get now() { return two[0]; }, get next() { return two[1]; }, turn: () => two.reverse(), h }; // prettier-ignore
      },
      flow = pair(size.water, gl.RG16F, gl.RG),
      press = pair(size.water, gl.R16F, gl.RED),
      curl = view.target(wide(size.water), size.water, gl.R16F, gl.RED, half),
      spread = view.target(wide(size.water), size.water, gl.R16F, gl.RED, half),
      ink = pair(size.ink, gl.RGBA16F, gl.RGBA),
      p = Object.fromEntries(Object.entries(SHADERS).map(([k, s]) => [k, view.program(HEAD + s)]));
    for (const { use, u } of Object.values(p)) {
      use();
      gl.uniform1i(u.A, 0);
      gl.uniform1i(u.B, 1);
    }
    // One step: program, what it reads, where it goes.
    function step(name, a, b, to, set) {
      p[name].use();
      view.bind(0, a.texture);
      if (b) view.bind(1, b.texture);
      gl.uniform2f(p[name].u.cell, 1 / a.w, 1 / a.h);
      set?.(p[name].u);
      view.fill(to);
    }

    const colours = stops(palette.list.length > 1 ? palette : { list: [palette.accent, palette.second] }),
      droppers = new Float32Array(DROPPERS * 4),
      start = Math.random() * 100;
    let clock = start,
      bass = 0,
      hit = 0,
      tune = 0,
      lamp = 0;
    return {
      artwork(album) {
        palette=album?.palette || HOUSE;
        const next=stops(palette.list.length > 1 ? palette : {list:[palette.accent,palette.second]});
        colours.set(next);
      },
      frame(t, real) {
        const dt = Math.min(1 / 30, Math.max(0.004, real)),
          e = signal.env(0);
        hit = Math.max(0, e.kick - bass); // the attack, not the hum
        bass = ease(bass, e.kick, dt, e.kick > bass ? 0.06 : 0.3);
        tune = ease(tune, e.horn, dt, 0.25);
        lamp = ease(lamp, signal.music ? 1 : 0.35, dt, 1.5);
        clock += dt * pace * (signal.music ? 0.5 + 0.5 * tune : 0.15);
        for (let i = 0; i < DROPPERS; i++) {
          const a = clock * (0.31 + 0.07 * i) + i * 2.4,
            b = clock * (0.23 + 0.06 * i) + i * 1.3,
            turn = clock * 0.9 + i * 1.9,
            force = dt * (signal.music ? 0.9 + 5 * bass + 26 * hit : 0.4);
          droppers.set([0.5 + 0.3 * Math.sin(a), 0.5 + 0.26 * Math.sin(b), Math.cos(turn) * force, Math.sin(turn) * force], i * 4); // prettier-ignore
        }
        gl.disable(gl.BLEND);
        step("curl", flow.now, null, curl);
        step("push", flow.now, curl, flow.next, (u) => {
          gl.uniform4fv(u.D, droppers);
          gl.uniform1f(u.swirl, (rich ? 16 : 9) * pace);
          gl.uniform1f(u.dt, dt);
        });
        flow.turn();
        step("carry", flow.now, flow.now, flow.next, (u) => {
          gl.uniform1f(u.dt, dt);
          gl.uniform1f(u.keep, Math.exp(-dt * 0.35));
        });
        flow.turn();
        step("spread", flow.now, null, spread);
        for (let i = 0; i < size.rounds; i++) (step("press", press.now, spread, press.next), press.turn());
        step("settle", press.now, flow.now, flow.next);
        flow.turn();
        step("pour", ink.now, null, ink.next, (u) => {
          gl.uniform4fv(u.D, droppers);
          gl.uniform3fv(u.C, colours);
          gl.uniform1f(u.much, dt * (signal.music ? 1.1 + 4.5 * tune + 5 * hit : 0.25));
        });
        ink.turn();
        step("carry", ink.now, flow.now, ink.next, (u) => {
          gl.uniform1f(u.dt, dt);
          gl.uniform1f(u.keep, Math.exp(-dt * 0.3));
        });
        ink.turn();
        step("show", ink.now, null, null, (u) => {
          gl.uniform1f(u.lamp, lamp);
          gl.uniform1f(u.T, t % 100);
          gl.uniform1i(u.rich, rich ? 1 : 0);
          gl.uniform3f(u.deep, ...palette.second.map((v) => v * 0.09 + 0.008));
        });
      },
      dispose: view.dispose,
    };
  },
};
