#!/bin/bash
# Local desktop beta. No distribution, provisioning profile or notarization.
set -euo pipefail
payload=${1:?provide the staged desktop app directory}
icon=${2:?provide assets/branding/felzy-beta-app-icon.png}
arch=${3:?specify arm64 or x64}
out=${4:?provide a fresh output directory}
case "$arch" in
  arm64) digest=6ccded869a1211225ae94258a0988429fe02aedbdafd979e09fb91c9445a01b3 ;;
  x64) digest=1c1610dd4f2176690ad8b89a4db62f1beef155c05db372bd5c5c4493f5bc3091 ;;
  *) exit 2 ;;
esac
for file in desktop.cjs unix-mpv.cjs accounts.cjs serverAddress.js package.json web/account.js web/app.js cast/shared-jvm.jar; do test -s "$payload/$file"; done
test -f "$icon"
version=$(plutil -extract version raw "$payload/package.json")
[[ "$version" =~ ^1\.0\.0-beta\.([1-9][0-9]*)(\.([1-9][0-9]*))?$ ]]
beta=${BASH_REMATCH[1]}
hotfix=${BASH_REMATCH[3]:-0}
build=$(plutil -extract buildNumber raw "$payload/package.json")
[[ $build =~ ^[1-9][0-9]?$ ]]
mkdir "$out"
zip="electron-v45.7.0-darwin-$arch.zip"
if [[ ! -f "$zip" ]]; then
  curl -fSL --retry 3 "https://github.com/electron/electron/releases/download/v45.7.0/$zip" -o "$zip"
fi
echo "$digest  $zip" | shasum -a 256 -c -
ditto -xk "$zip" "$out/runtime"
mkdir "$out/image"
app="$out/image/Felzy Beta.app"
mv "$out/runtime/Electron.app" "$app"
r="$app/Contents/Resources"
rm "$r/default_app.asar"
ditto "$payload" "$r/app"
cpu=$arch
if [[ $arch == x64 ]]; then cpu=x86_64; fi
lib="$app/Contents/Frameworks/FelzyMPV"
bash "$(dirname "$0")/bundle-libmpv.sh" "$lib" "$cpu"
headers=node-v24.11.0-headers.tar.gz
if [[ ! -f "$headers" ]]; then
  curl -fsSL --retry 3 "https://nodejs.org/dist/v24.11.0/$headers" -o "$headers"
fi
echo "2ff9a57553fabfa0498ed7ecb853760006c795d544179c00bce329bb736d4530  $headers" | shasum -a 256 -c -
tar xzf "$headers" -C "$out" node-v24.11.0/include/node
addon="$r/app/player/FelzyVideo.node"
xcrun clang -target "$cpu-apple-macos15.0" -fobjc-arc -bundle -undefined dynamic_lookup \
  -I"$out/node-v24.11.0/include/node" -I"mpv-headers-$cpu" -framework Cocoa -framework OpenGL \
  "$(dirname "$0")/FelzyVideo.m" "$lib/libmpv.2.dylib" \
  -Wl,-rpath,@loader_path/../../../Frameworks/FelzyMPV -o "$addon"
codesign --force --sign - --timestamp=none "$addon"
codesign --verify --strict "$addon"
helper="$r/app/player/FelzyDisplay"
xcrun swiftc -target "$cpu-apple-macos13.0" -O "$(dirname "$0")/FelzyDisplay.swift" -o "$helper"
codesign --force --sign - --timestamp=none "$helper"
codesign --verify --strict "$helper"
if [[ $(uname -m) == "$cpu" ]]; then "$helper" --test; fi
cp "$out/runtime/LICENSE" "$out/runtime/LICENSES.chromium.html" "$r/"
plist="$app/Contents/Info.plist"
# Stock Electron reports app.isPackaged=false, selecting the development web path.
mv "$app/Contents/MacOS/Electron" "$app/Contents/MacOS/Felzy Beta"
plutil -replace CFBundleExecutable -string 'Felzy Beta' "$plist"
plutil -replace CFBundleIdentifier -string com.timstephens24.felzy.desktoplab "$plist"
plutil -replace CFBundleName -string 'Felzy Beta' "$plist"
plutil -replace CFBundleDisplayName -string 'Felzy Beta' "$plist"
plutil -replace NSLocalNetworkUsageDescription -string 'Felzy connects to nearby media servers and devices for playback, casting and profile sync.' "$plist"
# Both discovery names remain in use during the casting migration.
plutil -replace NSBonjourServices -json '["_felzy-cast._tcp","_plezy-cast._tcp"]' "$plist"
plutil -replace CFBundleShortVersionString -string 1.0.0 "$plist"
plutil -replace CFBundleVersion -string "$beta.$hotfix.$build" "$plist"
icons="$out/Felzy.iconset"
mkdir "$icons"
for n in 16 32 128 256 512; do
  sips -z "$n" "$n" "$icon" --out "$icons/icon_${n}x${n}.png" >/dev/null
  sips -z "$((2*n))" "$((2*n))" "$icon" --out "$icons/icon_${n}x${n}@2x.png" >/dev/null
done
iconutil -c icns "$icons" -o "$r/Felzy.icns"
plutil -replace CFBundleIconFile -string Felzy.icns "$plist"
bash "$(dirname "$0")/sign-macos-beta.sh" "$app"
test -n "$(plutil -extract NSLocalNetworkUsageDescription raw "$plist")"
test "$(plutil -extract NSBonjourServices.0 raw "$plist")" = '_felzy-cast._tcp'
test "$(plutil -extract NSBonjourServices.1 raw "$plist")" = '_plezy-cast._tcp'
test -x "$app/Contents/MacOS/$(plutil -extract CFBundleExecutable raw "$plist")"
test -s "$r/app/web/app.js"
ln -s /Applications "$out/image/Applications"
dmg="$out/Felzy-$version-$arch.dmg"
hdiutil create -volname 'Felzy Beta' -srcfolder "$out/image" -format UDZO -fs HFS+ "$dmg"
hdiutil verify "$dmg"
shasum -a 256 "$dmg"
