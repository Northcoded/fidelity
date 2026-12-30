// Liquid: a light show of oil and ink on a projector. Slow by nature; the bass swells the drops.
import { fullscreenShader } from "../gl.js";
import { stops, HOUSE } from "../palette.js";

// R canvas size, T time, F how far the ink has flowed, K bass, M melody, L brightness, P palette
const SHADER = `
precision highp float;
uniform vec2 R;
uniform float T, F, K, M, L;
uniform vec3 P[5];

vec3 pal(float x) {
  x = min(1. - abs(1. - 2. * fract(x)), .999) * 4.; // there and back again, so it never jumps
  vec3 c = mix(P[0], P[1], smoothstep(.1, .9, x));
  c = mix(c, P[2], smoothstep(1.1, 1.9, x));
  c = mix(c, P[3], smoothstep(2.1, 2.9, x));
  return mix(c, P[4], smoothstep(3.1, 3.9, x));
}
vec2 h2(vec2 p) { return fract(sin(vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)))) * 43758.5453); }

// Folding the plane over itself a few times is what makes it look poured.
vec2 pour(vec2 q, float t) {
  float a = .55;
  for (int i = 0; i < FOLDS; i++) {
    float n = float(i) + 1.;
    q += a * sin(q.yx * (1.05 + .42 * n) + vec2(t * (.31 + .05 * n), t * (.23 + .07 * n)) + n * vec2(1.7, 4.1));
    a *= .78;
  }
  return q;
}

void main() {
  vec2 p = (gl_FragCoord.xy - .5 * R) / R.y;
  vec2 q = pour(p * 1.9, F);

  // the bath: two inks that never quite mix
  float v = .5 + .5 * sin(q.x * 1.3 + q.y * .7), w = .5 + .5 * sin(q.y * 1.7 - q.x * .5 + 2.);
  float seam = abs(sin(q.x * 1.15 - q.y * .9));
  vec3 c = pal(v * .5) * (.25 + .75 * w * w);
  c *= .28 + .72 * smoothstep(.0, .22, seam);
  c += pal(v * .5 + .3) * pow(1. - seam, 14.) * (.12 + .5 * M);

  // the drops
  vec2 g = q * .62 + p * 1.5 + vec2(F * .05, -F * .03), cell = floor(g), f = fract(g);
  float best = 9., all = 0.; vec2 to = vec2(0.); vec3 dye = vec3(0.);
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 o = vec2(float(x), float(y)), r = h2(cell + o);
    vec2 d = o + .5 + .36 * sin(F * (.25 + .3 * r) + 6.283 * r) - f;
    float e = length(d) - (.13 + .24 * r.x * r.x) * (1. + .30 * K);
    float k = exp(-22. * e); // drops that touch run together
    all += k;
    dye += k * pal(r.y + v * .15);
    if (e < best) { best = e; to = d; }
  }
  best = -log(all) / 22.;
  float drop = smoothstep(.012, -.012, best), rim = exp(-pow(best / .028, 2.));
  vec3 ink = dye / all * (.55 + .6 * smoothstep(-.3, 0., best) + .35 * K);
  ink += vec3(1., .97, .9) * .55 * exp(-pow(length(to + vec2(.06, -.08)) / .055, 2.));
  c = mix(c, ink, drop * .88);
  c *= 1. - .75 * rim;

  // the lamp: brighter in the middle, as it would be on a wall
  c *= (1.18 - .75 * dot(p, p)) * L;
  c = c / (1. + c * .4) * 1.25;
  c += (fract(sin(dot(mod(gl_FragCoord.xy, 256.), vec2(12.9898, 78.233)) + T) * 43758.5453) - .5) * .02;
  gl_FragColor = vec4(c, 1.);
}`;

const ease = (from, to, dt, seconds) => from + (to - from) * (1 - Math.exp(-dt / seconds));

export default {
  id: "liquid",
  name: "Liquid",
  height: 720, // it is soft all over, so nobody will miss the pixels
  resizes: true,
  card: true,
  energy: 0.25,

  create({ canvas, signal, palette, rich, pace }) {
    const view = fullscreenShader(canvas, SHADER.replace("FOLDS", rich ? "5" : "3"), "R T F K M L P");
    const { gl, u } = view;
    gl.uniform3fv(u.P, stops(palette.list.length > 1 ? palette : { list: [palette.accent, palette.second] }));
    let flow = Math.random() * 200,
      bass = 0,
      tune = 0,
      lamp = 0.3;
    return {
      artwork(album) {
        palette=album?.palette || HOUSE;
        const next=stops(palette.list.length > 1 ? palette : {list:[palette.accent,palette.second]});
        gl.uniform3fv(u.P, next);
      },
      frame(t, dt) {
        const now = signal.env(0);
        bass = ease(bass, now.kick, dt, now.kick > bass ? 0.05 : 0.35);
        tune = ease(tune, now.horn, dt, 0.4);
        lamp = ease(lamp, signal.music ? 1 : 0.3, dt, 1.2);
        flow += dt * pace * (signal.music ? 0.35 + 0.5 * tune + 0.35 * bass : 0.12);
        gl.uniform2f(u.R, canvas.width, canvas.height);
        gl.uniform1f(u.T, t % 100);
        gl.uniform1f(u.F, flow);
        gl.uniform1f(u.K, bass);
        gl.uniform1f(u.M, tune);
        gl.uniform1f(u.L, lamp);
        view.draw();
      },
      dispose: view.dispose,
    };
  },
};
