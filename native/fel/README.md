# Experimental mpv FEL integration

This is an unvalidated playback port for the 1.0.0 integration branch, beginning
with direct-play Profile 7 MKVs. It is not a replacement for the stable 0.4.x
ExoPlayer build. No APK or release is published by the native workflow.

The patch applies **after** mpv-build's common and Android FFmpeg patches at
`b92612fd1950fa4e9cf44e2d06e5cfc08219bf3a`. Its FFmpeg source pin is
`894da5ca7d742e4429ffb2af534fcda0103ef593` (n8.0.1). A companion library wraps
the same signde/CoreELEC implementation used on the stable branch. References:
[Fire TV AV interface](https://github.com/signde/firetv-passthrough/blob/main/docs/FEL-INTERFACE.md)
and [libdvfelplay](https://github.com/signde/vlc-fel-android/tree/9eb756ddb8e758d23bc32a53e4c444ec6e9b0c7b/libdvfelplay).

## Behavior

- Disabled unless a custom AAR and the native-FEL build flag are supplied.
- App routing enables it only for Gazelle/AFTGAZL, P7, hardware playback,
  Dolby Vision output support and Auto conversion. The native bridge additionally
  checks the available Fire TV AV interface before opening a compositor.
- Probes the original, unconverted RPU. MEL and FEL without paired EL stay on
  the existing P8.1 conversion path. Failed availability/open checks also use it.
- Filters each access unit once. MediaCodec retries retain pending EL, and
  successful queueing commits the exact microsecond timestamp handed to the
  decoder, including generation tags. Flush drops pending EL and resets state.
  Retained output frames keep the FEL session alive until MediaCodec is deleted.
- Native FEL bypasses FFmpeg's P7 conversion and input-frame shedding; its
  HDR10+ sanitization still runs. Companion processing is optimized with `-O2`.
- Wrapped EL parameter sets are restored from bounded hvcC/Annex-B initialization
  after open/seek. Malformed initialization fails decoding rather than reading
  outside the buffer. Midstream native failures currently stop the decoder;
  automatic in-player retry through compatibility mode remains to implement.

## Native build

On Linux, check out the pinned mpv-build revision, run its
`platforms/android/include/download-sdk.sh` and `platforms/android/download.sh`,
then run `bash native/fel/build-aar.sh /absolute/path/to/mpv-build` from Felzy.
The `mpv-native-fel.yml` workflow performs these steps, manually or after native
changes on the integration branch. It builds ARMv7
from source, verifies and reuses the three other upstream ABIs, and emits
`mpv-android-fel.aar`, its SHA-256 and debug symbols.

Use a verified native artifact with these Gradle properties:

```text
-Pfelzy.mpvAar=/absolute/path/to/mpv-android-fel.aar
-Pfelzy.mpvAarSha256=<64-character SHA-256>
-Pfelzy.nativeFel=true
```

Without them the app uses the upstream lockfile unchanged. Do not distribute
the integration APK until Felzy identity, signing, services and license catalog
have also been ported. The current upstream baseline retains Plezy identity.

## Validation status

The companion compiled locally for Android ARMv7/API26 with NDK29. Both patched
FFmpeg MediaCodec decoder translation units compiled for ARMv7/API25, with
`CONFIG_LIBDOVI=1`, using the pinned source and its generated minimal configuration.
This is an object compilation check, not a fully linked FFmpeg/AAR build. The bridge
state-machine test compiled with warnings treated as errors and passed on a
Cube 3. It uses fake compositor calls and does not open hardware or play video.
It covers MEL/FEL routing, missing EL, delayed classification, exact queue PTS,
pending-frame cleanup, filter errors and initialization after seek.

Still required: full patched FFmpeg/AAR compilation, app compilation, automatic
compatibility recovery, diagnostic MKV playback with visual FEL proof, seek,
stop/start cycles, displayed frame rate, audio sync and memory measurements.
Single/dual-track MP4 parity is a later step; dual-track merging has not been
ported. Updater and app identity porting remain separate work.
