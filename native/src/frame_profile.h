// Asynchronous GPU timer queries on drivers that expose EXT_disjoint_timer_query.
// Never wait for a query; an unavailable or disjoint result is not a GPU sample.
#pragma once
#include <SDL.h>
#include <GLES3/gl3.h>
#include <array>
#include <cstring>
#include <cstdint>
#include <vector>

class GpuTimer {
    using Gen = void (GL_APIENTRYP)(GLsizei, GLuint*);
    using Begin = void (GL_APIENTRYP)(GLenum, GLuint);
    using End = void (GL_APIENTRYP)(GLenum);
    using Available = void (GL_APIENTRYP)(GLuint, GLenum, GLuint*);
    using Result = void (GL_APIENTRYP)(GLuint, GLenum, uint64_t*);
    static constexpr GLenum elapsed = 0x88BF, disjoint = 0x8FBB, available = 0x8867, result = 0x8866;
    Begin begin_ = nullptr;
    End end_ = nullptr;
    Available available_ = nullptr;
    Result result_ = nullptr;
    struct Slot { GLuint id = 0; bool pending = false, discard = false; };
    std::array<Slot, 8> slots{};
    Slot* active = nullptr;
public:
    GpuTimer() {
        GLint n = 0;
        glGetIntegerv(GL_NUM_EXTENSIONS, &n);
        bool supported = false;
        for (GLint i = 0; i < n; ++i) {
            const auto* ext = reinterpret_cast<const char*>(glGetStringi(GL_EXTENSIONS, GLuint(i)));
            if (ext && !std::strcmp(ext, "GL_EXT_disjoint_timer_query")) supported = true;
        }
        if (!supported) return;
        const auto gen = reinterpret_cast<Gen>(SDL_GL_GetProcAddress("glGenQueriesEXT"));
        begin_ = reinterpret_cast<Begin>(SDL_GL_GetProcAddress("glBeginQueryEXT"));
        end_ = reinterpret_cast<End>(SDL_GL_GetProcAddress("glEndQueryEXT"));
        available_ = reinterpret_cast<Available>(SDL_GL_GetProcAddress("glGetQueryObjectuivEXT"));
        result_ = reinterpret_cast<Result>(SDL_GL_GetProcAddress("glGetQueryObjectui64vEXT"));
        if (!gen || !end_ || !available_ || !result_ || !begin_) { begin_ = nullptr; return; }
        for (auto& slot : slots) gen(1, &slot.id);
    }
    bool supported() const { return begin_ != nullptr; }
    void collect(std::vector<double>& times) {
        if (!supported()) return;
        GLint broken = 0;
        glGetIntegerv(disjoint, &broken);
        if (broken) for (auto& slot : slots) if (slot.pending) slot.discard = true;
        for (auto& slot : slots) if (slot.pending) {
            GLuint ready = 0;
            available_(slot.id, available, &ready);
            if (!ready) continue;
            uint64_t ns = 0;
            result_(slot.id, result, &ns);
            if (!slot.discard) times.push_back(double(ns) / 1e6);
            slot.pending = slot.discard = false;
        }
    }
    void begin() {
        if (!supported()) return;
        for (auto& slot : slots) if (!slot.pending) {
            active = &slot;
            begin_(elapsed, slot.id);
            return;
        }
    }
    void end() {
        if (!active) return;
        end_(elapsed);
        active->pending = true;
        active = nullptr;
    }
    // Queries issued for the outgoing visual must not pollute the new scene.
    void forget() { for (auto& slot : slots) if (slot.pending) slot.discard = true; }
};
