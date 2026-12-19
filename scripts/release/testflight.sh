#!/bin/bash
# Local signed archive. Upload requires a separate explicit invocation.
set -euo pipefail
cd "$(dirname "$0")/../.."
case "${1:-}" in
  ios) platform=iOS; host=${FELZY_IOS_HOST:?}; suffix=mobile ;;
  tvos) platform=tvOS; host=${FELZY_TVOS_HOST:?}; suffix=tvoslab ;;
  *) echo "Usage: $0 ios|tvos BUILD archive|upload-testflight" >&2; exit 2 ;;
esac
build=${2:?}
mode=${3:?}
[[ $build =~ ^[1-9][0-9]{0,8}$ && $host = /* && ${APPLE_TEAM_ID:?} =~ ^[A-Z0-9]{10}$ ]]
[[ "$mode" == archive || "$mode" == upload-testflight ]]
out="$PWD/build/testflight/$1-$build"
archive="$out/Felzy.xcarchive"
app="$archive/Products/Applications/FelzyPortable.app"
revision=$(git rev-parse HEAD)
test -z "$(git status --porcelain --untracked-files=no)"
if [[ "$mode" == archive ]]; then
  test ! -e "$out"
  mkdir -p "$out"
  # Refresh the disposable host and validate the unsigned app before signing.
  bash scripts/release/apple-beta.sh "$1" "$host" "$out/check" "$build"
  xcodebuild -workspace "$host/ios/FelzyPortable.xcworkspace" -scheme FelzyPortable \
    -configuration Release -destination "generic/platform=$platform" \
    -archivePath "$archive" DEVELOPMENT_TEAM="$APPLE_TEAM_ID" CODE_SIGN_STYLE=Automatic \
    CURRENT_PROJECT_VERSION="$build" MARKETING_VERSION=1.0.0 archive
  printf '%s' "$revision" > "$out/revision"
fi
test "$(cat "$out/revision")" = "$revision"
test "$(plutil -extract CFBundleIdentifier raw "$app/Info.plist")" = "com.timstephens24.felzy.$suffix"
test "$(plutil -extract CFBundleVersion raw "$app/Info.plist")" = "$build"
test "$(plutil -extract FelzyBetaVersion raw "$app/Info.plist")" = 1.0.0-beta.6
codesign --verify --deep --strict "$app"
python3 scripts/client/check-package.py apple "$app"
if [[ "$mode" == upload-testflight ]]; then
  # Use the team selected locally. Never use a legacy team's export settings.
  options="$out/Upload.plist"
  plutil -create xml1 "$options"
  plutil -insert method -string app-store-connect "$options"
  plutil -insert destination -string upload "$options"
  plutil -insert teamID -string "$APPLE_TEAM_ID" "$options"
  plutil -insert signingStyle -string automatic "$options"
  plutil -insert manageAppVersionAndBuildNumber -bool NO "$options"
  xcodebuild -exportArchive -archivePath "$archive" -exportOptionsPlist "$options" \
    -exportPath "$out/export" -allowProvisioningUpdates
fi
