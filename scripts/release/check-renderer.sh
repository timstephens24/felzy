#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/../.."
python3 scripts/client/stage.py
cd build/client/portable
npm ci --legacy-peer-deps --no-audit --no-fund
node web.cjs
node build-watch.cjs
node test-production.cjs --built
node test-desktop-host.cjs
node test-unix-mpv.cjs
node test-accounts.cjs
node test-local-profiles.cjs
node test-home.cjs
node test-frame-report.cjs
node test-remote.cjs
browser=${CHROME_BIN:-$(command -v google-chrome)}
node test-profile-ui.cjs "$browser"
node test-signin.cjs "$browser"
node test-resume.cjs "$browser"
node test-mobile.cjs "$browser"
node test-music.cjs "$browser"
node test-settings.cjs
