"""Materialize the pinned MPVKit package from a previously resolved Xcode cache."""
from pathlib import Path
import os, re, shutil, subprocess, tempfile

cache = Path(os.environ["FELZY_MPV_PACKAGES"]).resolve()
checkout = cache / "checkouts/mpv-build"
pin = Path(__file__).with_name("mpv.yml").read_text().split()[1]
if subprocess.check_output(["git", "-C", checkout, "rev-parse", "HEAD"], text=True).strip() != pin:
    raise SystemExit("Resolve Felzy's pinned MPVKit revision first")
package = Path(__file__).resolve().parent / "MPVKit"
if package.exists():
    if (package / ".revision").read_text() != pin:
        raise SystemExit("Use a clean staging directory for the new MPVKit revision")
else:
    with tempfile.TemporaryDirectory(dir=package.parent) as temp:
        root = Path(temp) / "MPVKit"
        shutil.copytree(checkout / "Sources", root / "Sources")
        def local(match):
            name = match[1]
            artifact = cache / "artifacts/mpv-build" / name / (name + ".xcframework")
            if not (artifact / "Info.plist").is_file():
                raise SystemExit("Missing " + name)
            subprocess.run(["cp", "-cR", artifact, root], check=True)
            return '.binaryTarget(name: "' + name + '", path: "' + artifact.name + '")'
        manifest = re.sub(r'\.binaryTarget\(\s*name: "(\w+)",\s*url: "[^"]+",\s*checksum: "[^"]+"\s*\)', local, (checkout / "Package.swift").read_text())
        if "url:" in manifest:
            raise SystemExit("Unexpected binary dependency")
        (root / "Package.swift").write_text(manifest)
        (root / ".revision").write_text(pin)
        root.rename(package)
