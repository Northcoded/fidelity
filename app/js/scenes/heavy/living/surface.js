// Six shapes that are one smooth skin: melt, black hole, tunnel, mouth, planet and ocean. The cover is stretched over it in
// full detail. Colours are the cover's own; a slope that faces away gets darker, and that's all.
import * as T from "/vendor/three.module.min.js";

const PLACE = `uniform sampler2D cover,relief,Hs;uniform float T,wild,kick,bass,voice,spin,dark,lift,a_,b_,mix_,ta_,tb_,floor_,flip;
#define q2(x) fract(sin(dot(x,vec2(127.1,311.7)))*43758.5453)
float ns(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*f*(f*(f*6.-15.)+10.);return mix(mix(q2(i),q2(i+vec2(1,0)),f.x),mix(q2(i+vec2(0,1)),q2(i+vec2(1,1)),f.x),f.y);}
vec4 ago(float s){return texture2D(Hs,vec2(clamp(s,.002,.998),.5));}
float rel(vec2 l){return texture2D(relief,l).r;}
// g is what ring of the last few seconds this point is on, for letting light through on a dark cover
vec3 skin(float f,vec2 uv,float age,out vec2 look,out float g){
 vec2 p=(uv-.5)*42.;float K=.35+1.3*wild;look=uv;g=length(uv-.5)*.6;vec3 c=vec3(p,0.);
 if(f<.5){                                    // melt: it runs, faster in some places, and spreads where it lands
  float run=ns(vec2(uv.x*7.,2.))*.9+ns(vec2(uv.x*19.,7.))*.6+ns(vec2(uv.x*44.,3.))*.22,go_=max(0.,age-.5),D=K*(1.-exp(-go_*.42)),light=rel(look);
  float pull=pow(1.-uv.y*.55,1.6)*pow(run,2.2)*30.*D;c.y-=pull;c.x+=sin(c.y*.35+T*1.6)*.5*D+sin(uv.y*9.-T*2.)*bass*.9*K*.6;c.z+=2.8*D*sin(uv.x*31.)*(1.-uv.y)+1.8*D*(run-.8)+light*1.6*K*ago(.1*(1.-uv.y)).r*2.;
  float under=-24.-c.y;if(under>0.){c.y=-24.+.35*sin(under*.7+uv.x*40.-T*3.);c.z+=under*(.6+run);c.x+=(uv.x-.5)*under*.8;}
 }else if(f<3.5){                             // black hole: it never stops falling in
  float a=uv.x*6.28318,v=uv.y,r=1.2+64.*pow(1.-v,1.7),sw=a+K*26./(r+3.)+T*.25;look=vec2(abs(fract(uv.x*2.)*2.-1.),abs(fract((v*1.15-T*.055*(1.+wild))*.5)*2.-1.));g=r/46.*.5;
  c=vec3(cos(sw)*r,sin(sw)*r,-150./(r+2.2)+8.+ago(g).r*7.*K*smoothstep(3.,14.,r)+rel(look)*2.4*smoothstep(4.,18.,r));
 }else if(f<4.5){                             // tunnel: the walls are the cover, and they breathe
  float a=uv.x*6.28318+.35*sin(T*.3),far=200.*pow(uv.y,1.35);look=vec2(abs(fract(uv.x*2.)*2.-1.),abs(fract(far/170.-T*.11*(1.+.6*wild))*2.-1.));float light=rel(look);g=far/170.*.8;
  float w=ago(g).r,rad=16.+3.*sin(a*3.+far*.06+T)*K-w*5.5*K*(.25+light)-light*2.6;vec2 bend=vec2(sin(far*.025+T*.5),cos(far*.021+T*.4))*far*.16;c=vec3(cos(a)*rad+bend.x,sin(a)*rad+bend.y,60.-far);
 }else if(f<5.5){                             // sing: it grows a mouth, and the mouth has the voice
  vec2 m=vec2(0.,-4.),q=p-m;float open_=(.7+15.*voice)*(.45+.75*wild),wd=9.+5.*voice,e=length(q/vec2(wd,max(open_,.7)));float push_=exp(-e*.62);vec2 hole=normalize(q+1e-4)*vec2(wd,open_)*push_;c.xy=p+hole*.95;
  float lip=exp(-pow((e-.55)*1.5,2.));g=length(p)/42.*.3;c.z=lip*(5.+7.*voice)*K*.7-2.*length(p)/42.+rel(look)*2.2*K*ago(g).r;c.xy+=normalize(p+1e-4)*pow(length(p)/42.*1.5,3.)*bass*5.*K*sin(atan(p.y,p.x)*5.+T*2.);
  float brow=smoothstep(6.,14.,p.y)*(1.-smoothstep(14.,21.,p.y));c.y+=brow*voice*4.*K;c.z+=brow*voice*3.*K;
 }else if(f<7.5){c=vec3((uv-.5)*34.,-2.6);    // the cover, flat, where everything else in the set begins and ends
 }else if(f<10.5){                            // a planet; its hills are the picture, and the drums roll round it
  float a=(uv.x-.5)*6.28318,v=(1.-uv.y)*3.14159,s=sin(v);vec3 d=vec3(sin(a)*s,cos(v),cos(a)*s);look=vec2(.5+a/3.14159,uv.y);float h=rel(look)*smoothstep(0.,.5,s);g=v/3.1416*.30;float sw=spin*.35;d.xz=mat2(cos(sw),-sin(sw),sin(sw),cos(sw))*d.xz;d.xy=mat2(.984,.178,-.178,.984)*d.xy;
  c=d*(13.6+h*.8+1.3*ago(g).r+.5*ago(.02).g*pow(.5+.5*sin(d.x*5.+d.z*4.+T*1.4),3.));
 }else{                                       // an ocean to the horizon
  vec2 q=(uv-.5)*vec2(300.,250.)-vec2(0.,55.);float d=length(q);look=vec2(q.x,-q.y)/132.*vec2(1.,-1.)+.5;look.y=1.-look.y;g=d/66.*.62;float amp=.55+.9*lift,far=1./(1.+d*.012);vec3 w=vec3(0.);
  for(int i=0;i<6;i++){float n=float(i),an=.6+n*1.9+sin(n*7.)*.7,k=.10*pow(1.48,n);vec2 e=vec2(cos(an),sin(an));float ph=dot(q,e)*k-T*(1.1+.34*n),A=1.75*pow(.66,n)*amp*far;w.y+=A*(sin(ph)+.22*sin(2.*ph+.6));w.xz-=e*A*.42*cos(ph);}
  c=vec3(q.x+w.x,-8.5+w.y+rel(look)*1.1+ago(g).r*4.2*smoothstep(2.,16.,d)*smoothstep(80.,30.,d),q.y+w.z);
 }return c;}
vec3 put(vec2 uv,out vec2 look,out float g){if(mix_>=1.)return skin(b_,uv,tb_,look,g);vec2 l0,l1;float g0,g1;vec3 a=skin(a_,uv,ta_,l0,g0),b=skin(b_,uv,tb_,l1,g1);float w=.35*ns(uv*4.),m=smoothstep(w,w+.65,mix_);look=mix(l0,l1,m);g=mix(g0,g1,m);return mix(a,b,m);}`;

export function surface(U, scene, floor) {
  const u = {
    ...U,
    floor_: floor,
    a_: { value: 7 },
    b_: { value: 7 },
    mix_: { value: 1 },
    ta_: { value: 0 },
    tb_: { value: 0 },
    seen4: { value: 0 },
    cell4: { value: new T.Vector2(1 / 400, 1 / 260) },
  };
  const make = (flip) => {
    const m = new T.Mesh(
      new T.PlaneGeometry(1, 1),
      new T.ShaderMaterial({
        side: T.DoubleSide,
        uniforms: { ...u, flip: { value: flip } },
        vertexShader:
          PLACE +
          `uniform vec2 cell4;varying vec2 vLook;varying vec3 vN,vP;varying float vG;varying vec2 vU;
 void main(){vec2 l;float g;vec3 c=put(uv,vLook,vG),x=put(uv+vec2(cell4.x,0.),l,g),y=put(uv+vec2(0.,cell4.y),l,g);vU=uv;vN=cross(x-c,y-c);vP=c;if(flip>.5){vP.y=c.y;c.y=2.*floor_-c.y;vN.y=-vN.y;}gl_Position=projectionMatrix*modelViewMatrix*vec4(c,1.);}`,
        fragmentShader: `uniform sampler2D cover,H;uniform float dark,seen4,flip,floor_,b_,a_,mix_;varying vec2 vLook,vU;varying vec3 vN,vP;varying float vG;
 float h(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
 float inside_(float f){return step(2.5,f)*step(f,4.5);}float plain(float f){return step(6.5,f)*step(f,7.5);}
 void main(){if(h(floor(vU*300.))>seen4*1.02)discard;if(flip>.5&&vP.y<floor_)discard;vec3 c=texture2D(cover,vLook).rgb;
 float hit=texture2D(H,vec2(clamp(vG,.002,.998),.5)).r;if(dark*(1.-smoothstep(.01,.08,max(c.r,max(c.g,c.b))))*smoothstep(.12,.8,hit)*.8>abs(fract(vG*150.)*2.-1.))discard;
 // the mouth is a hole
 if((b_>4.5&&b_<5.5&&mix_>.35||a_>4.5&&a_<5.5&&mix_<.65)&&length((vU-.5)*42.-vec2(0.,-4.))<.55)discard;
 vec3 p=vP;if(flip>.5)p.y=2.*floor_-p.y;vec3 to=normalize(cameraPosition-p),n=normalize(vN);if(dot(n,to)<0.)n=-n;
 float away=length(cameraPosition-p),day=clamp(.36+.86*max(0.,dot(n,normalize(vec3(.42,.55,.72))))+.10*n.y,.26,1.)*mix(1.,.12,smoothstep(85.,215.,away)),near=clamp(.36+.78*dot(n,to),.3,1.)*mix(1.,.34,smoothstep(40.,190.,away));
 float in_=mix(inside_(a_),inside_(b_),mix_),flat_=mix(plain(a_),plain(b_),mix_);float sh=mix(mix(day,near,in_),1.,flat_);
 if(flip>.5)sh*=.32*exp(-(vP.y-floor_)*.07);gl_FragColor=vec4(c*sh,1.);}`,
      }),
    );
    m.frustumCulled = false;
    m.visible = false;
    scene.add(m);
    return m;
  };
  const skin = make(0),
    under = make(1);
  return {
    u,
    skin,
    under,
    detail(w, h) {
      skin.geometry.dispose();
      skin.geometry = under.geometry = new T.PlaneGeometry(1, 1, w, h);
      u.cell4.value.set(0.7 / w, 0.7 / h);
    },
  };
}
