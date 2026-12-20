"""Assemble the Android and portable toolchain inputs from tracked client sources."""
from pathlib import Path
import json
import shutil
import sys
import subprocess

ROOT = Path(__file__).resolve().parents[2]
OUTPUT = ROOT / "build/client"
# Keep the two Metro dependency trees independent. Native toolchains expect
# adjacent JS, resources and templates in their disposable build directories.
SOURCES = {
    "apps/android": "",
    "apps/apple": "portable",
    "apps/desktop": "portable",
    "ui/shared": "portable",
    "ui/tv-desktop": "portable",
    "ui/mobile": "portable",
    "assets/client": "portable",
    "playback/android": "android",
    "playback/apple": "portable/tvos",
    "playback/desktop": "portable",
    "tests/android": "android/providerTest",
    "tests/navigation": "",
    "tests/client": "portable",
    "scripts/client/prepare-branding.cjs": "prepare-branding.cjs",
    "scripts/client/verify-private-builds.ps1": "portable/verify-private-builds.ps1",
    "scripts/client/check-package.py": "check-package.py",
}


def stage():
    files = subprocess.check_output(
        ["git", "ls-files", "-z", "--", *SOURCES], cwd=ROOT
    ).decode().split("\0")
    inputs = {}
    for name in filter(None, files):
        src = ROOT / name
        if not src.is_file() or src.is_symlink():
            raise ValueError(f"Missing or linked client input: {name}")
        group = next(key for key in SOURCES if name == key or name.startswith(key + "/"))
        dest = OUTPUT / SOURCES[group] / src.relative_to(ROOT / group)
        if dest in inputs or not dest.resolve().is_relative_to(OUTPUT) or dest.is_symlink():
            raise ValueError(f"Unsafe or duplicate client input: {name}")
        inputs[dest] = src
    for required in ("index.js", "portable/Home.js", "portable/Mobile.js", "android/Clip.java.in"):
        if OUTPUT / required not in inputs:
            raise ValueError(f"Missing client source for {required}")
    for dest, src in inputs.items():
        dest.parent.mkdir(parents=True, exist_ok=True)
        if not dest.exists() or dest.read_bytes() != src.read_bytes():
            shutil.copyfile(src, dest)
    # Use the release packager's exact attribution set, including native notices.
    sys.path.insert(0, str(ROOT / "scripts/release"))
    from package_android_beta import notice_sources
    catalog = []
    for text, names in notice_sources(ROOT).items():
        title = names[0]
        if title.startswith("licenses/"):
            title = title.split("/")[2]
        catalog.append([title, "\n".join(names), text.decode("utf-8")])
    (OUTPUT / "portable/third-party.json").write_text(json.dumps(catalog, ensure_ascii=False), encoding="utf8")
    print(f"Staged {len(inputs)} inputs in {OUTPUT}")


if __name__ == "__main__":
    stage()
