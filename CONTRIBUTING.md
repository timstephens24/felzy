# Contributing to Felzy

Report issues and submit pull requests to this repository. Describe the problem,
the resulting behavior, and how you verified the change. Keep changes focused
and follow the style of the surrounding code.

For playback issues, include the device and firmware, Felzy version/build, media
profile/container, selected audio format, and HDMI setup. Do not upload copyrighted
test media, access tokens, or private server details.

## Development

- `main` contains the older Flutter client. Use `flutter pub get`,
  `scripts/codegen.sh`, and the existing Flutter development and test tooling.
- `beta` contains the Kotlin and Compose Android client. See its
  [contribution guide](https://github.com/timstephens24/felzy/blob/beta/CONTRIBUTING.md)
  and build instructions for that implementation.

Run tests relevant to your change and test playback changes on the hardware they
affect. Preserve ordinary playback on every supported device.

Keep private signing keys, server credentials, and deployment configuration out
of commits, logs, issues, and application assets. Changes to data collection or
hosted services must also update [PRIVACY.md](PRIVACY.md).

Retain existing copyright notices, license texts, source provenance, and
third-party credits. Identify new dependencies and their applicable terms.
See [LICENSE](LICENSE) and [TRADEMARKS.md](TRADEMARKS.md).

For AI-assisted contributions, identify the model used in the pull request and
review and test the resulting code before submitting it.
