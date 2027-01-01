// Everything with words on it: the info card, lyrics, menu, messages, the code a phone scans, and the clock. It only shows
// what app.py tells it to. Laid out on a 1920 x 1080 stage, like the web version, and drawn as sharp as the screen is.
#pragma once
#include "../vendor/stb_truetype.h"
#include "cover.h"
#include "gl.h"
#include "written.h"
#include <fstream>
#include <future>
#include <list>
#include <sstream>

struct Colour { float r, g, b, a = 1; };

inline std::vector<std::string> split(const std::string& s, char at) {
    std::vector<std::string> out;
    size_t from = 0;
    for (size_t to; (to = s.find(at, from)) != std::string::npos; from = to + 1) out.push_back(s.substr(from, to - from));
    out.push_back(s.substr(from));
    return out;
}

class Overlay {
    // ---------- letters

    struct Font {
        std::vector<uint8_t> file;
        stbtt_fontinfo info{};
        bool open(const std::string& path) {
            std::ifstream in(path, std::ios::binary);
            file.assign(std::istreambuf_iterator<char>(in), {});
            return !file.empty() && stbtt_InitFont(&info, file.data(), stbtt_GetFontOffsetForIndex(file.data(), 0));
        }
    };
    enum Face { TEXT, STRONG, CLOCK };
    Font faces[3];
    std::list<Font> others; // for letters ours doesn't have
    struct Line { GLuint picture = 0; int w = 0, h = 0; float wide = 0, left = 0, top = 0; long used = 0; };
    std::map<std::string, Line> lines;
    long frame = 0;

    static std::vector<int> letters(const std::string& s) {
        std::vector<int> out;
        for (size_t i = 0; i < s.size();) {
            uint8_t c = uint8_t(s[i]);
            int n = c < 0x80 ? 1 : c >> 5 == 6 ? 2 : c >> 4 == 14 ? 3 : c >> 3 == 30 ? 4 : 0;
            if (!n || i + n > s.size()) { i++; continue; }
            int v = n == 1 ? c : c & (0xFF >> (n + 1));
            for (int k = 1; k < n; k++) v = v << 6 | (uint8_t(s[i + k]) & 63);
            out.push_back(v);
            i += n;
        }
        return out;
    }
    Font& with(Face face, int letter) {
        if (stbtt_FindGlyphIndex(&faces[face].info, letter)) return faces[face];
        for (auto& f : others) if (stbtt_FindGlyphIndex(&f.info, letter)) return f;
        return faces[face];
    }
    double advance(Face face, double size, int a, int b, Font*& font) {
        font = &with(face, a);
        int step, bearing;
        stbtt_GetCodepointHMetrics(&font->info, a, &step, &bearing);
        if (b && &with(face, b) == font) step += stbtt_GetCodepointKernAdvance(&font->info, a, b);
        return step * stbtt_ScaleForMappingEmToPixels(&font->info, float(size)) - size * 0.012;
    }
    double measure(Face face, double size, const std::string& s) {
        auto l = letters(s);
        double x = 0;
        Font* f;
        for (size_t i = 0; i < l.size(); i++) x += advance(face, size, l[i], i + 1 < l.size() ? l[i + 1] : 0, f);
        return x;
    }
    // A line of text as a picture: red says where the letters are, green the same but blurred, for a shadow.
    static std::string named(Face face, double real, const std::string& s) { return std::to_string(face) + " " + std::to_string(int(real * 4)) + " " + s; }
    Line& line(Face face, double size, const std::string& s) {
        double real = size * scale;
        auto name = named(face, real, s);
        if (auto found = lines.find(name); found != lines.end()) return found->second.used = frame, found->second;
        return keep(name, drawn(face, real, s));
    }
    // The same, but drawn on the side: big letters take a Pi longer than one picture lasts. Nothing until it's there, so ask early.
    using Drawn = std::pair<Line, std::vector<uint8_t>>;
    std::map<std::string, std::future<Drawn>> coming;
    Line* soon(Face face, double size, const std::string& s) {
        double real = size * scale;
        auto name = named(face, real, s);
        if (auto found = lines.find(name); found != lines.end()) return found->second.used = frame, &found->second;
        for (auto i = coming.begin(); i != coming.end();) {
            if (i->second.wait_for(std::chrono::seconds(0)) != std::future_status::ready) { ++i; continue; }
            keep(i->first, i->second.get());
            i = coming.erase(i);
        }
        if (auto found = lines.find(name); found != lines.end()) return &found->second;
        if (coming.empty()) coming.emplace(name, std::async(std::launch::async, [this, face, real, s] { return drawn(face, real, s); }));
        return nullptr;
    }
    Line& keep(const std::string& name, Drawn&& d) {
        Line& l = lines[name] = d.first;
        l.used = frame;
        l.picture = texture(GL_RG8, l.w, l.h, GL_RG, GL_UNSIGNED_BYTE, d.second.data());
        return l;
    }
    Drawn drawn(Face face, double real, const std::string& s) {
        Line l;
        auto text = letters(s);
        int pad = int(std::ceil(real * 0.3)) + 2;
        l.wide = float(measure(face, real, s));
        l.w = std::clamp(int(l.wide) + pad * 2, 1, 4000), l.h = int(real * 1.35) + pad * 2;
        l.left = float(-pad), l.top = float(-pad);
        std::vector<uint8_t> px(size_t(l.w) * l.h * 2);
        double x = pad, base = pad + real * 0.98;
        for (size_t i = 0; i < text.size(); i++) {
            Font* f;
            double step = advance(face, real, text[i], i + 1 < text.size() ? text[i + 1] : 0, f);
            float k = stbtt_ScaleForMappingEmToPixels(&f->info, float(real));
            int w, h, ox, oy;
            float part = float(x - std::floor(x));
            uint8_t* g = stbtt_GetCodepointBitmapSubpixel(&f->info, k, k, part, 0, text[i], &w, &h, &ox, &oy);
            for (int j = 0; g && j < h; j++)
                for (int q = 0; q < w; q++) {
                    int X = int(x) + ox + q, Y = int(base) + oy + j;
                    if (X >= 0 && Y >= 0 && X < l.w && Y < l.h) px[(size_t(Y) * l.w + X) * 2] = std::max(px[(size_t(Y) * l.w + X) * 2], g[j * w + q]);
                }
            stbtt_FreeBitmap(g, nullptr);
            x += step;
        }
        blur(px, l.w, l.h, std::max(1, int(real * 0.09)));
        return {l, std::move(px)};
    }
    static void blur(std::vector<uint8_t>& px, int w, int h, int R) {
        std::vector<float> a(size_t(w) * h), b(a.size());
        for (size_t i = 0; i < a.size(); i++) a[i] = px[i * 2];
        for (int pass = 0; pass < 2; pass++) {
            for (int way = 0; way < 2; way++) {
                int n = way ? h : w, m = way ? w : h, step = way ? w : 1, next = way ? 1 : w;
                for (int j = 0; j < m; j++) {
                    float sum = 0;
                    auto at = [&](int i) { return i < 0 || i >= n ? 0.f : a[size_t(j) * next + size_t(i) * step]; };
                    for (int i = -R; i <= R; i++) sum += at(i);
                    for (int i = 0; i < n; i++) b[size_t(j) * next + size_t(i) * step] = sum / (2 * R + 1), sum += at(i + R + 1) - at(i - R);
                }
                a.swap(b);
            }
        }
        for (size_t i = 0; i < a.size(); i++) px[i * 2 + 1] = uint8_t(std::min(255.f, a[i] * 1.6f));
    }

    // ---------- shapes

    Program box, words, image, pane, shrink;
    Target half, soft_[2], behind; // what is behind the glass, small and out of focus
    int focusing = -1;             // how far along the next one is
    GLuint thumb = 0, code = 0;
    double scale = 1, dx = 0, dy = 0, fade = 1;
    int W = 1920, H = 1080;

    void place(Program& p, double x, double y, double w, double h) {
        p.use();
        glUniform4f(p["at"], float((x * scale + dx) / W * 2 - 1), float(1 - (y * scale + dy) / H * 2), float(w * scale / W * 2), float(-h * scale / H * 2));
    }
    void panel(double x, double y, double w, double h, double round, Colour c, double border = 0) {
        place(box, x, y, w, h);
        glUniform2f(box["size"], float(w * scale), float(h * scale));
        box.set("round_", round * scale), box.set("border", border * scale);
        glUniform4f(box["c"], c.r, c.g, c.b, float(c.a * fade));
        quad();
    }
    // Black glass: what is behind it shows through, dark and out of focus, with a little light along the edge.
    void glass(double x, double y, double w, double h, double round) {
        place(pane, x, y, w, h);
        look(0, behind.colour);
        glUniform2f(pane["size"], float(w * scale), float(h * scale)), glUniform2f(pane["screen"], float(W), float(H));
        pane.set("t", 0), pane.set("round_", round * scale), pane.set("line", std::max(1.0, 1.5 * scale)), pane.set("a", fade), pane.set("soft", 0.0);
        quad();
    }
    // The same glass without an edge: it fades out into the picture, over this many points.
    void mist(double x, double y, double w, double h, double soft) {
        place(pane, x, y, w, h);
        look(0, behind.colour);
        glUniform2f(pane["size"], float(w * scale), float(h * scale)), glUniform2f(pane["screen"], float(W), float(H));
        pane.set("t", 0), pane.set("round_", soft * scale), pane.set("line", 0.0), pane.set("a", fade * 0.94), pane.set("soft", soft * scale);
        quad();
    }
    // Only when there is glass to see: a small copy of the picture, blurred twice. Nobody sees that it's a few pictures late,
    // so it's spread over five of them: none of them gets much slower, and all of it costs a fifth.
    void focus(const Screen& to) {
        glDisable(GL_BLEND);
        half.size(480, 270, GL_RGBA8, GL_UNSIGNED_BYTE, false);
        for (Target* t : {&soft_[0], &soft_[1], &behind}) t->size(240, 135, GL_RGBA8, GL_UNSIGNED_BYTE, false);
        const bool all = focusing < 0; // just appeared: it can't wait
        if (all || focusing == 0) {
            glBindFramebuffer(GL_READ_FRAMEBUFFER, to.frame);
            glBindFramebuffer(GL_DRAW_FRAMEBUFFER, half.frame);
            glBlitFramebuffer(0, 0, to.w, to.h, 0, 0, half.w, half.h, GL_COLOR_BUFFER_BIT, GL_LINEAR);
        }
        shrink.use();
        shrink.set("t", 0);
        glViewport(0, 0, 240, 135);
        const Target* way[] = {&half, &soft_[0], &soft_[1], &soft_[0], &behind};
        for (int i = 0; i < 4; i++) {
            if (!all && focusing != i + 1) continue;
            glBindFramebuffer(GL_FRAMEBUFFER, way[i + 1]->frame);
            look(0, way[i]->colour);
            float wide = i < 2 ? 1.f : 2.2f;
            glUniform2f(shrink["step_"], i & 1 ? 0 : wide / 240, i & 1 ? wide / 135 : 0);
            fill();
        }
        focusing = all ? 0 : (focusing + 1) % 5;
        glBindFramebuffer(GL_FRAMEBUFFER, to.frame);
        glViewport(0, 0, to.w, to.h);
        glEnable(GL_BLEND);
    }
    static void quad() {
        static GLuint nothing = 0;
        if (!nothing) glGenVertexArrays(1, &nothing);
        glBindVertexArray(nothing);
        glDrawArrays(GL_TRIANGLE_STRIP, 0, 4);
    }
    // y is the top of the line. align: 0 left, 1 right, .5 centre
    void text(Face face, double size, const std::string& s, double x, double y, Colour c, double align = 0, double shadow = 0) {
        if (s.empty() || c.a * fade < 0.004) return;
        Line& l = line(face, size, s);
        double px = std::round(x * scale + dx - l.wide * align) + l.left, py = std::round(y * scale + dy) + l.top;
        words.use();
        glUniform4f(words["at"], float(px / W * 2 - 1), float(1 - py / H * 2), float(l.w * 2.0 / W), float(-l.h * 2.0 / H));
        look(0, l.picture);
        words.set("t", 0), words.set("shadow", shadow), words.set("lit", 2.0);
        glUniform4f(words["c"], c.r, c.g, c.b, float(c.a * fade));
        quad();
    }
    // A row of the lyrics: any size, and lit from the left up to a point. False if it isn't drawn yet.
    bool sing(double size, const std::string& s, double x, double y, double zoom, Colour c, Colour unlit, double lit, double shadow) {
        Line* l = soon(STRONG, size, s);
        if (!l || std::max(c.a, unlit.a) * fade < 0.004) return l;
        double px = x * scale + dx + l->left * zoom, py = y * scale + dy + l->top * zoom;
        words.use();
        glUniform4f(words["at"], float(px / W * 2 - 1), float(1 - py / H * 2), float(l->w * zoom * 2 / W), float(-l->h * zoom * 2 / H));
        look(0, l->picture);
        words.set("t", 0), words.set("shadow", shadow), words.set("lit", lit);
        glUniform4f(words["c"], c.r, c.g, c.b, float(c.a * fade)), glUniform4f(words["unlit"], unlit.r, unlit.g, unlit.b, float(unlit.a * fade));
        quad();
        return true;
    }
    std::string cut(Face face, double size, const std::string& s, double most) { // too long: with three dots
        if (measure(face, size, s) <= most) return s;
        auto t = s;
        while (!t.empty() && measure(face, size, t + "…") > most) {
            do t.pop_back(); while (!t.empty() && (uint8_t(t.back()) & 0xC0) == 0x80);
            if (!t.empty() && uint8_t(t.back()) >= 0xC0) t.pop_back();
        }
        return t + "…";
    }
    std::vector<std::string> wrap(Face face, double size, const std::string& s, double most, size_t rows) {
        std::vector<std::string> out;
        std::istringstream in(s);
        for (std::string w; in >> w;) {
            if (out.empty() || measure(face, size, out.back() + " " + w) > most) {
                if (out.size() == rows) { out.back() = cut(face, size, out.back() + " " + w, most); break; }
                out.push_back(cut(face, size, w, most));
            } else out.back() += " " + w;
        }
        return out;
    }

    // ---------- what it shows

    struct Fade {
        double v = 0;
        bool to(bool on, double dt, double in = 0.35, double out = 0.3) { v = clamp(v + (on ? dt / in : -dt / out)); return v > 0.003; }
        double eased() const { return smooth(v); }
    };
    // Something that changes: the old goes before the new comes.
    struct Swap {
        std::vector<std::string> now, next;
        double v = 0;
        void set(std::vector<std::string> s) { next = std::move(s); }
        void step(double dt) {
            if (now == next) v = clamp(v + dt / 0.3);
            else if ((v -= dt / 0.14) <= 0) v = 0, now = next;
        }
    };
    struct Row { std::string name, value, kind; bool on, here; };
    Swap card;
    struct Verse { double at; std::string text; std::vector<std::string> rows; double wide = 0; }; // no text: a while without singing
    std::vector<Verse> verses;
    bool singing = false, right = false, laid = false; // right: the info card is on that side
    double ahead = 0, off_ = 0, roll = -1, rolling = 0, sheet = 0, floor_ = 700, laidAt = 0;
    bool cardOn = false, menuOn = false, codeOn = false, tipOn = false, idleOn = false;
    double tipUntil = 0;
    Fade cardF, sungF, asideF, clapF, menuF, codeF, tipF, idleF, detailF;
    std::string tip, codeText, menuTitle, menuCaption, footLeft, footRight, clock, details;
    double tall = 0, mark = 0;
    std::vector<Row> rows;
    const Colour ivory{0.898f, 0.875f, 0.816f}, soft{0.81f, 0.776f, 0.706f};
    Colour accent{0.89f, 0.627f, 0.294f};
    static Colour with(Colour c, double a) { c.a *= float(a); return c; }

public:
    bool idle() const { return idleF.v >= 1; }
    double lead = 0; // how late the TV is, in seconds
    double beat = 0; // the drums, for the words in grains
    bool writes = true, gentle = false;
    struct { bool on = false; double phase = 0; int count = 0, of = 12; } claps;
    double aside() const { return asideF.eased(); } // how far the cover makes room for the words

    Overlay(const std::string& folder) {
        const char* names[] = {"text.ttf", "strong.ttf", "clock.ttf"};
        for (int i = 0; i < 3; i++) if (!faces[i].open(folder + "/" + names[i])) throw std::runtime_error("Can't read the font " + folder + "/" + names[i]);
        for (const char* p : {"/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", "/usr/share/fonts/truetype/noto/NotoSans-Regular.ttf", "/usr/share/fonts/truetype/freefont/FreeSans.ttf",
                              "/usr/share/fonts/truetype/droid/DroidSansFallbackFull.ttf", "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc"}) {
            others.emplace_back();
            if (!others.back().open(p)) others.pop_back();
        }
        const std::string corner = "#version 300 es\nuniform vec4 at;out vec2 v;void main(){v=vec2(gl_VertexID&1,gl_VertexID>>1);gl_Position=vec4(at.xy+v*at.zw,0.,1.);}";
        const std::string top = "#version 300 es\nprecision highp float;in vec2 v;out vec4 o;";
        box = Program(corner, top + "uniform vec2 size;uniform float round_,border;uniform vec4 c;void main(){vec2 q=abs((v-.5)*size)-size*.5+round_;float d=length(max(q,0.))+min(max(q.x,q.y),0.)-round_,a=clamp(.5-d,0.,1.);"
                                    "if(border>0.)a*=clamp(d+border+.5,0.,1.);o=vec4(c.rgb,c.a*a);}");
        words = Program(corner, top + "uniform sampler2D t;uniform vec4 c,unlit;uniform float shadow,lit;void main(){vec4 c=mix(unlit,c,clamp((lit-v.x)/.35,0.,1.));vec2 k=texture(t,v).rg;float s=k.g*shadow*c.a*(1.-k.r),a=k.r*c.a,all=a+s;o=vec4(c.rgb*(all>0.?a/all:0.),all);}");
        pane = Program(corner, top + "uniform sampler2D t;uniform vec2 size,screen;uniform float round_,line,a,soft;void main(){vec2 q=abs((v-.5)*size)-size*.5+round_;float d=length(max(q,0.))+min(max(q.x,q.y),0.)-round_;"
                                     "vec3 c=texture(t,gl_FragCoord.xy/screen).rgb*.34*(1.12-.24*v.y)+vec3(.012);float rim=line>0.?clamp(d+line+.5,0.,1.):0.;c+=rim*mix(.17,.05,v.y);o=vec4(c,a*(soft>0.?smoothstep(0.,1.,-d/soft):clamp(.5-d,0.,1.)));}");
        shrink = Program(FLAT, "#version 300 es\nprecision mediump float;in vec2 v;uniform sampler2D t;uniform vec2 step_;out vec4 o;void main(){vec3 c=texture(t,v).rgb*.227;"
                               "c+=(texture(t,v+step_*1.385).rgb+texture(t,v-step_*1.385).rgb)*.316+(texture(t,v+step_*3.23).rgb+texture(t,v-step_*3.23).rgb)*.07;o=vec4(c,1.);}");
        image = Program(corner, top + "uniform sampler2D t;uniform float a;void main(){o=vec4(texture(t,v).rgb,a);}");
    }

    // The cover, small, for the card. Its colours, for the words.
    void wear(const Cover& c) {
        if (thumb) glDeleteTextures(1, &thumb);
        thumb = c.real ? texture(GL_RGBA8, c.size, c.size, GL_RGBA, GL_UNSIGNED_BYTE, c.pixels.data(), false, true) : 0;
        accent = {c.accent[0], c.accent[1], c.accent[2]};
        written.wear(c), writingLine = -1;
    }

    // One order from app.py: a word, and then its parts with a tab before each. False if it isn't one of these.
    bool hear(const std::string& order, double now) {
        auto p = split(order, '\t');
        p.resize(std::max<size_t>(p.size(), 6));
        const std::string& what = p[0];
        if (what == "card") cardOn = p[1] == "1", card.set({p[2], p[3], p[4]}), songIs = p[2], marked = false;
        else if (what == "written") writes = p[1] != "0";
        else if (what == "lyrics") {
            verses.clear(), marked = false, written.line = writingLine = -1, laid = false, roll = -1, rolling = 0;
            for (size_t i = 1; i < p.size(); i++)
                if (auto v = split(p[i], '\x1f'); v.size() == 2) verses.push_back({std::atof(v[0].c_str()), v[1], {}});
            for (size_t i = 0; i + 1 < verses.size();) // a short breath isn't worth a mention
                if (verses[i].text.empty() && verses[i + 1].at - verses[i].at < 4) verses.erase(verses.begin() + long(i)); else i++;
        } else if (what == "sing") { // where the record is, now
            singing = p[1] == "1", ahead = std::atof(p[2].c_str()) - now;
            if (std::abs(ahead - off_) > 0.8) off_ = ahead;
        }
        else if (what == "tip") tip = p[1].empty() ? tip : p[1], tipOn = !p[1].empty(), tipUntil = now + std::atof(p[2].c_str());
        else if (what == "details") details = p[1];
        else if (what == "idle") idleOn = p[1] == "1", clock = p[2];
        else if (what == "code") {
            codeOn = p[1] == "1";
            if (codeOn) {
                codeText = p[4];
                int n = std::atoi(p[2].c_str());
                if (code) glDeleteTextures(1, &code), code = 0;
                if (n > 0 && p[3].size() == size_t(n) * n) {
                    std::vector<uint8_t> px;
                    for (char c : p[3]) for (int v : c == '1' ? std::array{20, 20, 17, 255} : std::array{229, 223, 208, 255}) px.push_back(uint8_t(v));
                    code = texture(GL_RGBA8, n, n, GL_RGBA, GL_UNSIGNED_BYTE, px.data(), true);
                }
            }
        } else if (what == "menu") {
            menuOn = p[1] == "1";
            if (!menuOn) return true;
            menuTitle = p[2], menuCaption = p[3], footLeft = p[4], footRight = p[5];
            rows.clear();
            for (size_t i = 6; i < p.size(); i++) {
                auto r = split(p[i], '\x1f');
                if (r[0] == "r" && r.size() == 6) rows.push_back({r[1], r[2], r[3], r[4] == "1", r[5] == "1"});
            }
        } else return false;
        return true;
    }

    // What's behind the glass, blurred, if there is any glass. draw() does it too, unless it was done before.
    void prepare(const Screen& to, bool bare) {
        if (menuF.v > 0 || codeF.v > 0 || tipF.v > 0 || detailF.v > 0 || menuOn || codeOn || tipOn || !details.empty() || (!bare && (cardOn || cardF.v > 0 || sungF.v > 0 || singing))) focus(to);
        else focusing = -1;
    }

    // bare: the cover itself is on, so the card is only words and the lyrics keep to the side.
    void draw(const Screen& to, double now, double dt, bool bare, bool prepared = false) {
        frame++;
        W = to.w, H = to.h, scale = std::min(W / 1920.0, H / 1080.0);
        // Nothing bright may sit still for hours on an OLED.
        dx = (W - 1920 * scale) / 2 + 16 * scale * std::sin(now / 47), dy = (H - 1080 * scale) / 2 + 12 * scale * std::sin(now / 61);
        glBindFramebuffer(GL_FRAMEBUFFER, to.frame);
        glViewport(0, 0, W, H);
        glDisable(GL_DEPTH_TEST);
        glEnable(GL_BLEND);
        glBlendFuncSeparate(GL_SRC_ALPHA, GL_ONE_MINUS_SRC_ALPHA, GL_ONE, GL_ONE);
        glPixelStorei(GL_UNPACK_ALIGNMENT, 1);
        if (!prepared) prepare(to, bare);
        if (idleF.to(idleOn, dt, 2, 0.5)) drawIdle(now);
        if (!idle()) {
            drawSung(now, dt, bare);
            drawCard(dt, bare);
        }
        if (detailF.to(!details.empty(), dt) && !details.empty()) {
            fade = detailF.eased();
            auto l = split(details, '\x1f');
            double w = 0;
            for (auto& s : l) w = std::max(w, measure(TEXT, 26, s));
            glass(1880 - w - 48, 40, w + 48, l.size() * 36.0 + 32, 10);
            for (size_t i = 0; i < l.size(); i++) text(i ? TEXT : STRONG, 26, l[i], 1856, 54 + i * 36.0, i ? soft : ivory, 1);
        }
        if (clapF.to(claps.on, dt, 0.4, 0.3)) drawClaps();
        if (codeF.to(codeOn, dt)) drawCode();
        if (menuF.to(menuOn, dt, 0.18, 0.15)) drawMenu(dt);
        if (tipF.to(tipOn && now < tipUntil, dt)) {
            fade = tipF.eased();
            auto l = wrap(TEXT, 32, tip, 1300, 3);
            double w = 0;
            for (auto& s : l) w = std::max(w, measure(TEXT, 32, s));
            glass(960 - w / 2 - 34, 1000 - l.size() * 42.0 - 20, w + 68, l.size() * 42.0 + 36, 16);
            for (size_t i = 0; i < l.size(); i++) text(TEXT, 32, l[i], 960, 996 - (l.size() - i) * 42.0, ivory, 0.5);
        }
        fade = 1;
        glDisable(GL_BLEND);
        if (frame % 240) return;
        for (auto i = lines.begin(); i != lines.end();) { // forget what hasn't been on for a while
            if (frame - i->second.used > 600) glDeleteTextures(1, &i->second.picture), i = lines.erase(i);
            else ++i;
        }
    }

private:
    void drawCard(double dt, bool bare) {
        card.step(dt);
        const bool there = bare && asideF.v > 0 && (right || asideF.v > 0.5); // under the words, next to the cover
        if (cardF.v <= 0) right = there;
        if (!cardF.to(cardOn && right == there && !card.now.empty() && !card.now[0].empty(), dt, 0.45, 0.45) || card.now.size() < 3) return;
        fade = cardF.eased() * smooth(card.v);
        if (bare) { // only words: the cover is right there
            const double x = right ? SIDE : 64, most = right ? 720 : 430;
            auto title = wrap(STRONG, 42, card.now[0], most, 3), artist = wrap(TEXT, 29, card.now[1], most, 2), third = wrap(TEXT, 23, card.now[2], most, 2);
            double y = 1028 - title.size() * 48.0 - artist.size() * 36.0 - third.size() * 29.0 - 14;
            for (auto& s : title) text(STRONG, 42, s, x, y, ivory, 0, 0.8), y += 48;
            y += 8;
            for (auto& s : artist) text(TEXT, 29, s, x, y, accent, 0, 0.8), y += 36;
            y += 6;
            for (auto& s : third) text(TEXT, 23, s, x, y, ivory, 0, 0.8), y += 29;
            return;
        }
        double most = 860, w = 0, left = thumb ? 56 + 24 + 208 + 28 : 56 + 36;
        std::string s[3] = {cut(STRONG, 50, card.now[0], most), cut(TEXT, 34, card.now[1], most), cut(TEXT, 26, card.now[2], most)};
        w = std::max({measure(STRONG, 50, s[0]), measure(TEXT, 34, s[1]), measure(TEXT, 26, s[2])});
        glass(56, 768, left - 56 + w + 52, 256, 16);
        if (thumb) {
            place(image, 80, 792, 208, 208);
            look(0, thumb);
            image.set("t", 0), image.set("a", fade);
            quad();
        }
        text(STRONG, 50, s[0], left, 816, ivory), text(TEXT, 34, s[1], left, 882, accent), text(TEXT, 26, s[2], left, 930, soft);
    }

    // ---------- the big lines, in grains: written.h
    Written written;
    std::future<std::vector<Written::Seat>> writing;
    std::vector<bool> big;
    std::string songIs;
    bool marked = false;
    long writingLine = -1;

    // As large as it fits next to the cover, and then a place in the letters for every grain.
    std::vector<Written::Seat> compose(const std::string& s, const std::vector<Written::Ink>& inks) {
        double size = 210;
        std::vector<std::string> rows;
        for (; size > 78; size -= 6) {
            rows = wrap(STRONG, size, s, 724, 6);
            bool fits = double(rows.size()) * size * 1.02 < 600;
            size_t told = 0;
            for (auto& r : rows) fits = fits && measure(STRONG, size, r) <= 724, told += r.size();
            if (fits && told + 8 > s.size()) break; // and nothing was left out
        }
        std::vector<Written::Seat> out;
        std::vector<std::array<float, 2>> places;
        const double step = size * 1.02, top = -step * double(rows.size()) / 2;
        for (size_t r = 0; r < rows.size(); r++) {
            auto [l, px] = drawn(STRONG, size / 2, rows[r]);
            for (int y = 0; y < l.h; y++)
                for (int x = 0; x < l.w; x++)
                    if (px[(size_t(y) * size_t(l.w) + size_t(x)) * 2] > 120) places.push_back({float((x + l.left) * 2 - 362), float((y + l.top) * 2 + top + step * double(r))});
        }
        std::mt19937 dice(unsigned(s.size() * 7919 + places.size()));
        const size_t grains = std::min<size_t>(places.size() * 4 / 5, 30000); // one for every 5 points of letter
        for (size_t i = 0; i < grains && !inks.empty(); i++) {
            auto& p = places[i * places.size() / grains];
            const double down = (p[1] - top) / std::max(1.0, -2 * top) + double(dice() % 1000) / 1000 * 0.24 - 0.12;
            auto& ink = inks[size_t(std::clamp(down, 0.0, 0.9999) * double(inks.size()))];
            const uint32_t d = dice();
            out.push_back({p[0] + float(dice() % 200) / 100, p[1] + float(dice() % 200) / 100, ink.u, ink.v, {ink.c[0], ink.c[1], ink.c[2], 255}, {uint8_t(d), uint8_t(d >> 8), uint8_t(d >> 16), uint8_t(d >> 24)}});
        }
        return out;
    }

    double ends(size_t i) const { return std::min(verses[i].at + 7, i + 1 < verses.size() ? verses[i + 1].at : 1e9); } // and not through a whole solo

    // Draws the one that is on, if there is one. Gives how much of the rolling words there should still be.
    double write(double at, double now) {
        if (!marked) {
            std::vector<std::pair<double, std::string>> l;
            for (auto& v : verses) l.push_back({v.at, v.text});
            marked = true, big = bigLines(l, songIs);
        }
        long which = -1;
        for (size_t i = 0; i < verses.size(); i++) {
            if (big[i] && at > verses[i].at - 4 && at < ends(i) + 2) { which = long(i); break; }
        }
        if (which < 0) return 1;
        if (writing.valid() && writing.wait_for(std::chrono::seconds(0)) == std::future_status::ready) {
            auto seats = writing.get();
            if (writingLine == which) written.take(which, seats);
        }
        if (written.line != which) {
            if (!writing.valid()) writingLine = which, writing = std::async(std::launch::async, [this, s = verses[size_t(which)].text, inks = written.inks] { return compose(s, inks); });
            return 1;
        }
        const double from = verses[size_t(which)].at, to = ends(size_t(which));
        written.draw(at - from, at - to + 0.4, SIDE + 362, 70 + (floor_ - 70) * 0.5, now, beat, scale, dx, dy, W, H, sungF.eased());
        return 1 - smooth((at - from + 0.5) / 0.45) * (1 - smooth((at - to + 0.05) / 0.45));
    }

    // The words roll by as they're sung. Next to the cover, which makes room for them; or over anything else, on black glass
    // that has no edge.
    static constexpr double SIDE = 1136;
    void drawSung(double now, double dt, bool bare) {
        off_ += (ahead - off_) * near(dt, 2);
        const double at = now + off_ + 0.25 + lead; // it takes a moment to get there
        const size_t n = verses.size();
        long here = -1;
        while (here + 1 < long(n) && verses[size_t(here + 1)].at <= at) here++;
        // Nothing while nobody sings for long: an introduction is for listening to.
        bool any = singing && n && at < verses.back().at + 12;
        if (any && here < 0) any = verses[0].at - at < 5;
        else if (any && verses[size_t(here)].text.empty()) {
            double from = verses[size_t(here)].at, to = size_t(here) + 1 < n ? verses[size_t(here) + 1].at : from;
            any = to - from < 16 || at - from < 2 || to - at < 5;
        }
        asideF.to(any && bare, dt, 2.2, 2.6);
        if (any && sungF.v <= 0 && laidAt != (bare ? 1 : 2) * scale) laid = false;
        if (!sungF.to(any && !menuOn && !codeOn && (!bare || asideF.v > 0.45) && (laid ? laidAt == (bare ? 1 : 2) * scale : true), dt, 0.6, 0.5) || !n) return; // they step aside for the menu
        const double size = bare ? 68 : 96, most = bare ? 724 : 1400, x = bare ? SIDE : 104, step = size * 1.13, between = size * 0.46, small = 0.72;
        if (!laid) {
            laid = true, laidAt = (bare ? 1 : 2) * scale, roll = double(here), rolling = 0;
            for (auto& v : verses) {
                v.rows = wrap(STRONG, size, v.text, most, 4), v.wide = 0;
                // No single word on a row of its own: as narrow as it can be in as many rows.
                if (v.rows.size() > 1 && v.rows.size() < 4)
                    for (double less = most * 0.94; less > most * 0.45; less -= most * 0.06) {
                        auto even = wrap(STRONG, size, v.text, less, 4);
                        if (even.size() != v.rows.size()) break;
                        v.rows = even;
                    }
                for (auto& r : v.rows) v.wide = std::max(v.wide, measure(STRONG, size, r));
            }
        }
        if (std::abs(double(here) - roll) > 3.5) roll = double(here), rolling = 0; // another place in the song
        for (double left = std::min(dt, 0.1); left > 0; left -= 1 / 120.0) { // a spring that doesn't bounce
            const double t = std::min(left, 1 / 120.0), w = 7.5;
            rolling += ((double(here) - roll) * w * w - 2 * w * rolling) * t, roll += rolling * t;
        }

        auto close = [&](long i) { return clamp(1 - std::abs(double(i) - roll)); };
        auto zoom = [&](long i) { return small + (1 - small) * smooth(close(i)); };
        auto tallOf = [&](long i) { return i < 0 ? 0 : std::max<size_t>(1, verses[size_t(i)].rows.size()) * step * zoom(i) + between; };
        floor_ += ((bare ? (cardOn ? 740 : 1000) : 720) - floor_) * near(dt, 3);
        const double top = bare ? 70 : 48, anchor = bare ? 300 : 210;
        const long base = long(std::floor(roll)), first = std::max(0L, base - 2), last = std::min(long(n) - 1, base + 5);
        double y = anchor - (roll - double(base)) * tallOf(base);
        for (long i = base - 1; i >= first; i--) y -= tallOf(i);
        if (base < 0) y = anchor;

        fade = sungF.eased();
        if (bare && writes && !gentle) {
            glBlendFuncSeparate(GL_SRC_ALPHA, GL_ONE_MINUS_SRC_ALPHA, GL_ONE, GL_ONE);
            fade *= write(at, now);
            if (fade < 0.004) return;
        }
        if (!bare) {
            double wide = 500;
            for (long i = std::max(first, base); i <= std::min(last, base + 2); i++) wide = std::max(wide, verses[size_t(i)].wide * (i == base || i == here ? 1 : small));
            sheet = sheet < 1 ? wide : sheet + (wide - sheet) * near(dt, 2.5);
            mist(-320, -320, sheet + 320 + 104 + 300, floor_ + 320 + 130, 330);
        }
        for (long i = first; i <= last; i++) {
            const Verse& v = verses[size_t(i)];
            const double z = zoom(i), c = smooth(close(i)), h = tallOf(i) - between;
            const double rest = i < here ? 0.26 : 0.5 * (1 - 0.16 * clamp(double(i) - roll - 1, 0, 3));
            const Colour dim = with(ivory, rest);
            Colour full{ivory.r + (accent.r - ivory.r) * float(c), ivory.g + (accent.g - ivory.g) * float(c), ivory.b + (accent.b - ivory.b) * float(c), float(rest + (1 - rest) * c)};
            // The light runs over a line when it begins. When each word is sung, nobody knows.
            const double next = size_t(i) + 1 < n ? verses[size_t(i) + 1].at : v.at + 6, light = i > here ? 0 : i < here ? 1 : clamp((at - v.at) / std::min(0.9, 0.5 * (next - v.at) + 0.05));
            if (v.text.empty()) { // three dots, that fill until somebody sings again
                for (int k = 0; k < 3; k++) {
                    double lit = i == here ? clamp((at - v.at) / std::max(1.0, next - v.at) * 3 - k) : 0, r = size * (0.13 + 0.035 * lit) * z;
                    double my = y + h * 0.55, seen = edge(my, top, floor_) * c;
                    if (seen > 0) panel(x + (k * 0.5 + 0.16) * size * z - r, my - r, r * 2, r * 2, r, with(lit > 0 ? accent : ivory, seen * (0.35 + 0.65 * lit)));
                }
            }
            for (size_t r = 0; r < v.rows.size(); r++) {
                const double ry = y + double(r) * step * z, seen = edge(ry + step * z / 2, top, floor_), rows = double(v.rows.size());
                sing(size, v.rows[r], x, ry, z, with(full, seen), with(dim, seen), i > here ? 0 : clamp(light * rows - double(r)) * 1.35, bare ? 0.9 : 0.55);
            }
            y += h + between;
        }
    }
    static double edge(double y, double top, double bottom) { return smooth((y - top) / 90) * smooth((bottom - y) / 110); } // the first and last ones fade

    // One list, on black glass. The mark glides from row to row.
    void drawMenu(double dt) {
        fade = menuF.eased();
        constexpr double w = 800, X = 1872 - w, Y = 48, ROW = 84;
        constexpr size_t MOST = 9;
        const size_t shown = std::min(rows.size(), MOST);
        const double want = 134 + ROW * double(shown) + 16 + 66;
        size_t here = 0, from = 0;
        for (size_t i = 0; i < rows.size(); i++) if (rows[i].here) here = i;
        if (rows.size() > MOST) from = std::min(rows.size() - MOST, here > MOST / 2 ? here - MOST / 2 : 0);
        const double to = double(here - from) * ROW;
        if (menuF.v < 0.3) tall = want, mark = to;
        tall += (want - tall) * near(dt, 16), mark += (to - mark) * near(dt, 22);
        const Colour line{1, 1, 1, 0.1f}, dim{0.68f, 0.694f, 0.651f};
        glass(X, Y, w, tall, 22);
        text(STRONG, 46, menuTitle, X + 40, Y + 32, ivory);
        text(TEXT, 25, cut(TEXT, 25, menuCaption, 380), X + w - 40, Y + 52, dim, 1);
        panel(X, Y + 118, w, 1.5, 0, line);
        panel(X + 18, Y + 134 + mark, w - 36, ROW - 8, 12, {1, 1, 1, 0.09f});
        panel(X + 18, Y + 134 + mark, w - 36, ROW - 8, 12, accent, 3);
        for (size_t i = from; i < from + shown; i++) {
            const Row& r = rows[i];
            const double y = Y + 134 + double(i - from) * ROW, right_ = X + w - 42;
            if (y + ROW > Y + tall - 60) break; // it's still growing
            const Colour arrow = r.here ? accent : Colour{0.565f, 0.596f, 0.545f};
            const std::string v = cut(TEXT, 28, r.value, 340);
            const double wide = measure(TEXT, 28, v);
            text(TEXT, 30, cut(TEXT, 30, r.name, w - 150 - wide), X + 42, y + 18, ivory);
            if (r.kind == "toggle") {
                panel(right_ - 57, y + 22, 57, 32, 16, r.on ? accent : Colour{1, 1, 1, 0.15f});
                panel(right_ - (r.on ? 28 : 53), y + 26, 24, 24, 12, r.on ? Colour{0.125f, 0.133f, 0.106f} : Colour{0.718f, 0.725f, 0.694f});
                continue;
            }
            text(TEXT, 32, "›", right_, y + 16, arrow, 1);
            if (r.kind == "step") text(TEXT, 28, v, right_ - 28, y + 20, ivory, 1), text(TEXT, 32, "‹", right_ - 46 - wide, y + 16, arrow, 1);
            else text(TEXT, 28, v, right_ - 28, y + 20, dim, 1);
        }
        if (rows.size() > MOST) { // there is more
            double all = ROW * MOST - 8;
            panel(X + w - 11, Y + 134 + all * double(from) / double(rows.size()), 5, all * MOST / double(rows.size()), 2.5, {1, 1, 1, 0.25f});
        }
        panel(X, Y + tall - 66, w, 1.5, 0, line);
        text(TEXT, 24, footLeft, X + 40, Y + tall - 48, dim);
        text(TEXT, 24, footRight, X + w - 40, Y + tall - 48, dim, 1);
    }

    // The ring closes on the beat, and then the middle lights up. Seeing it come makes it easy to clap along.
    void drawClaps() {
        fade = clapF.eased();
        panel(-60, -60, 2040, 1200, 0, {0.02f, 0.02f, 0.018f, 0.93f});
        const double p = claps.phase, flash = std::exp(-p * 6), r = 120 + 300 * (1 - p);
        auto ring = [&](double size, Colour c, double line) { panel(960 - size, 440 - size, size * 2, size * 2, size, c, line); };
        ring(r, with(ivory, 0.15 + 0.75 * p), 5);
        ring(112, with(accent, 0.22 + 0.78 * flash), 0);
        text(STRONG, 54, "Clap when the ring closes", 960, 856, ivory, 0.5);
        for (int i = 0; i < claps.of; i++) panel(960 + (i - (claps.of - 1) / 2.0) * 34 - 8, 962, 16, 16, 8, i < claps.count ? accent : with(ivory, 0.22));
    }
    void drawCode() {
        fade = codeF.eased();
        auto l = wrap(TEXT, 30, codeText, 552, 5);
        glass(1224, 56, 640, (code ? 720 : 140) + l.size() * 40.0, 22);
        text(STRONG, 44, code ? "Scan with your phone" : "Phone remote", 1268, 92, ivory);
        double y = 166;
        if (code) {
            place(image, 1268, 170, 552, 552);
            look(0, code);
            image.set("t", 0), image.set("a", fade);
            quad();
            y = 746;
        }
        for (auto& s : l) text(TEXT, 30, s, 1268, y, soft), y += 40;
    }

    void drawIdle(double now) {
        fade = 1;
        panel(-200, -200, 2320, 1480, 0, {0.02f, 0.02f, 0.02f, float(idleF.eased())});
        fade = idleF.eased();
        double x = 960 + 60 * std::sin(now / 71), y = 440 + 90 * std::sin(now / 53);
        text(CLOCK, 168, clock, thumb && !clock.empty() ? x + 270 : x, y, with(soft, 0.6), 0.5);
        if (thumb && !clock.empty()) {
            place(image, x - 460, y - 90, 380, 380);
            look(0, thumb);
            image.set("t", 0), image.set("a", 0.5 * fade);
            quad();
        }
    }
};
