# Cube 3 native FEL test build

The `fire-cube-fel.yml` workflow builds only Android ARMv7, debug-signed, as
`com.edde746.plezy.feltest`. It installs alongside regular Plezy. Native FEL is
compiled and enabled only with `PLEZY_FEL_TEST=1`; regular builds retain their
existing behavior and API 25 minimum. The test build requires API 26.

## Prerequisites

Use a rooted Fire TV Cube 3 (Gazelle), a Dolby Vision display, and the matching
[Fire TV AV module](https://github.com/signde/firetv-passthrough/blob/main/docs/FEL-INTERFACE.md).
Install/configure that module separately and reboot as its documentation requires.
Plezy does not install a kernel module, request root, or require a package allowlist.
The module supplies the tested `debug.dvfp.*` buffer/seek settings described in
[signde's port notes](https://github.com/signde/vlc-fel-android/blob/gazelle-fel/docs/gazelle-port.md).

## Test

1. Download and unzip the Actions artifact. Connect ADB and install:
   `adb install -r app-debug.apk`.
2. Launch the separate test app, sign in, choose Plezy's built-in ExoPlayer backend,
   and use original quality/direct play. Start with a known single-track Profile 7
   FEL MKV or single-track dual-layer MP4. Confirm the server reports Direct Play,
   with no video transcoding.
   For the red diagnostic use `FEL TEST ST DL P7 CMV2.9 4000nits V3.mp4` or
   `FEL TEST ST DL P7 CMV4.0 4000nits V3.mp4`. The `DT DL` version stores BL and
   EL in separate tracks and is not joined by this build.
   Select **ExoPlayer** and **Dolby Vision Conversion: Auto**. Forced conversion
   modes and the older Native/disabled override bypass this opt-in FEL path.
3. Capture logs while playing:
   `adb logcat -v threadtime PlezyNativeFel:I dvfelplay:I ExoPlayerCore:I '*:S'`.
   Expect preservation of P7 at extraction, `Native P7 FEL` in playback diagnostics,
   a successful native session, and the hardware EL decoder. The codec transport
   advertises P8 capability, as VLC does, but the samples retain original P7 RPUs.
4. Use a known FEL diagnostic clip with visible enhancement-only content. A TV
   Dolby Vision badge alone does not prove FEL reconstruction. Check the module's
   pairing diagnostics as well as the picture. On stop, Plezy logs EL input/output,
   decoded and overflow counts. Those counts show EL decoding, not proof that every
   displayed frame was composed.
5. Test pause/resume, repeated forward/backward seeks, a chapter jump, stop/reopen,
   and a second title. Test both 24 fps and a 60 fps FEL clip. Check A/V sync and
   that a later player can acquire the helper after Plezy stops.
6. Compare the compatibility path by stopping playback and running:
   `adb shell run-as com.edde746.plezy.feltest touch files/disable_native_fel`.
   Force-stop/relaunch the test app and replay the clip. It should use Plezy's
   existing automatic P7 conversion/HEVC path. Remove the file with
   `adb shell run-as com.edde746.plezy.feltest rm files/disable_native_fel`
   and restart to re-enable. Native startup/filter failure also disables native
   FEL for the rest of that process and retries compatibility playback once.
7. Test a P7 MEL title, P8, HDR10, and SDR title. Non-FEL first access units retry
   compatibility playback; P8/HDR10/SDR do not acquire a native FEL session.

## Scope and implementation

The MKV and MP4 extractors mark single-track P7 native candidates. Media3 converts
MP4 NAL length prefixes to Annex B before the native codec adapter sees them.
The diagnostic MP4s' empty hvcC arrays are supported: HEVC parameter sets arrive
in-band and no synthetic dvcC record is submitted as HEVC csd-0.
Separate BL/EL video-track MP4s are outside this build's native scope.
EL survives extractor buffering;
the codec adapter probes Annex-B FEL, starts libdvfelplay before queueing the first
BL picture, filters out EL for the BL decoder, and commits the exact codec PTS
after accepted submission. Both layers flush together and helper ownership ends
on codec release. Encrypted streams are excluded. Native-ready test builds disable
tunneling so normal ExoPlayer scheduling owns video presentation.

If native startup fails, the normal in-app compatibility reload uses Plezy's
existing libdovi P7-to-P8.1 or HEVC strip selection. No external player is launched.
Runtime picture correctness and seek continuity require testing on the Cube;
compilation and unit tests cannot establish hardware FEL reconstruction.
