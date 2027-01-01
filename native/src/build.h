// Build: the cover, out of grains. From living/grains.js, made to suit a Pi:
// - what never changes about a grain (its seat, colour, and when it lands) is worked out once, and not again for every frame
// - as grains land, the real cover appears behind them at full sharpness, so there are no gaps and the grains can go
// - every grain remembers where it is and how fast it goes. The music only pulls and pushes: a kick knocks grains off, the
//   melody stirs them, and each finds its own way back. So one shape flows into the next, and nothing ever jumps
// - nothing is drawn twice: the glow is worked out small, and goes only where there is nothing in front of it
// The cover's colours go to the screen exactly as they are.
#pragma once
#include "cover.h"
#include "gl.h"
#include "video.h"

class Build {
    static constexpr double WIND = 36 * BEAT, BLOWN = 40 * BEAT, CYCLE = 62 * BEAT; // built, whole until WIND, and then a shape
    enum Shape { AWAY, TORNADO, PLANET, OCEAN, DEEP, OBJECT, DUST };
    static constexpr int NET = 96; // corners across the cover once it's whole
    static constexpr float FLOOR = -19.2f, FOV = 46;

    // Where a place on the cover is, once the music has hold of it.
    static constexpr const char* HOME = R"(
uniform mat4 view;uniform float T,age,bass,flip,ground,tense,burst,near_;uniform mediump sampler2D H;
const float BEAT=.625;
float whole(){return smoothstep(18.*BEAT,20.*BEAT,age);}
float wave(float r){return texture(H,vec2(clamp(r*.42,.002,.998),.5)).r;}
float gone(vec2 uv,float die){return 36.*BEAT+mix(3.2*BEAT*(uv.x*.55+(1.-uv.y)*.45)+.5*die,.3*length(uv-.5)+.12*die,burst);}
vec3 home(vec2 uv,float relief,out float w){vec2 p=(uv-.5)*36.;float r=length(p)/25.5,all=whole();w=wave(r)*all;
 float hb=age/BEAT-20.,hit=step(0.,hb)*exp(-hb*.55)*exp(-pow((length(uv-.5)-hb*.26)/.05,2.));
 // With the bass gone it rises, strains towards you, and shivers.
 float g=tense*all;vec2 s=g*g*vec2(sin(T*31.+p.y*.9),cos(T*37.+p.x*.8))*.09;p=p*(1.+.035*g*(1.+.5*sin(T*9.)*g))+s;p.y+=1.1*g;
 return vec3(p,hit*5.+(relief-.4)*3.6*(1.+.35*bass*all+1.5*g)+g*g*.35*sin(p.x*.8+T*23.)*sin(p.y*.7-T*19.)+w*4.2*(1.-.35*r)+all*.7*sin(p.x*.16+T*.9)*sin(p.y*.13-T*.7));}
)";
    // Where every grain is next. Worked out once a picture, and kept on the graphics chip.
    static constexpr const char* MOVE = R"(
layout(location=0)in vec2 uv;layout(location=2)in vec4 d;layout(location=3)in vec4 land;layout(location=4)in vec4 st;layout(location=5)in vec4 was;layout(location=6)in vec4 ran;layout(location=7)in vec4 thing;
uniform float dt,kick,push,snap,hiss,tune,pitch,grow,fresh,spin,crack,kicks,twist,halo,level;uniform vec4 way;uniform int shape;out vec4 is;out vec4 runs;
vec3 flow(vec3 p,float t){return vec3(sin(p.y*.17+t)+cos(p.z*.13-t*.7),sin(p.z*.15-t*.8)+cos(p.x*.12+t),sin(p.x*.16+t*.6)+cos(p.y*.14-t));}
vec3 shapeOf(vec2 uv,vec2 p,float deep){
 float a,h,r;
 if(shape==1){h=uv.y+.04*(d.x-.5);r=(2.2+15.*h*h+4.*h)*(1.+.22*(d.y-.5))+3.*d.z*d.z*step(.9,d.w);a=uv.x*6.2832+T*(2.6-1.5*h)+d.y*.5;
  return vec3(cos(a)*r+3.*sin(h*3.+T*.8),h*36.-18.,sin(a)*r+2.*cos(h*2.6-T*.7));}
 if(shape==2){a=(uv.x-.5)*6.2832+T*.32;h=(uv.y-.5)*2.9;r=13.5+2.2*deep+1.5*bass;
  if(d.w>.86){float q=19.+7.*d.y;a=a*1.4+d.x*6.28;return vec3(cos(a)*q,.35*(d.z-.5)+sin(a)*q*.30,sin(a)*q*.95);}
  return vec3(sin(a)*cos(h),sin(h),cos(a)*cos(h))*r;}
 if(shape==3){vec2 q=vec2((uv.x-.5)*84.,18.-uv.y*66.);r=length(q-vec2(0.,-12.))/42.;
  return vec3(q.x,-9.+(1.6+2.6*bass)*sin(q.x*.11+T*1.3)*cos(q.y*.13-T)+1.2*sin(q.x*.23-T*1.7+q.y*.1)+6.*wave(r)*(1.-.4*r)+3.*(deep-.4),q.y);}
 if(shape==6){ // nobody knows yet what's on: dust, that drifts in and gathers
  float s=T*(.22+.34*d.z*d.z)*(d.w>.5?1.:.8);a=d.x*6.2832+s;r=mix(40.,17.,near_)*(.22+.78*sqrt(d.y))*(1.+.16*bass+.10*sin(T*.8+d.z*9.));
  h=(d.w-.5)*mix(34.,15.,near_)*(1.-.35*d.y)+2.2*sin(a*2.+T*.6)+5.*wave(r/40.)*(d.z-.3);return vec3(cos(a)*r*1.25,h,sin(a)*r*.8);}
 if(shape==5){ // the thing on the cover, all the way round. It plays along, each part of the music with something else
  vec3 q=thing.xyz,cell=floor(q*2.3+vec3(.37,.61,.13)),mid=(cell+.5-vec3(.37,.61,.13))/2.3;float id=fract(sin(dot(cell,vec3(12.9,78.2,37.7)))*43758.5),grow_=smoothstep(40.*BEAT,45.*BEAT,age);
  // A kick knocks lumps off its skin, others each time. Only some of the grains go: what is under them stays whole, because on
  // many covers it's a person.
  float mine=exp(-pow((fract(id+kicks*.381966)-.5)/.27,2.)),jump=crack*mine*step(d.y,.42);q+=normalize(mix(q,mid,.6)+vec3(0.,.04,0.))*jump*(.20+.26*d.y);
  // The bass fills it from below.
  float low=1.-smoothstep(-.9,.9,q.y);q*=1.+bass*(.05+.10*low)+wave(length(thing.xyz)*1.1)*.05;
  // The melody lifts a ring of it off, at its own height, and carries it round.
  float ring=halo*exp(-pow((thing.y-level)/.16,2.))*step(.55,d.w)*(.35+.65*d.z),round_=halo*ring*.9*(.6+.8*d.x);q.xz*=1.+.55*ring;q.y+=.05*ring*sin(T*3.+d.x*6.28);
  // A snare wrings it.
  a=spin+round_+twist*q.y*1.15;float c=cos(a),s=sin(a);q=vec3(q.x*c+q.z*s,q.y,q.z*c-q.x*s)*25.*mix(1.,1.04,grow_);q.y+=-.6+1.5*bass;
  return q;}
 h=(deep-.45)*27.;return vec3(p*(1.-h/74.),h);} // the photo itself, with its far things far
void main(){
 gl_Position=vec4(9.,9.,9.,1.);gl_PointSize=1.;
 float t1=dot(land,way)*18.*BEAT,fly=1.5+1.1*d.z,k=clamp((age-(t1-fly))/fly,0.,1.),leaves=gone(uv,d.y),out_=max(0.,age-leaves);
 float sits=smoothstep(t1+.3,t1+1.,age)*(1.-smoothstep(leaves-.45,leaves,age)),e=k*k*k*(k*(k*6.-15.)+10.);e=mix(e,k*k,.45);
 vec2 p=(uv-.5)*36.;float R0=length(p)/25.5,a,w,here=1.;vec3 g,at=home(uv,st.r*1.2,w),q=at;
 if(k<1.){ // on its way in
  if(way.x>.5){float a0=atan(p.y,p.x),R=3.+37.*pow(R0,.85);a=a0-.31*sin(3.*a0)+log(R)*1.5;g=vec3(cos(a)*R,(d.w-.5)*(1.+16./(R*.5+1.)),-sin(a)*R)+(d.xyz-.5)*1.6;}
  else if(way.y>.5){here=step(d.y,.72);g=vec3(p.x*.55+(d.x-.5)*9.,17.+13.*(uv.y*.75+.25*d.y)+2.*sin(p.x*.4+T),(d.z-.5)*9.);}
  else if(way.z>.5){here=step(d.y,.72);float lane=floor((1.-st.b)*6.999),s=(d.y-.5)*1.5;a=lane*.8976+.4+T*.10+s;g=vec3(cos(a)*31.,sin(a)*19.+(d.z-.5)*2.6,-9.+15.*sin(a*2.-s)+(d.x-.5)*2.6);}
  else{here=step(d.y,.62);vec2 o=(uv-.5)*2.;o*=sqrt(1.-o.yx*o.yx*.5);float z=sqrt(max(0.,1.-dot(o,o)));g=vec3(o,d.x<.5?z:-z)*(21.+4.*d.y*d.y*d.y);}
  if(k>0.)here=1.;
  float ct=cos(T*.18),sn=sin(T*.18);if(way.x+way.w>.5)g.xz=mat2(ct,-sn,sn,ct)*g.xz;
  if(way.x>.5){g.yz=mat2(.42,-.907,.907,.42)*g.yz;g.xy=mat2(.95,.31,-.31,.95)*g.xy;g.z-=12.;}else if(way.w>.5)g.z-=6.;
  q=mix(g,at,e);float turn=(1.-e)*k*(2.6+1.3*d.y)*(1.-.88*way.y);q.xy=mat2(cos(turn),-sin(turn),sin(turn),cos(turn))*q.xy;
 }
 float loose=1.-e,thin=1.;
 if(out_>0.){loose=min(1.,out_*mix(.8,8.,burst));
  if(shape==0){q=at+vec3(9.+10.*d.x,3.+6.*(d.y-.3),7.*(d.z-.2))*out_*out_*.9;thin=1.-smoothstep(1.4,2.6,out_);}
  else{float f=smoothstep(mix(0.,.25,burst),1.,out_/mix(2.6,3.2,burst));q=mix(at,shapeOf(uv,p,st.r*1.2),f)+vec3(0.,0.,9.*sin(f*3.14)*(d.z-.3));}}
 vec3 x=was.xyz,v=ran.xyz,off=x-q;float far=length(off),knocked=sits*smoothstep(.1,1.2,far);
 // The pull home: firm where it has to land on time, soft where it's free, and softest for one that was knocked off.
 float firm=out_>0.&&(shape==2||shape==4)?1.:out_>0.&&shape==5?2.4:0.,pull=mix(mix(95.,mix(13.,34.,firm),loose),5.,knocked); // thrown, they fly free for a moment before anything calls them
 pull*=mix(1.,mix(.06,1.,smoothstep(.5,2.6,out_)),burst*step(.0001,out_));float drag=2.*sqrt(pull)*mix(.95,.6,max(loose,knocked));
 vec3 force=-off*pull-v*drag;
 float free=max(loose,knocked);
 force+=flow(x*(1.+.2*bass)+d.xyz*3.,T*.7)*free*(4.+30.*tune)*max(.10,1.-.45*firm*firm);        // the melody stirs,
 force+=vec3(-x.z,(pitch-.4)*14.,x.x)*free*tune*max(0.,1.-.7*min(firm,1.43))*vec3(.5,1.,.5);                     // and carries them round, higher as it goes higher
 v+=force*dt;
 // The drums: a kick throws them out from the middle, a snare shakes them sideways.
 float ring=exp(-pow((R0-.42*d.w)/.35,2.)),luck=step(mix(.35,.0,loose),fract(d.x*7.3+d.y*3.1+T*.37));
 vec3 out3=normalize(vec3(p.x+(d.x-.5)*6.,p.y+(d.z-.5)*6.,9.+8.*d.w));if(shape>0&&out_>1.5)out3=normalize(x+vec3(.01));
 v+=out3*push*luck*(shape==5&&out_>2.?.35:1.)*mix(17.*ring,7.+9.*d.z,loose)*(.5+d.w);
 v+=(d.zxy-.5)*vec3(1.,.8,.7)*snap*luck*(shape==5&&out_>2.?.35:1.)*mix(9.,13.,loose);
 if(burst>.5&&out_>0.&&out_<=dt*1.01)v=normalize(vec3(p*(.6+.5*d.y)+(d.xz-.5)*9.,5.+13.*d.w*d.w))*(16.+44.*d.z*d.z)*(1.15-.45*R0);
 x+=v*dt;
 float still=sits*(1.-smoothstep(.25,1.3,length(x-q)));                              // sat, and behind the sharp cover: not needed
 float land_=exp(-pow((age-t1)/.13,2.))*step(.01,k);
 float full=mix((.10+.13*pow(d.y,6.))*min(grow,1.35),36./SEATS*1.95*grow,max(e*(1.-loose),(shape==5?.86:shape==6?.25+.6*pow(d.y,5.):shape>0?.62:.0)*smoothstep(0.,2.,out_)));
 float want=full*(1.+land_*.9)*(1.+.7*hiss*free*step(.7,d.y))*(1.-still)*here*thin;
 float size=want>was.w||land_>.1?mix(was.w,want,1.-exp(-dt*(land_>.1?40.:5.))):mix(was.w,want,1.-exp(-dt*9.));
 if(fresh>.5||(still>=1.&&size<.004)){x=q;v=vec3(0.);size=fresh>.5?0.:size;}
 is=vec4(x,size);runs=vec4(v,0.);
})";
    static constexpr const char* GRAIN = R"(#version 300 es
precision highp float;layout(location=0)in vec2 uv;layout(location=1)in vec4 ink;layout(location=5)in vec4 was;uniform mat4 view;layout(location=7)in vec4 hue;uniform mediump sampler2D film;uniform float shows,turned,blank;uniform float px,glow,ground,flip;flat out mediump vec3 c;
void main(){gl_Position=vec4(9.,9.,9.,1.);gl_PointSize=1.;c=ink.rgb;vec3 q=was.xyz;if(was.w<.01||q.y<ground)return;
 if(turned>0.)c=mix(c,hue.rgb,turned);
 if(blank>0.)c=mix(c,vec3(.93,.90,.84)*(.22+.78*fract(uv.x*913.7+uv.y*517.3)),blank);
 if(shows>0.)c=mix(c,textureLod(film,vec2(.5+(uv.x-.5)*.5625,uv.y),0.).rgb,shows);
 if(flip>.5){float h=q.y-ground;q.y=ground-h;c*=.30*exp(-h*.07);}
 vec4 v=view*vec4(q,1.);if(v.w<1.)return;float s=was.w*px/v.w;if(glow>0.){c*=min(1.,was.w*8.);s=max(3.,glow*px/v.w);}if(s<.35)return;gl_PointSize=max(1.,s);gl_Position=v;
})";
    static constexpr const char* DOT = R"(#version 300 es
precision mediump float;flat in vec3 c;out vec4 o;void main(){vec2 p=gl_PointCoord-.5;if(dot(p,p)>.25)discard;o=vec4(c,1.);})";
    static constexpr const char* HAZE = R"(#version 300 es
precision mediump float;flat in vec3 c;uniform float much;out vec4 o;void main(){vec2 p=gl_PointCoord*2.-1.;float k=max(0.,1.-dot(p,p));o=vec4(c*k*k*much,1.);})";
    // The cover itself. It appears seat by seat, right behind the grain that lands there.
    static constexpr const char* SHEET = R"(
layout(location=0)in vec2 at;layout(location=1)in float relief;out vec2 uv;out mediump float shade,lifted;
void main(){uv=at;float w;vec3 q=home(at,relief,w);q.z-=.12*(1.-whole());lifted=w;shade=1.;
 if(flip>.5){float h=q.y-ground;q.y=ground-h;shade=.30*exp(-max(0.,h)*.07);}gl_Position=view*vec4(q,1.);})";
    static constexpr const char* PRINT = R"(
precision highp float;in vec2 uv;in mediump float shade,lifted;uniform mediump sampler2D cover,landing,dust,film;uniform float shows;uniform vec4 way;uniform float age,dark,burst,arrive;out vec4 o;
void main(){
#if LOOSE
 float die=texture(dust,uv).r;if(die>=arrive)discard;
 if(age<dot(texture(landing,uv),way)*11.25||age>22.5+mix(2.*(uv.x*.55+(1.-uv.y)*.45)+.5*die,.3*length(uv-.5)+.12*die,burst))discard;
#endif
 vec3 c=texture(cover,vec2(uv.x,1.-uv.y)).rgb;
 if(shows>0.)c=mix(c,texture(film,vec2(.5+(uv.x-.5)*.5625,uv.y)).rgb,shows);
 // On a dark cover the black lets a little of the light behind it through, where the music lifts it.
 float black=1.-smoothstep(.02,.16,max(c.r,max(c.g,c.b)));
 vec2 edge=min(uv,1.-uv)/fwidth(uv);
 o=vec4(c*shade,clamp(min(edge.x,edge.y)+.5,0.,1.)*(1.-.7*dark*black*smoothstep(.12,.8,lifted)));})";
    // The room: black, with the cover's own light thrown softly on the wall. From living/room.js.
    static constexpr const char* ROOM = R"(#version 300 es
precision highp float;in vec2 v;uniform mediump sampler2D spill,cover;uniform float t,dark,beat,k,wide,blank;uniform vec3 a,b;out vec4 o;
void main(){vec2 q=(v-.5)*2.*vec2(.4245*wide,.4245);float L=length(q),ang=atan(q.y,q.x);vec3 c=vec3(0.);
 for(int i=-3;i<4;i++){float g=ang+float(i)*.11;c+=texture(spill,.5+.44*vec2(cos(g),sin(g))*smoothstep(0.,.45,L)).rgb*(4.-abs(float(i)))/16.;}
 c=mix(vec3(dot(c,vec3(.33))),c,.85);float ray=.88+.12*sin(ang*5.+t*.21+sin(ang*3.-t*.13)*1.6),halo=.8*exp(-L*L*4.)*ray+.2*exp(-L*L*1.3);
 vec3 l=c*halo*(.007+.068*dark)*(.75+.35*beat+.25*k)+mix(a,b,.5+.5*sin(q.x*2.+t*.15+q.y*3.))*.003+.002,z=vec3(0.);
 for(int y=-1;y<2;y++)for(int x=-1;x<2;x++)z+=pow(textureLod(cover,vec2(.5+q.x*.55+float(x)*.055,.5-q.y*.62+float(y)*.055),6.5).rgb,vec3(2.2))*float((2-abs(x))*(2-abs(y)))/16.;
 l+=z*.045*(1.-dark)*exp(-L*L*.55)*(.8+.35*beat);l*=exp(-L*L*2.4)*(1.-.8*blank);o=vec4(pow(l,vec3(1./2.2)),1.);})";
    static constexpr const char* WALL = R"(#version 300 es
precision highp float;in vec2 v;uniform mediump sampler2D room,grit,film;uniform vec2 shift;uniform float shows;out vec4 o;
void main(){vec3 c=texture(room,v).rgb;if(shows>0.){vec2 q=v-.5;c=mix(c,texture(film,v).rgb*.45*(1.-dot(q,q)*1.1),shows);}o=vec4(c+(texelFetch(grit,ivec2(gl_FragCoord.xy+shift)&127,0).r-.5)/255.,1.);})";

    Program move, grain, haze, loose, whole, room, wall;
    GLuint things = 0;
    bool has = false; // is there an object for this cover?
    GLuint seats = 0, net = 0, netAt = 0, netPlaces = 0, netRelief = 0, corners = 0, history = 0;
    GLuint places[2] = {}, moveAt[2] = {}, drawAt[2] = {}; // where the grains are, and where they were
    int here = 0;
    bool fresh = true;                                     // a new cover: nobody is anywhere yet
    int shape = AWAY, turn = 0;
    GLuint grit = 0;                                       // a little noise against banding
    long frame = 0;
    GLuint cover = 0, landing = 0, dust = 0, spill = 0;
    Target small;
    std::unique_ptr<Cover> now, next;
    double age = 0, yaw = 0, up = 0.1, far = 95, aim = 0;
    int way = 0;
    double tense = 0;   // the bass is gone, and may come back any moment
    bool waiting = false, left = false; // for a name; and nothing on the screen, because the record is over
    double waited = 0, blank = 0, arrive = 1;
    // What the music does to an object.
    struct { double spin = 0, crack = 0, twist = 0, turning = 0, halo = 0, level = 0; int kicks = 0, held = 0; bool odd = false; } play;
    void perform(const Music& m, bool thrown) {
        const double dt = std::min(0.05, m.dt), calm = m.gentle ? 0.35 : 1;
        play.spin += dt * (0.30 + 0.45 * m.song.lift) * (1 - 0.8 * tense);
        play.crack *= std::exp(-dt * 5);
        if (thrown || m.kickHit * calm > 0.12) {
            const double how = thrown ? 2.2 : m.kickHit * calm * (0.55 + 0.6 * m.song.lift);
            if (how > play.crack) play.crack = how, play.kicks = (play.kicks + 1) % 1000;
        }
        if (m.snareHit * calm > 0.12) play.odd = !play.odd, play.turning += (play.odd ? 1 : -1) * m.snareHit * calm * 3.4;
        for (int i = 0; i < 4; i++) { // a spring, that swings back a few times
            play.turning += (-play.twist * 150 - play.turning * 5) * dt / 4;
            play.twist += play.turning * dt / 4;
        }
        const double tune = m.parts.melody * calm;
        play.halo += (tune - play.halo) * near(dt, tune > play.halo ? 9 : 2.5);
        play.level += (clamp(m.parts.height * 2 - 1, -0.85, 0.85) - play.level) * near(dt, 6);
    }
    bool burst = false; // it did, and this is how the cover went

    void dress() {
        now = std::move(next);
        glBindBuffer(GL_ARRAY_BUFFER, seats);
        glBufferData(GL_ARRAY_BUFFER, GLsizeiptr(now->grains.size() * sizeof(Cover::Grain)), now->grains.data(), GL_STATIC_DRAW);
        if (!now->object.empty() && (!has || !now->quiet)) turn = 0; // its object comes first
        has = !now->object.empty();
        glBindBuffer(GL_ARRAY_BUFFER, things);
        if (has) glBufferSubData(GL_ARRAY_BUFFER, 0, GLsizeiptr(now->object.size() * sizeof(Cover::Place)), now->object.data());
        now->object = {};
        for (GLuint* t : {&cover, &landing, &dust, &spill}) if (*t) glDeleteTextures(1, t);
        constexpr int n = Cover::SEATS, r = Cover::SMALL;
        cover = texture(GL_RGBA8, now->size, now->size, GL_RGBA, GL_UNSIGNED_BYTE, now->pixels.data(), false, true);
        landing = texture(GL_RGBA8, n, n, GL_RGBA, GL_UNSIGNED_BYTE, now->landing.data(), true);
        dust = texture(GL_R8, n, n, GL_RED, GL_UNSIGNED_BYTE, now->dust.data(), true);
        spill = texture(GL_RGBA8, Cover::SPILL, Cover::SPILL, GL_RGBA, GL_UNSIGNED_BYTE, now->spill.data());
        std::vector<float> z;
        for (int y = 0; y <= NET; y++)
            for (int x = 0; x <= NET; x++) {
                double a = clamp(double(x) / NET * r - 0.5, 0, r - 1.001), b = clamp(double(y) / NET * r - 0.5, 0, r - 1.001);
                int i = int(a), j = int(b);
                auto at = [&](int p, int q) { return now->relief[q * r + p]; };
                z.push_back(float((at(i, j) * (1 - a + i) + at(i + 1, j) * (a - i)) * (1 - b + j) + (at(i, j + 1) * (1 - a + i) + at(i + 1, j + 1) * (a - i)) * (b - j)));
            }
        glBindBuffer(GL_ARRAY_BUFFER, netRelief);
        glBufferData(GL_ARRAY_BUFFER, GLsizeiptr(z.size() * 4), z.data(), GL_STATIC_DRAW);
        if (!now->quiet && !waiting) fresh = true; // the dust knows where it is: it becomes the cover from there
        now->grains = {}, now->landing = {}, now->pixels = {}; // the graphics chip has them now
    }

public:
    Video* video = nullptr;
    int only = -1;               // always this shape, for looking at one
    int count = 90000;           // grains to draw; main.cpp finds out how many this computer can manage
    static constexpr int MOST = Cover::SEATS * Cover::SEATS;

    Build() {
        move = Program("#version 300 es\nprecision highp float;\n#define SEATS " + std::to_string(Cover::SEATS) + ".\n" + HOME + MOVE,
                       "#version 300 es\nprecision lowp float;out vec4 o;void main(){o=vec4(0.);}", {"is", "runs"});
        grain = Program(GRAIN, DOT), haze = Program(GRAIN, HAZE);
        std::string sheet = std::string("#version 300 es\nprecision highp float;\n") + HOME + SHEET;
        loose = Program(sheet, std::string("#version 300 es\n#define LOOSE 1\n") + PRINT);
        whole = Program(sheet, std::string("#version 300 es\n#define LOOSE 0\n") + PRINT);
        room = Program(FLAT, ROOM);
        wall = Program(FLAT, WALL);
        small.size(240, 135, GL_RGB10_A2, GL_UNSIGNED_INT_2_10_10_10_REV, false);

        glGenBuffers(1, &seats);
        glGenBuffers(1, &things);
        glBindBuffer(GL_ARRAY_BUFFER, things);
        glBufferData(GL_ARRAY_BUFFER, MOST * GLsizeiptr(sizeof(Cover::Place)), nullptr, GL_STATIC_DRAW);
        glGenBuffers(2, places);
        glGenVertexArrays(2, moveAt);
        glGenVertexArrays(2, drawAt);
        constexpr int step = sizeof(Cover::Grain);
        for (int side = 0; side < 2; side++) {
            glBindBuffer(GL_ARRAY_BUFFER, places[side]);
            glBufferData(GL_ARRAY_BUFFER, MOST * 32, nullptr, GL_DYNAMIC_COPY);
            for (GLuint at : {moveAt[side], drawAt[side]}) {
                const bool moves = at == moveAt[side];
                glBindVertexArray(at);
                glBindBuffer(GL_ARRAY_BUFFER, seats);
                for (int i = 0; i < 5; i++) {
                    if (moves ? i == 1 : i > 1) continue;
                    if (i) glVertexAttribPointer(GLuint(i), 4, GL_UNSIGNED_BYTE, GL_TRUE, step, reinterpret_cast<void*>(size_t(i * 4)));
                    else glVertexAttribPointer(0, 2, GL_UNSIGNED_SHORT, GL_TRUE, step, nullptr);
                    glEnableVertexAttribArray(GLuint(i));
                }
                glBindBuffer(GL_ARRAY_BUFFER, things);
                if (moves) glVertexAttribPointer(7, 4, GL_SHORT, GL_TRUE, sizeof(Cover::Place), nullptr);
                else glVertexAttribPointer(7, 4, GL_UNSIGNED_BYTE, GL_TRUE, sizeof(Cover::Place), reinterpret_cast<void*>(8));
                glEnableVertexAttribArray(7);
                glBindBuffer(GL_ARRAY_BUFFER, places[side]);
                glVertexAttribPointer(5, 4, GL_FLOAT, GL_FALSE, 32, nullptr);
                glEnableVertexAttribArray(5);
                if (!moves) continue;
                glVertexAttribPointer(6, 4, GL_FLOAT, GL_FALSE, 32, reinterpret_cast<void*>(16));
                glEnableVertexAttribArray(6);
            }
        }

        std::vector<float> net_;
        std::vector<uint16_t> order;
        for (int y = 0; y <= NET; y++)
            for (int x = 0; x <= NET; x++) net_.push_back(float(x) / NET), net_.push_back(float(y) / NET);
        for (int y = 0; y < NET; y++)
            for (int x = 0; x < NET; x++) {
                int a = y * (NET + 1) + x;
                for (int k : {a, a + 1, a + NET + 1, a + NET + 1, a + 1, a + NET + 2}) order.push_back(uint16_t(k));
            }
        corners = GLuint(order.size());
        glGenVertexArrays(1, &netAt);
        glBindVertexArray(netAt);
        glGenBuffers(1, &netPlaces);
        glBindBuffer(GL_ARRAY_BUFFER, netPlaces);
        glBufferData(GL_ARRAY_BUFFER, GLsizeiptr(net_.size() * 4), net_.data(), GL_STATIC_DRAW);
        glVertexAttribPointer(0, 2, GL_FLOAT, GL_FALSE, 0, nullptr);
        glGenBuffers(1, &netRelief);
        glBindBuffer(GL_ARRAY_BUFFER, netRelief);
        glVertexAttribPointer(1, 1, GL_FLOAT, GL_FALSE, 0, nullptr);
        glEnableVertexAttribArray(0);
        glEnableVertexAttribArray(1);
        glGenBuffers(1, &net);
        glBindBuffer(GL_ELEMENT_ARRAY_BUFFER, net);
        glBufferData(GL_ELEMENT_ARRAY_BUFFER, GLsizeiptr(order.size() * 2), order.data(), GL_STATIC_DRAW);
        std::mt19937 roll(1);
        std::vector<uint8_t> noise(128 * 128);
        for (auto& n : noise) n = uint8_t(roll());
        grit = texture(GL_R8, 128, 128, GL_RED, GL_UNSIGNED_BYTE, noise.data(), true);
        history = texture(GL_R8, Music::PAST, 1, GL_RED, GL_UNSIGNED_BYTE, nullptr);
    }

    double aside = 0; // 1: it makes room for the lyrics
    bool gathering() const { return waiting; }
    // The needle is down, and nobody knows yet what's on. Whatever is there turns to dust.
    void gather() {
        if (!now || waiting) return;
        waiting = true, waited = 0, burst = false, shape = DUST;
        age = left ? 56 * BEAT : std::max(age, WIND);
        left = false;
    }
    // Nobody is going to say what's on, so it's the cover that was there.
    void begin() { if (left) left = false, age = 0, fresh = true; }
    // The record is over: the wind takes the cover, and nothing comes after it.
    void leave() {
        if (!now || waiting || left) return;
        left = true, burst = false, shape = AWAY, age = std::max(age < 20 * BEAT ? 0 : age, WIND);
    }
    // A new cover: the wind takes the old one, then the new one builds itself.
    void wear(std::unique_ptr<Cover> c) {
        if (c->quiet && next && !next->quiet) c->quiet = false; // the one it belongs to hasn't been on yet
        next = std::move(c);
        if (!now || next->quiet) return;
        if (waiting) { // there it is
            dress();
            waiting = false, shape = AWAY, age = 6 * BEAT, arrive = 0, way = (way + 1) & 3;
            return;
        }
        if (left) { left = false, age = CYCLE; return; }
        if (age < 14 * BEAT) age = CYCLE - 0.01;
        else if (age < WIND) shape = AWAY, age = WIND;
        else if (shape != AWAY && age < CYCLE) age = CYCLE - 0.01; // it's a shape: the new cover builds itself where that was
    }
    void start(int style, int as = -1) { way = style & 3, age = 0, only = as; }
    double at() const { return age / BEAT; }
    bool busy() const { return age < 20.2 * BEAT || age > 35 * BEAT; } // are there grains in the air?

    void draw(const Screen& to, const Music& m) {
        age += m.dt;
        double off = std::fmod(std::fmod(age - m.clock, BEAT) + BEAT * 1.5, BEAT) - BEAT / 2;
        age = std::max(0.0, age - off * near(m.dt, 3));
        if (waiting) age = std::min(age, 56 * BEAT), waited += m.dt, shape = DUST;
        if (left) age = std::min(age, BLOWN - 0.01);
        // Nothing is on: once the cover is whole, it stays so. A new one still comes.
        if (!m.playing && !next && age > 20.5 * BEAT && age < 34.5 * BEAT) age = std::min(age, 34 * BEAT);
        blank += ((waiting && age > 38 * BEAT ? 1 : 0) - blank) * near(m.dt, waiting ? 1.6 : 1.9);
        if (blank < 0.004) blank = 0;
        arrive = std::min(1.01, arrive + m.dt / 3.2);
        if (age > (shape == AWAY && age > WIND ? BLOWN : CYCLE) || !now) {
            burst = false;
            if (now) age = 0, way = (way + 1) & 3, shape = AWAY;
            if (next) dress();
            if (!now) return;
        }
        // An object is worth a longer look: four times four beats more.
        if (shape == OBJECT && age < WIND) play.held = 0;
        if (shape == OBJECT && age > 52 * BEAT && age < 53 * BEAT && play.held < 4 && only < 0 && !(next && !next->quiet)) age -= 4 * BEAT, play.held++;
        if (age < WIND && !burst && beatsOf(age - m.dt) < 35 && beatsOf(age) >= 35) choose();

        // The bass comes back: a whole cover bursts, all of it at once. Anything else is thrown about.
        const Drop& drop = m.drop;
        const bool sat = age > 20 * BEAT && age < WIND;
        tense += ((sat ? drop.coming : 0) * (m.gentle ? 0.4 : 1) - tense) * near(m.dt, drop.landed ? 30 : 4);
        const bool thrown = drop.landed && !m.gentle;
        if (thrown && sat && !waiting && !left) {
            if (age < 35 * BEAT) choose();
            if (shape == AWAY && !(next && !next->quiet)) choose();
            age = WIND + 0.001, burst = true;
        }

        perform(m, thrown);

        frame++;
        // While the cover is whole, a third of the grains are enough for the drums to knock off.
        const int some = waiting && age > 41 * BEAT ? int(count * (0.05 + 0.75 * smooth((waited - 1) / 9))) : busy() ? count : count / 3;

        // The camera: close and still while the song holds back, wide and restless when it opens up.
        const bool shaped = shape != AWAY && age > WIND;
        double beats = age / BEAT, finished = smooth((beats - 15) / 5) * (1 - smooth((beats - 36) / 3) * (shape == DEEP ? 0.35 : 1)), lift = m.song.lift;
        double facing = (shaped && shape == DEEP ? 0.75 : 0.42) * std::sin(m.motion * (shaped && shape == DEEP ? 0.5 : 0.24)) * 0.8 * (0.45 + 0.9 * lift), wide = 0.88 + 0.2 * lift + 0.1 * m.song.surge, ease = near(m.dt, 1.7);
        yaw += std::atan2(std::sin(facing - yaw), std::cos(facing - yaw)) * near(m.dt, 2.2);
        up += ((shaped && shape == OCEAN ? 0.26 : shaped && shape == PLANET ? 0.14 : 0.05) - up) * ease;
        far += ((80 - 23 * finished) * wide * (1 - 0.13 * tense) * (shaped && shape == OBJECT ? 0.88 : 1) - far) * ease;
        if (thrown) far *= 1.16; // and you are knocked back a little
        aim += (-1.5 - aim) * ease;
        double e = clamp(up + 0.05 * std::sin(m.motion * 0.4), 0.03, 1.5), d = far * (1 - 0.017 * m.punch);
        float view[16];
        camera(view, yaw, e, d, aim, double(to.w) / to.h);
        for (int c = 0; c < 4; c++) view[c * 4] -= float(0.36 * aside) * view[c * 4 + 3]; // the words are on the right
        float px = float(1 / (2 * std::tan(FOV * M_PI / 360)));

        look(0, history);
        glTexSubImage2D(GL_TEXTURE_2D, 0, 0, 0, Music::PAST, 1, GL_RED, GL_UNSIGNED_BYTE, m.wave.data());
        const GLuint film = video && video->picture() ? video->picture() : cover;
        const double shows = video && video->picture() ? smooth(video->shown) : 0;
        look(1, cover), look(2, landing), look(3, dust), look(4, spill);

        auto common = [&](Program& p, bool flip) {
            p.use();
            glUniformMatrix4fv(p["view"], 1, GL_FALSE, view);
            p.set("T", m.motion), p.set("age", age), p.set("tense", tense), p.set("burst", burst ? 1.0 : 0.0), p.set("bass", m.bass), p.set("near_", smooth(waited / 11)), p.set("ground", FLOOR), p.set("flip", flip ? 1.0 : 0.0), p.set("H", 0);
            glUniform4f(p["way"], way == 0, way == 1, way == 2, way == 3);
        };
        auto throwGrains = [&](Program& p, bool flip, int n, double glow) {
            p.use();
            glUniformMatrix4fv(p["view"], 1, GL_FALSE, view);
            p.set("ground", shaped && shape == OCEAN ? -100.0 : double(FLOOR)), p.set("flip", flip ? 1.0 : 0.0);
            look(7, film), p.set("film", 7), p.set("shows", video && video->where == 1 ? shows : 0.0);
            // On the object they have its colours, which are the cover's too. They get their own back before the cover does.
            p.set("turned", shaped && shape == OBJECT ? smooth((age - WIND - 0.6) / 2) * (1 - smooth((age - CYCLE + 1.8) / 1.6)) : 0.0);
            p.set("blank", blank);
            p.set("glow", glow), p.set("much", 0.055), p.set("px", px * (glow ? small.h : to.h));
            glBindVertexArray(drawAt[here]);
            glDrawArrays(GL_POINTS, 0, n);
        };

        // Move them.
        common(move, false);
        const Parts& parts = m.parts;
        const double calm = m.gentle ? 0.35 : 1;
        move.set("dt", std::min(0.034, m.dt)), move.set("kick", m.kick), move.set("push", (thrown ? 3 : m.kickHit) * calm * (0.55 + 0.6 * lift)), move.set("snap", m.snareHit * calm * (0.5 + 0.6 * lift));
        move.set("hiss", parts.hat * calm), move.set("tune", parts.melody * calm), move.set("pitch", parts.height), move.set("fresh", fresh ? 1.0 : 0.0), move.set("shape", shape);
        move.set("grow", std::sqrt(double(MOST) / count));
        move.set("spin", play.spin), move.set("crack", play.crack), move.set("kicks", double(play.kicks)), move.set("twist", play.twist), move.set("halo", play.halo), move.set("level", play.level);
        const bool first = fresh; // everyone, once: those not used now may be later
        fresh = false;
        glBindVertexArray(moveAt[here]);
        glBindBufferBase(GL_TRANSFORM_FEEDBACK_BUFFER, 0, places[here ^ 1]);
        glEnable(GL_RASTERIZER_DISCARD);
        glBeginTransformFeedback(GL_POINTS);
        glDrawArrays(GL_POINTS, 0, first ? MOST : some);
        glEndTransformFeedback();
        glDisable(GL_RASTERIZER_DISCARD);
        glBindBufferBase(GL_TRANSFORM_FEEDBACK_BUFFER, 0, 0);
        here ^= 1;

        // The room, small, with a soft glow around the grains that are in the air.
        // It's soft all over, so half as often is enough.
        glDisable(GL_DEPTH_TEST);
        glDisable(GL_BLEND);
        if (frame & 1) { // odd ones, so also the first
        glBindFramebuffer(GL_FRAMEBUFFER, small.frame);
        glViewport(0, 0, small.w, small.h);
        room.use();
        room.set("spill", 4), room.set("cover", 1), room.set("t", m.motion), room.set("dark", now->dark), room.set("beat", m.punch + 1.6 * drop.fall - 0.5 * tense), room.set("k", m.keys + 0.3 * m.bass);
        room.set("wide", double(to.w) / to.h), room.set("blank", blank);
        glUniform3fv(room["a"], 1, now->wall), glUniform3fv(room["b"], 1, now->wall + 3);
        fill();
        glEnable(GL_BLEND);
        glBlendFunc(GL_ONE, GL_ONE);
        throwGrains(haze, false, 2500, 3.2);
        glDisable(GL_BLEND);
        }

        glBindFramebuffer(GL_FRAMEBUFFER, to.frame);
        glViewport(0, 0, to.w, to.h);
        glDepthMask(GL_TRUE);
        glClear(GL_DEPTH_BUFFER_BIT | GL_COLOR_BUFFER_BIT);
        wall.use();
        look(5, small.colour);
        look(6, grit);
        look(7, film), wall.set("film", 7), wall.set("shows", video && video->where == 2 ? shows : 0.0);
        wall.set("room", 5), wall.set("grit", 6);
        glUniform2f(wall["shift"], float(frame * 37 % 128), float(frame * 61 % 128));
        fill();

        glEnable(GL_DEPTH_TEST);
        glDepthFunc(GL_LEQUAL);
        Program& sheet = busy() ? loose : whole;
        for (bool flip : {true, false}) {
            // A reflection adds its light to the floor. The cover itself only blends at its edges.
            if (flip) glEnable(GL_BLEND);
            glBlendFunc(GL_SRC_ALPHA, flip ? GL_ONE : GL_ONE_MINUS_SRC_ALPHA);
            if (!flip || !shaped || shape != OCEAN) throwGrains(grain, flip, flip ? some / 6 : some, 0);
            glEnable(GL_BLEND);
            if (beats < 3.5 || beats > 40.8) { glDisable(GL_BLEND); continue; }
            common(sheet, flip);
            look(7, film), sheet.set("film", 7), sheet.set("shows", video && video->where == 1 ? shows : 0.0);
            sheet.set("cover", 1), sheet.set("landing", 2), sheet.set("dust", 3), sheet.set("dark", now->dark), sheet.set("arrive", arrive);
            glBindVertexArray(netAt);
            glDrawElements(GL_TRIANGLES, GLsizei(corners), GL_UNSIGNED_SHORT, nullptr);
            glDisable(GL_BLEND);
        }
    }

private:
    static double beatsOf(double t) { return t / BEAT; }
    void choose() { // what it turns into after the cover: each in turn, and the wind now and then, or for a new cover
        static constexpr int turns[] = {TORNADO, DEEP, PLANET, AWAY, OCEAN, DEEP};
        static constexpr int often[] = {OBJECT, DEEP, OBJECT, TORNADO, OBJECT, AWAY};
        shape = only >= 0 ? only : next && !next->quiet ? int(AWAY) : has ? often[turn++ % 6] : turns[turn++ % 6];
    }
    static void camera(float* out, double yaw, double e, double d, double aim, double wide) {
        double z[3] = {std::sin(yaw) * std::cos(e), std::sin(e), std::cos(yaw) * std::cos(e)}; // from the cover to the eye
        double n = std::hypot(z[0], z[2]), x[3] = {z[2] / n, 0, -z[0] / n};
        double y[3] = {z[1] * x[2] - z[2] * x[1], z[2] * x[0] - z[0] * x[2], z[0] * x[1] - z[1] * x[0]};
        double eye[3] = {z[0] * d, aim + z[1] * d, z[2] * d}, f = 1 / std::tan(FOV * M_PI / 360), near_ = 0.5, far_ = 600;
        double v[3][4];
        const double* axes[3] = {x, y, z};
        for (int r = 0; r < 3; r++) {
            for (int c = 0; c < 3; c++) v[r][c] = axes[r][c];
            v[r][3] = -(axes[r][0] * eye[0] + axes[r][1] * eye[1] + axes[r][2] * eye[2]);
        }
        for (int c = 0; c < 4; c++) {
            out[c * 4] = float(f / wide * v[0][c]);
            out[c * 4 + 1] = float(f * v[1][c]);
            out[c * 4 + 2] = float((far_ + near_) / (near_ - far_) * v[2][c] + (c == 3 ? 2 * far_ * near_ / (near_ - far_) : 0));
            out[c * 4 + 3] = float(-v[2][c]);
        }
    }
};
