# Sourced by apple-beta.sh for the unsigned tvOS package only.
ext="$app/PlugIns/FelzyTopShelf.appex"
mkdir -p "$ext"
minimum=$(plutil -extract MinimumOSVersion raw "$info")
xcrun --sdk appletvos swiftc -target "arm64-apple-tvos$minimum" -sdk "$(xcrun --sdk appletvos --show-sdk-path)" \
  -O -swift-version 5 -application-extension -parse-as-library -emit-executable -module-name FelzyTopShelf \
  -framework UIKit -Xlinker -e -Xlinker _NSExtensionMain "$shelf"/TopShelf{Content,Provider}.swift -o "$ext/FelzyTopShelf"
cp "$shelf/PrivacyInfo.xcprivacy" "$ext/"
python3 - "$info" "$ext" "$shelf" <<'PY'
import plistlib, sys
from pathlib import Path
info, ext, source = map(Path, sys.argv[1:])
host = plistlib.loads(info.read_bytes())
urls = host.setdefault("CFBundleURLTypes", [])
if not any("felzy" in entry.get("CFBundleURLSchemes", []) for entry in urls):
    urls.append(dict(CFBundleURLName="Felzy", CFBundleURLSchemes=["felzy"]))
info.write_bytes(plistlib.dumps(host, fmt=plistlib.FMT_BINARY))
plugin = plistlib.loads((source / "Info.plist").read_bytes())
plugin["NSExtension"]["NSExtensionPrincipalClass"] = "FelzyTopShelf.TopShelfProvider"
for key, value in host.items():
    if key.startswith("DT") or key in ("CFBundleSupportedPlatforms", "MinimumOSVersion", "UIDeviceFamily",
                                       "CFBundleVersion", "CFBundleShortVersionString", "CFBundleInfoDictionaryVersion"):
        plugin[key] = value
plugin.update(CFBundleIdentifier=host["CFBundleIdentifier"] + ".TopShelfExtension",
              CFBundleName="FelzyTopShelf", CFBundleDisplayName="Felzy Top Shelf",
              CFBundlePackageType="XPC!", CFBundleExecutable="FelzyTopShelf")
(ext / "Info.plist").write_bytes(plistlib.dumps(plugin, fmt=plistlib.FMT_BINARY))
PY
plutil -lint "$ext/Info.plist"
test -x "$ext/FelzyTopShelf"
