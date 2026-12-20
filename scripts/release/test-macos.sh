#!/bin/bash
# Run the real host with a disposable profile and a synthetic local clip.
set -euo pipefail
app=${1:?path to the packaged app}
if ioreg -n Root -d1 | grep -F 'CGSSessionScreenIsLocked"=Yes' >/dev/null; then
  echo "Unlock the macOS session before running the visible playback checks." >&2
  exit 1
fi
codesign --verify --strict --deep "$app"
"$app/Contents/Resources/app/player/FelzyDisplay" --test
tmp=$(mktemp -d "${TMPDIR:-/tmp}/FelzyEmbed.XXXXXXXX")
trap 'rm -rf "$tmp"' EXIT
export FELZY_TEST_PROFILE="$tmp/profile"
mkdir "$FELZY_TEST_PROFILE"
unset FELZY_MPV ELECTRON_RUN_AS_NODE
export CLIP="$tmp/sample.mp4"
ffmpeg -loglevel error -f lavfi -i testsrc2=size=1280x720:rate=24 -f lavfi -i anullsrc \
  -t 8 -c:v libx264 -c:a aac "$CLIP"
copy="$tmp/Felzy Beta.app"
ditto "$app" "$copy"
payload="$copy/Contents/Resources/app"
mv "$payload/desktop.cjs" "$payload/desktop-host.cjs"
cp "$(dirname "$0")/test-macos-embed.cjs" "$payload/desktop.cjs"
here=$(dirname "$0")
headers=${NODE_INCLUDE_DIR:-$(dirname "$(command -v node)")/../include/node}
test -s "$headers/node_api.h" || { echo "Set NODE_INCLUDE_DIR to the Node headers" >&2; exit 1; }
xcrun clang -fobjc-arc -bundle -undefined dynamic_lookup -I"$headers" -framework Cocoa \
  -framework ScreenCaptureKit "$here/TestMacPicture.m" -o "$payload/TestMacPicture.node"
codesign --force --sign - --timestamp=none "$payload/TestMacPicture.node"
codesign --force --sign - --timestamp=none "$copy"
test "$(plutil -extract CFBundleExecutable raw "$copy/Contents/Info.plist")" = "Felzy Beta"
# Chromium may initialize its own encrypted cookie store independently of
# Electron safeStorage. Use a mock Keychain only in this disposable fixture.
"$copy/Contents/MacOS/Felzy Beta" --use-mock-keychain --user-data-dir="$tmp/profile"
