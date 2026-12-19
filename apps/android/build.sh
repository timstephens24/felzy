#!/usr/bin/env bash
# Run from a Linux checkout or a copy on the WSL Linux filesystem.
set -euo pipefail
cd "$(dirname "$0")"
[[ ${1:-android} == android ]] || { echo "Use android" >&2; exit 2; }
node prepare-branding.cjs
bash android/prepare-core.sh
npm ci --prefix portable --legacy-peer-deps --no-audit --no-fund
node portable/build-watch.cjs
: "${ANDROID_HOME:?Set the Linux SDK path}"
npm ci --legacy-peer-deps --no-audit --no-fund
gradle -p android :app:assembleRelease \
    -PreactNativeArchitectures="${ABIS:-armeabi-v7a,x86_64}" --max-workers=6
