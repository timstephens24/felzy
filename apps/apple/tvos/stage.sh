#!/usr/bin/env bash
# Stage the shared React client.
set -euo pipefail
cd "$(dirname "$0")/../.."
mkdir -p build
out=$(mktemp -d "$PWD/build/AppleTV.XXXXXX")
mkdir -p "$out/portable/tvos"
cp portable/tvos/{Plex.swift,Plex.h,Library.swift} "$out/portable/tvos/"
cp portable/tvos/{mac.sh,Remote.m,remote.rb,remote-test.sh} "$out/"
(
  cd portable
  node test-home.cjs
  node test-remote.cjs
  node host.cjs tvos "$out/rn"
)
cd "$out"
test ! -e rn/App.js
(cd rn && npm install --package-lock-only --ignore-scripts --legacy-peer-deps --no-audit --no-fund)
mkdir Felzy-AppleTV
mv portable rn mac.sh Remote.m remote.rb remote-test.sh Felzy-AppleTV/
tar -czf ../Felzy-AppleTV.tar.gz Felzy-AppleTV
echo "Staged build/Felzy-AppleTV.tar.gz"
