# Linux desktop beta

The shared payload targets `1.0.0-beta.6.1`, build 1. Stage from the same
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
runtime license, Chromium notices, Electron license and payload notices. Review
static dependency source obligations before any distribution. SOURCE_DATE_EPOCH
sets the package timestamp. Compare SHA256SUMS after repeat packaging with the
same input files and tools. The test script checks architectures and compares
both extracted payloads without installing.

The target needs system mpv, a running unlocked Secret Service or KWallet,
desktop GTK libraries and unprivileged user namespaces for Chromium sandboxing.
Use Java 21 for casting. Launch the AppImage directly or pass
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
