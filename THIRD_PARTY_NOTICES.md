# Felzy licensing and attribution

Felzy is a modified version of [Plezy](https://github.com/edde746/plezy), maintained
by Tim Stephens. The application remains under the GNU GPL version 3 in [LICENSE](LICENSE).
That license text is retained verbatim; it is not replaced by a composite license
or a claim of ownership over dependencies. Existing copyright notices remain with
their sources. Felzy changes include the native Cube 3 FEL backend, MP4 layer
joining, independent Android identity, artwork and service configuration.

## Native FEL integration

- `android/app/src/main/cpp/dvfelplay/` is vendored from
  [signde's Cube 3 integration at 9eb756d](https://github.com/signde/vlc-fel-android/tree/9eb756ddb8e758d23bc32a53e4c444ec6e9b0c7b/libdvfelplay).
  The library identifies itself as **GPL-2.0-or-later**, copyright Team CoreELEC,
  with upstream work by djnice and signde. Preserve its source headers and
  [provenance](android/app/src/main/cpp/dvfelplay/PROVENANCE.md), including the
  description of local changes. The later-version option permits its inclusion
  in this GPLv3 application; it does not erase the original notices.
- UAPI headers marked `GPL-2.0-or-later WITH Linux-syscall-note` retain that
  exception. Copies of [GPLv2](LICENSES/GPL-2.0-or-later.txt) and the
  [Linux syscall note](LICENSES/Linux-syscall-note.txt) are supplied.
- [libdovi/dovi_tool](https://github.com/quietvoid/dovi_tool), by quietvoid and
  contributors, is MIT-licensed. The Android build pins libdovi 2.3.1; its
  [license notice](LICENSES/libdovi-MIT.txt) is retained.
- The [Fire TV AV module and FEL interface](https://github.com/signde/firetv-passthrough)
  are separately installed software, not firmware or a kernel module bundled or
  installed by Felzy. Reference documentation and acknowledgement do not transfer
  ownership or relicense that external project.

## Kodi references and adapted behavior

[Kodi](https://github.com/xbmc/xbmc), by the Kodi Foundation and contributors,
is generally [GPL-2.0-or-later](https://github.com/xbmc/xbmc/blob/master/LICENSE.md),
with per-file exceptions where noted. Plezy's inherited Android code identifies
Kodi references for HDR metadata filtering, audio transport/downmix behavior and
display-switch sequencing. In particular, `DvBitstreamSanitizer.kt` identifies
[quietvoid's Kodi change #24584](https://github.com/xbmc/xbmc/pull/24584) and
androidx/media#3085 as sources for its metadata-filtering behavior.

These references do not mean Felzy bundles the Kodi application. Keep the source
comments and original notices of any adapted code. GPL-2.0-or-later material can
be used under its later-version option in this GPLv3 application; do not replace
any more specific per-file license with that general label. The GPLv2 text is
already included in `LICENSES/GPL-2.0-or-later.txt` and the in-app license screen.

The original Android backends also depend on Media3/ExoPlayer, mpv, FFmpeg,
libass and other native components. Retain their pinned source/build provenance,
licenses and notices with distributions. Flutter's generated dependency notices
and the in-app Open Source Licenses screen complement this document; this list
is not a replacement for each component's actual license or a complete binary
license audit. Apple-only components remain source dependencies of unshipped platforms.

## Anime mapping cache and data

Felzy's cache mirrors the packed file produced by
[edde746/anime-mappings](https://github.com/edde746/anime-mappings). Its builder
code is MIT-licensed, but **that does not license the data**. No builder code is
copied into Felzy by the cache script.

- [Fribb/anime-lists](https://github.com/Fribb/anime-lists): Fribb and contributors.
- [Anime-Lists/anime-lists](https://github.com/Anime-Lists/anime-lists): its maintainers and contributors.
- [manami-project/anime-offline-database](https://github.com/manami-project/anime-offline-database): manami and contributors.

The upstream packed-release documentation identifies no published license for
Fribb or Anime-Lists. Felzy does not claim permission on their behalf or certify
public redistribution of that data; applicable permissions must be resolved by
the distributor. Attribution alone is not a substitute for a license grant.

The `manami` table contains information from anime-offline-database, available
under [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/), with individual
contents under [DbCL 1.0](https://opendatacommons.org/licenses/dbcl/1-0/). The
derivative table is likewise made available under ODbL 1.0. Keep those notices
and provide adapted versions under the same database license. The mirror keeps
the data unchanged and publishes the upstream release notes/revisions in
`SOURCE.json`, the published checksums, and `NOTICE.txt` beside the download.
See [self-hosting instructions](docs/anime-mappings.md).

## Server software

Felzy's API is derived from Plezy's Go backend under the repository GPLv3
license. Its gorilla/websocket dependency is BSD-2-Clause, with notices in its
module source. The separate [Bugs](https://github.com/edde746/bugs) crash-reporting
container is GPLv3 software by edde746 and contributors, self-hosted independently
by Felzy's operator. Its own dependencies and license notices remain applicable.
Cloudflare Tunnel, Docker, Unraid and third-party account providers are separate
services/software governed by their own terms; Felzy does not relicense them.

## Source, artwork and names

Release source is the exact commit linked by the release notes. Distributors must
also provide corresponding native dependency source and build/install information
as required by their licenses; the GitHub source ZIP alone is not automatically
the complete corresponding source of every downloaded native binary. Keep the
build pins and source links intact and verify the release's actual dependency set.

Felzy's artwork masters and AI-assisted generation history are in
`assets/branding/`. They are distributed with the project under GPLv3 to the
extent copyright applies, subject to separate rights in names/branding described
in [TRADEMARKS.md](TRADEMARKS.md). No exclusive copyright in AI-generated output
is asserted here. Plezy's original name/logo and other parties' marks remain
their respective owners' identities. Read the preserved
[Plezy trademark policy](docs/upstream/PLEZY-TRADEMARKS.md) as well.

Adding a reference link does not copy that project's code into Felzy or replace
its license. New copied code, data, artwork and binary dependencies must be
reviewed individually and their notices preserved before inclusion.
