// Build: the cover, out of grains. From living/grains.js, made to suit a Pi:
// - what never changes about a grain (its seat, colour, and when it lands) is worked out once, and not again for every frame
// - as grains land, the real cover appears behind them at full sharpness, so there are no gaps and the grains can go
// - nothing is drawn twice: the glow is worked out small, and goes only where there is nothing in front of it
// The cover's colours go to the screen exactly as they are.
#pragma once
#include "cover.h"
#include "gl.h"

class Build {
    static constexpr double CYCLE = 40 * BEAT, WIND = 36 * BEAT;
    static constexpr int NET = 96; // corners across the cover once it's whole
    static constexpr float FLOOR = -19.2f, FOV = 46;

    // Where a place on the cover is, once the music has hold of it.
    static constexpr const char* HOME = R"(
uniform mat4 view;uniform float T,age,bass,flip,ground;uniform mediump sampler2D H;
const float BEAT=.625;
float whole(){return smoothstep(18.*BEAT,20.*BEAT,age);}
float wave(float r){return texture(H,vec2(clamp(r*.42,.002,.998),.5)).r;}
float gone(vec2 uv,float die){return 36.*BEAT+3.2*BEAT*(uv.x*.55+(1.-uv.y)*.45)+.5*die;}
vec3 home(vec2 uv,float relief,out float w){vec2 p=(uv-.5)*36.;float r=length(p)/25.5,all=whole();w=wave(r)*all;
 float hb=age/BEAT-20.,hit=step(0.,hb)*exp(-hb*.55)*exp(-pow((length(uv-.5)-hb*.26)/.05,2.));
 return vec3(p,hit*5.+(relief-.4)*3.6*(1.+.35*bass*all)+w*4.2*(1.-.35*r)+all*.7*sin(p.x*.16+T*.9)*sin(p.y*.13-T*.7));}
)";
    static constexpr const char* GRAIN = R"(
layout(location=0)in vec2 uv;layout(location=1)in vec4 ink;layout(location=2)in vec4 d;layout(location=3)in vec4 land;layout(location=4)in vec4 st;
uniform float px,kick,voice,grow,glow;uniform vec4 way;flat out mediump vec3 c;
vec3 flow(vec3 p,float t){return vec3(sin(p.y*.17+t)+cos(p.z*.13-t*.7),sin(p.z*.15-t*.8)+cos(p.x*.12+t),sin(p.x*.16+t*.6)+cos(p.y*.14-t));}
void main(){
 gl_Position=vec4(9.,9.,9.,1.);gl_PointSize=1.;c=ink.rgb;
 float t1=dot(land,way)*18.*BEAT,fly=1.5+1.1*d.z,k=clamp((age-(t1-fly))/fly,0.,1.),leaves=gone(uv,d.y),out_=max(0.,age-leaves);
 // Behind it the sharp cover is already there, so a grain that has sat for a moment isn't needed until the wind.
 float sits=smoothstep(t1+.3,t1+1.,age)*(1.-smoothstep(leaves-.45,leaves,age));
 if(sits>=1.||out_>2.7)return;
 float e=k*k*k*(k*(k*6.-15.)+10.);e=mix(e,k*k,.45);
 vec2 p=(uv-.5)*36.;float R0=length(p)/25.5;vec3 g;float a;
#if WAY==0
 float a0=atan(p.y,p.x),R=3.+37.*pow(R0,.85);a=a0-.31*sin(3.*a0)+log(R)*1.5;g=vec3(cos(a)*R,(d.w-.5)*(1.+16./(R*.5+1.)),-sin(a)*R)+(d.xyz-.5)*1.6;
#elif WAY==1
 if(k<=0.&&d.y>.72)return;
 g=vec3(p.x*.55+(d.x-.5)*9.,17.+13.*(uv.y*.75+.25*d.y)+2.*sin(p.x*.4+T),(d.z-.5)*9.);
#elif WAY==2
 if(k<=0.&&d.y>.72)return;
 float lane=floor((1.-st.b)*6.999),s=(d.y-.5)*1.5;a=lane*.8976+.4+T*.10+s;g=vec3(cos(a)*31.,sin(a)*19.+(d.z-.5)*2.6,-9.+15.*sin(a*2.-s)+(d.x-.5)*2.6);
#else
 if(k<=0.&&d.y>.62)return;
 vec2 o=(uv-.5)*2.;o*=sqrt(1.-o.yx*o.yx*.5);float z=sqrt(max(0.,1.-dot(o,o)));g=vec3(o,d.x<.5?z:-z)*(21.+4.*d.y*d.y*d.y);
#endif
#if WAY==0||WAY==3
 float ct=cos(T*.18),sn=sin(T*.18);g.xz=mat2(ct,-sn,sn,ct)*g.xz;
#endif
#if WAY==0
 g.yz=mat2(.42,-.907,.907,.42)*g.yz;g.xy=mat2(.95,.31,-.31,.95)*g.xy;g.z-=12.;
#elif WAY==3
 g.z-=6.;
#endif
 g+=flow(g*(1.+.2*bass),T*.6)*(1.8+2.2*voice)*STIR;g*=1.+(.05+.10*d.z)*kick;
 float w;vec3 q=mix(g,home(uv,st.r*1.2,w),e);float turn=(1.-e)*k*(2.6+1.3*d.y)*TWIST;q.xy=mat2(cos(turn),-sin(turn),sin(turn),cos(turn))*q.xy;
 q+=flow(q+d.xyz*2.,T*.8+d.x*.6)*e*(1.-e)*5.;
 if(out_>0.)q+=vec3(9.+10.*d.x,3.+6.*(d.y-.3),7.*(d.z-.2))*out_*out_*.9+flow(q*1.4+d.xyz,T)*out_*(1.5+2.*d.z)*1.6;
 if(q.y<ground)return;
 if(flip>.5){float h=q.y-ground;q.y=ground-h;c*=.30*exp(-h*.07);}
 float land_=exp(-pow((age-t1)/.13,2.)),seen=smoothstep(0.,1.1,age+1.25+d.y*.5)*(1.-smoothstep(1.4,2.6,out_));
 float size=mix((.10+.13*pow(d.y,6.))*min(grow,1.35),36./SEATS*1.95*grow,e)*(1.+land_*step(.01,k)*.9)*(1.+out_*.4)*(1.-sits)*sqrt(seen);
 vec4 v=view*vec4(q,1.);
 if(glow>0.){if(e>.97&&out_<=0.)return;gl_PointSize=max(3.,glow*px/v.w);gl_Position=v;return;}
 float dot_=size*px/v.w;if(dot_<.35)return;gl_PointSize=max(1.,dot_);gl_Position=v;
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
precision highp float;in vec2 uv;in mediump float shade,lifted;uniform mediump sampler2D cover,landing,dust;uniform vec4 way;uniform float age,dark;out vec4 o;
void main(){
#if LOOSE
 float die=texture(dust,uv).r;
 if(age<dot(texture(landing,uv),way)*11.25||age>22.5+2.*(uv.x*.55+(1.-uv.y)*.45)+.5*die)discard;
#endif
 vec3 c=texture(cover,vec2(uv.x,1.-uv.y)).rgb;
 // On a dark cover the black lets a little of the light behind it through, where the music lifts it.
 float black=1.-smoothstep(.02,.16,max(c.r,max(c.g,c.b)));
 vec2 edge=min(uv,1.-uv)/fwidth(uv);
 o=vec4(c*shade,clamp(min(edge.x,edge.y)+.5,0.,1.)*(1.-.7*dark*black*smoothstep(.12,.8,lifted)));})";
    // The room: black, with the cover's own light thrown softly on the wall. From living/room.js.
    static constexpr const char* ROOM = R"(#version 300 es
precision highp float;in vec2 v;uniform mediump sampler2D spill,cover;uniform float t,dark,beat,k,wide;uniform vec3 a,b;out vec4 o;
void main(){vec2 q=(v-.5)*2.*vec2(.4245*wide,.4245);float L=length(q),ang=atan(q.y,q.x);vec3 c=vec3(0.);
 for(int i=-3;i<4;i++){float g=ang+float(i)*.11;c+=texture(spill,.5+.44*vec2(cos(g),sin(g))*smoothstep(0.,.45,L)).rgb*(4.-abs(float(i)))/16.;}
 c=mix(vec3(dot(c,vec3(.33))),c,.85);float ray=.88+.12*sin(ang*5.+t*.21+sin(ang*3.-t*.13)*1.6),halo=.8*exp(-L*L*4.)*ray+.2*exp(-L*L*1.3);
 vec3 l=c*halo*(.007+.068*dark)*(.75+.35*beat+.25*k)+mix(a,b,.5+.5*sin(q.x*2.+t*.15+q.y*3.))*.003+.002,z=vec3(0.);
 for(int y=-1;y<2;y++)for(int x=-1;x<2;x++)z+=pow(textureLod(cover,vec2(.5+q.x*.55+float(x)*.055,.5-q.y*.62+float(y)*.055),6.5).rgb,vec3(2.2))*float((2-abs(x))*(2-abs(y)))/16.;
 l+=z*.045*(1.-dark)*exp(-L*L*.55)*(.8+.35*beat);l*=exp(-L*L*2.4);o=vec4(pow(l,vec3(1./2.2)),1.);})";
    static constexpr const char* WALL = R"(#version 300 es
precision highp float;in vec2 v;uniform mediump sampler2D room,grit;uniform vec2 shift;out vec4 o;
void main(){o=vec4(texture(room,v).rgb+(texelFetch(grit,ivec2(gl_FragCoord.xy+shift)&127,0).r-.5)/255.,1.);})";

    Program grain[4], haze[4], loose, whole, room, wall;
    GLuint seats = 0, seatsAt = 0, net = 0, netAt = 0, netPlaces = 0, netRelief = 0, corners = 0, history = 0;
    GLuint queue = 0, grit = 0;       // the grains in the order they land, and a little noise against banding
    std::array<GLsizei, 257> passed{}; // how many of them have landed by each moment
    int queued = 0, queuedWay = -1;
    long frame = 0;
    GLuint cover = 0, landing = 0, dust = 0, spill = 0;
    Target small;
    std::unique_ptr<Cover> now, next;
    double age = 0, yaw = 0, up = 0.1, far = 95, aim = 0;
    int way = 0;

    static std::string grainSource(int way) {
        const char* stir[] = {".28", ".7", ".7", ".45"};
        return "#version 300 es\nprecision highp float;\n#define WAY " + std::to_string(way) + "\n#define SEATS " + std::to_string(Cover::SEATS) + ".\n#define STIR " + stir[way] +
               "\n#define TWIST " + (way == 1 ? ".12" : "1.") + "\n" + HOME + GRAIN;
    }

    void dress() {
        now = std::move(next);
        glBindBuffer(GL_ARRAY_BUFFER, seats);
        glBufferData(GL_ARRAY_BUFFER, GLsizeiptr(now->grains.size() * sizeof(Cover::Grain)), now->grains.data(), GL_STATIC_DRAW);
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
        landed.clear();
        for (auto& g : now->grains) landed.push_back({g.land[0], g.land[1], g.land[2], g.land[3]});
        queuedWay = -1;
        now->grains = {}, now->landing = {}, now->pixels = {}; // the graphics chip has them now
    }

    std::vector<std::array<uint8_t, 4>> landed; // when each grain does
    // Which grains to draw, once for every build. Those that have sat for a moment are behind the sharp cover, so they don't
    // have to be worked out again and again: drawing starts after them.
    void line() {
        if (queued == count && queuedWay == way) return;
        std::vector<uint32_t> list;
        list.reserve(size_t(count));
        passed.fill(0);
        for (uint32_t i : now->order[way]) if (i < uint32_t(count)) list.push_back(i), passed[landed[i][size_t(way)] + 1u]++;
        for (size_t i = 0; i < 256; i++) passed[i + 1] += passed[i];
        glBindVertexArray(seatsAt);
        glBindBuffer(GL_ELEMENT_ARRAY_BUFFER, queue);
        glBufferData(GL_ELEMENT_ARRAY_BUFFER, GLsizeiptr(list.size() * 4), list.data(), GL_DYNAMIC_DRAW);
        queued = count, queuedWay = way;
    }

public:
    int count = 90000;           // grains to draw; main.cpp finds out how many this computer can manage
    static constexpr int MOST = Cover::SEATS * Cover::SEATS;

    Build() {
        for (int i = 0; i < 4; i++) grain[i] = Program(grainSource(i), DOT), haze[i] = Program(grainSource(i), HAZE);
        std::string sheet = std::string("#version 300 es\nprecision highp float;\n") + HOME + SHEET;
        loose = Program(sheet, std::string("#version 300 es\n#define LOOSE 1\n") + PRINT);
        whole = Program(sheet, std::string("#version 300 es\n#define LOOSE 0\n") + PRINT);
        room = Program(FLAT, ROOM);
        wall = Program(FLAT, WALL);
        small.size(240, 135, GL_RGB10_A2, GL_UNSIGNED_INT_2_10_10_10_REV, false);

        glGenVertexArrays(1, &seatsAt);
        glGenBuffers(1, &seats);
        glGenBuffers(1, &queue);
        glBindVertexArray(seatsAt);
        glBindBuffer(GL_ARRAY_BUFFER, seats);
        constexpr int step = sizeof(Cover::Grain);
        glVertexAttribPointer(0, 2, GL_UNSIGNED_SHORT, GL_TRUE, step, nullptr);
        for (int i = 1; i < 5; i++) glVertexAttribPointer(i, 4, GL_UNSIGNED_BYTE, GL_TRUE, step, reinterpret_cast<void*>(size_t(i * 4)));
        for (int i = 0; i < 5; i++) glEnableVertexAttribArray(i);

        std::vector<float> places;
        std::vector<uint16_t> order;
        for (int y = 0; y <= NET; y++)
            for (int x = 0; x <= NET; x++) places.push_back(float(x) / NET), places.push_back(float(y) / NET);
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
        glBufferData(GL_ARRAY_BUFFER, GLsizeiptr(places.size() * 4), places.data(), GL_STATIC_DRAW);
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

    // A new cover: the wind takes the old one, then the new one builds itself.
    void wear(std::unique_ptr<Cover> c) {
        next = std::move(c);
        if (now && age < WIND) age = age > 14 * BEAT ? WIND : CYCLE - 0.01;
    }
    void start(int style) { way = style & 3, age = 0; }
    double at() const { return age / BEAT; }
    bool busy() const { return age < 20.2 * BEAT || age > 35 * BEAT; } // are there grains in the air?

    void draw(const Screen& to, const Music& m) {
        age += m.dt;
        double off = std::fmod(std::fmod(age - m.clock, BEAT) + BEAT * 1.5, BEAT) - BEAT / 2;
        age = std::max(0.0, age - off * near(m.dt, 3));
        if (age > CYCLE || !now) {
            if (now) age -= CYCLE, way = (way + 1) & 3;
            if (next) dress();
            if (!now) return;
        }

        frame++;
        if (busy()) line();
        // Everything before this has landed and been covered up. In the wind, all of them fly again.
        const int over = age > 30 * BEAT ? 0 : int(clamp((age - 1.05) / Cover::LANDED * 255, 0, 255));
        const GLsizei skip = passed[size_t(over)];

        // The camera: close and still while the song holds back, wide and restless when it opens up.
        double beats = age / BEAT, finished = smooth((beats - 15) / 5) * (1 - smooth((beats - 36) / 3)), lift = m.song.lift;
        double facing = 0.42 * std::sin(m.motion * 0.24) * 0.8 * (0.45 + 0.9 * lift), wide = 0.88 + 0.2 * lift + 0.1 * m.song.surge, ease = near(m.dt, 1.7);
        yaw += std::atan2(std::sin(facing - yaw), std::cos(facing - yaw)) * near(m.dt, 2.2);
        up += (0.05 - up) * ease;
        far += ((80 - 23 * finished) * wide - far) * ease;
        aim += (-1.5 - aim) * ease;
        double e = clamp(up + 0.05 * std::sin(m.motion * 0.4), 0.03, 1.5), d = far * (1 - 0.017 * m.punch);
        float view[16];
        camera(view, yaw, e, d, aim, double(to.w) / to.h);
        float px = float(1 / (2 * std::tan(FOV * M_PI / 360)));

        look(0, history);
        glTexSubImage2D(GL_TEXTURE_2D, 0, 0, 0, Music::PAST, 1, GL_RED, GL_UNSIGNED_BYTE, m.wave.data());
        look(1, cover), look(2, landing), look(3, dust), look(4, spill);

        auto common = [&](Program& p, bool flip) {
            p.use();
            glUniformMatrix4fv(p["view"], 1, GL_FALSE, view);
            p.set("T", m.motion), p.set("age", age), p.set("bass", m.bass), p.set("ground", FLOOR), p.set("flip", flip ? 1.0 : 0.0), p.set("H", 0);
            glUniform4f(p["way"], way == 0, way == 1, way == 2, way == 3);
        };
        auto throwGrains = [&](Program& p, bool flip, int n, double glow) {
            common(p, flip);
            p.set("kick", m.kick), p.set("voice", m.voice), p.set("glow", glow), p.set("much", 0.055);
            p.set("grow", std::sqrt(double(MOST) / count)), p.set("px", px * (glow ? small.h : to.h));
            glBindVertexArray(seatsAt);
            if (glow || flip) glDrawArrays(GL_POINTS, 0, n); // any few will do
            else if (n > skip) glDrawElements(GL_POINTS, n - skip, GL_UNSIGNED_INT, reinterpret_cast<void*>(size_t(skip) * 4));
        };

        // The room, small, with a soft glow around the grains that are in the air.
        // It's soft all over, so half as often is enough.
        glDisable(GL_DEPTH_TEST);
        glDisable(GL_BLEND);
        if (frame & 1) { // odd ones, so also the first
        glBindFramebuffer(GL_FRAMEBUFFER, small.frame);
        glViewport(0, 0, small.w, small.h);
        room.use();
        room.set("spill", 4), room.set("cover", 1), room.set("t", m.motion), room.set("dark", now->dark), room.set("beat", m.punch), room.set("k", m.keys + 0.3 * m.bass);
        room.set("wide", double(to.w) / to.h);
        glUniform3fv(room["a"], 1, now->wall), glUniform3fv(room["b"], 1, now->wall + 3);
        fill();
        if (busy()) {
            glEnable(GL_BLEND);
            glBlendFunc(GL_ONE, GL_ONE);
            throwGrains(haze[way], false, 2500, 3.2);
            glDisable(GL_BLEND);
        }
        }

        glBindFramebuffer(GL_FRAMEBUFFER, to.frame);
        glViewport(0, 0, to.w, to.h);
        glDepthMask(GL_TRUE);
        glClear(GL_DEPTH_BUFFER_BIT | GL_COLOR_BUFFER_BIT);
        wall.use();
        look(5, small.colour);
        look(6, grit);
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
            if (busy()) throwGrains(grain[way], flip, flip ? count / 6 : count, 0);
            glEnable(GL_BLEND);
            if (beats < 3.5 || beats > 39.8) { glDisable(GL_BLEND); continue; }
            common(sheet, flip);
            sheet.set("cover", 1), sheet.set("landing", 2), sheet.set("dust", 3), sheet.set("dark", now->dark);
            glBindVertexArray(netAt);
            glDrawElements(GL_TRIANGLES, GLsizei(corners), GL_UNSIGNED_SHORT, nullptr);
            glDisable(GL_BLEND);
        }
    }

private:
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
