# Install Plezy FEL on Fire TV Cube 3

Plezy FEL adds native Dolby Vision Profile 7 Full Enhancement Layer playback to
Plezy's built-in Android ExoPlayer backend. Playback stays inside the app.

## Requirements

- A **rooted Fire TV Cube 3 (Gazelle)** running compatible Fire OS.
- The matching [signde Fire TV AV module](https://github.com/signde/firetv-passthrough), installed and active.
- A Dolby Vision-capable display and HDMI connection.
- Original-quality / Direct Play P7 FEL content from the media server.

Install the Fire TV AV module separately and reboot as its instructions require.
Plezy FEL does not install the module or request a player root grant. See the
[module's FEL interface documentation](https://github.com/signde/firetv-passthrough/blob/main/docs/FEL-INTERFACE.md)
for compatible-player requirements.

**Currently tested with Plex only.** FEL playback has been verified on a rooted
Cube 3 with P7 MKV, ST DL P7 CMV2.9 and CMV4.0 MP4, and DT DL P7 CMV4.0 MP4
diagnostic content. FEL playback through **Emby and Jellyfin has not yet been tested**.

## Install

1. Download **[app-plezy-fel.apk from the latest release](https://github.com/timstephens24/plezy/releases/latest/download/app-plezy-fel.apk)**
   to your computer. No artifact ZIP extraction is needed.
2. Enable ADB debugging on the Cube and connect your computer. Follow Amazon's
   [Connect to Fire TV through ADB](https://developer.amazon.com/docs/fire-tv/connecting-adb-to-device)
   instructions if needed, and approve the connection prompt on the TV.
3. From the folder containing the APK, install it:

   ```sh
   adb install -r app-plezy-fel.apk
   ```

4. Open **Plezy FEL** on the Cube and connect your Plex server.
5. Apply the settings below before starting playback.

The package is **`com.timstephens24.plezy.feltest`**, labelled **Plezy FEL**. It
installs separately from regular Plezy. The older `com.edde746.plezy.feltest`
test package is also a separate app and can be removed after setting up this one.
Settings from that older package are not transferred automatically.

## Playback settings

In **Video Playback**, use:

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

## Supported content

- Single-track P7 FEL MKV.
- Single-track, dual-layer P7 FEL MP4, including the CMV2.9 and CMV4.0 diagnostics.
- Classic dual-track P7 MP4 with an explicit `tref/vdep` link between the EL and
  BL tracks, including the DT DL P7 CMV4.0 diagnostic.

Dual-track fragmented MP4, ambiguous track relationships, and encrypted tracks
are not supported by the native dual-track merger. Compatibility playback remains
available when native FEL cannot be used.

## Update an existing installation

Download the new **app-plezy-fel.apk** from Releases and install it with the same
command:

```sh
adb install -r app-plezy-fel.apk
```

Release APKs for `com.timstephens24.plezy.feltest` use the same persistent signing
certificate, so updates retain the app's settings and sign-ins. There is no need
to uninstall between builds of this package.

The public certificate fingerprint is pinned in
[`android/app/feltest-signing.sha256`](../android/app/feltest-signing.sha256).
CI verifies the package, label, native FEL library, ARMv7 ABI, and signing
certificate before publishing each APK to this fork's Releases.
