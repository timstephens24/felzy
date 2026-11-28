<h1>
  <img src="assets/branding/felzy-app-icon.png" alt="Felzy Logo" height="24" style="vertical-align: middle;" />
  Felzy
</h1>

A Plezy fork for Plex, Jellyfin, and Emby with native Dolby Vision Profile 7 FEL playback inside ExoPlayer on a rooted Fire TV Cube 3 running compatible Fire OS and signde's Fire TV AV module. Built on edde746's Flutter client.

<p>
  <a href="#download">Download</a> ·
  <a href="CONTRIBUTING.md">Contributing</a> ·
  <a href="LICENSE">License</a>
</p>

<p align="center">
  <a href="assets/screenshots/felzy-home.png"><img src="assets/screenshots/felzy-home.png" alt="Felzy home screen on Fire TV Cube 3" width="900" /></a>
</p>
<p align="center">
  <a href="assets/screenshots/felzy-movies.png"><img src="assets/screenshots/felzy-movies.png" alt="Felzy movie library on Fire TV Cube 3" width="900" /></a>
</p>
<p align="center">
  <a href="assets/screenshots/felzy-anime.png"><img src="assets/screenshots/felzy-anime.png" alt="Felzy anime library on Fire TV Cube 3" width="900" /></a>
</p>

## Download

This fork builds **Felzy for Android / Fire TV Cube 3**, as a debug-signed
`armeabi-v7a` APK with package ID `com.timstephens24.felzy`.

**[Download Felzy development releases](https://github.com/timstephens24/felzy/releases)**

Felzy is being rebranded in stages. Development releases use **0.x.y**
versions, currently **0.2.0**, with automatic patch increments. Independent services
are configured and undergoing integration testing; **1.0.0** is reserved for the validated release. Older Plezy FEL releases
use a different application ID.

Native FEL requires compatible rooted Fire OS, signde's Fire TV AV module, a Dolby
Vision display, and direct-play P7 FEL content. See the
[installation and playback settings](docs/fire-cube-native-fel.md).

**Testing status:** FEL playback has been verified with **Plex**. This fork's FEL
playback has **not yet been tested with Emby or Jellyfin**.

This fork does not publish the upstream store apps or desktop packages.

## Features

### <img src="assets/readme_icons/browse.svg" height="20" alt="" align="center" /> Browse & Discover
- Libraries, collections, and playlists — video and audio
- Shuffle a whole movie or TV library
- Discover hub — Continue Watching, Next Up, trending, and recommendations
- Continue Watching shows a title held in several libraries or on several servers once, and asks which copy to play
- Cross-server search across every connected Plex, Jellyfin, and Emby server, including actors and directors
- Filtering, sorting, and alphabetical jump navigation
- Folder browsing and folder playback — home-video libraries open in folder view
- Resolution, HDR/Dolby Vision, and audio-format badges on cards and detail pages
- Favorites and unwatched library filters[^mb]
- Extras — trailers, deleted scenes, behind-the-scenes

### <img src="assets/readme_icons/explore.svg" height="20" alt="" align="center" /> Explore & Requests
- Explore tab — watchlist, trending, popular, and recommendation rows from Plex Discover[^plex], Trakt, MyAnimeList, AniList, Simkl, and Seerr[^connect]
- Search any connected catalog source
- Catalog titles matched back to your own libraries by external ID
- Seerr — request movies and shows with per-season, 4K, and advanced destination options, and see request status inline
- Watchlist sync — add and remove titles on Plex, Trakt, MyAnimeList, AniList, and Simkl from anywhere in the app

### <img src="assets/readme_icons/playback.svg" height="20" alt="" align="center" /> Playback
- Wide codec support (HEVC, AV1, VP9, and more)
- HDR and Dolby Vision[^hdr]
- Native P7 FEL in MKV and single-track or vdep-linked dual-track MP4 on compatible rooted Fire TV Cube 3 with signde's module — [installation and settings](docs/fire-cube-native-fel.md)
- Direct play, or transcode presets from 240p/320 kbps to 1080p/20 Mbps
- Multi-version switching with per-version file details
- Full ASS/SSA subtitles with customizable styling
- Online subtitle search & download[^plex]
- Audio & subtitle choices remembered per title, or follow the server's per-episode selections
- Progress sync and resume
- Auto-play next episode with skip intro / skip credits
- Chapter navigation with thumbnail scrub previews
- Playback speed from 0.25x to 8x, audio sync offset, sleep timer (fixed durations or end of video)
- Video zoom 50-200% with pinch, presets, and hotkeys
- Audio passthrough[^pass], output channel limit (5.1 or stereo, with center-channel boost), and loudness normalization
- File Info sheet — every version, file, and stream the server reports
- Ambient lighting and GLSL shader presets[^mpv]
- Picture-in-Picture[^pip]
- Refresh-rate matching[^rrm]
- External player launch (VLC, MX Player, etc.) with progress sync back[^android]

### <img src="assets/readme_icons/music.svg" height="20" alt="" align="center" /> Music
- Music libraries — artist, album, and track browsing with square artwork
- Album and artist screens with play, shuffle, and Instant Mix
- Gapless playback with a full play queue — reorder, remove, play next, add to queue
- Now Playing with synced lyrics[^lyrics], persistent mini-player, and sleep timer
- Background playback with lock-screen, media-key, and notification controls[^bgaudio]
- Offline playback of downloaded albums and tracks
- Streaming quality presets — Original, 320, 192, or 128 kbps

### <img src="assets/readme_icons/live-tv.svg" height="20" alt="" align="center" /> Live TV & DVR
- Live TV channel browsing, tuning, and favorites
- EPG guide with What's On and per-show schedules
- DVR recording rules, scheduled recordings, and a rememberable recording target library[^plex]
- Multi-server Live TV support where available

### <img src="assets/readme_icons/downloads.svg" height="20" alt="" align="center" /> Downloads & Offline
- Download movies, shows, and music for offline playback[^dl]
- Background queue with pause / resume
- Sync rules for automatic downloads, with per-show "Include Specials"
- Offline browsing with watch state sync-back on reconnect

### <img src="assets/readme_icons/watch-together.svg" height="20" alt="" align="center" /> Watch Together
- Rooms on [Open Watch Party](https://openwatch.party) — share a six-character code; friends join from Plezy or another Open Watch Party app
- Everyone plays their own copy from their own server — Plex, Jellyfin, or Emby — matched by catalogue IDs, with a picker when several copies fit
- Synchronized play / pause / seek, host or shared control, room lock, and host handoff
- Public relays by default, or point Plezy at your own self-hosted relay

### <img src="assets/readme_icons/integrations.svg" height="20" alt="" align="center" /> Integrations
- Discord Rich Presence[^desktop]
- Trakt, MyAnimeList, AniList, and Simkl — ratings, watched sync, and real-time scrobbling[^rt]
- Scores from connected trackers on detail pages — Trakt, Simkl, MyAnimeList, and AniList, plus Rotten Tomatoes, Metacritic, Letterboxd, IMDb, and TMDB through MDBList
- Plezy Remote — control desktop and TV from mobile
- Watch Next row and tvOS Top Shelf[^shelf]
- [`felzy://` links](#felzy-links) to open a profile, play a title, or tune a channel from Home Assistant, launchers, or an NFC tag; any movie, show, or episode menu shows its link[^links]

### <img src="assets/readme_icons/customization.svg" height="20" alt="" align="center" /> Platform & Customization
- Desktop, mobile, and TV — full D-pad, keyboard, and gamepad support
- Multiple servers at once — Plex, Jellyfin, and Emby side by side
- Profiles with per-profile downloads, watch state, and settings; Plex Home switching with PIN
- Jellyfin and Emby local-server discovery and multiple URLs per server; Quick Connect sign-in[^jf]
- TV layout options — corner spotlight backdrop, full-card artwork, and Force TV mode on desktop
- Customizable keyboard shortcuts[^desktop]
- Metadata and artwork editing
- Settings import/export
- Localized in English plus 21 translations

[^jf]: Jellyfin only.
[^mb]: Jellyfin and Emby only.
[^plex]: Plex only.
[^connect]: Requires connecting the service under Settings > Services.
[^hdr]: In-app HDR toggle on Windows, macOS, iOS, tvOS, and Linux — Linux needs a colour-managed Wayland compositor. Dolby Vision on Android, macOS, and Apple TV.
[^pass]: Desktop, Android TV, and Apple TV.
[^mpv]: Requires the mpv player backend — Android defaults to ExoPlayer. Not applied to Dolby Vision on Apple platforms.
[^pip]: Android, iOS, and macOS — not on Android TV or Apple TV.
[^rrm]: Windows, Android, and tvOS.
[^android]: Progress sync on Android.
[^lyrics]: Where your server provides lyrics.
[^bgaudio]: tvOS pauses music when the app is backgrounded.
[^dl]: Not available on tvOS.
[^desktop]: Desktop only.
[^rt]: Real-time scrobbling on Trakt and Simkl; MyAnimeList and AniList update on completion.
[^shelf]: Android TV / Fire TV and tvOS.
[^links]: Android, iOS, macOS, and tvOS.

## felzy:// links

Links start Felzy from outside the app. Any link may add `profile=<profile>`: a profile id, a Plex Home user UUID, or a display name (ignoring case; it must match one profile). Felzy switches to that profile first, and a protected profile still asks for its PIN. A link replaces whatever is playing.

| Link | Does |
|---|---|
| `felzy://open` | Opens Felzy |
| `felzy://play?server=<server>&id=<item>` | Plays one item on one server, any backend |
| `felzy://play?type=movie\|show&tmdb=<n>` | Plays a title from whichever server has it. Use `tmdb`, `tvdb`, `imdb=tt<n>`, or `plex=<hash>` (the Plex GUID without `plex://movie/`) |
| `felzy://live?channel=<channel>` | Tunes a Live TV channel by key, number, or call sign. Optional `server=<server>` and `start=beginning\|live` |

For a show, `mode=next` (the default) plays the next episode to watch, and `mode=shuffle` plays the show shuffled. The menu of any movie, show, or episode has **Show link**, and each profile's menu in **Switch Profile** has **Show profile link**. Both show the link as text and a QR code.

```sh
# Android / Android TV, over adb (Home Assistant: remote.turn_on with activity: felzy://...)
adb shell am start -a android.intent.action.VIEW -d "felzy://play?type=show\&tvdb=81189\&profile=Kids"
# macOS
open "felzy://play?type=movie&tmdb=603"
```

On iOS, use the Open URLs action in Shortcuts.

## Building from Source

### Prerequisites
- Flutter SDK 3.47.0+
- A Plex account, or a Jellyfin or Emby server with user credentials

### Setup

```bash
git clone --branch fire-cube-native-fel https://github.com/timstephens24/felzy.git
cd felzy
flutter pub get
scripts/codegen.sh
export PLEZY_FEL_TEST=1
export PLEZY_FEL_KEYSTORE_PATH=/path/to/private/feltest-signing.p12
flutter build apk --debug --target-platform android-arm --dart-define=SUPPORTER_MODE=unlocked
```

<details>
<summary>Code generation</summary>

After modifying model classes or other generated sources:

```bash
scripts/codegen.sh
```

After modifying translations:

```bash
dart run slang
```

</details>

<details>
<summary>Local checks</summary>

```bash
scripts/ci_checks.sh
```

To install the same pre-commit checks locally:

```bash
scripts/setup_hooks.sh
```

End-to-end tests (Android emulator plus a Dockerized Jellyfin fixture):

```bash
python3 scripts/maestro/run_maestro.py basic
```

</details>

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for development workflow, formatting, tests, and translation guidelines.

## License

Felzy remains licensed under [GPL-3.0](LICENSE), with existing upstream copyrights
and component licenses preserved. See
[Felzy branding policy](TRADEMARKS.md) and the preserved
[Plezy branding policy](docs/upstream/PLEZY-TRADEMARKS.md).

## Privacy and hosted services

Read [PRIVACY.md](PRIVACY.md) for crash reporting, user-uploaded logs, tracker
authentication, retention and privacy contact details. Felzy operates its own API
at `api.stephens.cc` and crash server at `bugs.stephens.cc`.
[Anime mappings can be cached on the API server](docs/anime-mappings.md), with
their provenance and separate data-license notices retained.

## Supporting Felzy

**[Support Felzy through GitHub Sponsors](https://github.com/sponsors/timstephens24).**
Donations are optional support for Tim Stephens' work on this independent fork;
they do not imply sponsorship of or endorsement by Plezy, signde or other
upstream projects. See [donation setup](docs/donations.md) for the configuration.

## Acknowledgments

- [edde746](https://github.com/edde746/plezy) and the Plezy contributors for the original app, playback backends, and ongoing upstream work.
- [signde](https://github.com/signde) for the [Fire TV AV module](https://github.com/signde/firetv-passthrough) and [Cube 3 libdvfelplay integration](https://github.com/signde/vlc-fel-android/tree/gazelle-fel/libdvfelplay) that make native FEL playback possible on compatible rooted Fire OS.
- Team CoreELEC and [djnice](https://github.com/djnice/vlc-fel-android) for the original libdvfelplay work.
- [Kodi](https://github.com/xbmc/xbmc) and its contributors, including quietvoid, for referenced HDR metadata filtering and playback compatibility behavior inherited through Plezy.
- Built with [Flutter](https://flutter.dev)
- Supports [Plex Media Server](https://www.plex.tv), [Jellyfin](https://jellyfin.org), and [Emby](https://emby.media)
- Playback powered by [mpv](https://mpv.io) via the upstream [mpv-build](https://github.com/edde746/mpv-build) pipeline (started as a fork of [MPVKit](https://github.com/mpvkit/MPVKit); on Android through its mpv-android library, whose Kotlin/JNI glue descends from [libmpv-android](https://github.com/jarnedemeulemeester/libmpv-android)), Android [ExoPlayer](https://developer.android.com/media/media3/exoplayer), and [libass-android](https://github.com/peerless2012/libass-android)
