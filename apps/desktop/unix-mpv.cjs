const {spawn,execFileSync}=require('node:child_process');
const {createInterface}=require('node:readline');
const path=require('node:path');
const fs=require('node:fs');
const mac=process.platform==='darwin';
const executable=(name,...paths)=>paths.find(file=>file&&fs.existsSync(file))||name;
function java(){
  return executable('java',path.join(__dirname,'jre/bin/java'),process.env.JAVA_HOME&&path.join(process.env.JAVA_HOME,'bin/java'));
}
// Ubuntu 24.04 ships mpv 0.37 where the hint is a boolean, not a choice.
function booleanHint(help){
  return /^\s*--target-colorspace-hint\s+Flag\b/m.test(help);
}
const legacyHints=new Map();
function legacyHint(binary){
  if(!legacyHints.has(binary)){
    try{
      const help=execFileSync(binary,['--no-config','--list-options'],{encoding:'utf8',timeout:2000,stdio:['ignore','pipe','ignore']});
      legacyHints.set(binary,booleanHint(help));
    }catch{return false;}
  }
  return legacyHints.get(binary);
}
function nativeWayland(env=process.env){
  return !!env.WAYLAND_DISPLAY&&(env.FELZY_WAYLAND==='1'||!env.DISPLAY);
}
// Only use the measured Alder Lake-N path on a single GPU. Count DRM
// cards, ignoring connector directories and render nodes.
function singleAlderLakeN(sys=fs){
  try{
    const root='/sys/class/drm';
    const cards=sys.readdirSync(root).filter(name=>/^card\d+$/.test(name));
    if(cards.length!==1)return false;
    const read=key=>sys.readFileSync(path.join(root,cards[0],'device',key),'utf8').trim();
    return read('vendor')==='0x8086'&&read('device')==='0x46d4';
  }catch{return false;}
}
function options(init,apple,wsl,legacy=false,sys=fs){
  const o={...init.options};
  // Leave manual filters alone. mpv evaluates the actual decoded stream,
  // including after a track switch, and restores its defaults on SDR.
  if(!apple&&!wsl&&o.vo==='gpu-next'&&o.vid!=='no'&&!o.scale&&!o.cscale&&
      !o['hdr-compute-peak']&&singleAlderLakeN(sys)){
    const profile=path.join(__dirname,'linux-uhd.conf');
    if(sys.existsSync(profile))o.include=profile;
  }
  if(!apple&&legacy&&o['target-colorspace-hint']==='auto')delete o['target-colorspace-hint'];
  delete o['gpu-api'];
  for(const k of ['config','http-header-fields','sub-files-append','terminal'])delete o[k];
  if(o.hwdec!=='no')o.hwdec=apple?(o.hwdec.includes(',')?'videotoolbox,videotoolbox-copy':'videotoolbox-copy'):
    (o.hwdec.includes(',')?'auto-safe':'auto-copy');
  if(wsl){o.vo='x11';o.hwdec='no';}
  if(o['sub-font']==='Segoe UI')o['sub-font']=apple?'Helvetica Neue':'sans-serif';
  if(init.formats.length)o['audio-spdif']=init.formats.join(',');
  if(init.surface){
    // The host owns input, placement, fullscreen and the controls overlay.
    const output=apple?{vo:'libmpv'}:{wid:String(init.surface),border:'no',
      ...(wsl?{}:{'gpu-context':'x11egl'})};
    return {...o,...output,osc:'no','input-default-bindings':'no','input-media-keys':'no',
      'input-vo-keyboard':'no','drag-and-drop':'no','osd-level':0};
  }
  // mpv accepts an XID for --wid. Native Wayland uses its own surface.
  if(init.wayland)o['gpu-context']='wayland';
  if(init.screen>=0)o.screen=init.screen;
  if(init.fullscreen)o.fullscreen='yes';
  return {...o,'input-default-bindings':'yes','input-vo-keyboard':'yes','input-media-keys':'yes',
    osc:'yes','drag-and-drop':'no','osd-level':1,title:'Felzy Beta','force-media-title':'Felzy Beta'};
}

const fields={
  position:'time-pos',duration:'duration',paused:'pause',buffering:'paused-for-cache',width:'width',height:'height',
  fps:'container-fps',hw:'hwdec-current',video:'video-format',sound:'audio-codec-name',output:'audio-out-params/format',
  pixel:'video-params/pixelformat',dvLevel:'current-tracks/video/dolby-vision-level',
  streamChannels:'current-tracks/audio/demux-channel-count',streamRate:'current-tracks/audio/demux-samplerate',
  language:'current-tracks/audio/lang',gamma:'video-params/gamma',dv:'current-tracks/video/dolby-vision-profile',vo:'current-vo',target:'video-target-params/gamma',
  ao:'current-ao',container:'file-format',bitrate:'video-bitrate',dropped:'frame-drop-count',channels:'audio-params/hr-channels',
  hz:'audio-params/samplerate',chapters:'chapter-list',tracks:'track-list',display:'osd-dimensions',refresh:'display-fps',aspect:'video-params/aspect',primaries:'video-params/primaries',fullscreen:'fullscreen'
};
function tracks(list,type){
  return list.filter(t=>t.type===type).slice(0,256).map(t=>({
    id:t.id,selected:!!t.selected,name:[t.lang,t.title?.length<=120&&!t.title.includes('://')&&t.title,t.codec].filter(Boolean).join(' · ')||type+' '+t.id
  }));
}
function shaders(index){
  const dir=path.join(__dirname,'player/shaders');
  const names=['','nvscaler/NVScaler','artcnn/ArtCNN_C4F16','artcnn/ArtCNN_C4F16_DN','anime4k/Anime4K_Upscale_CNN_x2_M',
    'ambient','Sharpen','Denoise','anime4k/Anime4K_Restore_CNN_M'];
  names[29]='anime4k/Anime4K_Restore_CNN_S';
  names[30]='anime4k/Anime4K_Upscale_CNN_x2_S';
  if(!index)return [];
  const files=names[index]?[names[index]]:fs.readFileSync(path.join(dir,'anime4k/presets.txt'),'utf8')
    .split(/\r?\n/)[index-11].trim().split(/\s+/).map(n=>'anime4k/Anime4K_'+n);
  return files.map(name=>{const file=path.join(dir,name+'.glsl');fs.accessSync(file);return file;});
}

// Keep the same private JSON channel as the Linux child. On macOS the
// other end belongs to libmpv, drawing into Electron's content NSView.
function embeddedMac(surface,opts){
  const addon=require('./player/FelzyVideo.node');
  const child=new (require('node:events').EventEmitter)();
  const fd=addon.start(surface,Object.entries(opts).flatMap(([k,v])=>[k,String(v)]));
  let ipc;
  try{ipc=new (require('node:net').Socket)({fd,readable:true,writable:true});}
  catch(err){addon.stop();throw err;}
  child.stdio=[null,null,null,ipc];
  child.exitCode=null;
  child.kill=()=>ipc.destroy();
  ipc.once('close',()=>{
    addon.stop();
    child.exitCode=0;
    child.emit('close',0);
  });
  return child;
}

// Embedded mpv can suspend the X11 screensaver while the Wayland host
// still powers down HDMI. Let Electron notify the desktop during video.
function keepDisplayAwake(child,blocker){
  let hold;
  function release(){
    if(hold===undefined)return;
    const id=hold;
    hold=undefined;
    try{blocker.stop(id);}catch{} // The desktop may already be shutting down.
  }
  function update(state){
    if(state.status!=='playing'||state.paused)return release();
    if(hold===undefined){
      try{hold=blocker.start('prevent-display-sleep');}
      catch{child.off('sample',update);}
    }
  }
  function finish(){
    child.off('sample',update);
    release();
  }
  child.on('sample',update);
  child.once('error',finish);
  child.once('close',finish);
}

// libuv creates a private, duplex socketpair for fd 3 on Unix. Keep paths,
// playback grants and stream URLs off the command line and filesystem.
function launch(init){
  const binary=executable('mpv',process.env.FELZY_MPV,
    path.join(__dirname,'player/mpv'),
    mac&&'/Applications/mpv.app/Contents/MacOS/mpv',mac&&'/opt/homebrew/bin/mpv',mac&&'/usr/local/bin/mpv');
  const opts=options(init,mac,!!process.env.WSL_DISTRO_NAME,
    !mac&&init.options['target-colorspace-hint']==='auto'&&legacyHint(binary));
  const child=mac&&init.surface?embeddedMac(init.surface,opts):spawn(binary,['--no-config','--no-terminal','--idle=yes','--input-ipc-client=fd://3',
    ...Object.entries(opts).map(([k,v])=>'--'+k+'='+v)],{stdio:['ignore','ignore','ignore','pipe']});
  if(process.platform==='linux'&&process.type==='browser'&&init.surface&&opts.vid!=='no'){
    keepDisplayAwake(child,require('electron').powerSaveBlocker);
  }
  return bindPlayer(child,init);
}
// Short overlaps in DTS timestamps can make the CoreAudio clock jump.
// Advance one decoded frame on an overlap. Keep forward gaps, larger
// discontinuities and the first timestamp after a filter reset intact.
const dtsTiming="@felzy-dts:lavfi=[asetpts='if(isnan(PREV_OUTPTS),PTS,if(between((PTS-PREV_OUTPTS)*TB,-0.08,0),PREV_OUTPTS+NB_SAMPLES/SR/TB,PTS))']";
function bindPlayer(child,init,match=matchDisplay,resolveShaders=shaders,apple=mac){
  child.embedded=!!init.surface;
  const checkDts=apple&&child.embedded&&!init.formats?.length&&!init.options.af&&
    init.options.vid!=='no'&&init.options['demuxer-lavf-format']!=='hls';
  let correctingDts=false;
  const ipc=child.stdio[3];
  const state={position:0,duration:0,tracks:[],chapters:[],effect:0,effectError:''};
  let loaded=false,finished=false,sampling=false,displayJob,resume;
  let nextRequest=1,lastReply=1;
  const shaderRequests=new Map();
  function send(...command){
    if(ipc.writable)ipc.write(JSON.stringify({command})+'\n');
  }
  const set=(k,v)=>send('set_property',k,v);
  child.stop=()=>{if(mac&&init.surface)ipc.destroy();else send('quit');};
  child.control=(op,n)=>{
    switch(op){
      case 'fullscreen':return send('cycle','fullscreen');
      case 'pause':clearTimeout(resume);resume=null;return set('pause',n===1);
      case 'seek':case 'jump':return send('seek',n,op==='jump'?'absolute+exact':'relative+exact');
      case 'aid':case 'sid':return set(op,n||(op==='aid'?'auto':'no'));
      case 'speed':return set('speed',n/1000);
      case 'fit':return set('panscan',n===1?1:0);
      case 'zoom':return set('video-zoom',Math.log2(1+Math.max(0,n)/100));
      case 'audioDelay':case 'subtitleDelay':return set(op==='audioDelay'?'audio-delay':'sub-delay',n/1000);
      case 'diagnostics':sampling=!!n;break;
      case 'shader':
        // Only the latest acknowledged command may change the displayed preset.
        let files=[],error='';
        if(n&&(['pq','hlg'].includes(state.gamma)||state.dv>0))error='Shaders require SDR video';
        else try{files=resolveShaders(n);}catch{error='Shader preset unavailable';}
        if(!ipc.writable)return;
        shaderRequests.set(++nextRequest,{effect:error?0:n,error});
        ipc.write(JSON.stringify({command:['set_property','glsl-shaders',files],request_id:nextRequest})+'\n');
        break;
    }
  };
  let restoring=false;
  function restoreDisplay(){
    if(!displayJob||restoring)return;
    if(resume&&!finished){clearTimeout(resume);resume=null;set('pause',false);}
    const job=displayJob;
    state.displayChanged=false;
    // A helper can already have exited when no compatible mode was found.
    if(job.exitCode!=null||job.signalCode!=null||!job.pid){
      displayJob=null;
      return;
    }
    restoring=true;
    job.once('close',()=>{displayJob=null;restoring=false;});
    job.stdin.end();
  }
  function sample(){
    if(!loaded||finished)return;
    const fullscreen=init.wayland?state.fullscreen:init.isFullscreen?.()??init.fullscreen;
    if(!fullscreen)restoreDisplay();
    else if(!displayJob&&(init.rate||init.size)&&state.width&&state.height&&(!init.rate||state.fps)){
      const job=displayJob=match(init,state);
      job.stdout.once('data',()=>{
        if(!finished&&!restoring&&displayJob===job)state.displayChanged=true;
        if(!finished&&!restoring&&displayJob===job&&init.delay>0&&!state.paused){
          set('pause',true);
          resume=setTimeout(()=>{resume=null;set('pause',false);},init.delay*1000);
        }
      });
    }
    const {tracks:list,display,...data}=state,subs=tracks(list,'sub');
    subs.unshift({id:0,name:'Off',selected:!subs.some(t=>t.selected)});
    const {width,height}=data;
    child.emit('sample',{...data,status:'playing',audio:tracks(list,'audio'),subs,animeSingle:true,animeTier:3,
      animeWidth:width,animeHeight:height,shaderScale:display&&width&&height?Math.min(display.w/width,display.h/height):0,
      diagnostics:sampling?{display:display?.w?display.w+" × "+display.h:data.vo,refresh:data.refresh,
        ...Object.fromEntries(Object.entries(fields).filter(([k])=>typeof data[k]!=='object').map(([k,v])=>[v,data[k]]))}:undefined});
  }
  const timer=setInterval(sample,250);
  child.once('close',()=>{
    clearInterval(timer);clearTimeout(resume);
    finished=true;
    restoreDisplay();
  });
  ipc.on('error',()=>child.kill());
  createInterface({input:ipc}).on('error',()=>child.kill()).on('line',line=>{
    let m;
    try{m=JSON.parse(line);}catch{return;}
    if(shaderRequests.has(m.request_id)){
      const pendingShader=shaderRequests.get(m.request_id);
      shaderRequests.delete(m.request_id);
      if(m.request_id<=lastReply)return;
      lastReply=m.request_id;
      if(m.error==='success'){
        state.effect=pendingShader.effect;
        state.effectError=pendingShader.error;
        set('keepaspect',state.effect!==5);
      }else state.effectError='Player rejected shader change';
      return;
    }
    if(m.event==='property-change'){
      const key=Object.keys(fields)[m.id-1];
      if(!key)return;
      if(m.data!=null)state[key]=m.data;
      else if(key==='tracks'||key==='chapters')state[key]=[];
      else delete state[key];
      // Follow the actual decoder, including track switches. An unavailable
      // property during a seek is not evidence of a different codec.
      if(checkDts&&key==='sound'&&state.sound&&!finished){
        const dts=state.sound==='dts';
        if(dts!==correctingDts){
          send('af',dts?'add':'remove',dts?dtsTiming:'@felzy-dts');
          correctingDts=dts;
        }
      }
      if((key==='gamma'||key==='dv')&&(['pq','hlg'].includes(state.gamma)||state.dv>0)){
        const latest=shaderRequests.get(nextRequest);
        if(latest?latest.effect:state.effect)child.control('shader',latest?.effect||state.effect);
      }
    }
    if(m.event==='file-loaded'){loaded=true;sample();}
    if(m.event==='end-file'||m.event==='shutdown'||(m.request_id===1&&m.error!=='success')){
      if(finished)return;
      sample();finished=true;
      child.emit('sample',{status:m.reason==='eof'?'ended':loaded&&m.reason!=='error'?'closed':'failed'});
      child.stop();
    }
  });
  Object.values(fields).forEach((name,i)=>send('observe_property',i+1,name));
  if(init.options['http-header-fields'])set('http-header-fields',[init.options['http-header-fields']]);
  if(init.options['sub-files-append'])set('sub-files',[init.options['sub-files-append']]);
  ipc.write(JSON.stringify({command:['loadfile',init.url],request_id:1})+'\n');
  return child;
}

// The helper restores the original mode on pipe EOF, including host crashes.
function matchDisplay(init,state){
  const args=[init.rate?state.fps:0,init.size?state.width:0,init.size?state.height:0].map(String);
  const job=spawn(mac?path.join(__dirname,'player/FelzyDisplay'):process.execPath,
    mac?args:[__filename,...args],{stdio:['pipe','pipe','ignore'],env:{...process.env,ELECTRON_RUN_AS_NODE:'1'}});
  job.on('error',()=>{});
  job.stdin.on('error',()=>{});
  return job;
}
function selectMode(output,fps,width,height){
  const original=output.modes.find(m=>m.id===output.currentModeId);
  if(!original)return;
  const score=m=>{
    if(m.size.width!==(width||original.size.width)||m.size.height!==(height||original.size.height))return Infinity;
    if(!fps)return m.refreshRate===original.refreshRate?0:Infinity;
    const multiple=Math.round(m.refreshRate/fps);
    const error=Math.abs(m.refreshRate/multiple-fps);
    return multiple>=1&&multiple<=10&&error<0.015?error+multiple*0.0001:Infinity;
  };
  return output.modes.reduce((best,m)=>score(m)<score(best)?m:best,original);
}
// KScreen may reuse connector and mode IDs after a monitor is replaced.
function canRestore(output,mode,current){
  if(!current||current.id!==output.id||current.name!==output.name||
     current.uuid!==output.uuid||current.currentModeId!==mode.id)return false;
  const same=m=>current.modes.some(v=>v.id===m.id&&v.refreshRate===m.refreshRate&&
    v.size.width===m.size.width&&v.size.height===m.size.height);
  const original=output.modes.find(m=>m.id===output.currentModeId);
  return !!original&&same(original)&&same(mode);
}
function kdeDisplay(fps,w,h){
  const run=(...args)=>require('node:child_process').execFileSync('kscreen-doctor',args,{timeout:4000,encoding:'utf8'});
  const active=()=>JSON.parse(run('-j')).outputs.filter(d=>d.connected&&d.enabled);
  const displays=active();
  if(displays.length!==1)return;
  const output=displays[0],mode=selectMode(output,fps,w,h);
  if(!mode||mode.id===output.currentModeId)return;
  const apply=id=>run('output.'+output.id+'.mode.'+id);
  apply(mode.id);
  process.stdin.on('end',()=>{
    const current=active().find(d=>d.id===output.id&&d.name===output.name);
    if(canRestore(output,mode,current))apply(output.currentModeId);
  }).resume();
  process.stdout.on('error',()=>{});
  process.stdout.write('changed\n');
}
if(require.main===module&&process.platform==='linux'&&process.env.XDG_CURRENT_DESKTOP?.includes('KDE')){
  kdeDisplay(...process.argv.slice(2).map(Number));
}
module.exports={canRestore,nativeWayland,booleanHint,keepDisplayAwake,launch,bindPlayer,options,java,tracks,shaders,selectMode};
