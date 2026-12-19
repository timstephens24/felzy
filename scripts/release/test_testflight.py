"""Exercise the local release gate without access to Apple services."""
import os
from pathlib import Path
import subprocess
import tempfile
import unittest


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
        for name in ("git", "xcodebuild", "plutil", "codesign", "python3"):
            stub = self.root / name
            stub.write_text("""#!/bin/bash
echo "$0 $*" >> calls
case "$1" in
  rev-parse) echo fixture ;;
  -extract)
    case "$2" in
      CFBundleIdentifier) echo "com.timstephens24.felzy.$SUFFIX" ;;
      CFBundleVersion) echo 99 ;;
      FelzyBetaVersion) echo 1.0.0-beta.6 ;;
    esac ;;
esac
""")
            stub.chmod(0o755)

    def invoke(self, target, mode):
        return subprocess.run(["bash", self.script, target, "99", mode],
                              env=self.env, cwd=self.root, capture_output=True).returncode

    def test_separate_upload(self):
        for target, suffix in (("ios", "mobile"), ("tvos", "tvoslab")):
            self.env["SUFFIX"] = suffix
            calls = self.root / "calls"
            calls.write_text("")
            self.assertNotEqual(self.invoke(target, "publish"), 0)
            self.assertNotEqual(self.invoke(target, "upload-testflight"), 0)
            self.assertEqual(self.invoke(target, "archive"), 0)
            self.assertNotIn("-exportArchive", calls.read_text())
            self.assertEqual(self.invoke(target, "upload-testflight"), 0)
            self.assertEqual(calls.read_text().count("-exportArchive"), 1)
            (self.root / f"build/testflight/{target}-99/revision").write_text("different")
            self.assertNotEqual(self.invoke(target, "upload-testflight"), 0)
            self.assertEqual(calls.read_text().count("-exportArchive"), 1)
