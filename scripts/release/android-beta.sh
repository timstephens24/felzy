#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/../.."
[[ "$1" =~ ^[1-9][0-9]{0,2}$ ]]
version=1.0.1-beta.1
flags=(-Pfelzy.betaVersion="$version" -Pfelzy.betaBuild="$1")
out=$PWD/beta-output
if [[ ${2:-} == stable ]]; then
  version=1.0.1
  flags=(-PfelzyStable=true)
  out=$PWD/stable-output
fi
mkdir "$out"
python3 scripts/release/package_android_beta.py validate --version "$version" --build "$1"
bash gradlew --no-daemon --no-configuration-cache -I build/client/android/export.gradle \
  :shared:exportLabCore :shared:jvmTest --tests '*ProviderBackendTest'
if [[ ${GITHUB_ACTIONS:-} == true ]]; then df -h .; free -h; fi
cd build/client
bash android/prepare-core.sh
npm ci --legacy-peer-deps --no-audit --no-fund
for abi in armeabi-v7a arm64-v8a x86_64; do
  JAVA_HOME="${JAVA_HOME_21_X64:-$JAVA_HOME}" gradle -p android :app:assembleRelease "${flags[@]}" -PreactNativeArchitectures="$abi"
  apk="$out/felzy-$abi-unsigned.apk"
  staged="android/build/verified/$abi"
  mkdir -p "$staged"
  cp android/app/build/outputs/apk/release/{app-release-unsigned.apk,output-metadata.json} "$staged/"
  cp "$staged/app-release-unsigned.apk" "$apk"
  python3 check-package.py android "$apk"
  python3 - "$apk" "$abi" "$1" "$version" <<'PY'
import json, sys, zipfile
from pathlib import Path
sys.path.insert(0, '../../scripts/release')
from package_android_beta import verify_apk
# A second React runtime breaks hooks on launch even when Gradle succeeds.
source_map = Path("android/app/build/generated/sourcemaps/react/release/index.android.bundle.map")
sources = json.loads(source_map.read_bytes())["sources"]
if any("portable/node_modules/" in name.replace(chr(92), "/") for name in sources):
    raise SystemExit("Android bundled dependencies from the nested portable toolchain")
abi = sys.argv[2]
directory = Path('android/build/verified') / abi
verify_apk(directory / 'app-release-unsigned.apk', Path('android/generated/playback.aar'),
           directory / 'output-metadata.json', sys.argv[4], int(sys.argv[3]), abi)
with zipfile.ZipFile(sys.argv[1]) as apk:
    if {p.split('/')[1] for p in apk.namelist() if p.startswith('lib/')} != {sys.argv[2]}:
        raise SystemExit("Unexpected APK architectures")
PY
done
