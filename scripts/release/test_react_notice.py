"""Guard the notices in each final client layout, independent of native signing."""
from contextlib import redirect_stdout
from io import StringIO
import json
from pathlib import Path
import runpy
import unittest


ROOT = Path(__file__).resolve().parents[2]
inspect_files = runpy.run_path(str(ROOT / "scripts/client/check-package.py"))["inspect_files"]


class ReactNoticeTest(unittest.TestCase):
    def test_package_identity_preserves_attribution_and_flags_stray_branding(self):
        checks = runpy.run_path(str(ROOT / "scripts/client/check-package.py"))
        audit = checks["check_identity"]
        product, author = checks["UPSTREAM_NAMES"]
        bundle = "resources/app/web/app.js"
        notice = (ROOT / "licenses/android/native-fel-playback/NOTICE.txt").read_bytes()
        files = {bundle: notice + b"Choose the beta 5 " + product + b".db file"}
        audit(files, files.get, bundle)
        for marker in (product, author):
            with self.assertRaisesRegex(SystemExit, "package path"):
                audit({marker.decode() + ".png"}, files.get, bundle)
            for path in (bundle, "resources/app/desktop.cjs", "resources/app/web/index.html"):
                with self.assertRaisesRegex(SystemExit, "renderer"):
                    audit({path}, lambda _: notice + b"Welcome to " + marker.upper(), bundle)

    def test_renderer_dependency_attributions(self):
        lock = json.loads((ROOT / "ui/shared/package-lock.json").read_text(encoding="utf-8"))
        text = (ROOT / "ui/shared/react-license.txt").read_text(encoding="utf-8")
        for name, holder in (
            ("@babel/runtime", "Sebastian McKenzie"),
            ("css-in-js-utils", "Robin Frischmann"),
            ("fbjs", "Facebook, Inc."),
            ("hyphenate-style-name", "Espen Hovlandsdal"),
            ("inline-style-prefixer", "Robin Frischmann"),
            ("memoize-one", "Alexander Reardon"),
            ("nullthrows", "Andres Suarez"),
            ("qrcode-generator", "Kazuhiko Arase"),
            ("styleq", "Nicolas Gallagher"),
        ):
            with self.subTest(package=name):
                version = lock["packages"]["node_modules/" + name]["version"]
                heading = f"{name} {version}\n\n"
                self.assertIn(heading, text)
                section = text.split(heading, 1)[1].split("\n\n\n", 1)[0]
                self.assertIn(holder, section)
                clause = "Redistribution and use" if name == "hyphenate-style-name" else "Permission is hereby granted"
                self.assertIn(clause, section)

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
