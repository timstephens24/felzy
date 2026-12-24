const assert=require('node:assert/strict');
let manifest,stops=0;
const {serverTracks,selectedSidecar}=require('./library.cjs');
const {orderedEpisodes}=require('./library.cjs');
const special={parentIndex:0,index:2,originallyAvailableAt:'2020-02-02'};
const regular={ParentIndexNumber:1,IndexNumber:1,PremiereDate:'2020-01-01'};
const finalEpisode={ParentIndexNumber:2,IndexNumber:2,PremiereDate:'2020-04-01'};
const leaves=[special,regular,finalEpisode];
assert.deepEqual(orderedEpisodes(leaves,'Specials last'),[regular,finalEpisode,special]);
assert.deepEqual(orderedEpisodes(leaves,'Air date'),[regular,special,finalEpisode]);
assert.deepEqual(orderedEpisodes(leaves,'Server order'),[special,regular,finalEpisode]);
assert.deepEqual(orderedEpisodes(leaves,'Air date',false),[regular,finalEpisode]);
const sub={streamType:3,key:'/library/streams/42',selected:true,codec:'ass'};
assert.equal(selectedSidecar([sub]).path,'/library/streams/42.ass?encoding=utf-8');
assert.equal(selectedSidecar([{...sub,selected:false}]),null);
assert.equal(selectedSidecar([{...sub,key:'https://example.com/track'}]),null);
const plexTracks={Media:[{id:1},{id:2,Part:[{Stream:[
  {streamType:2},{streamType:2,selected:true},{streamType:3,key:'/sub'}, {streamType:3},{streamType:3,selected:1}]}]}]};
assert.deepEqual(serverTracks(true,plexTracks,'2'),[2,2]);
assert.deepEqual(serverTracks(true,plexTracks,'1'),[0,0]);
const jelly={MediaSources:[{DefaultSubtitleStreamIndex:-1,DefaultAudioStreamIndex:5,MediaStreams:[
  {Type:'Audio',Index:2},{Type:'Audio',Index:5},{Type:'Subtitle',Index:7,IsDefault:true}]}]};
assert.deepEqual(serverTracks(false,jelly),[2,0]);
jelly.MediaSources[0].DefaultSubtitleStreamIndex=7;
assert.deepEqual(serverTracks(false,jelly),[2,1]);
require('./accounts.cjs').request=async (_,path)=>{
  assert(!path.includes('secret'));
  if(path==='/library/metadata/7')return Response.json({});
  if(path.includes('/decision?')){
    assert.equal(new URLSearchParams(path.split('?')[1]).get('maxVideoBitrate'),'8000');
    return new Response('');
  }
  if(path.includes('/stop?')){stops++;return new Response('');}
  if(path.includes('/start.m3u8?'))return new Response(manifest);
  assert.equal(path,'/video/:/transcode/universal/session/test.ts');
  return new Response('video');
};
const {settings,config,playbackWindow}=require('./native.cjs');
{
  const displays=[{id:'2',label:'Second'}];
  const prefs=settings({playbackMonitor:'2',playbackFullscreen:true},displays);
  assert.equal(settings(prefs,[]).playbackMonitor,'current');
  const start={x:40,y:30,width:900,height:600};
  let rect=start,full=false;
  const win={getBounds:()=>rect,isMaximized:()=>false,isFullScreen:()=>full,isDestroyed:()=>false,
    setBounds:r=>{rect=r;},setFullScreen:v=>{full=v;},getNormalBounds:()=>start};
  const screen={getDisplayMatching:()=>({id:1}),getAllDisplays:()=>[{id:1},
    {id:2,workArea:{x:-1200,y:0,width:1200,height:800}}]};
  const restore=playbackWindow(win,screen,prefs);
  assert.equal(full,true);
  assert.deepEqual(rect,{x:-1050,y:100,width:900,height:600});
  restore();
  assert.equal(full,false);
  assert.deepEqual(rect,start);
  full=true;
  playbackWindow(win,screen,{closeFullscreen:true})();
  assert.equal(full,false);
}
const {transcode}=require('./vod.cjs');
// Local fake process and socket only. Never advertise a test title.
{
  const {EventEmitter}=require('node:events'),{PassThrough}=require('node:stream');
  const proc=Object.assign(new EventEmitter(),{stdin:new PassThrough(),stdout:new PassThrough(),kill(){this.stopped=true;}});
  const sent=[];
  const link=Object.assign(new EventEmitter(),{setTimeout(){},write(frame){sent.push(frame);},end(frame){sent.push(frame);},unref(){}});
  const activity=require('./services.cjs').presence('Fixture',()=>link,()=>proc);
  proc.stdout.write('{"v":1,"client_id":"test"}\n');
  link.emit('connect');
  assert.equal(sent[0].readUInt32LE(),0);
  activity.sample({status:'playing',position:10,duration:600});
  assert.equal(JSON.parse(proc.stdin.read()).title,'Fixture');
  proc.stdout.write('{"cmd":"SET_ACTIVITY"}\n');
  assert.equal(sent.length,1);
  const ready=Buffer.from('{"evt":"READY","cmd":"DISPATCH"}');
  const header=Buffer.alloc(8);header.writeUInt32LE(1);header.writeUInt32LE(ready.length,4);
  link.emit('data',header);link.emit('data',ready);
  assert.equal(sent[1].readUInt32LE(),1);
  activity.sample({status:'playing',paused:true});
  assert.equal(JSON.parse(proc.stdin.read()).playing,false);
  activity.close();
  assert.equal(JSON.parse(sent[2].subarray(8)).args.activity,null);
  assert(proc.stopped);
}
{
  const win=new (require('node:events').EventEmitter)();
  const original={x:10,y:20,width:900,height:600};
  Object.assign(win,{bounds:original,isDestroyed:()=>false,isMinimized:()=>false,isFullScreen:()=>false,
    isMaximized:()=>false,isVisible:()=>true,isAlwaysOnTop:()=>false,getBounds:()=>win.bounds,
    getMinimumSize:()=>[600,520],setMinimumSize:(...args)=>win.minimum=args,setAlwaysOnTop:b=>win.pin=b,setBounds:r=>win.bounds=r});
  const floating=require('./native.cjs').floatingPlayback(win,{getDisplayMatching:()=>({workArea:original})});
  win.emit('blur');assert.equal(win.bounds,original);
  floating.sample({status:'playing'});win.emit('blur');
  assert.equal(win.bounds.width,400);assert(win.pin);
  win.emit('focus');assert.deepEqual(win.minimum,[600,520]);assert(!win.pin);
  win.emit('blur');floating.close();assert.equal(win.bounds,original);
  assert.equal(win.listenerCount('blur'),0);
}
const item={art:'7',resume:90,picks:[1,2]};
const build=(p={},live=false)=>config(settings(p,[],'linux'),item,live,false);
{
  const {windowsDisplayOptions}=require('./native.cjs');
  const {settingsPages}=require('./preferences.js');
  const screens=[{id:'left',scaleFactor:1},{id:'primary',scaleFactor:1.5},{id:'right',scaleFactor:1}];
  let displays=screens,full=true;
  const launch=p=>windowsDisplayOptions(config(settings(p,displays,'win32'),item,false,false),
    {isFullScreen:()=>full},{getAllDisplays:()=>displays});
  const off={size:false,rate:false,range:false};
  const optIn={windowsMatchResolution:true,windowsMatchRate:true,windowsMatchRange:true};
  for(const p of [{},{displayDefaults:true,matchResolution:true,matchRate:true,matchRange:true},
    {match_content_resolution:true,match_refresh_rate:true,match_dynamic_range:true},
    {windowsMatchResolution:1,windowsMatchRate:'true',windowsMatchRange:1}])assert.deepEqual(launch(p),off);
  const keys=()=>settingsPages('web',true,[],displays,false,false,false,'Windows')['Video output'].filter(Boolean).map(r=>r.key);
  assert(!keys().includes('windowsMatchResolution'));
  assert(keys().includes('windowsMatchRate')&&keys().includes('windowsMatchRange'));
  assert(keys().includes('windowsSwitchDelay')&&!keys().includes('switchDelay'));
  const delay=values=>config(settings(values,displays,'win32'),item,false,false).delay;
  assert.equal(delay(optIn),5);
  assert.equal(delay({...optIn,switchDelay:0}),5);
  assert.equal(delay({...optIn,switchDelay:3}),3);
  assert.equal(delay({...optIn,windowsSwitchDelay:0}),0);
  assert.equal(delay({...optIn,windowsSwitchDelay:'0'}),5);
  assert.equal(delay({...optIn,windowsSwitchDelay:2}),2);
  assert.equal(delay({...optIn,windowsSwitchDelay:4}),5);
  assert.equal(build({windowsSwitchDelay:2}).delay,0);
  assert.deepEqual(launch(optIn),{size:false,rate:true,range:true});
  assert.deepEqual(launch({...optIn,hdr:false}),{size:false,rate:true,range:false});
  full=false;
  assert.deepEqual(launch(optIn),off);
  displays=[screens[1]];
  assert(keys().includes('windowsMatchResolution'));
  assert.deepEqual(launch(optIn),off);
  full=true;
  assert.deepEqual(launch(optIn),{size:true,rate:true,range:true});
  const init=config(settings(optIn,displays,'win32'),item,false,false);
  assert(!windowsDisplayOptions(init,{isFullScreen:()=>true},{getAllDisplays:()=>screens}).size);
  displays=[];
  assert.deepEqual(launch(optIn),off);
}
assert.equal(build({audio_output_device:'alsa/hw:1,0'}).options['audio-device'],'alsa/hw:1,0');
assert.equal(build({audio_output_device:'alsa/hw:1,0',audioDevice:''}).options['audio-device'],undefined);
assert.equal(build({audioDevice:'wasapi/{1234}'}).options['audio-device'],'wasapi/{1234}');
assert.equal(build({audioDevice:'alsa/test\nfoo'}).options['audio-device'],undefined);
assert.equal(build({switchDelay:3}).delay,3);
assert.equal(build({channels:'Stereo',centerBoost:3}).options['audio-swresample-o'],'center_mix_level=1.0000');
assert.deepEqual(build({channels:'Stereo'}).formats,[]);
assert.equal(build({channels:'Auto',centerBoost:6}).options['audio-swresample-o'],undefined);
const auto=build({ac3:false});
assert.deepEqual(auto.formats,['ac3','eac3','truehd','dts','dts-hd']);
assert.equal(auto.rate,true);
assert.equal(auto.size,true);
assert.equal(build({displayDefaults:true,matchRate:false}).rate,false);
assert.equal(build({displayDefaults:true,matchResolution:false}).size,false);
const options=build({mpvConfig:'deband=yes\nscript=bad\nvo=null\ncontrast=4'}).options;
assert.equal(options.deband,'yes');
assert.equal(options.contrast,'4');
assert.equal(options.vo,'gpu-next');
assert.equal(options.script,undefined);
assert.deepEqual(build({loudness:true}).formats,[]);
assert.match(build({loudness:true}).options.af,/loudnorm/);
assert.equal(build({maxVolume:150,volume:175}).options.volume,'150');
assert.equal(build({deinterlaceMode:'Film'}).options.deinterlace,'ivtc');
assert.equal(build({deinterlaceMode:'Film'},true).options.deinterlace,'auto');
assert.equal(auto.options.hwdec,'d3d11va,d3d11va-copy');
assert.equal(auto.options['target-colorspace-hint'],'auto');
assert.equal(auto.options.sid,'2');
assert.equal(auto.options.start,'90');
assert.equal(build({},true).options.start,undefined);
assert.equal(settings({dvProcessing:'invalid'}).dvProcessing,'Auto');
assert.equal(build({dvProcessing:'HDR fallback'}).options.vf,'format:dolbyvision=no');
assert.equal(build({hardware:false}).options.hwdec,'no');
assert.deepEqual(build({autoFormats:false,ac3:false}).formats,auto.formats.slice(1));
for(const p of [{passthrough:false},{speed:1.5},{normalize:true}])assert.deepEqual(build(p).formats,[]);
(async()=>{
  const session=await transcode({base:'https://media.example.org',service:'Plex',device:'test'},item,settings());
  const res={setHeader(){},end(data){this.data=String(data)}};
  manifest='#EXTM3U\n/video/:/transcode/universal/session/test.ts?X-Plex-Token=secret';
  await session.relay('/vod/0',res);
  assert.equal(res.data,'#EXTM3U\n/vod/1');
  await session.relay('/vod/1',res);
  assert.equal(res.data,'video');
  manifest='#EXTM3U\nhttps://elsewhere.example.org/segment.ts';
  await assert.rejects(session.relay('/vod/0',res),/Unexpected/);
  await session.stop();await session.stop();
  assert.equal(stops,1);
  await assert.rejects(session.relay('/vod/1',res),/Expired/);
  console.log('Native playback settings and relay passed');
})().catch(e=>{console.error(e);process.exitCode=1});
