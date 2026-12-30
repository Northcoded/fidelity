#!/usr/bin/env bash
# Tries native Fidelity on a Raspberry Pi that already runs the normal one. Installs nothing: it's one folder.
#   curl -fsSL https://raw.githubusercontent.com/Northcoded/fidelity/native-first/native/try.sh | bash
# To remove it:  rm -r ~/.local/share/fidelity-native
set -euo pipefail

main() {
  if [ "$(id -u)" = 0 ]; then echo "Run this as your normal user, not with sudo." >&2; exit 1; fi
  if [ "$(uname -m)" != aarch64 ] || [ "$(getconf LONG_BIT)" != 64 ]; then
    echo "This trial is only made for 64-bit Raspberry Pi OS. This is $(uname -m), $(getconf LONG_BIT)-bit." >&2; exit 1
  fi
  local folder="$HOME/.local/share/fidelity-native" from="https://github.com/Northcoded/fidelity/releases/download/native-trial" work
  work="$(mktemp -d)"
  trap "rm -rf '$work'" EXIT
  echo "Fetching native Fidelity..."
  curl -fsSL -o "$work/fidelity-native-arm64.tar.gz" "$from/fidelity-native-arm64.tar.gz"
  curl -fsSL -o "$work/sum" "$from/fidelity-native-arm64.tar.gz.sha256"
  (cd "$work" && sha256sum -c --quiet sum)
  mkdir -p "$folder"
  tar -xzf "$work/fidelity-native-arm64.tar.gz" -C "$folder"
  if ldd "$folder/fidelity-native" | grep -q "not found"; then
    echo "This Pi is missing something native Fidelity needs:" >&2
    ldd "$folder/fidelity-native" | grep "not found" >&2
    echo "This usually fixes it:  sudo apt install libgles2 libegl1" >&2; exit 1
  fi
  export XDG_RUNTIME_DIR="${XDG_RUNTIME_DIR:-/run/user/$(id -u)}"
  if [ -r /dev/tty ]; then python3 "$folder/try.py" < /dev/tty; else python3 "$folder/try.py" < /dev/null; fi
}
main
