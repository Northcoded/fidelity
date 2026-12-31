// Fidelity, native: the part that listens and draws. app.py starts it, and decides everything else.
//
//   fidelity-native [--cover picture] [--mic part-of-its-name] [--room dB] [--height lines] [--visual build|lamp|liquid] [--windowed]
//
// It talks in lines of JSON on stdout: what it hears ("ear", ten times a second), keys, and how it's doing ("stat").
// It takes orders on stdin, a line each:
//   cover <file><tab><depth><tab><object>   depth <file>   object <file>   video <file><tab><seconds><tab><1 in the cover, 2 behind it>   at <seconds>
//   preset <file>   visual <build|lamp|liquid|milk>   gentle <0|1>   gather <1: nobody knows yet what's on, 0: nobody will say>   leave   known   careful <0|1>   chill <0|1>   height <lines>   clip <seconds>   mic   measure <name> <seconds>   quit
// and those of overlay.h, whose parts have tabs between them.
// Nothing it hears is written to disk. A clip goes to whoever started it, down the pipe, and only when asked for.
//
// For checking without a screen or a microphone:
//   --wav sound.wav --frames 600 --size 1280x720 --shots folder --every 60    draws to files
//   --wav sound.wav --bench 1                                                 how long each part of a build takes, in ms
//   --wav sound.wav --hear                                                    prints what the listener makes of it
#define STB_IMAGE_IMPLEMENTATION
#define STBI_FAILURE_USERMSG
#include "build.h"
#include "lamp.h"
#include "liquid.h"
#include "melt.h"
#include "milk.h"
#include "sure.h"
#include "audio_link.h"
#include "frame_profile.h"
#define STB_TRUETYPE_IMPLEMENTATION
#include "overlay.h"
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
#include <tuple>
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
    Parts parts{RATE}; // worked out as the sound comes in, on the sound's own thread and so another core than the picture
    std::vector<float> fresh, kept = std::vector<float>(KEEP); // the last twelve seconds, in memory only
    size_t written = 0;
    static void heard(void* me, Uint8* data, int bytes) {
        auto& m = *static_cast<Microphone*>(me);
        auto* f = reinterpret_cast<const float*>(data);
        std::lock_guard hold(m.lock);
        m.parts.push(f, size_t(bytes) / 4);
        m.last = seconds();
        for (int i = 0; i < bytes / 4; i++) m.fresh.push_back(f[i]), m.kept[m.written++ % KEEP] = f[i];
        if (m.fresh.size() > RATE) m.fresh.erase(m.fresh.begin(), m.fresh.end() - RATE);
    }

public:
    std::string name = "no microphone";
    std::atomic<double> last{0};
    bool chosen = false; // the one that was asked for, or a USB one: there is no better
    void open(const std::string& wanted) {
        // The picture doesn't depend on the sound: when the computer has just started, that can be a while later.
        if (!SDL_WasInit(SDL_INIT_AUDIO) && SDL_InitSubSystem(SDL_INIT_AUDIO)) { name = std::string("no microphone: ") + SDL_GetError(); return; }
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
        written = 0; // a clip never has a gap in it
        fresh.clear();
        parts = Parts(RATE);
        id = SDL_OpenAudioDevice(pick.empty() ? nullptr : pick.c_str(), 1, &want, &got, 0);
        chosen = id && !pick.empty();
        if (!id) { name = std::string("no microphone: ") + SDL_GetError(); return; }
        name = pick.empty() ? "the computer's usual microphone" : pick;
        last = seconds();
        SDL_PauseAudioDevice(id, 0);
    }
    bool lost() const { return !id || seconds() - last > 5; }
    void close() { if (id) SDL_CloseAudioDevice(id); id = 0; }
    void feed(Listener& l, Parts& p, std::vector<float>& sounds) {
        std::vector<float> take;
        { std::lock_guard hold(lock); take.swap(fresh); p.copy(parts), parts.taken(); }
        l.push(take.data(), take.size());
        sounds = std::move(take);
    }
    // Mono, 16 kHz, made louder: what naming a record needs. As base64, for the pipe.
    std::string clip(double length, double& from, double& lasts) {
        std::vector<float> s;
        {
            std::lock_guard hold(lock);
            size_t n = lost() ? 0 : std::min<size_t>({size_t(std::clamp(length, 0.0, 12.0) * RATE), written, size_t(KEEP)}) / 3 * 3;
            for (size_t i = written - n; i < written; i++) s.push_back(kept[i % KEEP]);
            lasts = double(n) / RATE, from = last - lasts;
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

static bool owned = false; // --owned: it lives and dies with whoever started it
static std::vector<std::string> orders() {
    static std::string waiting;
    static bool open = true;
    std::vector<std::string> out;
    pollfd p{0, POLLIN, 0};
    while (open && poll(&p, 1, 0) > 0) {
        char b[4096];
        ssize_t n = read(0, b, sizeof b);
        if (n <= 0) { open = false; if (owned) stopping = 1; break; } // whoever started this is gone, and the next one needs the screen
        waiting.append(b, size_t(n));
    }
    for (size_t at; (at = waiting.find('\n')) != std::string::npos; waiting.erase(0, at + 1)) out.push_back(waiting.substr(0, at));
    return out;
}

// Headless capture, classification and the private 12-second recognition ring.
// This process has no SDL video or GL context. It survives a renderer crash.
static int listenOnly(int fd, const std::string& wanted, double room) {
    Microphone mic;
    Listener listener(48000);
    listener.floor = room;
    Sure sure;
    Parts parts(48000);
    std::vector<float> samples;
    bool careful = true, better = false;
    double tried = seconds(), said = 0, sounding = 0;
    auto reopen = [&] {
        mic.close();
        if (mic.name.rfind("no microphone", 0) == 0) SDL_QuitSubSystem(SDL_INIT_AUDIO);
        mic.open(wanted);
        double floor = listener.floor;
        listener = Listener(48000);
        listener.floor = floor;
        sure = Sure();
        sounding = 0;
        std::printf("{\"mic\":%s}\n", quote(mic.name).c_str());
        std::fflush(stdout);
    };
    reopen();
    while (!stopping) {
        for (SDL_Event e; SDL_PollEvent(&e);)
            if (e.type == SDL_AUDIODEVICEADDED && e.adevice.iscapture && !mic.chosen) better = true;
        for (const auto& line : orders()) {
            std::istringstream in(line);
            std::string what, token;
            in >> what;
            if (what == "quit") stopping = 1;
            else if (what == "careful") { int yes = 1; in >> yes; careful = yes != 0; }
            else if (what == "known" && listener.music) sure.told();
            else if (what == "mic") reopen(), tried = seconds(), better = false;
            else if (what == "clip") {
                double length = 0, from = 0, lasts = 0;
                in >> length >> token;
                auto clip = mic.clip(length, from, lasts);
                std::printf("{\"clip\":\"%s\",\"request\":%s,\"from\":%.3f,\"seconds\":%.3f}\n",
                            clip.c_str(), quote(token).c_str(), from, lasts);
                std::fflush(stdout);
            }
        }
        const double now = seconds();
        if ((mic.lost() || better) && now - tried > 5) reopen(), tried = now, better = false;
        mic.feed(listener, parts, samples);
        sure.push(samples.data(), samples.size());
        if (mic.lost() || !listener.music) {
            sounding = 0;
            if (sure.music) sure.forget();
        } else if (!sounding) sounding = now;
        const bool heard = sounding && (sure.music || !careful);
        sendAudio(fd, samples, heard, now, parts);
        if (now - said > 0.1) {
            said = now;
            std::printf("{\"ear\":[%d,%d,%.1f,%.1f,%.1f,%d,%.1f]}\n", heard, listener.gaps, mic.lost() ? -100.0 : listener.db,
                        listener.floor, sounding ? now - sounding : 0.0, bool(sounding && sure.perhaps()), heard ? listener.bpm : 0.0);
            std::fflush(stdout);
        }
        SDL_Delay(20);
    }
    mic.close();
    return 0;
}

// Liquid has no grains to spare, but it's soft all over, so it can do with fewer lines. It tries more again now and then, and
// waits longer each time that was too many.
struct Sharpness {
    std::vector<double> costs;
    int tall = 1080;
    double again = 0, wait = 30;
    void saw(double cost, double budget, double now) {
        costs.push_back(cost);
        if (costs.size() < 4) return;
        double part = middle(costs) / budget;
        costs.clear();
        static constexpr int steps[] = {540, 630, 720, 810, 900, 1080};
        if (part > 0.88) {
            for (int s : steps) if (s < tall && s >= tall * std::sqrt(0.7 / part)) { tall = s; again = now + wait, wait = std::min(1800.0, wait * 2); return; }
            if (tall > 540) tall = 540, again = now + wait, wait = std::min(1800.0, wait * 2);
        } else if (now > again)
            for (int s : steps) if (s > tall && part * s * s / tall / tall < 0.8) { tall = s; return; }
    }
};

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

        if (o.count("parts")) { // the same, for its drums, bass and melody
            auto sound = readWav(o["wav"]);
            Parts parts(48000);
            for (size_t i = 0; i + 512 <= sound.size(); i += 512) {
                parts.taken(), parts.push(&sound[i], 512);
                std::printf("{\"drums\":%.5f,\"bass\":%.5f,\"melody\":%.5f,\"kickHit\":%.2f,\"snareHit\":%.2f,\"height\":%.2f}\n", parts.raw[0], parts.raw[1], parts.raw[2], parts.kickHit, parts.snareHit, parts.height);
            }
            return 0;
        }

        if (o.count("sure")) { // is it music?
            auto sound = readWav(o["wav"]);
            Sure sure;
            for (size_t i = 0; i + 800 <= sound.size(); i += 800) {
                sure.push(&sound[i], 800);
                if (i / 800 % 15 == 0) std::printf("{\"at\":%.2f,\"music\":%s,\"score\":%.2f,\"mean\":%.2f,\"perhaps\":%s}\n", double(i) / 48000, sure.music ? "true" : "false", sure.score, sure.mean, sure.perhaps() ? "true" : "false");
            }
            return 0;
        }

        if (o.count("drops")) { // and for the bass going and coming back
            auto sound = readWav(o["wav"]);
            Music music;
            for (size_t i = 0; i + 800 <= sound.size(); i += 800) {
                listener.push(&sound[i], 800);
                music.listen({&sound[i], &sound[i] + 800}, listener);
                std::printf("{\"at\":%.3f,\"coming\":%.3f,\"landed\":%s}\n", double(i) / 48000, music.drop.coming, music.drop.landed ? "true" : "false");
            }
            return 0;
        }

        owned = o.count("owned");
        const bool files = o.count("wav"); // drawing to files, not to a screen
        std::signal(SIGINT, [](int) { stopping = 1; });
        std::signal(SIGTERM, [](int) { stopping = 1; });
        SDL_SetHint(SDL_HINT_NO_SIGNAL_HANDLERS, "1");
        SDL_SetHint(SDL_HINT_VIDEO_ALLOW_SCREENSAVER, "0");
        SDL_SetHint(SDL_HINT_APP_NAME, "Fidelity");
        SDL_SetHint(SDL_HINT_AUDIO_DEVICE_APP_NAME, "Fidelity");
        if (o.count("listen-only")) {
            if (SDL_Init(0)) throw std::runtime_error(std::string("Audio setup: ") + SDL_GetError());
            return listenOnly(int(number("audio-fd", -1)), o.count("mic") ? o["mic"] : "", listener.floor);
        }
        if (SDL_Init(SDL_INIT_VIDEO)) throw std::runtime_error(std::string("No screen: ") + SDL_GetError());
        SDL_GL_SetAttribute(SDL_GL_CONTEXT_PROFILE_MASK, SDL_GL_CONTEXT_PROFILE_ES);
        SDL_GL_SetAttribute(SDL_GL_CONTEXT_MAJOR_VERSION, 3);
        SDL_GL_SetAttribute(SDL_GL_CONTEXT_MINOR_VERSION, 0);
        SDL_GL_SetAttribute(SDL_GL_DEPTH_SIZE, 24);
        SDL_GL_SetAttribute(SDL_GL_DOUBLEBUFFER, 1);
        int w = 1280, h = 720;
        SDL_DisplayMode whole{};
        if (!files && !o.count("windowed") && !SDL_GetDesktopDisplayMode(0, &whole) && whole.w > 0) w = whole.w, h = whole.h;
        if (o.count("size")) std::sscanf(o["size"].c_str(), "%dx%d", &w, &h);
        // With no desktop in between, the TV itself is set. More than 1080 lines would only be work: that's as fine as it draws,
        // and a TV is good at making it bigger.
        SDL_DisplayMode best{};
        const bool alone = !files && !std::strcmp(SDL_GetCurrentVideoDriver(), "KMSDRM");
        for (int i = 0; alone && i < SDL_GetNumDisplayModes(0); i++) {
            SDL_DisplayMode m;
            if (SDL_GetDisplayMode(0, i, &m) || m.h > 1080 || m.w > 1920 || m.refresh_rate > 61) continue;
            if (std::make_tuple(m.refresh_rate >= 49, m.w * m.h, m.refresh_rate) > std::make_tuple(best.refresh_rate >= 49, best.w * best.h, best.refresh_rate)) best = m;
        }
        if (best.w && !o.count("size")) w = best.w, h = best.h;
        Uint32 flags = SDL_WINDOW_OPENGL | SDL_WINDOW_ALLOW_HIGHDPI | (files ? SDL_WINDOW_HIDDEN : o.count("windowed") ? 0 : best.w ? SDL_WINDOW_FULLSCREEN : SDL_WINDOW_FULLSCREEN_DESKTOP);
        SDL_Window* window = SDL_CreateWindow("Fidelity", SDL_WINDOWPOS_CENTERED, SDL_WINDOWPOS_CENTERED, w, h, flags);
        if (window && best.w && !o.count("size")) {
            if (SDL_SetWindowDisplayMode(window, &best) || SDL_SetWindowFullscreen(window, SDL_WINDOW_FULLSCREEN))
                throw std::runtime_error(std::string("No screen mode: ") + SDL_GetError());
        }
        SDL_GLContext context = window ? SDL_GL_CreateContext(window) : nullptr;
        if (!context) throw std::runtime_error(std::string("No graphics: ") + SDL_GetError());
        SDL_ShowCursor(SDL_DISABLE);
        SDL_GL_SetSwapInterval(files ? 0 : 1);
        const char* chip = reinterpret_cast<const char*>(glGetString(GL_RENDERER));

        Build build;
        Liquid liquid;
        Lamp lamp;
        Melt melt;
        Music music;
        Video video;
        build.video = &video;
        Milk milk;
        std::vector<float> sounds; // since the last picture
        char* base = SDL_GetBasePath();
        const std::string home = base ? base : "";
        Overlay overlay(o.count("fonts") ? o["fonts"] : std::string(base ? base : "") + "fonts");
        SDL_free(base);
        Target canvas;
        std::string visual = o.count("visual") ? o["visual"] : "build";
        double lines = number("height", 0);
        if (o.count("grains")) build.count = std::min(Build::MOST, int(number("grains", 90000)));

        // Covers are read on a thread of their own, so the picture never stops for one.
        std::mutex door;
        std::unique_ptr<Cover> arrived;
        std::thread reader;
        std::string wearsThing, wearsDepth;
        std::string wearing = "?"; // nothing yet, not even a blank one
        auto read = [&](const std::string& path, const std::string& deep = "", bool quiet = false, const std::string& thing = "") {
            if (path == wearing && !quiet && !build.gathering()) return;
            wearing = path;
            wearsThing = thing, wearsDepth = deep;
            if (reader.joinable()) reader.join();
            reader = std::thread([&, path, deep, quiet, thing] {
                auto c = path.empty() ? Cover::blank() : Cover::open(path, deep, thing);
                if (!c) { std::printf("{\"problem\":%s}\n", quote("Can't read the picture " + path).c_str()); std::fflush(stdout); return; }
                std::lock_guard hold(door);
                c->quiet = quiet && !(arrived && !arrived->quiet);
                arrived = std::move(c);
            });
        };
        read(o.count("cover") ? o["cover"] : "", o.count("depth") ? o["depth"] : "", false, o.count("object") ? o["object"] : "");
        auto fetch = [&](const std::string& path) {
            const char* why = !milk.open(home) ? milk.trouble.c_str() : milk.preset(path) ? nullptr : "It can't play this preset";
            std::printf(why ? "{\"preset\":false,\"why\":%s}\n" : "{\"preset\":true}\n", why ? quote(why).c_str() : ""), std::fflush(stdout);
        };
        auto dress = [&] {
            std::unique_ptr<Cover> c;
            { std::lock_guard hold(door); c = std::move(arrived); }
            if (!c) return;
            if (c->quiet) return build.wear(std::move(c)); // the same cover, now with its depth
            char look[200];
            std::snprintf(look, sizeof look, "{\"accent\":\"rgb(%d %d %d)\",\"card\":\"rgb(%d %d %d)\"}", int(c->accent[0] * 255), int(c->accent[1] * 255), int(c->accent[2] * 255), int(c->panel[0] * 255), int(c->panel[1] * 255), int(c->panel[2] * 255));
            std::puts(look), std::fflush(stdout);
            liquid.wear(*c), lamp.wear(*c), overlay.wear(*c), build.wear(std::move(c));
        };

        if (files) {
            reader.join();
            auto sound = readWav(o["wav"]);
            build.start(int(number("way", 0)), int(number("shape", -1)));
            dress();
            canvas.size(w, h, GL_RGBA8, GL_UNSIGNED_BYTE, true);
            Target composite;
            composite.size(w, h, GL_RGBA8, GL_UNSIGNED_BYTE, true);
            if (o.count("preset")) fetch(o["preset"]);
            if (o.count("video")) video.open(o["video"], number("from", 0), int(number("place", 1)));
            if (o.count("say")) { // orders for the overlay, one a line
                std::ifstream in(o["say"]);
                for (std::string l; std::getline(in, l);) overlay.hear(l, 0);
            }
            int frames = int(number("frames", 600)), every = int(number("every", 60));
            std::vector<uint8_t> px(size_t(w) * h * 4);
            Sure sure;
            if (o.count("confirm")) listener.open = 0;
            const bool bench = o.count("bench");
            std::map<int, std::vector<double>> times; // by beat, eight at a time
            for (int f = 0; f < frames; f++) {
                size_t a = size_t(f) * 800 % sound.size();
                listener.push(&sound[a], std::min<size_t>(800, sound.size() - a));
                music.parts.taken(), music.parts.push(&sound[a], std::min<size_t>(800, sound.size() - a));
                sounds.assign(&sound[a], &sound[a] + std::min<size_t>(800, sound.size() - a));
                if (o.count("confirm")) { // as it is on the TV
                    sure.push(sounds.data(), sounds.size());
                    if (!listener.music && sure.music) sure.forget();
                    if (listener.music && sure.music && listener.open < 0.02) build.gather();
                    listener.open += ((listener.music && sure.music ? 1 : 0) - listener.open) * near(1 / 60.0, 4);
                    if (f / 60.0 >= number("named", 1e9) && build.gathering()) wearing = "?", read(o["cover"]), reader.join(), dress();
                }
                music.listen(sounds, listener);
                music.hear(listener, 1 / 60.0);
                if (bench) glFinish();
                double began = seconds();
                if (o.count("video")) { video.tick(seconds(), 1 / 60.0); if (o.count("shots")) SDL_Delay(16); }
                if (o.count("to") && f == int(number("change", 300))) { // to another visual
                    visual = o["to"];
                    if (f > 0 && melt.remember(canvas)) melt.begin(visual == "build", false);
                }
                if (visual == "milk" && milk.ready()) milk.draw(canvas, sounds, 60);
                else if (visual == "lamp") lamp.draw({canvas.frame, w, h}, listener, music, 1 / 60.0);
                else if (visual == "liquid") liquid.draw({canvas.frame, w, h}, listener, music.drop, f / 60.0, 1 / 60.0);
                else build.draw({canvas.frame, w, h}, music);
                melt.draw({canvas.frame, w, h}, 1 / 60.0);
                glBindFramebuffer(GL_READ_FRAMEBUFFER, canvas.frame);
                glBindFramebuffer(GL_DRAW_FRAMEBUFFER, composite.frame);
                glBlitFramebuffer(0, 0, w, h, 0, 0, w, h, GL_COLOR_BUFFER_BIT, GL_LINEAR);
                overlay.draw({composite.frame, w, h}, f / 60.0, 1 / 60.0, visual == "build");
                if (bench) glFinish(), times[visual != "build" ? 0 : int(build.at() / 8)].push_back((seconds() - began) * 1000);
                if (f % every || !o.count("shots")) continue;
                glBindFramebuffer(GL_FRAMEBUFFER, composite.frame);
                glReadPixels(0, 0, w, h, GL_RGBA, GL_UNSIGNED_BYTE, px.data());
                for (size_t i = 3; i < px.size(); i += 4) px[i] = 255;
                stbi_flip_vertically_on_write(1);
                char name[600];
                std::snprintf(name, sizeof name, "%s/%05d.png", o["shots"].c_str(), f);
                stbi_write_png(name, w, h, 4, px.data(), w * 4);
            }
            for (auto& [part, t] : times) std::printf("beats %d-%d: %.1f ms\n", part * 8, part * 8 + 8, middle(t));
            std::printf("{\"chip\":%s,\"beat\":%.2f,\"error\":%d}\n", quote(chip ? chip : "").c_str(), build.at(), int(glGetError()));
            return glGetError() ? 1 : 0;
        }

        const int audioFd = int(number("audio-fd", -1));
        AudioLink link;
        Microphone mic;
        if (audioFd < 0) mic.open(o.count("mic") ? o["mic"] : "");
        else mic.name = "separate audio process";
        SDL_DisplayMode mode{};
        SDL_GetCurrentDisplayMode(std::max(0, SDL_GetWindowDisplayIndex(window)), &mode);
        const double hz = mode.refresh_rate > 0 ? mode.refresh_rate : 60;
        std::printf("{\"ready\":true,\"chip\":%s,\"driver\":%s,\"mic\":%s,\"hz\":%.0f}\n", quote(chip ? chip : "").c_str(), quote(SDL_GetCurrentVideoDriver()).c_str(), quote(mic.name).c_str(), hz);
        std::fflush(stdout);

        Sure sure;
        bool careful = true; // it waits until it's sure that it's music
        double sounding = 0; // when the sound began
        listener.open = 0;
        Governor governor;
        Sharpness sharpness, dairy, wick; // Liquid's, projectM's, and the lamp's
        wick.tall = 720;
        dairy.tall = 720;
        GpuTimer gpu;
        std::vector<double> gaps, costs, gpuTimes, drawTimes, swaps, commands;
        double presetMs = 0, transitionMs = 0;
        int transitions = 0, misses = 0, stalled = 0;
        Target directCache;
        const Target* lastScene = nullptr;
        struct { std::string name; double until = 0; std::vector<double> gaps, costs; int grains = 0; } test;
        double last = seconds(), told = last, tried = last, looked = 0, said = 0;
        double changed = last, presented = last;
        bool wasResting = false;
        struct Stall { double gap, commands, draw, swap; };
        std::vector<Stall> worst;
        const double started = last;
        bool better = false; // perhaps there is a better microphone now
        auto change = [&](const std::string& to) {
            const std::string from = visual;
            if (to == "build" || to == "lamp" || to == "liquid" || (to == "milk" && milk.open(home))) visual = to;
            governor.costs.clear(), sharpness.costs.clear();
            if (visual == from) return;
            if (lastScene && !overlay.idle() && last > started + 3) {
                const double copyAt = seconds();
                if (melt.remember(*lastScene)) {
                    melt.begin(visual == "build", music.gentle);
                    transitionMs = (seconds() - copyAt) * 1000;
                    ++transitions;
                }
            }
            gpu.forget();
            changed = last;
        };
        while (!stopping) {
            const double loopAt = seconds();
            for (SDL_Event e; SDL_PollEvent(&e);) {
                if (e.type == SDL_QUIT) stopping = 1;
                if (audioFd < 0 && e.type == SDL_AUDIODEVICEADDED && e.adevice.iscapture && !mic.chosen) better = true; // plugged in later, or found later
                if (e.type != SDL_KEYDOWN || e.key.repeat) continue;
                auto k = e.key.keysym.sym;
                static const std::map<SDL_Keycode, const char*> keys = {{SDLK_UP, "up"}, {SDLK_DOWN, "down"}, {SDLK_LEFT, "left"}, {SDLK_RIGHT, "right"}, {SDLK_RETURN, "ok"}, {SDLK_ESCAPE, "back"},
                    {SDLK_BACKSPACE, "back"}, {SDLK_AC_BACK, "back"}, {SDLK_MENU, "menu"}, {SDLK_APPLICATION, "menu"}, {SDLK_m, "menu"}, {SDLK_i, "info"}, {SDLK_l, "lyrics"}};
                if (auto known = keys.find(k); known != keys.end()) std::printf("{\"key\":\"%s\"}\n", known->second), std::fflush(stdout);
            }
            for (auto& line : orders()) {
                if (overlay.hear(line, last)) continue;
                std::istringstream in(line);
                std::string what, rest;
                in >> what;
                std::getline(in >> std::ws, rest);
                if (what == "quit") stopping = 1;
                else if (what == "gentle") music.gentle = rest == "1";
                else if (what == "gather") { if (rest == "1") build.gather(); else build.begin(); }
                else if (what == "leave") build.leave();
                else if (what == "careful") careful = rest != "0";
                else if (what == "known") sure.told(); // it was recognised, so it is music
                else if (what == "chill") music.chill = rest == "1";
                else if (what == "mic" && audioFd < 0) mic.close(), mic.open(o.count("mic") ? o["mic"] : "");
                else if (what == "visual") change(rest);
                else if (what == "height") lines = std::atof(rest.c_str());
                else if (what == "cover") { auto p = split(rest, '\t'); read(p[0], p.size() > 1 ? p[1] : "", false, p.size() > 2 ? p[2] : ""); }
                else if (what == "depth") read(wearing, rest, true, wearsThing);
                else if (what == "object") read(wearing, wearsDepth, true, rest);
                else if (what == "video") {
                    auto p = split(rest, '\t');
                    if (p.size() == 3) video.open(p[0], std::atof(p[1].c_str()), std::atoi(p[2].c_str()));
                    else video.close_();
                } else if (what == "at") video.at = std::atof(rest.c_str());
                else if (what == "preset") { double at = seconds(); fetch(rest); presetMs = (seconds() - at) * 1000; }
                else if (what == "clip") {
                    double from = 0, lasts = 0;
                    std::string c = mic.clip(std::min(12.0, std::atof(rest.c_str())), from, lasts);
                    std::printf("{\"clip\":\"%s\",\"from\":%.3f,\"seconds\":%.3f}\n", c.c_str(), from, lasts), std::fflush(stdout);
                }
                else if (what == "measure") {
                    std::istringstream m(rest);
                    double s = 0;
                    m >> test.name >> s;
                    test.until = seconds() + s, test.gaps.clear(), test.costs.clear();
                }
            }
            dress();
            const double commandMs = (seconds() - loopAt) * 1000;
            commands.push_back(commandMs);
            double now = seconds(), real = std::min(0.1, now - last);
            last = now;
            if (audioFd < 0 && (mic.lost() || better) && now - tried > 5) {
                const std::string was = mic.name;
                tried = now, better = false, mic.close();
                if (mic.name.rfind("no microphone", 0) == 0) SDL_QuitSubSystem(SDL_INIT_AUDIO); // it only looks for a sound system when it starts
                mic.open(o.count("mic") ? o["mic"] : "");
                if (mic.name != was) std::printf("{\"mic\":%s}\n", quote(mic.name).c_str()), std::fflush(stdout);
            }
            bool heard = false;
            if (audioFd >= 0) {
                heard = link.read(audioFd, now, sounds, music.parts);
                listener.push(sounds.data(), sounds.size());
            } else {
                mic.feed(listener, music.parts, sounds);
                sure.push(sounds.data(), sounds.size());
                if (!listener.music || mic.lost()) sounding = 0;
                else if (!sounding) sounding = now;
                if (!listener.music && sure.music) sure.forget();
                heard = sounding && (sure.music || !careful);
            }
            video.tick(now, real);
            listener.open += ((heard ? 1 : 0) - listener.open) * near(real, heard ? 3 : 5);
            if (listener.open < 0.99) for (auto& v : sounds) v *= float(listener.open); // projectM listens to it as it is
            for (double* v : {&music.parts.bass, &music.parts.melody, &music.parts.hat}) *v *= listener.open;
            music.listen(sounds, listener);
            music.hear(listener, real);
            if (audioFd < 0 && now - said > 0.1) {
                said = now;
                std::printf("{\"ear\":[%d,%d,%.1f,%.1f,%.1f,%d]}\n", heard, listener.gaps, listener.db, listener.floor, sounding ? now - sounding : 0.0, sounding && sure.perhaps()), std::fflush(stdout);
            }

            SDL_GL_GetDrawableSize(window, &w, &h);
            if (w <= 0 || h <= 0) { SDL_Delay(50); continue; }
            int tall = lines > 0 ? int(lines) : std::min(h, visual == "liquid" ? sharpness.tall : visual == "milk" ? dairy.tall : visual == "lamp" ? wick.tall : 1080), broad = int(std::round(double(w) / h * tall));
            const bool direct = tall == h && visual != "milk";
            if (!direct) canvas.size(broad, tall, GL_RGBA8, GL_UNSIGNED_BYTE, true);
            Screen to = direct ? Screen{0, w, h} : Screen{canvas.frame, broad, tall};
            // Now and then, time one picture from start to finish. Waiting for it costs a little, so not every one.
            const bool resting = overlay.idle(); // only a clock: nothing else needs drawing, and not often
            bool timing = !resting && !melt.on() && now - looked > (now - changed < 20 ? 0.5 : 1.5); // it settles soon
            double began = 0;
            if (timing) glFinish(), began = seconds();
            gpu.collect(gpuTimes);
            const double drawAt = seconds();
            if (!resting) gpu.begin();
            if (resting) SDL_Delay(200);
            else if (visual == "milk" && milk.ready()) milk.draw(canvas, sounds, hz);
            else if (visual == "lamp") lamp.draw(to, listener, music, real);
            else if (visual == "liquid") liquid.draw(to, listener, music.drop, now, real * (music.gentle ? 0.45 : 1));
            else build.draw(to, music);
            if (!resting) {
                melt.draw(to, real);
                if (direct) {
                    // Preserve the direct-render fast path. Only a small GPU copy
                    // is kept, before text/menu; don't create a full-size extra pass.
                    const int ch = std::min(h, 540), cw = std::max(1, int(double(w) / h * ch));
                    directCache.size(cw, ch, GL_RGBA8, GL_UNSIGNED_BYTE, false);
                    glBindFramebuffer(GL_READ_FRAMEBUFFER, 0);
                    glBindFramebuffer(GL_DRAW_FRAMEBUFFER, directCache.frame);
                    glBlitFramebuffer(0, 0, w, h, 0, 0, cw, ch, GL_COLOR_BUFFER_BIT, GL_LINEAR);
                    lastScene = &directCache;
                } else {
                    lastScene = &canvas;
                    glBindFramebuffer(GL_READ_FRAMEBUFFER, canvas.frame);
                    glBindFramebuffer(GL_DRAW_FRAMEBUFFER, 0);
                    glBlitFramebuffer(0, 0, broad, tall, 0, 0, w, h, GL_COLOR_BUFFER_BIT, GL_LINEAR);
                }
            } else lastScene = nullptr;
            // Text/menu sit on the output, not on the cached scene, at TV resolution.
            overlay.draw({0, w, h}, now, real, visual == "build");
            if (!resting) gpu.end();
            const double drawMs = (seconds() - drawAt) * 1000;
            if (!resting) drawTimes.push_back(drawMs);
            if (timing) {
                glFinish();
                looked = seconds();
                double cost = (looked - began) * 1000;
                costs.push_back(cost);
                if (test.until) test.costs.push_back(cost);
                if (visual == "build" && build.busy()) governor.saw(cost, 1000 / hz, build.count);
                if (visual == "lamp" && lines <= 0) wick.saw(cost, 1000 / hz, now);
                if (visual == "milk" && lines <= 0) dairy.saw(cost, 1000 / hz, now);
                if (visual == "liquid" && lines <= 0) sharpness.saw(cost, 1000 / hz, now);
            }
            const double swapAt = seconds();
            SDL_GL_SwapWindow(window);
            const double finished = seconds(), swapMs = (finished - swapAt) * 1000, gap = (finished - presented) * 1000;
            presented = finished;
            if (!resting && !wasResting) {
                swaps.push_back(swapMs);
                if (gap > 1500 / hz) ++misses; // miss a refresh deadline, not an intentional idle delay
                if (gap >= 50) {
                    ++stalled;
                    worst.push_back({gap, commandMs, drawMs, swapMs});
                    std::sort(worst.begin(), worst.end(), [](const Stall& a, const Stall& b) { return a.gap > b.gap; });
                    if (worst.size() > 8) worst.pop_back();
                }
            }
            wasResting = resting;
            gaps.push_back(gap);
            if (test.until) test.gaps.push_back(gap);

            auto report = [&](const char* kind, const std::string& name, std::vector<double>& g, std::vector<double>& c) {
                double sum = 0;
                for (double v : g) sum += v;
                std::ostringstream events;
                events << "[";
                for (size_t i = 0; i < worst.size(); ++i) {
                    const auto& stall = worst[i];
                    if (i) events << ",";
                    events << "{\"frame\":" << stall.gap << ",\"command\":" << stall.commands
                           << ",\"draw\":" << stall.draw << ",\"swap\":" << stall.swap << "}";
                }
                events << "]";
                std::printf("{\"%s\":%s,\"visual\":\"%s\",\"width\":%d,\"height\":%d,\"screen\":\"%dx%d\",\"hz\":%.0f,\"fps\":%.1f,\"gap_p95\":%.1f,\"cost\":%.1f,\"cost_p95\":%.1f,\"grains\":%d,"
                            "\"music\":%s,\"db\":%.0f,\"room\":%.0f,\"bpm\":%.0f,\"mic\":%s,"
                            "\"frame_p95\":%.1f,\"frame_p99\":%.1f,\"frame_max\":%.1f,\"cpu_p95\":%.1f,\"swap_p95\":%.1f,"
                            "\"command_max\":%.1f,\"gpu_p95\":%s,\"gpu_samples\":%zu,\"missed\":%d,\"stalls\":%d,"
                            "\"preset_ms\":%.1f,\"transition_ms\":%.1f,\"transitions\":%d,\"stall_events\":%s}\n",
                            kind, quote(name).c_str(), visual.c_str(), broad, tall, w, h, hz, sum ? g.size() / sum * 1000 : 0, middle(g, 0.95), middle(c), middle(c, 0.95), build.count,
                            listener.music ? "true" : "false", listener.db, listener.floor, listener.bpm, quote(mic.name).c_str(),
                            middle(g, .95), middle(g, .99), g.empty() ? 0 : *std::max_element(g.begin(), g.end()), middle(drawTimes, .95), middle(swaps, .95),
                            commands.empty() ? 0 : *std::max_element(commands.begin(), commands.end()),
                            gpuTimes.empty() ? "null" : std::to_string(middle(gpuTimes, .95)).c_str(), gpuTimes.size(), misses, stalled, presetMs, transitionMs, transitions, events.str().c_str());
                std::fflush(stdout);
            };
            if (test.until && now > test.until) test.until = 0, report("measured", test.name, test.gaps, test.costs);
            if (now - told > 1) {
                told = now;
                report("stat", "", gaps, costs);
                gaps.clear(), costs.clear(), gpuTimes.clear(), drawTimes.clear(), swaps.clear(), commands.clear();
                worst.clear();
                misses = stalled = transitions = 0;
                presetMs = transitionMs = 0;
            }
        }
        mic.close();
        if (reader.joinable()) reader.join();
        std::fflush(stdout);
        std::_Exit(0); // projectM and the graphics driver don't always part well
        return 0;
    } catch (const std::exception& problem) {
        std::printf("{\"problem\":%s}\n", quote(problem.what()).c_str());
        return 1;
    }
}
