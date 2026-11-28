# Self-hosting anime mappings

Felzy reads `https://api.stephens.cc/mappings/anime-mappings.bin.gz`. Its API
serves a cached file from `/data/mappings`; devices do not fetch the upstream
GitHub release themselves. The existing Docker volume maps that directory to
`/mnt/user/appdata/felzy-api/mappings` on Unraid.

The cache is a mirror, not an independent dataset builder. Refreshing still
downloads edde746's packed release; its data comes from Fribb, Anime-Lists and
manami. Provenance and data notices are retained beside the cached file in
`NOTICE.txt` and `SOURCE.json`. The builder's MIT
license does not license all of the data. Fribb and Anime-Lists have no published
license identified in the upstream release documentation; this setup does not
resolve that permission question. Verify applicable rights before public redistribution.

## Install or refresh on Unraid

After updating the source checkout, rebuild only the API container:

```sh
cd /mnt/user/appdata/felzy-source/server
git pull --ff-only
docker compose --env-file .env.unraid -f compose.unraid.yml up -d --build
bash sync-anime-mappings.sh
curl -I https://api.stephens.cc/mappings/anime-mappings.bin.gz
```

This builds a server image, not an APK. `curl`, `jq`, `gzip`, `sha256sum` and
`flock` must be installed. The script verifies the published SHA-256 and gzip
integrity before replacing the live file. A failed download leaves the previous
copy in place. It records the upstream release metadata and source notices beside
the data, available at `/mappings/SOURCE.json` and `/mappings/NOTICE.txt`.

Refreshing is manual. If desired, add the script to your existing Unraid scheduler
once per day; no recurring job is installed by this repository. The backend sends
ETag/Last-Modified headers so the app can make conditional requests. Keep the
cached file, notices and provenance together when copying the data elsewhere.
