// A cover, and what it's made of: its relief, the order its parts are in by light and by colour, and where its light
// would spill. The same sums as living/cover.js and palette.js. No OpenGL in here, so it can be done on another thread.
#pragma once
#include "../vendor/stb_image.h"
#include "music.h"
#include <fstream>
#include <memory>
#include <numeric>
#include <random>
#include <string>

struct Cover {
    static constexpr int SEATS = 448, SMALL = 160, SPILL = 40;
    static constexpr double LANDED = 18 * BEAT; // by now every grain is in its seat
    struct Grain { uint16_t u, v; uint8_t ink[4], dice[4], land[4], look[4]; };

    int size = 0;
    std::vector<uint8_t> pixels;             // size x size, RGBA, top row first
    std::vector<Grain> grains;               // in no order, so that any number of them is a fair sample
    std::vector<uint8_t> landing, dust;      // per seat, bottom row first: when it's filled, by each of the four ways; and a die
    std::vector<float> relief;               // SMALL x SMALL, bottom row first, 0 .. 1.15
    std::vector<uint8_t> spill;              // SPILL x SPILL, RGBA
    float dark = 0, stops[15], wall[6];
    float accent[3], panel[3];               // for words, and what is behind them: readable whatever the cover does
    bool real = true;                        // false when there is no cover yet

    bool quiet = false; // the same cover again, only with its depth: nothing to announce
    struct Place { int16_t at[4]; uint8_t ink[4]; };
    std::vector<Place> object; // what is on it as a real thing, from native/object.py: a place for each grain, or nothing
    std::vector<float> depth; // SMALL x SMALL, bottom row first, if app.py has worked it out

    static std::unique_ptr<Cover> open(const std::string& path, const std::string& deep = "", const std::string& thing = "") {
        int w, h, n;
        uint8_t* raw = stbi_load(path.c_str(), &w, &h, &n, 4);
        if (!raw) return nullptr;
        std::vector<float> far;
        if (std::ifstream in(deep, std::ios::binary); !deep.empty() && in) {
            std::vector<uint8_t> b((std::istreambuf_iterator<char>(in)), {});
            if (b.size() == size_t(SMALL) * SMALL) {
                far.resize(b.size());
                for (int y = 0; y < SMALL; y++) for (int x = 0; x < SMALL; x++) far[size_t(SMALL - 1 - y) * SMALL + x] = b[size_t(y) * SMALL + x] / 255.f;
            }
        }
        auto c = make(raw, w, h, std::move(far));
        stbi_image_free(raw);
        c->build(thing);
        return c;
    }
    // Gives every grain a place on the object: the high ones high, and the left ones left, so that they go there together.
    void build(const std::string& path) {
        std::ifstream in(path, std::ios::binary);
        char mark[4];
        if (path.empty() || !in.read(mark, 4) || std::string(mark, 4) != "FSHP") return;
        std::vector<Place> places(1 << 17);
        if (!in.read(reinterpret_cast<char*>(places.data()), std::streamsize(places.size() * sizeof(Place)))) return;
        const size_t n = grains.size();
        while (places.size() < n) places.push_back(places[places.size() - (1 << 17)]);
        places.resize(n);
        std::vector<uint32_t> a(n), b(n);
        std::iota(a.begin(), a.end(), 0u), std::iota(b.begin(), b.end(), 0u);
        // Rows of equal numbers first, then along each row.
        auto line = [&](std::vector<uint32_t>& v, auto high, auto along) {
            constexpr size_t ROWS = 64;
            std::sort(v.begin(), v.end(), [&](uint32_t i, uint32_t j) { return high(i) < high(j); });
            for (size_t r = 0; r < ROWS; r++) std::sort(v.begin() + long(n * r / ROWS), v.begin() + long(n * (r + 1) / ROWS), [&](uint32_t i, uint32_t j) { return along(i) < along(j); });
        };
        line(a, [&](uint32_t i) { return grains[i].v; }, [&](uint32_t i) { return grains[i].u; });
        line(b, [&](uint32_t i) { return places[i].at[1]; }, [&](uint32_t i) { return places[i].at[0]; });
        object.resize(n);
        for (size_t i = 0; i < n; i++) object[a[i]] = places[b[i]];
    }
    // Until there is a real one: only a soft shape in our own colours. Never a made-up cover.
    static std::unique_ptr<Cover> blank() {
        constexpr int n = 256;
        std::vector<uint8_t> raw(n * n * 4, 255);
        for (int y = 0; y < n; y++)
            for (int x = 0; x < n; x++) {
                double d = std::hypot(x - n / 2, y - n / 2) / n, ring = 0.5 + 0.5 * std::cos(d * 60), k = smooth((0.5 - d) * 12);
                double from[3] = {20, 22, 20}, to[3] = {227, 160, 75};
                for (int i = 0; i < 3; i++) raw[(y * n + x) * 4 + i] = uint8_t(from[i] + (to[i] - from[i]) * k * (0.25 + 0.5 * ring));
            }
        auto c = make(raw.data(), n, n);
        c->real = false;
        return c;
    }

private:
    using Plane = std::vector<float>;

    // Shrink by averaging everything that falls in a pixel, or stretch smoothly.
    static std::vector<float> shrink(const uint8_t* src, int stride, int x0, int y0, int s, int n) {
        std::vector<float> out(size_t(n) * n * 3);
        double step = double(s) / n;
        for (int y = 0; y < n; y++)
            for (int x = 0; x < n; x++) {
                double a = x * step, b = y * step, a1 = a + std::max(step, 1.0), b1 = b + std::max(step, 1.0), sum[3] = {}, all = 0;
                if (step < 1) a = clamp((x + 0.5) * step - 0.5, 0, s - 1), b = clamp((y + 0.5) * step - 0.5, 0, s - 1), a1 = a + 1, b1 = b + 1;
                for (int j = int(b); j < b1 && j < s; j++)
                    for (int i = int(a); i < a1 && i < s; i++) {
                        double w = (std::min(a1, i + 1.0) - std::max(a, double(i))) * (std::min(b1, j + 1.0) - std::max(b, double(j)));
                        const uint8_t* p = src + (size_t(y0 + j) * stride + x0 + i) * 4;
                        for (int k = 0; k < 3; k++) sum[k] += p[k] * w;
                        all += w;
                    }
                for (int k = 0; k < 3; k++) out[(size_t(y) * n + x) * 3 + k] = float(sum[k] / all);
            }
        return out;
    }

    static std::unique_ptr<Cover> make(const uint8_t* raw, int w, int h, std::vector<float> far = {}) {
        auto c = std::make_unique<Cover>();
        c->depth = std::move(far);
        int s = std::min(w, h), x0 = (w - s) / 2, y0 = (h - s) / 2;
        c->size = s >= 1024 ? 1024 : 512;
        auto big = shrink(raw, w, x0, y0, s, c->size);
        c->pixels.resize(size_t(c->size) * c->size * 4, 255);
        for (size_t i = 0; i < size_t(c->size) * c->size; i++)
            for (int k = 0; k < 3; k++) c->pixels[i * 4 + k] = uint8_t(big[i * 3 + k] + 0.5f);
        const uint8_t* px = c->pixels.data();
        auto small = shrink(px, c->size, 0, 0, c->size, SMALL);
        Plane light, hue;
        c->study(small, light, hue);
        c->seat(shrink(px, c->size, 0, 0, c->size, SEATS), light, hue);
        c->colours(shrink(px, c->size, 0, 0, c->size, 64));
        c->room(shrink(px, c->size, 0, 0, c->size, 32));
        return c;
    }

    void study(const std::vector<float>& top, Plane& byLight, Plane& byHue) {
        constexpr int n = SMALL, N = n * n;
        std::vector<float> d(N * 3); // bottom row first
        for (int y = 0; y < n; y++) std::copy_n(&top[size_t(n - 1 - y) * n * 3], n * 3, &d[size_t(y) * n * 3]);
        Plane L(N), W(N);
        double mean = 0;
        for (int i = 0; i < N; i++) {
            float r = d[i * 3] / 255, g = d[i * 3 + 1] / 255, b = d[i * 3 + 2] / 255;
            L[i] = 0.3f * r + 0.6f * g + 0.1f * b;
            W[i] = r - b;
            mean += L[i] / N;
        }
        Plane soft = L;
        float G[15], sum = 0;
        for (int i = 0; i < 15; i++) sum += G[i] = std::exp(-float((i - 7) * (i - 7)) / 12.5f);
        for (int way = 0; way < 2; way++) {
            Plane o(N);
            for (int y = 0; y < n; y++)
                for (int x = 0; x < n; x++) {
                    float v = 0;
                    for (int k = -7; k < 8; k++) {
                        int p = std::abs((way ? y : x) + k), z = p >= n ? 2 * n - 1 - p : p;
                        v += G[k + 7] * soft[way ? z * n + x : y * n + z];
                    }
                    o[y * n + x] = v / sum;
                }
            soft = o;
        }
        Plane order = soft;
        std::sort(order.begin(), order.end());
        float lo = order[int(N * 0.02)], hi = order[int(N * 0.985)], gain = std::min(3.f, std::max(1.f, 0.85f / std::max(0.05f, hi - lo)));
        relief.resize(N);
        for (int i = 0; i < N; i++) relief[i] = std::min(1.15f, std::max(0.f, (soft[i] - lo * 0.6f) * gain));
        // Really near and far, when that's known; until then, bright is near.
        if (!depth.empty()) for (int i = 0; i < N; i++) relief[i] = 0.05f + depth[i] * 1.0f;
        auto rank = [&](auto value) {
            Plane v(N), o(N);
            std::vector<int> id(N);
            std::iota(id.begin(), id.end(), 0);
            for (int i = 0; i < N; i++) v[i] = value(i);
            std::stable_sort(id.begin(), id.end(), [&](int a, int b) { return v[a] < v[b]; });
            for (int k = 0; k < N; k++) o[id[k]] = float(k) / (N - 1);
            return o;
        };
        auto away = [&](int i) { return std::hypot(float(i % n) / n - 0.5f, float(i / n) / n - 0.5f); };
        byLight = rank([&](int i) { return std::round(L[i] * 24) - away(i); });
        byHue = rank([&](int i) { return std::round(W[i] * 18) + away(i) * 0.9f; });
        dark = float(smooth((0.3 - mean) / 0.17));

        // Light spills from the bright and the colourful onto whatever is near it.
        constexpr int k = SPILL, step = n / k;
        struct Lamp { int x, y; double c[3], w; };
        std::vector<Lamp> lamps;
        auto lin = [](double v) { return v < 0.04 ? v / 12.92 : std::pow((v + 0.055) / 1.055, 2.4); };
        for (int i = 0; i < k * k; i++) {
            Lamp l{i % k, i / k, {}, 0};
            for (int v = 0; v < step; v++)
                for (int u = 0; u < step; u++) {
                    const float* p = &d[(size_t(l.y * step + v) * n + l.x * step + u) * 3];
                    double r = p[0] / 255, g = p[1] / 255, b = p[2] / 255, mx = std::max({r, g, b}), w = mx * mx * (0.35 + 1.6 * (mx - std::min({r, g, b})));
                    l.c[0] += lin(r) * w, l.c[1] += lin(g) * w, l.c[2] += lin(b) * w, l.w += w;
                }
            if (l.w > 0.02) lamps.push_back(l);
        }
        spill.resize(k * k * 4);
        for (int i = 0; i < k * k; i++) {
            double c[3] = {}, close = 0;
            for (auto& e : lamps) {
                double q = (std::pow(i % k - e.x, 2) + std::pow(i / k - e.y, 2)) / (k * k), w = 1 / std::pow(q + 0.0006, 3);
                for (int z = 0; z < 3; z++) c[z] += e.c[z] * w;
                close = std::max(close, std::exp(-q * 22) * std::min(1.0, e.w));
            }
            double mx = std::max({c[0], c[1], c[2], 1e-6});
            for (int z = 0; z < 3; z++) spill[i * 4 + z] = uint8_t(255 * (lamps.empty() ? 0.6 : std::pow(c[z] / mx, 1.7)));
            spill[i * 4 + 3] = uint8_t(255 * close);
        }
    }

    // Give every grain its colour, its seat, and when it gets there in each of the four ways to build.
    void seat(const std::vector<float>& ink, const Plane& light, const Plane& hue) {
        constexpr int n = SEATS;
        std::mt19937 roll(20261229);
        std::uniform_int_distribution<int> die(0, 255);
        grains.resize(n * n);
        landing.resize(n * n * 4);
        dust.resize(n * n);
        for (int i = 0; i < n * n; i++) {
            Grain& g = grains[i];
            int x = i % n, y = i / n, at = (y * SMALL / n) * SMALL + x * SMALL / n;
            float u = (x + 0.5f) / n, v = (y + 0.5f) / n;
            g.u = uint16_t(u * 65535), g.v = uint16_t(v * 65535);
            for (int k = 0; k < 3; k++) g.ink[k] = uint8_t(ink[(size_t(n - 1 - y) * n + x) * 3 + k] + 0.5f);
            for (auto& d : g.dice) d = uint8_t(die(roll));
            g.ink[3] = uint8_t(die(roll));
            g.look[0] = uint8_t(relief[at] / 1.2f * 255);
            g.look[1] = uint8_t(light[at] * 255);
            g.look[2] = uint8_t(hue[at] * 255);
            float r = std::hypot(u - 0.5f, v - 0.5f) * 36 / 25.5f, dy = g.dice[1] / 255.f, late = die(roll) / 255.f;
            float ord[4] = {r * 0.85f + 0.15f * dy, v * 0.9f + 0.1f * dy, 0.03f + 0.89f * (1 - hue[at]) + 0.08f * dy, 0.03f + 0.87f * (1 - light[at]) + 0.1f * dy};
            for (int k = 0; k < 4; k++) { // always on a beat
                double t = (4 + std::floor(clamp(ord[k], 0, 0.999) * 14)) * BEAT + 0.1 * late;
                g.land[k] = landing[i * 4 + k] = uint8_t(std::round(t / LANDED * 255));
            }
            dust[i] = g.dice[1];
        }
        std::shuffle(grains.begin(), grains.end(), roll);
    }

    // Up to five distinct hues, weighted by how vivid they are: Liquid's inks.
    void colours(const std::vector<float>& d) {
        struct Bin { double weight = 0, sum[3] = {}, hue = 0; } bins[24];
        for (int i = 0; i < 24; i++) bins[i].hue = i * 15 + 7.5;
        for (size_t i = 0; i < d.size(); i += 3) {
            double r = d[i] / 255, g = d[i + 1] / 255, b = d[i + 2] / 255, mx = std::max({r, g, b}), range = mx - std::min({r, g, b});
            if (mx < 0.16 || range < 0.07) continue;
            double hue = (mx == r ? std::fmod((g - b) / range + 6, 6) : mx == g ? (b - r) / range + 2 : (r - g) / range + 4) * 60, w = range * range * mx;
            Bin& bin = bins[int(hue / 15) % 24];
            bin.weight += w;
            bin.sum[0] += r * w, bin.sum[1] += g * w, bin.sum[2] += b * w;
        }
        std::vector<Bin> ranked, picked;
        for (auto& b : bins) if (b.weight) ranked.push_back(b);
        std::stable_sort(ranked.begin(), ranked.end(), [](auto& a, auto& b) { return a.weight > b.weight; });
        auto apart = [](double a, double b) { return std::min(std::fabs(a - b), 360 - std::fabs(a - b)); };
        for (auto& b : ranked)
            if (picked.size() < 5 && b.weight > ranked[0].weight * 0.045 && std::all_of(picked.begin(), picked.end(), [&](auto& p) { return apart(p.hue, b.hue) >= 28; }))
                picked.push_back(b);
        auto lift = [](const Bin& b, double to) {
            double m = std::max({b.sum[0], b.sum[1], b.sum[2]});
            return std::array<double, 3>{b.sum[0] / m * to, b.sum[1] / m * to, b.sum[2] / m * to};
        };
        std::vector<std::array<double, 3>> list;
        if (picked.empty()) list = {{0.9, 0.88, 0.82}, {0.34, 0.34, 0.33}};
        else if (picked.size() == 1) list = {lift(picked[0], 0.95), lift(picked[0], 0.32)};
        else {
            if (picked.size() >= 4) std::stable_sort(picked.begin(), picked.end(), [](auto& a, auto& b) { return std::fmod(a.hue + 30, 360) < std::fmod(b.hue + 30, 360); });
            for (auto& b : picked) list.push_back(lift(b, 0.95));
        }
        // The same as readable() in palette.js.
        std::array<double, 3> text{0.9, 0.88, 0.82}, behind{0.34, 0.34, 0.33};
        if (!picked.empty()) {
            text = lift(ranked[0], 0.95);
            const Bin* other = nullptr;
            for (auto& b : picked) if (b.hue != ranked[0].hue && (!other || apart(b.hue, ranked[0].hue) > apart(other->hue, ranked[0].hue))) other = &b;
            behind = lift(other ? *other : ranked[0], other ? 0.55 : 0.32);
        }
        auto light = [](const std::array<double, 3>& c) { return 0.2126 * std::pow(c[0], 2.2) + 0.7152 * std::pow(c[1], 2.2) + 0.0722 * std::pow(c[2], 2.2); };
        const double white[3] = {1, 0.98, 0.94}, night[3] = {0.05, 0.05, 0.045};
        for (int i = 0; i < 12 && light(text) < 0.42; i++) for (int z = 0; z < 3; z++) text[z] += (white[z] - text[z]) * 0.12;
        for (int z = 0; z < 3; z++) behind[z] = night[z] + (behind[z] - night[z]) * 0.3;
        for (int i = 0; i < 12 && light(behind) > 0.035; i++) for (auto& v : behind) v *= 0.85;
        for (int z = 0; z < 3; z++) accent[z] = float(text[z]), panel[z] = float(behind[z]);
        for (int i = 0; i < 5; i++) {
            double x = i / 4.0 * (list.size() - 1);
            size_t j = size_t(x), k = std::min(j + 1, list.size() - 1);
            for (int z = 0; z < 3; z++) stops[i * 3 + z] = float(list[j][z] + (list[k][z] - list[j][z]) * (x - j));
        }
    }

    // The two strongest colours, for the room.
    void room(const std::vector<float>& d) {
        struct Bin { double w = 0, c[3] = {}; int k = 0; } b[12];
        for (int i = 0; i < 12; i++) b[i].k = i;
        for (size_t i = 0; i < d.size(); i += 3) {
            double r = d[i], g = d[i + 1], l = d[i + 2], m = std::max({r, g, l}), n = std::min({r, g, l});
            if (m - n < 14) continue;
            double h = (m == r ? std::fmod((g - l) / (m - n) + 6, 6) : m == g ? (l - r) / (m - n) + 2 : (r - g) / (m - n) + 4) * 2, w = (m - n) * (m - n) * m / 1e6;
            Bin& j = b[int(h) % 12];
            j.w += w, j.c[0] += r * w, j.c[1] += g * w, j.c[2] += l * w;
        }
        std::stable_sort(b, b + 12, [](auto& p, auto& q) { return p.w > q.w; });
        const float ours[6] = {0.74f, 0.25f, 0.045f, 0.05f, 0.27f, 0.46f};
        std::copy(ours, ours + 6, wall);
        if (!b[0].w) return;
        const Bin* two = &b[0];
        for (auto& v : b) if (v.w && std::min(std::abs(v.k - b[0].k), 12 - std::abs(v.k - b[0].k)) > 2) { two = &v; break; }
        for (int i = 0; i < 2; i++) {
            const double* c = (i ? *two : b[0]).c;
            double m = std::max({c[0], c[1], c[2]}), lo = std::min({c[0], c[1], c[2]}) * 0.75;
            for (int z = 0; z < 3; z++) wall[i * 3 + z] = float(std::pow(std::max(0.0, (c[z] - lo) / (m - lo)) * 0.92, 2.2));
        }
    }
};
