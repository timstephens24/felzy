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
Transfer that directory as `app` together with `package-macos.sh`, `FelzyDisplay.swift` and
`assets/branding/felzy-beta-app-icon.png` to a fresh writable directory
on the Mac. From that directory run

```bash
bash package-macos.sh app felzy-beta-app-icon.png arm64 out-arm64
bash package-macos.sh app felzy-beta-app-icon.png x64 out-x64
```

The scripts use Xcode command-line tools and the verified Electron 45.7.0 architecture
archives cached in the working directory. Each fresh output includes
`image/Felzy Beta.app` and a verified compressed DMG. Both targets can be
packaged on Apple Silicon. Test each on the matching CPU and a connected
display. The ad hoc signature is for local tests only. There is no Developer
ID, notarization, installation or publishing step. Disk image metadata and
timestamps vary across runs.

Install a compatible [mpv](https://mpv.io/installation/) separately
(e.g. Homebrew mpv) and use a system Java 21 runtime for casting.
These dependencies are external and retain their own licenses. The app
includes Electron and Chromium notices and the shared payload's notices.
Use a logged-in graphical session with an unlocked login Keychain. Test
local video with controls and audio before testing authenticated playback.
An offscreen decode with null outputs cannot verify presentation or audio.

For a local smoke test with FFmpeg (libx264), copy `test-macos.sh` too.
Pass the native architecture app and an absolute mpv executable path.

```bash
bash test-macos.sh "out-arm64/image/Felzy Beta.app" /Applications/mpv.app/Contents/MacOS/mpv
```

The test runs the packaged controller with Electron in Node mode. It
generates a silent 720p H.264/AAC clip, requests VideoToolbox copy-back,
reports the actual decoder and checks pause, seek, resume and EOF. It
also checks display mode scoring without changing the screen. For a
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
