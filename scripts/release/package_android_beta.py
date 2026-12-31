#!/usr/bin/env python3
"""Verify the FEL APK and package matching sources for a private Android beta."""
from __future__ import annotations

import argparse
import gzip
import hashlib
import io
import json
import re
import shutil
import struct
import subprocess
import tarfile
import zipfile
from pathlib import Path

NATIVE_REVISION = "b92612fd1950fa4e9cf44e2d06e5cfc08219bf3a"
ABIS = {"armeabi-v7a": 1, "arm64-v8a": 2, "x86_64": 4}


def git(root: Path, *args: str) -> str:
    return subprocess.check_output(["git", "-C", str(root), *args], text=True).strip()


STABLE_BUILDS = {"1.0.0": 430, "1.0.1": 436}


def validate(version: str, build: int, root: Path) -> None:
    marketing = re.search(r"(?m)^MARKETING_VERSION\s*=\s*(\S+)", (root / "version.xcconfig").read_text())[1]
    if version == marketing and version in STABLE_BUILDS:
        config = (root / "version.xcconfig").read_text()
        if not (re.search(r"(?m)^FELZY_VERSION_SUFFIX[ \t]*=[ \t]*$", config)
                and re.search(rf"(?m)^CURRENT_PROJECT_VERSION[ \t]*=[ \t]*{build}$", config)
                and build == STABLE_BUILDS[version]):
            raise ValueError(f"Expected stable {version} build {STABLE_BUILDS[version]} with an empty suffix")
        return
    if not re.fullmatch(re.escape(marketing) + r"-beta\.[1-9][0-9]*(?:\.[1-9][0-9]*)?", version) or not 1 <= build <= 999:
        raise ValueError("Expected MARKETING_VERSION-beta.N and a build number from 1 to 999")
    if int(version.split("-beta.")[1].split(".")[0]) > 99999:
        raise ValueError("Beta round must be at most 99999")
    beta_version_code(version, build, "armeabi-v7a")


def beta_version_code(version: str, build: int, abi: str) -> int:
    parts = version.split("-beta.")[1].split(".")
    round_number = int(parts[0])
    if version.startswith("1.0.1-beta."):
        round_number += 9
    offset = round_number * 10000
    if round_number >= 7:
        patch = int(parts[1]) if len(parts) == 2 else 0
        if not 0 <= patch <= 10 or not 1 <= build <= 100:
            raise ValueError("Expected hotfix 0..10 and build 1..100")
        abi_offset = {"armeabi-v7a": 0, "arm64-v8a": 2000, "x86_64": 4000}[abi]
        return offset + abi_offset + patch * 100 + build - 1
    if len(parts) == 2:
        patch = int(parts[1])
        if not 1 <= patch <= 10 or not 1 <= build <= 99:
            raise ValueError("Expected hotfix 1..10 and build 1..99")
        offset += 4000 + (patch - 1) * 100
    return offset + ABIS[abi] * 1000 + build


def build_id(data: bytes) -> str:
    if data[:4] != b"\x7fELF" or data[5] != 1:
        raise ValueError("Expected a little-endian ELF library")
    is64 = data[4] == 2
    offset = struct.unpack_from("<Q" if is64 else "<I", data, 32 if is64 else 28)[0]
    size, count = struct.unpack_from("<HH", data, 54 if is64 else 42)
    for i in range(count):
        p = offset + size * i
        if struct.unpack_from("<I", data, p)[0] != 4:  # PT_NOTE
            continue
        start = struct.unpack_from("<Q" if is64 else "<I", data, p + (8 if is64 else 4))[0]
        length = struct.unpack_from("<Q" if is64 else "<I", data, p + (32 if is64 else 16))[0]
        end = start + length
        while start + 12 <= end:
            names, desc, kind = struct.unpack_from("<III", data, start)
            start += 12
            name = data[start:start + names].rstrip(b"\0")
            start += (names + 3) & ~3
            value = data[start:start + desc]
            start += (desc + 3) & ~3
            if name == b"GNU" and kind == 3 and value:
                return value.hex()
    raise ValueError("Native library has no GNU build ID")


def verify_apk(apk: Path, aar: Path, metadata: Path, version: str, build: int, abi: str = "armeabi-v7a") -> dict[str, str]:
    meta = json.loads(metadata.read_text())
    element = next(e for e in meta["elements"] if e["outputFile"] == apk.name)
    stable = version in STABLE_BUILDS
    expected_id = "com.timstephens24.felzy" if stable else "com.timstephens24.felzy.dev"
    if meta["applicationId"] != expected_id:
        raise ValueError("Package ID mismatch")
    if stable:
        base = {"1.0.0": 1000000, "1.0.1": 1010000}[version]
        expected_code = base + {"armeabi-v7a": 0, "arm64-v8a": 1000, "x86_64": 2000}[abi]
    else:
        expected_code = beta_version_code(version, build, abi)
        if version.startswith("1.0.1-beta."):
            version += f"+build.{build}"
    if element["versionName"] != version or element["versionCode"] != expected_code:
        raise ValueError("Version/build does not match the requested release")
    ids = {}
    with zipfile.ZipFile(apk) as app, zipfile.ZipFile(aar) as native:
        libs = [n for n in native.namelist() if n.startswith(f"jni/{abi}/") and n.endswith(".so")]
        if not libs:
            raise ValueError(f"AAR has no {abi} libraries")
        for name in libs:
            packaged = "lib/" + name.removeprefix("jni/")
            expected = build_id(native.read(name))
            if build_id(app.read(packaged)) != expected:
                raise ValueError(f"APK did not package the source-built library: {packaged}")
            ids[Path(name).name] = expected
        fel_markers = {
            "libfelzy_dvfel.so": b"dvfp_seek_handoff",
            "libfelzy_mpv_control.so": b"Java_com_timstephens24_felzy_mpv_NativeFelControl_seekHandoffNative",
            "libavcodec.so": b"av_mediacodec_set_native_fel_enabled",
        } if abi == "armeabi-v7a" else {}
        for name, marker in fel_markers.items():
            if marker not in app.read(f"lib/{abi}/" + name):
                raise ValueError(f"Required FEL interface missing: {name}")
        if not any(n.startswith("assets/licenses/native-fel-playback/") for n in app.namelist()):
            raise ValueError("APK is missing its FEL notices")
    return ids


def tracked(root: Path) -> list[Path]:
    names = subprocess.check_output(["git", "-C", str(root), "ls-files", "-z"]).decode().split("\0")
    # git ls-files deliberately excludes keys, SDKs and local/private untracked notes.
    return [root / n for n in names if n and (root / n).is_file()]


def notice_sources(root: Path) -> dict[bytes, list[str]]:
    """Combine the checked-in notice inputs without rewriting their contents."""
    sources = {}
    client = {"ui/shared/react-license.txt", "ui/shared/openwatchparty-license.txt",
              "apps/desktop/hls-license.txt", "scripts/release/appimage-runtime-license.txt"}
    for path in tracked(root):
        name = path.relative_to(root).as_posix()
        if name in client or name.startswith(("licenses/", "native/fel/licenses/", "scripts/release/iina-notices/")):
            if name in {"licenses/README.md", "licenses/apps.json", "licenses/sources.json"}:
                continue
            sources.setdefault(path.read_bytes(), []).append(name)
    required = client | {"licenses/android/native-fel-playback/NOTICE.txt"}
    upstream = sources.get((root / "LICENSE").read_bytes(), [])
    if not any(name.startswith("licenses/common/") and name.endswith("/LICENSE") for name in upstream):
        raise ValueError("Missing upstream GPL text in common notices")
    missing = required.difference(name for names in sources.values() for name in names)
    if missing:
        raise ValueError(f"Missing notice inputs: {sorted(missing)}")
    return sources


def combined_notices(root: Path) -> bytes:
    sources = notice_sources(root)
    sections = [b"Felzy | Third-party licenses and notices",
                b"Includes components from different platforms. Each build uses a subset.\n"
                b"Additional notices may accompany the native libraries in your package."]
    for text, names in sources.items():
        sections.append(b"=" * 72 + b"\n" + "\n".join(names).encode() + b"\n\n" + text)
    return b"\n\n".join(sections) + b"\n"


def native_sources(root: Path) -> list[Path]:
    files = set(tracked(root))
    group = json.loads((root / "platforms/android/group.json").read_text())
    components = group["artifacts"]["libmpv-android"]["components"]
    for component in components:
        source = root / "platforms/android/deps" / component
        if not source.is_dir() or not any(source.iterdir()):
            raise ValueError(f"Missing corresponding source: {component}")
        for path in source.rglob("*"):
            parts = path.relative_to(source).parts
            if any(p in {".git", ".gradle", "__pycache__", "target"} or p.startswith("_build") for p in parts):
                continue
            if path.is_file() and path.suffix not in {".o", ".a", ".so", ".pyc", ".dll", ".exe"}:
                files.add(path)
    return sorted(files)


def archive(root: Path, paths: list[Path], output: Path, prefix: str, revision: str | None = None) -> dict[str, str]:
    hashes = {}
    with output.open("wb") as raw, gzip.GzipFile(fileobj=raw, mode="wb", mtime=0, filename="") as zipped:
        with tarfile.open(fileobj=zipped, mode="w") as tar:
            for path in sorted(paths):
                relative = path.relative_to(root).as_posix()
                if path.is_symlink() and not path.resolve().is_relative_to(root.resolve()):
                    raise ValueError(f"Source symlink escapes the source tree: {relative}")
                info = tar.gettarinfo(str(path), arcname=f"{prefix}/{relative}")
                info.uid = info.gid = info.mtime = 0
                info.uname = info.gname = ""
                with path.open("rb") as source:
                    tar.addfile(info, source if info.isfile() else None)
                hashes[relative] = hashlib.sha256(path.read_bytes()).hexdigest()
            if revision is not None:
                data = (revision + "\n").encode()
                info = tarfile.TarInfo(f"{prefix}/SOURCE-REVISION")
                info.size = len(data)
                info.mode = 0o644
                tar.addfile(info, io.BytesIO(data))
                hashes["SOURCE-REVISION"] = hashlib.sha256(data).hexdigest()
    return hashes


def snapshot_native(args: argparse.Namespace) -> None:
    validate(args.version, args.build, args.root)
    root = args.native_root.resolve()
    if git(root, "rev-parse", "HEAD") != NATIVE_REVISION:
        raise ValueError("Unexpected upstream native source revision")
    output = root / "dist/release"
    output.mkdir(parents=True, exist_ok=True)
    files = archive(root, native_sources(root), output / f"Felzy-native-base-source-{args.version}.tar.gz", "native-build", NATIVE_REVISION)
    (output / "native-base-source-files.json").write_text(json.dumps(files, indent=2) + "\n")


def package(args: argparse.Namespace) -> None:
    root, native_root = args.root.resolve(), args.native_root.resolve()
    validate(args.version, args.build, root)
    changes = git(root, "status", "--porcelain", "--untracked-files=no")
    if changes:
        raise ValueError(f"Release packaging requires a clean tracked source tree:\n{changes}")
    if git(native_root, "rev-parse", "HEAD") != NATIVE_REVISION:
        raise ValueError("Unexpected native build revision")
    output = args.output.resolve()
    output.mkdir(parents=True, exist_ok=False)
    aar = native_root / "dist/release/mpv-android-fel.aar"
    ids = {}
    for abi in ABIS:
        apk = root / f"build/client/android/build/verified/{abi}/app-release-unsigned.apk"
        ids[abi] = verify_apk(apk, aar, apk.parent / "output-metadata.json", args.version, args.build, abi)
        shutil.copy2(apk, output / f"Felzy-android-{abi}-{args.version}-unsigned.apk")
    # These sources were captured before applying the ARMv7-only FEL changes.
    # They correspond to the locally compiled upstream ARM64/x86-64 libraries.
    base_archive = native_root / f"dist/release/Felzy-native-base-source-{args.version}.tar.gz"
    base_files = json.loads((native_root / "dist/release/native-base-source-files.json").read_text())
    shutil.copy2(base_archive, output / base_archive.name)
    app_files = archive(root, tracked(root), output / f"Felzy-source-{args.version}.tar.gz", "felzy", git(root, "rev-parse", "HEAD"))
    native_files = archive(native_root, native_sources(native_root), output / f"Felzy-native-source-{args.version}.tar.gz", "native-build", NATIVE_REVISION)
    manifest = {
        "version": args.version, "build": args.build, "package": "com.timstephens24.felzy" if args.version in STABLE_BUILDS else "com.timstephens24.felzy.dev",
        "felzyRevision": git(root, "rev-parse", "HEAD"), "nativeBuildRevision": NATIVE_REVISION,
        "nativeAarSha256": hashlib.sha256(aar.read_bytes()).hexdigest(), "nativeLibraryBuildIds": ids,
        "felzySourceFiles": app_files, "nativeSourceFiles": native_files,
        "nativeBaseSourceFiles": base_files,
        "nativeSourceByABI": {abi: "patched" if abi == "armeabi-v7a" else "upstream" for abi in ABIS},
    }
    (output / "SOURCE-MANIFEST.json").write_text(json.dumps(manifest, indent=2) + "\n")
    shutil.copy2(root / "LICENSE", output / "LICENSE.txt")
    (output / "THIRD-PARTY-NOTICES.txt").write_bytes(combined_notices(root))
    sums = [f"{hashlib.sha256(p.read_bytes()).hexdigest()}  {p.name}\n" for p in sorted(output.iterdir()) if p.is_file()]
    (output / "SHA256SUMS").write_text("".join(sums))
    print(f"Verified FEL beta and packaged matching sources: {output}")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=["validate", "snapshot-native", "package"])
    parser.add_argument("--root", type=Path, default=Path.cwd())
    parser.add_argument("--version", required=True)
    parser.add_argument("--build", required=True, type=int)
    parser.add_argument("--native-root", type=Path)
    parser.add_argument("--output", type=Path)
    args = parser.parse_args()
    if args.command == "validate":
        validate(args.version, args.build, args.root)
    elif args.command == "snapshot-native":
        if not args.native_root:
            parser.error("snapshot-native requires --native-root")
        snapshot_native(args)
    else:
        if not args.native_root or not args.output:
            parser.error("package requires --native-root and --output")
        package(args)


if __name__ == "__main__":
    main()
