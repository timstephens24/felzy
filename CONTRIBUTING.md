# Contributing to Felzy

Start with the [README](README.md). Search [issues](https://github.com/timstephens24/felzy/issues?q=is%3Aissue) and [pull requests](https://github.com/timstephens24/felzy/pulls) for related work. For changes across modules or shared APIs, discuss the approach in an issue first. Create a topic branch from current `main` and keep each pull request focused on one change.

## Reporting a problem

Include the app version, device, OS, server type, steps to reproduce and expected and actual results. For playback, include the container, video and audio formats, direct play or transcoding, and display or receiver if relevant. Remove account details, server addresses, tokens, pairing codes and personal information from logs and screenshots. Keep copyrighted media out of reports.

## Shared UI

The React client uses two layouts. Start with the behavior that needs to change and follow it from the screen to the platform host.

| Area | Where to work |
| --- | --- |
| TV remote, keyboard and mouse navigation | [Home.js](ui/tv-desktop/Home.js) |
| Touch navigation, responsive layout and rotation | [Mobile.js](ui/mobile/Mobile.js) |
| Shared navigation state, preferences and playback controls | [Shared UI](ui/shared/), including [PlayerOverlay.js](ui/shared/PlayerOverlay.js) |
| Platform events, authentication and server requests | [Android](apps/android/), [Apple](apps/apple/) and [Windows](apps/desktop/) |
| Server models, shared policies and tests | [Kotlin core](shared/) |
| Video surface, decoder and audio output | [Native playback adapters](playback/) |

### Focus, state and playback

- Share behavior across layouts where it applies. Check remote focus, pointer input and touch after changing shared actions.
- Keep focus on the same item when a row is reordered. Use stable item and row IDs. If an item disappears, choose an available neighbor. Dismiss the top overlay before leaving a screen.
- Refresh account-specific data after a profile change. Cancel subscriptions when their owner leaves. Ignore late responses from the previous session.
- Send a playback command once. Let the native player own the video surface and decoder. Verify opening, seeking, resuming and leaving playback on the affected platform.
- Keep credentials, sign-in codes, private URLs and native handles out of renderer logs.

## Build and test

Run commands from the repository root. Edit tracked sources. The staging script copies them to `build/client`, so stage again after changes and add new source files to Git before staging.

For the shared renderer, use Linux with Python 3.11+, Node 22.22+, npm and Google Chrome. Set `CHROME_BIN` if Chrome is outside PATH. The script stages the client, installs locked dependencies and tests the web bundle, remote, sign-in, resume, mobile and settings behavior.

```sh
bash scripts/release/check-renderer.sh
```

For a focused run after installing dependencies, use the [client tests](tests/client/) from the staged directory.

```sh
python3 scripts/client/stage.py
(cd build/client/portable && node test-home.cjs && node test-remote.cjs)
```

For shared Kotlin or native Android changes, use the Gradle wrapper with the Android SDK and Java toolchains specified in [CI](.github/workflows/ci.yml). On Windows use `gradlew.bat`.

```sh
./gradlew :shared:jvmTest :shared:licenseTest
./gradlew :mpv-android:testDebugUnitTest
```

For Android provider changes, first stage the client, then run the provider suite with its export configuration.

```sh
./gradlew --no-configuration-cache -I build/client/android/export.gradle :shared:jvmTest --tests '*ProviderBackendTest'
```

The [React Android build](scripts/release/android-beta.sh) requires a matching native AAR and its verified SHA-256 digest. Use the [Windows](scripts/release/windows-beta.ps1) and [Apple](scripts/release/apple-beta.sh) scripts for platform prerequisites. Keep signing keys outside the checkout.

## Licenses and notices

[Felzy's license](LICENSE) covers the project. Preserve third-party copyright notices, license texts and source attribution. The [license files](licenses/) are build inputs for different platforms. The release packager combines the tracked notices in `THIRD-PARTY-NOTICES.txt`. Native dependencies may also include notices inside their own packages.

## Pull requests

Use the [pull request template](.github/pull_request_template.md). Link related issues, explain the change and run `git diff --check`. Include checks, device results and gaps. Identify AI assistance and review generated changes yourself. Update affected documentation and keep unrelated formatting or dependency changes separate.
