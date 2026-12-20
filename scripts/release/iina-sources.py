"""Fetch, verify and stage the IINA 1.5.2 library sources with Python 3.12+."""
import argparse
import hashlib
import io
import json
import shutil
import subprocess
import tarfile
import tempfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

HERE = Path(__file__).resolve().parent
NOTICES = HERE / "iina-notices"


def sha256(file):
    with file.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def supplement(repo, commit, archive, output):
    """Restore files omitted by git archive export-ignore attributes."""
    with tempfile.TemporaryDirectory() as scratch:
        def git(*args):
            return subprocess.check_output(["git", "-C", scratch, *args])
        git("init", "--bare", "-q")
        git("fetch", "--quiet", "--depth=1", repo, commit)
        with tarfile.open(archive) as t:
            existing = {entry.name.partition("/")[2] for entry in t}
        missing = []
        for line in git("ls-tree", "-r", "-z", commit).split(b"\0"):
            if not line:
                continue
            meta, path = line.decode().split("\t", 1)
            mode, kind, oid = meta.split()
            if path not in existing and kind == "blob":
                missing.append((path, mode, oid))
        data = subprocess.check_output(
            ["git", "-C", scratch, "cat-file", "--batch"],
            input="".join(oid+"\n" for _, _, oid in missing).encode())
        stream = io.BytesIO(data)
        with tarfile.open(output, "w", format=tarfile.GNU_FORMAT) as t:
            for path, mode, oid in missing:
                key, _, size = stream.readline().decode().split()
                content = stream.read(int(size))
                if key != oid or stream.read(1) != b"\n":
                    raise ValueError(path)
                entry = tarfile.TarInfo("extra/"+path)
                entry.mode = int(mode, 8) & 0o777
                entry.size = len(content)
                if mode == "120000":
                    entry.type = tarfile.SYMTYPE
                    entry.linkname = content.decode()
                    entry.size = 0
                t.addfile(entry, io.BytesIO(content))


def collect(folder, row, offline):
    path = folder / row["path"]
    if not path.exists() and not offline:
        path.parent.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory(dir=path.parent) as scratch:
            temp = Path(scratch) / "download"
            if "base" in row:
                supplement(row["url"], row["commit"], folder / row["base"], temp)
            else:
                subprocess.run(["curl", "--retry", "3", "--max-time", "300", "-fsSL",
                                row["url"], "-o", str(temp)], check=True)
            if sha256(temp) != row["sha256"]:
                raise ValueError(f"Unexpected source digest for {path}")
            temp.rename(path)
    if sha256(path) != row["sha256"]:
        raise ValueError(f"Source digest mismatch for {path}")


def extract(archive, out):
    out.mkdir(exist_ok=True, parents=True)
    with tarfile.open(archive) as stream:
        def strip(member, target):
            _, sep, name = member.name.partition("/")
            if not sep or not name:
                return None
            return tarfile.data_filter(member.replace(name=name), target)
        stream.extractall(out, filter=strip)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("folder", type=Path, help="Dedicated source kit directory")
    parser.add_argument("--offline", action="store_true", help="Only use existing archives")
    parser.add_argument("--stage", type=Path, help="New macOS or Linux recipe workspace")
    args = parser.parse_args()
    root = args.folder.resolve()
    records = json.loads((NOTICES / "archives.json").read_text())
    with ThreadPoolExecutor(6) as pool:
        for supplements in (False, True):
            rows = [row for row in records if ("base" in row) == supplements]
            list(pool.map(lambda row: collect(root, row, args.offline), rows))
    print(f"Verified {len(records)} source archives.")
    if root != HERE:
        shutil.copytree(NOTICES, root / NOTICES.name, dirs_exist_ok=True)
        for name in ["iina-sources.py", "iina-verify.py", "iina-sources.txt", "bundle-libmpv.sh",
                     "package-macos.sh", "FelzyVideo.m", "FelzyDisplay.swift"]:
            shutil.copyfile(HERE / name, root / name)
        files = sorted(p for p in root.rglob("*") if p.is_file() and p.name != "SHA256SUMS")
        sums = "".join(f"{sha256(p)}  {p.relative_to(root).as_posix()}\n" for p in files)
        (root / "SHA256SUMS").write_bytes(sums.encode())
    if args.stage:
        stage = args.stage.resolve()
        stage.mkdir(parents=True)
        extract(root / "recipes.tar.gz", stage)
        for row in records:
            archive = root / row["path"]
            if "unpack" in row:
                extract(archive, stage / "sources" / row["unpack"])
            elif row["path"].startswith("sources/"):
                (stage / "sources").mkdir(exist_ok=True)
                shutil.copyfile(archive, stage / row["path"])
        print(f"Staged upstream recipes and sources in {stage}")


if __name__ == "__main__":
    main()
