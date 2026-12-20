#!/usr/bin/env bash
# Run inside the extracted source bundle. No privileged host installs.
set -euo pipefail
cd "$(dirname "$(realpath "$0")")"
case "${1:-}" in
  x86_64) platform=linux/amd64 ;;
  aarch64) platform=linux/arm64 ;;
  *) echo 'Usage: bash appimage-relink.sh x86_64|aarch64 [original.AppImage]' >&2; exit 2 ;;
esac
arch=$1
sha256sum -c SHA256SUMS
dir=$(mktemp -d)
trap 'rm -rf -- "$dir"' EXIT
tar xf runtime.tar.gz -C "$dir" --strip-components=1
cd "$dir"
echo 'https://github.com/AppImage/type2-runtime/commit/fedfad5' > src/runtime/version
# Build the patched static library and squashfuse from the supplied sources.
# Set FUSE_PATCH to an additional local patch relative to fuse-3.15.0/.
cp "$OLDPWD/"{fuse-3.15.0.tar.xz,0.5.2.tar.gz} .
sed -i -e 's|^wget .*fuse-3.15.0.tar.xz$|cp /inputs/fuse-3.15.0.tar.xz .|' \
       -e 's|^wget .*0.5.2.tar.gz"$|cp /inputs/0.5.2.tar.gz .|' scripts/common/install-dependencies.sh
if [[ -n ${FUSE_PATCH:-} ]]; then
    cp "$FUSE_PATCH" patches/libfuse/custom.diff
    sed -i '/mount.c.diff/a patch -p1 < "$this_dir"/../../patches/libfuse/custom.diff' scripts/common/install-dependencies.sh
fi
sed -i "s/meson setup --prefix/meson setup -Duseroot=false -Dtests=false -Dexamples=false --prefix/" scripts/common/install-dependencies.sh
sed -i '/^WORKDIR/i COPY fuse-3.15.0.tar.xz 0.5.2.tar.gz /inputs/' scripts/docker/Dockerfile
destination=$OLDPWD
if [[ -n ${2:-} ]]; then
    case $2 in /*) original=$2 ;; *) original=$destination/$2 ;; esac
fi
if [[ ${FELZY_ALPINE_ROOT:-} ]]; then
    # Use only a new isolated build root. The temporary guest gets a copy
    # of the inputs and never sees the host filesystem.
    root=$(realpath "$FELZY_ALPINE_ROOT")
    [[ $root != / && -f $root/etc/alpine-release ]]
    mkdir "$root/inputs" "$root/ws"
    cp fuse-3.15.0.tar.xz 0.5.2.tar.gz "$root/inputs/"
    cp -R src scripts patches "$root/ws/"
    unshare -Ur chroot "$root" /bin/bash -ec 'export TAR_OPTIONS=--no-same-owner; cd /ws; bash scripts/common/install-dependencies.sh; bash scripts/build-runtime.sh'
    cp -R "$root/ws/out" .
else
    docker build --platform "$platform" -f scripts/docker/Dockerfile -t "felzy-relink:$arch" .
    docker run --rm --platform "$platform" -u "$(id -u):$(id -g)" -v "$dir:/ws" -w /ws \
    "felzy-relink:$arch" bash scripts/build-runtime.sh
fi
cp "out/runtime-$arch" "$destination/rebuilt-$arch"
if [[ -n ${original:-} ]]; then
    cd "$destination"
    image="relinked-$arch.AppImage"
    [[ ! -e $image ]]
    offset=$(awk -v name="runtime-$arch" '$1==name {print $2}' runtimes.txt)
    digest=$(awk -v name="runtime-$arch" '$1==name {print $3}' runtimes.txt)
    head -c "$offset" "$original" | sha256sum | grep -q "^$digest "
    cat "rebuilt-$arch" > "$image"
    tail -c "+$((offset+1))" "$original" >> "$image"
    chmod 755 "$image"
fi
