// Songs it has heard before, known by themselves: no internet, and within a few seconds. While a record plays that was named for
// sure, it remembers where the loudest notes are and how they follow each other. That's numbers, about a hundred a second in the first minute and half
// as many after it, and nobody can
// make sound of them again. When the same pairs of notes come by in the same order, it's that song, and it's at that place.
// After Wang, "An industrial-strength audio search algorithm" (2003). tests/recall.py checks it.
#pragma once
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <deque>
#include <filesystem>
#include <fstream>
#include <future>
#include <map>
#include <string>
#include <vector>

class Recall {
public:
    struct Print { uint32_t pair; uint16_t at, song; }; // two notes and the time between them; when, in steps; and in which song
    struct Known { int song = -1; double began = 0; int score = 0, next = 0; std::vector<double> places; }; // places: some songs repeat themselves exactly, and then it could have begun at any of these. // next: how well the runner-up did

private:
    static constexpr int DOWN = 4, N = 2048, H = 256, TAPS = 64, TOP = 700, ROUND = 5, WIDE = 11; // 12 kHz; notes up to 4 kHz
    static constexpr double STEPS = 12000.0 / H; // a second
    static constexpr double WINDOW = 8;
    struct Peak { long frame; int note; };
    struct Heard { double when; uint32_t pair; int rank; };
    struct Shelf { std::vector<Print> all, fresh; std::vector<std::string> names; std::vector<std::vector<bool>> covered; }; // sorted by pair; what came since it started; and for each song, which seconds of it are known
    struct Vote { double when, began; };
    float taps[TAPS], past[TAPS] = {}, win[N], buf[N] = {}, cs[N / 2], sn[N / 2], re[N], im[N];
    int at = 0, phase = 0, fill = 0;
    long frames = 0;
    double end = 0; // when the last of the sound was heard
    std::deque<std::vector<float>> near_;
    std::deque<Peak> peaks;
    std::deque<double> times;               // of the frames in near_
    std::map<long, double> when;            // of the frames that peaks are in
    std::deque<Heard> lately;               // the last quarter of an hour, to learn from
    Shelf shelf;
    std::future<Shelf> loading;
    std::map<int, std::deque<Vote>> votes;
    std::filesystem::path folder;

public:
    const std::string& name(const Known& k) const { static const std::string none; return k.song < 0 ? none : shelf.names[size_t(k.song)]; }
    Recall() {
        double sum = 0;
        for (int i = 0; i < TAPS; i++) {
            double x = i - (TAPS - 1) / 2.0, w = 0.54 - 0.46 * std::cos(2 * M_PI * i / (TAPS - 1));
            taps[i] = float(std::sin(M_PI * 0.2167 * x) / (M_PI * x) * w), sum += taps[i];
        }
        for (auto& t : taps) t = float(t / sum);
        for (int i = 0; i < N; i++) win[i] = float(0.5 - 0.5 * std::cos(2 * M_PI * i / (N - 1)));
        for (int i = 0; i < N / 2; i++) cs[i] = float(std::cos(2 * M_PI * i / N)), sn[i] = float(-std::sin(2 * M_PI * i / N));
    }

    // What was learned before: a file for each song, name.prints. Hundreds of them take a while, so that's done on the side.
    void open(const std::string& where) {
        folder = where, votes.clear(), shelf = {};
        loading = std::async(std::launch::async, [where] {
            Shelf s;
            std::error_code problem;
            std::filesystem::create_directories(where, problem);
            for (auto& f : std::filesystem::directory_iterator(where, problem)) {
                if (f.path().extension() != ".prints") continue;
                std::ifstream in(f.path(), std::ios::binary);
                const int song = number(s, f.path().stem().string());
                uint32_t two[2];
                while (in.read(reinterpret_cast<char*>(two), sizeof two)) note(s, s.all, {two[0], uint16_t(two[1]), uint16_t(song)});
            }
            std::sort(s.all.begin(), s.all.end(), before);
            return s;
        });
    }
    bool ready(bool wait = false) {
        if (loading.valid() && (wait || loading.wait_for(std::chrono::seconds(0)) == std::future_status::ready)) shelf = loading.get();
        return !folder.empty() && !loading.valid();
    }
    void close() { if (ready(true)) folder.clear(), shelf = {}, votes.clear(); }
    void forget(const std::string& name) {
        if (!ready(true)) return;
        std::error_code problem;
        std::filesystem::remove(folder / (name + ".prints"), problem);
        for (size_t i = 0; i < shelf.names.size(); i++)
            if (shelf.names[i] == name) {
                for (auto* v : {&shelf.all, &shelf.fresh}) v->erase(std::remove_if(v->begin(), v->end(), [&](const Print& p) { return p.song == i; }), v->end());
                shelf.covered[i].clear(), votes.erase(int(i));
            }
    }
    // What was heard between those two moments is this song, that began then. Only what wasn't known of it yet is kept.
    int learn(const std::string& name, double began, double from, double to) {
        if (!ready()) return 0;
        const int song = number(shelf, name);
        const auto had = shelf.covered[size_t(song)];
        std::vector<Print> fresh;
        for (auto& h : lately) {
            const double t = h.when - began;
            if (h.when < from || h.when > to || t < 0 || t * STEPS > 65535 || (t > 60 && h.rank > 1)) continue;
            if (size_t(t) < had.size() && had[size_t(t)]) continue;
            fresh.push_back({h.pair, uint16_t(t * STEPS + 0.5), uint16_t(song)});
        }
        if (fresh.empty()) return 0;
        std::ofstream out(folder / (name + ".prints"), std::ios::binary | std::ios::app);
        for (auto& p : fresh) {
            const uint32_t two[2] = {p.pair, p.at};
            out.write(reinterpret_cast<const char*>(two), sizeof two);
            note(shelf, shelf.fresh, p);
        }
        std::sort(shelf.fresh.begin(), shelf.fresh.end(), before);
        return int(fresh.size());
    }

    // Another song may begin: what was heard before says nothing about it.
    void afresh() { votes.clear(), peaks.clear(); }

    void push(const float* s, size_t n, double now) { // 48 kHz, and when the last of it was heard
        const double guess = end + double(n) / 48000;
        const double began = (std::fabs(now - guess) > 0.15 ? now : guess + (now - guess) * 0.02) - double(n) / 48000;
        end = began + double(n) / 48000;
        for (size_t i = 0; i < n; i++) {
            past[at] = s[i], at = (at + 1) % TAPS;
            if (++phase < DOWN) continue;
            phase = 0;
            float v = 0;
            for (int k = 0; k < TAPS; k++) v += taps[k] * past[(at + k) % TAPS];
            buf[N - H + fill] = v;
            if (++fill == H) fill = 0, frame(began + double(i) / 48000), std::copy(buf + H, buf + N, buf);
        }
    }

    // The best guess right now, sure or not. sure() says whether it's good enough.
    Known best() {
        Known found;
        const double old = end - WINDOW;
        for (auto i = votes.begin(); i != votes.end();) {
            auto& v = i->second;
            while (!v.empty() && v.front().when < old) v.pop_front();
            if (v.empty()) { i = votes.erase(i); continue; }
            if (int(v.size()) > found.next) {
                // In the right place, they all say the same about when the song began.
                std::vector<double> b;
                for (auto& x : v) b.push_back(x.began);
                std::sort(b.begin(), b.end());
                int most = 0;
                size_t from = 0, start = 0;
                for (size_t to = 0; to < b.size(); to++) {
                    while (b[to] - b[from] > 0.11) from++;
                    if (int(to - from + 1) > most) most = int(to - from + 1), start = from;
                }
                const double began = b[start + size_t(most / 2)];
                int just = 0; // and it still goes on
                for (auto& x : v) just += x.when > end - 2.5 && std::fabs(x.began - began) < 0.09;
                if (just < 3) most = std::min(most, just);
                if (most > found.score) {
                    found = {i->first, began, most, found.score, {}};
                    for (size_t from = 0, to = 0; to < b.size(); to++) {
                        while (b[to] - b[from] > 0.11) from++;
                        if (int(to - from + 1) < 0.7 * most) continue;
                        const double here = b[(from + to) / 2];
                        if (found.places.empty() || here - found.places.back() > 0.3) found.places.push_back(here);
                    }
                }
                else found.next = std::max(found.next, most);
            }
            ++i;
        }
        return found;
    }
    // Two that both do very well are the same recording, on two albums: then either is right.
    static bool sure(const Known& k) { return k.score >= 13 && (k.score >= 2.2 * k.next || k.next >= 30); }

private:
    static bool before(const Print& a, const Print& b) { return a.pair < b.pair; }
    static int number(Shelf& s, const std::string& name) {
        for (size_t i = 0; i < s.names.size(); i++) if (s.names[i] == name) return int(i);
        s.names.push_back(name), s.covered.emplace_back();
        return int(s.names.size() - 1);
    }
    static void note(Shelf& s, std::vector<Print>& where, const Print& p) {
        where.push_back(p);
        auto& c = s.covered[p.song];
        const size_t second = size_t(p.at / STEPS);
        if (c.size() <= second) c.resize(second + 1);
        c[second] = true;
    }
    void frame(double now) {
        for (int i = 0, j = 0; i < N; i++) {
            re[j] = buf[i] * win[i], im[j] = 0;
            int bit = N >> 1;
            for (; j & bit; bit >>= 1) j ^= bit;
            j ^= bit;
        }
        for (int z = 2; z <= N; z <<= 1)
            for (int i = 0; i < N; i += z)
                for (int k = 0, h = z / 2, step = N / z; k < h; k++) {
                    float c = cs[k * step], d = sn[k * step], xr = re[i + k + h] * c - im[i + k + h] * d, xi = re[i + k + h] * d + im[i + k + h] * c;
                    re[i + k + h] = re[i + k] - xr, im[i + k + h] = im[i + k] - xi, re[i + k] += xr, im[i + k] += xi;
                }
        std::vector<float> mag(TOP);
        for (int i = 0; i < TOP; i++) mag[size_t(i)] = std::sqrt(re[i] * re[i] + im[i] * im[i]);
        near_.push_back(std::move(mag)), times.push_back(now - N / 2 / 12000.0);
        frames++;
        if (near_.size() < 2 * ROUND + 1) return;
        if (near_.size() > 2 * ROUND + 1) near_.pop_front(), times.pop_front();
        const auto& m = near_[ROUND];
        float usual = 1e-6f;
        for (int i = 34; i < TOP; i++) usual += m[size_t(i)] / (TOP - 34);
        std::vector<std::pair<float, int>> found;
        for (int i = 34; i < TOP - WIDE; i++) { // from 200 Hz: lower is mostly rumble
            const float v = m[size_t(i)];
            if (v < usual * 2.2f) continue;
            bool top = true;
            for (int f = 0; top && f < 2 * ROUND + 1; f++)
                for (int k = -WIDE; top && k <= WIDE; k++)
                    if ((f != ROUND || k) && near_[size_t(f)][size_t(i + k)] > v) top = false;
            if (top) found.push_back({v / usual, i});
        }
        std::sort(found.rbegin(), found.rend());
        if (found.size() > 3) found.resize(3);
        const long here = frames - 1 - ROUND;
        when[here] = times[ROUND];
        for (auto& [_, note] : found) {
            int pairs = 0;
            for (auto p = peaks.rbegin(); p != peaks.rend() && pairs < 4; ++p) {
                const long apart = here - p->frame;
                if (apart > 63) break;
                if (apart < 4 || std::abs(note - p->note) > 126) continue;
                pair(pairs++, uint32_t(p->note >> 1) << 13 | uint32_t((note - p->note + 128) >> 1) << 6 | uint32_t(apart), when[p->frame]);
            }
        }
        for (auto& [_, note] : found) peaks.push_back({here, note});
        while (!peaks.empty() && peaks.front().frame < here - 64) peaks.pop_front();
        when.erase(when.begin(), when.lower_bound(here - 70));
    }
    void pair(int rank, uint32_t key, double t) {
        lately.push_back({t, key, rank});
        while (lately.front().when < t - 900) lately.pop_front();
        for (auto* v : {&shelf.all, &shelf.fresh}) {
            auto [a, b] = std::equal_range(v->begin(), v->end(), Print{key, 0, 0}, before);
            if (b - a > 400) continue; // that says nothing
            for (; a != b; ++a) votes[a->song].push_back({t, t - a->at / STEPS});
        }
    }
};
