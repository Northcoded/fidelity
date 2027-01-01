// What the picture needs to know about the music, worked out the way Living Cover does it on the web:
// app/js/scenes/heavy/living/engine.js and rise.js.
#pragma once
#include "drop.h"
#include "listener.h"
#include "parts.h"
#include <array>
#include <vector>

constexpr double BEAT = 60.0 / 96, BAR = BEAT * 4; // everything is timed at 96 beats a minute, and the clock runs to suit

inline double clamp(double x, double a = 0, double b = 1) { return std::max(a, std::min(b, x)); }
inline double smooth(double x) { x = clamp(x); return x * x * (3 - 2 * x); }
inline double between(double x, double a, double b) { return smooth((x - a) / (b - a)); }
inline double near(double dt, double speed) { return 1 - std::exp(-dt * speed); }

// The shape of a song: does this part hold back, or open up?
struct Rise {
    double lift = 0.5, surge = 0;
    void hear(const Listener& l, double dt) {
        if (!l.heard() || !std::isfinite(l.db)) known = 0, heard = false;
        else {
            if (!heard) loud = usual = l.db, heard = true;
            known += dt;
            loud += (l.db - loud) * near(dt, 1 / 2.0);
            usual += (loud - usual) * near(dt, 1 / (known < 10 ? 3.0 : 28.0));
        }
        double to = heard ? clamp(0.5 + (loud - usual) / 7 + (l.energy - 0.75) * 0.6) : 0.35;
        lift += (to - lift) * near(dt, 1 / 1.4);
        before += (lift - before) * near(dt, 1 / 5.0);
        surge *= std::exp(-dt / 0.9);
        rest += dt;
        if (known > 14 && rest > 12 && std::fabs(lift - before) > 0.17) {
            if (lift > before) surge = 1;
            rest = 0;
        }
    }
private:
    double loud = 0, usual = 0, before = 0.5, known = 0, rest = 12;
    bool heard = false;
};

struct Music {
    static constexpr int PAST = 256;
    double kick = 0, bass = 0, voice = 0, keys = 0, clock = 0, motion = 20, punch = 0, dt = 0;
    std::array<uint8_t, PAST> wave{}; // the drums of the last seconds, with the corners taken off
    Rise song;
    Drop drop{48000};                 // is the bass gone, and did it just come back?
    bool chill = false;               // no tension and no drops
    Parts parts{48000};               // drums, bass and melody, as main.cpp last heard them
    double kickHit = 0, snareHit = 0; // struck since the last picture
    bool gentle = false; // about half the speed, and no jumping on the beat

    void listen(const std::vector<float>& sound, const Listener& l) {
        drop.hear(sound.data(), sound.size(), 48000, l.heard(), chill);
        if (drop.landed) song.surge = 1;
    }
    double lead = 0; // how late the TV is, in seconds: what can be known in advance is shown that much sooner
    // real is the time since the last picture. Leaves the time in our own beats in dt.
    void hear(const Listener& l, double real) {
        dt = std::min(0.05, real) * tempo(l) * (gentle ? 0.45 : 1);
        // Between two songs the picture breathes out, and the next one wakes it.
        const bool on = l.heard();
        if (on && hush > 0.5 && been) song.surge = std::max(song.surge, 0.6);
        been = been || on, playing = on;
        hush += ((on || !been ? 0 : 1) - hush) * near(real, on ? 3 : 0.6);
        dt *= 1 - 0.75 * hush;
        Envelope e = l.env(0);
        e.kick = told = ahead(l, e.kick, real);
        song.hear(l, real);
        double all = 0.45 + 0.85 * song.lift;
        voiceAt += (e.horn - voiceAt) * near(real, 0.12);
        kick = clamp(drum(e.kick) * all + song.surge * 0.5);
        voice += (clamp((e.horn - voiceAt * 0.72) * 2.1) - voice) * near(real, 9);
        keys = e.pad * 0.6;
        double low = std::max(parts.bass * 0.9 * l.active * l.open, e.kick * 0.5);
        bass += (low - bass) * near(real, low > bass ? 16 : 3.5);
        kickHit = parts.kickHit * l.active * l.open, snareHit = parts.snareHit * l.active * l.open;
        std::array<float, PAST> lane;
        for (int i = 0; i < PAST; i++) {
            Envelope p = l.env(i * 0.0136);
            lane[i] = float(255 * clamp(std::max(drum(p.kick), between(p.hat, 0.45, 1) * 0.35) * all));
        }
        even(lane);
        if (gentle) {
            kick *= 0.3;
            for (auto& w : wave) w = uint8_t(w * 0.5);
        }
        clock += dt;
        double phase = gentle || l.phase() < 0 ? -1 : std::fmod(l.phase() + lead * l.hz / l.period, 1); // lean towards the record's own beat, never jump
        if (phase >= 0) {
            double off = std::fmod(std::fmod(clock / BEAT - phase, 1) + 1.5, 1) - 0.5;
            clock = std::max(0.0, clock - off * BEAT * near(real, 1.5));
        }
        motion += dt * (0.62 + 0.72 * song.lift);
        punch += ((kick > 0.8 ? 1 : 0) - punch) * near(dt, kick > 0.8 ? 30 : 5);
    }

    bool playing = true;
    double hush = 0; // 1 when it has been quiet for a while
    double told = 0, trust = 0; // the drum as it is shown; and how well the next drum can be told
private:
    bool been = false;
    // Two beats of drums, as they usually go. If that has been right lately, the TV can be told a drum before it's struck.
    std::array<double, 64> usual{};
    double was = -1, wrong = 1, behind = 0;
    bool odd = false;
    double ahead(const Listener& l, double kick, double real) {
        const double p = l.phase();
        if (lead < 0.02 || p < 0 || !l.heard()) return wrong = 1, behind = 0, was = -1, trust = 0, kick;
        if (was >= 0 && std::fabs(p - was) > 0.6) odd = !odd; // the next beat, or back to the last one
        was = p;
        auto bin = [&](double beat) { return size_t(std::fmod(beat, 2) * 32) % 64; };
        double& now = usual[bin(p + odd)];
        wrong += (std::fabs(now - kick) - wrong) * near(real, 0.5);
        now += (kick - now) * near(real, 9);
        behind += (std::fabs(l.env(lead).kick - kick) - behind) * near(real, 0.5);
        trust = clamp((behind - wrong) / (0.3 * behind + 0.01)); // only if that's closer than being late
        const double next = usual[bin(p + odd + lead * l.hz / l.period)];
        return kick + (next - kick) * trust;
    }
    double voiceAt = 0.4;
    static double drum(double k) { return between(k, 0.42, 0.95); }
    static double tempo(const Listener& l) {
        double bpm = l.bpm ? l.bpm : 96;
        while (bpm >= 144) bpm /= 2;
        while (bpm < 72) bpm *= 2;
        return bpm / 96;
    }
    void even(std::array<float, PAST>& lane) {
        constexpr int R = 7;
        for (int pass = 0; pass < 3; pass++) {
            auto from = lane;
            float sum = 0;
            for (int k = -R; k <= R; k++) sum += from[std::clamp(k, 0, PAST - 1)];
            for (int i = 0; i < PAST; i++) {
                lane[i] = sum / (2 * R + 1);
                sum += from[std::min(PAST - 1, i + R + 1)] - from[std::max(0, i - R)];
            }
        }
        for (int i = 0; i < PAST; i++) wave[i] = uint8_t(std::min(255.f, lane[i] * 1.35f));
    }
};
