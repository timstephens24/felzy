#!/usr/bin/env bash
# Build the React client for Apple TV.
set -euo pipefail
export FELZY_TV_BUILD=${FELZY_TV_BUILD:-111}
[[ "$FELZY_TV_BUILD" =~ ^[1-9][0-9]*$ ]] || { echo "Use a positive tvOS build number" >&2; exit 2; }
cd "$(dirname "$0")"
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
export LANG=en_US.UTF-8 LC_ALL=en_US.UTF-8
[[ $(uname -s) == Darwin ]] || { echo 'Run this script on the Mac with Xcode.' >&2; exit 1; }
mode=${1:-check}
case "$mode" in
  check|build|install) ;;
  *) echo 'Use check, build or install' >&2; exit 2 ;;
esac
xcodebuild -version
xcrun --sdk appletvos --show-sdk-version
xcrun --find devicectl >/dev/null
ruby -rxcodeproj -e 'puts "xcodeproj #{Xcodeproj::VERSION}"'
cmp portable/tvos/Plex.swift rn/ios/FelzyPortable/Plex.swift
cmp portable/tvos/Library.swift rn/ios/FelzyPortable/Library.swift
cmp portable/tvos/Plex.h rn/ios/FelzyPortable/Plex.h
tools=(node npm pod)
for tool in "${tools[@]}"; do
  command -v "$tool" >/dev/null || { echo "Missing $tool" >&2; exit 1; }
done
node -e 'if (+process.versions.node.split(".")[0]<22) throw Error("Use Node 22 or newer")'
test ! -e rn/App.js
if [[ "$mode" == check ]]; then
  xcrun devicectl list devices
  exit 0
fi
sign=(CODE_SIGNING_ALLOWED=NO)
if [[ "$mode" == install ]]; then
  : "${TV_DEVICE:?Set TV_DEVICE to the paired Apple TV identifier}"
  : "${TV_TEAM:?Set TV_TEAM to the development team selected in Xcode}"
  sign=(CODE_SIGN_STYLE=Automatic "DEVELOPMENT_TEAM=$TV_TEAM" "CODE_SIGN_IDENTITY=Apple Development" -allowProvisioningUpdates)
fi
(
  cd rn
  npm ci --legacy-peer-deps --no-audit --no-fund
  # The CocoaPods CDN can redirect to a host unavailable on the build LAN.
  # Limit the optional mirror to the pinned RN template's one external spec.
  if [[ "${FELZY_SOCKETROCKET_GITHUB:-0}" == 1 ]]; then
    curl -fsSL --retry 2 https://raw.githubusercontent.com/CocoaPods/Specs/master/Specs/a/9/3/SocketRocket/0.7.1/SocketRocket.podspec.json \
      -o ios/SocketRocket.podspec.json
    echo '9436143c757b9069aee832c7d0126caee5cb3256ae0d8a02dd00c73c4f99a732  ios/SocketRocket.podspec.json' | shasum -a 256 -c -
    ruby - <<'RUBY'
file = 'node_modules/react-native/scripts/react_native_pods.rb'
text = File.read(file)
source = %q{pod 'SocketRocket', "~> #{Helpers::Constants::socket_rocket_config[:version]}", :modular_headers => true}
abort 'Unexpected SocketRocket dependency' unless text.scan(source).size == 1
File.write(file, text.sub(source, "pod 'SocketRocket', :podspec => './SocketRocket.podspec.json', :modular_headers => true"))
RUBY
  fi
  export NODE_BINARY="$(command -v node)"
  printf 'export NODE_BINARY="%s"\n' "$NODE_BINARY" > ios/.xcode.env.local
  ruby plex-project.rb
  (cd ios && pod install)
  xcodebuild -workspace ios/FelzyPortable.xcworkspace -scheme FelzyPortable \
    -configuration Release -sdk appletvos -destination 'generic/platform=tvOS' \
    -derivedDataPath "$PWD/output" "${sign[@]}" build
)
rn=rn/output/Build/Products/Release-appletvos/FelzyPortable.app
test -f "$rn/main.jsbundle"
[[ $(plutil -extract CFBundleVersion raw "$rn/Info.plist") == "$FELZY_TV_BUILD" ]]
test ! -e "$rn/assets/generated/sample.mp4"
test ! -e "$rn/assets/generated/atlas.png"
plutil -extract NSLocalNetworkUsageDescription raw "$rn/Info.plist" >/dev/null
if [[ "$mode" == install ]]; then
  codesign --verify --strict "$rn"
  xcrun devicectl device install app --device "$TV_DEVICE" "$rn"
fi
echo "Verified Apple TV app ($mode)"
