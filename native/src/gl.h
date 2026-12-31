// The little OpenGL ES 3 that is needed.
#pragma once
#include <GLES3/gl3.h>
#include <map>
#include <stdexcept>
#include <string>
#include <vector>

struct Program {
    GLuint id = 0;
    std::map<std::string, GLint> at;
    Program() = default;
    // keep: what the vertex shader hands back, for things that remember where they were
    Program(const std::string& vertex, const std::string& fragment, std::vector<const char*> keep = {}) {
        id = glCreateProgram();
        for (auto [kind, text] : {std::pair{GL_VERTEX_SHADER, &vertex}, std::pair{GL_FRAGMENT_SHADER, &fragment}}) {
            GLuint s = glCreateShader(kind);
            const char* t = text->c_str();
            glShaderSource(s, 1, &t, nullptr);
            glCompileShader(s);
            GLint ok = 0;
            glGetShaderiv(s, GL_COMPILE_STATUS, &ok);
            if (!ok) {
                char log[2000];
                glGetShaderInfoLog(s, sizeof log, nullptr, log);
                throw std::runtime_error(std::string("Shader: ") + log);
            }
            glAttachShader(id, s);
            glDeleteShader(s);
        }
        if (!keep.empty()) glTransformFeedbackVaryings(id, GLsizei(keep.size()), keep.data(), GL_INTERLEAVED_ATTRIBS);
        glLinkProgram(id);
        GLint ok = 0;
        glGetProgramiv(id, GL_LINK_STATUS, &ok);
        if (!ok) {
            char log[2000];
            glGetProgramInfoLog(id, sizeof log, nullptr, log);
            throw std::runtime_error(std::string("Shader: ") + log);
        }
    }
    GLint operator[](const char* name) {
        auto [found, fresh] = at.try_emplace(name, -1);
        if (fresh) found->second = glGetUniformLocation(id, name);
        return found->second;
    }
    void use() const { glUseProgram(id); }
    void set(const char* n, double v) { glUniform1f((*this)[n], float(v)); }
    void set(const char* n, int v) { glUniform1i((*this)[n], v); }
};

inline GLuint texture(GLint inside, int w, int h, GLenum format, GLenum type, const void* data, bool sharp = false, bool mips = false) {
    GLuint t;
    glGenTextures(1, &t);
    glBindTexture(GL_TEXTURE_2D, t);
    glPixelStorei(GL_UNPACK_ALIGNMENT, 1);
    glTexImage2D(GL_TEXTURE_2D, 0, inside, w, h, 0, format, type, data);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MAG_FILTER, sharp ? GL_NEAREST : GL_LINEAR);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER, mips ? GL_LINEAR_MIPMAP_LINEAR : sharp ? GL_NEAREST : GL_LINEAR);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_S, GL_CLAMP_TO_EDGE);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_T, GL_CLAMP_TO_EDGE);
    if (mips) glGenerateMipmap(GL_TEXTURE_2D);
    return t;
}
inline void look(int unit, GLuint t) {
    glActiveTexture(GL_TEXTURE0 + unit);
    glBindTexture(GL_TEXTURE_2D, t);
}

// A picture to draw into.
struct Target {
    GLuint frame = 0, colour = 0, depth = 0;
    int w = 0, h = 0;
    void size(int w_, int h_, GLint inside, GLenum type, bool deep) {
        if (w == w_ && h == h_) return;
        free();
        w = w_, h = h_;
        colour = texture(inside, w, h, GL_RGBA, type, nullptr);
        glGenFramebuffers(1, &frame);
        glBindFramebuffer(GL_FRAMEBUFFER, frame);
        glFramebufferTexture2D(GL_FRAMEBUFFER, GL_COLOR_ATTACHMENT0, GL_TEXTURE_2D, colour, 0);
        if (deep) {
            glGenRenderbuffers(1, &depth);
            glBindRenderbuffer(GL_RENDERBUFFER, depth);
            glRenderbufferStorage(GL_RENDERBUFFER, GL_DEPTH_COMPONENT24, w, h);
            glFramebufferRenderbuffer(GL_FRAMEBUFFER, GL_DEPTH_ATTACHMENT, GL_RENDERBUFFER, depth);
        }
        if (glCheckFramebufferStatus(GL_FRAMEBUFFER) != GL_FRAMEBUFFER_COMPLETE) throw std::runtime_error("This graphics chip can't draw into a picture like that");
    }
    void free() {
        if (frame) glDeleteFramebuffers(1, &frame), glDeleteTextures(1, &colour);
        if (depth) glDeleteRenderbuffers(1, &depth);
        frame = colour = depth = 0, w = h = 0;
    }
};

// Where a visual should put its picture.
struct Screen { GLuint frame; int w, h; };

inline void fill() { // over the whole picture; the shaders make the corners themselves
    static GLuint nothing = 0;
    if (!nothing) glGenVertexArrays(1, &nothing);
    glBindVertexArray(nothing);
    glDrawArrays(GL_TRIANGLES, 0, 3);
}
constexpr const char* FLAT = R"(#version 300 es
out vec2 v; void main(){ v=vec2((gl_VertexID<<1)&2,gl_VertexID&2); gl_Position=vec4(v*2.-1.,0.,1.); })";
