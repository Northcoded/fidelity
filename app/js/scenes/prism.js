// Prism: the cover in a hall of mirrors. The mirrors turn slowly; the bass leans on them.
import { modern } from "../gl.js";
import { stops } from "../palette.js";

// R canvas size, T time, Z zoom, A angle of the mirrors, K bass, M melody, L brightness, S shape, I cover, P palette
const SHADER = `
in vec2 uv; out vec4 o;
uniform vec2 R; uniform float T, Z, A, K, M, L, S; uniform sampler2D I; uniform vec3 P[5]; uniform bool rich, blank;

mat2 rot(float a) { float c = cos(a), s = sin(a); return mat2(c, -s, s, c); }
vec3 pal(float x) {
  x = min(1. - abs(1. - 2. * fract(x)), .999) * 4.;
  int i = int(x);
  return mix(P[i], P[i + 1], smoothstep(.1, .9, fract(x)));
}
vec3 look(vec2 q, float blur) {
  if (blank) return pal(q.x * .6 + q.y * .35) * (.45 + .55 * sin(q.x * 9. + 5. * sin(q.y * 6.)) * .5 + .4);
  return textureLod(I, q, blur).rgb;
}
void main() {
  vec2 p = (gl_FragCoord.xy - .5 * R) / R.y * Z;
  float far = length(p);
  // fold the room over itself; every fold is a mirror
  float sides = S, a = atan(p.y, p.x) + A * .35, w = 6.28318 / sides;
  a = abs(mod(a, w) - w * .5);
  vec2 q = far * vec2(cos(a), sin(a));
  float seam = 9., size = 1.;
  for (int i = 0; i < 3; i++) {
    q = abs(q) - vec2(.46, .27) * size;
    seam = min(seam, min(abs(q.x), abs(q.y)));
    q *= rot(A + float(i) * .61);
    size *= .72;
  }
  vec2 at = q * .85 + .5 + .22 * vec2(sin(T * .061), cos(T * .047));
  float blur = far * .6;
  vec3 c;
  if (rich) { // glass splits light a little, more towards the edges
    vec2 off = normalize(q + 1e-4) * (.004 + .010 * far * (1. + K));
    c = vec3(look(at + off, blur).r, look(at, blur).g, look(at - off, blur).b);
    c += .35 * look(at, 5.5) * (.4 + K);
  } else c = look(at, blur);
  // the edges of the mirrors
  float line = smoothstep(.0035, .0, seam);
  c *= .55 + .45 * smoothstep(.0, .09, seam);
  c += pal(far * .4 - T * .03) * line * (.05 + .30 * M);
  // a ring of light goes out with the bass
  c *= 1.05 + .45 * K * exp(-pow((far - .25 - .5 * K) / .35, 2.)) + .30 * M;
  c *= L * (1.12 - .42 * dot(p, p) / (Z * Z));
  o = vec4(c / (1. + c * .18), 1.);
}`;

const ease = (from, to, dt, seconds) => from + (to - from) * (1 - Math.exp(-dt / seconds));

export default {
  id: "prism",
  name: "Prism",
  height: 1080,
  resizes: true,
  card: true,
  energy: 0.55,

  create({ canvas, signal, palette, record, rich, pace }) {
    const view = modern(canvas),
      { gl } = view,
      { use, u } = view.program(SHADER);
    use();
    gl.uniform3fv(u.P, stops(palette.list.length > 1 ? palette : { list: [palette.accent, palette.second] }));
    gl.uniform1i(u.rich, rich ? 1 : 0);
    gl.uniform1i(u.blank, record?.image ? 0 : 1);
    gl.uniform1f(u.S, [6, 8, 10][Math.floor(Math.random() * 3)]);
    gl.uniform1i(u.I, 0);
    gl.activeTexture(gl.TEXTURE0);
    view.texture({ wrap: gl.MIRRORED_REPEAT, min: gl.LINEAR_MIPMAP_LINEAR });
    if (record?.image) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, record.image);
    else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
    gl.generateMipmap(gl.TEXTURE_2D);
    let clock = Math.random() * 100,
      angle = Math.random() * 6,
      bass = 0,
      tune = 0,
      lamp = 0;
    return {
      frame(t, dt) {
        const e = signal.env(0);
        bass = ease(bass, e.kick, dt, e.kick > bass ? 0.05 : 0.4);
        tune = ease(tune, e.horn, dt, 0.5);
        lamp = ease(lamp, signal.music ? 1 : 0.3, dt, 1.2);
        const speed = pace * (signal.music ? 1 : 0.25);
        clock += dt * speed;
        angle += dt * speed * (0.035 + 0.09 * tune);
        gl.uniform2f(u.R, canvas.width, canvas.height);
        gl.uniform1f(u.T, clock);
        gl.uniform1f(u.Z, 1.25 + 0.18 * Math.sin(clock * 0.07) - 0.07 * bass);
        gl.uniform1f(u.A, angle);
        gl.uniform1f(u.K, bass);
        gl.uniform1f(u.M, tune);
        gl.uniform1f(u.L, lamp);
        view.fill();
      },
      dispose: view.dispose,
    };
  },
};
