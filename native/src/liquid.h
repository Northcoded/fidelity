// Liquid, with the web version's own shader (build.sh takes it out of app/js/scenes/liquid.js), to compare the two fairly.
#pragma once
#include "cover.h"
#include "gl.h"
#include "liquid_shader.h"

class Liquid {
    Program p;
    GLuint at = 0, corners = 0;
    double flow = 40, bass = 0, tune = 0, lamp = 0.3;
    float inks[15] = {};
    static double ease(double from, double to, double dt, double seconds) { return from + (to - from) * (1 - std::exp(-dt / seconds)); }

public:
    Liquid() {
        std::string f = LIQUID;
        f.replace(f.find("FOLDS"), 5, "3"); // what a Pi gets on the web
        p = Program("#version 100\nattribute vec2 p; void main(){ gl_Position = vec4(p, 0., 1.); }", "#version 100\n" + f);
        const float places[] = {-1, -1, 3, -1, -1, 3};
        glGenVertexArrays(1, &at);
        glBindVertexArray(at);
        glGenBuffers(1, &corners);
        glBindBuffer(GL_ARRAY_BUFFER, corners);
        glBufferData(GL_ARRAY_BUFFER, sizeof places, places, GL_STATIC_DRAW);
        GLint a = glGetAttribLocation(p.id, "p");
        glEnableVertexAttribArray(GLuint(a));
        glVertexAttribPointer(GLuint(a), 2, GL_FLOAT, GL_FALSE, 0, nullptr);
    }
    void wear(const Cover& c) { std::copy(c.stops, c.stops + 15, inks); }
    void draw(const Screen& to, const Listener& l, const Drop& drop, double t, double dt) {
        Envelope e = l.env(0);
        bass = ease(bass, e.kick, dt, e.kick > bass ? 0.05 : 0.35);
        tune = ease(tune, e.horn, dt, 0.4);
        lamp = ease(lamp, l.heard() ? 1 : 0.3, dt, 1.2);
        flow += dt * (l.heard() ? 0.35 + 0.5 * tune + 0.35 * bass + 2.2 * drop.fall - 0.25 * drop.coming : 0.12);
        glBindFramebuffer(GL_FRAMEBUFFER, to.frame);
        glViewport(0, 0, to.w, to.h);
        glDisable(GL_DEPTH_TEST);
        glDisable(GL_BLEND);
        p.use();
        glUniform2f(p["R"], float(to.w), float(to.h));
        p.set("T", std::fmod(t, 100)), p.set("F", flow), p.set("K", bass), p.set("M", tune), p.set("L", lamp);
        glUniform3fv(p["P"], 5, inks);
        glBindVertexArray(at);
        glDrawArrays(GL_TRIANGLES, 0, 3);
    }
};
