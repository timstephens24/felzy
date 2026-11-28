# Check FEL playback

With ADB connected to the Fire TV Cube 3, run these commands before starting playback:

```sh
adb logcat -c
adb logcat -v time ExoPlayerCore:I MpvPlayerCore:I PlezyNativeFel:I dvfelplay:I "*:S" > felzy-fel-playback.log
```

The first command clears the existing log buffer. The second writes player and
FEL messages to `felzy-fel-playback.log` in your computer's current folder, not
on the Cube. No messages appear in the terminal while the capture runs.

1. Play a known Profile 7 FEL file for 20–30 seconds.
2. Stop playback so the closing FEL counters are written.
3. Press **Ctrl+C** in the terminal to finish recording.
4. Open **felzy-fel-playback.log** in your text editor and check the messages below.

## Identify the player first

In **Settings > Video Playback**, check the selected player. Felzy's native FEL
integration requires **ExoPlayer**. The mpv backend does not use this integration.
Use **Dolby Vision Conversion: Auto**, with tunneling off.

In the saved file, look at the log tags for your playback attempt:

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

For a Profile 7 **MEL** file, the expected message is
`Profile 7 MEL detected: using P8.1 directly; native FEL session is not needed`,
followed by `path=P7 -> P8.1`. MEL uses the compatibility conversion directly,
without attempting a native FEL session or reloading the video. Only confirmed
MEL metadata selects this route; FEL retains native playback and its existing
compatibility fallback.

## Check enhancement-layer processing

In the saved file, look for messages like:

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

Before sharing a log, check it for private URLs, account information and tokens
and redact any that remain.
