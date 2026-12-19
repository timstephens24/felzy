#!/usr/bin/env bash
set -euo pipefail
dest=android/generated
mkdir -p "$dest"
test -f "$dest/runtime/felzy-core.jar" || { echo 'Run :shared:exportLabCore first' >&2; exit 1; }
aar="${FELZY_MPV_AAR:?Supply the locally built mpv-android-fel.aar}"
hash="${FELZY_MPV_SHA256:?Supply its SHA-256}"
echo "$hash  $aar" | sha256sum -c -
cp "$aar" "$dest/playback.aar"
unzip -p "$aar" classes.jar > "$dest/api.jar"
