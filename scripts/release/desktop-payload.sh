#!/usr/bin/env bash
# Run after scripts/client/stage.py, the cast/runtime export and web.cjs.
set -euo pipefail
cd "$(dirname "$0")/../.."
src=build/client/portable
generated=${FELZY_GENERATED:-build/client/android/generated}
app=${1:?new payload directory required}
mkdir "$app"
mkdir "$app"/{web,player,cast}
printf '%s\n' '{"name":"felzy-home","productName":"Felzy Beta","version":"1.0.0-beta.8","buildNumber":1,"main":"desktop.cjs"}' > "$app/package.json"
cp apps/desktop/{desktop,profile-link,profile-host,services,downloads,accounts,library,dvr,native,vod,live,cast,receiver}.cjs apps/desktop/account.html "$src"/{preferences.js,serverAddress.js,hls-license.txt,openwatchparty-license.txt,react-license.txt} "$app/"
cp apps/desktop/unix-mpv.cjs "$app/"
cp assets/branding/felzy.ico "$app/icon.ico"
cp assets/branding/felzy-beta-app-icon.png "$app/icon.png"
cp "$src"/build/web/{index.html,account.js,felzy-mark.png,shade.png} "$app/web/"
cp "$src/build/web/desktop.js" "$app/web/app.js"
cp -R android/mpv/src/main/assets/shaders "$app/player/"
cp "$generated"/cast/*.jar "$app/cast/"
test -s "$app/cast/shared-jvm.jar"
java -cp "$generated/runtime/*" "$src/ExportAmbient.java" "$app/player/shaders/ambient.glsl"
cp -R LICENSE licenses "$app/"
find "$app" -type f -exec chmod 644 {} +
