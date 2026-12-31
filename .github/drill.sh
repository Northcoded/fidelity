#!/usr/bin/env bash
# For GitHub: the real updater, launcher, server and native program, in a pretend home, drawing without a desktop.
# Then: fidelity drill, which breaks them one at a time.
set -euo pipefail
here="$PWD"
home="$(mktemp -d)"
[ -n "$home" ] && [ -f "$here/fidelity-native-arm64.tar.gz" ]
mkdir -p "$home/tools" "$home/builds" "$home/source" "$home/pack"
printf '#!/bin/sh\nexit 0\n' > "$home/tools/systemctl" # the loop below does what the server's service does
chmod +x "$home/tools/systemctl"

git archive HEAD | tar -x -C "$home/source"
git -C "$home/source" init -q -b main
git -C "$home/source" add -A
git -C "$home/source" -c user.name=t -c user.email=t@t commit -q -m drill
version="$(git -C "$home/source" rev-parse HEAD)"
tar -xzf "$here/fidelity-native-arm64.tar.gz" -C "$home/pack"
echo "$version" > "$home/pack/VERSION"
tar -czf "$home/builds/$version.tar.gz" -C "$home/pack" .
sha256sum "$home/builds/$version.tar.gz" > "$home/builds/$version.tar.gz.sha256"

export HOME="$home" PATH="$home/tools:$PATH" FIDELITY_SOURCE="$home/source" FIDELITY_BUILDS="file://$home/builds" FIDELITY_RUN="$home/run"
export FIDELITY_DIRECT=1 FIDELITY_PORT=8095 SDL_AUDIODRIVER=dummy
base="$home/.local/share/fidelity"
python3 .github/drill_install.py
(while true; do
  python3 "$base/current/server.py" --app "$base/current/app" --covers "$home/fidelity-covers" --state "$base/state" --port 8095 || true
  sleep 2
done) > "$home/server.log" 2>&1 &
python3 pi/fidelity.py tv > "$home/tv.log" 2>&1 &
sleep 25
result=0
python3 pi/fidelity.py drill || result=$?
echo "--- what the launcher said"
cat "$home/tv.log"
exit $result
