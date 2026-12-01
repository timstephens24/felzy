# Experimental mpv FEL integration

This is an experimental playback port for the 1.0.0 integration branch, using
direct-play Profile 7 MKVs and MP4s. It is not a replacement for the stable 0.4.x
ExoPlayer build. No APK or release is published by the native workflow.

The patch applies **after** mpv-build's common and Android FFmpeg patches at
`b92612fd1950fa4e9cf44e2d06e5cfc08219bf3a`. Its FFmpeg source pin is
`894da5ca7d742e4429ffb2af534fcda0103ef593` (n8.0.1). A companion library wraps
the same signde/CoreELEC implementation used on the stable branch. References:
[Fire TV AV interface](https://github.com/signde/firetv-passthrough/blob/main/docs/FEL-INTERFACE.md)
and [libdvfelplay](https://github.com/signde/vlc-fel-android/tree/9eb756ddb8e758d23bc32a53e4c444ec6e9b0c7b/libdvfelplay).

## Behavior

- Disabled unless a custom AAR and the native-FEL build flag are supplied.
- App routing selects Fire TV AV on Gazelle/AFTGAZL or the Onn dvfel interface
  on jarvis2/jarvis2_row. Both require P7, 32-bit hardware playback and Auto
  conversion. A versioned INFO probe checks module access before enabling FEL.
  Onn module output can also supply LLDV when the sink does not advertise DV.
- Probes the original, unconverted RPU. MEL and FEL without paired EL stay on
  the existing P8.1 conversion path. Failed availability/open checks also use it.
- Filters each access unit once. MediaCodec retries retain pending EL, and
  successful queueing commits the exact microsecond timestamp handed to the
  decoder, including generation tags. Flush closes FEL before BL flush.
  Retained output frames may keep the BL codec alive, but FEL stops before
  its surface or metadata can be invalidated.
- Native FEL bypasses FFmpeg's P7 conversion and input-frame shedding; its
  HDR10+ sanitization still runs. Companion processing is optimized with `-O2`.
- GL/shader/tone-mapping outputs and copying decode modes do not request FEL.
  Switching the output route updates the option before recreating the decoder.
- Indexed dual-track MP4s use their explicit `vdep` relationship. Both tracks
  must have complete, equally sized sample tables and exactly matching DTS and
  PTS (accounting for their time bases). EL NALs are wrapped in type 63 while
  RPUs are preserved; the base track receives the combined P7 configuration.
  Dependent EL is hidden as a separately selectable video track. Seeking uses
  the sample index directly, with no cross-seek pairing queue. Encrypted,
  fragmented, unrelated or unaligned tracks are left unchanged.
- The companion is loaded with `RTLD_NODELETE`: its process-lifetime vsync
  callback thread must not execute unmapped code after stop. Playback sessions,
  decoders and compositor resources still close normally.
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

Without them the app uses the upstream lockfile unchanged. Felzy identity,
services and license catalog have since been ported. Native artifacts still
require checksum verification and platform playback testing before release.

## Validation status

The companion compiled locally for Android ARMv7/API26 with NDK29. Both patched
FFmpeg MediaCodec decoder translation units compiled for ARMv7/API25, with
`CONFIG_LIBDOVI=1`, using the pinned source and its generated minimal configuration.
This is an object compilation check, not a fully linked FFmpeg/AAR build. The bridge
state-machine test compiled with warnings treated as errors and passed on a
Cube 3. It uses fake compositor calls and does not open hardware or play video.
It covers MEL/FEL routing, missing EL, delayed classification, exact queue PTS,
pending-frame cleanup, filter errors and initialization after seek.

The original checkpoint still required app APK compilation, automatic compatibility recovery,
diagnostic MKV playback with visual FEL proof, seek,
stop/start cycles, displayed frame rate, audio sync and memory measurements.
Dual-track visual playback and repeated stop/start testing still require Cube
validation. Updater and app identity porting remain separate work.

The full source-built ARMv7 FFmpeg/mpv dependency and four-ABI AAR packaging
subsequently passed in [run 46296746880](https://github.com/timstephens24/felzy/actions/runs/46296746880),
including the native bridge tests and upstream AAR JVM tests. Its native source
checkpoint is `fa9de7aae`; later Kotlin routing changes do not change these bytes.
The generated AAR SHA-256 is
`d5d41ecf3ef9ff58d7a1c0d41c3578aa0087fb60a7fbba7466e4588321d7ed0a`.
The downloaded AAR was checked for that digest, ARMv7 ELF architecture, the
patched FFmpeg option and the companion library. The Android playback module
compiled with both the normal pinned AAR and this custom AAR with native FEL
enabled. All 67 module unit tests passed; a wrong custom-AAR checksum was
confirmed to fail configuration. This still does not establish actual FEL
playback in mpv by itself. Subsequent user tests visually confirmed FEL in
both ST DL CMV2.9 and CMV4.0 MP4 diagnostics. Those tests exposed a stop-time
vsync crash; the process-lifetime library fix above addresses that lifecycle.

### DT DL and stop-crash checkpoint

Native [run 46310587798](https://github.com/timstephens24/felzy/actions/runs/46310587798)
builds the fixes from `aba3e9b50`. Its AAR SHA-256 is
`38e982284be734b03d95d3493dd04a568358e515ceffbead87441294cf2a572c`.
The local copy is under `%LOCALAPPDATA%/Felzy/mpv-fel-ci/46310587798/release/`.

On a Cube 3, using this AAR's actual libraries and FFmpeg stream discovery:

- The DT DL CMV4.0 diagnostic exposes one P7 video with all 1,454 access units
  carrying EL and RPU. Its BL, unwrapped EL and RPU hashes exactly match the
  working ST DL CMV4.0 diagnostic.
- Both ST DL CMV2.9 and CMV4.0 diagnostics retain their original layer hashes.
- DT reads after seeking to 10 and 40 seconds match the ST DL reference.
- Locally generated missing-reference and timestamp-mismatch cases stay as
  separate streams with an unchanged HDR base layer; they are not merged.
- Native unit tests cover NAL wrapping, existing wrappers, original RPU bytes,
  buffer bounds, malformed initialization, timing and sample-count mismatches.
- A real Choreographer callback test survives three library open/close cycles
  and executes callbacks after `dlclose`. The decoder bridge unit test also
  checks that its loader requests `RTLD_NODELETE`.

These are device-level demux/lifetime checks. Visual DT playback and stopping
actual playback still need a user retest with the rebuilt APK. The diagnostic
videos are not committed or uploaded; regression results are saved locally in
`%LOCALAPPDATA%/Felzy/mpv-dtdl-regression/`.

The local debug APK assembled successfully with this AAR, and all 67 playback
module tests passed. Its packaged FFmpeg libraries match the AAR bytes; the
companion's build ID matches after Android's debug-symbol stripping.

### Kernel shutdown barrier

The subsequent user test visually confirmed FEL for DT DL CMV4.0 as well as
both ST DL diagnostics, but stopping playback rebooted Fire OS. Persistent
`dmesg-ramoops` records a kernel panic in `rpu_crc_of` from the dvfel vsync hook,
with a stale BL SEI pointer. This is distinct from the earlier userspace
library-unload crash. The affected module reports SC2 2026.11.04.3.

The decoder now stops the FEL session before changing its output surface,
flushing the BL codec, closing it, or deleting the retained codec. Packet,
commit, flush and stop operations share a mutex. An app-side JNI registry
barrier stops all owned FEL sessions before restoring the HDMI mode; a latch
also prevents late decoder attachment from reopening FEL during shutdown.
The control helper must be present and acknowledge the call before native FEL
is enabled. Old AARs therefore retain the compatibility route.

Surface replacement retires native FEL for that codec and uses P8.1 until a
new decoder is created. Seek closes the FEL session before BL flush and may
open a fresh session on the next paired access unit. If the module is still
draining, the existing compatibility path applies.

ARMv7 object compilation and mock session tests passed, including concurrent
commit/stop and sticky shutdown. These checks do not reproduce the kernel's
vsync interrupt. Stopping actual FEL playback and repeated start/stop cycles
still require a Cube retest with the new native library.

The shutdown-barrier native build passed in
[run 46318378245](https://github.com/timstephens24/felzy/actions/runs/46318378245)
from `19b8e2731`. Its AAR SHA-256 is
`b3bf24d56ed7e47397cee1025ac24a08b603e8173f6a3152313a05ea72a2d2cb`.
The verified local AAR is at
`%LOCALAPPDATA%/Felzy/mpv-fel-ci/46318378245/release/mpv-android-fel.aar`.
The exported FFmpeg control and packaged JNI wrapper loaded and acknowledged
disable/enable on the Cube with no decoder or hardware playback session open.

The branded local APK assembled with this AAR and native FEL enabled. All 67
Android playback tests and 145 focused shared settings, appearance, display
policy and Plex identity tests passed. Packaged FFmpeg bytes match the AAR;
both helper build IDs match after Android symbol stripping. Actual playback
stop/restart remains unverified with this build. No public release was made.


### Onn S905X5M validation (2026-11-30)

The companion now also supports the S7D SC2-compatible interface documented by
[kushmint](https://github.com/kushmint/ONN4k-FEL-Players). It selects the Codec2
HEVC enhancement decoder, two ImageReader images, and the Onn buffer range.
It matches rounded Codec2 output timestamps to committed timestamps; Fire
retains its existing exact timestamp lookup, codec and buffer defaults.
See `android/mpv/src/main/cpp/PROVENANCE.md` for source pins and attribution.

Felzy probes INFO as its ordinary untrusted app UID under SELinux enforcing.
It never installs a module or requests root. Missing/inaccessible/old interfaces
leave playback on the existing compatibility path. Midstream hardware failure
recovery remains subject to the limitation documented above.

On firmware URO3.260203.035.A1.15640252 with FEL module 2026.11.26.11 and
Lossless Audio v2.2, The Dark Tower used the native FEL core. Driver counters
confirmed 2,441 paired base/enhancement frames, zero missing EL/CRC and zero
wait timeouts. After stop, active/provider/queued/on-display counts were zero.
The receiver reported Dolby Atmos with the TrueHD/MAT HDMI bypass output.
A second track used DTS-HD bypass (IEC61937, 192 kHz, eight-channel carrier),
and the receiver reported DTS:X MSTR. The user confirmed DTS audio sync.

The ARMv7 companion and local APK built successfully; backend/SPDIF unit tests,
mock bridge tests, and two directly invoked on-device instrumentation tests
passed. The Gradle connected-test wrapper reported failure despite passing test
XML; the direct instrumentation run returned OK (2 tests). Fire routing is
preserved and unit-tested, and the user subsequently confirmed Fire Cube playback still works. No release was published.

### Playback-info companion refresh (2026-12-01)

The optional `dvfp_playback_info` export copies native FEL status and sampled
original-RPU metadata under a mutex. JNI consumes a bounded numeric snapshot;
older AARs without this export keep decoder-log FEL status and omit RPU rows.
The new companion version is `2026.12.01.1`. No module or FFmpeg rebuild is
needed for this diagnostic export.

On Windows, from the repository root, run `native/fel/update-companion.ps1`.
It requires an existing patched ARMv7 AAR, installed SDK NDK/CMake, and the
existing libdovi static library. Use `-InputAar`, `-Libdovi`, `-OutputAar` when
your files differ from its defaults. The helper preserves the original AAR,
replaces only its two ARMv7 companion libraries in a separate output, and
prints the AAR/SHA256 arguments for your usual local APK build. It does not
assemble or install an APK. Hardware validation remains necessary after the
refresh. The helper was syntax-checked but not executed during implementation.
