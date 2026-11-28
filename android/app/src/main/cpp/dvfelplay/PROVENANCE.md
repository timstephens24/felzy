# Vendored libdvfelplay

Source: https://github.com/signde/vlc-fel-android/tree/9eb756ddb8e758d23bc32a53e4c444ec6e9b0c7b/libdvfelplay

Copied include/ and src/ from the gazelle-fel branch. Local change:
`dvfp_available` queries INFO on the accessible device rather than requiring
the helper to be registered as `/sys/module/dvfel`.
Felzy integration changes were made on November 27, 2026; see the fork's git
history for the exact patches. Copyright notices and SPDX GPL-2.0-or-later
identifiers are retained. Felzy/Plezy are GPL-3.0 licensed. The original license
and UAPI exception texts are supplied in `LICENSES/` at the repository root and
registered in the app's Open Source Licenses screen.
Only dvfelplay.cpp and felgpu.c are compiled; module_install.cpp is not linked.
No firmware or kernel module is installed by Plezy.

The parent CMake target links Plezy's existing pinned libdovi and the Android NDK.
Reference interface: https://github.com/signde/firetv-passthrough/blob/main/docs/FEL-INTERFACE.md
