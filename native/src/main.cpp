// Fidelity, native: a trial. One program that listens and draws, with no browser in between.
//
//   fidelity-native [--cover picture] [--mic part-of-its-name] [--room dB] [--height lines] [--visual build|liquid] [--windowed]
//
// It says how it's doing on stdout, a line of JSON a second, and takes orders on stdin, a line each:
//   cover <file>   visual <build|liquid>   next   height <lines>   clip <seconds>   measure <name> <seconds>   quit
// Nothing it hears is written to disk. A clip goes to whoever started it, down the pipe, and only when asked for.
//
// For checking without a screen or a microphone:
//   --wav sound.wav --frames 600 --size 1280x720 --shots folder --every 60    draws to files
//   --wav sound.wav --hear                                                    prints what the listener makes of it
#define STB_IMAGE_IMPLEMENTATION
#define STBI_FAILURE_USERMSG
#include "build.h"
#include "liquid.h"
#define STB_IMAGE_WRITE_IMPLEMENTATION
#include "../vendor/stb_image_write.h"
#include <SDL.h>
#include <atomic>
#include <chrono>
#include <csignal>
#include <cstdio>
#include <cstring>
#include <fstream>
#include <memory>
#include <mutex>
#include <poll.h>
#include <sstream>
#include <thread>
#include <unistd.h>

using Clock = std::chrono::steady_clock;
static double seconds() { return std::chrono::duration<double>(Clock::now().time_since_epoch()).count(); }
static volatile std::sig_atomic_t stopping = 0;

static std::string quote(const std::string& s) {
    std::string o = "\"";
    for (unsigned char c : s) {
        if (c == '"' || c == '\\') o += '\\', o += char(c);
        else if (c < 32) o += ' ';
        else o += char(c);
    }
    return o + "\"";
}
static double middle(std::vector<double> v, double at = 0.5) {
    if (v.empty()) return 0;
    std::sort(v.begin(), v.end());
    return v[std::min(v.size() - 1, size_t(v.size() * at))];
}

// ---------- sound

static std::vector<float> readWav(const std::string& path) { // 48 kHz mono, 16-bit: what tests/sound.py makes
    std::ifstream in(path, std::ios::binary);
    std::vector<char> b((std::istreambuf_iterator<char>(in)), {});
    if (b.size() < 44) throw std::runtime_error("Can't read " + path);
    std::vector<float> out((b.size() - 44) / 2);
    for (size_t i = 0; i < out.size(); i++) out[i] = int16_t(uint8_t(b[44 + i * 2]) | uint8_t(b[45 + i * 2]) << 8) / 32768.f;
    return out;
}

class Microphone {
    static constexpr int RATE = 48000, KEEP = RATE * 12;
    SDL_AudioDeviceID id = 0;
    std::mutex lock;
    std::vector<float> fresh, kept = std::vector<float>(KEEP); // the last twelve seconds, in memory only
    size_t written = 0;
    static void heard(void* me, Uint8* data, int bytes) {
        auto& m = *static_cast<Microphone*>(me);
        auto* f = reinterpret_cast<const float*>(data);
        std::lock_guard hold(m.lock);
        m.last = seconds();
        for (int i = 0; i < bytes / 4; i++) m.fresh.push_back(f[i]), m.kept[m.written++ % KEEP] = f[i];
        if (m.fresh.size() > RATE) m.fresh.erase(m.fresh.begin(), m.fresh.end() - RATE);
    }

public:
    std::string name = "no microphone";
    std::atomic<double> last{0};
    void open(const std::string& wanted) {
        auto lower = [](std::string s) { for (auto& c : s) c = char(std::tolower(uint8_t(c))); return s; };
        int n = SDL_GetNumAudioDevices(1);
        std::string pick;
        for (const std::string& like : {lower(wanted), std::string("usb")}) // a USB microphone is a better guess than a built-in one
            for (int i = 0; i < n && pick.empty() && !like.empty(); i++) {
                const char* d = SDL_GetAudioDeviceName(i, 1);
                if (d && lower(d).find(like) != std::string::npos && lower(d).find("monitor") == std::string::npos) pick = d;
            }
        SDL_AudioSpec want{}, got{};
        want.freq = RATE, want.format = AUDIO_F32SYS, want.channels = 1, want.samples = 512, want.callback = heard, want.userdata = this;
        id = SDL_OpenAudioDevice(pick.empty() ? nullptr : pick.c_str(), 1, &want, &got, 0);
        if (!id) { name = std::string("no microphone: ") + SDL_GetError(); return; }
        name = pick.empty() ? "the computer's usual microphone" : pick;
        last = seconds();
        SDL_PauseAudioDevice(id, 0);
    }
    bool lost() const { return id && seconds() - last > 5; }
    void close() { if (id) SDL_CloseAudioDevice(id); id = 0; }
    void feed(Listener& l) {
        std::vector<float> take;
        { std::lock_guard hold(lock); take.swap(fresh); }
        l.push(take.data(), take.size());
    }
    // Mono, 16 kHz, made louder: what naming a record needs. As base64, for the pipe.
    std::string clip(double length) {
        std::vector<float> s;
        {
            std::lock_guard hold(lock);
            size_t n = std::min<size_t>({size_t(length * RATE), written, size_t(KEEP)}) / 3 * 3;
            for (size_t i = written - n; i < written; i++) s.push_back(kept[i % KEEP]);
        }
        std::vector<float> low(s.size() / 3);
        float most = 1e-4f;
        for (size_t i = 0; i < low.size(); i++) low[i] = (s[i * 3] + s[i * 3 + 1] + s[i * 3 + 2]) / 3, most = std::max(most, std::fabs(low[i]));
        float gain = std::min(30.f, 0.9f / most);
        std::string w = "RIFF....WAVEfmt ";
        auto put = [&](uint32_t v, int bytes) { for (int i = 0; i < bytes; i++) w += char(v >> (8 * i)); };
        put(16, 4), put(1, 2), put(1, 2), put(16000, 4), put(32000, 4), put(2, 2), put(16, 2);
        w += "data";
        put(uint32_t(low.size() * 2), 4);
        for (float v : low) put(uint32_t(int(std::max(-1.f, std::min(1.f, v * gain)) * 32767)), 2);
        uint32_t size = uint32_t(w.size() - 8);
        std::memcpy(&w[4], &size, 4);
        static const char* A = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
        std::string o;
        for (size_t i = 0; i < w.size(); i += 3) {
            uint32_t v = uint8_t(w[i]) << 16 | (i + 1 < w.size() ? uint8_t(w[i + 1]) << 8 : 0) | (i + 2 < w.size() ? uint8_t(w[i + 2]) : 0);
            o += A[v >> 18], o += A[v >> 12 & 63], o += i + 1 < w.size() ? A[v >> 6 & 63] : '=', o += i + 2 < w.size() ? A[v & 63] : '=';
        }
        return o;
    }
};

// ---------- orders

static std::vector<std::string> orders() {
    static std::string waiting;
    static bool open = true;
    std::vector<std::string> out;
    pollfd p{0, POLLIN, 0};
    while (open && poll(&p, 1, 0) > 0) {
        char b[4096];
        ssize_t n = read(0, b, sizeof b);
        if (n <= 0) { open = false; break; }
        waiting.append(b, size_t(n));
    }
    for (size_t at; (at = waiting.find('\n')) != std::string::npos; waiting.erase(0, at + 1)) out.push_back(waiting.substr(0, at));
    return out;
}

// How many grains this computer can manage: as many as fit in four fifths of the time there is for a picture.
struct Governor {
    std::vector<double> costs;
    void saw(double cost, double budget, int& count) {
        costs.push_back(cost);
        if (costs.size() < 4) return;
        double part = middle(costs) / budget;
        costs.clear();
        if (part > 0.9) count = std::max(20000, int(count * std::max(0.6, 0.8 / part)));
        else if (part < 0.65) count = std::min(Build::MOST, int(count * 1.15));
    }
};

int main(int argc, char** argv) {
    std::map<std::string, std::string> o;
    for (int i = 1; i < argc; i++) {
        std::string a = argv[i];
        if (a.rfind("--", 0)) continue;
        o[a.substr(2)] = i + 1 < argc && std::strncmp(argv[i + 1], "--", 2) ? argv[++i] : "1";
    }
    auto number = [&](const char* n, double usual) { return o.count(n) ? std::atof(o[n].c_str()) : usual; };
    try {
        Listener listener(48000);
        if (o.count("room")) listener.floor = number("room", -55);

        if (o.count("hear")) { // no picture: only what it makes of a sound
            auto sound = readWav(o["wav"]);
            for (size_t i = 0; i + 4800 <= sound.size(); i += 4800) {
                listener.push(&sound[i], 4800);
                Envelope e = listener.env(0);
                std::printf("[%.4f,%.4f,%.4f,%.4f,%.4f,%.4f,%.4f,%d,%d]\n", listener.db, listener.floor, e.kick, e.hat, e.horn, e.pad, listener.bpm, listener.music, listener.gaps);
            }
            return 0;
        }

        const bool files = o.count("wav"); // drawing to files, not to a screen
        std::signal(SIGINT, [](int) { stopping = 1; });
        std::signal(SIGTERM, [](int) { stopping = 1; });
        SDL_SetHint(SDL_HINT_NO_SIGNAL_HANDLERS, "1");
        SDL_SetHint(SDL_HINT_VIDEO_ALLOW_SCREENSAVER, "0");
        SDL_SetHint(SDL_HINT_APP_NAME, "Fidelity");
        SDL_SetHint(SDL_HINT_AUDIO_DEVICE_APP_NAME, "Fidelity");
        if (SDL_Init(SDL_INIT_VIDEO | (files ? 0 : SDL_INIT_AUDIO))) throw std::runtime_error(std::string("No screen: ") + SDL_GetError());
        SDL_GL_SetAttribute(SDL_GL_CONTEXT_PROFILE_MASK, SDL_GL_CONTEXT_PROFILE_ES);
        SDL_GL_SetAttribute(SDL_GL_CONTEXT_MAJOR_VERSION, 3);
        SDL_GL_SetAttribute(SDL_GL_CONTEXT_MINOR_VERSION, 0);
        SDL_GL_SetAttribute(SDL_GL_DEPTH_SIZE, 24);
        SDL_GL_SetAttribute(SDL_GL_DOUBLEBUFFER, 1);
        int w = 1280, h = 720;
        SDL_DisplayMode whole{};
        if (!files && !o.count("windowed") && !SDL_GetDesktopDisplayMode(0, &whole) && whole.w > 0) w = whole.w, h = whole.h;
        if (o.count("size")) std::sscanf(o["size"].c_str(), "%dx%d", &w, &h);
        Uint32 flags = SDL_WINDOW_OPENGL | SDL_WINDOW_ALLOW_HIGHDPI | (files ? SDL_WINDOW_HIDDEN : o.count("windowed") ? 0 : SDL_WINDOW_FULLSCREEN_DESKTOP);
        SDL_Window* window = SDL_CreateWindow("Fidelity", SDL_WINDOWPOS_CENTERED, SDL_WINDOWPOS_CENTERED, w, h, flags);
        SDL_GLContext context = window ? SDL_GL_CreateContext(window) : nullptr;
        if (!context) throw std::runtime_error(std::string("No graphics: ") + SDL_GetError());
        SDL_ShowCursor(SDL_DISABLE);
        SDL_GL_SetSwapInterval(files ? 0 : 1);
        const char* chip = reinterpret_cast<const char*>(glGetString(GL_RENDERER));

        Build build;
        Liquid liquid;
        Music music;
        Target canvas;
        std::string visual = o.count("visual") ? o["visual"] : "build";
        double lines = number("height", 0);
        if (o.count("grains")) build.count = std::min(Build::MOST, int(number("grains", 90000)));

        // Covers are read on a thread of their own, so the picture never stops for one.
        std::mutex door;
        std::unique_ptr<Cover> arrived;
        std::thread reader;
        std::string wearing;
        auto read = [&](const std::string& path) {
            if (path == wearing) return;
            wearing = path;
            if (reader.joinable()) reader.join();
            reader = std::thread([&, path] {
                auto c = path.empty() ? Cover::blank() : Cover::open(path);
                if (!c) { std::printf("{\"problem\":%s}\n", quote("Can't read the picture " + path).c_str()); std::fflush(stdout); return; }
                std::lock_guard hold(door);
                arrived = std::move(c);
            });
        };
        read(o.count("cover") ? o["cover"] : "");
        auto dress = [&] {
            std::unique_ptr<Cover> c;
            { std::lock_guard hold(door); c = std::move(arrived); }
            if (c) liquid.wear(*c), build.wear(std::move(c));
        };

        if (files) {
            reader.join();
            auto sound = readWav(o["wav"]);
            build.start(int(number("way", 0)));
            dress();
            canvas.size(w, h, GL_RGBA8, GL_UNSIGNED_BYTE, true);
            int frames = int(number("frames", 600)), every = int(number("every", 60));
            std::vector<uint8_t> px(size_t(w) * h * 4);
            for (int f = 0; f < frames; f++) {
                size_t a = size_t(f) * 800 % sound.size();
                listener.push(&sound[a], std::min<size_t>(800, sound.size() - a));
                music.hear(listener, 1 / 60.0);
                if (visual == "liquid") liquid.draw({canvas.frame, w, h}, listener, f / 60.0, 1 / 60.0);
                else build.draw({canvas.frame, w, h}, music);
                if (f % every || !o.count("shots")) continue;
                glBindFramebuffer(GL_FRAMEBUFFER, canvas.frame);
                glReadPixels(0, 0, w, h, GL_RGBA, GL_UNSIGNED_BYTE, px.data());
                for (size_t i = 3; i < px.size(); i += 4) px[i] = 255;
                stbi_flip_vertically_on_write(1);
                char name[600];
                std::snprintf(name, sizeof name, "%s/%05d.png", o["shots"].c_str(), f);
                stbi_write_png(name, w, h, 4, px.data(), w * 4);
            }
            std::printf("{\"chip\":%s,\"beat\":%.2f,\"error\":%d}\n", quote(chip ? chip : "").c_str(), build.at(), int(glGetError()));
            return glGetError() ? 1 : 0;
        }

        Microphone mic;
        mic.open(o.count("mic") ? o["mic"] : "");
        SDL_DisplayMode mode{};
        SDL_GetCurrentDisplayMode(std::max(0, SDL_GetWindowDisplayIndex(window)), &mode);
        const double hz = mode.refresh_rate > 0 ? mode.refresh_rate : 60;
        std::printf("{\"ready\":true,\"chip\":%s,\"driver\":%s,\"mic\":%s,\"hz\":%.0f}\n", quote(chip ? chip : "").c_str(), quote(SDL_GetCurrentVideoDriver()).c_str(), quote(mic.name).c_str(), hz);
        std::fflush(stdout);

        Governor governor;
        std::vector<double> gaps, costs;
        struct { std::string name; double until = 0; std::vector<double> gaps, costs; int grains = 0; } test;
        double last = seconds(), told = last, tried = last, looked = 0;
        auto change = [&](const std::string& to) { if (to == "build" || to == "liquid") visual = to; governor.costs.clear(); };
        while (!stopping) {
            for (SDL_Event e; SDL_PollEvent(&e);) {
                if (e.type == SDL_QUIT) stopping = 1;
                if (e.type != SDL_KEYDOWN || e.key.repeat) continue;
                auto k = e.key.keysym.sym;
                if (k == SDLK_ESCAPE || k == SDLK_q || k == SDLK_AC_BACK) stopping = 1;
                if (k == SDLK_LEFT || k == SDLK_RIGHT || k == SDLK_SPACE || k == SDLK_RETURN) change(visual == "build" ? "liquid" : "build");
            }
            for (auto& line : orders()) {
                std::istringstream in(line);
                std::string what, rest;
                in >> what;
                std::getline(in >> std::ws, rest);
                if (what == "quit") stopping = 1;
                else if (what == "next") change(visual == "build" ? "liquid" : "build");
                else if (what == "visual") change(rest);
                else if (what == "height") lines = std::atof(rest.c_str());
                else if (what == "cover") read(rest);
                else if (what == "clip") std::printf("{\"clip\":\"%s\"}\n", mic.clip(std::min(12.0, std::atof(rest.c_str()))).c_str()), std::fflush(stdout);
                else if (what == "measure") {
                    std::istringstream m(rest);
                    double s = 0;
                    m >> test.name >> s;
                    test.until = seconds() + s, test.gaps.clear(), test.costs.clear();
                }
            }
            dress();
            double now = seconds(), real = std::min(0.1, now - last), gap = now - last;
            last = now;
            if (mic.lost() && now - tried > 5) tried = now, mic.close(), mic.open(o.count("mic") ? o["mic"] : "");
            mic.feed(listener);
            music.hear(listener, real);

            SDL_GL_GetDrawableSize(window, &w, &h);
            int tall = lines > 0 ? int(lines) : std::min(h, 1080), broad = int(std::round(double(w) / h * tall));
            bool direct = tall == h;
            if (!direct) canvas.size(broad, tall, GL_RGBA8, GL_UNSIGNED_BYTE, true);
            Screen to = direct ? Screen{0, w, h} : Screen{canvas.frame, broad, tall};
            // Twice a second, time one picture from start to finish. Waiting for it costs a little, so not every one.
            bool timing = now - looked > 0.5;
            double began = 0;
            if (timing) glFinish(), began = seconds();
            if (visual == "liquid") liquid.draw(to, listener, now, real);
            else build.draw(to, music);
            if (!direct) {
                glBindFramebuffer(GL_READ_FRAMEBUFFER, canvas.frame);
                glBindFramebuffer(GL_DRAW_FRAMEBUFFER, 0);
                glBlitFramebuffer(0, 0, broad, tall, 0, 0, w, h, GL_COLOR_BUFFER_BIT, GL_LINEAR);
            }
            if (timing) {
                glFinish();
                looked = seconds();
                double cost = (looked - began) * 1000;
                costs.push_back(cost);
                if (test.until) test.costs.push_back(cost);
                if (visual == "build" && build.busy()) governor.saw(cost, 1000 / hz, build.count);
            }
            SDL_GL_SwapWindow(window);
            gaps.push_back(gap * 1000);
            if (test.until) test.gaps.push_back(gap * 1000);

            auto report = [&](const char* kind, const std::string& name, std::vector<double>& g, std::vector<double>& c) {
                double sum = 0;
                for (double v : g) sum += v;
                std::printf("{\"%s\":%s,\"visual\":\"%s\",\"width\":%d,\"height\":%d,\"screen\":\"%dx%d\",\"hz\":%.0f,\"fps\":%.1f,\"gap_p95\":%.1f,\"cost\":%.1f,\"cost_p95\":%.1f,\"grains\":%d,"
                            "\"music\":%s,\"db\":%.0f,\"room\":%.0f,\"bpm\":%.0f,\"mic\":%s}\n",
                            kind, quote(name).c_str(), visual.c_str(), broad, tall, w, h, hz, sum ? g.size() / sum * 1000 : 0, middle(g, 0.95), middle(c), middle(c, 0.95), build.count,
                            listener.music ? "true" : "false", listener.db, listener.floor, listener.bpm, quote(mic.name).c_str());
                std::fflush(stdout);
            };
            if (test.until && now > test.until) test.until = 0, report("measured", test.name, test.gaps, test.costs);
            if (now - told > 1) told = now, report("stat", "", gaps, costs), gaps.clear(), costs.clear();
        }
        mic.close();
        if (reader.joinable()) reader.join();
        SDL_Quit();
        return 0;
    } catch (const std::exception& problem) {
        std::printf("{\"problem\":%s}\n", quote(problem.what()).c_str());
        return 1;
    }
}
