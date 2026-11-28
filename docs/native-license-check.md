# Focused source and license check

Checked November 27, 2026. Scope requested by the maintainer: Plezy, signde's
FEL integration, and Kodi. This is not an exhaustive dependency or binary audit.

| Source | License checked | Felzy handling |
| --- | --- | --- |
| [Plezy](https://github.com/edde746/plezy/blob/main/LICENSE) | GPL version 3 | Original root LICENSE retained verbatim; modified application source and build instructions remain public in this fork. |
| [signde's libdvfelplay](https://github.com/signde/vlc-fel-android/tree/9eb756ddb8e758d23bc32a53e4c444ec6e9b0c7b/libdvfelplay) | GPL-2.0-or-later; UAPI headers retain Linux-syscall-note | Copied source, original headers, exact upstream revision, local-change provenance, license text and exception are retained. No external Fire TV module is bundled. |
| [Kodi](https://github.com/xbmc/xbmc/blob/master/LICENSE.md) | Generally GPL-2.0-or-later; per-file exceptions remain applicable | Existing source references retained; Kodi/quietvoid credited in README and third-party notices. The HDR sanitizer names Kodi #24584 and androidx/media#3085 as its lineage. Kodi itself is not bundled. |

GPL-2.0-or-later material can be incorporated under its later-version option
into this GPLv3 application. Retain original copyright/license notices, identify
modifications, and make the corresponding source and build information available
with distributed binaries. Felzy release notes link the exact application commit.

Relevant local records:

- `LICENSE`
- `LICENSES/GPL-2.0-or-later.txt`
- `LICENSES/Linux-syscall-note.txt`
- `android/app/src/main/cpp/dvfelplay/PROVENANCE.md`
- `THIRD_PARTY_NOTICES.md`

No APK or native-library build was performed for this check.
