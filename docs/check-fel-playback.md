# Check FEL playback

With ADB connected to the Fire TV Cube 3, run these commands before starting playback:

```sh
adb logcat -c
adb logcat -v time PlezyNativeFel:I dvfelplay:I "*:S"
```

The first command clears the existing log buffer. The second streams the relevant
FEL messages. Press Ctrl+C when finished.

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
adb logcat -v time PlezyNativeFel:I dvfelplay:I "*:S" > felzy-fel-playback.log
```

Run these commands before starting the video. Play it for 20–30 seconds, then
stop playback before pressing Ctrl+C so the saved log includes the closing FEL
counters. The file `felzy-fel-playback.log` is saved in your computer's current
folder, not on the Cube.
