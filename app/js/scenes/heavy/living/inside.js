// Inside: the photo as a place. Every point is pushed back along the line it was seen on, so from straight ahead it's still
// exactly the cover, and only a camera that moves gives the depth away. A second sheet behind the first shows what the near
// things were hiding. A third carries that on past the edge of the sleeve, out of focus, until it fills the television.
// How far away everything is comes from the server (box/depth.py), the first two sheets from layers.js.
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
  // Past the edge: what is beside it on the cover, turned over. It bends a little, so it doesn't look like a mirror, and it
  // gets soft fast, so nothing out there can be made out. Two sheets again: the nearer one is let go where it would have to
  // stretch from a hill to the sky, and the further one is there behind it.
  const past = (back) => {
    const m = new T.Mesh(
      new T.PlaneGeometry(1, 1, 300, 170),
      new T.ShaderMaterial({
        side: T.DoubleSide,
        transparent: true,
        uniforms: DU,
        vertexShader:
          PLACE +
          `varying vec2 vU;varying float vOut,vE;float past1(float a){return max(max(-a,a-1.),0.);}
 float how(vec2 t,float l,float r){float n=0.;for(int y=-1;y<2;y++)for(int x=-1;x<2;x++){vec2 u=clamp(t+vec2(x,y)*r,.004,.996);n+=${back ? "max(0.,textureLod(Bk,u,0.).a-.014)" : "textureLod(D,u,l).r"}*float((2-abs(x))*(2-abs(y)))/16.;}return n;}
 void main(){vec2 q=(uv-.5)*vec2(3.7,2.3)+.5;vU=q;vOut=length(vec2(past1(q.x),past1(q.y)));vec2 t=vec2(abs(fract(q.x*.5+.5)*2.-1.),1.-q.y);
 float r=.10*smoothstep(0.,.3,vOut),l=5.*smoothstep(0.,.3,vOut),n=how(t,l,r);vE=0.;${back ? "" : "for(int i=0;i<4;i++){vec2 o=i<2?vec2(i*2-1,0.):vec2(0.,i*2-5);vE=max(vE,abs(how(t+o*.0135,l,r)-n));}"}
 gl_Position=projectionMatrix*modelViewMatrix*vec4(put(q,n),1.);}`,
        fragmentShader: `varying vec2 vU;varying float vOut,vE;uniform sampler2D cover,Bk;uniform float amt,seen3;float h(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
 vec3 soft(vec2 u,float l){vec3 s=vec3(0.);${
   back
     ? "float e=exp2(max(l,0.))/256.;for(int y=-2;y<3;y++)for(int x=-2;x<3;x++){vec2 o=u+vec2(x,y)*e*1.1;s+=texture2D(Bk,clamp(vec2(abs(fract(o.x*.5+.5)*2.-1.),abs(fract((1.-o.y)*.5+.5)*2.-1.)),.004,.996)).rgb*float((3-abs(x))*(3-abs(y)));}"
     : "float e=exp2(l)/256.,L=l+log2(float(textureSize(cover,0).x)/256.);for(int y=-2;y<3;y++)for(int x=-2;x<3;x++)s+=textureLod(cover,u+vec2(x,y)*e*.7,L).rgb*float((3-abs(x))*(3-abs(y)));"
 }return s/81.;}
 void main(){vec2 i=min(vU,1.-vU);float whole=1.-smoothstep(.010,.024,vE);${back ? "" : "whole*=smoothstep(-.012,.004,vU.y);"}if(min(i.x,i.y)>.012||whole<.02||h(floor(vU*260.))>seen3*1.02)discard;
 float o=smoothstep(0.,.22,vOut);vec2 bend=vec2(sin(vU.y*9.+vU.x*4.)+.6*sin(vU.y*21.-vU.x*6.),sin(vU.x*8.-vU.y*5.)+.6*sin(vU.x*19.+vU.y*7.))*.045*o;
 float l=vOut<=0.?-3.:-3.+4.6*smoothstep(0.,.035,vOut)+2.*smoothstep(.02,.16,vOut)+1.4*smoothstep(.1,.7,vOut);vec3 c=soft(vU+bend,l);
 gl_FragColor=vec4(c*mix(1.,.5,smoothstep(.1,.85,vOut)),whole*smoothstep(0.,.3,amt*2.1-.35-vOut)*step(.02,amt));}`,
      }),
    );
    m.frustumCulled = false;
    m.visible = false;
    m.renderOrder = back ? 0.5 : 1;
    scene.add(m);
    return m;
  };
  const beyond = [past(true), past(false)];
  // Dust in the air between the layers, in the cover's own colours: large, faint and round, as dust is when it's out of focus.
  const motes = (() => {
    const n = 150,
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
        transparent: true,
        depthWrite: false,
        vertexShader: `uniform sampler2D cover;uniform float T,px,off,seen3,kick,amt;varying vec4 vC;void main(){vec3 d=position;vec3 c=texture2D(cover,d.xy).rgb;float l=dot(c,vec3(.3,.6,.1));float d_=30.+80.*d.z*d.z;
 vec3 q=vec3((d.x-.5)*62.,(fract(d.y+T*.005*(.4+d.z))-.5)*36.,-58.)/58.*d_+vec3(0.,0.,58.)+vec3(sin(T*.21+d.y*40.),cos(T*.17+d.x*40.),sin(T*.13+d.z*30.))*2.4;vec4 e=modelViewMatrix*vec4(q,1.);gl_Position=projectionMatrix*e;float z=-e.z;
 float edge=smoothstep(0.,.12,fract(d.y+T*.005*(.4+d.z)))*smoothstep(1.,.88,fract(d.y+T*.005*(.4+d.z)));
 vC=vec4(c,.20*smoothstep(.10,.5,l)*smoothstep(.1,.6,off)*amt*seen3*edge*smoothstep(8.,20.,z)*(.45+.55*sin(T*.5+d.x*90.)*sin(T*.37+d.y*70.)));gl_PointSize=(.16+.34*fract(d.x*91.7))*px/max(z,1.);if(vC.a<.004)gl_Position=vec4(9.,9.,9.,1.);}`,
        fragmentShader:
          "varying vec4 vC;void main(){float r=length(gl_PointCoord-.5)*2.;gl_FragColor=vec4(vC.rgb,vC.a*smoothstep(1.,.55,r));}",
      }),
    );
    m.frustumCulled = false;
    m.visible = false;
    m.renderOrder = 3;
    scene.add(m);
    return m;
  })();

  return {
    u: DU,
    front,
    behind,
    beyond,
    motes,
    detail(n) {
      for (const m of [front, behind]) m.geometry.dispose();
      front.geometry = new T.PlaneGeometry(1, 1, n, n);
      behind.geometry = new T.PlaneGeometry(1, 1, 200, 200);
      DU.cell.value.x = 1 / n;
    },
  };
}
