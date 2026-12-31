// Plays a video file of yours without its sound, at the place in the song the record is at. ffmpeg unpacks it, as a program
// of its own; this only keeps time and hands the pictures to the graphics chip.
#pragma once
#include "gl.h"
#include <condition_variable>
#include <csignal>
#include <deque>
#include <fcntl.h>
#include <mutex>
#include <string>
#include <sys/wait.h>
#include <thread>
#include <unistd.h>
#include <vector>

class Video {
    static constexpr int W = 854, H = 480, SIZE = W * H * 3 / 2;
    static constexpr double RATE = 25;
    struct Picture { double at; std::vector<uint8_t> px; };
    std::deque<Picture> ready;
    std::mutex lock;
    std::condition_variable room;
    std::thread reader;
    pid_t child = 0;
    int pipe_ = -1;
    bool stop_ = false, over = false;
    std::string file;
    double from = 0, tried = -1e9;
    GLuint planes[3] = {};
    Program mix;
    Target film;

    void begin(double at, double now) {
        end();
        int p[2];
        if (pipe2(p, O_CLOEXEC)) return;
        char start[32], how[120];
        std::snprintf(start, sizeof start, "%.3f", std::max(0.0, at));
        std::snprintf(how, sizeof how, "scale=%d:%d:force_original_aspect_ratio=increase:flags=fast_bilinear,crop=%d:%d,fps=%d", W, H, W, H, int(RATE));
        const char* say[] = {"nice", "-n", "5", "ffmpeg", "-nostdin", "-loglevel", "error", "-threads", "2", "-ss", start, "-i", file.c_str(), "-an", "-sn", "-dn", "-vf", how, "-pix_fmt", "yuv420p", "-f", "rawvideo", "-", nullptr};
        child = fork();
        if (child == 0) {
            dup2(p[1], 1);
            int none = ::open("/dev/null", O_RDWR);
            dup2(none, 0), dup2(none, 2);
            execvp("nice", const_cast<char**>(say));
            _exit(127);
        }
        close(p[1]);
        if (child < 0) { child = 0; close(p[0]); return; }
        pipe_ = p[0], from = std::max(0.0, at), tried = now, stop_ = over = false;
        reader = std::thread([this, start = from] {
            for (long n = 0;; n++) {
                Picture next{start + n / RATE, std::vector<uint8_t>(SIZE)};
                for (int got = 0; got < SIZE;) {
                    ssize_t k = ::read(pipe_, &next.px[size_t(got)], size_t(SIZE - got));
                    if (k <= 0) { std::lock_guard hold(lock); over = true; return; }
                    got += int(k);
                }
                std::unique_lock hold(lock);
                room.wait(hold, [&] { return ready.size() < 6 || stop_; });
                if (stop_) return;
                ready.push_back(std::move(next));
            }
        });
    }
    void end() {
        if (child) kill(child, SIGKILL);
        { std::lock_guard hold(lock); stop_ = true; }
        room.notify_all();
        if (reader.joinable()) reader.join();
        if (child) waitpid(child, nullptr, 0);
        if (pipe_ >= 0) close(pipe_);
        child = 0, pipe_ = -1, ready.clear();
    }

public:
    int where = 1;     // 1 in the cover, 2 behind it
    double shown = 0;  // fades in and out
    double at = 0;     // where the song is, by app.py; it moves on by itself
    GLuint picture() const { return film.colour; }

    ~Video() { end(); }
    void open(const std::string& path, double start, int place) {
        file = path, at = start, where = place, over = false, tried = -1e9;
        end();
    }
    void close_() { file.clear(); }
    void tick(double now, double dt) {
        at += dt;
        const bool on = !file.empty();
        bool have = false, late = false, finished = false;
        Picture use;
        {
            std::lock_guard hold(lock);
            while (!ready.empty() && ready.front().at <= at) use = std::move(ready.front()), ready.pop_front(), have = true;
            late = have ? at - use.at > 1.5 : !ready.empty() && ready.front().at - at > 1.5;
            finished = over && ready.empty();
        }
        room.notify_all();
        if (on && ((!child && now - tried > 5) || (late && now - tried > 3))) begin(at + (child ? 0.6 : 0.3), now), have = false;
        if (have) upload(use);
        shown = clampf(shown + (on && !finished && film.colour ? dt / 1.5 : -dt / 1.0));
        if (!on && child && shown <= 0) end();
    }

private:
    static double clampf(double x) { return std::max(0.0, std::min(1.0, x)); }
    void upload(const Picture& p) {
        if (!mix.id) mix = Program(FLAT, "#version 300 es\nprecision mediump float;in vec2 v;uniform sampler2D y,u,w;out vec4 o;void main(){vec2 q=vec2(v.x,1.-v.y);float a=1.164*(texture(y,q).r-.0625),b=texture(u,q).r-.5,c=texture(w,q).r-.5;"
                                         "o=vec4(a+1.793*c,a-.213*b-.533*c,a+2.112*b,1.);}");
        film.size(W, H, GL_RGBA8, GL_UNSIGNED_BYTE, false);
        const uint8_t* at_ = p.px.data();
        glPixelStorei(GL_UNPACK_ALIGNMENT, 1);
        for (int i = 0; i < 3; i++) {
            int w = i ? W / 2 : W, h = i ? H / 2 : H;
            if (!planes[i]) planes[i] = texture(GL_R8, w, h, GL_RED, GL_UNSIGNED_BYTE, nullptr);
            look(i, planes[i]);
            glTexSubImage2D(GL_TEXTURE_2D, 0, 0, 0, w, h, GL_RED, GL_UNSIGNED_BYTE, at_);
            at_ += w * h;
        }
        glBindFramebuffer(GL_FRAMEBUFFER, film.frame);
        glViewport(0, 0, W, H);
        glDisable(GL_DEPTH_TEST), glDisable(GL_BLEND);
        mix.use();
        mix.set("y", 0), mix.set("u", 1), mix.set("w", 2);
        fill();
    }
};
