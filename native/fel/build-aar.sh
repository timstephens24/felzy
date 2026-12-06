#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-3.0-or-later
# Run after the pinned mpv-build's download.sh has applied its own patches.
set -euo pipefail
felzy="$(cd "$(dirname "$0")/../.." && pwd)"
build="$(cd "${1:?Usage: build-aar.sh /path/to/pinned/mpv-build}" && pwd)"
source_revision() {
    if test -e "$1/.git"; then
        if ! git -C "$1" rev-parse HEAD 2>/dev/null; then
            # Windows-created worktrees can point to a Windows path in .git.
            if command -v wslpath >/dev/null && command -v git.exe >/dev/null; then
                git.exe -C "$(wslpath -w "$1")" rev-parse HEAD | tr -d '\r'
            else
                git -C "$1" rev-parse HEAD
            fi
        fi
    else
        cat "$1/SOURCE-REVISION"
    fi
}
test "$(source_revision "$build")" = b92612fd1950fa4e9cf44e2d06e5cfc08219bf3a
ffmpeg="$build/platforms/android/deps/ffmpeg"
apply_once() {
    local source="$1" patch="$2"
    if git -C "$source" apply --check "$patch" 2>/dev/null; then
        git -C "$source" apply "$patch"
    else
        # Corresponding-source archives already contain the patched files.
        git -C "$source" apply --reverse --check "$patch"
    fi
}
apply_once "$ffmpeg" "$felzy/native/fel/0001-mediacodec-native-fel.patch"
apply_once "$ffmpeg" "$felzy/native/fel/0002-mov-p7-vdep-merge.patch"
apply_once "$build/platforms/android/deps/mpv" "$felzy/native/fel/0003-mpv-audiotrack-eac3-preroll.patch"
cp "$felzy/native/fel/mov_fel.h" "$ffmpeg/libavformat/"
cp "$felzy/native/fel/mediacodec_fel.h" "$ffmpeg/libavcodec/"
cp "$felzy/android/mpv/src/main/cpp/include/dvfelplay.h" "$ffmpeg/libavcodec/"

# The bridge state machine can run on the host without a device or compositor.
cc -std=c11 -O2 -Wall -Wextra -Werror \
  -I"$felzy/native/fel" -I"$felzy/android/mpv/src/main/cpp/include" \
  "$felzy/native/fel/session_test.c" -ldl -o "$build/fel-session-test"
"$build/fel-session-test"
c++ -std=c++17 -O2 -Wall -Wextra -Werror \
  -I"$felzy/android/mpv/src/main/cpp/src" \
  "$felzy/native/fel/seek_handoff_test.cpp" -o "$build/fel-seek-handoff-test"
"$build/fel-seek-handoff-test"

cd "$build"
bash platforms/android/build.sh --arch armv7l
bash platforms/android/package.sh --arch armv7l
ndk="$(sed -n 's/^ndk=//p' toolchain/android.txt)"
sdk="${ANDROID_HOME:?ANDROID_HOME is required}"
cc="$sdk/ndk/$ndk/toolchains/llvm/prebuilt/linux-x86_64/bin/armv7a-linux-androideabi25-clang"
"$cc" \
  -D_GNU_SOURCE -std=c17 -O2 -Wall -Wextra -Werror \
  -Iplatforms/android/prefix/armeabi-v7a/include "$felzy/native/fel/inspect_mp4.c" \
  -Lplatforms/android/prefix/armeabi-v7a/lib -lavformat -lavcodec -lavutil -ldl -lm \
  -o dist/release/inspect-mp4
"$cc" -D_GNU_SOURCE -std=c17 -O2 -Wall -Wextra -Werror \
  -I"$ffmpeg/_build" -I"$ffmpeg" -I"$felzy/native/fel" "$felzy/native/fel/mov_fel_test.c" \
  -Lplatforms/android/prefix/armeabi-v7a/lib -lavutil -o dist/release/mov-fel-test
"$cc" -D_GNU_SOURCE -std=c17 -O2 -Wall -Wextra -Werror \
  "$felzy/native/fel/lifetime_test.c" -ldl -o dist/release/fel-lifetime-test
cmake -S "$felzy/android/mpv/src/main/cpp" -B "$build/dist/fel-companion" -G Ninja \
  -DCMAKE_TOOLCHAIN_FILE="$sdk/ndk/$ndk/build/cmake/android.toolchain.cmake" \
  -DANDROID_ABI=armeabi-v7a -DANDROID_PLATFORM=android-26 -DANDROID_STL=c++_shared \
  -DCMAKE_BUILD_TYPE=RelWithDebInfo \
  -DFELZY_LIBDOVI="$build/platforms/android/prefix/armeabi-v7a/lib/libdovi.a"
cmake --build "$build/dist/fel-companion" --parallel 4

# Verify upstream tarballs before using their three unchanged ABIs. Replace
# ARMv7 in this private staging directory, never in the published cache.
stock="$(python3 platforms/android/lib/fetch-tarballs.py)"
mkdir -p dist/fel-tarballs
for abi in arm64-v8a x86 x86_64; do
  matches=("$stock"/*-"$abi".tar.gz)
  test "${#matches[@]}" = 1
  cp "${matches[0]}" "dist/fel-tarballs/libmpv-android-$abi.tar.gz"
done
cp dist/release/libmpv-android-armeabi-v7a.tar.gz dist/fel-tarballs/
bash platforms/android/lib/build-aar.sh --tarballs dist/fel-tarballs -- testDebugUnitTest

# Add the optional companion after packaging so the upstream API-25 native
# set and its license-consistency checks stay intact. The companion is API26+,
# dynamically loaded only on Gazelle. Preserve its unstripped binary separately.
staging="$build/dist/fel-aar-extra"
mkdir -p "$staging/jni/armeabi-v7a" "$staging/assets/licenses/felzy-fel"
cp dist/fel-companion/libfelzy_dvfel.so "$staging/jni/armeabi-v7a/"
cp dist/fel-companion/libfelzy_mpv_control.so "$staging/jni/armeabi-v7a/"
cp "$felzy/native/fel/licenses/"* "$staging/assets/licenses/felzy-fel/"
cp "$felzy/android/mpv/src/main/cpp/PROVENANCE.md" "$staging/assets/licenses/felzy-fel/"
output="$build/dist/release/mpv-android-fel.aar"
cp dist/release/mpv-android.aar "$output"
(cd "$staging" && zip -q -r "$output" jni assets)
(cd dist/release && sha256sum mpv-android-fel.aar > mpv-android-fel.aar.sha256)
source_revision "$felzy" > "$build/dist/release/felzy-source.txt"
source_revision "$build" > "$build/dist/release/mpv-build-source.txt"
