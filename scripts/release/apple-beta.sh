#!/bin/bash
# Build from a dedicated prepared CocoaPods workspace. No device or network provisioning.
set -euo pipefail
cd "$(dirname "$0")/../../build/client/portable"
case "$1" in
  ios) sdk=iphoneos; platform=iOS; suffix=mobile ;;
  tvos) sdk=appletvos; platform=tvOS; suffix=tvoslab ;;
  *) exit 2 ;;
esac
host=$2
out=$3
build=$4
[[ $host = /* && $out = /* && $build =~ ^[1-9][0-9]{0,8}$ ]]
test -d "$host/ios/FelzyPortable.xcworkspace"
grep -Fq "PRODUCT_BUNDLE_IDENTIFIER = com.timstephens24.felzy.$suffix;" "$host/ios/FelzyPortable.xcodeproj/project.pbxproj"
test -f "$host/node_modules/react-native/package.json"
version=1.0.0-beta.8
root=$(cd ../../.. && pwd)
arch=IosArm64
if [[ "$sdk" == appletvos ]]; then arch=TvosArm64; fi
(cd "$root" && bash gradlew -Pfelzy.android=false ":shared:linkReleaseFramework$arch")
folder=iosArm64
if [[ "$sdk" == appletvos ]]; then folder=tvosArm64; fi
kit="$root/shared/build/bin/$folder/releaseFramework"
test -f "$kit/FelzyKit.framework/FelzyKit"
mkdir -p "$host/generated" "$out"
cp react-license.txt Home.js Mobile.js PlexAccess.js serverAddress.js PlayerOverlay.js PlayerIcons.js player-state.js music-queue.js profile-sync.js local-profiles.js LocalProfiles.js frame-report.js preferences.js releases.js third-party.json home-state.js remote.js index.js tvos/PlexApp.js "$host/"
cp felzy-wordmark.png shade.png imdb.png tmdb.png rt_{upright,spilled,fresh,rotten}.png "$host/"
cp generated/{room.js,openwatchparty-license.txt,felzy-mark.png} "$host/generated/"
# Use the host's platform-specific storyboard header and the shared sidebar wordmark.
python3 - "$host/ios/FelzyPortable" "$sdk" <<'PY'
import pathlib, plistlib, re, shutil, sys, xml.etree.ElementTree as ET
root = pathlib.Path(sys.argv[1])
# Prepared hosts may only advertise the legacy cast name.
info = root / 'Info.plist'
config = plistlib.loads(info.read_bytes())
cast = pathlib.Path('../../../shared/src/commonMain/kotlin/com/timstephens24/felzy/cast/CastDiscovery.kt')
config['NSLocalNetworkUsageDescription'] = 'Connect to media servers and exchange profiles with devices you approve.'
services = config.setdefault('NSBonjourServices', [])
for symbol in ('FELZY_SERVICE_TYPE', 'SERVICE_TYPE'):
    service = re.search(r'const val ' + symbol + r': String = "([^"]+)"', cast.read_text()).group(1)
    if service not in services:
        services.append(service)
info.write_bytes(plistlib.dumps(config, sort_keys=False))
art = root / 'Images.xcassets' / 'FelzyLaunch.imageset'
art.mkdir(exist_ok=True)
shutil.copyfile('felzy-wordmark.png', art / 'wordmark.png')
(art / 'Contents.json').write_text('{"images":[{"filename":"wordmark.png","idiom":"universal","scale":"1x"}],"info":{"author":"xcode","version":1}}')
file = root / 'LaunchScreen.storyboard'
doc = ET.parse(file)
view = doc.find('.//viewController/view')
for child in list(view):
    if child.tag not in ('rect', 'autoresizingMask'):
        view.remove(child)
image = ET.SubElement(ET.SubElement(view, 'subviews'), 'imageView',
    image='FelzyLaunch', contentMode='scaleAspectFit', userInteractionEnabled='NO',
    translatesAutoresizingMaskIntoConstraints='NO', id='FZL-wm-001')
ET.SubElement(image, 'rect', key='frame', x='0', y='0', width='160', height='64')
ET.SubElement(view, 'color', key='backgroundColor', white='0.035', alpha='1', colorSpace='custom', customColorSpace='genericGamma22GrayColorSpace')
constraints = ET.SubElement(view, 'constraints')
for i, axis in enumerate(('centerX', 'centerY', 'width', 'height')):
    ET.SubElement(constraints, 'constraint', firstItem=image.get('id'), firstAttribute=axis,
        secondItem=view.get('id'), secondAttribute=axis, id=f'FZL-wm-01{i}',
        multiplier={'width':'0.25' if sys.argv[2]=='appletvos' else '0.44','height':'0.18'}.get(axis,'1'))
resources = doc.find('resources')
if resources is None:
    resources = ET.SubElement(doc.getroot(), 'resources')
if resources.find("image[@name='FelzyLaunch']") is None:
    ET.SubElement(resources, 'image', name='FelzyLaunch', width='320', height='128')
doc.write(file, encoding='utf-8', xml_declaration=True)
PY
cp tvos/{Library.swift,Plex.swift,Plex.h,PlexModule.m,MpvSurface.swift,AppDelegate.swift} "$host/ios/FelzyPortable/"
if [[ "$sdk" == appletvos ]]; then
  shelf="$root/apps/apple/tvos/TopShelf"
  cat "$shelf/TopShelfContent.swift" "$shelf/Publisher.swift" >> "$host/ios/FelzyPortable/Plex.swift"
fi
check=$PWD/../check-package.py
cd "$host"
# Prepared hosts can predate the React license resource. Register it before signing.
if ! grep -Fq 'react-license.txt in Resources' ios/FelzyPortable.xcodeproj/project.pbxproj; then
  ruby -rxcodeproj <<'RUBY'
project = Xcodeproj::Project.open('ios/FelzyPortable.xcodeproj')
target = project.targets.find { |item| item.name == 'FelzyPortable' }
notice = '../react-license.txt'
license = project.files.find { |file| file.path == notice } || project.main_group.new_file(notice)
target.resources_build_phase.add_file_reference(license, true)
project.save
RUBY
fi
derived="$host/device-output"
if [[ "$sdk" == appletvos ]]; then derived="$host/check"; fi
xcodebuild -workspace ios/FelzyPortable.xcworkspace -scheme FelzyPortable -configuration Release \
  -sdk "$sdk" -destination "generic/platform=$platform" -derivedDataPath "$derived" \
  "FRAMEWORK_SEARCH_PATHS=\$(inherited) $kit" "OTHER_LDFLAGS=\$(inherited) -framework FelzyKit -lsqlite3" \
  CODE_SIGNING_ALLOWED=NO MARKETING_VERSION=1.0.0 CURRENT_PROJECT_VERSION="$build" build
app="$out/FelzyPortable.app"
test ! -e "$app"
ditto "$derived/Build/Products/Release-$sdk/FelzyPortable.app" "$app"
info="$app/Info.plist"
test "$(plutil -extract CFBundleIdentifier raw "$info")" = "com.timstephens24.felzy.$suffix"
test "$(plutil -extract CFBundleVersion raw "$info")" = "$build"
plutil -replace FelzyBetaVersion -string "$version" "$info"
plutil -replace CFBundleDisplayName -string 'Felzy Beta' "$info"
if [[ "$sdk" == appletvos ]]; then source "$shelf/package.sh"; fi
python3 "$check" apple "$app"
