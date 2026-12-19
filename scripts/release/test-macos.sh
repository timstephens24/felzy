#!/bin/bash
# Exercise the packaged bridge through Electron's Node mode. No Keychain or GUI.
set -euo pipefail
app=${1:?path to the packaged app}
export PLAYER=${2:?absolute path to mpv}
test -x "$PLAYER"
PAYLOAD=$(cd "$app/Contents/Resources/app" && pwd)
export PAYLOAD
"$PAYLOAD/player/FelzyDisplay" --test
tmp=$(mktemp -d)
trap 'rm -f "$tmp/player" "$tmp/sample.mp4"; rmdir "$tmp"' EXIT
export FELZY_MPV="$tmp/player"
cat > "$FELZY_MPV" <<'EOF'
#!/bin/bash
exec "$PLAYER" "$@" --vo=null --ao=null --hwdec=videotoolbox-copy
EOF
chmod 700 "$FELZY_MPV"
export CLIP="$tmp/sample.mp4"
ffmpeg -loglevel error -f lavfi -i testsrc2=size=1280x720:rate=24 -f lavfi -i anullsrc \
  -t 8 -c:v libx264 -c:a aac "$CLIP"
test "$(plutil -extract CFBundleExecutable raw "$app/Contents/Info.plist")" = "Felzy Beta"
ELECTRON_RUN_AS_NODE=1 "$app/Contents/MacOS/Felzy Beta" - <<'EOF'
const assert=require('node:assert/strict');
const {controller}=require(process.env.PAYLOAD+'/native.cjs');
const c=controller(()=>({isFullScreen:()=>false}),null);
const cmd=(op,value)=>c.command({id:1,op,value});
async function until(predicate){
  for(let i=0;i<100;i++){
    const s=await cmd('status');
    if(predicate(s))return s;
    assert(!['ended','failed','closed'].includes(s.status),s.status);
    await new Promise(resolve=>setTimeout(resolve,150));
  }
  throw Error('mpv timed out');
}
(async()=>{
  const art=c.authorizeFile(process.env.CLIP);
  await c.command({id:1,op:'start',item:{art,offline:true}},null,null,null,
    {displayDefaults:true,matchRate:false,matchResolution:false});
  const s=await until(s=>s.position>0.5);
  console.log(s.hw,s.vo,s.duration);
  assert.equal(s.vo,'null');
  await cmd('pause',1);
  await until(s=>s.paused);
  await cmd('jump',5);
  await until(s=>s.position>=4.9 && s.paused);
  await cmd('pause',0);
  await until(s=>!s.paused && s.position>5.5);
  await until(s=>s.status==='ended');
  console.log('Offscreen pause, seek, resume and EOF passed');
})().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>c.close());
EOF
