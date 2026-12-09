# Felzy

<img src="android/app/src/main/res/mipmap-xxxhdpi/ic_launcher.png" alt="Felzy" width="96" />

Felzy is a media client for Plex, Jellyfin and Emby, based on Plezy.

The Android app uses Kotlin and Compose for its interface and mpv for playback.
It runs on compatible Android and Fire TV devices, with remote navigation,
library browsing, subtitles, and audio passthrough. Video and audio format support
depends on the device, firmware, display, and HDMI connection.

## Install

Download the Android APK from [GitHub Releases](https://github.com/timstephens24/felzy/releases) and choose the architecture for your device:

| APK architecture | Intended devices |
|---|---|
| `armeabi-v7a` | 32-bit Android/Fire OS, including the tested Cube, Onn, and Homatics devices |
| `arm64-v8a` | 64-bit ARM Android devices; experimental |
| `x86_64` | Intel/AMD Android devices and emulators; experimental |

Files are named `Felzy-android-<architecture>-<version>.apk`. A device with a
64-bit processor can still run a 32-bit OS; select an architecture its OS supports.

On Android and Android TV, Settings → Appearance → Library & Cards controls
poster and thumbnail sizing on Home and in libraries. Library Density changes
card size, and Grid Spacing adjusts the gaps between cards.

Settings → About shows the app version and build number. GitHub APK updates
are installed manually. Felzy Beta is a separate app with its own settings.
Maintainers can run the Android beta workflow manually from main or a trusted
branch in this repository. Draft prereleases are created from main.

Please include the device, app version, selected video
and audio formats, and relevant logs when [reporting a problem](https://github.com/timstephens24/felzy/issues).
Remove tokens and personal server information before sharing logs.

## Recover from a saved shader

If playback flashes after you select an mpv shader, exit playback. In Settings,
open **Video & Audio** and find **Remember Player Changes**. Set **Shader Preset**
to **Don't save**, then reopen the video. Felzy starts playback with no saved preset
applied. You can still select a shader for that playback.

## Credits and license

Thanks to **edde746** and the Plezy contributors, **signde** and the libdvfelplay
contributors, and **kushmint** for the Onn FEL and lossless-audio work.

[License](LICENSE) · [Native credits and source](android/mpv/src/main/cpp/PROVENANCE.md) ·
[Trademarks](TRADEMARKS.md) · [Privacy](PRIVACY.md) · [Contributing](CONTRIBUTING.md) ·
[GitHub Sponsors](https://github.com/sponsors/timstephens24)
