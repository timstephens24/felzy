#!/usr/bin/env bash
# Run from the extracted kit after installing Felzy on the paired TV.
set -euo pipefail
cd "$(dirname "$0")"
: "${TV_DEVICE:?Set TV_DEVICE to the paired Apple TV identifier}"
: "${TV_TEAM:?Set TV_TEAM to the development signing team}"
export TV_DEVICE TV_TEAM LANG=en_US.UTF-8 LC_ALL=en_US.UTF-8
case "${1:-home}" in
  home|home-playback) ;;
  *) echo "Use home or home-playback" >&2; exit 2 ;;
esac
udid=$(xcrun devicectl device info details --device "$TV_DEVICE" --json-output - |
  python3 -c 'import sys,json; h=json.load(sys.stdin)["result"]["hardwareProperties"]
if h.get("reality") != "physical" or not h["productType"].startswith("AppleTV"): sys.exit("Select a physical Apple TV")
print(h["udid"])')
ruby remote.rb
results=$(mktemp -d "$PWD/comparison.XXXXXX")
echo "Local results in $results"
cmd=(xcodebuild -project Remote.xcodeproj -scheme FelzyRemote -destination "platform=tvOS,id=$udid"
     -derivedDataPath "$PWD/RemoteBuild" -allowProvisioningUpdates)
"${cmd[@]}" build-for-testing
if [[ "${1:-home}" == home-playback ]]; then
  exec "${cmd[@]}" test-without-building -parallel-testing-enabled NO \
    -only-testing:FelzyRemote/Remote/testSharedPlaybackReact -resultBundlePath "$results/home-playback.xcresult"
fi
if [[ "${1:-home}" == home ]]; then
  exec "${cmd[@]}" test-without-building -parallel-testing-enabled NO \
    -only-testing:FelzyRemote/Remote/testSharedHomeReact -resultBundlePath "$results/home.xcresult"
fi
