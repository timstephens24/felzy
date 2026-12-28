<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/client/felzy-wordmark.png" width="220" />
    <img src="assets/branding/felzy-tv-banner.png" width="480" alt="Felzy" />
  </picture>
</p>
<p align="center">
  A media player for <strong>Plex</strong>, <strong>Jellyfin</strong> and <strong>Emby</strong>.<br />
  Watch on the big screen, pick up where you left off on your phone, or take episodes offline.
</p>
<p align="center">
  <a href="#download">Download</a> ·
  <a href="#why-react">Why React</a> ·
  <a href="#features">Features</a> ·
  <a href="#getting-started">Getting started</a> ·
  <a href="#help-and-feedback">Help</a> ·
  <a href="CONTRIBUTING.md">Contribute</a>
</p>

<p align="center">
  <a href=".github/readme/felzy-fire-tv.png"><img src=".github/readme/felzy-fire-tv.png" width="100%" alt="Felzy Home on Fire TV Cube with the selected episode above Continue Watching" /></a>
</p>
<p align="center">
  <a href=".github/readme/felzy-android-tablet.png"><img src=".github/readme/felzy-android-tablet.png" width="28%" alt="Felzy on an Android tablet in portrait" /></a>
  <a href=".github/readme/felzy-ipad.png"><img src=".github/readme/felzy-ipad.png" width="69%" alt="Felzy Home on iPad in landscape with Continue Watching and recently added titles" /></a>
</p>
<p align="center"><sub>Felzy 1.0 on Fire TV Cube, Android tablet and iPad. Select a screenshot to view it at full size.</sub></p>

## Why React

Felzy uses React so most changes can be made once and reach every device. Two layouts share the same underlying code. TVs and desktop computers use a layout designed for remotes, keyboards and mice. Phones and tablets use a touch layout that adapts to screen size and rotation.

React Native runs the interface on Android, iPhone, iPad and Apple TV, and React Native Web powers the desktop interface. Desktop builds use native mpv. Video plays inside Felzy on Windows, macOS and Linux. macOS bundles libmpv. Linux embeds video using X11 or XWayland. Optional native Wayland playback opens a separate window.

[See how the shared UI works](CONTRIBUTING.md#shared-ui)

## Download

[Get Felzy on GitHub Releases](https://github.com/timstephens24/felzy/releases). Open the release you want and expand **Assets**. Only the platforms listed in that release have public downloads.

### Google Play closed test

[Join Felzy Android Testers](https://groups.google.com/g/felzy-android-testers) with your Google Play account. While supplies last, we’ll email you a free, single-use code and testing instructions. We have 25 codes, one per tester.

[Opt in on Google Play](https://play.google.com/apps/testing/com.timstephens24.felzy), then [redeem your code](https://play.google.com/redeem) before [installing Felzy](https://play.google.com/store/apps/details?id=com.timstephens24.felzy). Use the same account throughout. If you see a price, stop before paying.

Please stay opted in for at least 14 consecutive days and share feedback through Google Play. If you already use the GitHub APK, test on another device. The Play build uses a different signing key and can’t update that installation in place.

<details>
<summary><strong>Which Android APK should I download?</strong></summary>

Match the APK to your operating system. Some TVs have a 64-bit processor running a 32-bit OS.

| Filename contains | Choose this for |
| --- | --- |
| `armeabi-v7a` | 32-bit Android or Fire OS, including the Fire TV Cubes tested with Felzy |
| `arm64-v8a` | 64-bit ARM phones, tablets and TVs |
| `x86_64` | 64-bit Intel or AMD Android devices and emulators |

When updating, use the same release channel and architecture. Install over your existing app to keep its settings.

</details>

<details>
<summary><strong>Install on Android TV or Fire TV</strong></summary>

1. Download the matching APK from Releases on your TV, or transfer it from another device.
2. Open the APK with your TV's file manager. If prompted, allow that app to install from unknown sources.
3. Choose **Install** or **Update**, then open Felzy. You can revoke the file manager's installation permission afterward.

</details>

<details>
<summary><strong>Install on an Android phone or tablet</strong></summary>

1. Download the matching APK from Releases and open it from **Downloads**.
2. If Android asks for permission, allow the browser or file manager you used to install the APK.
3. Choose **Install** or **Update**. You can turn that permission off afterward.

</details>

<details>
<summary><strong>Run from source on Linux or macOS</strong></summary>

Use a graphical desktop, Node.js 22 or newer, npm, Git, Python 3 and mpv (tested with 0.41 and 0.42). Unlock the macOS login Keychain or enable a Linux secret service such as GNOME Keyring or KWallet. Felzy refuses to store accounts with Linux's basic text backend.

From the repository root, run

```sh
python3 scripts/client/stage.py
cd build/client/portable
npm ci --legacy-peer-deps --no-audit --no-fund
node build-watch.cjs
node web.cjs
node test-desktop-host.cjs
node test-unix-mpv.cjs
# Linux
npx --yes electron@45.7.0 --ozone-platform=x11 --disable-gpu-compositing desktop.cjs
```

On macOS, use the [packaged build](scripts/release/macos.md) for the native video view. Use the Felzy overlay for transport, tracks, shaders and Watch Together. Closing the video early saves a checkpoint. Use a packaged build for shaders, casting and automatic macOS display matching. Casting requires Java 21. Direct, transcoded and Live TV playback share the authenticated loopback host. Hardware decoding, HDR and bitstream audio depend on the installed mpv, display and audio path.

See the [Linux build and playback checks](scripts/release/linux.md) and [macOS app and DMG build](scripts/release/macos.md).

</details>

<details>
<summary><strong>Install on Windows</strong></summary>

Close Felzy and run the x64 installer ending in `Setup.exe`. Setup adds Felzy to the Start menu. Select the desktop shortcut option if you want one.

Windows may show an unknown publisher warning. Download the matching `.exe.sig` file alongside the installer. With Node.js and a trusted checkout of Felzy, run this command from the repository root, adjusting the path to your download.

```sh
node scripts/release/verify-windows-update.cjs Felzy-1.0.0-windows-x64-Setup.exe
```

Felzy stores its Windows profile in `%APPDATA%\Felzy`. The earlier beta has a separate profile. Keep it installed until you have signed in and checked your settings in Felzy.

</details>

<details>
<summary><strong>Apple TV, iPhone and iPad</strong></summary>

Apple builds are in private testing. There is no public installer for these devices yet. If you're a tester, follow the instructions supplied with your build.

</details>

## Features

### <img src=".github/readme/readme_icons/browse.svg" width="22" alt="" /> Your library

- Switch between Plex, Jellyfin and Emby servers without signing out.
- Find your next episode in **Continue Watching** or browse recent movies and TV shows separately.
- Open a series at the first unwatched episode or start at the show overview. From an episode, jump straight to its season or show.

### <img src=".github/readme/readme_icons/playback.svg" width="22" alt="" /> Playback

- Resume at your saved position, start over or have Felzy ask each time.
- When you have multiple copies, choose **Version** beside Play or Resume to use a different file for one viewing. Your default stays the same.
- Switch audio tracks and subtitles, jump between chapters and inspect the file and playback details while watching.
- Watch in 4K, HDR10 or Dolby Vision and pass audio through to a compatible receiver on supported setups.

### <img src=".github/readme/readme_icons/downloads.svg" width="22" alt="" /> Downloads and mobile playback

- Save movies and episodes to your phone or tablet. Open **Downloads** to watch and resume without a connection.
- Sync offline progress back to your server when you reconnect.
- Keep watching in Picture in Picture or listen in the background on supported devices.

### <img src=".github/readme/readme_icons/live-tv.svg" width="22" alt="" /> Live TV and DVR

Browse the program guide, tune in to a channel and schedule recordings. Live TV and recording options depend on your server's tuner, guide and DVR permissions.

### <img src=".github/readme/readme_icons/watch-together.svg" width="22" alt="" /> Casting and Watch Together

**Cast** to another device running Felzy and use your phone or tablet as the remote. Confirm the pairing code on both screens before granting access.

**Watch Together** keeps separate players in sync. Start a room, share the room code and pause, seek or resume together. Each viewer needs access to the title. The room uses the OpenWatchParty relay to share the title and playback timing.

## Getting started

1. Open Felzy and select **Plex**, **Jellyfin** or **Emby**. You'll need access to a media server. Felzy doesn't supply movies, shows or channels.
2. Follow the Plex sign-in prompt or enter your Jellyfin or Emby server address and sign in.
3. Choose a library or select a title on **Home**. To connect another server, open your profile and choose **Settings → Manage Servers → Add Server**.

## Help and feedback

[Report a problem](https://github.com/timstephens24/felzy/issues/new/choose) with your device model, OS, Felzy version, server type and steps to reproduce it. For playback issues, include the video and audio formats and whether the server was direct playing or transcoding.

<details>
<summary><strong>How do I share logs?</strong></summary>

1. Open **Settings → Advanced → Diagnostics** and turn on **Debug Logging**.
2. Reproduce the problem. Keep Felzy open so the session log stays available.
3. Return to **Diagnostics → View Session Log**. Note the time and take a screenshot or photo of the relevant entries.
4. Turn **Debug Logging** off. Remove server addresses, tokens, sign-in codes and personal information from the image or text.
5. Attach the redacted image or paste the relevant lines in **Logs and Stack Traces** on your GitHub bug report. Issues are public.

If the app closed or the log is empty, include the time of the problem and the last action you took.

</details>

[Build from source](CONTRIBUTING.md#build-and-test) · [Contributing](CONTRIBUTING.md)

## Credits and license

Felzy uses and adapts code from the following projects:

- **Plezy** by **edde746** and the Plezy contributors.
- **libdvfelplay**, originally developed by **Team CoreELEC** and **djnice**. Felzy uses code from **signde**’s vlc-fel-android repository, including work by the libdvfelplay contributors.
- **ONN4k-FEL-Players** by **kushmint**. Felzy adapts its player patch for Onn S7D devices.

[GNU GPL v3](LICENSE) · [Third-party notices](CONTRIBUTING.md#licenses-and-notices) · [Privacy](PRIVACY.md) · [Trademarks](TRADEMARKS.md)
