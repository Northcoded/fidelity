// Inside: the photo as a place. Every point is pushed back along the line it was seen on, so from straight ahead it's still
// exactly the cover, and only a camera that moves gives the depth away. A second sheet behind the first shows what the near
// things were hiding. How far away everything is comes from the server (box/depth.py), the two sheets from layers.js.
import * as T from "/vendor/three.module.min.js";

const PLACE = `uniform sampler2D D,Bk,H,cover;uniform float amt,T,bass,kick,px;float past(float s){return (texture2D(H,vec2(clamp(s,.002,.998),.5)).r+texture2D(H,vec2(clamp(s+.02,.002,.998),.5)).r+texture2D(H,vec2(clamp(s+.045,.002,.998),.5)).r)*.3333;}
float away(float y){return mix(58.,1./mix(1./190.,1./38.,min(1.,y*1.25)),amt);}
vec3 put(vec2 uv,float y){float d=away(y);vec3 q=vec3((uv-.5)*36.,-58.)/58.*d+vec3(0.,0.,58.);q.y+=past((d-38.)/150.*.62)*1.5*amt*d/58.*(.15+.85*smoothstep(.02,.3,y));return q;}`;
// Where the eye goes, two bars at a time: x, y, z, then what it looks at, then how far off the focus is.
const PATH = [
  [0, 0, 58, 0, 0, 0, 58],
  [9, 1.5, 47, -1, -1, -10, 44],
  [-9, -2.5, 41, 1, 1, -20, 42],
  [-2, 2, 31, 0, 2, -60, 110],
  [5, 4, 28, -1, 1, -50, 60],
  [10, 5, 41, -3, -1, -10, 42],
  [-10, 0.5, 45, 2, 1, -30, 100],
  [0, 1, 60, 0, 0, 0, 58],
];
export function gaze(u) {
  const i = Math.floor(u),
    f = u - i,
    p = (k) => PATH[(i + k + 16) % 8],
    [a, b, c, d] = [p(-1), p(0), p(1), p(2)];
  return b.map(
    (_, e) =>
      0.5 *
      (2 * b[e] +
        (c[e] - a[e]) * f +
        (2 * a[e] - 5 * b[e] + 4 * c[e] - d[e]) * f * f +
        (3 * b[e] - a[e] - 3 * c[e] + d[e]) * f * f * f),
  );
}

export function inside(U, scene) {
  const DU = {
    ...U,
    D: { value: null },
    Bk: { value: null },
    amt: { value: 0 },
    off: { value: 0 },
    seen3: { value: 0 },
    cell: { value: new T.Vector2(0.003, 0) },
  };
  const sheet = (back) => {
    const m = new T.Mesh(
      new T.PlaneGeometry(1, 1),
      new T.ShaderMaterial({
        side: T.DoubleSide,
        uniforms: DU,
        vertexShader:
          PLACE +
          `uniform vec2 cell;varying vec2 vU;varying float vY,vE;void main(){vU=uv;vec2 t=vec2(uv.x,1.-uv.y);float y=${back ? "max(0.,texture2D(Bk,t).a-.012)" : "texture2D(D,t).r"};vY=y;vec4 n4=vec4(texture2D(D,t+vec2(cell.x,0.)).r,texture2D(D,t-vec2(cell.x,0.)).r,texture2D(D,t+vec2(0.,cell.x)).r,texture2D(D,t-vec2(0.,cell.x)).r);vE=max(max(n4.x,n4.y),max(max(n4.z,n4.w),y))-min(min(n4.x,n4.y),min(min(n4.z,n4.w),y));gl_Position=projectionMatrix*modelViewMatrix*vec4(put(uv,y),1.);}`,
        fragmentShader: `varying vec2 vU;varying float vY,vE;uniform sampler2D cover,Bk;uniform float off,seen3;float h(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
 void main(){if(h(floor(vU*260.))>seen3*1.02)discard;${back ? "gl_FragColor=vec4(texture2D(Bk,vec2(vU.x,1.-vU.y)).rgb,1.);" : "if(off>.05&&vE>.022)discard;gl_FragColor=vec4(texture2D(cover,vU).rgb,1.);"}}`,
      }),
    );
    m.frustumCulled = false;
    m.visible = false;
    scene.add(m);
    return m;
  };
  const front = sheet(false),
    behind = sheet(true);
  // Specks of the cover's own colour, hanging in the air between the layers.
  const motes = (() => {
    const n = 380,
      g = new T.BufferGeometry(),
      p = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      p[i * 3] = Math.random();
      p[i * 3 + 1] = Math.random();
      p[i * 3 + 2] = Math.random();
    }
    g.setAttribute("position", new T.BufferAttribute(p, 3));
    const m = new T.Points(
      g,
      new T.ShaderMaterial({
        uniforms: DU,
        vertexShader: `uniform sampler2D cover;uniform float T,px,off,seen3,kick,amt;varying vec3 vC;void main(){vec3 d=position;vC=texture2D(cover,d.xy).rgb;float l=dot(vC,vec3(.3,.6,.1));float d_=44.+95.*d.z*d.z;vec3 q=vec3((d.x-.5)*36.,(fract(d.y+T*.006*(.4+d.z))-.5)*36.,-58.)/58.*d_+vec3(0.,0.,58.)+vec3(sin(T*.31+d.y*40.),cos(T*.23+d.x*40.),sin(T*.2+d.z*30.))*1.6;vec4 e=modelViewMatrix*vec4(q,1.);gl_Position=projectionMatrix*e;float z=-e.z;gl_PointSize=(.05+.16*pow(fract(d.x*91.7),4.))*(1.+.9*kick)*smoothstep(.12,.5,l)*smoothstep(.1,.6,off)*amt*seen3*px/max(z,1.)*smoothstep(5.,14.,z);if(gl_PointSize<.4)gl_Position=vec4(9.,9.,9.,1.);}`,
        fragmentShader:
          "varying vec3 vC;void main(){vec2 p=gl_PointCoord-.5;if(dot(p,p)>.25)discard;gl_FragColor=vec4(vC,1.);}",
      }),
    );
    m.frustumCulled = false;
    m.visible = false;
    scene.add(m);
    return m;
  })();

  return {
    u: DU,
    front,
    behind,
    motes,
    detail(n) {
      for (const m of [front, behind]) m.geometry.dispose();
      front.geometry = new T.PlaneGeometry(1, 1, n, n);
      behind.geometry = new T.PlaneGeometry(1, 1, 200, 200);
      DU.cell.value.x = 1 / n;
    },
  };
}
