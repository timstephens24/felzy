const {spawn}=require('node:child_process');
const {randomBytes}=require('node:crypto');
const {createInterface}=require('node:readline');
const path=require('node:path');
const {validMpvLine,defaults,colors,isHexColor,subtitleColor,settingsPages,preferencesFor}=require('./preferences.js');
const {transcode}=require('./vod.cjs');
const clamp=(v,max)=>Number.isFinite(v)?Math.min(max,Math.max(0,Math.floor(v))):0;
function settings(saved,displays,platform=process.platform) {
  const p={...defaults};
  saved=preferencesFor(saved,'web');
  const pages=settingsPages('web',true,[],displays,false,false,false,platform==='win32'?'Windows':platform==='linux'?'Linux':'');
  for(const row of Object.values(pages).flat().filter(Boolean)) {
    const key=row.key,v=saved?.[key];
    if(key&&(row.choices?row.choices.includes(v):typeof v==='boolean')) p[key]=v;
  }
  if(isHexColor(saved.text))p.text=saved.text;
  p.autoPip=process.platform==='darwin'&&saved.autoPip===true;
  if(platform==='win32'){
    p.matchRate=p.windowsMatchRate;
    p.matchResolution=p.windowsMatchResolution&&displays?.length===1;
    p.matchRange=p.windowsMatchRange;
    p.switchDelay=p.windowsSwitchDelay;
  }else p.matchRange=false;
  p.audioDevice=saved.audioDevice;
  p.skipIntro=saved.skipIntro;p.skipCredits=saved.skipCredits;
  p.volume=Math.min(p.volume,p.maxVolume);
  p.mpvConfig=typeof saved?.mpvConfig==='string'?saved.mpvConfig.slice(0,768):'';
  return p;
}
function config(p,item,live,encoded,music=false) {
  const yes=b=>b?'yes':'no';
  const speed=live?1:p.speed;
  const formats=p.channels!=='Stereo'&&p.passthrough&&!p.normalize&&!p.loudness&&speed===1&&p.volume===100?
    ['ac3','eac3','truehd','dts','dts-hd'].filter(k=>p.autoFormats||p[k]):[];
  const o={
    config:'no','load-scripts':'no','input-default-bindings':'no','input-media-keys':'no',
    'input-vo-keyboard':'no','audio-file-auto':'no','sub-auto':'no','access-references':'no',
    'ytdl':'no',osc:'no','osd-level':0,terminal:'no',vo:'gpu-next','gpu-api':'d3d11',
    hwdec:p.hardware?(p.directSurface?'d3d11va,d3d11va-copy':'d3d11va-copy'):'no',
    'hwdec-codecs':['h264','hevc','vp9','av1','mpeg2video','vc1'].filter(k=>p[k]).join(',')||'none',
    'target-colorspace-hint':p.hdr?'auto':'no','target-contrast':'inf',
    'tone-mapping':p.toneMap.toLowerCase(),deband:yes(p.debBand),deinterlace:p.deinterlaceMode==='Film'&&!live?'ivtc':p.deinterlaceMode==='Off'?'no':'auto',
    'temporal-dither':yes(p.dither),interpolation:yes(p.interpolation),
    'video-sync':p.interpolation&&!formats.length?'display-resample':'audio',
    panscan:p.fit==='Cover'?1:0,speed,volume:p.volume,'audio-delay':p.audioDelay,
    'audio-normalize-downmix':yes(p.normalize),'sub-delay':p.subtitleDelay,
    'sub-font':p.subtitleFont==='Roboto'?'Segoe UI':p.subtitleFont,
    'sub-font-size':p.font*720/p.renderSize,'sub-bold':yes(p.bold),'sub-italic':yes(p.italic),
    'sub-color':subtitleColor(p.text),'sub-border-size':p.border,'sub-border-color':colors[p.outline],
    'sub-back-color':'#'+Math.round(255*p.opacity/100).toString(16).padStart(2,'0')+colors[p.background].slice(1),
    'sub-use-margins':yes(p.margins),'sub-align-y':p.position.toLowerCase(),'sub-pos':p.subtitlePos,
    'sub-ass-override':p.ass.toLowerCase(),'sub-spacing':p.subtitleSpacing,'sub-scale':p.subtitleScale/100,
    'sub-shadow-offset':p.subtitleShadow,'demuxer-max-bytes':p.cache+'MiB','network-timeout':p.timeout,
    sid:encoded?'no':clamp(item.picks?.[1],256)||'no'
  };
  if(!o['hwdec-codecs']||o['hwdec-codecs']==='none') {o.hwdec='no';delete o['hwdec-codecs'];}
  if(p.dvProcessing==='HDR fallback') o.vf='format:dolbyvision=no';
  if(p.targetPeak) o['target-peak']=p.targetPeak;
  if(p.scaler!=='Default') o.scale=({Bicubic:'bicubic',Bilinear:'bilinear',Lanczos:'lanczos'})[p.scaler];
  if(p.channels==='Stereo'&&p.centerBoost) o['audio-swresample-o']='center_mix_level='+Math.pow(10,(p.centerBoost-3)/20).toFixed(4);
  o['volume-max']=p.maxVolume;
  if(p.loudness)o.af='loudnorm=I=-14:TP=-3:LRA=4,format=srate=48000:format=floatp';
  if(p.audioDevice)o['audio-device']=p.audioDevice;
  if(p.channels!=='Auto') o['audio-channels']=p.channels.toLowerCase();
  if(!encoded&&clamp(item.picks?.[0],256)) o.aid=clamp(item.picks[0],256);
  if(!live&&item.resume>0) o.start=Math.max(0,clamp(item.resume,1e7)-p.rewind);
  for(const line of p.mpvConfig.split('\n').filter(validMpvLine)){
    const [key,value]=line.split('=');o[key]=value;
  }
  // Leave peak detection to mpv unless the user opts out on this Linux device.
  if(!music&&p.linuxHdrPeak==='Off')o['hdr-compute-peak']='no';
  if(p.hdr&&p.hdrMapping==='Player'){
    o['target-colorspace-hint']='no';
    o['target-trc']='bt.1886';
    o['target-prim']='bt.709';
  }
  if(music)o.vid='no';
  return {formats,range:!music&&p.hdr&&p.matchRange,delay:music?0:p.switchDelay,rate:!music&&p.matchRate&&speed===1,size:!music&&p.matchResolution,click:p.clickPause,
    options:Object.fromEntries(Object.entries(o).map(([k,v])=>[k,String(v)]))};
}
// Keep the existing macOS video surface alive while another app has focus.
function floatingPlayback(win,screen){
  let previous,playing=false;
  function enter(){
    if(previous||!playing||win.isDestroyed()||win.isMinimized()||win.isFullScreen()||!win.isVisible())return;
    const bounds=win.getBounds(),area=screen.getDisplayMatching(bounds).workArea;
    previous={bounds,minimum:win.getMinimumSize(),pinned:win.isAlwaysOnTop(),max:win.isMaximized()};
    if(previous.max)win.unmaximize();
    win.setMinimumSize(320,180);
    win.setBounds({x:area.x+area.width-424,y:area.y+area.height-249,width:400,height:225});
    win.setAlwaysOnTop(true,'floating');
  }
  function leave(){
    if(!previous||win.isDestroyed())return;
    const old=previous;previous=null;
    win.setAlwaysOnTop(old.pinned);
    win.setMinimumSize(...old.minimum);
    win.setBounds(old.bounds);
    if(old.max)win.maximize();
  }
  win.on('blur',enter);
  win.on('focus',leave);
  return {sample(m){if(m.status)playing=m.status==='playing'&&!m.paused;},
    close(){win.removeListener('blur',enter);win.removeListener('focus',leave);leave();}};
}
function playbackWindow(win,screen,p) {
  if(!screen)return ()=>{};
  const pin=p.alwaysOnTop&&!win.isAlwaysOnTop();
  if(pin)win.setAlwaysOnTop(true);
  const target=screen.getAllDisplays().find(d=>String(d.id)===p.playbackMonitor);
  const original=screen.getDisplayMatching(win.getBounds()).id;
  const move=target&&target.id!==original;
  const full=win.isFullScreen(),max=win.isMaximized(),bounds=full||max?win.getNormalBounds():win.getBounds();
  function place(rect,fullscreen) {
    if(win.isFullScreen())win.setFullScreen(false);
    if(win.isMaximized())win.unmaximize();
    win.setBounds(rect);
    // Windows can rescale the first move across displays with different DPI.
    const actual=win.getBounds();
    if(actual.width!==rect.width||actual.height!==rect.height)win.setBounds(rect);
    if(max)win.maximize();
    if(fullscreen)win.setFullScreen(true);
  }
  if(move) {
    const area=target.workArea;
    const width=Math.min(area.width,bounds.width),height=Math.min(area.height,bounds.height);
    place({width,height,x:area.x+Math.floor((area.width-width)/2),y:area.y+Math.floor((area.height-height)/2)},full||p.playbackFullscreen);
  } else if(!full&&p.playbackFullscreen)win.setFullScreen(true);
  return ()=>{
    if(win.isDestroyed())return;
    if(pin)win.setAlwaysOnTop(false);
    if(move) {
      const area=screen.getDisplayMatching(bounds).workArea;
      const rect=screen.getAllDisplays().some(d=>d.id===original)?bounds:area;
      place(rect,full&&!p.closeFullscreen);
    } else if((p.closeFullscreen||(!full&&p.playbackFullscreen))&&win.isFullScreen())win.setFullScreen(false);
  };
}
// Check again at launch. Monitor count can change while the settings page
// is open, and moving the window is independent of changing a display mode.
function windowsDisplayOptions(init,win,screen) {
  const displays=screen?.getAllDisplays()||[];
  const full=displays.length>0&&win.isFullScreen();
  return {rate:full&&init.rate,size:full&&displays.length===1&&init.size,range:full&&init.range};
}
function controller(getWindow,screen) {
  const playbackDisplays=screen?()=>{
    const primary=screen.getPrimaryDisplay().id;
    return screen.getAllDisplays().map((d,i)=>({id:String(d.id),
      label:(i+1)+' · '+(d.label||d.size.width+' × '+d.size.height)+(d.id===primary?' (Primary)':'')}));
  }:undefined;
  let active,local,queue=Promise.resolve();
  const serialize=fn=>{queue=queue.catch(()=>{}).then(fn);return queue;};
  async function stop() {
    const s=active;if(!s)return;
    active=null;clearTimeout(s.timeout);s.presence?.close();
    const checkpoint=s.tracker?.finish();
    if(s.child.exitCode===null&&!s.child.killed&&!s.child.signalCode) {
      s.child.stop();
      const kill=setTimeout(()=>s.child.kill(),4500);
      await s.done;clearTimeout(kill);
    }
    await s.vod?.stop().catch(()=>{});
    return checkpoint;
  }
  async function start(data,media,account,origin,saved) {
    await stop();
    const item=data.item;
    const offline=local&&item.art===local.id?local.url:null;
    const completed=offline&&local.completed,offlineTracker=offline&&local.tracker;
    if(offline)local=null;
    const live=!offline&&typeof item.stream==='string';
    if(live?!/^\/live\/[0-9a-f-]+\/0$/.test(item.stream):!offline&&!media.hasVideo(item.art)) throw Error('Unknown media');
    const p=settings(saved,playbackDisplays?.());
    const song=!live&&!offline&&media?.isMusic?.(item.art);
    if(song){p.matchRate=false;p.matchResolution=false;p.matchRange=false;p.volume=Number.isFinite(saved?.musicVolume)?clamp(saved.musicVolume,100):100;p.onlyDirect=true;p.passthrough=false;p.speed=1;}
    if(!p.onlyDirect&&['Automatic','Transcode'].includes(item.delivery))p.videoDelivery=item.delivery;
    if(item.restart)p.rewind=0;
    let sidecar;
    if(!offline&&!live&&media.selectedTracks&&(!item.picks||item.picks.includes(-1))){
      const selection=await media.selectedTracks(item.art,item.version).catch(()=>null);
      const preferred=selection?.tracks||[0,0];
      if(selection?.sidecar&&(item.picks?.[1]??-1)<0){
        sidecar=selection.sidecar;
        preferred[1]=selection.index;
      }
      item.picks=preferred.map((track,i)=>item.picks?.[i]>=0?item.picks[i]:track);
    }
    const vod=!offline&&!live&&!p.onlyDirect&&p.videoDelivery==='Transcode'?await transcode(account,item,p,false,sidecar?.id):null;
    const resource=live?item.stream:vod?'/vod/0':'/stream/'+item.art;
    const secret=randomBytes(24).toString('hex');
    const init=config(p,item,live,!!vod,song);
    if(live||vod) {
      init.options['access-references']='yes';
      init.options.demuxer='lavf';
      init.options['demuxer-lavf-format']='hls';
    }
    if(sidecar&&!vod)init.options['sub-files-append']=origin+'/selected-subtitle';
    init.options['http-header-fields']='X-Felzy-Playback: '+secret;
    init.bottom=clamp(data.bottom,1600);
    init.url=offline||origin+resource;
    if(offline)delete init.options['http-header-fields'];
    const dir=path.join(__dirname,'player');
    const restore=song?()=>{}:playbackWindow(getWindow(),screen,p);
    let child;
    try {
      if(process.platform==='win32'){
        Object.assign(init,windowsDisplayOptions(init,getWindow(),screen));
        const h=getWindow().getNativeWindowHandle();
        init.handle=h.length===8?Number(h.readBigUInt64LE()):h.readUInt32LE();
        child=spawn(path.join(dir,'FelzyPlayer.exe'),[],{cwd:dir,windowsHide:true,stdio:['pipe','pipe','ignore']});
        child.stdin.on('error',()=>{});
        child.stop=()=>child.stdin.end('stop\n');
        child.control=(op,n)=>{if(child.stdin.writable)child.stdin.write(op+' '+n+'\n');};
      }else{
        const displays=screen?.getAllDisplays()||[];
        init.screen=song?-1:displays.findIndex(d=>String(d.id)===p.playbackMonitor);
        const win=getWindow();
        // On macOS the transition can finish after mpv has started.
        init.isFullscreen=()=>!win.isDestroyed?.()&&win.isFullScreen();
        init.wayland=process.platform==='linux'&&require('./unix-mpv.cjs').nativeWayland();
        if(init.wayland){
          // The separate mpv surface cannot inherit Electron's fullscreen transition.
          init.fullscreen=!song&&(p.playbackFullscreen||init.isFullscreen());
        }else if(win.getNativeWindowHandle){
          const handle=win.getNativeWindowHandle();
          init.surface=process.platform==='darwin'?handle:handle.readUInt32LE();
          if(!init.surface)throw Error('Missing playback surface');
        }
        child=require('./unix-mpv.cjs').launch(init);
      }
    }
    catch(error){restore();throw error;}
    const s=active={child,secret,resource,vod,media,subtitle:sidecar&&!vod?range=>require('./accounts.cjs').request(account,sidecar.path,null,range):null,version:item.version,id:data.id,state:{status:'loading'},unsupported:[]};
    if(!song&&p.autoPip&&screen)s.floating=floatingPlayback(getWindow(),screen);
    if(p.discord&&!offline&&!live&&!song){
      const title=media.presenceTitle?.(item.art);
      if(title)try{s.presence=require('./services.cjs').presence(title);}catch{}
    }
    if(offline||song)s.context={};
    if(offline)s.tracker=offlineTracker;
    else if(!live)s.tracker=media.track(item.art,!!vod);
    if(!offline&&!song&&!live)media.context(item.art).then(context=>{s.context=context||{};}).catch(()=>{s.context={};});
    let markers=[];
    if(!offline&&!song&&!live&&(p.skipIntro||p.skipCredits)) media.markers(item.art).then(rows=>{
      markers=rows.filter(m=>m.type==='intro'?p.skipIntro:m.type==='credits'&&p.skipCredits);
    }).catch(()=>{});
    s.done=new Promise(resolve=>child.once('close',()=>{
      s.presence?.close();
      s.floating?.close();
      try {restore();} catch {}
      clearTimeout(s.timeout);
      if(!['ended','closed'].includes(s.state.status)) s.state={status:'failed'};
      if(completed&&s.state.status==='ended')completed().catch(()=>{});
      resolve();
    }));
    child.on('error',()=>{s.state={status:'failed'};});
    s.timeout=setTimeout(()=>{if(s.state.status==='loading'){s.state={status:'failed'};child.stop();}},60000);
    function receive(m) {
      try {
        if(m.status==='failed'&&s.vod) s.vod.stop().catch(()=>{});
        if(m.status==='playing'&&!m.paused) {
          const skip=markers.find(v=>m.position>=v.startTimeOffset/1000+p.skipDelay&&m.position<v.endTimeOffset/1000&&v.endTimeOffset<=m.duration*1000);
          if(skip) {
            markers=markers.filter(v=>v!==skip);
            child.control('jump',Math.ceil(skip.endTimeOffset/1000));
          }
        }
        if(active===s){s.tracker?.sample(m);s.presence?.sample(m);s.floating?.sample(m);}
        if(m.unsupported) s.unsupported.push(m.unsupported);
        else if(m.status) s.state=m;
      } catch {}
    }
    if(process.platform==='win32'){
      createInterface({input:child.stdout}).on('line',line=>{try{receive(JSON.parse(line));}catch{}});
      child.stdin.write(JSON.stringify(init)+'\n');
      // The Win32 child surface has its own size. Moving the Electron
      // parent alone leaves video at the old dimensions after fullscreen.
      const host=getWindow();
      const layout=()=>child.control('footer',init.bottom);
      host.on('resize',layout);
      child.once('close',()=>host.removeListener('resize',layout));
    }else child.on('sample',receive);
    return s.state;
  }
  return {
    stopPresence:()=>active?.presence?.close(),
    idle:()=>!active,
    playbackDisplays,
    authorizeFile(file,completed,tracker) {
      // Only a native picker can grant access. The renderer receives a single-use handle.
      local={completed,tracker,url:require('node:url').pathToFileURL(file).href,id:'local-'+randomBytes(24).toString('hex')};
      return local.id;
    },
    close:()=>{local=null;return serialize(stop);},
    access(req,media) {
      const s=active;
      return !!s&&media===s.media&&req.method==='GET'&&req.headers['x-felzy-playback']===s.secret&&
        ((s.subtitle&&req.url==='/selected-subtitle')||req.url===s.resource||(!s.resource.startsWith('/stream/')&&
        req.url.startsWith(s.resource.slice(0,-1))&&/\/[0-9]+$/.test(req.url)));
    },
    subtitle:range=>active.subtitle(range),
    get version(){return active?.version;},
    segment:(url,res)=>active.vod.relay(url,res),
    command(data,media,account,origin,saved) {
      return serialize(async()=>{
        if(data.op==='start') return start(data,media,account,origin,saved);
        const s=active;
        if(!s||s.id!==data.id) return {status:'closed'};
        if(data.op==='fullscreen'){if(process.platform==='win32'||s.child.embedded){const w=getWindow();w.setFullScreen(!w.isFullScreen());}else s.child.control('fullscreen');return {status:'ok'};}
        if(data.op==='stop') return {status:'closed',checkpoint:await stop()};
        if(['diagnostics','pause','seek','jump','footer','shader','aid','sid','speed','fit','zoom','audioDelay','subtitleDelay'].includes(data.op)&&Number.isFinite(data.value))
          s.child.control(data.op,Math.trunc(Math.min(1e7,Math.max(-3600,data.value))));
        return {...s.state,playMethod:s.vod?'Transcoding':s.resource.startsWith('/live/')?'Live TV':'Direct Play',context:s.context,unsupported:s.unsupported};
      });
    }
  };
}
module.exports={controller,config,settings,playbackWindow,floatingPlayback,windowsDisplayOptions};
