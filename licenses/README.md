# Third-party notices

The [release packager](../scripts/release/package_android_beta.py) combines the tracked license texts and notices into `THIRD-PARTY-NOTICES.txt` for readers. It lists every source path and includes identical texts once. Preserve original copyright lines, license terms and source references.

[apps.json](apps.json) maps platforms to groups for the shared Kotlin catalog. [sources.json](sources.json) records dependency sources. The React clients also package [React notices](../ui/shared/react-license.txt), [OpenWatchParty](../ui/shared/openwatchparty-license.txt) and, on Windows, [HLS.js](../apps/desktop/hls-license.txt). Native packages supply additional notices.

Run `./gradlew :shared:licenseTest` and `python3 -m unittest discover -s scripts/release -p 'test_*notice*.py'` from the repository root after changing notice inputs.
