// Which lines are written in grains: native/src/big.h. The words are made up.
#include "../src/big.h"
#include <cstdio>

using Lines = std::vector<std::pair<double, std::string>>;
static int wrong = 0;
static void is(const char* what, const Lines& lines, const std::string& title, const std::vector<size_t>& want) {
    const auto big = bigLines(lines, title);
    std::vector<size_t> got;
    for (size_t i = 0; i < big.size(); i++) if (big[i]) got.push_back(i);
    std::printf("%s %s\n", got == want ? "ok   " : "WRONG", what);
    wrong += got != want;
}

int main() {
    is("nothing", {}, "Anything", {});
    is("the title, whatever its case and marks", {{1, "Put the kettle on"}, {5, "Oh, slow down!"}, {9, "Nobody is waiting"}, {40, "Leave your coat on the chair"}, {45, ""}}, "Slow Down (Remastered)", {1, 3});
    is("what comes back", {{1, "Stay until the morning"}, {5, "Something else"}, {30, "Stay until the morning"}, {34, "And more"}, {38, ""}}, "", {0, 2});
    is("not too close together", {{1, "Slow down"}, {5, "Slow down"}, {9, "Slow down"}, {13, "Slow down"}, {17, "Slow down"}, {21, ""}}, "Slow Down", {0, 4});
    is("not too fast, and not too long", {{1, "Slow down"}, {2, "Slow down and wait a while for me, and then a little longer"}, {30, "Something"}, {31, ""}}, "Slow Down", {});
    is("any writing", {{1, "ゆっくり"}, {5, "なにか"}, {30, "ゆっくり"}, {35, "おわり"}, {36, ""}}, "ゆっくり", {0, 2});
    return wrong != 0;
}
