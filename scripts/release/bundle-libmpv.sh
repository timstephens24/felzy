#!/bin/bash
# Private packaging from the IINA 1.5.2 dependency set. Requires macOS 7zz.
set -euo pipefail
dest=${1:?Contents/Frameworks/FelzyMPV required}
cpu=${2:?arm64 or x86_64 required}
case "$cpu" in arm64|x86_64) ;; *) exit 2 ;; esac
command -v 7zz >/dev/null || { echo '7zz is required for read-only DMG extraction' >&2; exit 1; }
fetch() {
  local url=$1 file=$2 sha=$3
  if [[ ! -f "$file" ]]; then
    curl -fsSL --retry 3 "$url" -o "$file.part.$$"
    mv "$file.part.$$" "$file"
  fi
  echo "$sha  $file" | shasum -a 256 -c -
}

archive=IINA.v1.5.2.dmg
url="https://github.com/iina/iina/releases/download/v1.5.2/$archive"
digest=59f72c0ce3d70f929ced4e4343124705db55fb2aa1acf46d7c8dd1e5b7134b17
fetch "$url" "$archive" "$digest"
headers="$PWD/mpv-headers-$cpu/mpv"
notices="$dest/../../Resources/app/licenses/libmpv"
mkdir -p "$dest" "$headers" "$notices"
ditto "$(dirname "$0")/iina-notices" "$notices/iina"
source=https://raw.githubusercontent.com/mpv-player/mpv/v0.41.0
header() {
  fetch "$source/include/mpv/$1.h" "$headers/$1.h" "$2"
}
header client 3c073236a09cb456c6e80587d5523c8771c32fb22ca014e0f99cc3d43905b75c
header render 192691941602052f00df0587f126246c48785a1cf21de68d22a92ea1908d1c55
header render_gl 48662c0ed9872a14dd9e1684105c97f69f94a0414709c254c5d372adc41d2e69
header stream_cb 188e58b6d14383e15a5dffdc4ecebbdfbf2e412b9c099ff21b571f747a8ce32d
tmp=$(mktemp -d "$PWD/.iina.XXXXXXXX")
trap 'rm -f "$tmp"/*.dylib; rmdir "$tmp"' EXIT
7zz e "-o$tmp" "$archive" 'IINA/IINA.app/Contents/Frameworks/lib*.dylib' >/dev/null
libs=("$tmp"/*.dylib)
[[ ${#libs[@]} == 44 ]]
python3 - "$notices/iina" "$tmp" <<'PY'
from pathlib import Path
import json, sys
root, extracted = map(Path, sys.argv[1:])
entries = json.loads((root / "sources.json").read_text(encoding="utf-8"))
listed = [name for item in entries for name in item.get("dylibs", [])]
if sorted(listed) != sorted(p.name for p in extracted.glob("*.dylib")):
    raise SystemExit("Native library inventory differs from the audited IINA release")
for item in entries:
    if not item["notices"] or not all((root / n).is_file() and (root / n).stat().st_size for n in item["notices"]):
        raise SystemExit("Missing notice for " + item["name"])
PY
for input in "${libs[@]}"; do
  dylib="$dest/${input##*/}"
  lipo "$input" -thin "$cpu" -output "$dylib"
  if [[ ${input##*/} == libmpv.2.dylib ]]; then
    install_name_tool -add_rpath @loader_path "$dylib"
  fi
  lipo -verify_arch "$cpu" "$dylib"
  codesign --force --sign - --timestamp=none "$dylib"
  codesign --verify --strict "$dylib"
done
if [[ $(uname -m) == "$cpu" ]]; then
  python3 - "$dest" <<'PY'
import ctypes, os, sys
folder = os.path.abspath(sys.argv[1])
mpv = ctypes.CDLL(os.path.join(folder, "libmpv.2.dylib"))
mpv.mpv_client_api_version.restype = ctypes.c_ulong
if mpv.mpv_client_api_version() != (2 << 16 | 5):
    raise SystemExit("Unexpected libmpv client API")
codec = ctypes.CDLL(os.path.join(folder, "libavcodec.63.dylib"))
codec.avcodec_license.restype = ctypes.c_char_p
if codec.avcodec_license() != b"GPL version 2 or later":
    raise SystemExit("Unexpected FFmpeg license")
print("Loaded libmpv API 2.5, FFmpeg GPLv2+")
PY
fi
fetch "$source/Copyright" "$notices/mpv-Copyright" bfe9ee4cceabcb8ecbfadf208d04156f73d801e6a57369a5606bb8341e204a23
fetch "$source/LICENSE.GPL" "$notices/LICENSE.GPL" edaef632cbb643e4e7a221717a6c441a4c1a7c918e6e4d56debc3d8739b233f6
fetch https://raw.githubusercontent.com/FFmpeg/FFmpeg/n9.0.1/COPYING.GPLv2 "$notices/FFmpeg-GPLv2" 8177f97513213526df2cf6184d8ff986c675afb514d4e68a404010521b880643
fetch https://raw.githubusercontent.com/LuaJIT/LuaJIT/b82d612fe6d4d9901e63cb9fb9d7ddd201b03180/COPYRIGHT "$notices/LuaJIT-COPYRIGHT" 6cda3076a8c09b31bb1f90da614ea89e7ee194589626eeac613e522849604e47
cat > "$notices/source.txt" <<EOF
IINA 1.5.2 dependency set, without the IINA application
$url
SHA256 $digest
https://github.com/iina/deps-buildscripts/tree/253bbaab26b0404a954d3caf70423c24245165e5
mpv 0.41.0, GPLv2 or later
https://github.com/mpv-player/mpv/tree/v0.41.0
FFmpeg 9.0.1, GPLv2 or later
https://github.com/FFmpeg/FFmpeg/tree/n9.0.1
LuaJIT 2.1, MIT
https://github.com/LuaJIT/LuaJIT
Libraries extracted for $cpu, libmpv search path adjusted and local signatures applied.
Local testing only pending full third-party notices and corresponding source verification.
EOF
