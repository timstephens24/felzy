"""Compare signed IINA library code and data against the hotfix CI artifact."""
import hashlib
import json
import struct
import sys
import zipfile
from pathlib import Path


def digest(data):
    return hashlib.sha256(data).hexdigest()


def sections(data):
    magic, count = struct.unpack_from(">II", data)
    if magic != 0xcafebabe or count != 2:
        raise ValueError("Expected two Mach-O slices")
    for i in range(count):
        cpu, _, offset, size, _ = struct.unpack_from(">5I", data, 8 + 20*i)
        arch = {0x1000007: "x86_64", 0x100000c: "arm64"}[cpu]
        part = data[offset:offset+size]
        header = struct.unpack_from("<8I", part)
        if header[0] != 0xfeedfacf or header[1] != cpu:
            raise ValueError("Invalid Mach-O header")
        pos = 32
        hashes = {}
        for _ in range(header[4]):
            cmd, length = struct.unpack_from("<II", part, pos)
            if cmd == 0x19:  # LC_SEGMENT_64
                num, = struct.unpack_from("<I", part, pos+64)
                for n in range(num):
                    name, segment, _, size, start = struct.unpack_from(
                        "<16s16sQQI", part, pos+72+80*n)
                    if not start or not size:
                        continue
                    key = (segment.rstrip(b"\0")+b"/"+name.rstrip(b"\0")).decode()
                    if start+size > len(part) or key in hashes:
                        raise ValueError(key)
                    hashes[key] = digest(part[start:start+size])
            pos += length
        if "__TEXT/__text" not in hashes:
            raise ValueError("Missing code")
        yield arch, hashes


def compare(upstream, folder):
    report = {}
    with zipfile.ZipFile(upstream) as z:
        for binary in sorted(folder.glob("*.dylib")):
            ci = z.read(binary.name)
            released = binary.read_bytes()
            a, b = dict(sections(ci)), dict(sections(released))
            if set(a) != {'arm64', 'x86_64'}:
                raise ValueError(binary.name)
            report[binary.name] = {"ci_sha256": digest(ci), "release_sha256": digest(released),
                                   "sections": b, "match": a == b}
    return report


if __name__ == "__main__":
    if len(sys.argv) != 4:
        raise SystemExit("Usage: iina-verify.py iina-deps-fat.zip extracted-dylib-dir output.json")
    artifact = Path(sys.argv[1])
    if digest(artifact.read_bytes()) != "6038ce5ab716ff405b595977a5655513ea9db0afec41763d59988b03e73b67af":
        raise ValueError("Expected CI artifact 15168271671")
    result = compare(artifact, Path(sys.argv[2]))
    if len(result) != 44 or not all(v["match"] for v in result.values()):
        raise ValueError("Release sections differ from upstream build")
    Path(sys.argv[3]).write_bytes((json.dumps(result, indent=2)+"\n").encode())
    print(sum(v["match"] for v in result.values()), len(result))
