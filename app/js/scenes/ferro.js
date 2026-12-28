// Ferro: a ball of black liquid metal, pulled into spikes by the music as a magnet would. It only shows colour by
// what it reflects, and what it reflects is the cover's palette.
import { modern } from "../gl.js";
import { stops, HOUSE } from "../palette.js";

// The surface, used by both shaders: how far it stands out in direction d. H is the sound of the last seconds.
const SURFACE = `
uniform float T, K, M; uniform sampler2D H;
float lift(vec3 d) {
  vec3 q = d * 7.4 + vec3(0., T * .22, T * .13);
  vec3 w = q + .35 * sin(q.yzx * .7 + T * .3);
  float f = (sin(w.x) * cos(w.y) + sin(w.y) * cos(w.z) + sin(w.z) * cos(w.x)) * .6;
  float spike = pow(max(0., f), 2.6);
  float from = acos(clamp(d.y, -1., 1.)) / 3.14159; // sound runs from the top down
  float heard = texture(H, vec2(from * .5, .25)).r, high = texture(H, vec2(from * .5, .75)).r;
  float swell = .045 * sin(d.x * 2.3 + T * .7) * sin(d.y * 2.9 - T * .5) + .03 * sin(d.z * 3.7 + T * .9);
  return 1. + swell * (.6 + M) + spike * (.05 + .62 * heard) + .035 * high * sin(q.x * 3.1) * sin(q.y * 2.7) * sin(q.z * 2.9) + .05 * K;
}
vec3 facing(vec3 d, float e) {
  vec3 a = normalize(abs(d.y) < .9 ? cross(d, vec3(0., 1., 0.)) : cross(d, vec3(1., 0., 0.))), b = cross(d, a);
  vec3 p = d * lift(d), pa = normalize(d + a * e), pb = normalize(d + b * e);
  return normalize(cross(pa * lift(pa) - p, pb * lift(pb) - p));
}`;
const VERTEX = `precision highp float;
in vec3 at; uniform mat3 turn; uniform float grow, shift; uniform bool rich; out vec3 where, dir, normal;
${SURFACE}
void main() {
  dir = normalize(at);
  vec3 p = turn * (dir * lift(dir));
  normal = rich ? dir : turn * facing(dir, .02);
  where = p;
  float z = 4.6 - p.z;
  gl_Position = vec4((p.x + shift) * grow * .5625, p.y * grow, (z - 4.) * .4 * z * .5, z);
}`;
const FRAGMENT = `
in vec3 where, dir, normal; out vec4 o; uniform vec3 P[5]; uniform mat3 turn; uniform float L; uniform bool rich;
${SURFACE}
vec3 pal(float x) { x = min(1. - abs(1. - 2. * fract(x)), .999) * 4.; int i = int(x); return mix(P[i], P[i + 1], smoothstep(.1, .9, fract(x))); }
// a dark studio with long lamps in the cover's colours
vec3 studio(vec3 r) {
  float up = r.y * .5 + .5, round_ = atan(r.x, r.z) / 6.28318;
  float lamps = pow(.5 + .5 * sin(round_ * 25.13 + 1.2 * sin(up * 5. + T * .2)), 9.);
  vec3 c = pal(round_ * 1.5 + T * .012) * lamps * smoothstep(.05, .4, up) * smoothstep(1., .72, up) * 4.6;
  c += pal(.15 + T * .01) * pow(max(0., r.y), 4.) * 2.6;
  c += pal(.7) * smoothstep(.16, .0, abs(r.y + .12)) * .45;
  c += P[0] * .30 * smoothstep(-.2, 1., -r.y);
  return c;
}
void main() {
  vec3 n = normalize(rich ? turn * facing(normalize(dir), .012) : normal), v = normalize(vec3(0., 0., 4.6) - where);
  n = normalize(n + v * max(0., .02 - dot(n, v))); // round the very edge it can look away from us
  float edge = pow(1. - max(0., dot(n, v)), 4.);
  vec3 r = reflect(-v, n), c = studio(r) * (.62 + 1.1 * edge);
  if (rich) { vec3 r2 = reflect(-v, normalize(n + .08 * vec3(sin(dir.y * 90.), 0., cos(dir.x * 90.)) * .15)); c = mix(c, studio(r2) * (.62 + 1.1 * edge), .35); }
  c += vec3(1., .97, .92) * pow(max(0., dot(n, normalize(v + normalize(vec3(-.5, .9, .7))))), 160.) * 1.3;
  c *= .35 + .65 * smoothstep(.72, 1.15, length(where)); // the valleys see less light
  c *= L;
  o = vec4(1. - exp(-c * 1.5), 1.);
}`;
const BACK = `
in vec2 uv; out vec4 o; uniform vec3 near, away; uniform float L, K, T, shift;
void main() {
  vec2 p = (uv - .5) * vec2(1.7778, 1.); p.x -= shift;
  float d = length(p);
  vec3 c = near * exp(-d * d * 5.5) * (.30 + .22 * K) + away * exp(-pow(length(p - vec2(0., -.62)) * 1.3, 2.) * 3.) * .30;
  c += (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233)) + T) * 43758.5453) - .5) * .012;
  o = vec4(vec3(.018, .018, .016) + c * L, 1.);
}`;

// A cube blown up into a ball: no pinched poles, and as fine as asked.
function ball(n) {
  const points = new Float32Array(6 * (n + 1) ** 2 * 3),
    corners = new Uint32Array(6 * n * n * 6);
  let i = 0,
    k = 0;
  for (let face = 0; face < 6; face++) {
    const first = i / 3,
      axis = face >> 1,
      sign = face & 1 ? 1 : -1;
    for (let y = 0; y <= n; y++)
      for (let x = 0; x <= n; x++) {
        const v = [0, 0, 0];
        v[axis] = sign;
        v[(axis + 1) % 3] = Math.tan(((x / n) * 2 - 1) * 0.7854);
        v[(axis + 2) % 3] = Math.tan(((y / n) * 2 - 1) * 0.7854);
        points.set(v, i);
        i += 3;
      }
    for (let y = 0; y < n; y++)
      for (let x = 0; x < n; x++) {
        const a = first + y * (n + 1) + x;
        corners.set([a, a + 1, a + n + 1, a + 1, a + n + 2, a + n + 1], k);
        k += 6;
      }
  }
  return { points, corners };
}

const ease = (from, to, dt, seconds) => from + (to - from) * (1 - Math.exp(-dt / seconds));

export default {
  id: "ferro",
  name: "Ferro",
  height: 1080,
  resizes: true,
  card: true,
  energy: 0.7,

  create({ canvas, signal, palette, rich, pace }) {
    const view = modern(canvas, { antialias: true }),
      { gl } = view,
      metal = view.program(FRAGMENT, VERTEX),
      back = view.program(BACK),
      { points, corners } = ball(rich ? 150 : 56),
      mesh = gl.createVertexArray();
    gl.bindVertexArray(mesh);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, points, gl.STATIC_DRAW);
    const at = gl.getAttribLocation(metal.id, "at");
    gl.enableVertexAttribArray(at);
    gl.vertexAttribPointer(at, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, corners, gl.STATIC_DRAW);
    metal.use();
    gl.uniform3fv(metal.u.P, stops(palette.list.length > 1 ? palette : { list: [palette.accent, palette.second] }));
    gl.uniform1i(metal.u.rich, rich ? 1 : 0);
    gl.uniform1i(metal.u.H, 0);
    gl.activeTexture(gl.TEXTURE0);
    view.texture();
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    const N = 128,
      sound = new Uint8Array(N * 2);
    let clock = Math.random() * 100,
      bass = 0,
      tune = 0,
      lamp = 0;
    return {
      artwork(album) {
        palette=album?.palette || HOUSE;
        const next=stops(palette.list.length > 1 ? palette : {list:[palette.accent,palette.second]});
        metal.use(); gl.uniform3fv(metal.u.P, next);
      },
      frame(t, dt) {
        const e = signal.env(0);
        bass = ease(bass, e.kick, dt, e.kick > bass ? 0.04 : 0.25);
        tune = ease(tune, e.horn, dt, 0.4);
        lamp = ease(lamp, signal.music ? 1 : 0.4, dt, 1.2);
        clock += dt * pace * (signal.music ? 0.8 + 0.8 * tune : 0.3);
        for (let i = 0; i < N; i++) {
          const past = signal.env((i / N) * 2.4);
          sound[i] = Math.min(255, 255 * (0.75 * past.kick + 0.35 * past.horn));
          sound[N + i] = Math.min(255, 255 * past.hat);
        }
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, N, 2, 0, gl.RED, gl.UNSIGNED_BYTE, sound);
        const shift = 0.1 * Math.sin(clock * 0.05); // never quite in the same place, for the sake of the screen
        gl.disable(gl.DEPTH_TEST);
        back.use();
        gl.uniform3fv(back.u.near, palette.accent);
        gl.uniform3fv(back.u.away, palette.second);
        for (const [k, v] of [["L", lamp], ["K", bass], ["T", t % 100], ["shift", shift * 0.5]]) gl.uniform1f(back.u[k], v); // prettier-ignore
        view.fill();
        gl.enable(gl.DEPTH_TEST);
        gl.clear(gl.DEPTH_BUFFER_BIT);
        metal.use();
        const [a, b] = [clock * 0.16, 0.35 * Math.sin(clock * 0.11)],
          [ca, sa, cb, sb] = [Math.cos(a), Math.sin(a), Math.cos(b), Math.sin(b)];
        gl.uniformMatrix3fv(metal.u.turn, false, [ca, sa * sb, -sa * cb, 0, cb, sb, sa, -ca * sb, ca * cb]);
        for (const [k, v] of [["T", clock], ["K", bass], ["M", tune], ["L", lamp], ["grow", 3.05], ["shift", shift]]) gl.uniform1f(metal.u[k], v); // prettier-ignore
        gl.bindVertexArray(mesh);
        gl.drawElements(gl.TRIANGLES, corners.length, gl.UNSIGNED_INT, 0);
      },
      dispose: view.dispose,
    };
  },
};
