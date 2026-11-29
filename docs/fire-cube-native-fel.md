# Install Felzy on Fire TV Cube 3

Felzy adds native Dolby Vision Profile 7 Full Enhancement Layer playback to
Plezy's built-in Android ExoPlayer backend. Playback stays inside the app.

## Requirements

- A **rooted Fire TV Cube 3 (Gazelle)** running compatible Fire OS.
- The matching [signde Fire TV AV module](https://github.com/signde/firetv-passthrough), installed and active.
- A Dolby Vision-capable display and HDMI connection.
- Original-quality / Direct Play P7 FEL content from the media server.

Install the Fire TV AV module separately and reboot as its instructions require.
Felzy does not install the module or request a player root grant. See the
[module's FEL interface documentation](https://github.com/signde/firetv-passthrough/blob/main/docs/FEL-INTERFACE.md)
for compatible-player requirements.

**Currently tested with Plex only.** FEL playback has been verified on a rooted
Cube 3 with P7 MKV, ST DL P7 CMV2.9 and CMV4.0 MP4, and DT DL P7 CMV4.0 MP4
diagnostic content. FEL playback through **Emby and Jellyfin has not yet been tested**.

## Install

1. Open **[Releases](https://github.com/timstephens24/felzy/releases)** and download
   `Felzy-android-armeabi-v7a-<version>.apk` from the newest **Felzy 0.x.y** test release. These development
   builds precede the completed **1.0.0** migration; service migration is still
   in progress.
2. Enable ADB debugging on the Cube and connect your computer. Follow Amazon's
   [Connect to Fire TV through ADB](https://developer.amazon.com/docs/fire-tv/connecting-adb-to-device)
   instructions if needed, and approve the connection prompt on the TV.
3. From the folder containing the APK, install it:

   ```sh
   adb install -r Felzy-android-armeabi-v7a-0.4.2.apk
   ```

4. Open **Felzy** on the Cube and connect your Plex server.
5. Apply the settings below before starting playback.

The package is **`com.timstephens24.felzy`**, labelled **Felzy**. It
installs separately from regular Plezy and Plezy FEL. This new package requires
its own sign-in and settings; later Felzy builds can update it in place.

## Playback settings

In **Video Playback**, use:

New installations default to ExoPlayer with frame-rate and resolution matching
enabled. Updates preserve previously saved choices, so check these settings on
an existing installation.

| Setting | Value |
| --- | --- |
| Player backend | **ExoPlayer** |
| Tunneled playback / tunnel mode | **Off** |
| Match content frame rate | **On** |
| Match content resolution | **On** |
| Dolby Vision Conversion | **Auto** |
| Streaming quality | **Original / Direct Play** |

**Auto activates this fork's native FEL path when it is available.** The older
Native/disabled override bypasses this integration. Forced P7-to-P8.1 and
P7-to-HEVC modes discard the enhancement layer.

Confirm the server reports **Direct Play**. Video transcoding can remove the
enhancement layer needed for FEL playback.

## Optional Fire TV AV system audio

In **Video Playback > Audio**, **Fire TV AV system audio (experimental)** is on
by default for installations without a saved choice. Existing saved choices are
preserved. When enabled, it tries Android system passthrough for TrueHD and DTS-HD
on Cube 3 instead of Felzy's existing player-side packing. It requires the
active Fire TV AV module, a compatible receiver/HDMI chain, **Audio Passthrough**
enabled in Felzy, and **Best Available** audio in Fire OS. Use original audio
without server transcoding.

DD/DD+ keep their existing system passthrough route. Normalization, downmix,
and playback-speed restrictions still apply. If system passthrough is not
advertised, Felzy uses its existing audio route. Audio output failures or
detected output stalls retry the existing route inside ExoPlayer; the system
attempt stays disabled for that item to avoid a retry loop.

Compare the receiver's TrueHD/Atmos or DTS-HD MA/DTS:X readout, sync, pause/resume,
seeking, and track changes with the option off and on. Accepted-but-silent output
or incorrect sync may not produce an Android error; turn the option off and
reopen playback if that happens. This path needs hardware testing.

The same ADB capture in [Check FEL playback](check-fel-playback.md) includes:

- `Fire TV AV system passthrough: ...` when the system route is selected.
- `Fire TV AV system audio failed; retrying with the existing audio path` on recovery.
- `TrueHD (MAT) via IEC 61937 carrier ...` or `DTS-HD via IEC 61937 carrier ...`
  when the existing player-side carrier is selected.

## Supported content

- Single-track P7 FEL MKV.
- Single-track, dual-layer P7 FEL MP4, including the CMV2.9 and CMV4.0 diagnostics.
- Classic dual-track P7 MP4 with an explicit `tref/vdep` link between the EL and
  BL tracks, including the DT DL P7 CMV4.0 diagnostic.

Dual-track fragmented MP4, ambiguous track relationships, and encrypted tracks
are not supported by the native dual-track merger. Compatibility playback remains
available when native FEL cannot be used.

## Update an existing installation

In builds with the in-app updater, open **Settings > Updates > Check for Updates**.
Felzy reports when it is up to date. If a newer version is available, select
**Install Update** to download and verify the APK, then confirm installation in
Android. The first time, Android may ask you to allow installs from Felzy; enable
that permission, return to Felzy, and select **Install Update** again. Your
settings and sign-in are preserved. This updates Felzy only, not Magisk modules.

Older builds can be updated manually:

Download the new **Felzy-android-armeabi-v7a-<version>.apk** from a Felzy test release and install it with the same
command (replace the example filename with the version you downloaded):

```sh
adb install -r Felzy-android-armeabi-v7a-0.4.2.apk
```

Test APKs for `com.timstephens24.felzy` use the same persistent signing
certificate, so updates retain the app's settings and sign-ins. There is no need
to uninstall between builds of this package.

The public certificate fingerprint is pinned in
[`android/app/feltest-signing.sha256`](../android/app/feltest-signing.sha256).
CI verifies the package, label, native FEL library, ARMv7 ABI, and signing
certificate before uploading each APK. Successful builds publish incrementing
**0.x.y test releases** during the staged rebrand. `FELZY_VERSION` sets the minimum
version for the current series; subsequent published builds increment its patch version.
