# Check FEL playback

With ADB connected to the Fire TV Cube 3, run these commands before starting playback:

```sh
adb logcat -c
adb logcat -v time ExoPlayerCore:I MpvPlayerCore:I PlezyNativeFel:I dvfelplay:I "*:S"
```

The first command clears the existing log buffer. The second streams player and
FEL messages. Press Ctrl+C when finished.

## Identify the player first

In **Settings > Video Playback**, check the selected player. Felzy's native FEL
integration requires **ExoPlayer**. The mpv backend does not use this integration.
Use **Dolby Vision Conversion: Auto**, with tunneling off.

For the playback attempt you are checking, look at the log tags:

| Log message | What it indicates |
| --- | --- |
| `ExoPlayerCore: [media] Opened media: ...` | ExoPlayer opened the media. |
| `MpvPlayerCore: DV routing: ...` | mpv is making Dolby Vision playback decisions. Switch to ExoPlayer for Felzy's native FEL path. |
| `PlezyNativeFel: Native P7 FEL session started: ...` | ExoPlayer started the native FEL session; check the closing counters below. |

Player initialization messages alone are not proof of which backend handles a
particular video. Correlate them with the new playback attempt after clearing
the log. If startup messages are missing, stop the capture, run
`adb shell am force-stop com.timstephens24.felzy`, then clear/start the capture
again and reopen Felzy before playing the test file.

If ExoPlayer opens the video but no native FEL session appears, check DV Auto,
Direct Play, the Fire TV AV module, and the Dolby Vision display connection.

## Check enhancement-layer processing

Play a known Profile 7 FEL file for 20–30 seconds, then stop playback so the
closing counters are printed. Look for messages like:

```text
Native P7 FEL session started
FEL composition by the Dolby Vision core started ... (SC2)
Closing FEL: EL inputs=... outputs=... decoded=... overflow=0
```

Nonzero `outputs` and `decoded` show enhancement-layer processing and successful
submission to the Cube's FEL interface. Ideally, `overflow=0`.

A native-session message alone does not prove completed EL processing. Use the
closing counters, and confirm the correct FEL result on a known diagnostic video
to check the visual output. The TV's Dolby Vision indicator alone does not
establish enhancement-layer playback.

The log tag remains `PlezyNativeFel` internally, including in Felzy builds.

To save the streamed log on your computer instead of displaying it:

```sh
adb logcat -c
adb logcat -v time ExoPlayerCore:I MpvPlayerCore:I PlezyNativeFel:I dvfelplay:I "*:S" > felzy-fel-playback.log
```

Run these commands before starting the video. Play it for 20–30 seconds, then
stop playback before pressing Ctrl+C so the saved log includes the closing FEL
counters. The file `felzy-fel-playback.log` is saved in your computer's current
folder, not on the Cube.

Before sharing a log, check it for private URLs, account information and tokens
and redact any that remain.
