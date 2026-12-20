#!/usr/bin/env bash
# Generate notices for packaging and a separate corresponding-source archive.
set -euo pipefail
umask 022
here=$(dirname "$(realpath "$0")")
cache=${FELZY_CACHE:-$HOME/.cache/felzy}
mkdir -p "$cache"
cache=$(realpath "$cache")
dest=${1:?new destination required}
mkdir "$dest"
dest=$(realpath "$dest")
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
cd "$work"
mkdir notices
cp "$here"/appimage-{sources.lock,relink.sh,sources.md} .
while read -r digest name url; do
    if [[ ! -f "$cache/$name" ]]; then
        curl -fsSL --retry 3 "$url" -o download
        echo "$digest  download" | sha256sum -c -
        mv download "$cache/$name"
    fi
    cp "$cache/$name" .
    echo "$digest  $name" | sha256sum -c -
done < appimage-sources.lock
tar -xOf runtime.tar.gz --wildcards '*/LICENSE' > notices/runtime.txt
cmp notices/runtime.txt "$here/appimage-runtime-license.txt"
tar -xOf runtime.tar.gz --wildcards '*/src/runtime/runtime.c' > notices/runtime.c
tar -xOf fuse-3.15.0.tar.xz fuse-3.15.0/LICENSE > notices/libfuse.txt
tar -xOf fuse-3.15.0.tar.xz fuse-3.15.0/LGPL2.txt > notices/libfuse-LGPL2.txt
tar -xOf fuse-3.15.0.tar.xz --wildcards 'fuse-3.15.0/lib/*.c' 'fuse-3.15.0/include/*.h' \
    | grep -i 'copyright' | LC_ALL=C sort -u > notices/libfuse-copyright.txt
tar -xOf 0.5.2.tar.gz squashfuse-0.5.2/LICENSE > notices/squashfuse.txt
tar -xOf musl-1.2.5.tar.gz musl-1.2.5/COPYRIGHT > notices/musl.txt
for spec in zlib-1.3.2 zstd-1.5.6 mimalloc-2.1.7; do
    tar -xOf "$spec.tar.gz" "$spec/LICENSE" > "notices/${spec%-*}.txt"
done
cat >runtimes.txt <<'RUNTIMES'
runtime-x86_64 944632 617aa77314d57c8b8e4fae9c3f0b35af7b30d5529cb69e98f64f92510ed98a46
runtime-aarch64 936456 9a72a744d221576c9347ec074243acc5c3c7568896b12714e0e82e9f0bf47900
RUNTIMES
find . -type f -exec chmod 644 {} +
LC_ALL=C sha256sum *.tar.* appimage-* runtimes.txt notices/* > SHA256SUMS
chmod 755 .
tar --sort=name --mtime=@1796083200 --owner=0 --group=0 --numeric-owner \
    --transform='s,^\.,Felzy-AppImage-sources,' -cf - . | gzip -n > "$dest/Felzy-AppImage-sources.tar.gz"
cp -R notices "$dest/"
cp appimage-sources.md appimage-sources.lock runtimes.txt "$dest/notices/"
(cd "$dest" && sha256sum Felzy-AppImage-sources.tar.gz > SHA256SUMS)
