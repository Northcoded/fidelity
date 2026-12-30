#!/usr/bin/env bash
# Tries native Fidelity on a Raspberry Pi that already runs the normal one. Installs nothing: it's one folder.
#   curl -fsSL https://raw.githubusercontent.com/Northcoded/fidelity/native-first/native/try.sh | bash
# That one ends when you close the window. To leave it on until the Pi restarts, or until you stop it:
#   curl -fsSL ... | bash -s stay
#   curl -fsSL ... | bash -s stop
# To remove it:  rm -r ~/.local/share/fidelity-native
set -euo pipefail

main() {
  if [ "$(id -u)" = 0 ]; then echo "Run this as your normal user, not with sudo." >&2; exit 1; fi
  if [ "$(uname -m)" != aarch64 ] || [ "$(getconf LONG_BIT)" != 64 ]; then
    echo "This trial is only made for 64-bit Raspberry Pi OS. This is $(uname -m), $(getconf LONG_BIT)-bit." >&2; exit 1
  fi
  export XDG_RUNTIME_DIR="${XDG_RUNTIME_DIR:-/run/user/$(id -u)}"
  local was=0
  if systemctl --user is-active --quiet fidelity-native.service; then
    was=1
    systemctl --user stop fidelity-native.service # it puts the web version back
  fi
  if [ "${1:-}" = stop ]; then
    [ $was = 1 ] && echo "Native Fidelity is off, and the web version is back." || echo "Native Fidelity wasn't on."
    return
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
  rm -f "$folder/try.py" # from the first trial
  if ldd "$folder/fidelity-native" | grep -q "not found"; then
    echo "This Pi is missing something native Fidelity needs:" >&2
    ldd "$folder/fidelity-native" | grep "not found" >&2
    echo "This usually fixes it:  sudo apt install libgles2 libegl1" >&2; exit 1
  fi
  if [ "${1:-}" = stay ]; then
    # Its own service, so that it doesn't end with this window. Whatever happens to it, the web version comes back.
    systemd-run --user --quiet --collect --unit=fidelity-native -p TimeoutStopSec=25 -p ExecStopPost="systemctl --user start fidelity-tv.service" \
      --setenv=FIDELITY_WAS_ON=1 python3 "$folder/app.py"
    echo "Native Fidelity is on the TV, and stays on until the Pi restarts. To stop it, choose Web version in its menu, or run:"
    echo "  systemctl --user stop fidelity-native"
  else
    echo "Ctrl+C here brings the web version back."
    python3 "$folder/app.py" < /dev/null
  fi
}
main "$@"
