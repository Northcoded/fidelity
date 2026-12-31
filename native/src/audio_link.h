// The application owns a private socketpair. Capture never waits for the picture:
// a full socket drops visual samples, not microphone samples or recognition clips.
#pragma once
#include <sys/socket.h>
#include <cmath>
#include <algorithm>
#include <vector>
#include "parts.h"

struct AudioPacket {
    double at = 0;
    int heard = 0, count = 0;
    double kick = 0, snare = 0, hat = 0, bass = 0, melody = 0, height = .4, kickHit = 0, snareHit = 0;
    float pcm[1024]{};
};

inline void sendAudio(int fd, const std::vector<float>& samples, bool heard, double now, const Parts& parts) {
    AudioPacket p{};
    p.at = now;
    p.heard = heard;
    p.kick = parts.kick, p.snare = parts.snare, p.hat = parts.hat, p.bass = parts.bass, p.melody = parts.melody;
    p.height = parts.height, p.kickHit = parts.kickHit, p.snareHit = parts.snareHit;
    // Include a heartbeat even if there's no input. Discard older samples after a stall.
    size_t start = samples.size() > 4800 ? samples.size() - 4800 : 0;
    do {
        p.count = int(std::min<size_t>(1024, samples.size() - start));
        std::copy_n(samples.begin() + start, p.count, p.pcm);
        (void)send(fd, &p, sizeof p, MSG_DONTWAIT | MSG_NOSIGNAL);
        start += p.count;
        p.kickHit = p.snareHit = 0;
    } while (start < samples.size());
}

struct AudioLink {
    double at = -1e9;
    bool heard = false;
    bool read(int fd, double now, std::vector<float>& samples, Parts& parts) {
        samples.clear();
        parts.taken();
        // Limit work even when a newly started renderer inherits a backlog.
        for (int i = 0; i < 128; ++i) {
            AudioPacket p{};
            if (recv(fd, &p, sizeof p, MSG_DONTWAIT) != ssize_t(sizeof p)) break;
            if (p.count < 0 || p.count > 1024 || !std::isfinite(p.at) || p.at > now + 0.1 || now - p.at > 0.25) continue;
            at = p.at;
            heard = p.heard;
            parts.kick = p.kick, parts.snare = p.snare, parts.hat = p.hat, parts.bass = p.bass, parts.melody = p.melody;
            parts.height = p.height, parts.kickHit = std::max(parts.kickHit, p.kickHit), parts.snareHit = std::max(parts.snareHit, p.snareHit);
            samples.insert(samples.end(), p.pcm, p.pcm + p.count);
        }
        if (samples.size() > 4800) samples.erase(samples.begin(), samples.end() - 4800);
        if (now - at >= 0.3) {
            parts.kick = parts.snare = parts.hat = parts.bass = parts.melody = parts.kickHit = parts.snareHit = 0;
            return false;
        }
        return heard;
    }
};
