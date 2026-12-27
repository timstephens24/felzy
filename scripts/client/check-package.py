"""Inspect shared client packages without launching, installing or signing them."""
import argparse
import hashlib
import plistlib
from pathlib import Path, PurePosixPath
import zipfile

# Keep checks specific to the retired experiments. Test data belongs in tests.
RETIRED = {
    "atlas.png", "sample.mp4", "sample.webm", "sample.i420", "controls.mp4",
    "frames.png", "fixture.kt", "journey.json", "default_app.asar",
    "signin.html", "signin.js", "transfer.java", "servers.bin", "downloads.bin", "pending-downloads.bin",
}
MARKERS = (
    b"Test player controls", b"Offline demo", b"legacyLayout",
    b"FelzyTrial", b"FelzySoak", b"expandShelf:", b"homeLimits:",
)
UPSTREAM_NAMES = (b"plezy", b"edde746")


def check_identity(names, read, bundle):
    """Inspect shipped names and UI text while preserving credits and the database picker."""
    product, author = UPSTREAM_NAMES
    exceptions = (
        b"licenses/common/" + product + b"/LICENSE",
        b"Choose the beta 5 " + product + b".db file",
        b"Android passthrough audio priority adapts " + author + b"'s mpv-build patch 0155",
        b"https://github.com/" + author + b"/mpv-build/commit/e23dba3f6a779d353bf9bb8fae3a05b8de3b14a7",
    )
    for name in names:
        if name in ("resources/app/licenses/common/plezy/LICENSE", "resources/app/licenses/sources.json"):
            upstream = Path(__file__).resolve().parents[2] / name.removeprefix("resources/app/")
            if read(name).replace(b"\r\n", b"\n") != upstream.read_bytes().replace(b"\r\n", b"\n"):
                raise SystemExit("Modified upstream license")
            continue
        if any(marker in name.lower().encode() for marker in UPSTREAM_NAMES):
            raise SystemExit("Review upstream package path: " + name)
        if name != bundle and not (name.startswith("resources/app/") and name.endswith((".cjs", ".js", ".html", ".json"))):
            continue
        data = read(name)
        for text in exceptions:
            data = data.replace(text, b"")
        data = data.lower()
        if any(marker in data for marker in UPSTREAM_NAMES):
            raise SystemExit("Review upstream identity in renderer: " + name)


def inspect_files(names, read, required, bundle):
    errors = []
    # Verify the complete texts, including the attribution and permission clauses.
    notice = str(PurePosixPath(bundle).parent / "react-license.txt")
    if bundle == "resources/app/web/app.js":
        notice = "resources/app/react-license.txt"
    if notice not in names or hashlib.sha256(read(notice).replace(b"\r\n", b"\n")).hexdigest() != (
        "ab72637072e8753c8722fdef9fd4195483b32970914482890f049c7b41c2c9d6"
    ):
        errors.append("Missing or altered React license: " + notice)
    for name in names:
        path = PurePosixPath(name.lower())
        if (path.name in RETIRED or path.suffix in {".jks", ".keystore", ".pfx", ".p12"}
                or path.name.startswith(("libsdl", "felzysdl"))):
            errors.append("Unexpected package file: " + name)
    for name in [bundle, *required]:
        if name not in names:
            errors.append("Missing package file: " + name)
    if bundle in names:
        data = read(bundle)
        if not data:
            errors.append("Empty renderer: " + bundle)
        for marker in MARKERS:
            if marker in data:
                errors.append("Retired renderer marker: " + marker.decode())
    if errors:
        raise SystemExit(chr(10).join(errors))
    check_identity(names, read, bundle)
    print(f"PASS {bundle} and {len(names)} package entries")


def check_apple(app):
    info = plistlib.loads((app / "Info.plist").read_bytes())
    bundle = info.get("CFBundleIdentifier")
    stable = bundle == "com.timstephens24.felzy"
    if stable:
        if (info.get("CFBundleDisplayName") != "Felzy" or
                info.get("CFBundleShortVersionString") != "1.0.0" or
                info.get("FelzyBetaVersion") != "1.0.0"):
            raise SystemExit("Wrong Apple release branding or version")
        if info.get("CFBundleSupportedPlatforms") == ["iPhoneOS"]:
            if set(info.get("UIDeviceFamily", [])) != {1, 2}:
                raise SystemExit("Expected iPhone and iPad support")
            return
        if info.get("CFBundleSupportedPlatforms") != ["AppleTVOS"]:
            raise SystemExit("Unexpected Apple platform")
    elif info.get("CFBundleDisplayName") != "Felzy Beta" or not info.get("FelzyBetaVersion"):
        raise SystemExit("Missing Apple beta metadata")
    if bundle == "com.timstephens24.felzy.mobile":
        return
    if not stable and bundle != "com.timstephens24.felzy.tvoslab":
        raise SystemExit("Unexpected Apple bundle identifier")
    if not any("felzy" in item.get("CFBundleURLSchemes", []) for item in info.get("CFBundleURLTypes", [])):
        raise SystemExit("Missing Top Shelf URL scheme")
    extension = app / "PlugIns/FelzyTopShelf.appex"
    for name in ("Info.plist", "FelzyTopShelf", "PrivacyInfo.xcprivacy"):
        path = extension / name
        if not path.is_file() or not path.stat().st_size:
            raise SystemExit("Missing Top Shelf file: " + name)
    plugin = plistlib.loads((extension / "Info.plist").read_bytes())
    expected = {
        "CFBundleIdentifier": info["CFBundleIdentifier"] + ".TopShelfExtension",
        "CFBundleExecutable": "FelzyTopShelf",
        "CFBundlePackageType": "XPC!",
        "CFBundleVersion": info["CFBundleVersion"],
        "CFBundleShortVersionString": info["CFBundleShortVersionString"],
    }
    for key, value in expected.items():
        if plugin.get(key) != value:
            raise SystemExit("Unexpected Top Shelf " + key)
    service = plugin.get("NSExtension", {})
    if (service.get("NSExtensionPointIdentifier") != "com.apple.tv-top-shelf" or
            service.get("NSExtensionPrincipalClass") != "FelzyTopShelf.TopShelfProvider"):
        raise SystemExit("Invalid Top Shelf provider")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("target", choices=("android", "windows", "apple"))
    parser.add_argument("path", type=Path)
    args = parser.parse_args()
    if args.target == "android":
        with zipfile.ZipFile(args.path) as apk:
            names = set(apk.namelist())
            for entry in names:
                if entry.startswith("classes") and entry.endswith(".dex"):
                    if b"com/timstephens24/felzy/rnlab/Transfer$" in apk.read(entry):
                        raise SystemExit("Unexpected account helper in Android package")
            abis = {path.split("/")[1] for path in names if path.startswith("lib/") and path.endswith(".so")}
            if not abis:
                raise SystemExit("Missing native Android libraries")
            required = ["AndroidManifest.xml", "assets/openwatchparty-license.txt"]
            required.extend(f"lib/{abi}/libmpv.so" for abi in abis)
            inspect_files(names, apk.read, required, "assets/index.android.bundle")
        return
    if args.target == "windows":
        root = "resources/app/"
        required = [root + "icon.ico"] + [root + name for name in (
            "desktop.cjs", "windows-profile.cjs", "services.cjs", "cast/shared-jvm.jar", "web/account.js", "web/index.html", "player/FelzyPlayer.exe",
            "player/libmpv-2.dll", "jre/bin/java.exe", "openwatchparty-license.txt", "hls-license.txt",
        )]
        bundle = root + "web/app.js"
        import json
        meta = json.loads((args.path / root / "package.json").read_text(encoding="utf-8-sig"))
        if meta.get("productName") not in ("Felzy Beta", "Felzy"):
            raise SystemExit("Unexpected Windows product name")
        launcher = meta["productName"] + ".exe"
        required.append(launcher)
        for page, suffix in (("account.html", " · Accounts"), ("web/index.html", "")):
            html = (args.path / root / page).read_text(encoding="utf-8")
            if "<title>" + meta["productName"] + suffix + "</title>" not in html:
                raise SystemExit("Unexpected Windows edition in " + page)
        import struct
        icon = (args.path / root / "icon.ico").read_bytes()
        executable = (args.path / launcher).read_bytes()
        sizes = (16, 20, 24, 32, 40, 48, 64, 96, 128, 256)
        if struct.unpack_from("<HHH", icon) != (0, 1, len(sizes)):
            raise SystemExit("Unexpected Windows icon directory")
        for index, size in enumerate(sizes):
            w, h, length, offset = struct.unpack_from("<BB6xII", icon, 6 + index * 16)
            image = icon[offset:offset + length]
            if (w or 256) != size or w != h or not length or len(image) != length or image not in executable:
                raise SystemExit(f"Missing {size}px Windows executable icon")
        del executable
    else:
        check_apple(args.path)
        required = ["Info.plist", "FelzyPortable"]
        bundle = "main.jsbundle"
    names = {p.relative_to(args.path).as_posix() for p in args.path.rglob("*") if p.is_file()}
    inspect_files(names, lambda name: (args.path / name).read_bytes(), required, bundle)


if __name__ == "__main__":
    main()
