#!/bin/bash
set -euo pipefail
root=$PWD
export FELZY_BETA_VERSION=1.0.0-beta.6
export FELZY_TV_BUILD=$((111 + BETA_BUILD))
host=$RUNNER_TEMP/rn
cd build/client/portable
node host.cjs tvos "$host"
cd "$host"
npm install --legacy-peer-deps --no-audit --no-fund
gem install --user-install xcodeproj --no-document
export FELZY_MPV_PACKAGES=$RUNNER_TEMP/swift
checkout=$FELZY_MPV_PACKAGES/checkouts/mpv-build
url=https://github.com/$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["repo"])' "$root/mpv-build.lock.json")
pin=$(awk '/^revision:/ {print $2}' mpv.yml)
[[ "$pin" =~ ^[0-9a-f]{40}$ ]]
git init "$checkout"
git -C "$checkout" fetch --depth=1 "$url" "$pin"
git -C "$checkout" checkout FETCH_HEAD
# SwiftPM verifies the binary checksums in the pinned package on hosted builds.
cp -R "$checkout" MPVKit
printf %s "$(git -C "$checkout" rev-parse HEAD)" > MPVKit/.revision
ruby plex-project.rb
number=$FELZY_TV_BUILD
if [[ "$TARGET" == ios ]]; then
  number=$((329 + BETA_BUILD))
  python3 "$root/apps/apple/mobile/ios.py" "$host" "$RUNNER_TEMP/mobile" "$host/generated/felzy-mark.png"
  host=$RUNNER_TEMP/mobile
  cd "$host"
fi
printf 'export NODE_BINARY="%s"\n' "$(command -v node)" > ios/.xcode.env.local
(cd ios && pod install)
cd "$root"
bash scripts/release/apple-beta.sh "$TARGET" "$host" "$RUNNER_TEMP/device" "$number"
mkdir beta-output
ditto -c -k --keepParent "$RUNNER_TEMP/device/FelzyPortable.app" "beta-output/$TARGET-unsigned.zip"
