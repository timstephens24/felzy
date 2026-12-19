"""Guard the notices in each final client layout, independent of native signing."""
from contextlib import redirect_stdout
from io import StringIO
from pathlib import Path
import runpy
import unittest


ROOT = Path(__file__).resolve().parents[2]
inspect_files = runpy.run_path(str(ROOT / "scripts/client/check-package.py"))["inspect_files"]


class ReactNoticeTest(unittest.TestCase):
    def test_platform_locations_and_integrity(self):
        text = (ROOT / "ui/shared/react-license.txt").read_bytes()
        for bundle, prefix in (
            ("assets/index.android.bundle", "assets/"),
            ("main.jsbundle", ""),
            ("resources/app/web/app.js", "resources/app/"),
        ):
            with self.subTest(bundle=bundle):
                files = {bundle: b"renderer"}
                notice = prefix + "react-license.txt"
                with self.assertRaisesRegex(SystemExit, "React license"):
                    inspect_files(files, files.get, [], bundle)
                files[notice] = text[:128]
                with self.assertRaisesRegex(SystemExit, "React license"):
                    inspect_files(files, files.get, [], bundle)
                files[notice] = text
                with redirect_stdout(StringIO()):
                    inspect_files(files, files.get, [], bundle)
