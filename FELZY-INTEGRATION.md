# Felzy 1.0.0 integration workspace

This branch starts from Plezy `3.0.0-beta.2`, commit
`070635aa1914d26f5eef37c559cf728e9f189bab`. It is a migration workspace,
not a Felzy release or a working native-FEL build yet.

The tested Felzy implementation remains on `fire-cube-native-fel` in the
separate `felzy` checkout. Do not replace that branch or publish this baseline
as a Felzy APK. Existing local changes in that checkout were left untouched.

## Architecture change

Upstream 3.0 replaces Flutter with Kotlin Multiplatform and Compose/SwiftUI.
Android playback now lives in `android/mpv`; there is no ExoPlayer backend to
merge the existing codec adapter into. The selected direction is to investigate
native hardware FEL in this mpv backend, not reintroduce ExoPlayer.

The pinned Android native dependency is specified in `mpv-build.lock.json`:

- Build source commit: `b92612fd1950fa4e9cf44e2d06e5cfc08219bf3a` in edde746/mpv-build.
- AAR key: `95186327a607`.
- `MpvPlayerEngine.decoderOptions` currently configures FFmpeg's Dolby Vision
  and Profile 7 conversion options. It does not queue enhancement-layer frames
  to Fire TV AV.
- The AAR's `MediaCodecCallbackBridge` delivers decoder events to native code;
  it does not expose an app-level input-buffer filter where the old ExoPlayer
  adapter could be inserted.

Native FEL therefore needs work in the native decoder/input path and a rebuilt,
checksum-pinned mpv/FFmpeg Android artifact, as well as Kotlin-side routing.
Changing an app preference or copying the ExoPlayer adapter is insufficient.

## Playback port requirements

1. Gate native FEL to compatible Cube 3 devices and an available Fire TV AV
   interface. Keep the normal mpv path on other devices.
2. Identify MEL/FEL from the original RPU before conversion. Preserve original
   P7 metadata and EL for FEL; retain direct MEL-to-P8.1 conversion.
3. Integrate libdvfelplay at the native compressed-input/decoder boundary:
   filter before submitting BL, commit the exact decoder timestamp afterward,
   and handle queue failures, flush, seek, stop and release without stale EL.
4. Keep native processing optimized in test builds and retain the HDR10+
   prefilter optimization where the new path needs equivalent sanitization.
5. Preserve compatibility recovery and verify that it stays inside Felzy.
6. Test MKV first, then single- and dual-track MP4. Dual-track merging must use
   explicit relationships and aligned timestamps, not resolution heuristics.
7. Repeat diagnostic-video, displayed-frame-rate, A/V sync and memory-cycle tests
   before claiming parity with the 0.4.x branch.

The existing native source and tested implementation are retained in the stable
branch: `android/app/src/main/cpp/dvfelplay`, `fel_bridge.cpp`, the ExoPlayer FEL
adapter and extractor code, plus their tests. Signde's performance fix is merge
commit `33b61643a0df1017233535f6c7a5a02e9750ce64`.

## Updater and release requirements

The updater is ported into `AppUpdates`, Compose dialogs and Android's installer.
It includes streamed downloads, progress/cancellation, SHA-256 and package/version/
certificate verification, Android's install permission and confirmation flow,
remote focus and version-aware startup cooldown. See docs/beta-android-updater.md
for release-channel, naming and testing requirements.

ARMv7 release assets now use `Felzy-android-armeabi-v7a-<version>.apk` on the stable
branch. Keep asset selection platform-specific and retain the older
`Felzy-<version>.apk` compatibility alias while existing 0.4.2 clients need it.

Before any new-platform release, port Felzy identity, signing, orange artwork,
URL scheme, service registrations/endpoints and acknowledgements. The upstream
baseline still contains Plezy identities, store links, service defaults and
signing configuration; it must not be distributed unchanged.

## Native FEL implementation checkpoint

The initial opt-in FFmpeg input/queue integration, companion library and
state-machine tests are in `native/fel/`. See its README for current limitations
and checksum-verified custom-AAR build options. Native changes on this branch
run the isolated `mpv-native-fel.yml` dependency build. It produces a native AAR
and symbols only, never an app APK, tag or release. Full playback parity is not
yet established; the stable branch remains unchanged.

The first native dependency build passed in run `46296746880`. The downloaded
AAR was verified and the Android playback module compiled with FEL enabled;
all 67 module tests passed. Subsequent Cube tests visually confirmed native FEL
with ST DL CMV2.9 and CMV4.0 MP4 diagnostics. DT DL merging and the stop-time
vsync library lifetime fix are now implemented; actual AAR device tests verify
layer-byte preservation, seek alignment and live callbacks after loader close.
See `native/fel/README.md` for the current artifact and remaining visual retests.

The user subsequently confirmed all three MP4 diagnostics visually display FEL.
Stopping playback exposed a kernel panic in the Fire TV AV vsync RPU lookup.
The current native shutdown barrier stops FEL before BL surface/codec changes
and HDMI restoration. Hardware stop/restart validation remains outstanding.

Android beta display branding is now Felzy Beta with the approved orange
launcher icon, splash and TV banner. Donation UI opens GitHub Sponsors for
timstephens24. Fresh appearance settings default to library density 2 and season
posters; existing saved choices are preserved. The Android beta package is `com.timstephens24.felzy.dev`, separate from stable
Felzy and the earlier upstream-ID beta. Accounts and settings do not migrate
automatically between those packages. Links use `felzy://`.

## TV layout restoration

The beta now uses a 0.4.2-style TV welcome screen (Felzy branding beside Plex,
Jellyfin and Emby choices), a branded startup screen, and a fixed Home information
area above Continue Watching and the server shelves. The information and backdrop
follow the highlighted item with a short settling delay; metadata and summaries
use the existing server response. The beta profile picker and sign-in flows remain.

Selecting Libraries on the TV sidebar expands its choices without opening a
default library. The shared library-shortcut policy excludes hidden libraries
and adds a server name only for ambiguous titles. Choices wait for hidden-library
preferences to initialize. Left or Back collapses the group; Right returns to
content. Opening the sidebar slides Home aside without resizing its posters.

Compose tests cover focus, expanding/picking/collapsing libraries, live removal,
Home information updates and shelf traversal, server-choice layout, and the
existing profile picker and Plex PIN/QR flows. An on-Cube visual/remote check of
these layouts is still required. These UI changes do not rebuild native playback
libraries or publish an APK/release.

The Plex screenshot sizing pass sets TV sidebar labels to 12 sp (about 24 px
at the Cube's usual 1080p density) and level-2 portrait shelf posters to 120 dp
(about 240 × 360 px). TV grids at level 2 allow 128 dp before rounding columns,
keeping typical grid posters near that reference. Other density levels retain
their earlier sizes for later tuning. Wide and square artwork are unchanged.
All expressive Material loading indicators now use circular spinners, including
PIN sign-in, search, settings and loading overlays. Play/Resume and Versions
share one outer pill clip without a divider at the internal edge. Compile and
49 focused UI tests passed, including both focus states of the button join.

The next TV spacing pass narrows the expanded sidebar to 200 dp, uses 36 dp
rows with 4 dp gaps, and shortens its edge fade to 32 dp. The profile footer
follows the items rather than leaving a large spacer; long lists still scroll.
Focused scrolling is shared across poster/shelf cards, media lists, sidebar
labels and episode views. Both card titles and episode captions scroll after
1.5 seconds, only when needed, and return to static truncated text after focus
leaves. The font-size option no longer gates scrolling. A rendered motion test
checks both shelf text lines, stable card dimensions and stopping on focus loss.

TV root Back now opens a centered exit confirmation over the dimmed app, with
“Are you sure you want to exit Felzy?”, “Yes, Exit” and “No, Keep Watching”.
The exit button starts focused, matching the reference. Back or cancel dismisses
without exiting. The timed double-Back prompt is disarmed when the dialog opens;
the dialog does not expire. Non-TV behavior is unchanged.


## Felzy service configuration

Android beta now uses Felzy's tracker registrations, Discord application,
`api.stephens.cc` OAuth/log/poster/mapping services and `bugs.stephens.cc` crash
reporting. Watch Together keeps Open Watch Party's public relays, matching 0.4.2.
The existing backend supports these requests without a deployment change.
See README.md and PRIVACY.md for configuration and data handling.

Android checks and downloads now use timstephens24/felzy releases. Preparing
beta release packaging, versioning and signing remains separate release work. macOS/tvOS bundle IDs, signing and release pipelines still need a
platform-specific migration before distribution. Internal Kotlin/JNI namespaces
remain unchanged for native compatibility; they are not the installed app ID.


## iOS and iPadOS identity

The `Plezy-iOS` target now installs as `com.timstephens24.felzy.dev` and displays
Felzy Beta. Its own primary Icon Composer document reuses the approved Felzy
artwork. Startup, sign-in and About use Felzy branding. Shared link handling and
Apple external-player callbacks use `felzy://`; services and defaults come from
the same shared configuration as Android. iOS defaults to SIDELOADED, without
upstream StoreKit purchases or alternate icon assets, and links to GitHub Sponsors.
The developer team is intentionally unset for the owner to supply in Xcode.
Native Apple target/framework names remain unchanged. iOS compilation, signing
and device checks have not been run from this Windows checkout. The Android TV
Compose interface and rooted Cube playback path are not SwiftUI/iOS ports.


## TV Home and playback overlay polish

Home aligns the whole focused shelf below its fixed spotlight when changing rows,
so returning to Continue Watching restores its heading and focus-growth space.
Server-media spotlight facts use the detail header's metadata formatter, followed
by the same rating badge renderer. This removes the repeated year and generic
combined rating line; available facts come from the shelf response. Ratings are enriched for the
highlighted title from its details and the configured community sources, after
a short debounce so quick navigation does not fetch every title. Episodes use
their series for the additional ratings.

The TV playback controls no longer paint the dark edge overlay. TV control sizes
are slightly smaller, and Skip Intro uses a shorter pill. A Stop button immediately
left of Play/Pause sends the existing Close command, preserving normal playback
and native FEL teardown. Initial focus stays on Play/Pause. Phone/desktop overlay
shading and transport layouts are unchanged.

Rendered regression checks cover returning up through shelves, remote transport
order, Stop, prompt focus/placement and clear TV overlay pixels. Android compilation
is checked without assembling an APK. On-Cube visual checks remain necessary.


## Home navigation and density follow-up

TV Home now uses one vertical shelf scroll before moving focus, with the poster's
vertical bring-into-view disabled. It consumes top content padding at the target
so the preceding section cannot peek through. Horizontal row scrolling is retained.
The measured Onn library viewport is 792 dp wide. TV portrait targets are now
84/98/118/144/184 dp for levels 1–5. An adaptive grid fits 8/7/6/5/4 columns in
that viewport and shares the remaining width across them, removing the unused
right-hand area. The gap remains 16 dp and portrait frames stay 5:7. On other
viewport widths, column counts and final widths can differ. Home uses the same
nominal target scale with its independent slider. At the largest Home level,
the information header becomes compact so the artwork remains fully visible.
The reported opening crash has not recurred; memory remains an unconfirmed cause.


## Independent Home poster sizing

Settings → Appearance now has a Home Density slider in the Home Screen group
on Compose TV layouts. It uses the corresponding poster targets from Library Density,
but saves `home_density` independently, defaulting to level 2. Library Density
continues to control library grids; Home Density controls Home shelves and their
loading placeholders. Existing library preferences are retained. Non-TV and Apple
native layouts keep their existing sizing controls. Portrait TV artwork retains a
5:7 frame close to the requested 100×140 dp base; source art is cropped to fit,
not distorted. Landscape and square shapes retain their aspect ratios.

Rendered tests verify full-width library rows at all five levels, the Onn column
counts, and all five Home artwork frames,
and verify that changing Library Density leaves Home alone. Settings tests check
that both sliders persist separately and export/import includes the new setting.


## Audio formats and sidebar settings

Video & Audio → Audio → Passthrough Formats allows AC3, E-AC3, TrueHD,
DTS and DTS-HD independently of the master passthrough switch. All are allowed
by default, but every format must still pass the existing route capability
checks. DTS-HD includes the DTS core, so its selection also requires DTS.
Unchecked formats are decoded by mpv.
For an Onn connected to equipment without lossless passthrough, disable TrueHD
and DTS-HD and select only the remaining formats that equipment supports.
Atmos travels in E-AC3/TrueHD and DTS:X in DTS-HD; neither is a separate switch.

Home and Library Density both default to 2. Refresh is in Manage Libraries;
TV visibility switches sit after each row's up/down arrows. Server Tasks is
in Settings → Connections and uses a modal with a Close button. Downloads
follows Search, Settings follows Watch Together, and the TV sidebar's contents
are vertically centered when they fit, with scrolling when needed.


## Compact Android TV settings

The TV settings screen now occupies a 400 dp panel beside the navigation,
with rounded edges, smaller typography and compact rows. Home artwork remains
visible behind the panel. Section menus omit repeated descriptions; individual
settings retain their help and values. Other form factors keep their layouts.
Video Playback is labeled Video & Audio, and Subtitles is a separate entry in
the main settings menu. Manage Libraries uses eye / crossed-out eye buttons
for visibility, after the movement arrows on TV, with Show/Hide action labels.


TV settings rows, including switches, library rows and density sliders, are
transparent at rest and white with focus. Focused sliders invert their labels
and track for contrast. TV item menus and their submenus share the settings
panel's 400 dp width, 16 dp outer margin, rounded black surface, border and
compact typography. Menus keep their existing focus, actions and Back behavior.


Settings choices and editors on TV now occupy the existing settings panel's
bounds with a Back header, rather than opening another panel at the right edge.
Other TV sheets and dialog panels use the compact movie-menu style. The settings
panel has extra clearance from the sidebar focus pill. Home and Library density
controls use a 32 dp slider, a 20 dp thumb and an 8 dp track, with redundant end
labels omitted on TV. These layout changes do not alter the poster-size levels.


Manage Libraries now presents each library as one TV settings row. Selecting it
opens move, visibility and server actions in the same panel instead of putting
several controls alongside the name. Services, its service settings and connection
pages opened from Settings use the same compact panel. Off switches use the
inverse light/dark colors of on switches rather than gray tracks.

Ask for profile on app open applies at cold startup only. Returning from a
screensaver, another app or picture in picture preserves the current profile;
stale content refresh still runs after a long absence. Cold-start profile and
PIN handling are unchanged.


## 1.0 beta polish

The shared marketing version is 1.0.0; the Android install build number is
retained. Back from the TV Settings root returns to Home and its navigation,
removing the settings panel. The profile menu opens at the left in the settings
panel's style. During a profile switch, a full-screen Felzy icon and spinner
cover the app instead of a right-hand busy dialog; PIN prompts remain separate.

Detail pages offer version/quality selection on its own button. Play has no
attached dropdown; Resume's dropdown contains Play from Beginning. TV detail
actions use compact sizing, clear resting fills and white focus highlights.
Regression checks cover start-over playback, independent version focus, closing
Settings on Back and the full-screen loading view. No APK or release was created.


### Branding and service audit

- Android entrypoints are now FelzyActivity/FelzyApplication. Shared startup/sign-in branding uses FelzyBranding.kt; removed the unused upstream logo vector. The icon picker offers only the approved Felzy primary icon, not upstream alternate artwork.
- GitHub funding, issue links, exported settings filenames, Jellyfin download/session labels and diagnostic labels use Felzy. Tracker relay, anime mappings, uploads, Discord, crash reporting and Android updates point to Felzy services. Server compose defaults now use api.stephens.cc and bugs.stephens.cc.
- Apple application identities use com.timstephens24.felzy.dev. Removed upstream macOS Sparkle feed/key; Sparkle stays disabled until Felzy has its own signed feed. Removed the upstream-only Homebrew cask; inherited package publication is restricted to the upstream repository.
- Retained upstream credit/license/dependency URLs, source package namespaces, generated framework/project names, Gradle property names, database/import formats, PIN salt and native/JNI identifiers for compatibility. The inherited website and desktop/tvOS artwork/packaging remain upstream scaffolding, not Felzy release targets; they need their own platform pass before distribution.


### Detail action focus and Android exit

- TV detail actions animate between icon-only at rest and icon plus label on focus; the focused action keeps the white highlight. Choose Version no longer has a grey resting fill. Play/Resume, version, trailer/shuffle, download, watched/watchlist, casting and More participate.
- Confirmed Android Exit gracefully shuts down the session and removes the task, then terminates the process after activity destruction. Playing/loading music instead backgrounds the task. Paused/idle/error sessions fully exit.
- Reopening through the launcher resets navigation to Home and creates fresh UI focus state, collapsing the sidebar and choosing the first Continue Watching card (or the first available shelf). Screensaver wakes do not trigger this launcher reset. Android incoming links use felzy://.
- Verified Android compilation, 46 focused Compose tests (details, Home and sidebar), and 2 music exit policy tests. No APK assembled and no release published. Actual device exit/reopen and animation behavior still need local installation testing.


### Onn library ANR and navigation work

- The supplied November 30 log/bugreport contains three input-dispatch ANRs while the main thread was composing/measuring the library grid. The latest trace was inside BlankCard/BlankLine/Material Text. The report shows an ANR followed by user-requested termination, not a recorded out-of-memory exception; memory pressure may still contribute.
- Replaced each loading caption's Material Text with lightweight reserved geometry. Reduced the scrolling grid's buffer from half a window to a quarter at each end. Kept layer scrolling after regression tests showed that removing it could skip the first row when moving back Up.
- TV poster prefetch is limited to one row, waits briefly for scrolling to settle, and cancels speculative requests during scrolling so visible posters get priority.
- Sidebar expansion now requires deliberate navigation. Selecting a library immediately closes it and transfers focus toward content; temporary focus during loading does not reopen it. Added regression coverage for this transition and one-row TV image prefetch.
- TV banner now spells Felzy with the orange F mark replacing the text F. Primary Android legacy/adaptive and iOS icons use black-backed branding; updated all Android banner densities. New banner master: assets/branding/felzy-tv-banner.png. Transparent foreground masks remain transparent over the black adaptive-icon backing.
- Android compilation and focused grid/sidebar/poster tests pass. No APK/release built. Onn device retest is required to establish whether its ANRs are resolved.


### Direct alphabet jumps and stable detail pills

- Found alphabet navigation animating a potentially library-sized pixel distance over 300 ms, composing/requesting intermediate rows. Replaced it with a direct scrollToItem at the letter's row; newer jumps cancel pending ones. Added 10,000-item tests for skipping intermediate compositions and latest-letter precedence.
- TV Browse opts into its fitted dropdown header from the start instead of composing the full tab row and switching as options load. Other headers retain their existing adaptive behavior. Added a regression test for the options-loading transition.
- Moved detail action width animations into the pill's contents so the outer white background follows the current animated size instead of being clipped at a rectangular animation boundary. Expanding TV icon/download buttons no longer add focus scaling. Added a mid-animation pixel check for the rounded edge.
- Android compilation and focused alphabet/header/grid/detail tests passed. No APK or release built. Device retest of rapid A-to-R jumping remains necessary.


### Onn native FEL test build

Runtime selection preserves Fire TV AV and adds the Onn S905X5M jarvis2 interface.
The existing patched FFmpeg bridge is reused with Onn companion codec, buffer
and timestamp handling. Felzy requests no root. Unavailable interfaces retain
compatibility playback; midstream hardware-error retry remains unfinished.

Onn testing confirmed native Profile 7 FEL pairing and clean teardown,
TrueHD/Atmos output, and DTS-HD bypass with receiver confirmation of DTS:X MSTR.
DTS listening sync remains unconfirmed. See native/fel/README.md for versions
and validation limits. Fire hardware was not retested. Local APK built and
installed; no public release published.


### Startup, navigation and playback settings

- Android startup prepares the database and app session off the UI thread. The
  earlier Onn log measured approximately 3.46 seconds to the first frame and
  6.30 seconds to the main screen. New device timings remain to be measured.
- TV grids stop speculative poster prefetch. New artwork requests wait for one
  second after scrolling settles, and card artwork outside the window does not
  start a request. Already loaded images stay visible during navigation. TV
  shelves use the same settling delay; alphabet selection still uses its
  existing one-second debounce and direct jump.
- Enabling playback info keeps it visible after controls hide. The card has a
  translucent black backing, a wider bottom layout on TV and live Android CPU,
  Java heap and system RAM readings. Existing source, decoder, display, audio,
  color, HDR, buffering and frame-drop readings remain. Unavailable metadata is
  omitted rather than guessed.
- Automatic audio format selection is on by default. It intersects the device's
  bitstream transports with the described HDMI sink's codec support, including
  DTS versus DTS-HD and TrueHD/MAT. Successful probes are remembered by firmware,
  output devices and capabilities; changing connections triggers a fresh probe.
  Turning Automatic off exposes the retained manual format checklist.
- Play Version appears only when multiple versions are known and contains only
  versions. Transcoding remains in playback options. Wi-Fi and Ethernet use
  Original quality and prefer the highest-resolution playable version, then
  bitrate and size. Explicit per-play choices and offline selections remain
  authoritative. Cellular fallback quality and download metering remain separate.

User validation: the Stop button is present, Onn DTS:X audio sync is good, and
Fire Cube native FEL playback still works with the combined Onn/Fire native
build. The subsequent interface/settings changes need device testing.

Validation: 222 shared, 31 Compose and 6 Android network tests passed in the
final build; 39 audio route tests also passed. ARMv7, ARM64 and x86-64 APK
assembly and bundled-license checks passed with the combined native AAR.
ARMv7 and ARM64 test APKs were copied to Downloads, without installation or a
public release. Startup responsiveness, fast navigation and the new overlay
still need testing on actual devices.


### Rolling artwork buffers and release-selection corrections

The Android TV launch window now shows the Felzy mark immediately on black,
followed by a centered pulsing mark and startup status in Compose. It adds no
minimum display time. Library artwork is warmed within six rows before and
after the current viewport, without composing those rows. Missing metadata in
that window is requested as well. Two background artwork requests at most leave
capacity for visible posters; stale requests are cancelled as the window moves.
Visible posters no longer wait for a scrolling-idle timer. Alphabet navigation
retains its one-second debounce and direct jump.

Focused Home shelves warm six additional posters at either horizontal edge.
An unfocused shelf, including the shelf below, loads only its visible cards.
Existing cached posters remain available when focus returns.

Automatic release ranking now prioritizes bitrate (including an estimate from
file size and duration), then frame size and file size. Exact cropped height
cannot demote a 61.5 Mbps remux below a full-height 23.7 Mbps encode. Playback
pins the selected source ID, including on Plex, and details preview the same
choice. Unrestricted Wi-Fi/Ethernet and VPNs use the highest-ranked playable
release; cellular and Wi-Fi marked limited/metered use the smallest. A known
VPN underlying link determines its policy, while an otherwise undescribed VPN
keeps highest quality. This uses OS link capabilities, not a speed test.
Explicit per-play choices and offline selections remain authoritative.

Play Version has no trailing ellipsis and remains version-only. More Options
has its own Quality submenu, including Original and the applicable transcode
presets. A detail page with Play/Resume on its action row no longer duplicates
Play from Beginning in More; Resume's attached menu still offers it.

Focused shared, Compose and Android network tests passed, including the cropped
remux example, exact source selection, limited networks, explicit overrides,
Quality actions, six-row prefetch, and focused versus unfocused Home shelves.
No app APK was assembled or installed for this change.

## Six beta polish and playback fixes (2026-12-01)

Selected TV libraries no longer repeat the library picker in the Browse header.
Resume's Play from Beginning uses an anchored compact popout. Metadata Edit,
Match and their dialogs use the compact settings panel styling.

Playback info identifies Native Profile 7 FEL only after the native compositor
reports opening successfully, names the Onn/Fire interface, and clears that
status on fallback, stop or a new load. Section headings have icons. No extra
native AAR build is required for these changes.

Final Back and Stop exits share an asynchronous close barrier: cover the video,
quiesce FEL while its surface is alive, allow the black cover to draw, then
remove the player. Duplicate exit requests are ignored. Hardware verification
of teardown remains necessary.

Audio discovery normalizes DTS-HD MA/UHD, Dolby MAT and E-AC3 JOC aliases.
Manual HDMI codec choices may override incomplete codec advertisements but
still require a working raw or IEC transport. Automatic mode remains based on
the reported HDMI route. The Homatics -> LG OLED65C3 -> Denon X6500H route
currently reports AC3/E-AC3 but not TrueHD/DTS-HD; no device settings were
changed. Check TV eARC, Pass Through and HDMI Bitstream settings before testing
manual codec selection. Actual lossless passthrough is not yet verified there.

Focused shared, Compose UI and Android audio/FEL tracker tests passed. No APK
was assembled, installed or released for this work.

## TV playback diagnostics and passthrough presentation (2026-12-01)

The user confirmed Cube audio and automatic passthrough work after reboot,
with improved launch and poster loading. No audio transport policy changed in
this follow-up. TV codec selections now use compact independent switch rows,
transparent unfocused surfaces and white focus highlights like Settings.

TV playback info is a translucent three-column dashboard: Video/Processing,
System/Audio, Source metadata/Dolby Vision decoder input. It persists without
the transport controls. Non-TV uses the existing adaptive card. The dashboard
includes display mode, video dimensions/fps, codec/decoder/aspect, actual FEL
pipeline/interface, source video bitrate, position, CPU/heap/RAM, cache/drop/
transfer readings, source audio and output. Missing measurements are omitted.

FFmpeg's AV_LOG_INFO maps to mpv verbose (common/av_log.c), not info. Supported
FEL sessions now subscribe at verbose to receive successful FEL-open messages;
unrelated verbose messages are filtered before app-log/UI publication when
debug logging is off. This fixes legacy-companion FEL status without claiming
that a requested Profile 7 candidate proves the compositor opened.

The optional dvfp_playback_info snapshot supplies original decoder-input RPU
CM version, source PQ, L1 min/max/avg, L6 mastering and CLL/FALL, plus bit depth.
Native state is copied under a mutex, never exposes a live decoder pointer,
is cleared before close, and parses additional RPU metadata only on demand.
An initial sample preserves static metadata before the info panel is opened.
Values describe decoder input, not measured TV output. PQ remains 12-bit code
values; L6 minimum mastering uses 1/10000 nit units. Capability query and
passthrough behavior are unchanged, with no root request or new module ioctl.

For these additional RPU fields, refresh the companion in the existing patched
AAR before assembling the next local APK:

```powershell
.\native\fel\update-companion.ps1
```

The helper preserves its input AAR, compiles only the two ARMv7 companion
libraries using the installed SDK NDK/CMake and existing libdovi.a, then prints
the new AAR path and SHA256 arguments for the usual Gradle build. Override
-InputAar, -Libdovi and -OutputAar for other local layouts. It does not assemble
or install an APK. Existing AARs still show actual FEL through decoder messages
but cannot supply the new RPU fields. The helper was syntax-checked, not run.

Focused shared/Compose/Android tests and ARMv7 C/C++ syntax checks cover the
new paths. The rendered TV dashboard is saved by PlaybackInfoCardTest at
ui-compose/build/reports/playback-info-tv.png. Hardware validation of the
new snapshot remains pending the user's local companion/APK build. No APK,
companion binary, release, or remote push was produced in this follow-up.

## Three-device test follow-up (2026-12-01)

The Cube's installed APK SHA256 matches the local ARMv7 debug output exactly:
0644eadc1a8cd65de9fae5d9e2ae45b6129e6870d2eddf48870e09c4fcdef796.
That file's timestamp is 09:43, before the diagnostic dashboard/checklist
changes. The prior instructions incorrectly named :app instead of the actual
:app-android project. The observed old side panel, joined checkboxes and P7
compatibility label therefore do not validate the new diagnostic source.

Use scripts/build-local-android.ps1 -RefreshCompanion from the repository root.
It targets :app-android:assembleDebug and removes only the old generated ARMv7
APK before beginning, verifies success/output, and prints the new hash. It
builds only when run by the user; it never installs or publishes anything.

Playback diagnostics now start off regardless of the legacy saved setting,
are enabled through the player's option/Info key, remain visible with hidden
controls, and reset on a new engine load ID, another item, or player release.
The obsolete global visibility switch was removed from Settings. Other
preference updates do not override the current file's visibility.

Android 12+ TV resources now explicitly retain both the branded window launch
background and system splash icon. TV theme updates no longer replace that
window with a plain theme colour or register a handheld splash style. Device
startup speed and poster performance still need comparison with the current
APK; this change does not claim a measured speed improvement.

Homatics automatic audio selected ac3,eac3,dts-hd and excluded TrueHD. Current
HDMI policy reports E-AC3/JOC and DTS-HD, with no TrueHD. The user observed
DD+ Surround for TrueHD source tracks and DTS:X MSTR for a DTS-HD source.
Source track metadata is not confirmation of the HDMI receiver's input codec.
The TV/eARC/system-output path remains to be isolated for TrueHD. No audio
policy override or receiver setting was changed remotely. Homatics P7->P8.1
is the compatibility path because its board has no supported native FEL module.

All three installed package hashes were subsequently verified as the same
09:43 APK above. The new per-file visibility and Android 14 TV launch-resource
regression checks passed; focused playback/controls/settings checks cover the
removed global visibility row. No replacement APK was built or installed by
the agent. Onn/Homatics speed comparisons and Homatics TrueHD output remain
hardware follow-ups after installing a genuinely current build.

## Startup, diagnostics cost, seeks and Homatics TrueHD follow-up (2026-12-01)

The user confirmed the current dashboard/native FEL status works on Cube and
Onn. Onn FEL/audio works; Cube playback without diagnostics was in sync, but
showing diagnostics increased drops/desync. FEL time/chapter seeks exposed
transient green/boxed frames. Repeated playback/build cycles degraded Cube
responsiveness until reboot; memory accumulation is not yet demonstrated.

DTS was locked from the saved DTS-HD state for the lifetime of the open
checklist. Formats are now individually editable, and unchecked DTS persists
when DTS-HD is off. mpv's dts-hd transport still includes the DTS core by design.

Android 13+ TV themes request windowSplashScreenBehavior=icon_preferred,
following developer.android.com/develop/ui/views/launch/splash-screen. Cold TV
activities draw a real branded frame before constructing the product, rather
than depending only on the launcher preview/window background. Initialization
continues after that first traversal and restores foreground state if onStart
already ran. No artificial minimum splash delay was introduced. Initial app/
framework initialization before the activity can draw remains platform-owned.

TV diagnostics no longer run a continuous UI frame-clock loop or read /proc
RSS on the main thread. TV UI and Android native stats sample once per second;
file/colour/route properties cache for five seconds (including unsupported
values), live counters/buffer/output format stay live, and Android system RAM
queries run at most once per five seconds. File loads clear property caches.
These reduce diagnostic overhead; device verification of drops/sync is pending.

FEL seeks cover the picture before issuing the command, wait for PlaybackRestart
and a 250ms compositor settling interval, then uncover. Rapid seeks/new loads/
engine changes cancel stale cover callbacks; final teardown keeps its sticky
black cover. Ordinary non-FEL seeks are unchanged. This masks reinitialization
frames, and does not claim a repair to the decoder's transient output itself.
Actual Cube 10-second/chapter seeks still require testing with this APK.

The Homatics user confirmed manual TrueHD produced audible Dolby Atmos on the
receiver. Its current manual route logged truehd among the bitstreams; audio
flinger reported Dolby TrueHD on spdif_b. Automatic mode had excluded it solely
because the HDMI descriptor omitted TrueHD despite an explicit Android direct
TrueHD profile and working 192kHz/8ch IEC bitstream transport. Automatic now
accepts this combination on an active API33+ HDMI TV route. No override is made
without that direct profile/carrier proof, and Fire API28 behavior/DTS gates are
unchanged. Route cache v4 invalidates the old incomplete automatic result.

Focused settings, reader/dashboard, native cache/SPDIF and Android launch tests
passed, including TV no-frame-loop, editable DTS, direct-route TrueHD guards,
first branded frame before construction, and API34 icon preference. No APK or
native companion was built/installed; the existing companion needs no refresh.
Run scripts/build-local-android.ps1 for the next local test APK.
