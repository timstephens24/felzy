# Vendored libdvfelplay

Source: https://github.com/signde/vlc-fel-android/tree/9eb756ddb8e758d23bc32a53e4c444ec6e9b0c7b/libdvfelplay

Copied include/ and src/ from the gazelle-fel branch. Local change:
`dvfp_available` queries INFO on the accessible device rather than requiring
the helper to be registered as `/sys/module/dvfel`.
Copyright notices and
SPDX GPL-2.0-or-later identifiers are retained. Plezy is GPL-3.0 licensed.
Only dvfelplay.cpp and felgpu.c are compiled; module_install.cpp is not linked.
No firmware or kernel module is installed by Plezy.

The parent CMake target links Plezy's existing pinned libdovi and the Android NDK.
Reference interface: https://github.com/signde/firetv-passthrough/blob/main/docs/FEL-INTERFACE.md
