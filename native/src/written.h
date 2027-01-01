// The big lines of a song, written in grains: they leave the cover, land as the words, and the wind takes them when the line is
// over. Nothing is remembered about a grain: where it is follows from the time, so a needle that moves can't confuse them.
// Which lines: big.h. overlay.h lays them out.
#pragma once
#include "big.h"
#include "cover.h"
#include "gl.h"
#include <algorithm>
#include <vector>

class Written {
public:
    struct Seat { float x, y, ox, oy; uint8_t ink[4], dice[4]; }; // from the middle of the words; and where it was on the cover, 0 to 1
    struct Ink { float u, v; uint8_t c[3]; };
    std::vector<Ink> inks; // places on the cover that are bright enough to read, in their own colours
    long line = -1;        // which one is ready
    int count = 0;

    void wear(const Cover& c) {
        inks.clear();
        std::vector<std::pair<int, Ink>> all;
        constexpr int N = 128;
        for (int y = 0; y < N && c.real; y++)
            for (int x = 0; x < N; x++) {
                const uint8_t* p = &c.pixels[(size_t(y) * size_t(c.size) / N * size_t(c.size) + size_t(x) * size_t(c.size) / N) * 4];
                const int most = std::max({p[0], p[1], p[2]}), light = (p[0] * 3 + p[1] * 6 + p[2]) / 10;
                if (most > 110 && light > 42) all.push_back({most * 2 + light, {(float(x) + 0.5f) / N, (float(y) + 0.5f) / N, {p[0], p[1], p[2]}}});
            }
        std::stable_sort(all.begin(), all.end(), [](auto& a, auto& b) { return a.first > b.first; });
        // The brighter half of them, but always some; and from top to bottom, so the words have the colours in the cover's order.
        const size_t enough = all.size() < 400 ? all.size() : std::max<size_t>(all.size() / 2, 400);
        for (size_t i = 0; i < enough; i++) inks.push_back(all[i].second);
        if (inks.size() < 20) { // a cover with nothing bright on it
            inks.clear();
            for (int i = 0; i < 64; i++) inks.push_back({float(i % 8) / 8 + 0.06f, float(i / 8) / 8 + 0.06f, {uint8_t(c.accent[0] * 255), uint8_t(c.accent[1] * 255), uint8_t(c.accent[2] * 255)}});
        }
        std::stable_sort(inks.begin(), inks.end(), [](auto& a, auto& b) { return a.v < b.v; });
        line = -1;
    }

    void take(long which, const std::vector<Seat>& seats) {
        if (!program.id) {
            program = Program(MOVE, DOT);
            glGenVertexArrays(1, &at), glGenBuffers(1, &buffer);
            glBindVertexArray(at);
            glBindBuffer(GL_ARRAY_BUFFER, buffer);
            glVertexAttribPointer(0, 4, GL_FLOAT, GL_FALSE, sizeof(Seat), nullptr);
            glVertexAttribPointer(1, 4, GL_UNSIGNED_BYTE, GL_TRUE, sizeof(Seat), reinterpret_cast<void*>(16));
            glVertexAttribPointer(2, 4, GL_UNSIGNED_BYTE, GL_TRUE, sizeof(Seat), reinterpret_cast<void*>(20));
            for (GLuint i = 0; i < 3; i++) glEnableVertexAttribArray(i);
        }
        glBindBuffer(GL_ARRAY_BUFFER, buffer);
        glBufferData(GL_ARRAY_BUFFER, GLsizeiptr(seats.size() * sizeof(Seat)), seats.data(), GL_STATIC_DRAW);
        line = which, count = int(seats.size());
    }

    // since: seconds since the line began, and may be less than 0. gone: since it ended. In points of 1920 x 1080.
    void draw(double since, double gone, double x, double y, double clock, double beat, double scale, double dx, double dy, int w, int h, double fade) {
        if (!count || since < -1.3 || gone > 2) return;
        program.use();
        program.set("since", since), program.set("gone", gone), program.set("T", clock), program.set("beat", beat), program.set("scale", scale), program.set("a", fade);
        glUniform2f(program["middle"], float(x), float(y)), glUniform2f(program["shift"], float(dx), float(dy)), glUniform2f(program["screen"], float(w), float(h));
        glBindVertexArray(at);
        glDrawArrays(GL_POINTS, 0, count);
    }

private:
    Program program;
    GLuint at = 0, buffer = 0;
    static constexpr const char* MOVE = R"(#version 300 es
precision highp float;layout(location=0)in vec4 seat;layout(location=1)in vec4 ink;layout(location=2)in vec4 d;
uniform float since,gone,T,beat,scale;uniform vec2 middle,shift,screen;flat out mediump vec3 c;out mediump float seen;
void main(){
 gl_Position=vec4(9.,9.,9.,1.);gl_PointSize=1.;c=ink.rgb;seen=1.;
 float across=clamp(seat.x/724.+.5,0.,1.),k=clamp((since+1.2-.28*d.x-.50*across)/(.72+.30*d.y),0.,1.);if(k<=0.)return;
 vec2 to=middle+seat.xy,from=vec2(614.,540.)+(seat.zw-.5)*796.,way=to-from,side=normalize(vec2(-way.y,way.x)+vec2(.01));
 float e=k*k*k*(k*(k*6.-15.)+10.),arc=sin(3.14159*k);
 vec2 p=mix(from,to,e)+side*arc*(d.z-.5)*330.+vec2(0.,-90.*arc*d.w)+26.*arc*vec2(sin(T*2.+d.x*40.),cos(T*1.7+d.y*40.));
 float size=mix(3.3,5.,d.w*d.w)*(1.+.9*arc*d.y)*smoothstep(0.,.12,k);
 // Landed, it breathes a little, and a drum lifts the loose ones.
 p+=e*(.55*vec2(sin(T*2.3+d.x*50.),cos(T*1.9+d.z*50.))+(d.zx-.5)*beat*15.*step(.72,d.y));size*=1.+.16*beat*e;
 float g=max(0.,gone-.30*d.x-.38*across);
 if(g>0.){p+=vec2(130.+330.*d.y,-70.-230.*d.z)*g*g+g*34.*vec2(sin(p.y*.021+T*2.),cos(p.x*.017-T*2.2));seen=1.-smoothstep(.35,1.15,g);size*=1.-.45*clamp(g,0.,1.);}
 p=p*scale+shift;gl_Position=vec4(p.x/screen.x*2.-1.,1.-p.y/screen.y*2.,0.,1.);gl_PointSize=max(1.,size*scale);
})";
    static constexpr const char* DOT = R"(#version 300 es
precision mediump float;flat in vec3 c;in float seen;uniform float a;out vec4 o;
void main(){vec2 p=gl_PointCoord-.5;float r=dot(p,p);if(r>.25)discard;o=vec4(c,seen*a*(1.-smoothstep(.16,.25,r)));})";
};
