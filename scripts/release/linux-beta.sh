#!/usr/bin/env bash
# Assemble on a Linux filesystem, including for the other CPU architecture.
set -euo pipefail
umask 022
payload=$(realpath "${1:?desktop payload required}")
test -s "$payload/unix-mpv.cjs"
test -s "$payload/serverAddress.js"
version=$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["version"])' "$payload/package.json")
if [[ $version == 1.0.1 ]]; then
    package_id=felzy
    title=Felzy
else
    package_id=felzy-beta
    title="Felzy Beta"
    [[ $version =~ ^1\.0\.[01]-beta\.[1-9][0-9]*(\.[1-9][0-9]*)?$ ]]
fi
debversion=${version/-beta/~beta}
out=${2:?new output directory required}
mkdir "$out"
out=$(realpath "$out")
cache=${FELZY_CACHE:-$HOME/.cache/felzy}
mkdir -p "$cache"
cache=$(realpath "$cache")
here=$(dirname "$(realpath "$0")")
export SOURCE_DATE_EPOCH=${SOURCE_DATE_EPOCH:-1796083200}
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
fetch() {
    if [[ ! -f $cache/$1 ]]; then
        curl --retry 3 -fsSL "$2/$1" -o "$work/download"
        echo "$3  $work/download" | sha256sum -c -
        mv "$work/download" "$cache/$1"
    fi
    echo "$3  $cache/$1" | sha256sum -c -
}
FELZY_CACHE="$cache" bash "$here/appimage-sources.sh" "$work/sources"
cp "$work/sources/Felzy-AppImage-sources.tar.gz" "$out/"
package() (
    arch=$1
    zip=electron-v45.7.0-linux-$2.zip
    runtime=runtime-$3
    fetch "$zip" https://github.com/electron/electron/releases/download/v45.7.0 "$4"
    fetch "$runtime" https://github.com/AppImage/type2-runtime/releases/download/continuous "$5"
    mkdir "$work/$arch"
    cd "$work/$arch"
    root=tree/opt/${package_id}
    mkdir -p "$root" tree/{DEBIAN,usr/{bin,share/{applications,pixmaps}}}
    unzip -q "$cache/$zip" -d "$root"
    rm "$root/resources/default_app.asar"
    chmod 755 "$root/electron" "$root/chrome-sandbox"
    mv "$root/electron" "$root/${package_id}"
    cp -R "$payload" "$root/resources/app"
    cp "$here/../../apps/desktop/linux-uhd.conf" "$root/resources/app/"
    cp "$root/resources/app/icon.png" tree/usr/share/pixmaps/${package_id}.png
    cat > tree/usr/share/applications/${package_id}.desktop <<DESKTOP
[Desktop Entry]
Name=$title
Type=Application
Exec=${package_id}
Icon=${package_id}
Categories=AudioVideo;Player;
Terminal=false
DESKTOP
    cat > tree/DEBIAN/control <<CONTROL
Package: ${package_id}
Version: ${debversion}
Architecture: $arch
Maintainer: Felzy <build@felzy.invalid>
Section: video
Priority: optional
Depends: mpv (>= 0.37), libgtk-3-0, libnss3, libasound2, libsecret-1-0, libgbm1, libxss1, libxtst6, libnotify4, libdrm2, libxkbcommon0, libx11-xcb1
Recommends: gnome-keyring, openjdk-21-jre-headless
Description: $title desktop media client
CONTROL
    # Chromium selects Ozone before Electron loads desktop.cjs.
    # Chromium recreates its X11 GPU child above mpv when resized. Composite
    # the UI in software while leaving native mpv rendering and decoding on GPU.
    cat > "$root/launch" <<'LAUNCH'
#!/bin/sh
# Portable sync locates java through JAVA_HOME. Desktop pairing also
# needs keytool when a per-user runtime isn't on the system PATH.
case ${JAVA_HOME:-} in
  *:*) ;;
  /*) if [ -x "$JAVA_HOME/bin/keytool" ] && ! command -v keytool >/dev/null 2>&1; then
        export PATH="${PATH:+$PATH:}$JAVA_HOME/bin"
      fi ;;
esac
if [ -n "$WAYLAND_DISPLAY" ] && { [ "$FELZY_WAYLAND" = 1 ] || [ -z "$DISPLAY" ]; }; then
  exec "$(dirname "$(readlink -f "$0")")/felzy-beta" --ozone-platform=wayland "$@"
fi
exec "$(dirname "$(readlink -f "$0")")/felzy-beta" --ozone-platform=x11 --disable-gpu-compositing "$@"
LAUNCH
    sed -i "s/felzy-beta/$package_id/g" "$root/launch"
    chmod 755 "$root/launch"
    ln -s /opt/${package_id}/launch tree/usr/bin/${package_id}
    find tree -type f ! -perm /111 -exec chmod 644 {} +
    find tree -type d -exec chmod 755 {} +
    find tree -exec touch -h -d "@$SOURCE_DATE_EPOCH" {} +
    dpkg-deb --root-owner-group -Zxz -z2 --build tree "$out/${package_id}_${debversion}_$arch.deb"
    mv tree/DEBIAN .
    rm tree/usr/bin/${package_id}
    cp tree/usr/share/{applications/${package_id}.desktop,pixmaps/${package_id}.png} tree/
    cp tree/${package_id}.png tree/.DirIcon
    cp "$here/appimage-runtime-license.txt" tree/
    cp -R "$work/sources/notices" tree/appimage-notices
    grep -Fx "runtime-$3 $(stat -c %s "$cache/$runtime") $5" tree/appimage-notices/runtimes.txt
    printf '%s\n' '#!/bin/sh' 'exec "$(dirname "$0")/opt/'"$package_id"'/launch" "$@"' > tree/AppRun
    chmod 755 tree/AppRun
    image="$out/Felzy-$version-$3.AppImage"
    cat "$cache/$runtime" > "$image"
    find tree -exec touch -h -d "@$SOURCE_DATE_EPOCH" {} +
    mksquashfs tree squash -all-root -no-xattrs -noappend -no-progress -comp zstd
    cat squash >> "$image"
    chmod 755 "$image"
)
package amd64 x64 x86_64 12d485d751fd7b301898d7186704f8826e639d9d246be12edc7f3bb0090e768d 617aa77314d57c8b8e4fae9c3f0b35af7b30d5529cb69e98f64f92510ed98a46
package arm64 arm64 aarch64 34f0aa414768e9703a00dc64fcd9e318ed4a65fa182e4ccac5e6b2e86c1121a8 9a72a744d221576c9347ec074243acc5c3c7568896b12714e0e82e9f0bf47900
(cd "$out"; sha256sum *.deb *.AppImage *.tar.gz > SHA256SUMS)
