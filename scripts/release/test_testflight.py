"""Exercise the local release gate without access to Apple services."""
import os
from pathlib import Path
import plistlib
import runpy
import subprocess
import tempfile
import unittest


class ApplePackages(unittest.TestCase):
    def test_archive_metadata_and_embedded_provider(self):
        script = Path(__file__).resolve().parents[1] / "client/check-package.py"
        check = runpy.run_path(str(script))["check_apple"]
        with tempfile.TemporaryDirectory() as directory:
            app = Path(directory)
            info = dict(CFBundleIdentifier="com.timstephens24.felzy.mobile",
                        CFBundleDisplayName="Felzy Beta", CFBundleVersion="99",
                        CFBundleShortVersionString="1.0.0")

            def verify():
                (app / "Info.plist").write_bytes(plistlib.dumps(info))
                check(app)

            with self.assertRaisesRegex(SystemExit, "beta metadata"):
                verify()
            info["FelzyBetaVersion"] = "1.0.0-beta.8"
            verify()
            info["CFBundleIdentifier"] = "com.timstephens24.felzy.tvoslab"
            with self.assertRaisesRegex(SystemExit, "URL scheme"):
                verify()
            info["CFBundleURLTypes"] = [{"CFBundleURLSchemes": ["felzy"]}]
            with self.assertRaisesRegex(SystemExit, "Missing Top Shelf file"):
                verify()
            extension = app / "PlugIns/FelzyTopShelf.appex"
            extension.mkdir(parents=True)
            for name in ("FelzyTopShelf", "PrivacyInfo.xcprivacy"):
                (extension / name).write_bytes(b"fixture")
            plugin = dict(CFBundleIdentifier=info["CFBundleIdentifier"] + ".TopShelfExtension",
                          CFBundleExecutable="FelzyTopShelf", CFBundlePackageType="XPC!",
                          CFBundleVersion="99", CFBundleShortVersionString="1.0.0",
                          NSExtension=dict(NSExtensionPointIdentifier="com.apple.tv-top-shelf",
                                           NSExtensionPrincipalClass="FelzyTopShelf.TopShelfProvider"))
            (extension / "Info.plist").write_bytes(plistlib.dumps(plugin))
            verify()
            info["CFBundleVersion"] = "100"
            with self.assertRaisesRegex(SystemExit, "CFBundleVersion"):
                verify()


@unittest.skipIf(os.name == "nt", "Requires Bash on a POSIX host")
class AppleGate(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        release = self.root / "scripts/release"
        release.mkdir(parents=True)
        self.script = release / "testflight.sh"
        self.script.write_bytes(Path(__file__).with_name(self.script.name).read_bytes())
        (release / "apple-beta.sh").write_text("exit 0\n")
        self.env = dict(os.environ, PATH=f"{self.root}:/usr/bin:/bin",
                        FELZY_IOS_HOST=str(self.root), FELZY_TVOS_HOST=str(self.root),
                        APPLE_TEAM_ID="FAKETEAM01")
        for name in ("git", "xcodebuild", "plutil", "codesign", "python3", "xcrun"):
            stub = self.root / name
            stub.write_text("""#!/bin/bash
echo "$0 $*" >> calls
case "$1" in
  rev-parse) echo fixture ;;
  dwarfdump)
    case "$3" in
      *FelzyTopShelf.appex.dSYM) echo "UUID: ${SHELF_UUID:-shelf} (arm64)" ;;
      */FelzyTopShelf) echo "UUID: shelf (arm64)" ;;
      *) echo "UUID: host (arm64)" ;;
    esac ;;
  -extract)
    case "$2" in
      CFBundleIdentifier) echo "com.timstephens24.felzy.$SUFFIX" ;;
      CFBundleVersion) echo 99 ;;
      FelzyBetaVersion) echo 1.0.0-beta.8 ;;
    esac ;;
esac
""")
            stub.chmod(0o755)

    def invoke(self, target, mode):
        return subprocess.run(["bash", self.script, target, "99", mode],
                              env=self.env, cwd=self.root, capture_output=True).returncode

    def test_reject_stale_extension_symbols(self):
        self.env["SUFFIX"] = "tvoslab"
        self.assertEqual(self.invoke("tvos", "archive"), 0)
        self.env["SHELF_UUID"] = "stale"
        self.assertNotEqual(self.invoke("tvos", "upload-testflight"), 0)
        self.assertNotIn("-exportArchive", (self.root / "calls").read_text())

    def test_separate_upload(self):
        for target, suffix in (("ios", "mobile"), ("tvos", "tvoslab")):
            self.env["SUFFIX"] = suffix
            calls = self.root / "calls"
            calls.write_text("")
            self.assertNotEqual(self.invoke(target, "publish"), 0)
            self.assertNotEqual(self.invoke(target, "upload-testflight"), 0)
            self.assertEqual(self.invoke(target, "archive"), 0)
            self.assertIn(f"FELZY_KIT_DIR={self.root}/shared/build/bin/{target}Arm64/releaseFramework",
                          calls.read_text())
            self.assertNotIn("-exportArchive", calls.read_text())
            self.assertEqual(self.invoke(target, "upload-testflight"), 0)
            self.assertEqual(calls.read_text().count("-exportArchive"), 1)
            (self.root / f"build/testflight/{target}-99/revision").write_text("different")
            self.assertNotEqual(self.invoke(target, "upload-testflight"), 0)
            self.assertEqual(calls.read_text().count("-exportArchive"), 1)
