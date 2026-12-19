# Felzy privacy notice

Last updated December 19, 2026.

This notice covers Felzy clients and the services operated by Tim
Stephens at `api.stephens.cc` and `bugs.stephens.cc`. Felzy is an independent
Plezy fork. Other server operators and third-party services have their own policies.

## Media and account data

Your Plex, Jellyfin or Emby server provides your library and media streams.
Felzy's API and crash server do not proxy your video or audio streams. The app
stores sign-ins, access/refresh tokens, preferences, playback state and caches on
your device. Information may also be stored or synchronized by your media server
or a tracker you explicitly connect. Local storage should not be assumed to be
encrypted or protected from someone with access to a rooted device.

## Casting and Watch Together

Casting can share your media server address, account access token and selected
item with the paired receiver so it can play the media. Confirm the pairing
code and approve account sharing only on devices you trust.

Watch Together uses public OpenWatchParty relays to synchronize a room. The
room shares the title, duration, playback position and playback actions.
Each participant streams the media from their own source.

## Crash reports

Builds with crash reporting enabled send errors to `bugs.stephens.cc`. In builds
that offer a Crash Reporting setting, you can turn it off in Settings.
Reports can include exception messages, stack traces, diagnostic breadcrumbs,
device/OS information, application version and build identifiers. Felzy attempts
to redact sensitive values such as tokens and server URLs; redaction is not a
guarantee that every identifying value or media title is removed. Performance
tracing and automatic session tracking are disabled in the current configuration.

The crash service is configured to retain events for 90 days and raw envelopes
for 24 hours. Operator deletion, capacity limits, processing failures and backups
can affect actual availability and deletion timing. Turning reporting off stops
future reports from the app; it does not delete reports already received.

## Logs you upload

Log viewing is local. Choosing to upload diagnostics sends a redacted log payload
to `api.stephens.cc`, which returns a shareable log ID. Logs may include device
details, playback information, errors and identifying context that redaction
misses. Anyone who knows or guesses a valid log ID can request the uploaded log;
do not treat an ID as an authentication credential. Logs expire after three days,
and storage limits can remove them sooner. Local logs can remain on the device.

## Connected trackers and Discord

Connecting MyAnimeList or AniList uses Felzy's API as an OAuth intermediary. It
temporarily holds authorization-session state and tokens for delivery to the app;
sessions expire after ten minutes or are consumed. Your password is entered at
the provider, not into Felzy's backend. Trakt, Simkl and MDBList device sign-in
talk directly to those providers. Connected trackers may receive titles, watched
progress, ratings, lists and account identifiers according to the features you use.
Disconnecting locally does not necessarily delete data held by the provider.

Discord Rich Presence is currently desktop-only. When enabled in a supported
build it can publish playback titles, progress and artwork to Discord. The API's
poster host stores uploaded images for up to three hours, subject to capacity
limits; their URLs are publicly retrievable. Android/Fire TV does not activate
this desktop integration.

## Network and hosting data

Cloudflare Tunnel provides HTTPS access to these services. Cloudflare and the
server necessarily process connection information such as IP address, request
time and route; server/container logs and provider security logs may retain it.
The API uses source IPs for abuse prevention. This notice does not promise that
all IP addresses or infrastructure logs are deleted on the application-data
retention schedule. Backups, if made, require separate operator retention.

Anime mappings are downloaded from Felzy's API as a public cached file. Refreshing
that cache contacts the upstream dataset release from the server. Android builds
do not check for or install app updates. Opening external links contacts
their owners. These services' own privacy policies apply to those requests.

The optional sponsorship link opens GitHub Sponsors. GitHub and its payment providers handle payment details outside Felzy.

## Choices and contact

Where available, you can turn off crash reporting, skip log uploads, disconnect trackers,
revoke provider authorizations, and clear the app's data or uninstall it. Clearing
the app does not delete provider accounts, media-server data or existing uploads.

For a privacy or deletion request, email **[tim@stephens.cc](mailto:tim@stephens.cc)**.
Include the event/log identifier and details needed to locate the data, but never
send passwords, API secrets or access tokens. Do not post private logs or account
information in public GitHub issues.

This notice describes the current configuration. Material changes to collection,
service operators or retention should be reflected here before release.
