// The same ears as app/js/listener.js, number for number: tests/compare.mjs plays both the same sound and checks.
// Nothing is recorded.
#pragma once
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <vector>

struct Envelope { double kick = 0, hat = 0, horn = 0, pad = 0; };

class Listener {
public:
    static constexpr int N = 1024, H = 512;
    double hz, db = -100, floor = -55, bpm = 0, conf = 0, period = 0, last = 0, active = 0, energy = 0.5;
    long hops = 0;
    int gaps = 0, starts = 0;
    bool music = false;
    // Not in listener.js: main.cpp closes this until it's sure that it hears music. Then nothing moves to it.
    double open = 1;
    bool heard() const { return music && open > 0.02; }

    explicit Listener(double sr) : hz(sr / H), rate(sr) {
        for (int i = 0; i < N; i++) win[i] = float(0.5 - 0.5 * std::cos((6.283185307 * i) / (N - 1)));
        for (int i = 0; i < N / 2; i++) {
            fc[i] = float(std::cos((6.283185307 * i) / N));
            fs[i] = float(std::sin((6.283185307 * i) / N));
            weight[i] = std::sqrt(double(i));
        }
        for (int i = 0; i < N; i++) {
            int x = i, y = 0;
            for (int k = 0; k < 10; k++) { y = (y << 1) | (x & 1); x >>= 1; }
            flip[i] = uint16_t(y);
        }
        M = int(std::ceil(hz * 6));
        OL = int(std::ceil(hz * 8));
        for (auto* v : {&hk, &hh, &hm, &hp}) v->assign(M, 0.f);
        on.assign(OL, 0.f);
        b0 = bin(35), b1 = bin(170), m0 = bin(250), m1 = bin(2200), h0 = bin(4500), h1 = bin(12000);
        decay = std::pow(0.5, 1 / (hz * 7));
    }

    void push(const float* d, size_t n) {
        for (size_t i = 0; i < n;) {
            size_t take = std::min<size_t>(H - fill, n - i);
            std::copy(d + i, d + i + take, part + fill);
            fill += int(take);
            i += take;
            if (fill == H) { fill = 0; hop(part); }
        }
    }
    Envelope env(double ago) const {
        ago = std::max(0.0, ago);
        return {at(hk, ago) * open, at(hh, ago) * open, at(hm, ago) * open, at(hp, ago) * open};
    }
    double level() const { return std::min(1.15, (smp / avg) * 0.58) * active; }
    double phase() const {
        if (!period) return -1;
        return std::fmod(std::fmod((hops - 1 - last) / period, 1.0) + 1, 1.0);
    }

private:
    double rate, decay = 0;
    float win[N], fc[N / 2], fs[N / 2], buf[N] = {}, part[H] = {}, re[N], im[N], prev[N / 2] = {}, mag[N / 2] = {};
    double weight[N / 2];
    uint16_t flip[N];
    int fill = 0, M, OL, b0, b1, m0, m1, h0, h1;
    std::vector<float> hk, hh, hm, hp, on;
    double pw = 0, up = 0, down = 0, rb = 1e-3, rm = 1e-3, rh = 1e-3, rs = 1e-3, kick = 0, loudest = 1e-4, busy = 0,
           busiest = 1e-3, hat = 0, pad = 0, mid = 0, flAvg = 0, flPk = 1e-3, cand = 0, avg = 1e-3, smp = 1e-3;
    long since = 0;

    int bin(double f) const { return std::max(1, std::min(N / 2 - 1, int(std::floor((f * N) / rate + 0.5)))); }
    double at(const std::vector<float>& a, double ago) const {
        long i = hops - 1 - long(std::floor(ago * hz + 0.5));
        return i < 0 || ago * hz >= M ? 0 : a[i % M];
    }
    double band(int a, int b) const {
        double s = 0;
        for (int i = a; i <= b; i++) s += double(mag[i]) * mag[i];
        return std::sqrt(s);
    }
    double follow(double r, double v, double least) const { return std::max({v, least, r * decay}); }

    void fft() {
        for (int i = 0; i < N; i++)
            if (flip[i] > i) std::swap(re[i], re[flip[i]]);
        std::fill(im, im + N, 0.f);
        for (int z = 2; z <= N; z <<= 1) {
            int h = z >> 1, st = N / z;
            for (int i = 0; i < N; i += z)
                for (int k = 0; k < h; k++) {
                    int w = k * st, a = i + k, q = a + h;
                    float xr = re[q] * fc[w] + im[q] * fs[w], xi = im[q] * fc[w] - re[q] * fs[w];
                    re[q] = re[a] - xr;
                    im[q] = im[a] - xi;
                    re[a] += xr;
                    im[a] += xi;
                }
        }
    }

    void hop(const float* x) {
        double e = 0, p = 0;
        for (int i = 0; i < H; i++) {
            e += double(x[i]) * x[i];
            p = std::max(p, double(std::fabs(x[i])));
        }
        e /= H;
        std::copy(buf + H, buf + N, buf);
        std::copy(x, x + H, buf + N - H);
        for (int i = 0; i < N; i++) re[i] = buf[i] * win[i];
        fft();
        double fl = 0, fb = 0;
        for (int i = 1; i < N / 2; i++) {
            mag[i] = std::sqrt(re[i] * re[i] + im[i] * im[i]) * 4 / N;
            double l = std::log(1 + 800.0 * mag[i]);
            if (i >= b0 && i <= h1) {
                double d = l - prev[i];
                if (d > 0) {
                    fl += d / weight[i];
                    if (i <= b1) fb += d;
                }
            }
            prev[i] = float(l);
        }
        fl += fb * 0.8;
        pw += (e - pw) * (1 - std::exp(-1 / (hz * 0.12)));
        db = 10 * std::log10(pw + 1e-12);
        double B = band(b0, b1), D = band(m0, m1), T = band(h0, h1), A = std::sqrt(e);
        if (db < floor) floor += (db - floor) * 0.02;
        else if (!music && db < floor + 9) floor += 0.5 / hz;
        // music or quiet: up quickly, down slowly so the gap between songs doesn't count
        if (db > floor + 10) {
            up++;
            if (music && down > hz * 0.6) gaps++;
            down = 0;
        } else if (db < floor + 6) {
            down++;
            up = std::max(0.0, up - 2);
        } else up = std::max(0.0, up - 0.5);
        if (!music && up > hz * 0.7) {
            music = true;
            starts++;
            loudest = 1e-4, busiest = 1e-3, busy = 0, energy = 0.5;
            since = hops;
        }
        if (music && down > hz * 5) {
            music = false;
            since = hops;
            bpm = conf = period = 0;
            cand = 0;
        }
        active += ((music ? 1 : 0) - active) * (1 - std::exp(-1 / (hz * (music ? 0.35 : 1.2))));
        double am = active;
        if (music) {
            rb = follow(rb, B, 4e-4);
            rm = follow(rm, D, 3e-4);
            rh = follow(rh, T, 1.5e-4);
            rs = follow(rs, p, 2e-3);
            avg += (A - avg) * (1 - std::exp(-1 / (hz * (hops - since < hz * 3 ? 0.6 : 6))));
        }
        flAvg += (fl - flAvg) * (1 - std::exp(-1 / (hz * 0.45)));
        double o = std::max(0.0, fl - flAvg);
        flPk = follow(flPk, o, 0.05);
        o /= flPk;
        if (music && hops - since > hz * 3) {
            busy += (fl - busy) * (1 - std::exp(-1 / (hz * 4)));
            loudest = std::max(avg, loudest);
            busiest = std::max(busy, busiest);
            double lively = 0.5 * std::min(1.0, avg / loudest) + 0.5 * std::min(1.0, busy / busiest);
            energy += (lively - energy) * (1 - std::exp(-1 / (hz * 4)));
        }
        kick = std::max(kick * std::exp(-6.5 / hz), std::min(1.0, (B / rb) * 0.55 + o * std::min(1.0, (B / rb) * 1.6) * 0.6));
        hat = std::max(hat * std::exp(-14 / hz), std::min(1.0, std::pow(T / rh, 0.8)));
        mid += (std::min(1.0, D / rm) - mid) * (D / rm > mid ? 0.4 : 0.09);
        pad += (std::min(1.0, (A / avg) * 0.6) - pad) * 0.02;
        long c = hops % M;
        hk[c] = float(kick * am);
        hh[c] = float(hat * am);
        hm[c] = float(mid * am);
        hp[c] = float(pad * am);
        on[hops % OL] = float(o * am);
        smp += (A - smp) * 0.5;
        hops++;
        if (hops % long(std::floor(hz / 2 + 0.5)) == 0 && music && hops - since > hz * 3) tempo();
    }

    void tempo() {
        int len = int(std::min<long>(OL, hops - since));
        std::vector<float> x(len);
        double mean = 0;
        for (int i = 0; i < len; i++) mean += x[i] = on[(hops - len + i) % OL];
        mean /= len;
        for (auto& v : x) v = float(v - mean);
        auto ac = [&](double l) {
            int a = int(std::floor(l)), n = len - a - 1;
            double f = l - a, s = 0;
            if (n < hz) return 0.0;
            for (int i = 0; i < n; i++) s += x[i] * (x[i + a] * (1 - f) + x[i + a + 1] * f);
            return s / n;
        };
        double z = ac(0), best = 0, bl = 0;
        if (!z) z = 1e-9;
        for (double l = (hz * 60) / 185; l <= (hz * 60) / 58; l += 0.5) {
            double q = (60 * hz) / l, pr = std::exp(-0.5 * std::pow(std::log2(q / 108) / 0.75, 2)),
                   s = ((ac(l) + 0.6 * ac(2 * l) + 0.3 * ac(3 * l)) / z) * pr;
            if (s > best) best = s, bl = l;
        }
        if (!bl) return;
        double bb = -1, fine = bl;
        for (double l = bl * 0.97; l <= bl * 1.03; l += bl * 0.0025) {
            double s = ac(l) + ac(2 * l) + ac(3 * l) + ac(4 * l);
            if (s > bb) bb = s, fine = l;
        }
        conf = std::max(0.0, std::min(1.0, (ac(fine) / z) * 1.8));
        if (cand && std::fabs(fine / cand - 1) < 0.04 && conf > 0.16) {
            period = period && std::fabs(fine / period - 1) < 0.04 ? period + (fine - period) * 0.3 : fine;
            bpm = (60 * hz) / period;
        } else if (conf < 0.08) bpm = period = 0;
        cand = fine;
        if (!period) return;
        double P = period, bs = -1e9, bf = 0;
        for (double f = 0; f < P; f += 0.5) {
            double s = 0;
            for (int k = 0; k < 9; k++) {
                double y = len - 1 - f - k * P;
                if (y < 1) break;
                int a = int(std::floor(y));
                s += (x[a] * (1 - y + a) + (a + 1 < len ? x[a + 1] : 0) * (y - a)) * std::pow(0.93, k);
            }
            if (s > bs) bs = s, bf = f;
        }
        last = hops - 1 - bf;
    }
};
