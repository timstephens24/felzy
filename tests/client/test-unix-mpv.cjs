const assert=require('node:assert/strict');
const {test}=require('node:test');
const path=require('node:path');
const {booleanHint,options,tracks}=require('./unix-mpv.cjs');
test('Linux skips automatic color hints only for flag-only mpv',()=>{
  const key='target-colorspace-hint';
  const init={options:{hwdec:'no',[key]:'auto'},formats:[]};
  assert.equal(booleanHint(' --target-colorspace-hint  Flag (default: no)'),true);
  assert.equal(booleanHint(' --target-colorspace-hint Choices: auto no yes'),false);
  assert.equal(options(init,false,false,true)[key],undefined);
  assert.equal(options(init,false,false,false)[key],'auto');
  assert.equal(options(init,true,false,true)[key],'auto');
  init.options[key]='no';
  assert.equal(options(init,false,false,true)[key],'no');
});
const {controller,config,settings}=require('./native.cjs');
test('embedded video holds display power only while playing and releases it on every terminal path',()=>{
  const {keepDisplayAwake}=require('./unix-mpv.cjs');
  for(const end of ['close','error','ended','failed']){
    const child=new (require('node:events').EventEmitter)(),events=[];
    let id=0;
    keepDisplayAwake(child,{start(kind){events.push(kind);return id++;},stop(id){events.push(id);}});
    const sample=(status,paused=false)=>child.emit('sample',{status,paused});
    sample('loading');sample('playing',true);
    assert.deepEqual(events,[]);
    sample('playing');sample('playing');sample('playing',true);sample('playing',true);
    assert.deepEqual(events,['prevent-display-sleep',0]);
    sample('playing');
    if(end==='error'||end==='close')child.emit(end);
    else sample(end);
    child.emit('close');
    sample('playing');
    assert.deepEqual(events,['prevent-display-sleep',0,'prevent-display-sleep',1]);
  }
});
function drm({cards=['card1'],vendor='0x8086',device='0x46d4',profile=true}={}){
  return {
    readdirSync:()=>[...cards,'renderD128','card1-HDMI-A-1','version'],
    readFileSync:file=>({vendor,device})[path.basename(file)]+'\n',
    existsSync:file=>profile&&file===path.join(__dirname,'linux-uhd.conf')
  };
}
test('Linux single GPU defaults adapt only UHD PQ rendering without overriding the player',()=>{
  const init=config(settings({},[],'linux'),{},false,false);
  const original={...init.options};
  for(const surface of [{wayland:true},{surface:42}]){
    const input={...init,...surface};
    const out=options(input,false,false,false,drm());
    assert.equal(out.include,path.join(__dirname,'linux-uhd.conf'));
    const {include,...rest}=out;
    assert.deepEqual(rest,options(input,false,false,false,drm({cards:[]})));
    assert(require('node:fs').existsSync(include));
  }
  assert.deepEqual(init.options,original);
  for(const sys of [drm({cards:[]}),drm({cards:['card0','card1']}),drm({vendor:'0x1002'}),
      drm({device:'0x0000'}),drm({profile:false}),{readdirSync(){throw Error('unavailable')}}]){
    assert.equal(options(init,false,false,false,sys).include,undefined);
  }
  assert.equal(options(init,true,false,false,drm()).include,undefined);
  assert.equal(options(init,false,true,false,drm()).include,undefined);
});
test('mpv applies the chroma and peak profile to UHD PQ alone',
  {skip:process.platform!=='linux'||!process.env.FELZY_TEST_MEDIA},()=>{
    const {spawnSync}=require('node:child_process');
    const profile=path.join(__dirname,'linux-uhd.conf');
    // A UHD encode can be slightly cropped on both axes.
    for(const [width,transfer,active] of [[3840,'smpte2084',true],[3836,'smpte2084',true],
        [2560,'smpte2084',false],[1920,'smpte2084',false],[3840,'bt709',false]]){
      // Tiny synthetic frames drive the actual auto-profile engine without a display.
      const probe=spawnSync('mpv',['--no-config','--load-scripts=no','--include='+profile,
        '--vo=null','--ao=null','--frames=12','--cscale=bicubic','--hdr-compute-peak=auto',
        '--term-status-msg=filters=${options/cscale}/${options/hdr-compute-peak}',
        'av://lavfi:color=s='+width+'x64:d=1,setparams=color_trc='+transfer],{encoding:'utf8',timeout:8000});
      const report=probe.stdout+probe.stderr;
      assert.equal(probe.status,0,report);
      assert.match(report,active?/filters=bilinear\/no/:/filters=bicubic\/auto/,report);
      if(!active)assert.doesNotMatch(report,/filters=bilinear/);
    }
  });
test('Linux UHD profile respects manual scaler, chroma and peak settings and skips music',()=>{
  for(const saved of [{scaler:'Lanczos'},{mpvConfig:'cscale=bicubic'},{linuxHdrPeak:'Off'},{}]){
    const init=config(settings(saved,[],'linux'),{},false,false,!Object.keys(saved).length);
    assert.deepEqual(options(init,false,false,false,drm()),options(init,false,false,false,drm({cards:[]})));
  }
});
const {setTimeout:wait}=require('node:timers/promises');
test('native output follows platform, user settings and transport constraints',()=>{
  const init=config(settings({hardware:true,directSurface:true}),{},false,false);
  init.options['http-header-fields']='private';
  init.options['sub-files-append']='private';
  init.formats=['ac3','dts'];
  for(const apple of [true,false]){
    const o=options(init,apple,false);
    assert(!JSON.stringify(o).match(/private|d3d11/i));
    assert.equal(o.hwdec,apple?'videotoolbox,videotoolbox-copy':'auto-safe');
    assert.equal(o['audio-spdif'],'ac3,dts');
    assert.equal(o.vo,'gpu-next');
  }
  assert.equal(options(init,false,true).vo,'x11');
  init.options.hwdec='no';
  assert.equal(options(init,true,false).hwdec,'no');
  assert.deepEqual(tracks([{type:'sub',title:'https://private/',id:1,codec:'ass'}],'sub'),[{id:1,name:'ass',selected:false}]);
});
test('embedded video leaves controls, screen and fullscreen to Electron',()=>{
  const init={...config(settings({hardware:true}),{},false,false),fullscreen:true,screen:2};
  const linux=options({...init,surface:0x1234},false,false);
  assert.equal(linux.wid,'4660');
  assert.equal(linux['gpu-context'],'x11egl');
  assert.equal(options({...init,surface:7},false,true).vo,'x11');
  const mac=options({...init,surface:Buffer.alloc(8)},true,false);
  assert.equal(mac.vo,'libmpv');
  assert.equal(mac.wid,undefined);
  for(const o of [linux,mac]){
    assert.equal(o.screen,undefined);
    assert.equal(o.fullscreen,undefined);
    assert.equal(o.osc,'no');
    assert.equal(o['input-default-bindings'],'no');
  }
});
test('native Wayland starts its own video window in the requested fullscreen state',
  {skip:process.platform!=='linux'},async t=>{
  const unix=require('./unix-mpv.cjs');
  t.mock.method(unix,'nativeWayland',()=>true);
  const intercepted=new Error('launch intercepted');
  let launch;
  t.mock.method(unix,'launch',init=>{
    launch=options(init,false,false);
    throw intercepted;
  });
  const display={id:1,label:'Monitor'};
  const screen={getPrimaryDisplay:()=>display,getAllDisplays:()=>[display],getDisplayMatching:()=>display};
  for(const [requested,alreadyFull,expected] of [[true,false,'yes'],[false,true,'yes'],[false,false,undefined]]){
    // Electron may still be entering fullscreen when the player starts.
    const win={isFullScreen:()=>alreadyFull,setFullScreen(){},isDestroyed:()=>false,
      isMaximized:()=>false,getBounds:()=>({}),getNormalBounds:()=>({})};
    const host=controller(()=>win,screen);
    try{
      const art=host.authorizeFile(__filename);
      await assert.rejects(host.command({op:'start',id:'test',item:{art}},null,null,null,
        {displayDefaults:true,playbackFullscreen:requested}),e=>e===intercepted);
      assert.equal(launch['gpu-context'],'wayland');
      assert.equal(launch.fullscreen,expected);
    }finally{await host.close();}
  }
});
test('local mpv playback, pause, seek, resume and EOF',{skip:!process.env.FELZY_TEST_MEDIA,timeout:45000},async t=>{
  const host=controller(()=>({isFullScreen:()=>false}),null);
  const art=host.authorizeFile(path.resolve(process.env.FELZY_TEST_MEDIA));
  const command=(op,value)=>host.command({op,value,id:'test'});
  async function until(phase,predicate){
    const start=performance.now();
    let changed=start,previous;
    for(;;){
      const m=await command('status');
      const now=performance.now(),elapsed=Math.round(now-start);
      const {status,position,paused,buffering,vo,ao,hw}=m;
      const details=phase+' after '+elapsed+' ms '+JSON.stringify({status,position,paused,buffering,vo,ao,hw});
      assert.notEqual(status,'failed',details);
      if(predicate(m)){t.diagnostic(details);return m;}
      assert(!['closed','ended'].includes(status),details);
      // WSLg may advance slowly. Bound both the time without progress and total wait.
      if(position!==previous){previous=position;changed=now;}
      assert(now-changed<10000&&elapsed<20000,details);
      await wait(125);
    }
  }
  try{
    await host.command({op:'start',id:'test',item:{art}},null,null,null,
      {displayDefaults:true,matchRate:false,matchResolution:false,directSurface:true});
    const m=await until('start',s=>s.position>0&&s.duration>3);
    assert(m.audio.length>0);
    await command('pause',1);
    await until('pause',s=>s.paused);
    const target=Math.floor(m.duration)-2;
    await command('jump',target);
    await until('seek',s=>s.paused&&Math.abs(s.position-target)<0.25);
    await command('pause',0);
    await until('resume',s=>!s.paused&&s.position>target);
    await until('EOF',s=>s.status==='ended');
  }finally{await host.close();}
});

test('display matching preserves incompatible modes and fractional rates',()=>{
  const {selectMode}=require('./unix-mpv.cjs');
  const modes=[60,59.94,50,24].map((refreshRate,id)=>({id,refreshRate,size:{width:1920,height:1080}}));
  const output={modes,currentModeId:0};
  assert.equal(selectMode(output,29.97).id,1);
  assert.equal(selectMode(output,24).id,3);
  assert.equal(selectMode(output,25).id,2);
  assert.equal(selectMode(output,25,3840,2160).id,0);
  assert.equal(selectMode(output,23.976).id,0);
});

// Generate the fixtures with the commands in scripts/release/linux.md.
test('native playback grants, progress and HLS segments',{skip:!process.env.FELZY_TEST_HLS,timeout:30000},async()=>{
  const fs=require('node:fs'),http=require('node:http');
  const host=controller(()=>({isFullScreen:()=>false}),null);
  let progress=0,segments=0,rejected=0;
  const media={hasVideo:id=>id==='aa',context:async()=>({}),
    track:()=>({sample:m=>{if(m.position>0)progress=m.position;},finish:()=>({progress})})};
  const server=http.createServer((req,res)=>{
    if(!host.access(req,media)){rejected++;res.writeHead(403);return res.end();}
    if(req.url==='/live/aa/0'){
      res.writeHead(200,{'Content-Type':'application/vnd.apple.mpegurl'});
      return res.end('#EXTM3U\n#EXT-X-TARGETDURATION:12\n#EXTINF:8,\n1\n#EXT-X-ENDLIST\n');
    }
    const live=req.url==='/live/aa/1';
    if(live)segments++;
    const file=live?process.env.FELZY_TEST_HLS:process.env.FELZY_TEST_MEDIA;
    const size=fs.statSync(file).size;
    const start=Number(/^bytes=(\d+)-/.exec(req.headers.range)?.[1]||0);
    res.writeHead(req.headers.range?206:200,{'Accept-Ranges':'bytes','Content-Length':size-start,
      'Content-Type':live?'video/mp2t':'video/mp4',...(req.headers.range?{'Content-Range':'bytes '+start+'-'+(size-1)+'/'+size}:{})});
    fs.createReadStream(file,{start}).pipe(res);
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const origin='http://127.0.0.1:'+server.address().port;
  try{
    for(const item of [{art:'aa'},{stream:'/live/aa/0'}]){
      await host.command({op:'start',id:1,item},media,{},origin,{});
      let m;
      for(let i=0;i<80;i++){
        await wait(125);m=await host.command({id:1,op:'status'});
        if(m.position>0.25||m.status==='failed')break;
      }
      assert.equal(m.status,'playing');
      assert(m.position>0.25);
      const {checkpoint}=await host.command({id:1,op:'stop'});
      if(item.art)assert(checkpoint.progress>0);
    }
    assert(segments>0);
    assert.equal(rejected,0);
  }finally{await host.close();server.close();}
});

for(const service of ['Plex','Jellyfin','Emby']){
  test(service+' progress preserves resume on stop and marks only EOF watched',async t=>{
    const plex=service==='Plex',events=[];
    const {library}=require('./library.cjs');
    const original=global.fetch;
    t.after(()=>{global.fetch=original;});
    global.fetch=async(url,{headers,body})=>{
      const {pathname,searchParams}=new URL(url);
      assert.equal(headers[plex?'X-Plex-Token':'X-Emby-Token'],'fixture');
      if(pathname==='/library/metadata/7')return Response.json({MediaContainer:{Metadata:[{type:'movie',ratingKey:'7',title:'Test'}]}});
      if(pathname==='/Users/a/Items/7')return Response.json({Type:'Movie',Id:'7',Name:'Test'});
      if(plex){
        assert.equal(pathname,'/:/timeline');
        events.push([searchParams.get('state'),Number(searchParams.get('time'))]);
      }else{
        const data=JSON.parse(body);
        assert.equal(data.ItemId,'7');
        events.push([pathname,data.PositionTicks/10000,data.IsPaused]);
      }
      return new Response(null,{status:204});
    };
    const media=library({base:'https://fixture.invalid',service,device:'test',userId:'a',token:'fixture'});
    await media.castVideo('7');
    const tracker=media.track('7',false);
    tracker.sample({status:'playing',position:1,duration:60,paused:false});
    tracker.sample({status:'playing',position:12,duration:60,paused:true});
    tracker.sample({status:'closed'});
    const checkpoint=tracker.finish();
    tracker.sample({status:'playing',position:1,duration:99});
    assert.deepEqual(tracker.finish(),checkpoint);
    assert.equal(checkpoint.resume,12);
    assert(!checkpoint.watched);
    await new Promise(resolve=>setImmediate(resolve));
    assert.deepEqual(events,plex?[['playing',1000],['paused',12000],['stopped',12000]]:
      [['/Sessions/Playing',1000,false],['/Sessions/Playing/Progress',12000,true],['/Sessions/Playing/Stopped',12000,true]]);
    const completed=media.track('7',false);
    completed.sample({status:'playing',position:58,duration:60});
    completed.sample({status:'ended'});
    assert.equal(completed.finish().watched,true);
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(events.at(-1)[1],60000);
  });
}

// Exercise the real IPC parser without a display, media file or installed mpv.
function playerFixture(t,init={},match,apple=false){
  const {EventEmitter,once}=require('node:events');
  const {Duplex}=require('node:stream');
  const commands=[];
  const ipc=new Duplex({read(){},write(bytes,encoding,done){commands.push(JSON.parse(bytes));done();}});
  const child=Object.assign(new EventEmitter(),{stdio:[,,,ipc]});
  require('./unix-mpv.cjs').bindPlayer(child,{options:{},url:'fixture',...init},match,n=>n?['preset.glsl']:[],apple);
  t.after(()=>{child.emit('close');ipc.destroy();});
  const event=m=>ipc.push(JSON.stringify(m)+'\n');
  const property=(name,data)=>{
    const {command}=commands.find(({command:c})=>c[0]==='observe_property'&&c[2]===name);
    event({event:'property-change',id:command[1],data});
  };
  const sample=async()=> (await once(child,'sample'))[0];
  return {child,commands,event,property,sample};
}

test('Mac DTS timing follows the decoded track without stacking filters on seek',async t=>{
  const {commands,property,event}=playerFixture(t,{surface:1,formats:[]},undefined,true);
  const audio=codec=>property('audio-codec-name',codec);
  const filters=()=>commands.map(m=>m.command).filter(c=>c[0]==='af');
  audio('aac');event({event:'file-loaded'});audio('dts');
  audio('dts');property('time-pos',25);audio(null);audio('dts');
  await wait(0);
  assert.equal(filters().length,1);
  const [add]=filters();
  assert.deepEqual(add.slice(0,2),['af','add']);
  assert.match(add[2],/^@felzy-dts:lavfi=\[asetpts=/);
  assert.match(add[2],/between\(\(PTS-PREV_OUTPTS\)\*TB,-0\.08,0\)/);
  audio('truehd');audio('ac3');audio('dts');
  await wait(0);
  assert.deepEqual(filters(),[add,['af','remove','@felzy-dts'],add]);
  assert(!commands.some(({command:c})=>c[1]==='framedrop'||c[1]==='video-sync'));
});

test('DTS timing leaves other players, passthrough, music and existing filters alone',async t=>{
  for(const [apple,init] of [[false,{}],[true,{surface:undefined}],[true,{formats:['dts-hd']}],
      [true,{options:{vid:'no'}}],[true,{options:{af:'loudnorm'}}],[true,{options:{'demuxer-lavf-format':'hls'}}]]){
    const {commands,property,event}=playerFixture(t,{surface:1,formats:[],...init},undefined,apple);
    property('audio-codec-name','dts');event({event:'file-loaded'});
    await wait(0);
    assert(!commands.some(m=>m.command[0]==='af'));
  }
});

test('display matching waits for fullscreen to complete and starts once',async t=>{
  let full=false,calls=0;
  const {property,event,sample}=playerFixture(t,{isFullscreen:()=>full,rate:true},()=>{
    calls++;
    return {stdin:{end(){}},stdout:new (require('node:events').EventEmitter)()};
  });
  property('width',1920);property('height',1080);property('container-fps',24);
  event({event:'file-loaded'});await sample();
  assert.equal(calls,0);
  full=true;
  await sample();await sample();
  assert.equal(calls,1);
});

test('shader selection requires acknowledgement and rejects stale replies',async t=>{
  const {child,event,commands,sample}=playerFixture(t);
  const choose=n=>{child.control('shader',n);return commands.at(-1).request_id;};
  event({event:'file-loaded'});await sample();
  const first=choose(6);
  assert.equal((await sample()).effect,0);
  event({request_id:first,error:'error setting option'});
  const failed=await sample();
  assert.equal(failed.effect,0);assert.match(failed.effectError,/rejected/);
  const old=choose(5),latest=choose(7);
  event({request_id:latest,error:'success'});
  event({request_id:old,error:'success'});
  const applied=await sample();
  assert.equal(applied.effect,7);assert.equal(applied.effectError,'');
  assert.deepEqual(commands.at(-1).command,['set_property','keepaspect',true]);
  const valid=choose(6),invalid=choose(7);
  event({request_id:valid,error:'success'});
  event({request_id:invalid,error:'error setting option'});
  assert.equal((await sample()).effect,6);
  event({request_id:choose(0),error:'success'});
  assert.equal((await sample()).effect,0);
});

test('unavailable properties clear decoder diagnostics and obsolete tracks',async t=>{
  const {child,property,event,sample}=playerFixture(t);
  child.control('diagnostics',1);
  property('hwdec-current','vaapi');property('track-list',[{type:'audio',id:1}]);
  event({event:'file-loaded'});
  assert.equal((await sample()).diagnostics['hwdec-current'],'vaapi');
  property('hwdec-current',null);property('track-list',undefined);
  const next=await sample();
  assert.equal(next.hw,undefined);assert.equal(next.diagnostics['hwdec-current'],undefined);
  assert.deepEqual(next.audio,[]);
  property('hwdec-current','videotoolbox');
  assert.equal((await sample()).hw,'videotoolbox');
});

test('windowed playback restores the display and re-entry waits for restoration',async t=>{
  const {EventEmitter}=require('node:events');
  let full=true,ends=0;
  const jobs=[];
  const {child,commands,property,event,sample}=playerFixture(t,{isFullscreen:()=>full,size:true,delay:1},()=>{
    const job=Object.assign(new EventEmitter(),{pid:123,stdin:{end(){ends++;}},stdout:new EventEmitter()});
    jobs.push(job);
    return job;
  });
  property('width',1280);property('height',720);event({event:'file-loaded'});
  await sample();
  full=false;await sample();
  assert.equal(ends,1);
  jobs[0].stdout.emit('data','changed');
  assert.ok(!commands.some(({command:c})=>c[1]==='pause'));
  full=true;await sample();
  assert.equal(jobs.length,1);
  jobs[0].emit('close');await sample();
  assert.equal(jobs.length,2);
  child.emit('close');
  assert.equal(ends,2);
});

test('desktop track and display labels use readable separators',async t=>{
  const {child,event,property,sample}=playerFixture(t);
  child.control('diagnostics',1);
  property('track-list',[{type:'audio',lang:'en',codec:'aac'}]);
  property('osd-dimensions',{w:1920,h:1080});
  event({event:'file-loaded'});
  const s=await sample();
  assert.equal(s.audio[0].name,'en \u00b7 aac');
  assert.equal(s.diagnostics.display,'1920 \u00d7 1080');
});

test('HDR transition removes SDR shaders even while an apply is in flight',async t=>{
  const {child,commands,event,property,sample}=playerFixture(t);
  event({event:'file-loaded'});await sample();
  child.control('shader',6);
  const first=commands.at(-1).request_id;
  property('video-params/gamma','pq');
  await sample();
  const reset=commands.at(-1);
  assert.deepEqual(reset.command,['set_property','glsl-shaders',[]]);
  event({request_id:reset.request_id,error:'success'});
  event({request_id:first,error:'success'});
  const result=await sample();
  assert.equal(result.effect,0);
  assert.match(result.effectError,/SDR/);
});

test('restoring windowed mode immediately releases a refresh delay pause',async t=>{
  const {EventEmitter}=require('node:events');
  let full=true;
  const job=Object.assign(new EventEmitter(),{pid:123,stdin:{end(){}},stdout:new EventEmitter()});
  const {commands,event,property,sample}=playerFixture(t,{isFullscreen:()=>full,size:true,delay:5},()=>job);
  property('width',1280);property('height',720);event({event:'file-loaded'});
  await sample();job.stdout.emit('data');
  assert.deepEqual(commands.at(-1).command,['set_property','pause',true]);
  full=false;await sample();
  assert.deepEqual(commands.at(-1).command,['set_property','pause',false]);
});

test('restore only the same display while the requested mode is still active',()=>{
  const {canRestore}=require('./unix-mpv.cjs');
  const modes=[60,24,50].map((refreshRate,id)=>({id,refreshRate,size:{width:1920,height:1080}}));
  const display={id:1,name:'HDMI',uuid:'first',currentModeId:0,modes};
  const matched={...display,currentModeId:1};
  assert(canRestore(display,modes[1],matched));
  for(const current of [undefined,{...matched,uuid:'new'},{...matched,currentModeId:2},
    {...matched,modes:modes.slice(1)},{...matched,modes:[{...modes[0],refreshRate:59},modes[1]]}])
    assert(!canRestore(display,modes[1],current));
});

test('advanced information reports HDR input, SDR target and actual audio format',async t=>{
  const {child,event,property,sample}=playerFixture(t);
  child.control('diagnostics',1);
  const values={'video-params/pixelformat':'yuv420p10le','video-params/gamma':'pq',
    'video-target-params/gamma':'bt.1886','audio-out-params/format':'spdif-truehd',
    'current-tracks/audio/demux-channel-count':8,'current-tracks/audio/demux-samplerate':48000};
  for(const [name,value] of Object.entries(values))property(name,value);
  event({event:'file-loaded'});
  const state=await sample();
  for(const [name,value] of Object.entries(values))assert.equal(state.diagnostics[name],value);
  property('audio-out-params/format','float');
  assert.equal((await sample()).output,'float');
});

test('native Wayland is optional on mixed sessions and uses no XID',()=>{
  const {nativeWayland}=require('./unix-mpv.cjs');
  const env={WAYLAND_DISPLAY:'wayland-0'};
  assert(nativeWayland(env));
  env.DISPLAY=':0';
  assert(!nativeWayland(env));
  env.FELZY_WAYLAND='1';
  assert(nativeWayland(env));
  const o=options({...config(settings({}),{},false,false),wayland:true},false,false);
  assert.equal(o['gpu-context'],'wayland');
  assert.equal(o.wid,undefined);
});

test('HDR mapping and passthrough honor SDR and PCM constraints',()=>{
  const prefs={channels:'5.1',passthrough:true,volume:100,normalize:false,loudness:false,speed:1};
  const build=over=>config({...settings({}),...prefs,...over},{},false,false);
  const mapped=build({hdr:true,hdrMapping:'Player'});
  assert.equal(mapped.options['target-trc'],'bt.1886');
  assert.equal(mapped.options['target-colorspace-hint'],'no');
  assert.deepEqual(build({autoFormats:true}).formats,['ac3','eac3','truehd','dts','dts-hd']);
  for(const over of [{channels:'Stereo'},{normalize:true},{loudness:true},{volume:95},{speed:1.25},{passthrough:false}]){
    assert.deepEqual(build(over).formats,[]);
    assert.equal(options(build(over),false,false)['audio-spdif'],undefined);
  }
});

for(const service of ['Plex','Jellyfin','Emby']){
  test(service+' retries offline progress once and respects account and remote changes',async t=>{
    const fs=require('node:fs'),{library}=require('./library.cjs');
    const folder=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'felzy-sync-'));
    const original=global.fetch;
    t.after(()=>{global.fetch=original;fs.rmSync(folder,{recursive:true,force:true});});
    const storage={encryptString:s=>Buffer.from(s),decryptString:b=>b.toString()};
    const open=()=>require('./downloads.cjs').progress(folder,storage);
    const a={service,userId:'a',device:'device',profileId:'one',base:'https://fixture.invalid',token:'secret'};
    const progress=open(),media=library(a,{progress});
    global.fetch=async()=>{throw Error('Offline');};
    const tracker=await media.offlineTracker('7');
    tracker.sample({status:'playing',position:10,duration:120});
    tracker.finish();
    const key=progress.list(a)[0].key;
    tracker.sample({status:'playing',position:2,duration:120});
    tracker.finish();
    assert.equal(progress.list(a)[0].key,key);
    assert.equal((await library(a,{progress:open()}).offlineTracker('7')).resume,10);
    assert.equal(progress.list({...a,profileId:'two'}).length,0);
    assert.equal(progress.list({...a,base:'https://other.invalid'}).length,0);
    assert(!fs.readFileSync(path.join(folder,'progress.bin'),'utf8').includes(a.token));
    let newer=false,fail=true;
    const events=[];
    global.fetch=async(url,{body})=>{
      const {pathname,searchParams}=new URL(url);
      const stamp=Date.now()+(newer?60000:-60000);
      if(pathname==='/library/metadata/7')return Response.json({MediaContainer:{Metadata:[{ratingKey:'7',type:'movie',title:'Test',lastViewedAt:stamp/1000}]}});
      if(pathname==='/Users/a/Items/7')return Response.json({Id:'7',Type:'Movie',Name:'Test',UserData:{LastPlayedDate:new Date(stamp).toISOString()}});
      if(fail)return new Response('',{status:503});
      events.push(body?JSON.parse(body):Number(searchParams.get('time')));
      return new Response(null,{status:204});
    };
    const sync=()=>media.replay(()=>true);
    await sync();
    assert.equal(progress.list(a).length,1);
    fail=false;
    await Promise.all([sync(),sync()]);
    assert.equal(progress.list(a).length,0);
    if(service==='Plex')assert.deepEqual(events,[10000]);
    else{
      assert.equal(events.length,2);
      assert.equal(events[0].PlaySessionId,events[1].PlaySessionId);
      assert.equal(events[1].PositionTicks,100000000);
    }
    assert.equal(progress.lookup(a,'7').synced,true);
    events.length=0;
    fail=true;
    await media.castVideo('7');
    const online=media.track('7',false);
    online.sample({status:'playing',position:20,duration:120});
    online.finish();
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(progress.list(a)[0].position,20);
    newer=true;fail=false;
    await sync();
    assert.deepEqual(events,[]);
    assert.equal(progress.list(a).length,0);
  });
}
