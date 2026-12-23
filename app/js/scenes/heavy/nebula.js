// Nebula: a flight through lit clouds, worked out in depth for every pixel. Lamps in the cover's colours hang inside
// them and answer to the bass, the melody and the treble. For a real graphics card only.
import { modern } from "../../gl.js";
import { stops } from "../../palette.js";

const STEPS = 60,
  CLOUD = 0.6; // the clouds are soft, so they're drawn at this share of the size; the stars are drawn at all of it

const VOLUME = `
in vec2 uv; out vec4 o;
uniform highp sampler3D N; uniform sampler2D B; uniform bool first; uniform vec2 R; uniform vec3 eye, L[4], C[4]; uniform vec4 glow; uniform float T, roll, tick;
float cloud(vec3 p) {
  float big = texture(N, p * .055).r;
  float d = (big - .5) * 2.4 + (texture(N, p * .17 + vec3(0., T * .004, 0.)).r - .5) * 1.5 + (texture(N, p * .53).r - .5) * .75 + (texture(N, p * 1.7).r - .5) * .28;
  // a way through, so we never fly blind
  vec2 off = p.xy - vec2(sin(p.z * .11) * 1.6, cos(p.z * .09) * 1.1);
  return clamp(d * 2.3 - .30 - 1.0 * exp(-dot(off, off) * .7), 0., 1.);
}
void main() {
  vec2 p = (uv - .5) * vec2(R.x / R.y, 1.);
  float c = cos(roll), s = sin(roll);
  vec3 ray = normalize(vec3(mat2(c, -s, s, c) * p, .92));
  // start each ray a little differently, and let the eye do the smoothing
  float t = .15 + .30 * fract(fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) + tick);
  vec3 light = vec3(0.); float clear_ = 1.;
  for (int i = 0; i < ${STEPS} && clear_ > .02; i++) {
    vec3 at = eye + ray * t;
    float d = cloud(at), step_ = .16 + t * .035;
    if (d > .004) {
      vec3 here = vec3(0.);
      for (int k = 0; k < 4; k++) {
        vec3 to = L[k] - at; float far = dot(to, to);
        // one look towards the lamp: how much cloud is in the way?
        float shade = exp(-4.2 * cloud(at + to / sqrt(far) * .45));
        here += C[k] * glow[k] * shade / (.25 + far);
      }
      here += mix(C[1], C[3], .5) * .010;
      float stop = exp(-d * step_ * 3.4);
      light += clear_ * (1. - stop) * here * 2.6;
      clear_ *= stop;
    }
    t += step_;
  }
  o = vec4(light, clear_);
  if (!first) o = mix(texture(B, uv), o, .28); // the last few frames smooth out this one
}`;
const FINISH = `
in vec2 uv; out vec4 o; uniform sampler2D A; uniform vec2 R; uniform float lamp, T, roll, hat; uniform vec3 deep, near;
float h(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
void main() {
  vec4 v = texture(A, uv);
  vec2 p = (uv - .5) * vec2(R.x / R.y, 1.);
  float c = cos(roll), s = sin(roll); vec2 q = mat2(c, -s, s, c) * p;
  vec3 sky = deep * (.6 - .5 * length(p));
  for (int i = 0; i < 2; i++) {
    float size = i == 0 ? 90. : 38.; vec2 g = q * size + float(i) * 17., id = floor(g), f = fract(g) - .5;
    float r = h(id); vec2 at = (vec2(h(id + 3.), h(id + 7.)) - .5) * .7;
    sky += mix(vec3(1., .95, .88), near, h(id + 11.)) * step(.90, r) * smoothstep(.10, .0, length(f - at)) * (.35 + .65 * fract(r * 71.)) * (.7 + .8 * hat * h(id + floor(T * 3.)));
  }
  vec3 light = v.rgb + textureLod(A, uv, 4.).rgb * .22 + textureLod(A, uv, 6.).rgb * .20;
  vec3 c3 = light + sky * v.a;
  c3 = 1. - exp(-c3 * 1.55);
  c3 *= lamp * (1.12 - .55 * dot(p, p));
  o = vec4(c3 + (h(gl_FragCoord.xy + fract(T)) - .5) * .016, 1.);
}`;

// A block of soft noise that repeats, made once: a few sizes of blobs and swirls on top of each other.
let block;
function noise(n = 64) {
  if (block) return block;
  const out = new Float32Array(n ** 3);
  let weight = 0.55;
  for (const cells of [4, 8, 16, 32]) {
    const g = Float32Array.from({ length: cells ** 3 }, Math.random),
      at = (x, y, z) => g[((z % cells) * cells + (y % cells)) * cells + (x % cells)];
    for (let z = 0, i = 0; z < n; z++)
      for (let y = 0; y < n; y++)
        for (let x = 0; x < n; x++, i++) {
          const [fx, fy, fz] = [(x / n) * cells, (y / n) * cells, (z / n) * cells],
            [X, Y, Z] = [fx | 0, fy | 0, fz | 0],
            soft = (v) => v * v * (3 - 2 * v),
            [a, b, c] = [soft(fx - X), soft(fy - Y), soft(fz - Z)],
            mix = (p, q, t) => p + (q - p) * t;
          out[i] += weight * mix(mix(mix(at(X, Y, Z), at(X + 1, Y, Z), a), mix(at(X, Y + 1, Z), at(X + 1, Y + 1, Z), a), b), mix(mix(at(X, Y, Z + 1), at(X + 1, Y, Z + 1), a), mix(at(X, Y + 1, Z + 1), at(X + 1, Y + 1, Z + 1), a), b), c); // prettier-ignore
        }
    weight *= 0.5;
  }
  return (block = Uint8Array.from(out, (v) => Math.max(0, Math.min(255, v * 247))));
}

const ease = (from, to, dt, seconds) => from + (to - from) * (1 - Math.exp(-dt / seconds));

export default {
  id: "nebula",
  name: "Nebula",
  height: 1080,
  card: true,
  energy: 0.4,

  create({ canvas, signal, palette, pace }) {
    const view = modern(canvas),
      { gl } = view;
    if (!gl.getExtension("EXT_color_buffer_float")) throw new Error("This graphics card can’t draw light this finely");
    const volume = view.program(VOLUME),
      finish = view.program(FINISH),
      clouds = [0, 1].map(() => {
        const t = view.target(Math.round(canvas.width * CLOUD), Math.round(canvas.height * CLOUD), gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT); // prettier-ignore
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
        gl.generateMipmap(gl.TEXTURE_2D);
        return t;
      });
    const solid = gl.createTexture();
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_3D, solid);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.R8, 64, 64, 64, 0, gl.RED, gl.UNSIGNED_BYTE, noise());
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    const colours = stops(palette.list.length > 1 ? palette : { list: [palette.accent, palette.second] }),
      lamps = new Float32Array(12);
    volume.use();
    gl.uniform1i(volume.u.N, 1);
    gl.uniform1i(volume.u.B, 0);
    gl.uniform3fv(
      volume.u.C,
      [0, 2, 4, 1].flatMap((i) => [...colours.slice(i * 3, i * 3 + 3)]),
    );
    let z = Math.random() * 60,
      clock = Math.random() * 60,
      bass = 0,
      tune = 0,
      hat = 0,
      lamp = 0,
      tick = 0,
      first = true;
    return {
      frame(t, dt) {
        const e = signal.env(0);
        bass = ease(bass, e.kick, dt, e.kick > bass ? 0.07 : 0.45);
        tune = ease(tune, e.horn, dt, 0.4);
        hat = ease(hat, e.hat, dt, 0.12);
        lamp = ease(lamp, signal.music ? 1 : 0.35, dt, 1.5);
        clock += dt * pace;
        z += dt * pace * (signal.music ? 0.35 + 0.5 * tune + 0.25 * bass : 0.12);
        tick = (tick + 0.618034) % 1;
        const eye = [Math.sin(z * 0.11) * 1.6, Math.cos(z * 0.09) * 1.1, z],
          roll = 0.25 * Math.sin(clock * 0.05);
        for (let i = 0; i < 4; i++) {
          const far = 2.2 + i * 1.7 + 0.8 * Math.sin(clock * 0.13 + i * 2),
            a = clock * (0.11 + 0.03 * i) + i * 1.9;
          lamps.set([eye[0] + Math.cos(a) * (0.9 + 0.35 * i), eye[1] + Math.sin(a * 1.2) * (0.7 + 0.25 * i), z + far], i * 3); // prettier-ignore
        }
        gl.disable(gl.BLEND);
        volume.use();
        gl.uniform2f(volume.u.R, clouds[0].w, clouds[0].h);
        gl.uniform3fv(volume.u.eye, eye);
        gl.uniform3fv(volume.u.L, lamps);
        gl.uniform4f(volume.u.glow, 0.45 + 2.3 * bass, 0.4 + 1.5 * tune, 0.5 + 1.2 * bass, 0.35 + 1.1 * hat);
        gl.uniform1f(volume.u.T, clock);
        gl.uniform1f(volume.u.roll, roll);
        gl.uniform1f(volume.u.tick, tick);
        gl.uniform1i(volume.u.first, first ? 1 : 0);
        first = false;
        view.bind(0, clouds[0].texture);
        view.fill(clouds[1]);
        clouds.reverse();
        view.bind(0, clouds[0].texture);
        gl.generateMipmap(gl.TEXTURE_2D);
        finish.use();
        gl.uniform1i(finish.u.A, 0);
        gl.uniform2f(finish.u.R, canvas.width, canvas.height);
        gl.uniform1f(finish.u.lamp, lamp);
        gl.uniform1f(finish.u.T, t % 100);
        gl.uniform1f(finish.u.roll, roll);
        gl.uniform1f(finish.u.hat, hat);
        gl.uniform3fv(finish.u.near, palette.accent);
        gl.uniform3f(finish.u.deep, ...palette.second.map((v) => v * 0.13 + 0.006));
        view.fill();
      },
      dispose: view.dispose,
    };
  },
};
