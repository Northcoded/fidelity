// Dust: the cover as 53,000 grains, or 230,000 with a graphics card. They gather into the picture, scatter into the grooves of a spinning record,
// settle as a landscape the music raises, and gather again.
import { stops } from "../palette.js";

const PI = 230, // grains along each edge of the cover, on a Pi
  CARD = 480, // and with a graphics card
  STAY = { cover: 11, disc: 20, land: 20 }, // seconds spent as each
  MOVE = 5; // seconds to get from one to the next

const VERTEX = `
precision highp float;
attribute vec2 uv;
attribute vec4 dice;
attribute vec3 ink;
uniform vec3 now, next;      // which form: cover, disc, land
uniform float go, T, spin, bass, tune, lamp, scale;
uniform sampler2D sound;
varying vec3 tint;

vec3 shape(vec3 which) {
  if (which.x > .5) return vec3((uv.x - .5) * 860., (.5 - uv.y) * 860., 0.);
  if (which.y > .5) {
    float ring = (floor(uv.y * 80.) + .5) / 80., a = uv.x * 6.28318 + spin + dice.x * .026, r = 170. + ring * 640.;
    float groove = texture2D(sound, vec2(ring * .55, .25)).r;
    return vec3(cos(a) * r, sin(a) * r * .5 + groove * 110. - 40., sin(a) * r * .8);
  }
  float far = uv.y, x = (uv.x - .5) * 2.;
  float heard = texture2D(sound, vec2(far * .8, .25)).r, high = texture2D(sound, vec2(far * .8, .75)).r;
  float middle = heard * 300. * exp(-pow(x * 2.2 + sin(far * 5. + T * .13) * .5, 2.));
  float sides = high * 170. * exp(-pow(abs(x) * 2.6 - 1.5, 2.));
  return vec3(x * (1150. + 1100. * far), -330. + middle + sides + 190. * far, -620. + far * 2000.);
}

void main() {
  float late = dice.y * .55, m = smoothstep(late, late + .45, go), loose = sin(m * 3.14159);
  vec3 p = mix(shape(now), shape(next), m);
  // on the way, they swirl
  vec3 s = dice.xyz * 6.28318;
  p += loose * (90. + 260. * dice.w) * vec3(sin(s.x + T * .7 + p.y * .004), cos(s.y + T * .6 + p.x * .004), sin(s.z + T * .5));
  // in place, the bass shakes a few of them off
  p += pow(dice.w, 6.) * bass * 150. * vec3(sin(s.x + T * 1.1), cos(s.y + T * .9), sin(s.z));
  p += (dice.xyz - .5) * (4. + 10. * tune);
  float flatness = mix(now.x, next.x, m), turn = .16 * sin(T * .11) * (1. - .7 * flatness);
  p.xz = mat2(cos(turn), -sin(turn), sin(turn), cos(turn)) * p.xz;
  float depth = 1400. / (1400. + p.z);
  gl_Position = vec4(p.x * depth / 960., p.y * depth / 540., 0., 1.);
  gl_PointSize = max(1., (mix(2.8 + 2.4 * dice.w, 4.6, flatness) + 2. * bass * dice.w) * depth * scale);
  float haze = mix(1., clamp(1.25 - p.z / 1500., .05, 1.), mix(now.z, next.z, m));
  tint = ink * lamp * haze * (mix(.95, 1.05, flatness) + .7 * bass * (1. - flatness) + loose * .25);
}`;
const FRAGMENT = `
precision mediump float;
varying vec3 tint;
void main() {
  float a = smoothstep(.5, .3, length(gl_PointCoord - .5));
  gl_FragColor = vec4(tint * a, a);
}`;

// Every grain's colour: the cover's own, or the palette when there is no picture.
function colours(record, palette, SIDE) {
  const out = new Float32Array(SIDE * SIDE * 3);
  if (record?.image) {
    const c = Object.assign(document.createElement("canvas"), { width: SIDE, height: SIDE }),
      ctx = c.getContext("2d");
    ctx.drawImage(record.image, 0, 0, SIDE, SIDE);
    const d = ctx.getImageData(0, 0, SIDE, SIDE).data;
    for (let i = 0; i < SIDE * SIDE; i++) {
      const rgb = [d[i * 4] / 255, d[i * 4 + 1] / 255, d[i * 4 + 2] / 255];
      // Black grains would be holes in the disc and the landscape, so nothing is quite black.
      const dark = Math.max(...rgb) < 0.09;
      for (let k = 0; k < 3; k++) out[i * 3 + k] = dark ? rgb[k] * 0.5 + palette.second[k] * 0.13 : rgb[k];
    }
    return out;
  }
  const p = stops(palette.list.length > 1 ? palette : { list: [palette.accent, palette.second] });
  for (let i = 0; i < SIDE * SIDE; i++) {
    const s = Math.floor(Math.random() * 5) * 3;
    for (let k = 0; k < 3; k++) out[i * 3 + k] = p[s + k];
  }
  return out;
}

const ease = (from, to, dt, seconds) => from + (to - from) * (1 - Math.exp(-dt / seconds));

export default {
  id: "dust",
  name: "Dust",
  height: 1080,
  resizes: false,
  card: true,
  energy: 0.6,

  create({ canvas, signal, palette, record, rich }) {
    const gl = canvas.getContext("webgl", { alpha: false, antialias: false, depth: false });
    if (!gl) throw new Error("This browser has no WebGL");
    const program = gl.createProgram();
    for (const [type, source] of [
      [gl.VERTEX_SHADER, VERTEX],
      [gl.FRAGMENT_SHADER, FRAGMENT],
    ]) {
      const s = gl.createShader(type);
      gl.shaderSource(s, source);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error("Shader: " + gl.getShaderInfoLog(s));
      gl.attachShader(program, s);
    }
    gl.linkProgram(program);
    gl.useProgram(program);

    const SIDE = rich ? CARD : Math.round(PI * Math.min(1, canvas.height / 900)),
      N = SIDE * SIDE,
      uv = new Float32Array(N * 2);
    for (let i = 0; i < N; i++) uv.set([((i % SIDE) + 0.5) / SIDE, (Math.floor(i / SIDE) + 0.5) / SIDE], i * 2);
    for (const [name, data, size] of [
      ["uv", uv, 2],
      ["dice", Float32Array.from({ length: N * 4 }, Math.random), 4],
      ["ink", colours(record, palette, SIDE), 3],
    ]) {
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
      const at = gl.getAttribLocation(program, name);
      gl.enableVertexAttribArray(at);
      gl.vertexAttribPointer(at, size, gl.FLOAT, false, 0, 0);
    }
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    for (const f of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, f, gl.LINEAR);
    for (const w of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, w, gl.CLAMP_TO_EDGE);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.clearColor(0.022, 0.022, 0.019, 1);

    const H = 128,
      sound = new Uint8Array(H * 2), // the last few seconds: bass on the first row, treble on the second
      order = record?.image ? ["cover", "disc", "land"] : ["disc", "land"],
      which = { cover: [1, 0, 0], disc: [0, 1, 0], land: [0, 0, 1] },
      u = Object.fromEntries(
        "now next go T spin bass tune lamp scale".split(" ").map((n) => [n, gl.getUniformLocation(program, n)]),
      );
    let form = 0,
      held = 0,
      spin = 0,
      bass = 0,
      tune = 0,
      lamp = 0;
    return {
      frame(t, dt) {
        held += dt;
        if (held > STAY[order[form]] + MOVE) {
          form = (form + 1) % order.length;
          held = 0;
        }
        const e = signal.env(0);
        bass = ease(bass, e.kick, dt, e.kick > bass ? 0.03 : 0.25);
        tune = ease(tune, e.horn, dt, 0.4);
        lamp = ease(lamp, signal.music ? 1 : 0.35, dt, 1);
        spin += dt * (signal.music ? 1.2 : 0.17); // a third of a record's speed: the real thing is too quick to look at
        for (let i = 0; i < H; i++) {
          const past = signal.env((i / H) * 4.6);
          sound[i] = Math.min(255, 255 * (0.72 * past.kick + 0.38 * past.horn));
          sound[H + i] = Math.min(255, 255 * (0.6 * past.hat + 0.35 * past.horn));
        }
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.LUMINANCE, H, 2, 0, gl.LUMINANCE, gl.UNSIGNED_BYTE, sound);
        gl.uniform3fv(u.now, which[order[form]]);
        gl.uniform3fv(u.next, which[order[(form + 1) % order.length]]);
        const go = Math.max(0, (held - STAY[order[form]]) / MOVE);
        const values = {
          go,
          T: t % 1000,
          spin: spin % 6.28318,
          bass,
          tune,
          lamp,
          scale: (canvas.height / 1080) * (rich ? 0.62 : 1),
        };
        for (const k in values) gl.uniform1f(u[k], values[k]);
        gl.viewport(0, 0, canvas.width, canvas.height);
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.drawArrays(gl.POINTS, 0, N);
      },
      dispose: () => gl.getExtension("WEBGL_lose_context")?.loseContext(),
    };
  },
};
