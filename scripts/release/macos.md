# macOS desktop beta

The shared payload targets `1.0.0-beta.6.1`, build 1. Stage from the same
revision as the renderer and cast runtime. Include serverAddress.js for
local sign-in, Jellyfin Quick Connect and Emby Connect. Run the account
tests in the staged portable directory with `node test-accounts.cjs` and
`node test-signin.cjs /path/to/chrome`.


Build the shared desktop payload using [desktop-payload.sh](desktop-payload.sh)
after the [shared client build](linux.md) through `test-production.cjs --built`.
From the repository root use a new directory on a Unix filesystem.

```bash
bash scripts/release/desktop-payload.sh ~/felzy-app
```
Transfer that directory as `app` together with `package-macos.sh`, `bundle-libmpv.sh`, `sign-macos-beta.sh`,
the `iina-notices/` directory, `FelzyVideo.m`, `FelzyDisplay.swift` and
`assets/branding/felzy-beta-app-icon.png` to a fresh writable directory
on the Mac. Install Xcode tools and put `7zz` on PATH for read-only library extraction. From that directory run

```bash
bash package-macos.sh app felzy-beta-app-icon.png arm64 out-arm64
bash package-macos.sh app felzy-beta-app-icon.png x64 out-x64
```

The scripts use Xcode command-line tools and the verified Electron 45.7.0 architecture
archives cached in the working directory. Each fresh output includes
`image/Felzy Beta.app` and a verified compressed DMG. Both targets can be
packaged on Apple Silicon. Test each on the matching CPU and a connected
display. Run in the logged-in account with an unlocked signing Keychain. The
desktop beta uses the existing Apple Development identity. If multiple
identities are available, set FELZY_MAC_IDENTITY to the selected SHA-1
fingerprint locally. Keep it outside Git. Signing errors stop the build.
Use FELZY_MAC_SIGNING=adhoc only for disposable test builds without
saved accounts. There is no Developer ID, notarization or publishing step. Disk image metadata and
timestamps vary across runs.

The packaged macOS 15+ host loads a Node-API addon and libmpv from its
own bundle. The addon attaches an OpenGL view to Electron's content view.
The host owns fullscreen, transport and the transparent controls overlay.
Keep the entire app intact. No system mpv is needed. Casting uses Java 21.
The pinned IINA 1.5.2 dependency set supplies libmpv and its libraries.
The script checks hashes, thins libraries to the target CPU and signs them
before the final development signature. Review all dependency notices and corresponding sources before
distribution. These builds are for local development only.

For DTS regression checks, use a direct video with overlapping audio
timestamps. With passthrough and loudness processing off, the embedded
Mac player applies a timing correction when the decoder reports DTS.
Check the first minute, a pause over 60 seconds, resume, seeking and a
switch to a different codec. The correction should disappear on a
non-DTS track. Check player and decoder drop counts separately from
reported A/V offsets. Confirm the receiver input format independently.
Decoded DTS can reach the receiver as multichannel PCM.

Copy `test-macos.sh`, `test-macos-embed.cjs` and `TestMacPicture.m` together.
Set `NODE_INCLUDE_DIR` to the folder containing `node_api.h` if needed. Use a logged-in,
unlocked graphical session, matching CPU and FFmpeg with libx264.

```bash
bash test-macos.sh "out-arm64/image/Felzy Beta.app"
```

The test launches a disposable app copy with an empty profile and mocked
credential availability and Chromium's mock Keychain. It refuses credential operations.
The test-only addon samples the test window using ScreenCaptureKit and returns
the fraction of saturated pixels, without saving any screenshots. An eight-second
silent test clip checks frame submissions, the controls window, resize,
fullscreen, pause, seek, resume, stop, restart and EOF. Verify audible
output, HDR and real accounts separately. For a
physical display trial enable fullscreen and matching, then use a single connected screen and compare the
selected mode before playback, during playback and after stop. Rate
matching accepts integer multiples of source fps. The helper skips
unavailable modes and preserves the current pixel density.

Run the normal app from the image as a separate check. Verify the Accounts
screen and restart with a test account to exercise Keychain storage. The
executable must be named Felzy Beta in both Contents/MacOS and Info.plist.
An executable named Electron can select the development renderer path even
inside a valid signed bundle. Node-mode tests alone cannot detect that.
If an Intel FFmpeg shadows Homebrew on Apple Silicon, prepend
`/opt/homebrew/bin` to PATH for the test command.

## Cast testing

Use two different hosts with Java 21 or later. Discovery excludes local
addresses. A visible receiver confirms mDNS discovery only. Pairing also
requires a TCP connection to the advertised port (preferred 48640).
Check reachability on the trusted network if the device appears without
a pairing prompt. Match both codes before granting access. Use an isolated
test account to verify playback and remote pause and stop.

## Release source files

Keep the exact Felzy source archive and the [Electron source supplement](electron-sources.md)
with the downloads. Check the source manifests before publishing.
Include the [IINA source kit](iina-sources.txt) for both architectures.
Run the picture test with an unlocked desktop. Apple Development builds
are for local testing and do not pass Gatekeeper distribution checks.
