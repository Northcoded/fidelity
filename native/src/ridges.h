// Ridges: the song as a range of mountains. Every ridge is a moment of it. Notes are peaks, each at its own pitch; the bass is
// the hills under them; and a kick drum is a wave that runs through the whole range. The newest ridge is the nearest one, and
// rolls away from you. With two sides, side B comes towards you.
// That a side has its own direction is an idea from Pulsr, by 1337raspberry. None of its code is used here.
#pragma once
#include "gl.h"
#include "inks.h"
#include "music.h"

class Ridges {
public:
    enum Look { LINES, INK };
    Look style = LINES;
    bool towards = false; // the other way: new ridges begin far away

private:
    static constexpr int N = 4096, COLS = 160, ROWS = 64, ACROSS = 224, WAVES = 6;
    static constexpr double HZ = 48000, LOW = 75, MIDDLE = 0.42; // the lowest notes are a little left of the middle

    static constexpr const char* SHARED = R"(#version 300 es
precision highp float;
const float horizon=.26,front=-1.04;
)";
    static constexpr const char* RIDGE = R"(
uniform highp sampler2D land;uniform vec2 screen;uniform vec4 wave[6];uniform vec3 inks[5];
uniform float slide,back,lit,tall,narrow;uniform int newest,rows,every,skip,soft;
out vec2 place;out vec3 tint;out vec4 how; // place: how far above the ridge, in points, and how steep; how: near, fade, glow, width
vec3 ink(float u){float a=clamp(u,0.,1.)*3.999;int i=int(a);return mix(inks[i],inks[i+1],smoothstep(0.,1.,fract(a)));}
void main(){
 int old=skip+(rows-1-gl_InstanceID)*every;                 // far ones first
 if(back>.5)old=skip+gl_InstanceID*every;
 float age=float(old)+slide,z=back>.5?float(ROWS)-age:age;
 float s=1./(1.+max(z,0.)*.062),wide=pow(s,narrow);
 float x=float(gl_VertexID/2)/float(ACROSS-1)*2.2-1.1,u=.5+x*.5*.88/wide;
 int row=(newest-old+2*ROWS)%ROWS;
 // Three columns around it, as a smooth curve: how high it is, and how steep.
 float at=clamp(u,0.,1.)*float(COLS-1),c=at,m=floor(c+.5),f=c-m;
 float a=texelFetch(land,ivec2(clamp(int(m-1.),0,COLS-1),row),0)[soft],b=texelFetch(land,ivec2(clamp(int(m),0,COLS-1),row),0)[soft],d=texelFetch(land,ivec2(clamp(int(m+1.),0,COLS-1),row),0)[soft];
 float h=.5*a*(.5-f)*(.5-f)+b*(.75-f*f)+.5*d*(.5+f)*(.5+f),slope=a*(f-.5)-2.*b*f+d*(f+.5);
 if(u<0.||u>1.)h=slope=0.;
 float hit=0.;for(int i=0;i<6;i++){float q=(z-wave[i].x)/wave[i].z;hit+=wave[i].y*exp(-q*q);}
 float rise=back>.5?smoothstep(0.,8.,age):every>1?smoothstep(0.,5.,age):1.,big=tall*s*rise*(1.+.5*hit);
 h*=big;slope*=big*float(COLS-1)*.5*.88/wide*screen.y/screen.x;
 float floor_=horizon-(horizon-front)*s,next=horizon-(horizon-front)/(1.+max(z-float(every),0.)*.062);
 float px=2./screen.y,halo=26.*screen.y/1080.*s+5.;
 bool up=(gl_VertexID&1)==1;
 float ridge=floor_+h,y=up?ridge+halo*px:min(next,floor_)-3.*px;
 gl_Position=vec4(x,y,0.,1.);
 place=vec2((y-ridge)/px,1./sqrt(1.+slope*slope));
 tint=ink(u);
 float far=1.-smoothstep(.66,1.,z/float(ROWS)),in_=back>.5?1.-smoothstep(.0,.05,-z/float(ROWS)):smoothstep(0.,1.2,age);
 float plain=1.-.72*smoothstep(.44,.80,abs(u-.5)); // nothing ever happens out there
 how=vec4(s,far*in_,plain*(.46+.64*clamp(h/(s*.40),0.,1.))*(.72+.40*lit)+.85*hit*plain,mix(.75,1.9,s)*screen.y/1080.);
})";
    static constexpr const char* LINE = R"(
in vec2 place;in vec3 tint;in vec4 how;uniform vec3 body;uniform float halo;out vec4 o;
void main(){
 float d=place.x*place.y,w=how.w,line=1.-smoothstep(w-.6,w+.8,abs(d)),under=clamp(.5-d,0.,1.);
 float g=exp(-abs(d)/(halo*how.x+2.)),b=how.y*mix(.42,1.,how.x)*min(how.z,1.6);
 vec3 glow=tint*tint*g*.26*b;
 // Below the ridge it's solid, and hides what's behind. The light of the line falls a little way down it.
 vec3 c=body*(1.-how.x*.5)*under+glow+(tint*min(b,1.)+vec3(1.)*max(0.,b-.95)*.30)*line;
 o=vec4(c*how.y,max(under,line)*how.y);
})";
    // Solid mountains, one behind the other, with mist between them. The nearest are almost black.
    static constexpr const char* SOLID = R"(
in vec2 place;in vec3 tint;in vec4 how;uniform vec3 mist;uniform vec2 screen;uniform float halo;out vec4 o;
void main(){
 float d=place.x*place.y,under=clamp(.5-d,0.,1.),s=how.x,deep=clamp(-place.x/(screen.y*.30*(.15+s)),0.,1.);
 float far=1.-smoothstep(.20,.92,s);
 vec3 air=mist*mist*.34+mist*.05,rock=mix(tint*tint*.018,air*.80+tint*tint*.10,far*far*.92+far*.08);
 rock=mix(rock,air*(.55+.45*far),deep*(.10+.55*far));       // it lies in the valleys
 float edge=exp(d/(1.2+1.8*s)),sheen=exp(place.x/(30.*s+5.));
 rock+=tint*(edge*(.10+.34*s)+sheen*(.03+.07*s))*min(how.z,1.7);
 o=vec4(rock*under,under)*how.y;
})";
    static constexpr const char* SKY = R"(
in vec2 v;out vec4 o;uniform vec3 a,b,hot;uniform float wide,lit,ink_;uniform vec2 shift;uniform mediump sampler2D grit;
void main(){
 float y=v.y*2.-1.-.0,x=(v.x-.47)*wide;                     // where the last ridges are
 float low=exp(-max(y,0.)*mix(5.2,3.0,ink_)),sun=exp(-(x*x*mix(1.3,1.5,ink_)+y*y*mix(9.,6.5,ink_)));
 vec3 c=mix(a,b,clamp(.5+x*.5,0.,1.))*mix(.030,.10,ink_)*low+hot*hot*sun*mix(.10,.42,ink_)*(.35+.75*lit);
 if(y<0.)c*=exp(y*5.);
 o=vec4(sqrt(1.-exp(-c*1.5))*mix(.85,1.,ink_)+(texelFetch(grit,ivec2(gl_FragCoord.xy+shift)&127,0).r-.5)/255.,1.);
})";

    struct Wave { double at = -99, how = 0; };
    std::array<Wave, WAVES> waves;
    std::vector<float> window, ring, re, im, cs, sn;
    std::array<float, COLS> now{}; // the ridge that is being made
    std::array<float, COLS> tone{};
    std::array<double, COLS> pitch{};
    int at = 0, next = 0, newest = 0, heardSince = 0;
    double slide = 0, most = 1e-4, clock = 10, lit = 0.3, calm = 0;
    Program lines, solid, sky;
    GLuint land = 0, grit = 0, mesh = 0;
    float inks[15] = {}, wall[6] = {};
    long frame = 0;

    void listen() { // which notes are there
        for (int i = 0, j = 0; i < N; i++) {
            re[size_t(j)] = ring[size_t((at + i) % N)] * window[size_t(i)], im[size_t(j)] = 0;
            int bit = N >> 1;
            for (; j & bit; bit >>= 1) j ^= bit;
            j ^= bit;
        }
        for (int z = 2; z <= N; z <<= 1)
            for (int i = 0; i < N; i += z)
                for (int k = 0, h = z / 2, step = N / z; k < h; k++) {
                    const size_t a = size_t(i + k), b = a + size_t(h), c = size_t(k * step);
                    const float x = re[b] * cs[c] - im[b] * sn[c], y = re[b] * sn[c] + im[b] * cs[c];
                    re[b] = re[a] - x, im[b] = im[a] - y, re[a] += x, im[a] += y;
                }
        double loudest = 0;
        std::array<double, COLS> v;
        for (int c = 0; c < COLS; c++) {
            const double bin = pitch[size_t(c)] * N / HZ;
            const int lo = int(bin);
            auto size = [&](int i) { return std::sqrt(double(re[size_t(i)]) * re[size_t(i)] + double(im[size_t(i)]) * im[size_t(i)]); };
            double x = size(lo) + (size(lo + 1) - size(lo)) * (bin - lo);
            for (int i = lo + 2; i < bin * 1.02; i++) x = std::max(x, size(i)); // high up, a column is more than one bin wide
            v[size_t(c)] = x * std::pow(pitch[size_t(c)] / 300, 0.55); // high notes are softer, but not less of a mountain
            loudest = std::max(loudest, v[size_t(c)]);
        }
        most = std::max({loudest, most * 0.997, 0.015});
        std::array<double, COLS> peak;
        for (size_t c = 0; c < COLS; c++) {
            const double around = (v[c] + v[c ? c - 1 : 0] + v[std::min<size_t>(c + 1, COLS - 1)]) / 3;
            peak[c] = std::pow(clamp((0.5 * v[c] + 0.5 * around) / most * 1.1 - 0.035), 0.52);
        }
        for (int c = 0; c < COLS; c++) { // a note is a mountain, and not a needle
            double high = 0;
            for (int k = -7; k <= 7; k++)
                if (c + k >= 0 && c + k < COLS) high = std::max(high, peak[size_t(c + k)] * std::exp(-k * k / 9.0));
            tone[size_t(c)] = float(high);
        }
    }

public:
    Ridges() {
        const std::string sizes = "const int COLS=" + std::to_string(COLS) + ",ROWS=" + std::to_string(ROWS) + ",ACROSS=" + std::to_string(ACROSS) + ";\n";
        lines = Program(SHARED + sizes + RIDGE, std::string(SHARED) + LINE), solid = Program(SHARED + sizes + RIDGE, std::string(SHARED) + SOLID), sky = Program(FLAT, std::string(SHARED) + SKY);
        window.resize(N), ring.resize(N), re.resize(N), im.resize(N), cs.resize(N / 2), sn.resize(N / 2);
        for (size_t i = 0; i < N; i++) window[i] = float((0.5 - 0.5 * std::cos(2 * M_PI * double(i) / (N - 1))) * 4 / N);
        for (size_t i = 0; i < N / 2; i++) cs[i] = float(std::cos(2 * M_PI * double(i) / N)), sn[i] = float(-std::sin(2 * M_PI * double(i) / N));
        for (int c = 0; c < COLS; c++) {
            const double u = double(c) / (COLS - 1);
            pitch[size_t(c)] = LOW * std::pow(2, u < MIDDLE ? 3.6 * (MIDDLE - u) / MIDDLE : 6 * (u - MIDDLE) / (1 - MIDDLE));
        }
        std::vector<float> flat(COLS * ROWS * 2);
        land = texture(GL_RG16F, COLS, ROWS, GL_RG, GL_FLOAT, flat.data(), true);
        std::vector<uint8_t> noise(128 * 128);
        uint32_t dice = 9;
        for (auto& n : noise) dice = dice * 1664525 + 1013904223, n = uint8_t(dice >> 24);
        grit = texture(GL_R8, 128, 128, GL_RED, GL_UNSIGNED_BYTE, noise.data(), true);
        glGenVertexArrays(1, &mesh);
    }
    void wear(const Cover& c) { std::copy(c.wall, c.wall + 6, wall), pickInks(c, inks); }

    // It listens all the time, so that the mountains are there when it's asked for.
    void hear(const std::vector<float>& sound) {
        for (float v : sound) ring[size_t(at)] = v, at = (at + 1) % N;
        heardSince += int(sound.size());
    }

    void draw(const Screen& to, const Listener& l, const Music& m, double real) {
        const double dt = std::min(0.05, real), pace = (m.gentle ? 0.5 : 1) * (1 - 0.35 * m.drop.coming);
        const bool on = l.heard();
        if (heardSince > 500) listen(), heardSince = 0;
        clock += dt * pace;
        calm += ((on ? 0 : 1) - calm) * near(dt, on ? 4 : 1.2);
        const double bright = on ? 0.35 + 0.35 * m.song.lift + 0.4 * m.bass : 0.15;
        lit += (bright - lit) * near(real, bright > lit ? 9 : 2.5);

        for (size_t c = 0; c < COLS; c++) {
            const double u = double(c) / (COLS - 1);
            auto hill = [&](double where, double wide) { return std::exp(-std::pow((u - where) / wide, 2)); };
            const double hills = hill(MIDDLE + 0.05 * std::sin(clock * 0.23), 0.11) + 0.62 * hill(0.19 + 0.05 * std::sin(clock * 0.17 + 2), 0.085) + 0.55 * hill(0.74 + 0.06 * std::sin(clock * 0.13 + 4), 0.10);
            const double ground = 0.035 + 0.022 * std::sin(u * 31 + clock * 0.5) + 0.018 * std::sin(u * 57 - clock * 0.37);
            double h = tone[c] * (0.46 + 0.24 * m.song.lift) + hills * m.bass * 0.40;
            h = (h * (1 - calm) + ground) * (1 - 0.6 * m.drop.coming * (m.gentle ? 0.4 : 1)) * between(u, 0, 0.09) * (1 - between(u, 0.91, 1));
            h = h < 0.7 ? h : 0.7 + 0.3 * std::tanh((h - 0.7) / 0.3);
            now[c] += float((h - now[c]) * near(dt, h > now[c] ? 13 : 7)); // up at once, and down more slowly: that's what makes it a mountain
        }
        // A new ridge, as often as the last one has moved on far enough.
        slide += dt * pace * (1 - 0.7 * calm) * 11;
        while (slide >= 1) {
            slide -= 1, newest = (newest + 1) % ROWS, next++;
        }
        if (m.drop.landed && !m.gentle) strike(1.9);
        else if (on && m.kickHit > 0.25) strike(m.kickHit * (m.gentle ? 0.35 : 0.9));
        for (auto& w : waves) w.at += dt * (m.gentle ? 14 : 30), w.how *= std::exp(-dt * 1.1);

        std::array<float, COLS * 2> both; // as it is, for lines; and softer, for solid mountains
        for (int c = 0; c < COLS; c++) {
            double sum = 0, all = 0;
            for (int k = -12; k <= 12; k++) {
                const double w = std::exp(-k * k / 40.0);
                sum += w * now[size_t(std::clamp(c + k, 0, COLS - 1))], all += w;
            }
            both[size_t(c) * 2] = now[size_t(c)], both[size_t(c) * 2 + 1] = float(0.45 * now[size_t(c)] + 0.75 * sum / all);
        }
        look(0, land);
        glPixelStorei(GL_UNPACK_ALIGNMENT, 1);
        glTexSubImage2D(GL_TEXTURE_2D, 0, 0, newest, COLS, 1, GL_RG, GL_FLOAT, both.data());

        glDisable(GL_DEPTH_TEST), glDisable(GL_BLEND);
        glBindFramebuffer(GL_FRAMEBUFFER, to.frame);
        glViewport(0, 0, to.w, to.h);
        const bool ink = style == INK;
        look(1, grit);
        sky.use();
        sky.set("grit", 1), sky.set("wide", double(to.w) / to.h), sky.set("lit", lit), sky.set("ink_", ink ? 1.0 : 0.0);
        glUniform3fv(sky["a"], 1, wall), glUniform3fv(sky["b"], 1, wall + 3), glUniform3fv(sky["hot"], 1, inks + 6);
        glUniform2f(sky["shift"], float(frame * 37 % 128), float(frame * 61 % 128));
        fill();

        Program& p = ink ? solid : lines;
        p.use();
        float wave[WAVES * 4];
        for (size_t i = 0; i < WAVES; i++) {
            const float w[] = {float(towards ? ROWS - waves[i].at : waves[i].at), float(waves[i].how), ink ? 5.f : 2.6f, 0};
            std::copy(w, w + 4, wave + i * 4);
        }
        const int every = ink ? 7 : 1, skip = ink ? next % every : 0; // the same ridges all the way, not others each time
        p.set("land", 0), p.set("slide", slide), p.set("back", towards ? 1.0 : 0.0), p.set("lit", lit), p.set("tall", ink ? 1.35 : 1.0), p.set("narrow", ink ? 0.16 : 0.5);
        p.set("newest", newest), p.set("every", every), p.set("skip", skip), p.set("soft", ink ? 1 : 0);
        const int rows = (ROWS - 1 - skip) / every;
        p.set("rows", rows), p.set("halo", 11.0 * to.h / 1080);
        glUniform2f(p["screen"], float(to.w), float(to.h)), glUniform4fv(p["wave"], WAVES, wave), glUniform3fv(p["inks"], 5, inks);
        glUniform3f(p["body"], wall[0] * 0.05f, wall[1] * 0.05f, wall[2] * 0.05f);
        glUniform3fv(p["mist"], 1, inks + 6);
        glEnable(GL_BLEND), glBlendFunc(GL_ONE, GL_ONE_MINUS_SRC_ALPHA);
        glBindVertexArray(mesh);
        glDrawArraysInstanced(GL_TRIANGLE_STRIP, 0, ACROSS * 2, rows);
        glDisable(GL_BLEND);
        frame++;
    }

private:
    void strike(double how) {
        auto& w = *std::max_element(waves.begin(), waves.end(), [](const Wave& a, const Wave& b) { return a.at < b.at; });
        auto& old = *std::min_element(waves.begin(), waves.end(), [](const Wave& a, const Wave& b) { return a.how < b.how; });
        (w.at > ROWS + 8 ? w : old) = {-3, how};
    }
};
