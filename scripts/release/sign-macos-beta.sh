#!/bin/bash
# Sign only the local desktop beta. Never select a distribution identity.
set -euo pipefail
app=${1:?path to Felzy Beta.app}
id=com.timstephens24.felzy.desktoplab
[[ $(plutil -extract CFBundleIdentifier raw "$app/Contents/Info.plist") == "$id" ]]
[[ $(plutil -extract CFBundleExecutable raw "$app/Contents/Info.plist") == "Felzy Beta" ]]
if [[ ${FELZY_MAC_SIGNING:-development} == adhoc ]]; then
    identity=-
else
    identities=$(security find-identity -v -p codesigning | awk '/"Apple Development:/{print $2}')
    identity=${FELZY_MAC_IDENTITY:-$identities}
    if [[ ! $identity =~ ^[[:xdigit:]]{40}$ ]] || ! grep -Fqx "$identity" <<< "$identities"; then
        echo "Select one valid Apple Development fingerprint with FELZY_MAC_IDENTITY" >&2
        exit 1
    fi
fi
sign() { codesign --force --timestamp=none --sign "$identity" "$1"; }
for binary in "$app"/Contents/Frameworks/FelzyMPV/*.dylib \
    "$app/Contents/Resources/app/player/FelzyVideo.node" \
    "$app/Contents/Resources/app/player/FelzyDisplay"; do
    sign "$binary"
done
# The upstream Electron bundle includes nested frameworks and helper apps.
codesign --deep --force --timestamp=none --sign "$identity" "$app"
# Deep signing rewrites the dylibs. Seal their final hashes with an outer-only
# signature so the manifest and the binaries describe the same build.
libs="$app/Contents/Frameworks/FelzyMPV"
notices="$app/Contents/Resources/app/licenses/libmpv"
(cd "$libs" && LC_ALL=C shasum -a 256 *.dylib) > "$notices/libraries.sha256"
sign "$app"
codesign --verify --strict --deep "$app"
(cd "$libs" && shasum -a 256 -c -) < "$notices/libraries.sha256"
if [[ $identity != - ]]; then
    codesign --verify -R="anchor apple generic and identifier \"$id\" and certificate leaf = H\"$identity\"" "$app"
fi
