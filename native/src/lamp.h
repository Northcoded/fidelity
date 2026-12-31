// Lava lamp: the whole screen is the glass. Wax in the cover's colours lies in a pool at the bottom, warms, rises with a long
// neck behind it, hangs about, cools and sinks. How it moves is worked out here, on the processor, for a handful of blobs; the
// graphics chip only finds, for each point, how much wax is there. The idea of the bass going missing, the wax crowding up and
// then bursting is from Pulsr's lavalamp, by 1337raspberry. None of its code is used here.
#pragma once
#include "cover.h"
#include "gl.h"
#include "music.h"
#include <random>

class Lamp {
    static constexpr int BLOBS = 9, DROPS = 14;
    static constexpr double FOOT = -1.0, TOP = 1.0; // the screen's height is 2
    struct Blob { double x, y, vx = 0, vy = 0, r, tail, aim, hang = 0, lane, turn; bool held = false; float ink[3]; };
    struct Bead { double x = 0, y = -9, vx = 0, vy = 0, r = 0; float ink[3] = {}; double full = 0; };
    std::array<Blob, BLOBS> wax;
    std::array<Bead, DROPS> beads;
    std::mt19937 dice{7};
    double roll(double a, double b) { return std::uniform_real_distribution<double>(a, b)(dice); }

    static constexpr const char* WAX = R"(#version 300 es
precision highp float;in vec2 v;out vec4 o;
uniform vec4 head[9],bead[14];uniform vec4 neck[9];uniform vec3 ink[9],drop[14],inks[5];uniform int beads;
uniform float wide,T,bass,glow,tense,flash,tune;uniform mediump sampler2D back,grit,H;uniform vec2 shift;
float f;vec2 g;vec3 c;float R;
void add(vec2 d,float r,vec3 k,vec2 far){ // d: from the nearest point of it; r: how thick it is there
 float q=1.-dot(d,d)/(r*r*3.4);if(q<=0.)return;float w=q*q*q;f+=w;g-=(6./3.4)*q*q*d*far/(r*r);c+=k*w;R+=r*w;}
void main(){
 vec2 p=(v*2.-1.)*vec2(wide,1.);
 f=0.;g=vec2(0.);c=vec3(0.);R=0.;
 // Its surface is never quite still.
 vec2 s=p+vec2(sin(p.y*5.3+T*.7),cos(p.x*4.7-T*.6))*(.008+.010*tune)+tense*tense*.004*vec2(sin(T*43.+p.y*19.),cos(T*39.+p.x*17.));
 for(int i=0;i<9;i++){vec4 h=head[i],n=neck[i];vec2 a=n.xy-h.xy;float t=clamp(dot(s-h.xy,a)/(dot(a,a)+1e-4),0.,1.);
  add(s-h.xy-a*t,mix(h.z,n.z,t*t*(3.-2.*t)),ink[i],vec2(1.));}
 for(int i=0;i<beads;i++)add(s-bead[i].xy,bead[i].z,drop[i],vec2(1.));
 // The pools. The lower one is where the bass is: it swells, and carries the drums across.
 float x=p.x/wide*.5+.5,low=texture(H,vec2(abs(x-.5)*1.2+.01,.5)).r,at=x*3.999;int i=int(at);
 vec3 pool=mix(inks[i],inks[i+1],smoothstep(0.,1.,fract(at)));
 float sea=-.93+.05*sin(p.x*1.9+T*.35)+.03*sin(p.x*4.1-T*.5)+.10*bass*exp(-p.x*p.x*.5)+.09*low,sky=.99+.03*sin(p.x*2.3-T*.3);
 add(vec2(0.,max(0.,s.y-sea)),.17,pool,vec2(1.));add(vec2(0.,min(0.,s.y-sky)),.11,pool,vec2(1.));
 vec3 b=texture(back,v).rgb;
 float edge=f-.3514; // a ball of radius r ends exactly at r
 float aa=fwidth(edge)+1e-4,in_=clamp(edge/aa*.8+.5,0.,1.);
 vec3 col=b;
 if(in_>0.){
  c/=max(f,1e-4);R/=max(f,1e-4);
  float e=pow(max(f,1e-4),1./3.),q=(1.-e)*3.4,z=sqrt(clamp(1.-q,0.,1.));      // as if it were a ball
  vec3 n=normalize(vec3(-g*(3.4/3.)/(e*e)*R*.5*clamp(q*1.6+.45,0.,1.),z+.12));
  float up=v.y,under=max(0.,-n.y),over=max(0.,n.y),thin=1.-z;
  // The bulb is under it, and wax lets light through: brightest low down, underneath, and where it's thin. The colour itself
  // is the cover's own, only brighter or darker.
  float light=.50+(.34+.16*glow)*exp(-up*1.5)+(.42+.20*glow)*under*(1.-.55*up)-.34*over*(.4+.6*up)+.10*thin+.35*flash*(1.15-up);
  col=c*min(light,1.12)+c*c*pow(under,2.5)*(.30+.35*glow)*(1.-.6*up);
  float h=max(0.,dot(n,normalize(vec3(-.42,.66,.62))));
  col+=.34*pow(h,60.)+.045*pow(h,8.);                                            // the room, on its skin
  col=mix(b,min(col,1.),in_);
 }
 o=vec4(col+(texelFetch(grit,ivec2(gl_FragCoord.xy+shift)&127,0).r-.5)/255.,1.);
})";
    // The liquid, the light in it, and more wax far behind, all soft: so it's worked out small.
    static constexpr const char* BACK = R"(#version 300 es
precision highp float;in vec2 v;out vec4 o;uniform vec4 head[9];uniform vec3 ink[9],a,b,warm;uniform float wide,T,glow,flash,tense;
void main(){vec2 p=(v*2.-1.)*vec2(wide,1.);float up=v.y;
 vec3 l=mix(a,b,.5+.5*sin(p.x*1.1+T*.11))*(.007+.012*(1.-up));
 l+=warm*exp(-up*2.6)*exp(-p.x*p.x*.22)*(.022+.055*glow+.22*flash)*(1.-.35*tense);
 for(int i=0;i<9;i++){vec2 d=p-head[i].xy;float r=head[i].z;l+=ink[i]*ink[i]*exp(-dot(d,d)/(r*r*3.2))*(.030+.040*glow);
  vec2 q=p-vec2(-head[i].x*.8+.3*sin(float(i)*2.4),-head[i].y*.75+.1);float m=r*.62;l+=ink[i]*ink[i]*(1.-smoothstep(m*m*.35,m*m*1.5,dot(q,q)))*.045*(1.3-up);}
 l*=1.-.28*dot(v-.5,v-.5)*2.;o=vec4(sqrt(1.-exp(-l*1.6)),1.);})";

    Program front, rear;
    Target soft;
    GLuint grit = 0, history = 0;
    float inks[15] = {}, wall[6] = {};
    double glow = 0.4, flash = 0, clock = 30, tense = 0;
    long frame = 0;

    void tint(Blob& b) { // somewhere among the cover's colours
        double at = b.turn * 3.999;
        int i = int(at);
        for (int z = 0; z < 3; z++) b.ink[z] = float(inks[i * 3 + z] + (inks[i * 3 + 3 + z] - inks[i * 3 + z]) * smooth(at - i));
    }

    void move(const Music& m, double real, double wide) {
        const double pace = (m.gentle ? 0.5 : 1) * (0.8 + 0.5 * m.song.lift), dt = std::min(0.05, real) * pace;
        const Drop& drop = m.drop;
        tense += (drop.coming * (m.gentle ? 0.4 : 1) - tense) * near(real, 4);
        if (drop.landed && !m.gentle) burst(wide);
        for (auto& b : wax) {
            // It waits where it is, longer or shorter, and then goes somewhere else. In the pool it's the bass that warms it.
            const bool under = b.y < FOOT + 0.08;
            b.hang -= dt * (under ? 0.6 + 1.6 * m.bass : 1);
            if (b.hang <= 0 && std::fabs(b.aim - b.y) < 0.10) {
                const double was = b.aim;
                for (int tries = 0; tries < 6 && std::fabs(b.aim - was) < 0.55; tries++) {
                    double where = roll(0, 1);
                    b.aim = was < -0.8 ? roll(-0.1, 0.95) : where < 0.42 ? FOOT - 0.06 : where < 0.62 ? 0.98 : roll(-0.35, 0.6);
                }
                b.hang = b.aim < -0.8 ? roll(1.5, 5) : roll(1, 5);
                b.held = was < -0.8 || was > 0.9; // it leaves the pool, or the crown, with a neck
            }
            double to = b.aim, side = b.lane * (wide - 0.22) + 0.12 * std::sin(clock * 0.21 + b.turn * 20), eager = 0;
            if (tense > 0.02) { // the bass is gone: they all crowd into one
                const double a = b.turn * 2 * M_PI + clock * 0.25, far = 0.16 + 0.9 * (0.25 - b.r);
                eager = tense, to += (0.08 + std::sin(a) * far - to) * tense, side += (std::cos(a) * far * 1.5 - side) * tense, b.held = b.held && tense < 0.3;
            }
            const double most = 0.17 + 0.05 * std::sin(b.turn * 30) + 0.5 * eager;
            b.vy += (std::max(-most, std::min(most, (to - b.y) * (0.7 + 0.8 * eager))) - b.vy) * near(dt, 1.3);
            b.vx += (std::max(-0.08 - eager, std::min(0.08 + eager, (side - b.x) * (0.12 + 0.9 * eager))) - b.vx) * near(dt, 0.7 + eager);
            // They lean on each other a little, so that they pass and don't sit in one heap.
            for (auto& c : wax) {
                if (&c == &b) continue;
                double x = b.x - c.x, y = b.y - c.y, far = std::hypot(x, y), touch = (b.r + c.r) * (1.15 - 0.6 * tense);
                if (far < touch && far > 1e-3) b.vx += x / far * (touch - far) * dt * 1.6, b.vy += y / far * (touch - far) * dt * 0.7;
            }
            b.x += b.vx * dt, b.y += b.vy * dt;
            b.y = std::max(FOOT - 0.12, std::min(TOP + 0.05, b.y));
            // What it leaves behind stays in the pool until the neck is too long, and then comes after it.
            if (b.held && std::fabs(b.y - b.tail) > 0.55 + b.r) b.held = false;
            if (!b.held) b.tail += (b.y - b.tail) * near(dt, 1.9);
        }
        for (auto& d : beads) {
            if (d.r <= 0) continue;
            d.vy -= 0.55 * dt, d.vx *= std::exp(-0.7 * dt), d.vy *= std::exp(-0.7 * dt);
            d.x += d.vx * dt, d.y += d.vy * dt;
            if (std::fabs(d.x) > wide - d.r) d.x = std::copysign(wide - d.r, d.x), d.vx *= -0.5;
            if (d.y > 0.97) d.y = 0.97, d.vy *= -0.3;
            if (d.r < d.full) d.r = std::min(d.full, d.r + 0.35 * dt); // it comes out of the wax, and doesn't just appear
            else d.full = 0;
            if (d.y < -0.9 && d.full == 0) d.r -= 0.10 * dt; // back into the pool
        }
    }
    void burst(double wide) {
        flash = 1;
        for (auto& b : wax) {
            const double a = b.turn * 2 * M_PI + clock * 0.25;
            b.vx = std::cos(a) * roll(0.9, 1.5) * wide * 0.62, b.vy = std::sin(a) * roll(0.7, 1.2), b.hang = roll(0, 3), b.aim = roll(-0.5, 0.8), b.tail = b.y, b.held = false;
        }
        for (size_t i = 0; i < beads.size(); i++) {
            const Blob& b = wax[i % wax.size()];
            Bead& d = beads[i];
            double way = roll(0, 2 * M_PI);
            d = {b.x, b.y, std::cos(way) * roll(0.5, 1.6) * std::min(1.4, wide), std::sin(way) * roll(0.4, 1.0) + 0.45, 0.004, {}, roll(0.035, 0.085)};
            std::copy(b.ink, b.ink + 3, d.ink);
        }
    }

public:
    Lamp() {
        front = Program(FLAT, WAX), rear = Program(FLAT, BACK);
        soft.size(256, 144, GL_RGB10_A2, GL_UNSIGNED_INT_2_10_10_10_REV, false);
        std::vector<uint8_t> noise(128 * 128);
        for (auto& n : noise) n = uint8_t(dice());
        grit = texture(GL_R8, 128, 128, GL_RED, GL_UNSIGNED_BYTE, noise.data(), true);
        history = texture(GL_R8, Music::PAST, 1, GL_RED, GL_UNSIGNED_BYTE, nullptr);
        static constexpr double sizes[BLOBS] = {0.25, 0.22, 0.20, 0.185, 0.17, 0.15, 0.135, 0.12, 0.10};
        static constexpr double lanes[BLOBS] = {-0.18, 0.52, -0.66, 0.16, 0.84, -0.40, -0.90, 0.34, 0.66};
        for (int i = 0; i < BLOBS; i++) {
            Blob& b = wax[size_t(i)];
            b.r = sizes[i], b.lane = lanes[i], b.x = lanes[i] * 1.5, b.y = roll(-0.8, 0.6), b.tail = b.y, b.aim = i % 3 ? roll(-0.3, 0.8) : FOOT - 0.06, b.hang = roll(0, 4);
            b.turn = (i * 0.381966) - std::floor(i * 0.381966);
        }
    }
    void wear(const Cover& c) {
        std::copy(c.wall, c.wall + 6, wall);
        // Five colours that are really on it: what there is most of, and what is most vivid, but no two alike.
        struct Bin { double n = 0, sum[3] = {}; } bins[512];
        for (int y = 0; y < 96; y++)
            for (int x = 0; x < 96; x++) {
                const uint8_t* p = &c.pixels[(size_t(y) * size_t(c.size) / 96 * size_t(c.size) + size_t(x) * size_t(c.size) / 96) * 4];
                Bin& b = bins[p[0] >> 5 << 6 | p[1] >> 5 << 3 | p[2] >> 5];
                b.n++;
                for (int z = 0; z < 3; z++) b.sum[z] += p[z] / 255.0;
            }
        struct Ink { double c[3], worth; };
        std::vector<Ink> all, picked;
        for (auto& b : bins) {
            if (b.n < 12) continue;
            Ink i{{b.sum[0] / b.n, b.sum[1] / b.n, b.sum[2] / b.n}, 0};
            const double most = std::max({i.c[0], i.c[1], i.c[2]}), vivid = most - std::min({i.c[0], i.c[1], i.c[2]});
            if (most < 0.22) continue; // black is what's between the wax
            i.worth = std::pow(b.n, 0.4) * (0.12 + vivid) * std::sqrt(most);
            all.push_back(i);
        }
        while (picked.size() < 5) {
            const Ink* best = nullptr;
            double most = 0;
            for (auto& i : all) {
                double apart = 1;
                for (auto& p : picked) apart = std::min(apart, std::hypot(i.c[0] - p.c[0], i.c[1] - p.c[1], i.c[2] - p.c[2]) / 0.55);
                if (double w = i.worth * apart * apart; w > most) most = w, best = &i;
            }
            if (best) picked.push_back(*best);
            else if (picked.empty()) picked.push_back({{c.accent[0], c.accent[1], c.accent[2]}, 1});
            else picked.push_back(picked[picked.size() - 1]);
        }
        // Side by side, the ones that are most alike.
        for (size_t i = 1; i + 1 < picked.size(); i++) {
            auto far = [&](const Ink& a) { return std::hypot(a.c[0] - picked[i - 1].c[0], a.c[1] - picked[i - 1].c[1], a.c[2] - picked[i - 1].c[2]); };
            std::swap(picked[i], *std::min_element(picked.begin() + long(i), picked.end(), [&](const Ink& a, const Ink& b) { return far(a) < far(b); }));
        }
        for (size_t i = 0; i < 5; i++) for (size_t z = 0; z < 3; z++) inks[i * 3 + z] = float(picked[i].c[z]);
    }
    void draw(const Screen& to, const Listener& l, const Music& m, double real) {
        const double wide = double(to.w) / to.h;
        clock += std::min(0.05, real) * (m.gentle ? 0.5 : 1);
        const double lit = l.heard() ? 0.35 + 0.35 * m.song.lift + 0.45 * m.kick * (m.gentle ? 0.3 : 1) : 0.15;
        glow += (lit - glow) * near(real, lit > glow ? 14 : 3.5);
        flash *= std::exp(-real / 0.7);
        move(m, real, wide);
        for (auto& b : wax) { // a new cover's colours come in slowly
            float was[3] = {b.ink[0], b.ink[1], b.ink[2]};
            tint(b);
            if (frame) for (int z = 0; z < 3; z++) b.ink[z] = was[z] + (b.ink[z] - was[z]) * float(near(real, 1.2));
        }

        float head[BLOBS * 4], neck[BLOBS * 4], ink[BLOBS * 3], bead[DROPS * 4], drop[DROPS * 3];
        for (size_t i = 0; i < BLOBS; i++) {
            const Blob& b = wax[i];
            const double swell = 1 + 0.10 * m.bass * (0.6 + 0.4 * std::sin(double(i) * 2.1)) - 0.10 * tense + 0.22 * flash, gap = std::fabs(b.y - b.tail);
            const float h[] = {float(b.x), float(b.y), float(b.r * swell), 0}, n[] = {float(b.x - b.vx * 0.5), float(b.tail), float(b.r * swell * std::max(0.18, 1 - 1.05 * gap)), 0};
            std::copy(h, h + 4, head + i * 4), std::copy(n, n + 4, neck + i * 4), std::copy(b.ink, b.ink + 3, ink + i * 3);
        }
        int some = 0;
        for (const Bead& d : beads) {
            if (d.r <= 0.004) continue;
            const float p[] = {float(d.x), float(d.y), float(d.r), 0};
            std::copy(p, p + 4, bead + some * 4), std::copy(d.ink, d.ink + 3, drop + some * 3), some++;
        }

        glDisable(GL_DEPTH_TEST), glDisable(GL_BLEND);
        if (!(frame & 1)) {
            glBindFramebuffer(GL_FRAMEBUFFER, soft.frame);
            glViewport(0, 0, soft.w, soft.h);
            rear.use();
            glUniform4fv(rear["head"], BLOBS, head), glUniform3fv(rear["ink"], BLOBS, ink);
            glUniform3fv(rear["a"], 1, wall), glUniform3fv(rear["b"], 1, wall + 3), glUniform3fv(rear["warm"], 1, inks + 6);
            rear.set("wide", wide), rear.set("T", clock), rear.set("glow", glow), rear.set("flash", flash), rear.set("tense", tense);
            fill();
        }
        look(0, history);
        glTexSubImage2D(GL_TEXTURE_2D, 0, 0, 0, Music::PAST, 1, GL_RED, GL_UNSIGNED_BYTE, m.wave.data());
        look(1, soft.colour), look(2, grit);
        glBindFramebuffer(GL_FRAMEBUFFER, to.frame);
        glViewport(0, 0, to.w, to.h);
        front.use();
        front.set("H", 0), front.set("back", 1), front.set("grit", 2), front.set("beads", some);
        glUniform4fv(front["head"], BLOBS, head), glUniform4fv(front["neck"], BLOBS, neck), glUniform3fv(front["ink"], BLOBS, ink);
        if (some) glUniform4fv(front["bead"], some, bead), glUniform3fv(front["drop"], some, drop);
        glUniform3fv(front["inks"], 5, inks);
        glUniform2f(front["shift"], float(frame * 37 % 128), float(frame * 61 % 128));
        front.set("wide", wide), front.set("T", clock), front.set("bass", m.bass), front.set("glow", glow), front.set("tense", tense), front.set("flash", flash), front.set("tune", m.parts.melody);
        fill();
        frame++;
    }
};
