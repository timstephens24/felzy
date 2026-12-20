# Felzy AppImage runtime sources and relinking

Distribute this complete archive alongside both AppImages at the same
download location. The Debian packages have no AppImage runtime. Electron,
FFmpeg and Felzy have separate source materials.

The type2 runtime is MIT licensed. Its executable statically incorporates
LGPL-2.1 libfuse. You may modify the library, relink the runtime for your
own use and reverse engineer it to debug those modifications. See
notices/libfuse-LGPL2.txt. Upstream modifies lib/mount.c for FUSERMOUNT_PROG.
The patch is in runtime.tar.gz at patches/libfuse/mount.c.diff. The source
archive includes the complete runtime and library sources, build scripts,
license texts and copyright notices. The lock lists URLs and SHA-256 digests.
runtimes.txt records the exact executable prefixes used on each CPU.

The pinned runtime was built by AppImage/type2-runtime at fedfad51acc2860b2916a1eef32ba4a500ff31ef
on 2026-10-19. Its upstream build recipe uses Alpine 3.21. The archived
aports snapshot is from that release branch at build time and includes
main/{musl,zlib,zstd} and community/mimalloc2 recipes and patches. The
versions are musl 1.2.5, zlib 1.3.2, zstd 1.5.6, mimalloc 2.1.7, libfuse
3.15.0 and squashfuse 0.5.2. The latter two are compiled from the supplied
archives. The Docker recipe uses Alpine packages for other toolchain and
library dependencies. Alpine updates may change the output bytes.

Extract to a writable folder. On Linux with Bash, GNU coreutils, tar, xz
and Docker available, run on the target CPU or with Docker emulation.
Run each command from the extracted directory.

```sh
sha256sum -c SHA256SUMS
bash appimage-relink.sh x86_64 /path/to/original-x86_64.AppImage
bash appimage-relink.sh aarch64 /path/to/original-aarch64.AppImage
```

Set FUSE_PATCH to the absolute path of an optional unified diff, applied
with patch -p1 after the upstream patch. The script uses the original
runtime build flags and writes rebuilt-ARCH. If given the matching original
AppImage, it also attaches the unmodified SquashFS payload to produce
relinked-ARCH.AppImage. No original signing key is required.
