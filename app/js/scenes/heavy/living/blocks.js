// The cover cut into up to 190,000 little blocks. Each shape below says where a block goes and how it's turned; going from
// one shape to another blends the two. Colours are the cover's own: a side that faces away gets darker, never tinted.
import * as T from "/vendor/three.module.min.js";

export function blocks(U, scene) {
  const QU = {
    show: { value: 1 },
    G: { value: 200 },
    Q: { value: 1 },
    flip: { value: 0 },
    floor_: { value: -18 },
    lit: { value: new T.Vector3(0.55, 0.62, 0.56) },
  };
  const cube = new T.BoxGeometry(1, 1, 1);
  function cut(g) {
    const p = new T.InstancedBufferGeometry(),
      n = g * g,
      at = new Float32Array(n * 4),
      dice = new Float32Array(n * 4);
    p.index = cube.index;
    for (const k of ["position", "normal", "uv"]) p.setAttribute(k, cube.attributes[k]);
    for (let i = 0; i < n; i++) {
      at.set(
        [((i % g) + 0.5) / g, (Math.floor(i / g) + 0.5) / g, (i + 0.5) / n, (i * 2.399963229) % 6.283185307],
        i * 4,
      );
      dice.set([Math.random(), Math.random(), Math.random(), Math.random()], i * 4);
    }
    p.setAttribute("at4", new T.InstancedBufferAttribute(at, 4));
    p.setAttribute("dice", new T.InstancedBufferAttribute(dice, 4));
    p.instanceCount = n;
    return p;
  }
  const SHAPES = `#define at at4
attribute vec4 at4;attribute vec4 dice;uniform float G,Q,flip,floor_,show;varying vec3 vBox;uniform sampler2D cover,relief,H;uniform float dark,stay,T,go,A,B,ta,tb,wild,snare,kick,bass,voice,spin,glow;varying vec2 vLook;varying float vHot;
vec4 ago(float s){return texture2D(H,vec2(clamp(s,.002,.998),.5));}
mat3 about(vec3 a,float r){a=normalize(a);float s=sin(r),c=cos(r),o=1.-c;return mat3(o*a.x*a.x+c,o*a.x*a.y+a.z*s,o*a.z*a.x-a.y*s,o*a.x*a.y-a.z*s,o*a.y*a.y+c,o*a.y*a.z+a.x*s,o*a.z*a.x+a.y*s,o*a.y*a.z-a.x*s,o*a.z*a.z+c);}
float ns(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
 #define q2(x) fract(sin(dot(x,vec2(127.1,311.7)))*43758.5453)
 return mix(mix(q2(i),q2(i+vec2(1,0)),f.x),mix(q2(i+vec2(0,1)),q2(i+vec2(1,1)),f.x),f.y);}
const float S=42.,CE=.212;
void form(float f,float age,out vec3 c,out vec3 z,out mat3 R,out vec2 look,out float hot){
 R=mat3(1.);hot=0.;look=at.xy;vec2 p=(at.xy-.5)*S;float K=.35+1.3*wild,light=texture2D(relief,look).r;z=vec3(CE,CE,.5);c=vec3(p,0.);
 if(f<.5){                                   // melt: every column runs at its own speed, and what reaches the floor spreads
  float run=ns(vec2(at.x*7.,2.))*.9+ns(vec2(at.x*23.,7.))*.65+ns(vec2(at.x*70.,3.))*.25,go_=max(0.,age-.5),D=K*(1.-exp(-go_*.42));
  float pull=pow(1.-at.y*.55,1.6)*pow(run,2.2)*30.*D;c.y-=pull;c.x+=sin(c.y*.35+T*1.6)*.5*D+sin(at.y*9.-T*2.)*bass*.9*K*.6;z.y=CE*(1.+pull*.075);
  c.z+=2.6*D*sin(at.x*31.)*(1.-at.y)+light*1.6*K*ago(.1*(1.-at.y)).r*2.;z.z=.7+1.4*run*D;
  float under=-24.-c.y;if(under>0.){c.y=-24.+.35*sin(under*.7+at.x*40.-T*3.);c.z+=under*(.6+run);c.x+=(at.x-.5)*under*.8;z.y=.35;}
 }else if(f<1.5){                             // shatter: the kick breaks it, then it is sucked back together
  vec2 g=at.xy*7.,id=floor(g),best=vec2(0.);float far=9.;for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){vec2 n=id+vec2(x,y),o=n+vec2(q2(n),q2(n+31.7));float d=length(o-g);if(d<far){far=d;best=o;}}
  vec2 cc=(best/7.-.5)*S;vec3 rnd=vec3(q2(best),q2(best+4.),q2(best+8.));float d=length(cc)/S,w=ago(.02+d*.16).r,E=(w*1.25+.10*sin(T*.9+rnd.x*6.)+.10)*K;
  vec3 dir=vec3(cc*.85,(rnd.z-.25)*30.+8.);mat3 Q=about(rnd-.5,E*(2.5+3.*rnd.y));vec3 l=vec3(p-cc,0.);R=Q;c=vec3(cc,0.)+dir*E+Q*l;z=vec3(CE,CE,1.6);hot=w*.25;
 }else if(f<2.5){                             // shred: strips that twist, slip and come loose
  float n=24.,id=floor(at.x*n),odd=mod(id,2.)*2.-1.,l=(fract(at.x*n)-.5)*S/n,e=smoothstep(.4,3.5,age)*K;
  float tw=e*(sin(at.y*4.+T*1.7+id*.6)*(.5+1.6*bass)+(at.y-.5)*odd*2.6);float mid=(id+.5)/n-.5;
  c=vec3(mid*S*(1.+.45*e)+cos(tw)*l,p.y+odd*e*(4.*ago(.05+abs(mid)*.35).r*6.*.5+2.*sin(T*.8+id)),sin(tw)*l+e*7.*sin(id*.7+at.y*3.+T*1.3)*(.4+.6*bass));R=about(vec3(0.,1.,0.),-tw);z=vec3(CE*1.02,CE*1.1,.16);
 }else if(f<3.5){                             // black hole: it never stops falling in
  float a=at.x*6.28318,fall=fract(at.y+T*.055*(1.+wild)),r=1.2+46.*pow(1.-fall,1.5),sw=a+K*26./(r+3.)+T*.25;look=vec2(abs(fract(at.x*2.)*2.-1.),at.y);
  float dp=-150./(r+2.2)+8.+ago(r/46.*.5).r*7.*K*smoothstep(3.,14.,r);c=vec3(cos(sw)*r,sin(sw)*r,dp);float arc=r*6.28318/G;z=vec3(arc*1.05,max(.12,.35*pow(1.-fall,.5)*1.3),.35+light*2.5*K*(.3+kick));R=about(vec3(0.,0.,1.),-(sw-1.5708));hot=smoothstep(9.,1.,r)*1.1+ago(r/46.*.5).r*.35;
 }else if(f<4.5){                             // tunnel: the walls are the cover, and they grab at you
  float a=at.x*6.28318+.35*sin(T*.3),run=fract(at.y+T*.11*(1.+.6*wild)),Z=34.-run*170.;look=vec2(abs(fract(at.x*2.)*2.-1.),abs(fract(at.y*2.)*2.-1.));light=texture2D(relief,look).r;
  float far=170.*run,w=ago(far/170.*.8).r,rad=16.+3.*sin(a*3.+far*.06+T)*K-w*5.*K*light;vec2 bend=vec2(sin(far*.025+T*.5),cos(far*.021+T*.4))*far*.16;
  float up=.6+light*1.5*K+w*5.*K*dice.x*dice.x;c=vec3(cos(a)*(rad-up*.5)+bend.x,sin(a)*(rad-up*.5)+bend.y,Z);R=about(vec3(0.,0.,1.),-(a+1.5708));R=about(vec3(0.,0.,1.),-(a-1.5708));z=vec3(rad*6.28318/G*1.05,up,1.0);hot=w*.55*light;
 }else if(f<5.5){                             // sing: it grows a mouth, and the mouth has the voice
  vec2 m=vec2(0.,-4.),q=p-m;float open_=(.7+15.*voice)*(.45+.75*wild),wd=9.+5.*voice,e=length(q/vec2(wd,max(open_,.7)));vec2 n=normalize(q/vec2(wd*wd,max(open_*open_,.5))+1e-4);
  float push_=exp(-max(0.,e-.0)*.62);vec2 hole=normalize(q+1e-4)*vec2(wd,open_)*push_;c.xy=p+hole*.95;float lip=exp(-pow((e-.55)*1.5,2.));c.z=lip*(5.+7.*voice)*K*.7-2.*length(p)/S+light*2.2*K*ago(length(p)/S*.3).r;
  c.xy+=normalize(p+1e-4)*pow(length(p)/S*1.5,3.)*bass*5.*K*sin(atan(p.y,p.x)*5.+T*2.);z=vec3(CE*(1.+push_*.9),CE*(1.+push_*.9),.8+lip*3.);
  float brow=smoothstep(6.,14.,p.y)*(1.-smoothstep(14.,21.,p.y));c.y+=brow*voice*4.*K;c.z+=brow*voice*3.*K;hot=lip*voice*.35;
 }else if(f<6.5){                             // hair: every bit of it grows, and none of it holds still
  float hg=G/8.;vec2 g=at.xy*hg,id=floor(g),n=floor(fract(g)*8.);float k=(n.y*8.+n.x)/63.,sd=q2(id);vec2 b=((id+.5)/hg-.5)*S;look=(id+.5+(vec2(k,sd)-.5)*.5)/hg;light=texture2D(relief,look).r;
  float len=(5.+10.*light)*K*smoothstep(.3,2.6,age)*(.75+.5*sd);vec2 d=vec2(ns(b*.10+T*.5+k*1.6),ns(b*.10-T*.45+k*1.6+9.))-.5;d+=normalize(b+1e-4)*ago(length(b)/S*.35).r*.9;
  float s1=k*len;c=vec3(b+d*s1*s1*.17*(1.+bass),s1*(1.-.25*dot(d,d)));float th=1.55*Q*(1.-.82*k);z=vec3(th,th,.42+len/64.*1.7);R=about(vec3(-d.y,d.x,0.)+1e-4,-min(1.4,length(d)*k*2.2));hot=k*k*ago(length(b)/S*.35).r*.7+k*voice*.25;
 }else if(f<7.5||f>11.5){                                   // the cover, standing up, its light parts pushed out by the drums
  vec2 p=(at.xy-.5);light=texture2D(relief,look).r;float d=length(p)*2.,w=(ago(d*.42).r*.5+ago(d*.42+.03).r+ago(d*.42+.06).r+ago(d*.42+.09).r+ago(d*.42+.12).r+ago(d*.42+.15).r*.5)*.2;
  c=vec3(p.x*34.,p.y*34.,-3.);float out_=.25+light*3.4+3.4*w*(1.-.45*d)*(.35+light);z=vec3(.172,.172,out_);c.z+=out_*.5;hot=w*.55;
 }else if(f<8.5){                             // a city on the record; every hit runs outwards through it
  float r=sqrt(mix(.4,17.*17.,at.z)),a=at.w;vec2 p=r*vec2(cos(a),sin(a));look=vec2(p.x,-p.y)/35.+.5;light=texture2D(relief,look).r;
  vec4 q=ago(r/17.*.42);float h=.25+1.4*light*light+5.5*q.r*(.35+dice.x)+3.2*q.g*dice.y*dice.y+4.*step(.985,dice.z)*(.3+q.b);
  a+=spin;p=r*vec2(cos(a),sin(a));R=about(vec3(0.,1.,0.),-a);c=vec3(p.x,-4.+h*.5,p.y);z=vec3(.138,h,.138);hot=q.r*.8+q.b*step(.985,dice.z);
 }else if(f<9.5){                             // a tornado standing on the spindle
  float h=at.y,a=at.x*6.28318+T*(2.6-1.7*h)+h*5.,r=(1.6+17.*pow(h,1.35))*(1.+.22*bass*sin(h*9.-T*4.))+(dice.x-.5)*3.2*h+4.*kick*pow(dice.w,4.);
  vec2 lean=vec2(sin(h*3.4-T*1.3),cos(h*2.8-T*1.1))*4.2*h;c=vec3(cos(a)*r+lean.x,-19.+h*37.,sin(a)*r+lean.y);z=vec3(.11+.34*h)*(.7+.8*dice.y)*vec3(1.3,1.,.4);
  R=about(vec3(0.,1.,0.),-a)*about(dice.xyz-.5,T*(1.+3.*dice.z)+dice.w*6.);hot=ago(h*.35).r*.6;look=vec2(at.x,h);
 }else if(f<10.5){                             // a planet; its mountains are the music
  float y=1.-2.*at.z,a=at.w,s=sqrt(1.-y*y);vec3 d=vec3(cos(a)*s,y,sin(a)*s);look=d.xy*.5+.5;light=texture2D(relief,look).r;
  float v_=acos(clamp(d.y,-1.,1.))/3.1416*.30,w=(ago(v_).r*.5+ago(v_+.03).r+ago(v_+.06).r+ago(v_+.09).r+ago(v_+.12).r+ago(v_+.15).r+ago(v_+.18).r*.5)/6.,b=ago(.02).g;float up=.5+light*4.6+3.2*w*(.55+.5*dice.x)+1.6*b*pow(.5+.5*sin(d.x*5.+d.z*4.+T*1.4),3.);
  mat3 turn=about(vec3(.18,1.,0.),spin*.35);d=turn*d;vec3 t=normalize(cross(vec3(.01,1.,.02),d));R=mat3(t,d,cross(t,d));c=d*(11.5+up*.5);z=vec3(.205,up,.205);hot=w*.75;
 }else{                                      // an ocean to the horizon
  vec2 p=(at.xy-.5)*132.;float d=length(p);light=texture2D(relief,vec2(at.x,1.-at.y)).r;look=vec2(at.x,1.-at.y);
  vec4 q=ago(d/66.*.62);float w=1.9*sin(p.x*.13+T*1.3)+1.6*cos(p.y*.16-T*1.1)+q.r*9.*smoothstep(3.,16.,d)+q.g*3.*sin(d*.5-T*3.);c=vec3(p.x,-9.+w,p.y);float h=3.+light*3.;z=vec3(.665,h,.665);hot=q.r*.6;
 }}
// finer cuts, smaller pieces
void fitQ(float f,inout vec3 z){if(f>5.5&&f<6.5||f>2.5&&f<4.5)return;if(f>7.5&&f<8.5||f>9.5)z.xz*=Q;else if(f>8.5&&f<9.5)z*=mix(1.,Q,.8);else z.xy*=Q;}
`;
  const BODY = ` vec3 c0,z0,c1,z1;mat3 R0,R1;vec2 l0,l1;float h0,h1;form(A,ta,c0,z0,R0,l0,h0);form(B,tb,c1,z1,R1,l1,h1);fitQ(A,z0);fitQ(B,z1);
 float late=dice.x*.5,m=smoothstep(late,late+.5,go)*(1.-stay),mid=4.*m*(1.-m);mat3 Rm=m<.5?R0:R1;Rm=Rm*about(dice.yzw-.5,mid*(.4+wild)*(2.+5.*dice.w));
 vec3 cm=mix(c0,c1,m);float sw=mid*(1.2+2.*dice.z);cm.xz=mat2(cos(sw),-sin(sw),sin(sw),cos(sw))*cm.xz;cm+=mid*vec3((dice.x-.5)*30.,(dice.y-.5)*30.,(dice.z-.2)*34.)*(.12+wild);
 vec3 zm=mix(z0,z1,m);vLook=mix(l0,l1,m)+position.xy/G;vHot=mix(h0,h1,m)+mid*.25;vBox=position*2.;zm*=show;{vec3 k_=texture2D(cover,vLook).rgb;zm*=1.-.80*dark*(1.-smoothstep(.01,.08,max(k_.r,max(k_.g,k_.b))))*smoothstep(.05,.42,vHot);}`,
    PUT = "vec3 transformed=cm+Rm*(position*zm);";
  const skin = new T.MeshLambertMaterial({ color: "#fff" });
  skin.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, U, QU, { flip: { value: 0 } });
    s.vertexShader = s.vertexShader
      .replace("#include <common>", "#include <common>\n" + SHAPES)
      .replace("#include <beginnormal_vertex>", BODY + "vec3 objectNormal=Rm*normal;")
      .replace("#include <begin_vertex>", PUT);
    s.fragmentShader = s.fragmentShader
      .replace(
        "#include <common>",
        "#include <common>\nvarying vec2 vLook;varying float vHot;varying vec3 vBox;uniform sampler2D cover;uniform float A,B,go;",
      )
      .replace(
        "#include <opaque_fragment>",
        `float sh=dot(reflectedLight.directDiffuse+reflectedLight.indirectDiffuse,vec3(.3333))*1.5;float flat_=(B>6.5&&B<7.5||B>11.5?go:0.)+(A>6.5&&A<7.5||A>11.5?1.-go:0.);sh=mix(clamp(sh,.32,1.),1.,step(.98,vBox.z)*clamp(flat_,0.,1.));outgoingLight=texture2D(cover,vLook).rgb*sh;
#include <opaque_fragment>`,
      );
  };
  const pieces = new T.Mesh(cut(200), skin);
  pieces.frustumCulled = false;
  pieces.castShadow = pieces.receiveShadow = true;
  scene.add(pieces);
  const shade = new T.MeshDepthMaterial({ depthPacking: T.RGBADepthPacking });
  shade.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, U, QU);
    s.vertexShader = s.vertexShader
      .replace("#include <common>", "#include <common>\n" + SHAPES)
      .replace("#include <begin_vertex>", BODY + PUT);
  };
  pieces.customDepthMaterial = shade;
  // a black glass floor: the same pieces again, upside down and fading
  const wet = new T.ShaderMaterial({
    side: T.DoubleSide,
    uniforms: { ...U, ...QU },
    vertexShader:
      "#include <common>\n" +
      SHAPES +
      "varying float vD;varying vec3 vN;void main(){" +
      BODY +
      PUT +
      "vD=transformed.y-floor_;transformed.y=floor_-vD;transformed.xz+=vec2(sin(transformed.z*1.3+T),cos(transformed.x*1.1-T))*.05*(1.+vD*.12);vN=Rm*normal;gl_Position=projectionMatrix*modelViewMatrix*vec4(transformed,1.);}",
    fragmentShader:
      "varying vec2 vLook;varying float vHot,vD;varying vec3 vN,vBox;uniform sampler2D cover,spill;uniform float dark;uniform vec3 lit;void main(){if(vD<0.)discard;vec3 c=texture2D(cover,vLook).rgb*(.35+.65*max(0.,dot(normalize(vN),lit)));gl_FragColor=vec4(c*.34*exp(-vD*.075),1.);}",
  });
  const glass = new T.Mesh(pieces.geometry, wet);
  glass.frustumCulled = false;
  scene.add(glass);

  return {
    pieces,
    glass,
    floor: QU.floor_,
    size: QU.show,
    detail(g) {
      pieces.geometry.dispose();
      pieces.geometry = glass.geometry = cut(g);
      QU.G.value = g;
      QU.Q.value = 200 / g;
    },
  };
}
