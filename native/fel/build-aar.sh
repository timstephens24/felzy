#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-3.0-or-later
# Run after the pinned mpv-build's download.sh has applied its own patches.
set -euo pipefail
# Noninteractive WSL shells do not load the rustup profile.
if ! command -v rustup >/dev/null && [[ -x "$HOME/.cargo/bin/rustup" ]]; then
    export PATH="$HOME/.cargo/bin:$PATH"
fi
felzy="$(cd "$(dirname "$0")/../.." && pwd)"
build="$(cd "${1:?Usage: build-aar.sh /path/to/pinned/mpv-build [base-source-tree]}" && pwd)"
base="${2:-$build/dist/native-base}"
[[ "$base" == /* ]] || base="$PWD/$base"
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
# Chroma changes a hunk introduced by 0001. Verify the underlying FEL
# patch in a scratch copy when rebuilding a patched source archive.
fel_patch="$felzy/native/fel/0001-mediacodec-native-fel.patch"
chroma_patch="$felzy/native/fel/0011-mediacodec-chroma.patch"
vc1_patch="$felzy/native/fel/0024-ffmpeg-vc1-mediacodec.patch"
# Check older patches on the pre-VC-1 source without changing an archived tree.
without_vc1() (
    local src="$1" scratch
    shift
    scratch=$(mktemp -d)
    trap 'rm -rf -- "$scratch"' EXIT
    cd "$src"
    cp --parents configure libavcodec/{Makefile,allcodecs.c,mediacodecdec.c,bsf/hevc_mp4toannexb.c,mediacodec.c,mediacodec.h,mediacodecdec_common.c,mediacodecdec_common.h} "$scratch"
    git -C "$scratch" apply --reverse "$vc1_patch"
    "$@" "$scratch"
)
check_fel_stack() {
    git -C "$1" apply --reverse "$chroma_patch"
    git -C "$1" apply --reverse --check "$fel_patch"
}
if git -C "$ffmpeg" apply --reverse --check "$vc1_patch" 2>/dev/null; then
    without_vc1 "$ffmpeg" check_fel_stack
elif git -C "$ffmpeg" apply --reverse --check "$chroma_patch" 2>/dev/null; then
    (
        scratch=$(mktemp -d)
        trap 'rm -rf -- "$scratch"' EXIT
        cd "$ffmpeg"
        cp --parents libavcodec/{bsf/hevc_mp4toannexb.c,mediacodec.c,mediacodec.h,mediacodecdec.c,mediacodecdec_common.c,mediacodecdec_common.h} "$scratch"
        git -C "$scratch" apply --reverse "$chroma_patch"
        git -C "$scratch" apply --reverse --check "$fel_patch"
    )
else
    apply_once "$ffmpeg" "$fel_patch"
fi
apply_once "$ffmpeg" "$felzy/native/fel/0002-mov-p7-vdep-merge.patch"
if ! git -C "$ffmpeg" apply --reverse --check "$vc1_patch" 2>/dev/null; then
    apply_once "$ffmpeg" "$chroma_patch"
fi
apply_vc1() {
    apply_once "$1" "$vc1_patch"
    cp "$felzy/native/fel/mediacodec_vc1.h" "$1/libavcodec/"
    apply_once "$2" "$felzy/native/fel/0024-mpv-vc1-rate.patch"
}
mpv="$build/platforms/android/deps/mpv"
apply_vc1 "$ffmpeg" "$mpv"
mat_pause="$felzy/native/fel/0008-mpv-truehd-pause.patch"
tv_pause="$felzy/native/fel/0017-mpv-tv-audio-pause.patch"
tv_preroll="$felzy/native/fel/0018-mpv-tv-pause-preroll.patch"
# 0018 extends the silence writer from 0008. Its presence on a source
# archive prevents a standalone reverse check of 0008.
tv_patched=false
if git -C "$mpv" apply --reverse --check "$tv_preroll" 2>/dev/null; then
    tv_patched=true
fi
# 0008 revises hunks from 0003 and 0004. Their reverse checks
# would fail on an already patched corresponding-source archive.
if ! "$tv_patched" && ! git -C "$mpv" apply --reverse --check "$mat_pause" 2>/dev/null; then
    apply_once "$mpv" "$felzy/native/fel/0003-mpv-audiotrack-eac3-preroll.patch"
    apply_once "$mpv" "$felzy/native/fel/0004-mpv-mediacodec-start.patch"
fi
apply_shared_mpv_patches() {
    apply_once "$1" "$felzy/native/fel/0005-mpv-mediacodec-pause.patch"
    apply_once "$1" "$felzy/native/fel/0006-mpv-audiotrack-priority.patch"
    apply_once "$1" "$felzy/native/fel/0007-mpv-truehd-mat.patch"
    apply_once "$1" "$felzy/native/fel/0009-mpv-dts-backwards-pts.patch"
    # 0016 revises 0010's feedback loop. A fully patched archive can no
    # longer pass the standalone reverse check for 0010.
    local confirmed="$felzy/native/fel/0016-mpv-confirmed-drops.patch"
    if ! git -C "$1" apply --reverse --check "$confirmed" 2>/dev/null; then
        apply_once "$1" "$felzy/native/fel/0010-mpv-presentation-feedback.patch"
        apply_once "$1" "$confirmed"
    fi
    apply_once "$1" "$felzy/native/fel/0011-mpv-resume-clock.patch"
    python3 "$felzy/native/fel/test_resume_clock.py" "$1/audio/out/buffer.c"
    python3 "$felzy/native/fel/test_present_pause.py" "$1/video/out/vo_mediacodec.c"
    python3 "$felzy/native/fel/test_dts_pts.py" "$1/filters/f_decoder_wrapper.c"
}
apply_shared_mpv_patches "$mpv"
# Homatics runs the ARMv7 player with the startup hooks from 0003/0004.
if ! "$tv_patched"; then
    apply_once "$mpv" "$mat_pause"
fi
# 0015 extends both the AudioTrack and first-frame changes. Source
# archives may already include them, or stop at an earlier patch.
onn_clock="$felzy/native/fel/0015-mpv-onn-start-resume.patch"
# 0021 extends the same video gate as 0015 in patched source archives.
core_start="$felzy/native/fel/0021-mpv-dts-preroll-start.patch"
dv_start="$felzy/native/fel/0022-mpv-onn-dv-ddp-start.patch"
dolby_start="$felzy/native/fel/0023-mpv-dolby-start.patch"
if ! git -C "$mpv" apply --reverse --check "$dolby_start" 2>/dev/null; then
    if ! git -C "$mpv" apply --reverse --check "$dv_start" 2>/dev/null &&
       ! git -C "$mpv" apply --reverse --check "$core_start" 2>/dev/null &&
       ! git -C "$mpv" apply --reverse --check "$onn_clock" 2>/dev/null; then
        onn_start="$felzy/native/fel/0014-mpv-onn-first-frame.patch"
        if ! git -C "$mpv" apply --reverse --check "$onn_start" 2>/dev/null; then
            apply_once "$mpv" "$felzy/native/fel/0012-mpv-iec-first-frame.patch"
            apply_once "$mpv" "$onn_start"
        fi
        apply_once "$mpv" "$felzy/native/fel/0013-mpv-onn-audiotrack.patch"
        apply_once "$mpv" "$onn_clock"
    fi
    if ! git -C "$mpv" apply --reverse --check "$dv_start" 2>/dev/null; then
        apply_once "$mpv" "$core_start"
        apply_once "$mpv" "$dv_start"
    fi
fi
apply_once "$mpv" "$tv_pause"
apply_once "$mpv" "$tv_preroll"
apply_once "$mpv" "$felzy/native/fel/0020-mpv-homatics-carrier.patch"
apply_once "$mpv" "$dolby_start"
apply_once "$mpv" "$felzy/native/fel/0025-mpv-audio-health.patch"
python3 "$felzy/native/fel/test_tv_pause.py" "$mpv/audio/out/ao_audiotrack.c"
python3 "$felzy/native/fel/test_onn_route.py" "$mpv/audio/out/ao_audiotrack.c"
python3 "$felzy/native/fel/test_iec_start.py" "$mpv"
python3 "$felzy/native/fel/test_mat_pause.py" "$mpv" "$ffmpeg/libavformat/spdifenc.c"
cp "$felzy/native/fel/mov_fel.h" "$ffmpeg/libavformat/"
cp "$felzy/native/fel/mediacodec_fel.h" "$ffmpeg/libavcodec/"
cp "$felzy/native/fel/mediacodec_chroma.h" "$ffmpeg/libavcodec/"
cp "$felzy/android/mpv/src/main/cpp/include/dvfelplay.h" "$ffmpeg/libavcodec/"

# The bridge state machine can run on the host without a device or compositor.
cc -std=c11 -O2 -Wall -Wextra -Werror \
  -I"$felzy/native/fel" -I"$felzy/android/mpv/src/main/cpp/include" \
  "$felzy/native/fel/session_test.c" -ldl -o "$build/fel-session-test"
"$build/fel-session-test"
cc -std=c11 -O2 -Wall -Wextra -Werror \
  "$felzy/native/fel/chroma_test.c" -o "$build/fel-chroma-test"
"$build/fel-chroma-test"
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

# Build the ordinary ABIs in a separate source tree. Its FFmpeg and mpv
# must still accept the FEL patches in the forward direction.
if [[ ! -e "$base" ]]; then
    [[ -e "$build/.git" ]] || {
        echo "Pass the extracted native base source tree as argument 2." >&2
        exit 1
    }
    mkdir -p "$base"
    git -C "$build" archive HEAD | tar -x -C "$base"
    source_revision "$build" > "$base/SOURCE-REVISION"
fi
base="$(cd "$base" && pwd -P)"
test "$(source_revision "$base")" = "$(source_revision "$build")"
# Source archives already contain the dependencies. download.sh skips them.
bash "$base/platforms/android/download.sh"
base_mpv="$base/platforms/android/deps/mpv"
apply_vc1 "$base/platforms/android/deps/ffmpeg" "$base_mpv"
apply_shared_mpv_patches "$base_mpv"
apply_once "$base_mpv" "$tv_pause"
tv_base="$felzy/native/fel/0019-mpv-tv-pause-base.patch"
apply_once "$base_mpv" "$tv_base"
apply_once "$base_mpv" "$felzy/native/fel/0020-mpv-homatics-carrier.patch"
apply_once "$base_mpv" "$felzy/native/fel/0025-mpv-audio-health.patch"
python3 "$felzy/native/fel/test_tv_pause.py" "$base_mpv/audio/out/ao_audiotrack.c"

# Check the preroll patch against the original base driver without
# modifying the source that will be built and archived.
check_preroll() (
    local scratch
    scratch="$(mktemp -d)"
    trap 'rm -rf -- "$scratch"' EXIT
    mkdir -p "$scratch/audio/out"
    cp "$base_mpv/audio/out/ao_audiotrack.c" "$scratch/audio/out/"
    git -C "$scratch" apply --reverse "$tv_base"
    git -C "$scratch" apply --reverse "$tv_pause"
    git -C "$scratch" apply --check --include=audio/out/ao_audiotrack.c "$1"
    git -C "$base_mpv" apply --check --exclude=audio/out/ao_audiotrack.c "$1"
)
check_base_fel() {
    git -C "$1" apply --check "$fel_patch"
}
for patch in "$felzy"/native/fel/000[1234]-*.patch; do
    component=ffmpeg
    [[ "${patch##*/}" == 000[34]-* ]] && component=mpv
    if [[ "${patch##*/}" == 0003-* ]]; then
        check_preroll "$patch"
    elif [[ "$patch" == "$fel_patch" ]]; then
        without_vc1 "$base/platforms/android/deps/ffmpeg" check_base_fel
    else
        git -C "$base/platforms/android/deps/$component" apply --check "$patch"
    fi
done
mkdir -p dist/fel-tarballs
(
    cd "$base"
    export MPV_ANDROID_SDK="$sdk"
    for arch in arm64 x86 x86_64; do
        bash platforms/android/build.sh --arch "$arch"
        bash platforms/android/package.sh --arch "$arch"
    done
)
for abi in arm64-v8a x86 x86_64; do
    cp "$base/dist/release/libmpv-android-$abi.tar.gz" dist/fel-tarballs/
done
cp dist/release/libmpv-android-armeabi-v7a.tar.gz dist/fel-tarballs/
(cd dist/fel-tarballs && sha256sum libmpv-android-*.tar.gz > ../release/native-inputs.sha256)
bash platforms/android/lib/build-aar.sh --tarballs dist/fel-tarballs -- testDebugUnitTest

# Add the optional companion after packaging so the upstream API-25 native
# set and its license-consistency checks stay intact. The companion is API26+,
# dynamically loaded only on Gazelle. Preserve its unstripped binary separately.
staging="$build/dist/fel-aar-extra"
mkdir -p "$staging/jni/armeabi-v7a" "$staging/assets/licenses/felzy-fel"
cp dist/fel-companion/libfelzy_dvfel.so "$staging/jni/armeabi-v7a/"
cp dist/fel-companion/libfelzy_mpv_control.so "$staging/jni/armeabi-v7a/"
cp "$felzy/native/fel/licenses/"* "$staging/assets/licenses/felzy-fel/"
cp "$felzy/licenses/android/native-fel-playback/NOTICE.txt" "$staging/assets/licenses/felzy-fel/"
output="$build/dist/release/mpv-android-fel.aar"
cp dist/release/mpv-android.aar "$output"
(cd "$staging" && zip -q -r "$output" jni assets)
# A stale native cache would expose a toggle without a working decoder.
python3 - "$output" <<'PY'
import sys, zipfile
with zipfile.ZipFile(sys.argv[1]) as aar:
    for abi in ("armeabi-v7a", "arm64-v8a", "x86", "x86_64"):
        for lib, marker in (("libavcodec.so", b"video/wvc1"), ("libmpv.so", b"frame_rate")):
            data = aar.read(f"jni/{abi}/{lib}")
            if b"vc1_mediacodec" not in data or marker not in data:
                raise SystemExit(f"VC-1 support missing from {abi}/{lib}")
PY
(cd dist/release && sha256sum mpv-android-fel.aar > mpv-android-fel.aar.sha256)
source_revision "$felzy" > "$build/dist/release/felzy-source.txt"
source_revision "$build" > "$build/dist/release/mpv-build-source.txt"
