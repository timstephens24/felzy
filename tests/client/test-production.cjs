const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const read=file=>fs.readFileSync(path.join(__dirname,file),'utf8');
for(const file of ['index.js','web.js','host.web.js','../index.js','tvos/PlexApp.js','tvos/Plex.swift',
  '../android/app/src/main/java/ClientHost.kt','../android/provider/Providers.kt','../android/Clip.java.in']){
  assert.doesNotMatch(read(file),/legacyLayout|Test player controls|BrowseSession|FelzyTrial|FelzySoak|FelzySample|sample\.mp4|atlas\.png|['"]\.\.?\/App['"]/,file);
}
const activityKeys=read('../android/app/src/main/java/MainActivity.kt');
const appleKeys=read('tvos/AppDelegate.swift');
assert.match(appleKeys,/phase == \.began[^]*?modifierFlags[^]*?!editing\(self\)/);
for(const [key,action] of Object.entries({Spacebar:'toggle',LeftArrow:'left',RightArrow:'right',I:'playbackInfo',A:'nextAudio',S:'nextSubtitle',Escape:'back'}))
  assert(appleKeys.includes('case .keyboard'+key+': action = "'+action+'"'));
assert.match(read('tvos/PlexApp.js'),/if\(mobile&&!playing\)return;[^]*?FelzyRemoteSelection[^]*?if\(mobile\)\{\s*send\(key\)/);
assert.match(activityKeys,/KEYCODE_MENU \|\| event.keyCode == KeyEvent.KEYCODE_INFO\) &&\s*lab.hasPlayback\(\) && !touchClient\(\)\) \{\s*if \(event.action == KeyEvent.ACTION_DOWN && event.repeatCount == 0\) emitKey\("playbackInfo"\)/);
assert.ok(activityKeys.includes("event.keyCode == KeyEvent.KEYCODE_CHANNEL_UP && lab.hasRecordedVideo()"));
assert.ok(read('../android/app/src/main/java/ClientHost.kt').includes("!it.music && !it.isLiveStream()"));
const clip=read('../android/Clip.java.in');
assert.ok(clip.includes('private static final boolean FIRE_CUBE = "AFTGAZL".equals(android.os.Build.MODEL);'));
const matGate=clip.slice(clip.indexOf("useMatFrames ="),clip.indexOf(";",clip.indexOf("useMatFrames ="))).replace(/\s+/g," ");
assert.equal(matGate, 'useMatFrames = !live && plane && !mutedTrial && input != null && !input.getMusic() && (FIRE_CUBE || ("SEI804HM".equals(android.os.Build.PRODUCT) && "Homatics".equalsIgnoreCase(android.os.Build.BRAND)) || ("jarvis2".equals(android.os.Build.PRODUCT) && "onn".equalsIgnoreCase(android.os.Build.BRAND)))');
assert.match(clip,/if \(useMatFrames && bitstream.contains\("truehd"\)\) \{\s*config.setOption\("audiotrack-audio-priority", "yes"\);\s*config.setOption\("audiotrack-mat-frames", "yes"\);/);
assert.match(clip,/if \(useMatFrames && startMs > 0 && state == 1 &&\s*"spdif-truehd".equals\(player.getString\("audio-out-params\/format"\)\)\) \{\s*player.command\("seek", "0", "relative\+exact"\);/);
assert.match(clip,/smoothTrueHdClock = !live && plane && !mutedTrial && input != null && !input.getMusic\(\)\s*&& NativeFelControl.INSTANCE.getBackend\(\) == NativeFelBackend.ONN_DVFEL/);
assert.ok(clip.includes('"spdif-truehd".equals(format) && "mediacodec".equals(player.getString("current-vo"))'));
assert.ok(clip.includes('player.setProperty("autosync", smooth ? "30" : "0")'));
for(const flag of ['matchRate','matchResolution'])assert.ok(clip.includes(flag+' = input != null && !input.getMusic()'));
assert.ok(clip.includes("modeHold && (FIRE_CUBE || useMatFrames) && input.getOutputWidth()>0"));
assert.ok(!clip.includes('config.setOption("audio-stream-silence"'));
assert.match(clip,/paused != wasPaused && !touchClient\(host\)[^]*?generation == token && view != null\) view.setKeepScreenOn\(!paused\)/);
const tvActivity = read('../android/app/src/main/java/MainActivity.kt');
assert.match(tvActivity,/if \(!touchClient\(\)\) \{\s*registerReceiver\(tvSleep, android.content.IntentFilter\(android.content.Intent.ACTION_SCREEN_OFF\)\)/);
assert.ok(tvActivity.includes('intent.action == android.content.Intent.ACTION_SCREEN_OFF) lab.endPlayer()'));
assert.ok(tvActivity.includes('unregisterReceiver(tvSleep)'));
assert.match(clip,/else if \(!bitstream\.isEmpty\(\)\) \{\s*config\.setOption\("audio-spdif",bitstream\);(?:\s*\/\/[^\n]*)*\s*if \(FIRE_CUBE && !live && input != null && !input\.getMusic\(\)\)\s*config\.setOption\("audiotrack-stream-silence-limit", "0"\);/);
assert.ok(clip.includes('modeHold = tv && !input.getMusic()'));
assert.ok(read('tvos/Plex.swift').includes('guard songRow == nil,let window'));
assert.doesNotMatch(read('../android/provider/Providers.kt'),/AlertDialog\.Builder/);
assert.doesNotMatch(read('Home.js'),/expandShelf:|homeLimits:/);
assert.match(read('index.js'),/from '\.\/PlexApp'/);
assert.doesNotMatch(read('host.cjs'),/['"]App.js|generated\/(atlas|sample)/);
assert.match(read('../android/app/src/main/java/MainActivity.kt'),/intent\.replaceExtras\(null/);
for(const file of ['../build.sh','../android/settings.gradle','tvos/stage.sh','tvos/mac.sh','tvos/Remote.m']){
  assert.doesNotMatch(read(file),/FELZY_LAB|\bsdl\d*|portablesdl/i,file);
}
assert.doesNotMatch(read('live.cjs'),/signin\.html|signin\.js|FelzyTrial|pendingLogin/);
// Apple selects the product at runtime from the signed app's display name.
const library=read('tvos/Library.swift'), plex=read('tvos/Plex.swift');
assert.match(library,/static let plexProduct = \(Bundle\.main\.object\(forInfoDictionaryKey:"CFBundleDisplayName"\) as\? String\)\s*\?\? "Felzy"/);
assert.ok(library.includes('MediaBrowser Client=\\"\\(Self.escape(Self.plexProduct))\\"'));
for(const source of [library,plex]){
  assert.ok(source.includes('"X-Plex-Product":Library.plexProduct'));
  assert.doesNotMatch(source,/"X-Plex-Product"\s*:\s*"Felzy/);
}
assert.ok(plex.includes('X-Plex-Product=\\(Library.escape(Library.plexProduct))&'));
assert.doesNotMatch(plex,/X-Plex-Product=Felzy/);
assert.match(read('account.html'),/<title>Felzy(?: Beta)? · Accounts<\/title>/);
if(process.argv.includes('--built')){
  for(const file of ['desktop.js','account.js','app.js'])
    assert.doesNotMatch(read('build/web/'+file),/Test player controls|Offline demo|sample\.mp4|atlas\.png/,file);
}
console.log('PASS retired screen exclusions');
if(process.platform==='win32'){
  const cp=require('node:child_process');
  const {PassThrough}=require('node:stream');
  const {EventEmitter}=require('node:events');
  const wait=require('node:timers/promises').setTimeout;
  let starts=0,latest;
  const spawn=cp.spawn;
  cp.spawn=()=>{
    starts++;
    const child=Object.assign(new EventEmitter(),{stdin:new PassThrough(),stdout:new PassThrough(),kill(){}});
    latest=child;
    child.stdin.on('finish',()=>child.emit('exit'));
    return child;
  };
  const {listen}=require('./receiver.cjs');
  cp.spawn=spawn;
  let saved='W10=';
  const store={read:()=>saved,write:value=>{saved=value;}};
  let allowCasting=true;
  const open=()=>listen(null,null,null,()=>({allowCasting}),null,'test-'+process.pid,store);
  (async()=>{
    const first=open(),second=open();
    try{
      await wait(200);
      assert.equal(starts,1);
      const original=latest;
      assert.equal(original.stdin.read().toString(),'test-'+process.pid+'\nW10=\n');
      original.stdout.write('{"event":"pairings","value":"invalid input"}\n');
      assert.equal(saved,'W10=');
      original.stdout.write('{"event":"pairings","value":"W3tdXQ=="}\n');
      assert.equal(saved,'W3tdXQ==');
      first.reset();
      second.reset();
      await wait(200);
      assert.equal(starts,2);
      assert.equal(latest.stdin.read().toString(),'test-'+process.pid+'\nW3tdXQ==\n');
      original.stdout.write('{"event":"pairings","value":"W10="}\n');
      assert.equal(saved,'W3tdXQ==','closed child must not overwrite current pairings');
    }finally{first.close();second.close();}
    const next=open();
    try{await wait(200);assert.equal(starts,3);}finally{next.close();}
    allowCasting=false;
    const disabled=open();
    try{
      await wait(200);assert.equal(starts,3);
      allowCasting=true;disabled.reset();
      await wait(200);assert.equal(starts,4);
    }finally{disabled.close();}
    console.log('PASS one receiver per desktop identity, reset and reacquisition');
  })().catch(error=>{console.error(error);process.exitCode=1;});
}
