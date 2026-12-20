#!/usr/bin/env bash
# Exercise a private copy of an extracted Linux package without signing in.
set -euo pipefail
: "${DISPLAY:?Use an X11 or XWayland session}"
here=$(dirname "$(realpath "$0")")
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
cp -a "${1:?Path to extracted opt/felzy-beta}" "$work/runtime"
cd "$work"
export XDG_CONFIG_HOME=$work/config XDG_CACHE_HOME=$work/cache XDG_DATA_HOME=$work/data
export FELZY_EMBED_CLIP=$work/clip.mp4
ffmpeg -loglevel error -f lavfi -i testsrc2=s=640x360:r=24 -t 12 -c:v libx264 "$FELZY_EMBED_CLIP"
cd runtime/resources/app
cp "$here/test-linux-embed.cjs" "$here/test-linux-x11.py" .
python3 - <<'PY'
import json, pathlib
path = pathlib.Path("package.json")
config = json.loads(path.read_text())
config["main"] = "test-linux-embed.cjs"
path.write_text(json.dumps(config))
PY
timeout 45 ../../launch
