// A capture process may run for minutes with no renderer draining the socket.
#include "../src/audio_link.h"
#include <cassert>
#include <unistd.h>

int main() {
    int fd[2];
    assert(socketpair(AF_UNIX, SOCK_DGRAM, 0, fd) == 0);
    Parts in(48000), out(48000);
    in.bass = .75;
    in.kickHit = .8;
    const std::vector<float> pcm(1500, .2f);
    std::vector<float> read;
    AudioLink link;
    sendAudio(fd[0], pcm, true, 1, in);
    assert(link.read(fd[1], 1.1, read, out));
    assert(read == pcm && out.bass == .75 && out.kickHit == .8);
    for (int i = 0; i < 10000; ++i) sendAudio(fd[0], pcm, true, 2, in);
    assert(!link.read(fd[1], 3, read, out)); // stale queued audio must not wake a newly started renderer
    assert(read.empty());
    sendAudio(fd[0], pcm, true, 3, in);
    assert(link.read(fd[1], 3.01, read, out));
    assert(!link.read(fd[1], 3.5, read, out)); // disconnected/frozen audio worker
    assert(out.bass == 0);
    close(fd[0]);
    close(fd[1]);
}
