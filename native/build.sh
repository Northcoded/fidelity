#!/usr/bin/env bash
# Builds fidelity-native here. Needs g++, pkg-config, and the development files of SDL2 and OpenGL ES.
# SDL_FLAGS can point at an SDL2 of your own (the release builds one in, so that a Pi needs nothing installed).
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p out
python3 - <<'P'
import pathlib, re
text = pathlib.Path("../app/js/scenes/liquid.js").read_text()
shader = re.search(r"const SHADER = `\n(.*?)`;", text, re.S)[1]
pathlib.Path("src/liquid_shader.h").write_text(f'// Made by build.sh from app/js/scenes/liquid.js. Change that one.\nconstexpr const char* LIQUID = R"GLSL({shader})GLSL";\n')
P
g++ -std=c++17 -O2 -Wall -Wextra -Wno-missing-field-initializers ${CXXFLAGS:-} src/main.cpp -o out/fidelity-native ${SDL_FLAGS:-$(pkg-config --cflags --libs sdl2)} -lGLESv2 -lpthread -ldl ${LDFLAGS:-}
cp -r fonts out/
[ -z "${PROJECTM:-}" ] || cp "$PROJECTM" out/libprojectM-4.so.4
echo "native/out/fidelity-native"
