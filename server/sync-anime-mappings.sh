#!/usr/bin/env bash
# Run on Unraid manually, or from an existing scheduler after reviewing data rights.
# Does not build an APK, run a GitHub workflow, or modify media files.
set -euo pipefail
for tool in curl jq gzip sha256sum flock; do command -v "$tool" >/dev/null; done
destination=${1:-/mnt/user/appdata/felzy-api/mappings}
mkdir -p "$destination"
exec 9>"$destination/.sync.lock"
flock -n 9 || { echo 'Another mappings sync is running' >&2; exit 1; }
stage=$(mktemp -d "$destination/.sync.XXXXXX")
cleanup() {
  rm -f -- "$stage/SOURCE.json" "$stage/SHA256SUMS" "$stage/anime-mappings.bin.gz" "$stage/NOTICE.txt"
  rmdir -- "$stage"
}
trap cleanup EXIT
curl -fsSL --proto '=https' --max-filesize 16777216 \
  https://api.github.com/repos/edde746/anime-mappings/releases/latest > "$stage/SOURCE.json"
asset_url() { jq -er --arg name "$1" '.assets[] | select(.name == $name) | .browser_download_url' "$stage/SOURCE.json"; }
for name in anime-mappings.bin.gz SHA256SUMS; do
  curl -fsSL --proto '=https' --max-filesize 16777216 "$(asset_url "$name")" > "$stage/$name"
done
expected=$(awk '$2 == "anime-mappings.bin.gz" { print $1 }' "$stage/SHA256SUMS")
[[ "$expected" =~ ^[a-fA-F0-9]{64}$ ]] || { echo 'Invalid upstream checksum' >&2; exit 1; }
actual=$(sha256sum "$stage/anime-mappings.bin.gz")
[[ "${actual%% *}" == "$expected" ]] || { echo 'Mappings checksum mismatch' >&2; exit 1; }
gzip -t "$stage/anime-mappings.bin.gz"
cat > "$stage/NOTICE.txt" <<'NOTICE'
Felzy caches this file without changing its contents.
Builder and release provenance: https://github.com/edde746/anime-mappings (builder code: MIT).
Data: Fribb/anime-lists and Anime-Lists/anime-lists, by their respective contributors.
Their upstream projects do not currently publish a license; Felzy claims no ownership
or blanket redistribution license for their data. Resolve applicable permissions before redistribution.
The manami table contains information from manami-project/anime-offline-database.
That database and this derivative table are available under ODbL 1.0:
https://opendatacommons.org/licenses/odbl/1-0/
Individual contents are under DbCL 1.0:
https://opendatacommons.org/licenses/dbcl/1-0/
Keep these notices and share adapted manami databases under ODbL.
SOURCE.json contains the upstream release notes, source revisions and asset checksums.
NOTICE
# Same-filesystem renames keep an interrupted download from replacing the live file.
for name in SOURCE.json SHA256SUMS NOTICE.txt anime-mappings.bin.gz; do
  chmod 0644 "$stage/$name"
  mv -f -- "$stage/$name" "$destination/$name"
done
echo "Mappings cached: $expected"
