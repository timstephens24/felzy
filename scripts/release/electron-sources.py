#!/usr/bin/env python3
"""Recover the Electron source supplement and verify unpacked source content."""
import argparse
import hashlib
import json
from pathlib import Path
import shutil
import subprocess
import tarfile
import tempfile
import zipfile

ELECTRON = "45.7.0"
CHROMIUM = "156.0.8078.129"
COMMIT = "1a2e4e6fe632976b81792a677a258fff32de7c05"
FFMPEG = "9db86ce5b5b454dfc96c435f9f0723012980c37f"
GIT = "https://chromium.googlesource.com"
GITHUB = "https://codeload.github.com"
ARCHIVES = {
    "electron": f"{GITHUB}/electron/electron/tar.gz/refs/tags/v{ELECTRON}",
    "ffmpeg": f"{GIT}/chromium/third_party/ffmpeg/+archive/{FFMPEG}.tar.gz",
    "liblouis": f"{GIT}/external/liblouis-github/+archive/9700847afb92cb35969bdfcbbfbbb74b9c7b3376.tar.gz",
    "hunspell_dictionaries": f"{GIT}/chromium/deps/hunspell_dictionaries/+archive/cee14e319bb7603a1157bb4d1e216be64ee82b77.tar.gz",
    "plasma": f"{GITHUB}/KDE/plasma-wayland-protocols/tar.gz/0b07950714b3a36c9b9f71fc025fc7783e82926e",
    "gtk": f"{GITHUB}/GNOME/gtk/tar.gz/40ebed3a03aef096addc0af09fec4ec529d882a0",
}
for directory in ("build", "third_party/blink/public", "third_party/blink/renderer",
                  "third_party/hyphenation-patterns", "third_party/libbrlapi", "third_party/libsecret",
                  "third_party/libusb", "third_party/speech-dispatcher", "third_party/v4l-utils"):
    ARCHIVES[Path(directory).name] = f"{GIT}/chromium/src/+archive/{COMMIT}/{directory}.tar.gz"


def sha(path):
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def contents(path):
    # Gitiles sets archive timestamps to request time. Pin every member's
    # path, kind, permissions, link target and content independently of time.
    result = hashlib.sha256()
    with tarfile.open(path, "r|gz") as archive:
        for item in archive:
            body = hashlib.file_digest(archive.extractfile(item), "sha256").hexdigest() if item.isfile() else ""
            record = [item.name, item.type.hex(), item.mode, item.linkname, body]
            result.update((json.dumps(record) + "\n").encode())
    return result.hexdigest()


def fetch(path, url):
    if path.exists():
        return
    with tempfile.TemporaryDirectory(dir=path.parent) as temp:
        partial = Path(temp) / "download"
        subprocess.run(["curl", "-fsSL", "--retry", "3", "-o", partial, url], check=True)
        partial.replace(path)


def require(condition, name):
    if not condition:
        raise SystemExit(f"Source verification failed for {name}")


def chromium_archive(path):
    if path.exists():
        return
    with tempfile.TemporaryDirectory() as work:
        subprocess.run(["git", "init", "-q"], cwd=work, check=True)
        subprocess.run(["git", "fetch", "--depth=1", "--no-tags",
                        GIT + "/chromium/src.git", "refs/tags/" + CHROMIUM], cwd=work, check=True)
        actual = subprocess.check_output(["git", "rev-parse", "FETCH_HEAD"], cwd=work, text=True).strip()
        require(actual == COMMIT, "Chromium tag")
        with tempfile.TemporaryDirectory(dir=path.parent) as temp:
            partial = Path(temp) / "chromium.tar.gz"
            with partial.open("wb") as output, subprocess.Popen(
                ["git", "archive", "--format=tar", COMMIT], cwd=work, stdout=subprocess.PIPE
            ) as archive:
                subprocess.run(["gzip", "-1n"], stdin=archive.stdout, stdout=output, check=True)
                require(archive.wait() == 0, "Chromium archive")
            partial.replace(path)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("destination", type=Path)
    parser.add_argument("--runtime", type=Path, action="append", default=[], help="verify cached Electron release zip")
    args = parser.parse_args()
    out = args.destination.resolve()
    out.mkdir(parents=True, exist_ok=True)
    pinfile = Path(__file__).with_suffix(".json")
    pins = json.loads(pinfile.read_text())
    chromium = out / "chromium.tar.gz"
    chromium_archive(chromium)
    require(sha(chromium) == pins["chromium"], chromium)
    files = [chromium]
    for name, url in ARCHIVES.items():
        path = out / (name + ".tar.gz")
        fetch(path, url)
        require(contents(path) == pins["sources"][name], name)
        files.append(path)
    deps = out / "chromium-DEPS"
    fetch(deps, f"https://raw.githubusercontent.com/chromium/chromium/{CHROMIUM}/DEPS")
    require(sha(deps) == pins["DEPS"], deps)
    files.append(deps)
    for name in ("ffmpeg", "liblouis", "hunspell_dictionaries", "plasma", "gtk"):
        revision = ARCHIVES[name].split("/")[-1].removesuffix(".tar.gz")
        require(revision in deps.read_text(), name)
    credits = out / "LICENSES.chromium.html"
    for runtime in args.runtime:
        require(sha(runtime) == pins["runtime"].get(runtime.name), runtime)
        with zipfile.ZipFile(runtime) as z:
            data = z.read(credits.name)
            require(hashlib.sha256(data).hexdigest() == pins["credits"], runtime)
            credits.write_bytes(data)
    if not credits.exists():
        with tempfile.TemporaryDirectory() as temp:
            name = f"electron-v{ELECTRON}-linux-x64.zip"
            runtime = Path(temp) / name
            fetch(runtime, f"https://github.com/electron/electron/releases/download/v{ELECTRON}/{name}")
            require(sha(runtime) == pins["runtime"][name], runtime)
            with zipfile.ZipFile(runtime) as z:
                credits.write_bytes(z.read(credits.name))
    require(sha(credits) == pins["credits"], credits)
    files.append(credits)
    with tempfile.TemporaryDirectory() as temp:
        root = Path(temp)
        subprocess.run(["tar", "xzf", out / "electron.tar.gz", "-C", root], check=True)
        electron = root / ("electron-" + ELECTRON)
        require(CHROMIUM in (electron / "DEPS").read_text(), "Electron DEPS")
        require("is_component_ffmpeg = true" in (electron / "build/args/release.gn").read_text(), "release.gn")
        ffmpeg = root / "ffmpeg"
        ffmpeg.mkdir()
        subprocess.run(["tar", "xzf", out / "ffmpeg.tar.gz", "-C", ffmpeg], check=True)
        patches = electron / "patches/ffmpeg"
        for patch in (patches / ".patches").read_text().splitlines():
            subprocess.run(["git", "apply", patches / patch], cwd=ffmpeg, check=True)
            print("Applied", patch)
    for path in (Path(__file__), pinfile, Path(__file__).with_suffix(".md")):
        dest = out / path.name
        if path.resolve() != dest:
            shutil.copyfile(path, dest)
        files.append(dest)
    (out / "SHA256SUMS").write_text("".join(f"{sha(f)}  {f.name}\n" for f in sorted(files)))
    print("Verified", len(ARCHIVES) + 1, "source archives")


if __name__ == "__main__":
    main()
