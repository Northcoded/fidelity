// The real projectM, which plays MilkDrop presets. It's a library of its own next to this program (LGPL 2.1), and is only
// opened when it's asked for: without it, everything else still works.
#pragma once
#include "gl.h"
#include <dlfcn.h>
#include <fstream>
#include <sstream>

class Milk {
    void* library = nullptr;
    void* it = nullptr;
    template <class T> T* find(const char* name) {
        auto f = reinterpret_cast<T*>(dlsym(library, name));
        if (!f) throw std::runtime_error(std::string("projectM has no ") + name);
        return f;
    }
    void (*size_)(void*, size_t, size_t) = nullptr;
    void (*draw_)(void*) = nullptr;
    void (*load_)(void*, const char*, bool) = nullptr;
    void (*hear_)(void*, const float*, unsigned, int) = nullptr;
    void (*fps_)(void*, int32_t) = nullptr;
    int w = 0, h = 0;
    static inline bool refused = false;

public:
    std::string trouble;
    bool ready() const { return it; }
    bool open(const std::string& folder) {
        if (it || !trouble.empty()) return it;
        try {
            for (const std::string& path : {folder + "libprojectM-4.so.4", std::string("libprojectM-4.so.4")})
                if ((library = dlopen(path.c_str(), RTLD_NOW | RTLD_LOCAL))) break;
            if (!library) throw std::runtime_error("projectM isn't here");
            it = find<void*()>("projectm_create")();
            if (!it) throw std::runtime_error("projectM doesn't start on this computer");
            size_ = find<void(void*, size_t, size_t)>("projectm_set_window_size");
            draw_ = find<void(void*)>("projectm_opengl_render_frame");
            load_ = find<void(void*, const char*, bool)>("projectm_load_preset_data");
            hear_ = find<void(void*, const float*, unsigned, int)>("projectm_pcm_add_float");
            fps_ = find<void(void*, int32_t)>("projectm_set_fps");
            find<void(void*, bool)>("projectm_set_preset_locked")(it, true); // app.py changes them
            find<void(void*, bool)>("projectm_set_aspect_correction")(it, true);
            find<void(void*, size_t, size_t)>("projectm_set_mesh_size")(it, 32, 24);
            find<void(void*, double)>("projectm_set_soft_cut_duration")(it, 0);
            find<void(void*, void (*)(const char*, const char*, void*), void*)>("projectm_set_preset_switch_failed_event_callback")(it, [](const char*, const char*, void*) { refused = true; }, nullptr);
        } catch (const std::exception& problem) { trouble = problem.what(), it = nullptr; }
        return it;
    }
    bool preset(const std::string& path) {
        std::ifstream in(path, std::ios::binary);
        std::stringstream text;
        text << in.rdbuf();
        std::string s = text.str();
        if (!it || s.empty() || s.size() > 512000) return false;
        refused = false;
        load_(it, s.c_str(), false);
        return !refused;
    }
    // It can only draw to the screen itself, so its picture is taken from there.
    void draw(const Target& to, const std::vector<float>& sound, double hz) {
        if (w != to.w || h != to.h) size_(it, size_t(w = to.w), size_t(h = to.h)), fps_(it, int32_t(hz));
        for (size_t i = 0; i < sound.size(); i += 480) hear_(it, &sound[i], unsigned(std::min<size_t>(480, sound.size() - i)), 1);
        glBindVertexArray(0);
        glActiveTexture(GL_TEXTURE0);
        glBindFramebuffer(GL_FRAMEBUFFER, 0);
        draw_(it);
        // It leaves things its own way.
        for (int i = 0; i < 16; i++) glBindSampler(GLuint(i), 0);
        glDisable(GL_BLEND), glDisable(GL_DEPTH_TEST), glDisable(GL_CULL_FACE), glDisable(GL_SCISSOR_TEST);
        glColorMask(GL_TRUE, GL_TRUE, GL_TRUE, GL_TRUE);
        glDepthMask(GL_TRUE);
        glBindVertexArray(0), glBindBuffer(GL_ARRAY_BUFFER, 0);
        glPixelStorei(GL_UNPACK_ALIGNMENT, 1);
        glClearColor(0, 0, 0, 0);
        glBindFramebuffer(GL_READ_FRAMEBUFFER, 0);
        glBindFramebuffer(GL_DRAW_FRAMEBUFFER, to.frame);
        glBlitFramebuffer(0, 0, w, h, 0, 0, w, h, GL_COLOR_BUFFER_BIT, GL_NEAREST);
    }
};
