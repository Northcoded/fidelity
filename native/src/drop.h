// The bass goes missing while the music carries on, and then it comes back: a drop. After signals.js in Pulsr, by 1337raspberry
// (MIT licence), made to suit a microphone in a room with a record player.
#pragma once
#include <algorithm>
#include <array>
#include <cmath>
#include <cstddef>

class Drop {
    static constexpr double FLOOR = 1e-10, SLOT = 0.25, GAP = 8, HEARD = 6;
    struct Pass { // two poles, high or low
        double b0, b1, b2, a1, a2, x = 0, y = 0;
        Pass(double hz, double rate, bool high) {
            double w = 2 * M_PI * hz / rate, s = std::sin(w) / (2 * 0.707), c = std::cos(w), a0 = 1 + s, k = high ? 1 + c : 1 - c;
            b0 = b2 = k / 2 / a0, b1 = (high ? -k : k) / a0, a1 = -2 * c / a0, a2 = (1 - s) / a0;
        }
        double operator()(double v) {
            double o = b0 * v + x;
            x = b1 * v - a1 * o + y, y = b2 * v - a2 * o;
            return std::fabs(x) + std::fabs(y) < 1e-30 ? x = y = 0, o : o;
        }
    };
    // From 45 Hz, so that a record's rumble isn't taken for bass.
    Pass rumble, lows, rest;
    std::array<double, 16> slots{};
    int slot = 0;
    double slotFor = 0, bass = 0, busy = 0, usual = 0, heard = 0, since = 99, waited = 0, missingFor = 0, full = -99;
    static double db(double power) { return 10 * std::log10(std::max(power, FLOOR)); }
    static double ramp(double a, double b, double x) { x = std::max(0.0, std::min(1.0, (x - a) / (b - a))); return x * x * (3 - 2 * x); }
    static double share(double dt, double seconds) { return 1 - std::exp(-dt / seconds); }

public:
    double coming = 0; // how near one seems, 0 to 1: a guess, and now and then a wrong one
    double fall = 0;   // 1 as it lands, and gone after a second or two
    bool landed = false;
    explicit Drop(double hz) : rumble(45, hz, true), lows(150, hz, false), rest(200, hz, true) {}

    void hear(const float* s, size_t n, double hz, bool music, bool calm) {
        landed = false;
        if (!n) return;
        const double dt = double(n) / hz;
        double low = 0, high = 0;
        for (size_t i = 0; i < n; i++) {
            double l = lows(rumble(s[i])), h = rest(s[i]);
            low += l * l, high += h * h;
        }
        low /= double(n), high /= double(n);
        bass += (low - bass) * share(dt, 0.08);
        busy += (high - busy) * share(dt, 0.6);
        fall *= std::exp(-dt / 1.2);
        since = std::min(99.0, since + dt);
        if (!music) { // between songs there is nothing to wait for
            heard = waited = missingFor = 0, full = -99, slots.fill(0);
            coming *= std::exp(-dt / 0.3);
            return;
        }
        if (heard == 0) usual = db(busy);
        heard += dt;
        usual += (db(busy) - usual) * share(dt, heard < 10 ? 2.0 : 14.0);
        if ((slotFor += dt) >= SLOT) slotFor = std::fmod(slotFor, SLOT), slot = (slot + 1) % int(slots.size()), slots[size_t(slot)] = 0;
        auto ago = [&](int i) -> double& { return slots[size_t((slot - i + int(slots.size())) % int(slots.size()))]; };
        ago(0) = std::max(ago(0), bass);

        double before = FLOOR, recent = FLOOR;
        for (int i = 2; i < int(slots.size()); i++) before = std::max(before, ago(i));
        for (int i = 0; i < 3; i++) recent = std::max(recent, ago(i));
        // It has to have been waited for, too: a loud note alone isn't one.
        if (waited > 2 && db(bass) - db(before) > 4 && db(bass) > full - 5 && heard > HEARD && since > GAP) {
            if (!calm) landed = true, fall = 1;
            since = waited = missingFor = 0;
        }
        const double now = db(recent);
        full = std::max(full - 0.12 * dt, now);
        const double missing = ramp(4, 9, full - now);
        missingFor = missing > 0 ? missingFor + dt : 0;
        waited = std::max(0.0, std::min(4.0, waited + (missing > 0.3 ? dt : -3 * dt)));
        // A quiet part isn't a build-up: the rest has to go on about as loud as it was. Nor is one that never ends.
        const double near_ = calm ? 0 : missing * ramp(0.8, 4, waited) * (1 - ramp(20, 30, missingFor)) * ramp(-7, -3, db(busy) - usual) * ramp(3, HEARD, heard);
        coming += (near_ - coming) * share(dt, near_ > coming ? 0.7 : 0.25);
    }
};
