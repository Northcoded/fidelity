// How late is the picture? A TV takes its time to show one, and nobody knows how long. So it asks you to clap along with a ring
// that closes: you clap when you see it, and the microphone hears that. What's in between is everything that's late, together.
#pragma once
#include <algorithm>
#include <cmath>
#include <vector>

class Claps {
    static constexpr int PART = 96, RATE = 48000; // two thousandths of a second
    double began = 0, usual = 1e-7, sum = 0, before = 0, last = 0;
    int fill = 0;
    std::vector<double> late;

public:
    static constexpr double EVERY = 0.75;
    static constexpr int ENOUGH = 12;
    bool on = false, failed = false;
    double delay = 0, spread = 1; // seconds

    void begin(double now) { *this = Claps(), on = true, began = last = now; }
    void stop() { on = false; }
    double start() const { return began; }
    int count() const { return std::max(0, std::min(ENOUGH, int(late.size()) - 2)); }
    double phase(double now) const { return std::fmod((now - began) / EVERY, 1.0); } // the ring is closed at 0

    void push(const float* s, size_t n, double end) {
        if (!on) return;
        for (size_t i = 0; i < n; i++) {
            const double v = s[i] - before; // a clap is mostly high, a bump on the table isn't
            before = s[i], sum += v * v;
            if (++fill < PART) continue;
            const double loud = sum / PART, at = end - double(n - i + PART) / RATE;
            if (loud > 40 * usual && loud > 1e-6 && at - last > 0.35 && at - began > 1) last = at, clapped(at);
            usual += (std::min(loud, usual * 20) - usual) * (loud > usual ? 0.004 : 0.02);
            fill = 0, sum = 0;
        }
        if (end - began > 75) on = false, failed = true;
    }

private:
    void clapped(double at) {
        double d = std::fmod(at - began + 0.15, EVERY) - 0.15; // nobody is more than half a second late
        late.push_back(d);
        if (late.size() < 2 + ENOUGH) return; // the first two are for getting into it
        std::vector<double> v(late.end() - ENOUGH, late.end()), off;
        std::sort(v.begin(), v.end());
        const double m = (v[ENOUGH / 2 - 1] + v[ENOUGH / 2]) / 2;
        for (double x : v) off.push_back(std::fabs(x - m));
        std::sort(off.begin(), off.end());
        delay = m, spread = off[ENOUGH * 2 / 3];
        if (spread < 0.045) on = false;
        else if (late.size() > 40) on = false, failed = true;
    }
};
