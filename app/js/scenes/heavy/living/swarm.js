// Alive: grains with weight. Each has a place it wants to be, a speed of its own, and gets knocked about by the drums. The
// graphics card keeps two pictures, one of places and one of speeds, and works out the next pair from the last.
import * as T from "/vendor/three.module.min.js";
import { BAR } from "./time.js";

const SIM = `precision highp float;precision highp int;layout(location=0)out vec4 oP;layout(location=1)out vec4 oV;uniform sampler2D P,V,relief,H;uniform float side_,dt,T,was,now,loc,kick,bass,voice,shock,fresh,home_,deep_;uniform vec3 hub,hand;uniform float push_;
#define q2(x) fract(sin(dot(x,vec2(127.1,311.7)))*43758.5453)
vec3 flow(vec3 p,float t){return vec3(sin(p.y*.17+t)+cos(p.z*.13-t*.7),sin(p.z*.15-t*.8)+cos(p.x*.12+t),sin(p.x*.16+t*.6)+cos(p.y*.14-t));}
float past(float s){return (texture(H,vec2(clamp(s,.002,.998),.5)).r+texture(H,vec2(clamp(s+.02,.002,.998),.5)).r+texture(H,vec2(clamp(s+.045,.002,.998),.5)).r)*.3333;}
vec3 want(float f,vec2 uv,vec3 d){vec2 p=(uv-.5)*36.;float rl=texture(relief,uv).r,R=length(p)/25.5;
 if(f<.5)return vec3(p,(mix(rl-.4,(texture(relief,uv).a-.35)*1.1,deep_))*4.*(1.+.35*bass)+past(R*.42)*4.5*(1.-.35*R));                                  // the cover
 if(f<1.5){float a=(uv.y-.5)*7.5*(.75+.25*sin(T*.5))+T*.55,x=p.x*(1.+.10*bass)+(rl-.4)*2.;return vec3(x*cos(a),p.y*1.12,x*sin(a))+vec3(0.,1.5*past(abs(uv.y-.5)*.6)*sin(uv.x*12.),0.);}   // wrung like a cloth
 if(f<2.5){float z=1.-2.*uv.y,a=(uv.x-.5)*6.28318+T*.28,q=sqrt(max(0.,1.-z*z)),n=pow(.5+.5*sin(a*5.+z*6.-T*.7),5.)*(1.5+5.*voice)+3.2*past(uv.y*.4)+rl*2.6;return vec3(sin(a)*q,-z,cos(a)*q)*(11.5+n);}                    // a world, and the voice raises its peaks
 if(f<3.5){float r_=3.6+17.4*(1.-uv.y),a=uv.x*6.28318-T*1.5,g=past((r_-3.6)/17.4*.55);vec3 q=vec3(cos(a)*r_,.22*sin(r_*9.)+3.4*g*(.35+rl)+(d.x-.5)*.25,sin(a)*r_);q.yz=mat2(.80,.60,-.60,.80)*q.yz;return q+vec3(0.,0.,2.);}   // a record: its grooves are what was just played
 if(f<4.5){vec2 g=(uv-.5)*vec2(104.,96.);float l=length(g-vec2(0.,-20.));return vec3(g.x,-11.+rl*9.+2.2*sin(g.x*.10+T*.9)*cos(g.y*.12-T*.7)+7.*past(l/70.*.55),-g.y-16.);}           // the picture as a country
 if(f<5.5){float run=fract(uv.y+T*.085),z=32.-run*170.,a=uv.x*6.28318+.6*sin(z*.03+T*.3)+T*.12,w=past(run*.8),r_=15.+2.6*sin(a*3.+z*.07+T)-rl*3.5-5.*w;return vec3(sin(a)*r_+sin(z*.03+T*.4)*(32.-z)*.11,-cos(a)*r_+cos(z*.026+T*.3)*(32.-z)*.08,z);}   // a tunnel of it
 if(f<6.5){float a=uv.x*6.28318+T*.9,s_=uv.y*6.28318-T*1.7+a*2.,t_=4.6+1.8*rl+2.6*past(uv.y*.4);float r_=14.+t_*cos(s_);return vec3(cos(a)*r_,sin(a)*r_*.98,t_*sin(s_)*1.15);}                    // a ring, rolling through itself
 {float a=atan(p.y,p.x)+T*2.2+9./(R*9.+1.2),r_=1.2+7.*R*R;return vec3(cos(a)*r_,sin(a)*r_,-R*16.+8.);}}                                                                                 // drawn down to almost nothing
void main(){ivec2 at=ivec2(gl_FragCoord.xy);vec2 uv=gl_FragCoord.xy/side_;vec3 d=vec3(q2(uv*913.7),q2(uv*913.7+17.3),q2(uv*913.7+41.9));vec3 x=texelFetch(P,at,0).xyz,v=texelFetch(V,at,0).xyz;
 // they do not all leave at once: the change runs across the picture
 float wait=(now<.5?length(uv-.5)*1.1:now<1.5?uv.y*1.1:now<2.5?uv.x*.9:now<3.5?length(uv-.5):now<4.5?1.-uv.y:now<5.5?uv.y*.7:abs(uv.x-.5)*1.6)+.35*d.x,go=smoothstep(wait,wait+.5,loc);
 vec3 a0=want(go<.5?was:now,uv,d);if(fresh>.5){oP=vec4(a0,1.);oV=vec4(0.);return;}
 vec3 off=a0-x;float far_=length(off);if(far_>105.){oP=vec4(a0,1.);oV=vec4(0.);return;}
 float loose=exp(-max(0.,loc-wait-.15)*2.1),k=mix(46.,8.+10.*d.y,loose),c=mix(11.5,3.0+1.4*d.z,loose);
 vec3 F=off*k;F+=flow(x*1.5+d*3.,T*.9)*loose*(26.+40.*voice);F+=cross(vec3(0.,.35,1.),x)*loose*(1.5+3.*bass);
 v+=F*dt;v/=1.+c*dt;
 vec3 o=x-hub;float l=length(o);v+=o/(l+1.)*shock*exp(-l*l/210.)*(7.+34.*d.z*d.z*d.z)*(.18+1.45*loose);v+=vec3(0.,0.,1.)*shock*exp(-l*l/60.)*(3.+10.*loose)*d.y*d.y;
 vec3 e=x-hand;float m=length(e);v+=e/(m+.6)*push_*exp(-m*m/26.)*520.*dt;
 float sp=length(v);if(sp>130.)v*=130./sp;oP=vec4(x+v*dt,1.);oV=vec4(v,1.);}`;
// For each shape: how high the camera is, how far, where it looks, how big the grains are, and how much it swings.
export const RIDE = [
  [0.05, 58, -1.5, 1.12, 0.35],
  [0.1, 68, 0, 1.0, 0.9],
  [0.16, 55, 0, 1.75, 0.8],
  [0.2, 54, 0, 1.05, 0.5],
  [0.34, 46, -3, 2.7, 0.22],
  [0.0, 27, 0, 1.7, 0.1],
  [0.12, 58, 0, 1.05, 0.8],
  [0.05, 46, 0, 0.62, 0.3],
]; // for each: height, distance, aim, grain size, swing

export function swarm(U, scene, floor, side) {
  const u = {
    ...U,
    P: { value: null },
    V: { value: null },
    side_: side,
    floor_: floor,
    seen2: { value: 0 },
    big: { value: 1 },
    mir: { value: 0 },
    asp: { value: 16 / 9 },
  };
  const swarm = (flip) => {
    const m = new T.Points(
      new T.BufferGeometry(),
      new T.ShaderMaterial({
        uniforms: { ...u, flip: { value: flip } },
        vertexShader: `#define q2(x) fract(sin(dot(x,vec2(127.1,311.7)))*43758.5453)
uniform highp sampler2D P,V;uniform sampler2D cover,H;uniform float side_,px,flip,floor_,seen2,big,mir,asp,dark;varying vec3 vC;varying vec3 vL;
void main(){int id=gl_VertexID,w=int(side_);ivec2 at=ivec2(id%w,id/w);vec2 uv=(vec2(at)+.5)/side_;vec3 q=texelFetch(P,at,0).xyz,v=texelFetch(V,at,0).xyz;vC=texture2D(cover,uv).rgb;float d=q2(uv*57.3),show=step(d,seen2*1.02);
 if(flip>.5){float h=q.y-floor_;show*=step(0.,h)*step(q2(uv*91.7),mir);q.y=floor_-h;v.y=-v.y;vC*=.32*exp(-h*.06);}
 vec4 e=modelViewMatrix*vec4(q,1.),b=projectionMatrix*e,a=projectionMatrix*(modelViewMatrix*vec4(q-v*.020,1.));vec2 l=(b.xy/b.w-a.xy/max(a.w,.1))*vec2(asp,1.);
 float sp=length(v),size=36./side_*1.95*big*(1.-.35*smoothstep(8.,60.,sp)),wide=max(1.25,size*px/-e.z),unit=px*projectionMatrix[1][1]*0.+px/projectionMatrix[1][1]*1.,len=min(length(l)*px*1.0/projectionMatrix[1][1],26.);
 gl_Position=b;gl_PointSize=wide+len;vL=vec3(length(l)>1e-6?normalize(l):vec2(1.,0.),wide/(wide+len));if(show<.5||e.z>-1.5){gl_PointSize=0.;gl_Position=vec4(9.,9.,9.,1.);}}`,
        fragmentShader:
          "varying vec3 vC;varying vec3 vL;void main(){vec2 p=(gl_PointCoord-.5)*vec2(2.,-2.);float a=dot(p,vL.xy),b=dot(p,vec2(-vL.y,vL.x));a=max(0.,abs(a)-(1.-vL.z));if(a*a+b*b>vL.z*vL.z)discard;gl_FragColor=vec4(vC,1.);}",
      }),
    );
    m.frustumCulled = false;
    m.visible = false;
    scene.add(m);
    return m;
  };
  const flock = swarm(0),
    mirror = swarm(1);
  const move = new T.ShaderMaterial({
    glslVersion: T.GLSL3,
    vertexShader: "void main(){gl_Position=vec4(position.xy,0.,1.);}",
    fragmentShader: SIM,
    depthTest: false,
    depthWrite: false,
    uniforms: {
      ...U,
      P: { value: null },
      V: { value: null },
      side_: side,
      dt: { value: 0 },
      was: { value: 0 },
      now: { value: 0 },
      loc: { value: 9 },
      shock: { value: 0 },
      fresh: { value: 1 },
      home_: { value: 0 },
      deep_: { value: 0 },
      hub: { value: new T.Vector3() },
      hand: { value: new T.Vector3(0, 0, -999) },
      push_: { value: 0 },
    },
  });
  let here = null,
    next = null,
    heard = 0;
  return {
    u,
    flock,
    mirror,
    age: 0,
    was: 0,
    now: 0,
    since: 9,
    size(n) {
      here?.dispose();
      next?.dispose();
      [here, next] = [0, 1].map(
        () =>
          new T.WebGLRenderTarget(n, n, {
            count: 2,
            type: T.FloatType,
            minFilter: T.NearestFilter,
            magFilter: T.NearestFilter,
            depthBuffer: false,
          }),
      );
      move.uniforms.fresh.value = 1;
    },
    begin() {
      this.age = 0;
      this.was = this.now = 0;
      this.since = 9;
      move.uniforms.fresh.value = 1;
    },
    step(draw, dt, t, kick, leaving, deep) {
      const m = move.uniforms,
        first = this.age < BAR * 1.6;
      this.age += dt;
      // A new shape every two bars, set off by the first beat of them.
      const shape = leaving || first ? 0 : Math.floor(t / (BAR * 2)) % 8,
        hit = kick > 0.8 && heard <= 0.8;
      heard = kick;
      if (shape !== this.now) {
        this.was = this.now;
        this.now = shape;
        this.since = 0;
      }
      this.since += dt;
      if (hit) m.hub.value.set((Math.random() - 0.5) * 20, (Math.random() - 0.5) * 16, -5);
      m.shock.value = !hit ? 0 : this.now === 0 ? (first ? 0 : 0.35) : this.now === 4 || this.now === 5 ? 0.35 : 1;
      u.big.value += (RIDE[this.now][3] - u.big.value) * (1 - Math.exp(-dt * 2));
      u.mir.value +=
        ((this.now === 4 || this.now === 5 || this.now === 7 ? 0 : 1) - u.mir.value) * (1 - Math.exp(-dt * 4));
      m.deep_.value += ((deep ? 1 : 0) - m.deep_.value) * 0.05;
      m.P.value = here.textures[0];
      m.V.value = here.textures[1];
      m.dt.value = Math.min(dt, 0.034);
      m.was.value = this.was;
      m.now.value = this.now;
      m.loc.value = this.since;
      draw(move, next);
      [here, next] = [next, here];
      m.fresh.value = 0;
      u.P.value = here.textures[0];
      u.V.value = here.textures[1];
    },
    dispose() {
      here?.dispose();
      next?.dispose();
    },
  };
}
