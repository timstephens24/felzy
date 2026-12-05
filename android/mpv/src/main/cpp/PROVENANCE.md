# Vendored libdvfelplay

Source: https://github.com/signde/vlc-fel-android/tree/9eb756ddb8e758d23bc32a53e4c444ec6e9b0c7b/libdvfelplay

Copied include/ and src/ from the gazelle-fel branch. Local change:
`dvfp_available` queries INFO on the accessible device rather than requiring
the helper to be registered as `/sys/module/dvfel`.
Felzy integration changes were made on November 27, 2026; see the fork's git
history for the exact patches. Copyright notices and SPDX GPL-2.0-or-later
identifiers are retained. Felzy/Plezy are GPL-3.0 licensed. The original license
and UAPI exception texts are supplied in `native/fel/licenses/` and included
in the AAR. Settings → About → Open Source Licenses lists Native FEL playback;
the app also packages these texts from `licenses/android/native-fel-playback/`.
Only dvfelplay.cpp and felgpu.c are compiled; module_install.cpp is not linked.
No firmware or kernel module is installed by Felzy.

The parent CMake target links source-built libdovi from the pinned mpv-build
dependency graph and the Android NDK. Felzy modifications include optional
module detection, synchronized shutdown before BL metadata invalidation,
diagnostic metadata snapshots and seek-only session retention. The input bridge
commits each enhancement access unit with the PTS actually queued to MediaCodec.
Reference interface: https://github.com/signde/firetv-passthrough/blob/main/docs/FEL-INTERFACE.md


## Onn S7D extension

Adapted from kushmint's GPL-2.0-or-later player patch at
https://github.com/kushmint/ONN4k-FEL-Players/blob/94578cd8117fc5a6f161e06f58a1c38dea6e2ce8/patches/onn-libdvfelplay.patch .
The Onn companion recognizes S7D, selects c2.amlogic.hevc.decoder, uses two reader images, accepts up to eleven
module-configured buffers, and matches Codec2-rounded PTS to the committed timestamp. These changes are conditional
on S7D; Gazelle retains its decoder, buffer limits and exact timestamp lookup. No module installer is linked.

Interface reviewed against ONN4k-Dolby-Vision-FEL c63a2094bcd14a25eaa2c8e88b7cf0114974b3f9,
src/fel/onn/dvfel_s7d_uapi.h: SC2 INFO/START/EL_QUEUE/WAIT_DONE/FLUSH/STOP/BL_HINT use the same ioctl numbers and layouts.
The Onn availability check requires interface version 2026.11.26.10 or newer, queried without claiming ownership.
Audio policy reviewed against ONN4k-Lossless-Audio 9d0575f79ad41c9f1e76a5a4e9bde06e47b3b2e2 (v2.2).
Felzy neither installs nor modifies the system modules and never requests an su grant.

## Source distribution

Public Android beta assets include the exact Felzy source revision, the pinned
native build and its patched dependency sources, with file hashes and build
provenance. The original copyright headers and license texts are preserved.
The companion's version is returned by `dvfp_version`; the packaged APK is
checked against its source-built AAR using ELF build IDs. No Magisk module,
firmware blob or module installer is linked into the application.
