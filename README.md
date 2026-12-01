# Felzy Beta

<img src="android/app/src/main/res/mipmap-xxxhdpi/ic_launcher.png" alt="Felzy" width="96" />

Felzy is a media client for Plex, Jellyfin and Emby, based on Plezy.

The Android beta uses Kotlin and Compose for its interface and mpv for playback.
It runs on compatible Android and Fire TV devices, with remote navigation,
library browsing, subtitles, and audio passthrough. Video and audio format support
depends on the device, firmware, display, and HDMI connection.

## Install

Download the Android APK from [GitHub Releases](https://github.com/timstephens24/felzy/releases).
Beta releases are marked **Pre-release**. Choose the APK for your device:

| APK architecture | Intended devices |
|---|---|
| `armeabi-v7a` | 32-bit Android/Fire OS, including the tested Cube, Onn, and Homatics devices |
| `arm64-v8a` | 64-bit ARM Android devices; experimental |
| `x86_64` | Intel/AMD Android devices and emulators; experimental |

Files are named `Felzy-android-<architecture>-<version>.apk`. A device with a
64-bit processor can still run a 32-bit OS; select an architecture its OS supports.

**Felzy Beta** installs separately from stable Felzy. Settings → About shows its
version and build number. Updates are installed manually; the app does not update itself.

Beta software may have bugs. Please include the device, app version, selected video
and audio formats, and relevant logs when [reporting a problem](https://github.com/timstephens24/felzy/issues).
Remove tokens and personal server information before sharing logs.

## Credits and license

Thanks to **edde746** and the Plezy contributors, **signde** and the libdvfelplay
contributors, and **kushmint** for the Onn FEL and lossless-audio work.

[License](LICENSE) · [Native credits and source](android/mpv/src/main/cpp/PROVENANCE.md) ·
[Trademarks](TRADEMARKS.md) · [Privacy](PRIVACY.md) · [Contributing](CONTRIBUTING.md) ·
[GitHub Sponsors](https://github.com/sponsors/timstephens24)
