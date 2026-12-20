from pathlib import Path
import unittest

from package_android_beta import combined_notices, tracked


class CombinedNoticesTest(unittest.TestCase):
    def test_all_license_inputs_are_preserved(self):
        root = Path(__file__).resolve().parents[2]
        result = combined_notices(root)
        for path in tracked(root):
            name = path.relative_to(root).as_posix()
            if (name.startswith(("licenses/", "native/fel/licenses/", "scripts/release/iina-notices/")) and path.parent != root / "licenses"
                    or name.endswith("-license.txt")):
                with self.subTest(source=name):
                    self.assertTrue(name.encode() in result, name)
                    self.assertTrue(path.read_bytes() in result, name)
