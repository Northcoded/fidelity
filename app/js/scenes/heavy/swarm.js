// Swarm: a million sparks in the cover's colours, every one of them moved by the graphics card on every frame. They
// stream around each other, burst with the bass, and now and then gather into the cover. For a real graphics card only.
import { modern } from "../../gl.js";
import { stops } from "../../palette.js";

const SIDE = 1024, // 1024 x 1024 sparks
  ROAM = 26, // seconds loose, then
  GATHER = 11; // seconds as the cover

const MOVE = `
in vec2 uv; layout(location = 0) out vec4 place; layout(location = 1) out vec4 speed;
uniform highp sampler2D A, B; uniform float T, dt, K, M, hit, gather, loose;
vec3 h3(vec2 p) { vec3 q = vec3(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)), dot(p, vec2(419.2, 371.9))); return fract(sin(q) * 43758.5453); }
// a flow that swirls and never piles up
vec3 field(vec3 p) {
  vec3 q = p * 1.15 + vec3(0., 0., T * .11);
  vec3 a = vec3(sin(q.z * 1.7 + T * .13) + cos(q.y * 1.3), sin(q.x * 1.7 - T * .17) + cos(q.z * 1.3), sin(q.y * 1.7 + T * .11) + cos(q.x * 1.3));
  q = p * 2.9 + a * .5;
  vec3 b = vec3(sin(q.z * 1.7) + cos(q.y * 1.3), sin(q.x * 1.7) + cos(q.z * 1.3), sin(q.y * 1.7) + cos(q.x * 1.3));
  return a + .55 * b;
}
void main() {
  vec4 p = texture(A, uv), v = texture(B, uv);
  vec3 dice = h3(uv * 977.), flow = field(p.xyz);
  float r = length(p.xz) + 1e-3;
  vec3 round_ = vec3(-p.z, 0., p.x) / r;
  // stay in a wide ring
  vec3 want = flow * (.30 + .55 * M) + round_ * (.55 + .5 * K) / (.45 + r);
  want += vec3(p.x, 0., p.z) / r * (1.15 + .5 * dice.x + .25 * sin(T * .2 + dice.y * 6.) - r) * .8;
  want.y -= p.y * (.55 + .4 * dice.z);
  vec3 pull = (want - v.xyz) * 1.9;
  pull += normalize(p.xyz + (dice - .5) * .6) * hit * (4. + 22. * pow(dice.x, 5.));
  // the cover, one spark for every point of it
  vec3 home = vec3((uv.x - .5) * 1.72, (.5 - uv.y) * 1.72, 0.);
  float mine = smoothstep(dice.y * .5, dice.y * .5 + .5, gather);
  pull = mix(pull, (home - p.xyz) * 26. - v.xyz * 8.5 + flow * .25 * M, mine);
  v.xyz += pull * dt;
  v.xyz = clamp(v.xyz, -5., 5.);
  p.xyz += v.xyz * dt;
  place = vec4(p.xyz, mine); speed = v;
}`;
const SPARK = `precision highp float;
uniform highp sampler2D A, B; uniform sampler2D I; uniform vec4 turn; uniform float size, glow, K; uniform vec3 P[5]; uniform bool blank;
out vec3 tint;
vec3 pal(float x) { x = min(1. - abs(1. - 2. * fract(x)), .999) * 4.; int i = int(x); return mix(P[i], P[i + 1], smoothstep(.1, .9, fract(x))); }
void main() {
  ivec2 at = ivec2(gl_VertexID % ${SIDE}, gl_VertexID / ${SIDE});
  vec4 p = texelFetch(A, at, 0); vec3 v = texelFetch(B, at, 0).xyz;
  float flat_ = p.w;
  vec2 cs = mix(turn.xy, vec2(1., 0.), flat_), ts = mix(turn.zw, vec2(1., 0.), flat_);
  vec3 q = vec3(cs.x * p.x - cs.y * p.z, p.y, cs.y * p.x + cs.x * p.z);
  q = vec3(q.x, ts.x * q.y - ts.y * q.z, ts.y * q.y + ts.x * q.z);
  float z = 2.55 - q.z;
  gl_Position = z < .15 ? vec4(2., 2., 2., 1.) : vec4(q.x * 2.3 * .5625, q.y * 2.3, 0., z);
  gl_PointSize = clamp(size * mix(2.1 / z, 1.35, flat_), 1., 9.);
  vec2 uv = (vec2(at) + .5) / ${SIDE}.;
  vec3 c = blank ? P[int(fract(sin(dot(uv, vec2(12.9, 78.2))) * 4375.5) * 4.99)] : texture(I, uv).rgb;
  // loose, the sparks near each other share a colour; mixed at random they would only look grey
  vec3 near = pal(atan(p.z, p.x) / 6.28318 + length(p.xz) * .22 + p.y * .3);
  c = mix(mix(near, c, .22) * 1.15, c, flat_);
  float quick = min(1.5, length(v) * .55);
  tint = c * glow * mix(.20 + .44 * quick + .28 * K, .60, flat_) * mix(clamp(2.6 / z, .3, 2.2), 1., flat_);
}`;
const DOT = `in vec3 tint; out vec4 o; void main() { vec2 d = gl_PointCoord - .5; o = vec4(tint * smoothstep(.5, .1, length(d)), 1.); }`;
const FINISH = `
in vec2 uv; out vec4 o; uniform sampler2D A; uniform float lamp, T; uniform vec3 deep;
void main() {
  vec3 c = texture(A, uv).rgb;
  c += textureLod(A, uv, 3.).rgb * .20 + textureLod(A, uv, 5.).rgb * .22 + textureLod(A, uv, 7.).rgb * .22;
  vec2 q = uv - .5;
  c = 1. - exp(-c * 1.25);
  c += deep * (1. - 1.2 * length(q));
  c *= lamp;
  o = vec4(c + (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233)) + T) * 43758.5453) - .5) * .012, 1.);
}`;

const ease = (from, to, dt, seconds) => from + (to - from) * (1 - Math.exp(-dt / seconds));

export default {
  id: "swarm",
  name: "Swarm",
  height: 1080,
  card: true,
  energy: 0.9,

  create({ canvas, signal, palette, record, pace }) {
    const view = modern(canvas),
      { gl } = view;
    if (!gl.getExtension("EXT_color_buffer_float")) throw new Error("This graphics card can’t move this many sparks");
    gl.getExtension("EXT_float_blend");
    const move = view.program(MOVE),
      spark = view.program(DOT, SPARK),
      finish = view.program(FINISH),
      none = gl.createVertexArray();
    // Two pictures hold every spark's place and speed; each frame reads one pair and writes the other.
    const begin = new Float32Array(SIDE * SIDE * 4);
    for (let i = 0; i < SIDE * SIDE; i++) {
      const a = Math.random() * 6.28318,
        r = 0.5 + Math.random();
      begin.set([Math.cos(a) * r, (Math.random() - 0.5) * 0.7, Math.sin(a) * r, 0], i * 4);
    }
    const pictures = [0, 1].map(() => {
      const two = [0, 1].map((n) => {
        const texture = view.texture({ min: gl.NEAREST });
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, SIDE, SIDE, 0, gl.RGBA, gl.FLOAT, n ? null : begin);
        return texture;
      });
      const frame = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, frame);
      two.forEach((texture, n) =>
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + n, gl.TEXTURE_2D, texture, 0),
      );
      gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
      return { place: two[0], speed: two[1], frame, w: SIDE, h: SIDE };
    });
    const light = view.target(canvas.width, canvas.height, gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    const sleeve = view.texture({ min: gl.LINEAR });
    if (record?.image) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, record.image);
    else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
    move.use();
    gl.uniform1i(move.u.A, 0);
    gl.uniform1i(move.u.B, 1);
    spark.use();
    gl.uniform1i(spark.u.A, 0);
    gl.uniform1i(spark.u.B, 1);
    gl.uniform1i(spark.u.I, 2);
    gl.uniform1i(spark.u.blank, record?.image ? 0 : 1);
    gl.uniform3fv(spark.u.P, stops(palette.list.length > 1 ? palette : { list: [palette.accent, palette.second] }));
    let held = record?.image ? ROAM - 10 : 0, // show the cover early on, once
      clock = Math.random() * 60,
      gather = 0,
      bass = 0,
      tune = 0,
      lamp = 0;
    return {
      frame(t, real) {
        const dt = Math.min(1 / 30, Math.max(0.002, real)),
          e = signal.env(0),
          hit = Math.max(0, e.kick - bass);
        bass = ease(bass, e.kick, dt, e.kick > bass ? 0.05 : 0.3);
        tune = ease(tune, e.horn, dt, 0.3);
        lamp = ease(lamp, signal.music ? 1 : 0.4, dt, 1.2);
        clock += dt * pace;
        held = (held + dt) % (ROAM + GATHER);
        const whole = record?.image && held > ROAM ? 1 : 0;
        gather += Math.max(-dt / 1.6, Math.min(dt / 3.2, whole - gather));
        gl.disable(gl.BLEND);
        const [now, next] = pictures;
        move.use();
        view.bind(0, now.place);
        view.bind(1, now.speed);
        for (const [k, v] of [["T", clock], ["dt", dt * (signal.music ? 1 : 0.4)], ["K", bass], ["M", tune], ["hit", hit * pace], ["gather", gather]]) gl.uniform1f(move.u[k], v); // prettier-ignore
        view.fill(next);
        pictures.reverse();

        view.bind(0, null);
        view.bind(1, null);
        gl.bindFramebuffer(gl.FRAMEBUFFER, light.frame);
        gl.viewport(0, 0, light.w, light.h);
        gl.clearColor(0, 0, 0, 1);
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE);
        spark.use();
        view.bind(0, next.place);
        view.bind(1, next.speed);
        view.bind(2, sleeve);
        const a = clock * 0.07,
          b = 0.42 + 0.16 * Math.sin(clock * 0.09),
          size = canvas.height / 1080;
        gl.uniform4f(spark.u.turn, Math.cos(a), Math.sin(a), Math.cos(b), Math.sin(b));
        gl.uniform1f(spark.u.size, size);
        // Bigger sparks cover more, so each gives less light, and it looks the same at any size.
        gl.uniform1f(spark.u.glow, 1);
        gl.uniform1f(spark.u.K, bass);
        gl.bindVertexArray(none);
        gl.drawArrays(gl.POINTS, 0, SIDE * SIDE);
        gl.disable(gl.BLEND);

        view.bind(0, light.texture);
        gl.generateMipmap(gl.TEXTURE_2D);
        finish.use();
        gl.uniform1i(finish.u.A, 0);
        gl.uniform1f(finish.u.lamp, lamp);
        gl.uniform1f(finish.u.T, t % 100);
        gl.uniform3f(finish.u.deep, ...palette.second.map((v) => v * 0.05 + 0.012));
        view.fill();
      },
      dispose: view.dispose,
    };
  },
};
