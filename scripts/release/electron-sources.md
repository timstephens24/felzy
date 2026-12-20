# Electron 45.7.0 source supplement

These sources match the upstream Linux and macOS x64 and arm64 Electron
archives pinned by the desktop packagers. The four zip digests and their
common LICENSES.chromium.html digest are in electron-sources.json. The
credits cover multiple platforms and include alternative licenses. Their
presence alone does not establish that each named component is linked.

## Verify or recover

Use Linux, Python 3.11+, Git, curl, tar and gzip. In an existing supplement
run `sha256sum -c SHA256SUMS`. From a checkout, run

```sh
python3 scripts/release/electron-sources.py /path/to/supplement
```

This also works with the three electron-sources files copied together.
Pass `--runtime /path/to/electron-v45.7.0-linux-x64.zip` for a cached
release, repeating for other architectures. Without a cached credits file
or a supplied runtime, the script fetches the upstream Linux x64 runtime.
The archive servers vary compression and timestamps. The JSON pins hash
ordered archive members, including file bytes, executable modes and link
targets. SHA256SUMS records the exact bytes of the local copy.

## Source inventory

* electron.tar.gz contains the complete Electron release tree, including
  DEPS, patches/config.json, all patch sets, script/apply_all_patches.py,
  build/args and docs/development/build-instructions-{gn,linux,macos}.md.
* Electron DEPS selects Chromium 156.0.8078.129, commit
  1a2e4e6fe632976b81792a677a258fff32de7c05. chromium-DEPS pins the
  external libraries. chromium.tar.gz contains the full tracked Chromium
  tree (excluding external checkouts), archived with Git and gzip -1n.
  This large file uses a byte hash. build.tar.gz is Chromium's build directory.
  The Linux runtime uses the host libc.so.6. No Linux system libc binary is
  redistributed in the Electron zip.
* ffmpeg.tar.gz is Chromium third_party/ffmpeg at
  9db86ce5b5b454dfc96c435f9f0723012980c37f including build files, codec
  configuration and licenses. This snapshot already includes Chromium's
  changes. Apply Electron patches/ffmpeg/.patches in listed order.
  The script tests this in a temporary directory without altering the
  archive. Electron build/args/release.gn selects shared FFmpeg.
* renderer.tar.gz and public.tar.gz are third_party/blink/renderer and
  third_party/blink/public (WebKit-derived code). hyphenation-patterns,
  libbrlapi, libsecret, libusb (libusbx), speech-dispatcher and v4l-utils
  archives mirror their Chromium third_party directories. These are the
  vendored inputs, sometimes only headers, with README.chromium metadata.
* liblouis and hunspell_dictionaries correspond to third_party/liblouis/src
  and third_party/hunspell_dictionaries. gtk and plasma are the respective
  GNOME and KDE wayland protocol source repositories at the pins for
  third_party/wayland-protocols/gtk and third_party/wayland-protocols/kde.
  Exact source URLs are in electron-sources.py.

## Rebuild and replace

Read the included platform prerequisites first. With depot_tools on PATH
in a fresh workspace on the target OS, use the upstream release recipe.

```sh
gclient config --name src/electron --unmanaged https://github.com/electron/electron
git clone --branch v45.7.0 --depth 1 https://github.com/electron/electron src/electron
gclient sync --with_branch_heads --with_tags
cd src
gn gen out/Release --args='import("//electron/build/args/release.gn") target_cpu="x64"'
ninja -C out/Release third_party/ffmpeg:ffmpeg
ninja -C out/Release electron
```

For arm64 set target_cpu to "arm64". The sync hooks apply patches, so
do not patch again in this checkout. Modify the synced library sources
before building. For a local test, use a disposable unsigned copy of
the corresponding runtime and replace libffmpeg.so on Linux or the
Electron Framework Libraries/libffmpeg.dylib on macOS with the rebuilt
library for that architecture. Changing a signed application invalidates
its signature. Use the development build for testing and keep installed
apps intact. This supplement does not include platform SDKs or a complete
offline gclient cache. Matching sources and clean patch application do
not establish a bit-identical build or verify runtime replacement.
