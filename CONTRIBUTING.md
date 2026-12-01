# Contributing to Felzy

Report issues and submit pull requests to this repository. Describe the problem,
the resulting behavior, and how you verified the change. Keep changes focused
and follow the style of the surrounding code.

For playback issues, include the device and firmware, Felzy version/build, media
profile/container, selected audio format and HDMI setup. Do not upload copyrighted
test media, access tokens or private server details.

Shared models, settings and server clients live in `shared/`. Android and desktop
use `ui-compose/`; Apple platforms use `apple/`. Native Android FEL code is in
`native/fel/` and `android/mpv/src/main/cpp/`.

Use the Gradle wrapper and an installed Android SDK for Android development.
`./gradlew :app-android:assembleDebug` builds the ordinary Android client.
Native FEL requires the patched dependency described in
[native/fel/README.md](native/fel/README.md).

Run tests relevant to the change and test playback changes on the hardware they
affect. In particular, preserve ordinary playback when FEL modules are absent.
Retain third-party copyright notices, license texts and source provenance when
changing native dependencies.

For AI-assisted contributions, identify the model used in the pull request and
review and test the resulting code before submitting it.
