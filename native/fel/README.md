# Native Android FEL dependency

Felzy's ARMv7 FEL build uses patched FFmpeg/mpv and an optional libdvfelplay
companion. Other devices keep the normal playback path. Source attribution and
interface pins are recorded in
[PROVENANCE.md](../../android/mpv/src/main/cpp/PROVENANCE.md).

## Rebuilding from source

Use Linux, Git, Python 3, CMake, a C/C++ compiler, Java and the Android SDK/NDK.
The pinned native build installs its required toolchain/dependencies. From the
parent directory containing this source checkout as `felzy`:

```sh
git clone https://github.com/edde746/mpv-build native-build
git -C native-build checkout b92612fd1950fa4e9cf44e2d06e5cfc08219bf3a
(cd native-build && bash platforms/android/include/download-sdk.sh)
(cd native-build && bash platforms/android/download.sh)
bash felzy/native/fel/build-aar.sh "$PWD/native-build"
```

This produces `native-build/dist/release/mpv-android-fel.aar` and its SHA-256.
For the Android build, pass the file and that checksum explicitly:

```sh
./gradlew :app-android:assembleBeta -Pplezy.abiSplits=true \
  -Pfelzy.nativeFel=true -Pfelzy.mpvAar=/absolute/path/mpv-android-fel.aar \
  -Pfelzy.mpvAarSha256=<sha256> -Pfelzy.betaVersion=1.0.0-beta.1 \
  -Pfelzy.betaBuild=205
```

Release signing uses the Android upload keystore configuration. The public beta
uses package `com.timstephens24.felzy.dev`; its version includes a build number.
The dedicated GitHub beta workflow builds this dependency from the same source
revision as the APK, verifies the packaged libraries and ships source archives
and checksums beside the APK.

## Licenses and corresponding source

The source archives attached to a beta contain Felzy, the pinned native build,
and its patched native dependencies. Their manifests identify source revisions
and file checksums. Build scripts and dependency locks are included; toolchains
and generated binaries are not source materials.

ARMv7 uses the patched native sources. ARM64 and x86-64 use the unchanged,
checksum-pinned upstream libraries; `Felzy-native-base-source-<version>.tar.gz`
contains their sources before the ARMv7 FEL patches. The source manifest records
which source set belongs to each ABI. These 64-bit builds do not enable native FEL.

To rebuild from those archives, extract them beside one another as `felzy/` and
`native-build/`, install the pinned toolchain as above, and run `build-aar.sh`.
The included native dependency sources are already patched; the script verifies
and reuses those patches. `SOURCE-REVISION` records the original checkout when
Git metadata is absent.

The app includes offline notices under Settings → About → Open Source Licenses.
The FEL notices and original license texts are in `native/fel/licenses/`,
`licenses/android/native-fel-playback/` and the companion AAR. The app neither
installs system modules nor bundles module firmware. Third-party source remains
under its original license; retain all copyright and attribution notices.
