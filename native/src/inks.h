// Five colours from a cover, for visuals that paint with them.
#pragma once
#include "cover.h"
#include <algorithm>
#include <cmath>
#include <vector>

inline void pickInks(const Cover& c, float* inks) {
    // Five colours that are really on it: what there is most of, and what is most vivid, but no two alike.
    struct Bin { double n = 0, sum[3] = {}; } bins[512];
    for (int y = 0; y < 96; y++)
        for (int x = 0; x < 96; x++) {
            const uint8_t* p = &c.pixels[(size_t(y) * size_t(c.size) / 96 * size_t(c.size) + size_t(x) * size_t(c.size) / 96) * 4];
            Bin& b = bins[p[0] >> 5 << 6 | p[1] >> 5 << 3 | p[2] >> 5];
            b.n++;
            for (int z = 0; z < 3; z++) b.sum[z] += p[z] / 255.0;
        }
    struct Ink { double c[3], worth; };
    std::vector<Ink> all, picked;
    for (auto& b : bins) {
        if (b.n < 12) continue;
        Ink i{{b.sum[0] / b.n, b.sum[1] / b.n, b.sum[2] / b.n}, 0};
        const double most = std::max({i.c[0], i.c[1], i.c[2]}), vivid = most - std::min({i.c[0], i.c[1], i.c[2]});
        if (most < 0.22) continue; // black is what's between the wax
        i.worth = std::pow(b.n, 0.4) * (0.12 + vivid) * std::sqrt(most);
        all.push_back(i);
    }
    while (picked.size() < 5) {
        const Ink* best = nullptr;
        double most = 0;
        for (auto& i : all) {
            double apart = 1;
            for (auto& p : picked) apart = std::min(apart, std::hypot(i.c[0] - p.c[0], i.c[1] - p.c[1], i.c[2] - p.c[2]) / 0.55);
            if (double w = i.worth * apart * apart; w > most) most = w, best = &i;
        }
        if (best) picked.push_back(*best);
        else if (picked.empty()) picked.push_back({{c.accent[0], c.accent[1], c.accent[2]}, 1});
        else picked.push_back(picked[picked.size() - 1]);
    }
    // Side by side, the ones that are most alike.
    for (size_t i = 1; i + 1 < picked.size(); i++) {
        auto far = [&](const Ink& a) { return std::hypot(a.c[0] - picked[i - 1].c[0], a.c[1] - picked[i - 1].c[1], a.c[2] - picked[i - 1].c[2]); };
        std::swap(picked[i], *std::min_element(picked.begin() + long(i), picked.end(), [&](const Ink& a, const Ink& b) { return far(a) < far(b); }));
    }
    for (size_t i = 0; i < 5; i++) for (size_t z = 0; z < 3; z++) inks[i * 3 + z] = float(picked[i].c[z]);
}
