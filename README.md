# Felzy Beta

<img src="android/app/src/main/res/mipmap-xxxhdpi/ic_launcher.png" alt="Felzy" width="96" />

Felzy is an independent Plezy fork with native Dolby Vision Profile 7 FEL playback
on a rooted Fire TV Cube 3 using signde's Fire TV AV module.

This `beta` branch ports the 3.0 Kotlin Multiplatform app and its mpv backend.
The stable `fire-cube-native-fel` branch retains the tested 0.4.x ExoPlayer build.
Beta playback and interface changes are still being tested on hardware.

[Stable releases](https://github.com/timstephens24/felzy/releases) ·
[Beta integration notes](FELZY-INTEGRATION.md) ·
[Privacy](PRIVACY.md) ·
[GitHub Sponsors](https://github.com/sponsors/timstephens24)

## Android beta

The app is named **Felzy Beta**, with package ID `com.timstephens24.felzy.dev`.
It installs separately from stable Felzy and the earlier `com.edde746.plezy.dev`
local beta. Those apps' settings and accounts are not transferred automatically.
Felzy links use `felzy://`.

Build instructions and the checksum-pinned experimental native dependency are
in [native/fel/README.md](native/fel/README.md). The native dependency workflow
produces an AAR, not an APK or a public release. Sideloaded Android builds include
the [download/install updater](docs/beta-android-updater.md). Public beta APK
packaging, versioning and signing still need release preparation.

## Services

Felzy uses its own tracker registrations and Discord application, with
`api.stephens.cc` for MyAnimeList/AniList OAuth, uploaded diagnostics, Discord
posters and cached anime mappings. Crash reports use `bugs.stephens.cc`, subject
to the Crash Reporting setting. Watch Together uses Open Watch Party's relays,
as in 0.4.2; it does not use the OAuth/log server as a room relay.

Build overrides use `felzy.trackers.*`, `felzy.discord.*` and
`felzy.crashReports.*`, or the corresponding `FELZY_*` environment variables.
An explicitly blank `FELZY_SENTRY_DSN` disables crash reporting for a build.

## Contributing and credits

Please send general Plezy improvements upstream to
[edde746/plezy](https://github.com/edde746/plezy). Felzy-specific changes belong
in this repository. See [CONTRIBUTING.md](CONTRIBUTING.md).

Thanks to **edde746** for Plezy and the new playback foundation, and **signde**
for Fire TV AV, libdvfelplay and the native FEL work this integration uses.
See [native provenance](android/mpv/src/main/cpp/PROVENANCE.md),
[LICENSE](LICENSE) and [TRADEMARKS.md](TRADEMARKS.md).
## iPhone and iPad beta

The iOS target uses **Felzy Beta**, bundle ID `com.timstephens24.felzy.dev`,
`felzy://` links and the approved orange Felzy icon. It shares Felzy's tracker,
OAuth, diagnostic, crash-report and mapping configuration with Android.
It is configured for sideloading and GitHub Sponsors, without upstream purchases
or alternate icons. Select your own Apple Developer team in Xcode before installing
on a device. Generate `apple/Plezy.xcodeproj` with XcodeGen and use the `Plezy-iOS`
scheme; internal target/framework names are retained for build compatibility.
Both iPhone and iPad are supported by that target.

Rooted Fire TV FEL and Fire TV AV audio are Android hardware features. The Apple
app uses MPVKit and native SwiftUI, so the Compose TV layout changes are not an
iOS interface port. Apple compilation and device testing require macOS/Xcode.
