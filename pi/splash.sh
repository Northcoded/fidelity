#!/usr/bin/env bash
# Opt-in only. Leave firmware, display detection and the boot command line alone.
set -euo pipefail
cd "$(dirname "$0")"
saved=/var/lib/fidelity-previous-theme
case "${1:-}" in
  install)
    grep -qw splash /proc/cmdline || { echo "This Pi has no splash boot option."; exit 1; }
    previous=$(plymouth-set-default-theme)
    if [[ ! -e "$saved" && -n "$previous" && "$previous" != fidelity ]]; then
      printf '%s\n' "$previous" > "$saved"
    fi
    install -d /usr/share/plymouth/themes/fidelity
    install -m 644 splash/{fidelity.plymouth,fidelity.script,logo.png} /usr/share/plymouth/themes/fidelity/
    plymouth-set-default-theme -R fidelity ;;
  restore)
    [[ -s "$saved" ]] || { echo "No previous theme saved."; exit 1; }
    plymouth-set-default-theme -R "$(cat "$saved")"
    rm "$saved" ;;
  *) echo "Use sudo bash pi/splash.sh install or restore"; exit 1 ;;
esac
