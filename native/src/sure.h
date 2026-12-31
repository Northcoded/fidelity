// Is that music? Something being loud enough isn't: people talk, doors close, and the vacuum cleaner is on. Music holds its notes,
// begins new ones all the time, keeps a beat, and leaves few gaps. Talk slides about and stops for breath.
// What counts how much was worked out from 174 recordings of music, talk and noises at home, made to sound like a microphone in a
// living room. On ones it hadn't seen, it was sure of 21 in 23 pieces of music, mostly after 2.4 seconds, and wrongly sure of
// 2 in 28 of people talking. tests/sure.py checks it with made-up sounds.
#pragma once
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <deque>
#include <vector>

class Sure {
    static constexpr int DOWN = 4, N = 2048, H = 512, TAPS = 64; // 12 kHz is plenty
    static constexpr double RATE = 12000, HZ = RATE / H;
    struct Track { double note; int age; double part; };
    struct Frame { double db, steady, born, change; };
    float taps[TAPS], past[TAPS] = {}, win[N], buf[N] = {}, cs[N / 2], sn[N / 2];
    int at = 0, phase = 0, fill = 0;
    uint32_t dice = 1;
    std::vector<double> mag = std::vector<double>(N / 2 + 1), before = std::vector<double>(N / 2 + 1), sum = std::vector<double>(N / 2 + 2);
    std::vector<Track> tracks;
    std::deque<Frame> frames; // three seconds
    double usual = 0;
    long seen = 0;
    float re[N], im[N];

public:
    double score = 0, evidence = 0, doubt = 0, mean = -3; // the last three seconds; what adds up to being sure; and to not being so any more
    bool music = false;

    Sure() {
        double all = 0;
        for (int i = 0; i < TAPS; i++) {
            double x = i - (TAPS - 1) / 2.0, w = 0.54 - 0.46 * std::cos(2 * M_PI * i / (TAPS - 1)), f = 2 * 5200.0 / 48000;
            taps[i] = float(std::sin(M_PI * f * x) / (M_PI * x) * w), all += taps[i];
        }
        for (auto& t : taps) t = float(t / all);
        for (int i = 0; i < N; i++) win[i] = float(0.5 - 0.5 * std::cos(2 * M_PI * i / (N - 1)));
        for (int i = 0; i < N / 2; i++) cs[i] = float(std::cos(2 * M_PI * i / N)), sn[i] = float(-std::sin(2 * M_PI * i / N));
    }
    // From the start: there was silence.
    void forget() { frames.clear(), tracks.clear(), evidence = score = 0, mean = -3, music = false, seen = 0, usual = 0, fill = 0; }
    // Someone who knows says so: it was recognised.
    void told() { music = true, doubt = 8, evidence = 4; }
    // Not sure, but it might be. Worth asking someone who knows.
    bool perhaps() const { return !music && seen > 8 * HZ && mean > -1.5; }

    void push(const float* s, size_t n) { // 48 kHz
        for (size_t i = 0; i < n; i++) {
            past[at] = s[i], at = (at + 1) % TAPS;
            if (++phase < DOWN) continue;
            phase = 0;
            float v = 0;
            for (int k = 0; k < TAPS; k++) v += taps[k] * past[(at + k) % TAPS];
            dice = dice * 1664525u + 1013904223u; // a whisper of noise, so that digital silence has no notes in it
            buf[N - H + fill] = v + float(int32_t(dice)) / 2147483648.f * 1.7e-5f;
            if (++fill == H) fill = 0, frame(), std::copy(buf + H, buf + N, buf);
        }
    }

private:
    void spectrum() {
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
        for (int i = 0; i <= N / 2; i++) mag[size_t(i)] = std::hypot(double(re[i % N]), double(im[i % N]));
    }
    void frame() {
        spectrum();
        const int lo = int(110.0 * N / RATE), hi = int(3200.0 * N / RATE);
        for (size_t i = 0; i < mag.size(); i++) sum[i + 1] = sum[i] + mag[i] * mag[i];
        const double all = sum[size_t(hi)] - sum[size_t(lo)] + 1e-9;
        std::vector<Track> next;
        double steady = 0, born = 0;
        for (int q = lo; q < hi; q++) {
            const double p = mag[size_t(q)] * mag[size_t(q)];
            if (p < all * 0.004 || mag[size_t(q)] <= mag[size_t(q - 1)] || mag[size_t(q)] < mag[size_t(q + 1)]) continue;
            const int a = std::max(q - 24, 0), b = std::min(q + 25, N / 2 + 1);
            if (p <= 5 * (sum[size_t(b)] - sum[size_t(a)]) / (b - a)) continue;
            const double l = std::log(mag[size_t(q - 1)] + 1e-9), m = std::log(mag[size_t(q)] + 1e-9), r = std::log(mag[size_t(q + 1)] + 1e-9);
            const double note = std::log2(q + (l - r) / (2 * (l - 2 * m + r) + 1e-9)) * 12, part = (sum[size_t(q + 2)] - sum[size_t(q - 1)]) / all;
            const Track* same = nullptr;
            for (auto& t : tracks) if (!same || std::fabs(t.note - note) < std::fabs(same->note - note)) same = &t;
            Track t = same && std::fabs(same->note - note) < 0.22 ? Track{same->note * 0.6 + note * 0.4, same->age + 1, part} : Track{note, 1, part};
            if (t.age >= 6) steady += t.part; // held for a quarter of a second
            if (t.age == 6) born++;
            next.push_back(t);
        }
        tracks = std::move(next);
        double level = 0, change = 0, power = 0;
        for (int i = 4; i < 900; i++) level += mag[size_t(i)] / 896;
        usual = seen ? usual + (level - usual) * 0.03 : level;
        for (size_t i = 4; i < 900; i++) {
            double l = std::log(mag[i] + 0.3 * usual + 1e-6);
            change += std::max(0.0, l - before[i]) / 896, before[i] = l;
        }
        for (int i = N - H; i < N; i++) power += double(buf[i]) * buf[i] / H;
        frames.push_back({10 * std::log10(power + 1e-12), steady, born, seen ? change : 0});
        if (frames.size() > size_t(3 * HZ)) frames.pop_front();
        if (++seen >= long(2 * HZ) && seen % 6 == 0) judge();
    }
    void judge() { // four times a second
        const double n = double(frames.size());
        double power = 0, steady = 0, born = 0, flat = 0, db = 0;
        for (auto& f : frames) power += std::pow(10, f.db / 10) / n, steady += f.steady / n, born += f.born, flat += f.change / n, db += f.db / n;
        double gaps = 0, wide = 0, energy = 1e-9, beat = 0;
        for (auto& f : frames) gaps += (f.db < 10 * std::log10(power) - 9) / n, wide += (f.db - db) * (f.db - db) / n, energy += (f.change - flat) * (f.change - flat);
        for (size_t lag = size_t(0.28 * HZ); lag < std::min(size_t(1.1 * HZ), frames.size() - 8); lag++) {
            double same = 0;
            for (size_t i = lag; i < frames.size(); i++) same += (frames[i].change - flat) * (frames[i - lag].change - flat);
            beat = std::max(beat, same / energy);
        }
        score = 1.013 * std::min(1.0, steady / 0.4) + 4.033 * std::min(1.0, born / (n / HZ) / 7) - 1.434 * gaps + 3.316 * std::min(0.6, beat) - 0.294 * std::min(12.0, std::sqrt(wide)) / 12 - 2.621;
        const double step = 6 / HZ;
        mean += (score - mean) * std::min(1.0, step / 3);
        evidence = std::max(0.0, std::min(4.0, evidence + std::max(-3.0, std::min(3.0, score)) * step));
        doubt = std::min(8.0, doubt + std::max(-1.0, std::min(2.0, score)) * step);
        if (!music && evidence >= 1.2) music = true, doubt = 8;
        else if (music && doubt <= 0) music = false, evidence = 0; // half a minute of something else: the record is over, and people talk
    }
};
