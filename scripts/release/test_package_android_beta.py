import json
from pathlib import Path
import struct
import subprocess
import tarfile
import tempfile
import unittest
import zipfile

from package_android_beta import ABIS, archive, beta_version_code, build_id, native_sources, tracked, validate, verify_apk


def elf(identity: bytes, payload: bytes = b"") -> bytes:
    header = bytearray(84)
    header[:6] = b"\x7fELF\x01\x01"
    struct.pack_into("<I", header, 28, 52)
    struct.pack_into("<HH", header, 42, 32, 1)
    struct.pack_into("<I", header, 52, 4)
    struct.pack_into("<I", header, 56, 84)
    note = struct.pack("<III", 4, len(identity), 3) + b"GNU\0" + identity
    struct.pack_into("<I", header, 68, len(note))
    return bytes(header) + note + payload


class BetaPackagingTest(unittest.TestCase):
    def test_maintenance_stable(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            (root / "version.xcconfig").write_text("MARKETING_VERSION = 1.0.1\nFELZY_VERSION_SUFFIX =\nCURRENT_PROJECT_VERSION = 436\n")
            validate("1.0.1", 436, root)
            for invalid in (1, 430):
                with self.assertRaises(ValueError):
                    validate("1.0.1", invalid, root)

    def test_maintenance_beta_restarts_build_counter(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            (root / "version.xcconfig").write_text("MARKETING_VERSION = 1.0.1\n")
            validate("1.0.1-beta.1", 1, root)
            for abi in ABIS:
                first = beta_version_code("1.0.1-beta.1", 1, abi)
                self.assertGreater(first, beta_version_code("1.0.0-beta.9.10", 100, abi))
                self.assertEqual(first + 1, beta_version_code("1.0.1-beta.1", 2, abi))
                self.assertGreater(beta_version_code("1.0.1-beta.2", 1, abi), first + 99)

    def test_validates_only_matching_beta_versions(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            (root / "version.xcconfig").write_text("MARKETING_VERSION = 1.0.0\n")
            validate("1.0.0-beta.1", 205, root)
            for version in ["1.0.0-alpha.1", "1.0.0", "3.0.0-beta.1", "1.0.0-beta.0", "1.0.0-beta.1/other"]:
                with self.assertRaises(ValueError):
                    validate(version, 205, root)

    def test_stable_metadata_requires_matching_config(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            config = root / "version.xcconfig"
            config.write_text("MARKETING_VERSION = 1.0.0\nFELZY_VERSION_SUFFIX =\nCURRENT_PROJECT_VERSION = 430\n")
            validate("1.0.0", 430, root)
            with self.assertRaises(ValueError):
                validate("1.0.0", 429, root)
            config.write_text(config.read_text().replace("SUFFIX =", "SUFFIX = -alpha.1"))
            with self.assertRaises(ValueError):
                validate("1.0.0", 430, root)

    def test_resetting_build_number_keeps_android_upgrade_order(self):
        for abi, band in ABIS.items():
            with self.subTest(abi=abi):
                self.assertEqual(beta_version_code("1.0.0-beta.2", 222, abi), 20000 + band * 1000 + 222)
                first = beta_version_code("1.0.0-beta.3", 1, abi)
                self.assertEqual(first, 30000 + band * 1000 + 1)
                self.assertGreater(first, beta_version_code("1.0.0-beta.2", 999, abi))
                self.assertGreater(
                    beta_version_code("1.0.0-beta.4", 1, abi),
                    beta_version_code("1.0.0-beta.3", 999, abi),
                )

    def test_hotfix_builds_restart_at_one(self):
        for abi, band in ABIS.items():
            code = lambda version, build: beta_version_code("1.0.0-beta." + version, build, abi)
            self.assertEqual(code("6.1", 1), 64001 + band * 1000)
            self.assertGreater(code("6.1", 1), code("6", 999))
            self.assertGreater(code("6.2", 1), code("6.1", 99))
            self.assertGreater(code("7", 1), code("6.10", 99))
            with self.assertRaises(ValueError):
                code("6.1", 100)
            with self.assertRaises(ValueError):
                code("6.11", 1)

    def test_beta_seven_numbering(self):
        seen = set()
        for abi, start in zip(("armeabi-v7a", "arm64-v8a", "x86_64"), (70000, 72000, 74000)):
            def code(version, build):
                return beta_version_code("1.0.0-beta." + version, build, abi)

            self.assertEqual(code("7", 1), start)
            self.assertEqual(code("7", 2), start + 1)
            self.assertEqual(code("7.1", 1), start + 100)
            self.assertEqual(code("8", 1), start + 10000)
            for patch in range(11):
                version = f"7.{patch}" if patch else "7"
                for build in range(1, 101):
                    value = code(version, build)
                    self.assertNotIn(value, seen)
                    seen.add(value)
                with self.assertRaises(ValueError):
                    code(version, 101)

    def test_elf_build_id_survives_stripping_and_detects_replacement(self):
        self.assertEqual(build_id(elf(b"abcd", b"debug symbols")), build_id(elf(b"abcd")))
        self.assertNotEqual(build_id(elf(b"abcd")), build_id(elf(b"efgh")))

    def test_apk_requires_matching_native_libraries_and_beta_identity(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            apk, aar, metadata = root / "beta.apk", root / "native.aar", root / "output-metadata.json"
            libraries = {
                "libfelzy_dvfel.so": elf(b"aaaa", b"dvfp_seek_handoff"),
                "libfelzy_mpv_control.so": elf(b"bbbb", b"Java_com_timstephens24_felzy_mpv_NativeFelControl_seekHandoffNative"),
                "libavcodec.so": elf(b"cccc", b"av_mediacodec_set_native_fel_enabled"),
            }
            with zipfile.ZipFile(aar, "w") as z:
                for name, data in libraries.items():
                    z.writestr("jni/armeabi-v7a/" + name, data)
            with zipfile.ZipFile(apk, "w") as z:
                for name, data in libraries.items():
                    z.writestr("lib/armeabi-v7a/" + name, data)
                z.writestr("assets/licenses/native-fel-playback/NOTICE.txt", "notices")
            value = {"applicationId": "com.timstephens24.felzy.dev", "elements": [
                {"outputFile": apk.name, "versionName": "1.0.0-beta.1", "versionCode": 11205}]}
            metadata.write_text(json.dumps(value))
            self.assertEqual(len(verify_apk(apk, aar, metadata, "1.0.0-beta.1", 205)), 3)
            value["elements"][0]["versionName"] += "+build.205"
            metadata.write_text(json.dumps(value))
            with self.assertRaises(ValueError):
                verify_apk(apk, aar, metadata, "1.0.0-beta.1", 205)
            value["elements"][0]["versionName"] = "1.0.0-beta.1"
            value["elements"][0]["versionCode"] = 1201
            metadata.write_text(json.dumps(value))
            with self.assertRaises(ValueError):
                verify_apk(apk, aar, metadata, "1.0.0-beta.1", 205)

    def test_source_archive_excludes_untracked_signing_files(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            subprocess.run(["git", "init", "-q", str(root)], check=True)
            (root / "source.c").write_text("source")
            (root / "key.properties").write_text("private")
            subprocess.run(["git", "-C", str(root), "add", "source.c"], check=True)
            output = root / "source.tar.gz"
            hashes = archive(root, tracked(root), output, "felzy")
            self.assertEqual(set(hashes), {"source.c"})
            with tarfile.open(output) as tar:
                self.assertEqual(tar.getnames(), ["felzy/source.c"])
                self.assertEqual(tar.extractfile("felzy/source.c").read(), b"source")

    def test_64bit_packages_use_their_abi_codes_without_requiring_fel_helpers(self):
        for abi, offset in [("arm64-v8a", 2000), ("x86_64", 4000)]:
            with self.subTest(abi=abi), tempfile.TemporaryDirectory() as folder:
                root = Path(folder)
                apk, aar, metadata = root / "beta.apk", root / "native.aar", root / "metadata.json"
                with zipfile.ZipFile(aar, "w") as z:
                    z.writestr(f"jni/{abi}/libavcodec.so", elf(b"abcd"))
                with zipfile.ZipFile(apk, "w") as z:
                    z.writestr(f"lib/{abi}/libavcodec.so", elf(b"abcd"))
                    z.writestr("assets/licenses/native-fel-playback/NOTICE.txt", "notices")
                metadata.write_text(json.dumps({
                    "applicationId": "com.timstephens24.felzy.dev", "elements": [{
                        "outputFile": apk.name, "versionName": "1.0.0-beta.1", "versionCode": 10000 + offset + 205}]}))
                self.assertEqual(set(verify_apk(apk, aar, metadata, "1.0.0-beta.1", 205, abi)), {"libavcodec.so"})

    def test_missing_native_component_fails_closed(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            subprocess.run(["git", "init", "-q", str(root)], check=True)
            group = root / "platforms/android/group.json"
            group.parent.mkdir(parents=True)
            group.write_text(json.dumps({"artifacts": {"libmpv-android": {"components": ["ffmpeg"]}}}))
            with self.assertRaises(ValueError):
                native_sources(root)

    def test_archives_include_revision_for_rebuilding_without_git(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            source = root / "source.c"
            source.write_text("source")
            output = root / "native.tar.gz"
            hashes = archive(root, [source], output, "native-build", "a" * 40)
            self.assertIn("SOURCE-REVISION", hashes)
            with tarfile.open(output) as tar:
                self.assertEqual(tar.extractfile("native-build/SOURCE-REVISION").read(), b"a" * 40 + b"\n")


if __name__ == "__main__":
    unittest.main()
