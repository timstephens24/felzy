# Android beta updater

Sideloaded debug and release builds support Settings → Check for Updates and the
optional startup check. Harness and store builds do not use this installer.
A manual check shows progress without disabling or moving focus from its row.
Downloads show progress and can be cancelled. Android asks before installation;
Felzy does not require root or silently install anything.

If Android opens its “install unknown apps” settings, allow Felzy Beta, return to
the update dialog and select Install Update again. The verified download is reused.
Cancelling Android's confirmation also leaves Install Update available.

## Eligible releases

- Repository: timstephens24/felzy.
- Beta (`com.timstephens24.felzy.dev`): releases targeting branch `beta`, or tags
  such as `v1.0.0-beta.2`. Stable releases are excluded.
- Stable (`com.timstephens24.felzy`): non-beta, non-prerelease releases.
- Asset: `Felzy-android-<abi>-<version>.apk`, without the tag's leading `v`.
  Supported ABIs are `armeabi-v7a`, `arm64-v8a` and `x86_64`. Selection follows the
  running Android process, so the 32-bit Cube gets ARMv7, not an arm64 APK.
- Integrity: GitHub's `sha256:` asset digest, or an exact entry in `SHA256SUMS`.
  The byte count and SHA-256 must match before Android parses the package.
- Installation: same package ID and signing certificate, matching version name,
  increasing Android version code, and the device's native libraries are required.

The startup check has a six-hour cooldown, keyed to the installed version. A
manual check bypasses that cooldown. Downloads are streamed into private cache;
no APK is held in memory. Partial downloads are removed on cancellation/failure.

## End-to-end testing

A newer matching beta release is required to test the complete download/install
flow. Existing stable 0.4.x APKs cannot update the beta package. Before publishing,
choose Felzy beta versions, keep version codes increasing and use the same signing
key for the installed test build and its update. Local debug signing and a CI
signing key are not automatically interchangeable.

The branch currently inherits marketing version 3.0.0 and base version code 201.
Normalize the beta version before preparing the intended 1.0.0 series; the updater
will correctly refuse a semantic downgrade from 3.0.0 to 1.0.0. Android ABI-split
version codes also need to keep increasing. No test release is created by this port.

Install the older matching beta, launch it and check for updates. Confirm the
correct architecture/version is offered, cancel and retry a download, grant install
permission if requested, then confirm installation. Verify the new version and that
accounts/settings remain. Repeat on ARMv7 and arm64. A missing matching newer release
means “up to date”; it does not mean the installer has been exercised on hardware.
