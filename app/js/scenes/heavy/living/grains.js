// Build: up to two million grains, each with its own seat in the picture. They land on the beat, a batch at a time, and the
// music only gets hold of the picture once it's whole. Then the wind takes it, and the next of four ways to build begins.
import * as T from "/vendor/three.module.min.js";
import { BEAT } from "./time.js";

const PSRC = `#define q2(x) fract(sin(dot(x,vec2(127.1,311.7)))*43758.5453)
uniform float T,age,style,side_,px,kick,bass,voice,flip,floor_,seen;uniform sampler2D cover,H;varying vec3 vC;varying float vA;
const float BEAT=${BEAT};uniform sampler2D relief,spill;uniform float dark;vec3 h3(vec2 p){return vec3(q2(p),q2(p+17.3),q2(p+41.9));}
vec3 flow(vec3 p,float t){return vec3(sin(p.y*.17+t)+cos(p.z*.13-t*.7),sin(p.z*.15-t*.8)+cos(p.x*.12+t),sin(p.x*.16+t*.6)+cos(p.y*.14-t));}
void main(){int id=gl_VertexID,w=int(side_);vec2 uv=(vec2(id%w,id/w)+.5)/side_;vec3 d=h3(uv*913.7);vec3 col=texture2D(cover,uv).rgb;float light=dot(col,vec3(.3,.6,.1));vec2 p=(uv-.5)*36.;float r=length(p)/25.5;vec4 st=texture2D(relief,uv),sp=texture2D(spill,uv);float dk=dark*(1.-smoothstep(.02,.16,max(col.r,max(col.g,col.b))));
 // when this grain lands: always on a beat. And where it waits; every build has its own way
 float ord;vec3 from;float lane=floor(d.x*7.);
 if(style<.5){ord=r*.85+.15*d.y;float a0=atan(p.y,p.x),R=3.+37.*pow(r,.85),a=a0-.31*sin(3.*a0)+log(R)*1.5;from=vec3(cos(a)*R,(q2(uv*71.3)-.5)*(1.+16./(R*.5+1.)),-sin(a)*R)+(d-.5)*1.6;}
 else if(style<1.5){ord=uv.y*.9+.1*d.y;from=vec3(p.x*.55+(d.x-.5)*9.,17.+13.*(uv.y*.75+.25*d.y)+2.*sin(p.x*.4+T),(d.z-.5)*9.);}                                                                      // sand waits in a cloud, falls, and fills it from the ground up
 else if(style<2.5){ord=.03+.89*(1.-st.b)+.08*d.y;float rk=(1.-st.b)*6.999;lane=floor(rk);float a=lane*.8976+.4+T*.10,s_=(d.y-.5)*1.5;from=vec3(cos(a+s_)*31.,sin(a+s_)*19.+(d.z-.5)*2.6,-9.+15.*sin(a*2.+s_)+(d.x-.5)*2.6);}   // one colour at a time, out of ribbons
 else{ord=.03+.87*(1.-st.g)+.1*d.y;vec2 o=(uv-.5)*2.;o*=sqrt(1.-o.yx*o.yx*.5);float z=sqrt(max(0.,1.-dot(o,o)));from=vec3(o,d.x<.5?z:-z)*(21.+4.*pow(d.y,3.));}                                                     // the light first, out of a shell of stars
 float beatN=4.+floor(clamp(ord,0.,.999)*14.),t1=beatN*BEAT+.10*q2(uv*57.1),fly=1.5+1.1*d.z,k=clamp((age-(t1-fly))/fly,0.,1.),e=k*k*k*(k*(k*6.-15.)+10.);e=mix(e,k*k,.45);
 float gone=36.*BEAT+BEAT*3.2*(uv.x*.55+(1.-uv.y)*.45)+.5*d.y,out_=max(0.,age-gone);
 // the music only gets hold of the picture once it is whole
 float whole=smoothstep(18.*BEAT,20.*BEAT,age);
 float w_=(texture2D(H,vec2(clamp(r*.42,.002,.998),.5)).r+texture2D(H,vec2(clamp(r*.42+.02,.002,.998),.5)).r+texture2D(H,vec2(clamp(r*.42+.045,.002,.998),.5)).r)/3.*whole;
 float hb=age/BEAT-20.,hit=step(0.,hb)*exp(-hb*.55)*exp(-pow((length(uv-.5)-hb*.26)/.05,2.));
 float rl=texture2D(relief,uv).r,rx=texture2D(relief,uv+vec2(.012,0.)).r-rl,ry=texture2D(relief,uv+vec2(0.,.012)).r-rl;
 vec3 home=vec3(p,hit*5.+(rl-.4)*3.6*(1.+.35*bass*whole)+w_*4.2*(1.-.35*r)+whole*.7*sin(p.x*.16+T*.9)*sin(p.y*.13-T*.7));
 float turn=(1.-e)*k*(2.6+1.3*d.y)*(style>.5&&style<1.5?.12:1.);vec3 g=from;g.xz=mat2(cos(T*.18),-sin(T*.18),sin(T*.18),cos(T*.18))*g.xz;if(style<.5){g.yz=mat2(.42,-.907,.907,.42)*g.yz;g.xy=mat2(.95,.31,-.31,.95)*g.xy;g.z-=12.;}else if(style>.5&&style<2.5)g.xz=from.xz;else g.z-=6.;
 g+=flow(g*(1.+.2*bass),T*.6)*(1.8+2.2*voice)*(style<.5?.28:style>2.5?.45:.7);g*=1.+(.05+.10*d.z)*kick;
 vec3 q=mix(g,home,e);q.xy=mat2(cos(turn),-sin(turn),sin(turn),cos(turn))*q.xy;q+=flow(q+d*2.,T*.8+d.x*.6)*e*(1.-e)*5.;
 if(out_>0.){float o=out_*out_;q+=vec3(9.+10.*d.x,3.+6.*(d.y-.3),7.*(d.z-.2))*o*.9+flow(q*1.4+d,T)*out_*(1.5+2.*d.z)*1.6;}
 float land=exp(-pow((age-t1)/.13,2.)),loose=1.-e;
 vC=col;
 vA=seen*smoothstep(0.,1.1,age+1.25+d.y*.5)*(1.-smoothstep(1.4,2.6,out_));if(k<=0.&&d.y>(style<.5?.80:style>2.5?.62:.72)&&style>.4)vA*=.0;
 float sz=mix(.10+.13*pow(d.y,6.),36./side_*1.95,e)*(1.+land*step(.01,k)*.9)*(1.+out_*.4);
 sz*=1.-.86*dk*smoothstep(.12,.8,w_);if(flip<.5&&q.y<floor_)vA=0.;if(flip>.5){float h_=q.y-floor_;if(h_<0.)vA=0.;q.y=floor_-h_;vC*=.30*exp(-h_*.07);}
 vec4 v=modelViewMatrix*vec4(q,1.);gl_Position=projectionMatrix*v;gl_PointSize=vA<.02?0.:max(1.,sz*sqrt(vA)*px/-v.z);if(vA<.02)gl_Position=vec4(9.,9.,9.,1.);}`;

export function grains(U, scene, floor, side) {
  const PU = { ...U, age: { value: 0 }, style: { value: 0 }, side_: side, seen: { value: 0 }, floor_: floor };
  const dots = (flip) => {
    const m = new T.Points(
      new T.BufferGeometry(),
      new T.ShaderMaterial({
        uniforms: { ...PU, flip: { value: flip } },
        vertexShader: PSRC,
        fragmentShader:
          "varying vec3 vC;varying float vA;void main(){vec2 p=gl_PointCoord-.5;if(dot(p,p)>.25)discard;gl_FragColor=vec4(vC,1.);}",
      }),
    );
    m.frustumCulled = false;
    scene.add(m);
    return m;
  };
  return { u: PU, points: dots(0), under: dots(1) };
}
