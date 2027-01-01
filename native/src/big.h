// Which lines of a song are worth writing in grains: written.h.
#pragma once
#include <algorithm>
#include <cctype>
#include <cmath>
#include <map>
#include <string>
#include <utility>
#include <vector>

// A chorus is what comes back. So: lines that are sung more than once, and best of all the one with the title in it; and the last
// one. Not too long, sung slowly enough to be read, and not all the time.
inline std::vector<bool> bigLines(const std::vector<std::pair<double, std::string>>& lines, const std::string& title, double apart = 13) {
    auto bare = [](const std::string& s) { // only letters, as far as they are English; anything else counts as it is
        std::string out;
        bool aside = false;
        for (unsigned char c : s) {
            if (c == '(' || c == '[') aside = true;
            if (!aside && (c > 127 || std::isalnum(c))) out += char(std::tolower(c));
            if (c == ')' || c == ']') aside = false;
        }
        return out;
    };
    std::map<std::string, int> times;
    std::vector<std::string> plain;
    size_t last = lines.size();
    for (size_t i = 0; i < lines.size(); i++) {
        plain.push_back(bare(lines[i].second)), times[plain[i]]++;
        if (!plain[i].empty()) last = i;
    }
    const std::string name = bare(title);
    std::vector<std::pair<double, size_t>> worth;
    for (size_t i = 0; i < lines.size(); i++) {
        const double lasts = i + 1 < lines.size() ? lines[i + 1].first - lines[i].first : 5;
        if (plain[i].size() < 3 || lines[i].second.size() > 34 || lasts < 1.7) continue;
        const bool named = name.size() > 2 && plain[i].find(name) != std::string::npos;
        const double w = (named ? 3 : 0) + (times[plain[i]] > 1 ? 2 : 0) + (i == last ? 1 : 0);
        if (w > 0) worth.push_back({w + std::min(lasts, 6.0) * 0.1 - double(lines[i].second.size()) * 0.01, i});
    }
    std::stable_sort(worth.begin(), worth.end(), [](auto& a, auto& b) { return a.first > b.first; });
    std::vector<bool> big(lines.size());
    std::vector<double> taken;
    for (auto& [w, i] : worth) {
        if (std::any_of(taken.begin(), taken.end(), [&, t = lines[i].first](double u) { return std::abs(u - t) < apart; })) continue;
        big[i] = true, taken.push_back(lines[i].first);
    }
    return big;
}
