// From one visual to the next. What was on the screen a moment ago melts and runs down, or crumbles, and what comes next is behind it.
// It's one still picture and one simple shader, so it costs next to nothing.
#pragma once
#include "gl.h"

class Melt {
    Program p;
    double t = 1, lasts = 2.6;
    bool crumbles = false;
    static constexpr const char* RUN = R"(#version 300 es
precision highp float;in vec2 v;uniform mediump sampler2D was;uniform float t,crumbles,wide;out vec4 o;
float h(vec2 p){return fract(sin(dot(mod(p,97.),vec2(12.98,78.23)))*437.58);}
float n(float x){float i=floor(x),f=fract(x);f=f*f*(3.-2.*f);return mix(h(vec2(i,3.)),h(vec2(i+1.,3.)),f);}
void main(){
 if(crumbles>.5){
  vec2 k=vec2(68.*wide,68.),c=floor(v*k),m=(c+.5)/k,d=(v-m)*k;float s=clamp((t*1.7-.45*h(c)-.35*(v.x*.6+(1.-v.y)*.4))/.55,0.,1.);
  if(s<=0.){o=vec4(texture(was,v).rgb,1.);return;}
  d+=vec2(.35,-.55)*s*s;float r=mix(.75,0.,s*s);o=vec4(mix(texture(was,v).rgb,texture(was,m).rgb,min(1.,s*3.)),clamp((r-length(d))*8.,0.,1.));return;}
 float x=v.x*wide,a=.62*n(x*2.3+1.)+.38*n(x*6.1+7.),run=max(0.,t*2.1-.75*(1.-a));run=run*run*(.55+.6*a);
 float from=v.y+run,left=1.-from;                       // how far it is to where this column ends
 if(left<=0.){o=vec4(0.);return;}
 float edge=1.-smoothstep(0.,.045,left),slope=(.62*(n(x*2.3+1.06)-n(x*2.3+.94))+.38*(n(x*6.1+7.1)-n(x*6.1+6.9)))*min(1.,run*3.);
 vec3 c=texture(was,vec2(v.x+slope*.10*edge,min(.999,from-edge*.03))).rgb;                                    // thick and wet where it ends
 c*=1.-.35*edge;c+=vec3(.55)*pow(edge,2.)*smoothstep(.35,.9,.5+slope*3.)*min(1.,run*4.)*smoothstep(0.,.012,left);
 o=vec4(c*(1.-.45*smoothstep(.55,1.,t)),clamp(left/fwidth(left+v.y*.001),0.,1.)*(1.-smoothstep(.88,1.,t)));})";

public:
    Target was;
    Melt() { p = Program(FLAT, RUN); }
    bool on() const { return t < 1; }
    // Take the already drawn composite, without menu/text, before its canvas is resized.
    bool remember(const Target& picture) {
        if (!picture.frame || !picture.w || !picture.h) return false;
        const int h = std::min(540, picture.h), w = std::max(1, int(double(picture.w) / picture.h * h));
        was.size(w, h, GL_RGBA8, GL_UNSIGNED_BYTE, false);
        glBindFramebuffer(GL_READ_FRAMEBUFFER, picture.frame);
        glBindFramebuffer(GL_DRAW_FRAMEBUFFER, was.frame);
        glBlitFramebuffer(0, 0, picture.w, picture.h, 0, 0, w, h, GL_COLOR_BUFFER_BIT, GL_LINEAR);
        return true;
    }
    void begin(bool crumble, bool gentle) { t = 0, crumbles = crumble, lasts = (crumble ? 1.7 : 2.6) * (gentle ? 1.5 : 1); }
    void draw(const Screen& to, double dt) {
        if (!on()) return;
        t = std::min(1.0, t + std::min(0.05, dt) / lasts);
        glBindFramebuffer(GL_FRAMEBUFFER, to.frame);
        glViewport(0, 0, to.w, to.h);
        glDisable(GL_DEPTH_TEST), glEnable(GL_BLEND);
        glBlendFuncSeparate(GL_SRC_ALPHA, GL_ONE_MINUS_SRC_ALPHA, GL_ZERO, GL_ONE);
        look(0, was.colour);
        p.use();
        p.set("was", 0), p.set("t", t), p.set("crumbles", crumbles ? 1.0 : 0.0), p.set("wide", double(to.w) / to.h);
        fill();
        glDisable(GL_BLEND);
    }
};
