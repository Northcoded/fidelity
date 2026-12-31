#!/usr/bin/env bash
# Puts Fidelity on a Raspberry Pi running Raspberry Pi OS with desktop. Safe to run again.
#   curl -fsSL https://raw.githubusercontent.com/Northcoded/fidelity/main/pi/install.sh | bash
set -euo pipefail

main() {
  if [ "$(id -u)" = 0 ]; then
    echo "Run this as your normal user, not with sudo. It asks for your password when it needs to." >&2
    exit 1
  fi
  export XDG_RUNTIME_DIR="${XDG_RUNTIME_DIR:-/run/user/$(id -u)}"

  local missing=()
  command -v git >/dev/null || missing+=(git)
  if [ "$(uname -m)" = aarch64 ] && [ "$(getconf LONG_BIT)" = 64 ]; then # the native program, and your own videos
    ldconfig -p | grep -q libGLESv2.so.2 || missing+=(libgles2)
    ldconfig -p | grep -q libEGL.so.1 || missing+=(libegl1)
    command -v ffmpeg >/dev/null || missing+=(ffmpeg)
  else
    command -v chromium >/dev/null || command -v chromium-browser >/dev/null || missing+=(chromium)
  fi
  python3 -c "import ensurepip" 2>/dev/null || missing+=(python3-venv)
  if [ ${#missing[@]} -gt 0 ]; then
    echo "Installing ${missing[*]}..."
    sudo apt-get update -qq
    sudo apt-get install -y "${missing[@]}"
  fi

  # Where a browser shows it: let Fidelity's own page use the microphone without asking. No other site gets this.
  local policy='{ "AudioCaptureAllowedUrls": ["http://localhost:8080"] }'
  for dir in /etc/chromium/policies/managed /etc/chromium-browser/policies/managed; do
    sudo mkdir -p "$dir"
    echo "$policy" | sudo tee "$dir/fidelity.json" >/dev/null
  done
  # Keep the services running without anyone logged in, and the screen from going blank.
  sudo loginctl enable-linger "$(id -un)"
  if command -v raspi-config >/dev/null; then sudo raspi-config nonint do_blanking 1 || true; fi

  local source="${FIDELITY_SOURCE:-https://github.com/Northcoded/fidelity.git}" branch="${FIDELITY_BRANCH:-main}" work
  work="$(mktemp -d)"
  trap "rm -rf '$work'" EXIT
  git clone -q --depth 1 --branch "$branch" "$source" "$work/fidelity"
  python3 "$work/fidelity/pi/fidelity.py" install

  systemctl --user stop fidelity-native.service 2>/dev/null || true # the native trial, if it's on
  if [ -n "${WAYLAND_DISPLAY:-}${DISPLAY:-}" ] && [ -z "${SSH_CONNECTION:-}" ]; then
    python3 "$HOME/.local/bin/fidelity" tv-start
  elif [ -L "$HOME/.config/systemd/user/default.target.wants/fidelity-tv.service" ]; then # without a desktop
    python3 "$HOME/.local/bin/fidelity" restart
  elif systemctl --user show-environment | grep -qE '^(WAYLAND_DISPLAY|DISPLAY)='; then # over SSH, with the desktop running
    python3 "$HOME/.local/bin/fidelity" restart
    echo "Fidelity is opening on the TV. From now on it starts with the Pi and updates itself."
  else
    echo "Restart the Pi to see it on the TV:  sudo reboot"
  fi
  echo "Album covers go in $HOME/fidelity-covers, named like: Artist - Album (Year).jpg"
}

main "$@"
