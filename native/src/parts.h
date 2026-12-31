// Takes the music apart as it plays: drums, bass and melody, each on its own, so that each can move something else.
// It isn't a studio's separation. It goes by shape: a drum is a moment, all over the range at once; a note is a line that
// lasts. So for every pitch it asks what is usual around it in time (a note) and around it in pitch (a drum), and gives the
// sound to whichever is stronger. About a thousandth of the work of the real thing, and it's done within one picture.
#pragma once
#include <algorithm>
#include <array>
#include <cmath>
#include <vector>

class Parts {
    static constexpr int N = 2048, HOP = 512, BINS = N / 2, LAST = 700, PAST = 15, SPAN = 17; // up to 16 kHz
    double hz, bin;
    std::vector<float> window, ring, re, im, cosines, sines;
    std::array<std::array<float, LAST>, PAST> seen{};
    int fill = 0, at = 0;
    long hops = 0;

    // Loud or soft, a part goes from 0 to 1: each is measured against the loudest it has been lately.
    struct Level {
        double most = 1e-4, now = 0;
        double take(double v, double least, double hz, double fall) {
            most = std::max({v, least, most * std::pow(0.5, 1 / (hz * 8))});
            double to = std::min(1.0, v / most);
            return now = to > now ? to : now + (to - now) * (1 - std::exp(-fall / hz));
        }
    };
    struct Hit {
        double usual = 0, most = 1e-4, rest = 0, last = 0;
        double take(double v, double least, double hz, double gap, double enough = 0.4) { // how hard, at the moment it's struck; otherwise 0
            double rise = std::max(0.0, v - last), over = rise - usual * 1.6;
            last = v;
            usual += (rise - usual) * (1 - std::exp(-1 / (hz * 0.5)));
            most = std::max({rise, least, most * std::pow(0.5, 1 / (hz * 6))});
            rest += 1 / hz;
            if (over < most * enough || rest < gap) return 0;
            rest = 0;
            return std::min(1.0, rise / most);
        }
    };
    Level kickL, snareL, hatL, bassL, tuneL;
    Hit kickH, snareH;

    static float median(float* v, int n) {
        std::nth_element(v, v + n / 2, v + n);
        return v[n / 2];
    }
    void fft() {
        for (int i = 1, j = 0; i < N; i++) {
            int b = N >> 1;
            for (; j & b; b >>= 1) j ^= b;
            j ^= b;
            if (i < j) std::swap(re[i], re[j]), std::swap(im[i], im[j]);
        }
        for (int len = 2; len <= N; len <<= 1)
            for (int i = 0, step = N / len; i < N; i += len)
                for (int k = 0; k < len / 2; k++) {
                    int a = i + k, b = a + len / 2;
                    float c = cosines[k * step], s = sines[k * step], x = re[b] * c + im[b] * s, y = im[b] * c - re[b] * s;
                    re[b] = re[a] - x, im[b] = im[a] - y, re[a] += x, im[a] += y;
                }
    }
    void hop() {
        for (int i = 0; i < N; i++) re[i] = ring[(at + i) % N] * window[i], im[i] = 0;
        fft();
        auto& now = seen[hops % PAST];
        for (int i = 0; i < LAST; i++) now[i] = std::sqrt(re[i] * re[i] + im[i] * im[i]) / (N / 4);
        double kick = 0, snare = 0, hiss = 0, hat = 0, low = 0, tune = 0, best = 0;
        int peak = 0;
        for (int i = 1; i < LAST; i++) {
            float t[PAST], f[SPAN];
            for (int k = 0; k < PAST; k++) t[k] = seen[k][i];
            int n = 0;
            // Low down a note is only a few bins from the next, so look less far.
            for (int r = i < 12 ? 4 : SPAN / 2, k = -r; k <= r; k++) if (i + k >= 1 && i + k < LAST) f[n++] = now[i + k];
            double lasting = median(t, PAST), struck = median(f, n), h = lasting * lasting, p = struck * struck, e = now[i] * now[i];
            double note = e * h / (h + p + 1e-14), drum = e - note, pitch = i * bin;
            if (pitch < 40) continue;
            if (pitch < 130) kick += drum;
            else if (pitch > 180 && pitch < 3500) snare += drum;
            else if (pitch > 6000) hat += drum;
            if (pitch > 2500 && pitch < 9000) hiss += drum; // a snare is wide; the start of a note isn't
            if (pitch < 220) low += note;
            else if (pitch > 260 && pitch < 4200) {
                tune += note;
                if (note > best) best = note, peak = i;
            }
        }
        double s = std::sqrt(snare);
        raw = {std::sqrt(kick + snare + hat), std::sqrt(low), std::sqrt(tune)};
        kickHit = std::max(kickHit, kickH.take(std::sqrt(kick), 1e-3, hz, 0.16));
        snareHit = std::max(snareHit, snareH.take(std::sqrt(hiss), 1e-3, hz, 0.14));
        this->kick = kickL.take(std::sqrt(kick), 1e-3, hz, 9), this->snare = snareL.take(s, 1e-3, hz, 11), this->hat = hatL.take(std::sqrt(hat), 4e-4, hz, 16);
        bass = bassL.take(std::sqrt(low), 1e-3, hz, 5), melody = tuneL.take(std::sqrt(tune), 1e-3, hz, 4);
        if (peak && melody > 0.15) { // how high the melody is: 0 at 260 Hz, 1 four octaves up
            double to = std::clamp(std::log2(peak * bin / 260) / 4, 0.0, 1.0);
            height += (to - height) * (1 - std::exp(-6 / hz));
        }
        hops++;
    }

public:
    double kick = 0, snare = 0, hat = 0, bass = 0, melody = 0, height = 0.4; // 0 to 1, now
    std::array<double, 3> raw{};                                             // drums, bass and melody as they are, for tests
    double kickHit = 0, snareHit = 0;                                        // struck since the last take()

    explicit Parts(double rate) : hz(rate / HOP), bin(rate / N), window(N), ring(N), re(N), im(N), cosines(N / 2), sines(N / 2) {
        for (int i = 0; i < N; i++) window[i] = float(0.5 - 0.5 * std::cos(6.283185307 * i / N));
        for (int i = 0; i < N / 2; i++) cosines[i] = float(std::cos(6.283185307 * i / N)), sines[i] = float(std::sin(6.283185307 * i / N));
    }
    void push(const float* d, size_t n) {
        for (size_t i = 0; i < n; i++) {
            ring[at] = d[i], at = (at + 1) % N;
            if (++fill == HOP) fill = 0, hop();
        }
    }
    void copy(const Parts& p) { // only what it found
        kick = p.kick, snare = p.snare, hat = p.hat, bass = p.bass, melody = p.melody, height = p.height, kickHit = p.kickHit, snareHit = p.snareHit;
    }
    void taken() { kickHit = snareHit = 0; }
};
