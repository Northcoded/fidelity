// Everything with words on it: the info card, lyrics, menu, messages, the code a phone scans, and the clock. It only shows
// what app.py tells it to. Laid out on a 1920 x 1080 stage, like the web version, and drawn as sharp as the screen is.
#pragma once
#include "../vendor/stb_truetype.h"
#include "cover.h"
#include "gl.h"
#include <fstream>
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
    Line& line(Face face, double size, const std::string& s) {
        double real = size * scale;
        auto [found, fresh] = lines.try_emplace(std::to_string(face) + " " + std::to_string(int(real * 4)) + " " + s);
        Line& l = found->second;
        l.used = frame;
        if (!fresh) return l;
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
        l.picture = texture(GL_RG8, l.w, l.h, GL_RG, GL_UNSIGNED_BYTE, px.data());
        return l;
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
        pane.set("t", 0), pane.set("round_", round * scale), pane.set("line", std::max(1.0, 1.5 * scale)), pane.set("a", fade);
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
        glViewport(0, 0, W, H);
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
        words.set("t", 0), words.set("shadow", shadow);
        glUniform4f(words["c"], c.r, c.g, c.b, float(c.a * fade));
        quad();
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
    Swap card, sung;
    bool cardOn = false, menuOn = false, codeOn = false, tipOn = false, inside = false, idleOn = false;
    double tipUntil = 0;
    Fade cardF, sungF, menuF, codeF, tipF, idleF, detailF;
    std::string tip, codeText, menuCaption, footLeft, footRight, clock, details, lineNow, lineNext;
    std::vector<std::string> sections;
    size_t section = 0;
    std::vector<Row> rows;
    const Colour ivory{0.898f, 0.875f, 0.816f}, soft{0.81f, 0.776f, 0.706f};
    Colour accent{0.89f, 0.627f, 0.294f};
    static Colour with(Colour c, double a) { c.a *= float(a); return c; }

public:
    bool idle() const { return idleF.v >= 1; }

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
        words = Program(corner, top + "uniform sampler2D t;uniform vec4 c;uniform float shadow;void main(){vec2 k=texture(t,v).rg;float s=k.g*shadow*c.a*(1.-k.r),a=k.r*c.a,all=a+s;o=vec4(c.rgb*(all>0.?a/all:0.),all);}");
        pane = Program(corner, top + "uniform sampler2D t;uniform vec2 size,screen;uniform float round_,line,a;void main(){vec2 q=abs((v-.5)*size)-size*.5+round_;float d=length(max(q,0.))+min(max(q.x,q.y),0.)-round_;"
                                     "vec3 c=texture(t,gl_FragCoord.xy/screen).rgb*.34*(1.12-.24*v.y)+vec3(.012);float rim=clamp(d+line+.5,0.,1.);c+=rim*mix(.17,.05,v.y);o=vec4(c,a*clamp(.5-d,0.,1.));}");
        shrink = Program(FLAT, "#version 300 es\nprecision mediump float;in vec2 v;uniform sampler2D t;uniform vec2 step_;out vec4 o;void main(){vec3 c=texture(t,v).rgb*.227;"
                               "c+=(texture(t,v+step_*1.385).rgb+texture(t,v-step_*1.385).rgb)*.316+(texture(t,v+step_*3.23).rgb+texture(t,v-step_*3.23).rgb)*.07;o=vec4(c,1.);}");
        image = Program(corner, top + "uniform sampler2D t;uniform float a;void main(){o=vec4(texture(t,v).rgb,a);}");
    }

    // The cover, small, for the card. Its colours, for the words.
    void wear(const Cover& c) {
        if (thumb) glDeleteTextures(1, &thumb);
        thumb = c.real ? texture(GL_RGBA8, c.size, c.size, GL_RGBA, GL_UNSIGNED_BYTE, c.pixels.data(), false, true) : 0;
        accent = {c.accent[0], c.accent[1], c.accent[2]};
    }

    // One order from app.py: a word, and then its parts with a tab before each. False if it isn't one of these.
    bool hear(const std::string& order, double now) {
        auto p = split(order, '\t');
        p.resize(std::max<size_t>(p.size(), 6));
        const std::string& what = p[0];
        if (what == "card") cardOn = p[1] == "1", card.set({p[2], p[3], p[4]});
        else if (what == "sing") lineNow = p[1], lineNext = p[2];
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
            menuCaption = p[2], footLeft = p[3], footRight = p[4], inside = p[5] == "1";
            sections.clear(), rows.clear(), section = 0;
            for (size_t i = 6; i < p.size(); i++) {
                auto r = split(p[i], '\x1f');
                if (r[0] == "s" && r.size() == 3) { if (r[2] == "1") section = sections.size(); sections.push_back(r[1]); }
                if (r[0] == "r" && r.size() == 6) rows.push_back({r[1], r[2], r[3], r[4] == "1", r[5] == "1"});
            }
        } else return false;
        return true;
    }

    // bare: the cover itself is on, so the card is only words and the lyrics keep to the side.
    void draw(const Screen& to, double now, double dt, bool bare) {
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
        if (menuF.v > 0 || codeF.v > 0 || tipF.v > 0 || detailF.v > 0 || menuOn || codeOn || tipOn || !details.empty() || (!bare && (cardOn || cardF.v > 0 || sungF.v > 0 || !lineNow.empty()))) focus(to);
        else focusing = -1;
        if (idleF.to(idleOn, dt, 2, 0.5)) drawIdle(now);
        if (!idle()) {
            drawSung(dt, bare);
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
        if (codeF.to(codeOn, dt)) drawCode();
        if (menuF.to(menuOn, dt, 0.18, 0.15)) drawMenu();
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
        if (!cardF.to(cardOn && !card.now.empty() && !card.now[0].empty(), dt, 0.45, 0.45) || card.now.size() < 3) return;
        fade = cardF.eased() * smooth(card.v);
        if (bare) { // only words: the cover is right there
            auto title = wrap(STRONG, 42, card.now[0], 430, 3), artist = wrap(TEXT, 29, card.now[1], 430, 2), third = wrap(TEXT, 23, card.now[2], 430, 2);
            double y = 1028 - title.size() * 48.0 - artist.size() * 36.0 - third.size() * 29.0 - 14;
            for (auto& s : title) text(STRONG, 42, s, 64, y, ivory, 0, 0.8), y += 48;
            y += 8;
            for (auto& s : artist) text(TEXT, 29, s, 64, y, accent, 0, 0.8), y += 36;
            y += 6;
            for (auto& s : third) text(TEXT, 23, s, 64, y, ivory, 0, 0.8), y += 29;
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

    double sheet = 0; // how wide the glass under the lyrics is
    void drawSung(double dt, bool bare) {
        sung.set({lineNow, lineNext});
        sung.step(dt);
        bool any = !(lineNow.empty() && lineNext.empty()) && !menuOn && !codeOn; // they step aside for the menu
        if (!sungF.to(any, dt, 0.6, 0.6) || sung.now.size() < 2) return;
        double all = sungF.eased(), come = smooth(sung.v);
        if (bare) {
            auto now = wrap(STRONG, 48, sung.now[0], 440, 5), next = wrap(TEXT, 32, sung.now[1], 440, 3);
            double y = 1020 - now.size() * 56.0 - next.size() * 39.0 - 18;
            fade = all * come;
            for (auto& s : now) text(STRONG, 48, s, 1852, y, accent, 1, 0.9), y += 56;
            y += 16;
            for (auto& s : next) text(TEXT, 32, s, 1852, y, with(ivory, 0.6), 1, 0.9), y += 39;
        } else {
            // On black glass, so that they can be read whatever is behind them. It grows and shrinks with the line.
            double size = 88, next = 60;
            for (; size > 48 && measure(STRONG, size, sung.now[0]) > 1690; size -= 4) {}
            for (; next > 40 && measure(TEXT, next, sung.now[1]) > 1690; next -= 4) {}
            const std::string one = cut(STRONG, size, sung.now[0], 1700), two = cut(TEXT, next, sung.now[1], 1700);
            const double wide = std::max({measure(STRONG, size, one), measure(TEXT, next, two), 300.0});
            sheet = sheet < 1 ? wide : sheet + (wide - sheet) * (1 - std::exp(-dt * 9));
            fade = all;
            glass(56, 56, sheet + 96, two.empty() ? 168 : 262, 16);
            fade = all * come;
            text(STRONG, size, one, 104, 82, accent, 0, 0.5);
            text(TEXT, next, two, 104, 204, with(ivory, 0.62), 0, 0.5);
        }
    }

    void drawMenu() {
        fade = menuF.eased();
        constexpr double X = 682, Y = 48, w = 1190, ROW = 82;
        constexpr size_t MOST = 7;
        double h = 120 + 26 + ROW * MOST + 24 + 70;
        Colour line{1, 1, 1, 0.1f};
        glass(X, Y, w, h, 22);
        text(STRONG, 50, "Settings", X + 36, Y + 28, ivory);
        text(TEXT, 25, cut(TEXT, 25, menuCaption, 640), X + w - 36, Y + 50, {0.72f, 0.737f, 0.698f}, 1);
        panel(X, Y + 118, w, 1.5, 0, line);
        panel(X + 302, Y + 120, 1.5, h - 190, 0, line);
        for (size_t i = 0; i < sections.size(); i++) {
            double y = Y + 145 + i * 88.0;
            if (i == section) panel(X + 18, y, 268, 76, 10, {1, 1, 1, inside ? 0.06f : 0.09f});
            if (i == section && !inside) panel(X + 18, y, 268, 76, 10, accent, 3);
            text(TEXT, 30, sections[i], X + 38, y + 20, i == section ? ivory : Colour{0.667f, 0.69f, 0.647f});
        }
        size_t here = 0, from = 0;
        for (size_t i = 0; i < rows.size(); i++) if (rows[i].here) here = i;
        if (rows.size() > MOST) from = std::min(rows.size() - MOST, here > MOST / 2 ? here - MOST / 2 : 0);
        for (size_t i = from; i < std::min(rows.size(), from + MOST); i++) {
            const Row& r = rows[i];
            double x = X + 326, y = Y + 146 + (i - from) * ROW, W_ = w - 350, right = x + W_ - 20;
            bool on = r.here && inside;
            panel(x, y, W_, 75, 10, {1, 1, 1, on ? 0.09f : 0.035f});
            if (on) panel(x, y, W_, 75, 10, accent, 3);
            text(TEXT, 27, cut(TEXT, 27, r.name, r.kind == "action" ? 720 : 380), x + 20, y + 21, ivory);
            Colour dim = on ? accent : Colour{0.565f, 0.596f, 0.545f};
            if (r.kind == "toggle") {
                panel(right - 57, y + 21, 57, 32, 16, r.on ? accent : Colour{1, 1, 1, 0.15f});
                panel(right - (r.on ? 28 : 53), y + 25, 24, 24, 12, r.on ? Colour{0.125f, 0.133f, 0.106f} : Colour{0.718f, 0.725f, 0.694f});
            } else if (r.kind == "action") text(TEXT, 32, "›", right, y + 16, dim, 1);
            else {
                text(TEXT, 32, "›", right, y + 16, dim, 1);
                std::string v = cut(TEXT, 27, r.value, 370);
                text(TEXT, 27, v, right - 28, y + 21, ivory, 1);
                text(TEXT, 32, "‹", right - 46 - measure(TEXT, 27, v), y + 16, dim, 1);
            }
        }
        if (rows.size() > MOST) { // there is more
            double all = ROW * MOST - 7, part = all * MOST / rows.size();
            panel(X + w - 14, Y + 146 + all * from / rows.size(), 5, part, 2.5, {1, 1, 1, 0.25f});
        }
        panel(X, Y + h - 70, w, 1.5, 0, line);
        text(TEXT, 24, footLeft, X + 36, Y + h - 50, {0.68f, 0.694f, 0.651f});
        text(TEXT, 24, footRight, X + w - 36, Y + h - 50, {0.68f, 0.694f, 0.651f}, 1);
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
