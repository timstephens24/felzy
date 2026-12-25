# Linux desktop beta

The shared payload targets `1.0.0-beta.8`, build 5. Stage from the same
revision as the renderer and cast runtime. Include serverAddress.js for
local sign-in, Jellyfin Quick Connect and Emby Connect. Run the account
tests in the staged portable directory with `node test-accounts.cjs` and
`node test-signin.cjs /path/to/chrome`.


Use the same JDK, Node and Android SDK as the Windows client for the shared
payload. Run from the checkout root with clean generated directories. For a
Windows worktree, run the first commands on Windows with gradlew.bat and
python, then switch to WSL Ubuntu for packaging.

```sh
python3 scripts/client/stage.py
./gradlew --no-configuration-cache -I build/client/android/export.gradle -I build/client/portable/cast/export.gradle :shared:exportLabCore :shared:exportCast
(cd build/client/portable && npm ci --legacy-peer-deps && node build-watch.cjs && node web.cjs && node test-production.cjs --built)
```

Use a Linux filesystem for outputs and cache, with a JDK 21+, curl, unzip,
dpkg-dev, binutils, Python 3 and squashfs-tools. Choose new paths for each run.

```sh
bash scripts/release/desktop-payload.sh ~/felzy-app
bash scripts/release/linux-beta.sh ~/felzy-app ~/felzy-packages
bash scripts/release/test-linux.sh ~/felzy-packages
```

Both architectures are packaged from pinned Electron 45.7.0 binaries. The
AppImage runtime comes from AppImage/type2-runtime commit
fedfad51acc2860b2916a1eef32ba4a500ff31ef. Keep the verified downloads in
`$FELZY_CACHE` (default ~/.cache/felzy). The continuous upstream runtime URL
changes over time and the build rejects replacement bytes. Preserve the
runtime license, Chromium notices, Electron license and payload notices. Ship
`Felzy-AppImage-sources.tar.gz` at the same location as both AppImages.
SOURCE_DATE_EPOCH
sets the package timestamp. Compare SHA256SUMS after repeat packaging with the
same input files and tools. The test script checks architectures and compares
both extracted payloads without installing.

The target needs system mpv, a running unlocked Secret Service or KWallet,
desktop GTK libraries and unprivileged user namespaces for Chromium sandboxing.
Use Java 21 or later for casting, service connections and profile exchange.
Desktop pairing also needs the Java keytool utility. For a private runtime,
set `JAVA_HOME` to its absolute directory before starting the packaged app.
The launcher adds its bin directory to the app's search path if keytool
is missing. Existing system commands keep precedence. On a trusted LAN restrict
inbound TCP to the intended interface and peer subnet. Felzy prefers 48640 for
Cast, 48641 for Sync profiles and 48642 for desktop pairing. The profile
listeners run only during a manual exchange. If another process owns a port,
check the actual port displayed by the host and retry when the preferred
port is available, or host on the other device. Both directions exchange
records. There is no need to open the entire dynamic port range.

Launch the AppImage directly or pass
`--appimage-extract-and-run` when FUSE is unavailable. The Debian package
provides `felzy-beta`. Test account storage, actual video and audio output,
controls, and server reporting separately from packaging.

## Native player checks

Run these commands from the staged portable directory. Use a fresh temporary
directory for the synthetic media. The tests exercise native rendering and
a protected local HTTP server without an account or remote progress writes.

~~~sh
tmp=$(mktemp -d)
ffmpeg -loglevel error -f lavfi -i testsrc2=size=1280x720:rate=24 \
  -f lavfi -i anullsrc -t 8 -c:v libx264 -c:a aac "$tmp/probe.mp4"
ffmpeg -loglevel error -i "$tmp/probe.mp4" -c copy -f mpegts "$tmp/probe.ts"
FELZY_TEST_MEDIA="$tmp/probe.mp4" FELZY_TEST_HLS="$tmp/probe.ts" node test-unix-mpv.cjs
~~~

Felzy uses [mpv JSON IPC](https://mpv.io/manual/stable/#json-ipc)
on an inherited socket. A system mpv on PATH is sufficient. Set FELZY_MPV
to an absolute executable path for isolated builds. WSLg defaults to X11
software output because GPU initialization failed on the tested Mesa setup.
Use a native session for HDR and passthrough checks. In fullscreen on one
active KDE display, kscreen-doctor selects a supported cadence and restores
the original mode on exit unless the user changed it. Other Linux desktop
environments keep the compositor's mode. Test with a known frame rate and
compare the reported modes before, during and after playback.

## Cast testing

Use two different hosts with Java 21 or later. Discovery excludes local
addresses. A visible receiver confirms mDNS discovery only. Pairing also
requires a TCP connection to the advertised port (preferred 48640).
Check reachability on the trusted network if the device appears without
a pairing prompt. Match both codes before granting access. Use an isolated
test account to verify playback and remote pause and stop.

On a UFW host, check kernel logs during an incoming pairing attempt for
blocked TCP traffic on the advertised port. If approved, scope any inbound
rule to the trusted interface, LAN subnet and receiver port. No firewall
changes are made by the package. Verify both cast directions separately.

## Embedded Linux video

Run the installed `felzy-beta` launcher or AppImage to select X11 before
Electron initializes. On a Wayland desktop enable XWayland and verify that
DISPLAY is set. When launching a development build manually pass
`--ozone-platform=x11 --disable-gpu-compositing` to Electron. The Linux launcher and mpv share an X
display so the video surface becomes a child of the Electron window.
Chromium composites the interface in software to prevent a replacement
GPU surface from covering mpv during resize. Native mpv still uses GPU
rendering and hardware decoding when available. Fullscreen belongs to the parent. For native Wayland, launch with `FELZY_WAYLAND=1 felzy-beta`. The launcher
also uses this path when only WAYLAND_DISPLAY is set. mpv opens its own
Wayland window with standard controls and communicates with Felzy over IPC.
Native embedding is unavailable. For embedded playback, leave the variable
unset and enable XWayland.

To test on a logged-in, unlocked Linux desktop, use the package matching the host CPU.
The smoke test needs Python 3, libX11, FFmpeg with libx264, mpv and an
unlocked desktop keyring. Use a fresh extraction directory, for example
from the repository root with the amd64 Debian package.

```sh
work=$(mktemp -d)
dpkg-deb -x ~/felzy-packages/felzy-beta_1.0.0~beta.8_amd64.deb "$work"
bash scripts/release/test-linux-embed.sh "$work/opt/felzy-beta"
```

For an AppImage run `--appimage-extract` and supply
`squashfs-root/opt/felzy-beta` instead. The test copies the extracted app,
loads its desktop host from a test entry point with isolated config and
generates a silent 640×360 H.264 video. It verifies a full-size child X
window, visible test pattern after resizing and fullscreen changes, pause and seek, overlay creation, resize, parent fullscreen and
restore, resume and child teardown. It logs mpv's output and decoder.
Verify control visibility and input manually. Audio, HDR, server playback,
profile progress and physical display changes require separate tests.


### Lower GPU load during HDR playback on Linux

With the default video scaler and automatic HDR peak detection, Felzy
uses a lighter rendering profile on single-GPU Intel Alder Lake-N systems
with PCI product 46d4. It applies only to PQ video at least 3200 pixels
wide to include cropped 4K encodes. It keeps mpv's default luma scaler, uses bilinear chroma
upsampling and disables peak detection. Fine color detail and highlight
mapping may change. The profile leaves decoding, frame dropping, audio
and display modes alone. An explicit video scaler, custom chroma scaler
or manual peak setting bypasses this profile. Choose Lanczos explicitly
to compare the normal mpv path with automatic peak detection.

Start with the default settings. If Advanced Information shows player
drops with no decoder drops when converting 4K HDR to SDR, try these
settings on that device.

1. In Settings → Video & Audio → Video Processing, set Video Scaler to
   Bilinear.
2. In Settings → Video & Audio → Video Output, set HDR Peak Detection
   to Off.
3. Restart the title and compare motion, highlights and fine detail.

Bilinear scaling can soften the image. Turning off peak detection can
affect tone mapping. To undo the changes, return HDR Peak Detection
to Auto and restore your previous scaler. These controls do not switch
the display into HDR mode.

### Checking HDR and HDMI audio

On a compatible Wayland desktop, enable HDR on the intended output in
the desktop settings before launching `FELZY_WAYLAND=1 felzy-beta`.
Select Start Playback in Fullscreen for fullscreen video in mpv's own
window. Check the TV's picture mode during the title. The desktop can
send an HDR signal even while an embedded player converts video to SDR.
A Dolby Vision profile describes the source. A PQ target and HDR static
metadata can correspond to HDR10 even on a Dolby Vision display.
[mpv's color space hints](https://mpv.io/manual/stable/#options-target-colorspace-hint-mode)
do not send the full Dolby Vision metadata. Verify the active mode on
the display. Restore the desktop's previous HDR setting after testing.

For a receiver that supports encoded audio, check its input format during
playback. A stereo PCM system default may require selecting the receiver's
HDMI device directly. Run `mpv --no-config --audio-device=help`, then
enter the matching device ID under Audio Output Device → Custom mpv
Device. Direct ALSA output may need exclusive access. Lower the receiver
volume first. Encoded audio can bypass software volume control.

Use normal playback speed, Auto channels, 100% player volume, no
normalization or loudness processing, and enable Audio passthrough.
Select only formats supported by the receiver. Check the receiver again
after a long pause. Restore the previous device and audio settings when
finished.

## AppImage corresponding sources

The Linux packaging script also creates a shared source archive. Keep this
file beside the images for download along with matching Felzy and Electron
FFmpeg sources. Each image carries the static library licenses, input hashes,
runtime provenance and [relinking guide](appimage-sources.md) under
`appimage-notices/`. The Debian payload has no AppImage runtime.
[The source lock](appimage-sources.lock) pins the runtime, libfuse,
squashfuse, musl, mimalloc, zlib, zstd and historical Alpine recipes.

Generate just the source archive independently with
`bash scripts/release/appimage-sources.sh ~/felzy-runtime-source`. Test
a relink on the matching architecture with Docker and GNU tools as follows.

```sh
cd ~/felzy-packages
tar xzf Felzy-AppImage-sources.tar.gz
cd Felzy-AppImage-sources
bash appimage-relink.sh x86_64 ../Felzy-1.0.0-beta.8-x86_64.AppImage
./relinked-x86_64.AppImage --appimage-extract
```

For native Linux rootless testing without Docker, set FELZY_ALPINE_ROOT
to a disposable Alpine 3.21 root filesystem populated with the development
dependencies from the runtime's scripts/docker/Dockerfile. It must be
writable, support unprivileged user namespaces and have no existing
`/inputs` or `/ws` directory. The script builds inside this root with
unshare and chroot. Never supply the installed system root. The rebuild
uses the original libfuse patch and omits privileged helper setup, examples
and tests. This verifies relinking and payload extraction. It does not
establish binary identity with the upstream runtime.

## Release source files

Keep the exact Felzy source archive and the [Electron source supplement](electron-sources.md)
with the downloads. Check the source manifests before publishing.
