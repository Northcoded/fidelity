#!/usr/bin/env bash
# This was for trying native Fidelity. It's the real one now, so this puts that on, and it stays on and keeps itself up to date.
set -euo pipefail
curl -fsSL https://raw.githubusercontent.com/Northcoded/fidelity/main/pi/install.sh | bash
