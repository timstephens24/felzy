#!/usr/bin/env bash
# Validate both architectures without installing or running a foreign binary.
set -euo pipefail
cd "${1:?output directory required}"
sha256sum -c SHA256SUMS
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
tar xzf Felzy-AppImage-sources.tar.gz -C "$work"
sources=$work/Felzy-AppImage-sources
(cd "$sources" && sha256sum -c SHA256SUMS && bash -n appimage-relink.sh)
for arch in amd64 arm64; do
    cpu=x86_64
    machine=X86-64
    if [[ $arch == arm64 ]]; then cpu=aarch64; machine=AArch64; fi
    deb=felzy-beta_1.0.0~beta.8_$arch.deb
    image=Felzy-1.0.0-beta.8-$cpu.AppImage
    [[ $(dpkg-deb -f "$deb" Architecture) == "$arch" ]]
    [[ $(dpkg-deb -f "$deb" Version) == 1.0.0~beta.8 ]]
    dpkg-deb -x "$deb" "$work/$arch"
    player="$work/$arch/opt/felzy-beta"
    test -x "$player/launch"
    # Run the real launcher with a shell stand-in, including for foreign packages.
    probe="$work/launcher-$arch"
    mkdir -p "$probe/bin" "$probe/local java/bin"
    for tool in readlink dirname; do ln -s "$(command -v "$tool")" "$probe/bin/$tool"; done
    cp "$player/launch" "$probe/launch"
    printf '%s\n' '#!/bin/sh' 'command -v keytool' > "$probe/felzy-beta"
    chmod +x "$probe/felzy-beta"
    ln -s "$probe/felzy-beta" "$probe/local java/bin/keytool"
    run_launcher() {
        env -i PATH="$probe/bin" JAVA_HOME="$probe/local java" "$probe/launch"
    }
    test "$(run_launcher)" = "$probe/local java/bin/keytool"
    ln -s "$probe/felzy-beta" "$probe/bin/keytool"
    test "$(run_launcher)" = "$probe/bin/keytool"
    test "$(readlink "$work/$arch/usr/bin/felzy-beta")" = /opt/felzy-beta/launch
    grep -q -- '--ozone-platform=x11 --disable-gpu-compositing' "$player/launch"
    readelf -h "$player/felzy-beta" | grep -F "$machine"
    readelf -h "$image" | grep -F "$machine"
    for f in package.json serverAddress.js accounts.cjs services.cjs web/account.js web/app.js desktop.cjs unix-mpv.cjs player/shaders/ambient.glsl cast/shared-jvm.jar openwatchparty-license.txt; do
        test -s "$player/resources/app/$f"
    done
    test -s "$player/resources/app/linux-uhd.conf"
    test ! -e "$player/resources/default_app.asar"
    # Native runtime understands the same squashfs layout for either target.
    offset=$(python3 - "$image" <<'PY'
import struct, sys
with open(sys.argv[1], "rb") as f:
    header = f.read(64)
    sections = struct.unpack_from("<Q", header, 40)[0]
    size, count = struct.unpack_from("<HH", header, 58)
    print(sections + size * count)
PY
)
    unsquashfs -no-progress -offset "$offset" -d "$work/$cpu" "$image"
    test -x "$work/$cpu/AppRun"
    notices=$work/$cpu/appimage-notices
    for name in runtime.c runtime.txt libfuse-LGPL2.txt libfuse-copyright.txt mimalloc.txt musl.txt squashfuse.txt zlib.txt zstd.txt; do
        test -s "$notices/$name"
        cmp "$sources/notices/$name" "$notices/$name"
    done
    digest=$(head -c "$offset" "$image" | sha256sum | cut -d' ' -f1)
    grep -Fx "runtime-$cpu $offset $digest" "$sources/runtimes.txt"
    diff -qr "$player" "$work/$cpu/opt/felzy-beta"
done
