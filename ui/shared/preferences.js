// Shared option definitions. Only advertise values that the current host consumes.
const languages=['Automatic','English','Spanish','French','German','Italian','Portuguese','Japanese','Korean','Chinese','Dutch','Arabic','Danish','Finnish','Hindi','Norwegian','Polish','Russian','Swedish','Turkish','Ukrainian'];
const codes=['','en|eng','es|spa','fr|fra|fre','de|deu|ger','it|ita','pt|por','ja|jpn','ko|kor','zh|zho|chi','nl|nld|dut','ar|ara','da|dan','fi|fin','hi|hin','no|nor','pl|pol','ru|rus','sv|swe','tr|tur','uk|ukr'];
function languageMatches(options,query) {
  const q=query.trim().toLowerCase();
  return options.map((label,index)=>({label,index})).filter(({label})=>
    label.toLowerCase().includes(q)||codes[languages.indexOf(label)]?.split('|').includes(q));
}
function trackIndex(tracks,preference) {
  if(preference==='First available') return tracks.length?1:0;
  const n=languages.indexOf(preference);
  if(n<1) return 0;
  const pattern=new RegExp('\\b('+languages[n]+'|'+codes[n]+')\\b','i');
  return tracks.findIndex(name=>pattern.test(name))+1;
}
const colors={White:'#ffffff',Yellow:'#ffe467',Cyan:'#80eeff',Black:'#000000',Grey:'#777777','Medium Grey':'#808080'};
function isHexColor(value){return typeof value==='string'&&/^#[0-9a-f]{6}$/i.test(value);}
function subtitleColor(value){return isHexColor(value)?value:Object.hasOwn(colors,value)?colors[value]:colors.White;}
const scopes=['Don’t Save','Everywhere','Per Library','Per Show or Movie'];
const defaults={
  // Older clients wrote their automatic defaults to disk. Only an explicit
  // Windows choice may opt a desktop into fullscreen mode changes.
  windowsMatchRate:false,windowsMatchResolution:false,windowsMatchRange:false,windowsSwitchDelay:5,
  playerChanges:'{}',shaderScope:scopes[0],speedScope:scopes[0],fitScope:scopes[0],syncScope:scopes[0],zoomScope:scopes[0],
  h264:true,hevc:true,vp9:true,av1:true,mpeg2video:true,vc1:true,encode:'H.264',hdr:true,matchResolution:true,displayDefaults:true,downloadLocation:'Downloads',askDownload:true,trackChanges:'{}',trackScope:'Session',onlyDirect:false,vp8:true,mpvConfig:'',skipIntro:false,skipCredits:false,skipIntroMode:'Button',skipCreditsMode:'Button',loudness:false,alwaysOnTop:false,playerNavigation:true,maxVolume:100,skipDelay:0,bufferSeconds:0,
  fireTvChroma:false,forceTv:false,rotationLock:false,wifiOnly:false,removeWatched:false,offlineStorage:'Internal',cellularLimit:0,swipeBrightness:true,swipeVolume:true,pinchZoom:true,rememberBrightness:false,autoPip:true,relayUrl:'',shortcuts:'{}',allowCasting:true,customBackground:'#121722',customSurface:'#1D1D1E',customOutline:'#434349',customText:'#FFFFFF',customMuted:'#BCBCBC',customAccent:'#FFA124',homeDensity:0,shuffleBeginning:false,mpvPresets:'[]',disableDolbyVision:false,passthrough:true,dvProcessing:'Auto',autoFormats:true,ac3:true,eac3:true,truehd:true,dts:true,'dts-hd':true,
  directSurface:true,matchRate:true,videoDelivery:'Automatic',quality:8,directAudio:true,
  homeArtwork:'Posters',episodePoster:'Series',seasonPosters:true,showYear:true,logos:true,heroArt:true,showGenres:true,
  clockMode:'System',guideNumbers:true,guideSummary:true,showFormat:true,
  subtitleFont:'Roboto',subtitleSpacing:0,subtitleShadow:0,subtitleScale:100,
  matchRange:false,hdrMapping:'Compositor',linuxHdrPeak:'Auto',hdrConversion:'Auto',toneMap:'Auto',targetPeak:0,debBand:false,subtitlePos:100,
  pinned:false,labels:false,counts:false,fullCards:false,serverLabel:false,includeSpecials:true,specialsOrder:'Server order',subtitleSearch:'English',globalShader:'Off',ambient:false,shaderPresets:'[]',musicQuality:'Original',musicVolume:100,resumeMusic:true,musicSession:'',externalPlayer:'Felzy',reportCrashes:false,appLocale:'auto',discord:false,globalHubs:true,groupServers:false,unwatchedCounts:true,favoritesOnly:false,favorites:'[]',
  largeSeek:30,showEndTime:true,showChapterTitle:true,showPlaybackPercent:false,chapterMarkers:true,centerBoost:0,switchDelay:0,chapterFallback:false,introTitles:'/\\bintro\\b|\\bintroduction\\b|\\bopening\\b|^op\\s?\\d*$/',creditTitles:'/\\boutro\\b|\\bcredits?\\b|\\bending\\b|^ed\\s?\\d*$/',quietPause:true,clickPause:false,playInfo:false,hideInfo:true,debug:false,backup:'',
  renderSize:720,scaler:'Default',dither:false,interpolation:false,
  layout:'Grid',sleep:0,startup:'Home',checkAtStartup:false,fullscreen:false,ask:false,autoplay:true,countdown:8,match:true,theme:'OLED',effects:true,focus:'White',density:2,spacing:'Normal',
  summaries:true,scores:true,progress:true,watched:true,episode:true,spoilers:false,explore:true,
  continueAction:'Details',episodeAction:'Details',letterDelay:'1 second',view:'Browse',buffer:6,
  versionChoice:'Server Default',showStart:'First Unwatched Episode',resumeBehavior:'Resume from Current Position',rewind:0,seek:10,speed:1,fit:'Contain',volume:100,audio:'Server Selected',subtitle:'Server Selected',trackDefaults:1,followServer:false,remember:false,
  font:38,text:'White',bold:false,italic:false,background:'Black',opacity:0,border:2,outline:'Black',
  position:'Bottom',margins:true,ass:'No',hardware:true,normalize:false,channels:'Auto',
  androidCacheMode:'Automatic',cacheBack:50,deinterlace:false,deinterlaceMode:'Off',videoDim:0,cache:32,timeout:15,controls:5,subtitleDelay:0,audioDelay:0,closeFullscreen:false,playbackFullscreen:false,playbackMonitor:'current'
};

function validRelay(url) {
  return typeof url==='string'&&url.length<=240&&/^https:\/\/[a-z0-9.-]+(?::[0-9]{1,5})?(?:\/[a-z0-9._~/-]*)?$/i.test(url);
}
function shortcutMap(raw) {
  const keys={up:'ArrowUp',down:'ArrowDown',left:'ArrowLeft',right:'ArrowRight',select:'Enter',back:'Escape',toggle:'Space',full:'F11'};
  let saved;
  try {saved=JSON.parse(raw);}catch{}
  const valid=value=>typeof value==='string'&&/^[A-Z0-9]$/.test(value);
  for(const action of Object.keys(keys))if(valid(saved?.[action]))keys[action]=saved[action];
  // Keep existing letter assignments ahead of newly introduced defaults.
  const extra={playbackInfo:'I',nextAudio:'A',nextSubtitle:'S'};
  for(const action of Object.keys(extra)){
    const key=saved?.[action];
    if(valid(key)&&!Object.values(keys).includes(key))keys[action]=key;
  }
  for(const [action,key] of Object.entries(extra))keys[action]??=Object.values(keys).includes(key)?'':key;
  return keys;
}
function shortcutAction(key,raw) {
  const match=key===' '?'Space':key.length===1?key.toUpperCase():key;
  if(match==='Backspace')return 'back';
  if(match==='MediaPlayPause')return 'toggle';
  const keys=shortcutMap(raw);
  return Object.entries(keys).find(([,v])=>v&&v===match)?.[0]||
    (match==='F'&&keys.full==='F11'?'full':undefined);
}
function validMpvLine(line) {
  return /^(?:(?:deband|deinterlace|temporal-dither|correct-downscaling|linear-downscaling|sigmoid-upscaling)=(?:yes|no)|(?:brightness|contrast|saturation|hue|gamma|sharpness)=-?(?:100|[0-9]{1,2})|demuxer-readahead-secs=[1-9][0-9]?|(?:scale|cscale|dscale)=(?:bilinear|bicubic|lanczos|spline36))$/.test(line);
}
function titleCase(s) {
  return s.replace(/[A-Za-z]+(?:['’][a-z]+)*/g,(w,i)=>i&&['a','an','and','at','for','from','in','of','on','or','to','with'].includes(w)?w:w[0].toUpperCase()+w.slice(1));
}
const paletteKeys={bg:'customBackground',surface:'customSurface',outline:'customOutline',text:'customText',textMuted:'customMuted',accent:'customAccent'};
function themePalette(p){
  if(p.theme!=='Custom')return null;
  return Object.fromEntries(Object.entries(paletteKeys).map(([name,key])=>[name,/^#[0-9a-f]{6}$/i.test(p[key])?p[key]:defaults[key]]));
}
// Export only portable controls, never account bindings, local paths, playback
// history, grants, relay addresses or a setting that deletes downloaded files.
function portableControls(platform,mobile){
  const pages=settingsPages(platform,true,[],[],mobile);
  const controls=new Map(),seen=new Set();
  function walk(page){
    if(!pages[page]||seen.has(page))return;
    seen.add(page);
    for(const row of pages[page].filter(Boolean)){
      if(row.go)walk(row.go);
      if(row.key&&!['checkAtStartup','externalPlayer','reportCrashes','discord','offlineStorage','removeWatched','allowCasting','debug','playbackMonitor','startup','maxVolume','volume'].includes(row.key))
        controls.set(row.key,row.choices||[true,false]);
    }
  }
  walk('Settings');
  return controls;
}
function exportPreferences(current,platform,mobile){
  const baseline=preferencesFor({},platform,mobile),values={};
  for(const [key,choices] of portableControls(platform,mobile))
    if(current[key]!==baseline[key]&&(choices.includes(current[key])||(key==='text'&&isHexColor(current[key]))))values[key]=current[key];
  if(current.theme==='Custom')Object.assign(values,Object.fromEntries(Object.values(paletteKeys).map(k=>[k,current[k]])));
  return JSON.stringify({felzy:1,values});
}
function importPreferences(text,current,platform,mobile){
  if(typeof text!=='string'||text.length>16384)throw Error('Invalid settings');
  const {felzy,values}=JSON.parse(text);
  if(felzy!==1||!values||typeof values!=='object'||Array.isArray(values))throw Error('Invalid settings');
  const fields=portableControls(platform,mobile),next={...current};
  if(values.episodePoster==='Thumbnail'){
    values.homeArtwork='Thumbnails';
    delete values.episodePoster;
  }
  for(const [key,value] of Object.entries(values)){
    if(Object.values(paletteKeys).includes(key)){
      if(typeof value!=='string'||!/^#[a-f0-9]{6}$/i.test(value))throw Error('Invalid color');
    }else{
      if(!fields.has(key))continue;
      if(!fields.get(key).includes(value)&&!(key==='text'&&isHexColor(value)))throw Error('Invalid choice');
    }
    next[key]=value;
  }
  return preferencesFor(next,platform,mobile);
}
const shaderChoices=['Off','Sharpen','Denoise','NVScaler','ArtCNN','ArtCNN Denoise','Anime4K','Anime4K Restore',
  ...['Fast','High Quality'].flatMap(tier=>['A','B','C','A+A','B+B','C+A'].map(mode=>'Anime4K '+tier+' · '+mode))];
function legacyShader(id){
  const known={none:'Off',nvscaler:'NVScaler',artcnn_c4f16_neutral:'ArtCNN',artcnn_c4f16_dn:'ArtCNN Denoise'};
  const match=/^anime4k_(fast|hq)_mode(A|B|C|AA|BB|CA)$/.exec(id);
  if(match)return 'Anime4K '+(match[1]==='fast'?'Fast':'High Quality')+' · '+match[2].split('').join('+');
  return shaderChoices.includes(known[id])?known[id]:'Off';
}
function shaderPresets(raw){
  try{return JSON.parse(raw).filter(row=>typeof row?.name==='string'&&row.name.length>0&&row.name.length<=40&&
    shaderChoices.includes(row.globalShader)&&['Default','Bilinear','Bicubic','Lanczos'].includes(row.scaler)&&
    typeof row.debBand==='boolean'&&typeof row.dither==='boolean'&&typeof row.ambient==='boolean').slice(0,8);}
  catch{return [];}
}
const translations=/* shared-i18n */{};
const locales={auto:'System Default',en:'English',az:'Azərbaycanca',bg:'Български',da:'Dansk',de:'Deutsch',es:'Español',fr:'Français',hu:'Magyar',it:'Italiano',ja:'日本語',kk:'Қазақша',ko:'한국어',nb:'Norsk bokmål',nl:'Nederlands',pl:'Polski',pt:'Português (Brasil)','pt-PT':'Português (Portugal)',ru:'Русский',sv:'Svenska',tr:'Türkçe',uz:'Oʻzbekcha',zh:'简体中文','zh-Hant':'繁體中文'};
function translator(locale){
  if(!locale||locale==='auto'){
    try{locale=Intl.DateTimeFormat().resolvedOptions().locale;}catch{locale='en';}
  }
  const tag=/^zh-(TW|HK|MO|Hant)/i.test(locale)?'zh-Hant':locale;
  const table=translations[tag]||translations[String(tag).split('-')[0]];
  return label=>typeof label==='string'&&table&&Object.prototype.hasOwnProperty.call(table,label.toLowerCase())?table[label.toLowerCase()]:label;
}
function validAudioDevice(value){
  return typeof value==='string'&&value.length<=256&&/^[a-zA-Z0-9_-]+(?:\/[^\x00-\x1f\x7f]+)?$/.test(value);
}
const deviceRules={.../* device-rules */{},match_refresh_rate:['matchRate'],match_dynamic_range:['matchRange'],
  auto_check_updates_on_startup:['checkAtStartup'],start_in_fullscreen:['fullscreen'],exit_fullscreen_on_player_close:['closeFullscreen'],
  player_always_on_top:['alwaysOnTop'],hdr_tone_mapping:['hdrMapping',{player:'Player',compositor:'Compositor'}],
  audio_output_device:[]};
function previousDevice(rows,platform){
  const values={};
  for(const [old,rule] of Object.entries(deviceRules)){
    const value=rows?.[old];
    if(value==null)continue;
    const [key,choices,high]=rule;
    if(!key){
      if(old==='default_playback_speed'){
        if(Number.isFinite(value)&&value>=0.25&&value<=3)values.speed=value;
      }else if(old==='custom_theme_palette'){
        if(value&&typeof value==='object'&&!Array.isArray(value))values[old]=value;
      }else if(typeof value==='boolean'||Number.isFinite(value)||typeof value==='string'&&value.length<=64)values[old]=value;
    }else if(rule.length===1){
      if(typeof value==='boolean')values[platform==='ios'&&key==='matchRate'?'match':key]=value;
      else if(key==='effects'&&['full','reduced'].includes(value))values.effects=value==='full';
    }else if(rule.length===3){
      if(Number.isInteger(value))values[key]=Math.min(high,Math.max(choices,value));
    }else{
      const token=String(value).toLowerCase().replace(/_/g,'');
      if(Object.prototype.hasOwnProperty.call(choices,token))values[key]=choices[token];
    }
  }
  const converted=preferencesFor(values,platform);
  const targets={audio_output_device:['audioDevice'],app_locale:['appLocale'],music_quality_preset:['musicQuality'],music_volume:['musicVolume'],
    subtitle_search_language:['subtitleSearch'],global_shader_preset:['globalShader'],disable_dolby_vision:['disableDolbyVision'],
    custom_theme_palette:Object.keys(defaults).filter(k=>k.startsWith('custom')),auto_skip_intro:['skipIntro','skipIntroMode'],
    auto_skip_credits:['skipCredits','skipCreditsMode'],skip_intro_mode:['skipIntro','skipIntroMode'],skip_credits_mode:['skipCredits','skipCreditsMode']};
  const result={};
  for(const name of Object.keys(values)){
    for(const key of targets[name]||[name]){
      if(Object.prototype.hasOwnProperty.call(defaults,key)&&typeof converted[key]===typeof defaults[key])result[key]=converted[key];
    }
  }
  return result;
}
function preferencesFor(saved,platform,mobile=false) {
  const p={...defaults,...(!mobile&&platform!=='web'?{versionChoice:'Highest Bitrate',switchDelay:-1}:{}),...(mobile?{episodePoster:"Season"}:{}),...(platform==='ios'?{buffer:2}:{}),...saved};
  if(p.episodePoster==='Thumbnail'){
    p.homeArtwork='Thumbnails';
    p.episodePoster=mobile?'Season':'Series';
  }
  delete p.spoilerThumbnails;
  delete p.hideHomeSpoilerText;
  if(saved?.specialsOrder==null)p.specialsOrder=({airDate:'Air date',specialsLast:'Specials last'})[saved?.specials_ordering]||'Server order';
  if(platform==='web'&&saved?.windowsSwitchDelay==null&&[1,2,3,5,8,10].includes(saved?.switchDelay))
    p.windowsSwitchDelay=saved.switchDelay;
  if(saved?.globalShader==null)p.globalShader=legacyShader(saved?.global_shader_preset);
  if(saved?.musicQuality==null)p.musicQuality=({high:'320 kbps',medium:'192 kbps',low:'128 kbps'})[saved?.music_quality_preset]||'Original';
  if(saved?.musicVolume==null&&Number.isFinite(saved?.music_volume))p.musicVolume=Math.min(100,Math.max(0,saved.music_volume));
  const search=codes.findIndex(v=>v.split('|').includes(saved?.subtitle_search_language));
  if(!saved?.subtitleSearch&&search>0)p.subtitleSearch=languages[search];
  const tag=saved?.appLocale??saved?.app_locale;
  const locale=tag==='ptPt'?'pt-PT':tag==='zhHant'?'zh-Hant':tag;
  p.appLocale=Object.keys(locales).includes(locale)?locale:'auto';
  const device=saved?.audioDevice??saved?.audio_output_device;
  p.audioDevice=platform==='web'&&validAudioDevice(device)?device:'';
  const palette=saved?.custom_theme_palette;
  if(palette&&Object.keys(paletteKeys).every(name=>/^#?(?:[0-9a-f]{2})?[0-9a-f]{6}$/i.test(palette[name]))){
    for(const [name,key] of Object.entries(paletteKeys))if(saved[key]==null)p[key]='#'+palette[name].slice(-6);
    if(!saved.theme&&saved.theme_mode==='custom')p.theme='Custom';
  }
  if(saved?.hdrMapping==null&&saved?.hdr_tone_mapping==='player')p.hdrMapping='Player';
  if(saved?.hdrConversion==null)p.hdrConversion=({device:'Device',player:'Player'})[saved?.hdr_sdr_conversion]||'Auto';
  if(!saved?.deinterlaceMode)p.deinterlaceMode=({off:'Off',video:'Video',film:'Film'})[saved?.deinterlace_mode]||(p.deinterlace?'Video':'Off');
  if((platform==='android'||platform==='web')&&saved?.autoPip==null)p.autoPip=false;
  if(saved?.relayUrl==null&&validRelay(saved?.watch_party_relay_url))p.relayUrl=saved.watch_party_relay_url;
  // Older builds serialized Off even when the user never chose a track.
  if(!saved?.trackDefaults&&p.subtitle==='Off')p.subtitle='Server Selected';
  if(p.audio==='Automatic')p.audio='Server Selected';
  // Imports can contain pre-React keys. Explicit current choices always win.
  const previous={
    resumeMusic:'resume_music_on_launch',ambient:'ambient_lighting',includeSpecials:'download_include_specials',globalHubs:'use_global_hubs',followServer:'follow_server_track_selections',shuffleBeginning:'shuffle_starts_from_beginning',loudness:'audio_normalization',playerNavigation:'video_player_navigation_enabled',alwaysOnTop:'player_always_on_top',forceTv:'force_tv_mode',rotationLock:'rotation_locked',wifiOnly:'download_on_wifi_only',swipeBrightness:'gesture_brightness_swipe',swipeVolume:'gesture_volume_swipe',
    pinchZoom:'gesture_pinch_to_zoom',rememberBrightness:'remember_brightness_level',autoPip:'auto_pip',allowCasting:'allow_casting',matchRate:platform==='android'?'match_content_frame_rate':'match_refresh_rate',
    hdr:'enable_hdr',matchRange:'match_dynamic_range',matchResolution:'match_content_resolution',disableDolbyVision:'disable_dolby_vision',
    passthrough:'audio_passthrough',normalize:'audio_downmix_normalize',margins:'subtitle_use_margins',
    skipIntro:'auto_skip_intro',skipCredits:'auto_skip_credits'
  };
  for(const [key,old] of Object.entries(previous)){
    if(typeof saved?.[key]!=='boolean'&&typeof saved?.[old]==='boolean')p[key]=saved[old];
  }
  for(const [key,old,min,max] of [['font','subtitle_font_size',10,80],['border','subtitle_border_size',0,5],
    ['subtitlePos','subtitle_position',0,150],['skipDelay','auto_skip_delay',0,30]]){
    const value=saved?.[old];
    if(saved?.[key]==null&&Number.isInteger(value)&&value>=min&&value<=max)p[key]=value;
  }
  for(const [key,old] of [['skipIntro','skip_intro_mode'],['skipCredits','skip_credits_mode']]){
    const mode=key+'Mode';
    const previous={off:'Off',button:'Button',auto:'Automatic'}[String(saved?.[old]).toLowerCase()];
    p[mode]=['Off','Button','Automatic'].includes(saved?.[mode])?saved[mode]:
      (typeof saved?.[key]!=='boolean'&&previous)|| (p[key]===true?'Automatic':'Button');
    p[key]=p[mode]==='Automatic';
  }
  if(platform==='android'&&saved?.dvProcessing==null&&p.disableDolbyVision)p.dvProcessing='HDR fallback';
  if(platform==='android'&&!saved?.androidCacheMode) {
    // Older releases serialized the 32 MiB default even when untouched.
    p.androidCacheMode=saved?.cache&&saved.cache!==32?'Manual':'Automatic';
  }
  return p;
}
function hideSpoilersFor(item,preferences) {
  return preferences.spoilers && item.kind==='episode' && !item.watched;
}
function cardArtwork(kind,preferences,home,episodeRow) {
  if(home && preferences.homeArtwork==='Thumbnails' && ['movie','show','season','episode'].includes(kind))
    return 'Thumbnail';
  if(kind==='episode')return episodeRow?'Thumbnail':preferences.episodePoster;
  if(kind==='season')return 'Season';
}
function settingsPages(platform,plex,libraries,displays=[],mobile=false,services=false,canSwitchIcon=false,platformName='',fireCube3=false,vc1Hardware=false) {
  const windows=platform==='web'&&platformName==='Windows';
  const monitors=Object.fromEntries(displays.map(d=>[d.id,d.label]));
  const android=platform==='android',desktop=platform==='web';
  const field=(title,key,choices,unit='')=>({title:titleCase(title),key,choices,unit});
  const action=(title,go=title)=>({title:go==='mpvConfig'?title:titleCase(title),go});
  const lag=[-2,-1,-0.5,-0.25,0,0.25,0.5,1,2];
  return {
    Settings:[
      action('General'),action('Appearance'),action('Video & Audio'),action('Subtitles'),
      action('Account preferences'),action('Manage Libraries'),services&&action('Services'),action('Advanced'),action('About')
    ],
    Music:[
      field('Music quality','musicQuality',['Original','320 kbps','192 kbps','128 kbps']),
      field('Music volume','musicVolume',Array.from({length:21},(_,i)=>5*i),'%'),
      field('Remember music position','resumeMusic')
    ],
    General:[
      {...field('Language','appLocale',Object.keys(locales)),labels:locales},
      field('Startup Section','startup',['Home',...libraries]),
      field('Ask for profile on app open','ask'),field('Allow casting to this device','allowCasting'),
      (desktop||android)&&field('Force TV mode after restart','forceTv'),
      mobile&&field('Lock orientation during playback','rotationLock'),
      mobile&&action('Touch controls'),(mobile||android)&&action('Offline video'),
      (mobile||desktop&&platformName==='macOS')&&field('Automatic picture in picture','autoPip'),
      action('Watch Together relay','relayUrl'),desktop&&action('Keyboard shortcuts','shortcuts'),
      (platform==='ios'||(android&&canSwitchIcon))&&action('App icon','appIcon'),
      desktop&&field('Share playing titles with Discord','discord'),
      desktop&&field('Start in fullscreen','fullscreen'),
      desktop&&field('Check for updates on startup','checkAtStartup'),desktop&&action('Downloads'),
    ],
    'Touch controls':[
      field('Swipe left side for brightness','swipeBrightness'),field('Remember brightness','rememberBrightness'),
      field('Swipe right side for volume','swipeVolume'),field('Pinch to zoom','pinchZoom')
    ],
    'Offline video':[
      field('Include specials in show downloads','includeSpecials'),
      android&&field('Download storage','offlineStorage',['Internal','External app storage']),
      field('Download on Wi-Fi only','wifiOnly'),field('Remove completed downloads after sync','removeWatched')
    ],
    Appearance:[
      field('Theme','theme',['OLED','Charcoal','Midnight','Forest','Plum','Slate','Custom']),action('Custom palette'),action('Layout'),
      field('Hide spoilers for unwatched episodes','spoilers'),action('Home Artwork'),action('Card details'),action('Navigation'),plex&&action('Live TV'),
      field('Focus ring','focus',['White','Yellow','Cyan']),field('Visual Effects','effects')
    ],
    'Custom palette':[
      action('Background','customBackground'),action('Surface','customSurface'),action('Outline','customOutline'),
      action('Text','customText'),action('Secondary text','customMuted'),action('Accent','customAccent')
    ],
    'Live TV':[field('Start with favorites','favoritesOnly'),action('Edit favorite channels','favorites'),
      field('Channel numbers','guideNumbers'),field('Program descriptions','guideSummary'),
      field('Time format','clockMode',['System','12-hour','24-hour'])],
    Layout:[
      field('Default library view','view',['Browse','Recommended','Collections']),
      field('Library layout','layout',['Grid','List']),field('Card density','density',[1,2,3,4]),
      desktop&&{...field('Home density','homeDensity',[0,1,2,3,4]),labels:{0:'Follow library',1:'1',2:'2',3:'3',4:'4'}},field('Grid Spacing','spacing',['Compact','Normal','Wide']),field('Fit full Home cards','fullCards'),
      field('Show item counts','counts')
    ],
    'Home Artwork':[
      field('Home screen artwork','homeArtwork',['Posters','Thumbnails']),
      field('Episode poster style','episodePoster',['Season','Series']),
      field('Show title logos','logos'),
      field('Background artwork','heroArt')
    ],
    'Card details':[
      field('Show progress','progress'),field('Show watched indicators','watched'),
      field('Show Episode Number on Cards','episode'),field('Show summaries','summaries'),
      field('Show ratings','scores'),field('Release year','showYear'),field('Genres','showGenres'),
      field('Media format','showFormat')
    ],
    Navigation:[
      field('Keep sidebar open','pinned'),field('Show navigation labels','labels'),
      plex&&field('Use global Home hubs','globalHubs'),
      field('Show Explore tab','explore'),field('Show Unwatched Counts','unwatchedCounts'),
      field('Group Libraries by Server','groupServers'),field('Show service name','serverLabel')
    ],
    'Video & Audio':[
      action('Video output'),action('Audio'),action('Playback controls'),action('Behavior'),
      action('Auto-Play & Skip'),action('Video processing'),action('Quality & codecs')
    ],
    Behavior:[
      field('Resume Behavior','resumeBehavior',['Resume from Current Position','Prompt','Always Start from the Beginning']),
      field('Rewind on resume','rewind',[0,2,5,10,15,30],' s'),
      field('Continue Watching action','continueAction',['Details','Play']),
      field('Episode action','episodeAction',['Details','Play']),
      field('Specials ordering','specialsOrder',['Server order','Air date','Specials last']),
      (android||desktop||mobile)&&field('Video player','externalPlayer',desktop?['Felzy','VLC','mpv','Choose application']:android?['Felzy','VLC','mpv','mpvrx','MX Player','Just Player','System chooser']:['Felzy','Open downloaded file in…']),
      field('Open Shows At','showStart',['First Unwatched Episode','Show Overview']),
      field('Start shuffled titles from the beginning','shuffleBeginning'),field('Default Version','versionChoice',['Highest Bitrate','Server Default']),
      action('Remember Player Changes'),
      desktop&&displays.length>0&&{...field('Playback Monitor','playbackMonitor',['current',...displays.map(d=>d.id)]),labels:{current:'Current Monitor',...monitors}},
      desktop&&displays.length>0&&field('Start Playback in Fullscreen','playbackFullscreen'),
      desktop&&field('Always on top during playback','alwaysOnTop'),desktop&&field('Exit fullscreen after playback','closeFullscreen')
    ],
    'Remember Player Changes':[
      field('Remember Track Selections','remember'),
      field('Keep Selections','trackScope',['Session','On Device']),
      field('Playback Speed','speedScope',scopes),field('Aspect Ratio','fitScope',scopes),
      field('Zoom','zoomScope',scopes),field('Audio & Subtitle Sync','syncScope',scopes),
      (desktop||android)&&field('Shaders','shaderScope',scopes)
    ],
    'Auto-Play & Skip':[
      field('Auto-play next episode','autoplay'),field('Play next countdown','countdown',[3,5,8,10,15,30],' s'),
      field('Skip Intro','skipIntroMode',['Off','Button','Automatic']),field('Skip Credits','skipCreditsMode',['Off','Button','Automatic']),
      field('Auto-Skip Delay','skipDelay',[0,3,5,10,15],' s'),
      field('Use Chapter Names for Missing Markers','chapterFallback'),
      action('Intro Chapter Names','introTitles'),action('Credits Chapter Names','creditTitles')
    ],
    'Quality & codecs':[
      field('Only Direct Play','onlyDirect'),
      field('Video delivery','videoDelivery',desktop||android?['Automatic','Transcode']:['Automatic','Direct stream','Transcode']),
      mobile&&{...field('Cellular streaming limit','cellularLimit',[0,2,4,8,12,20],' Mbps'),labels:{0:'Use regular settings'}},
      field('Transcode limit','quality',android?[2,3,4,8,10,12,20]:[2,4,8,12,20,40],' Mbps'),
      desktop&&field('Transcode codec','encode',['H.264','HEVC']),
      platform==='ios'&&field('Allow audio stream copy','directAudio'),
      (desktop||android)&&action('Hardware codecs'),action('Music')
    ],
    'Hardware codecs':[
      field('H.264','h264'),field('HEVC','hevc'),field('AV1','av1'),field('VP9','vp9'),
      android&&field('VP8','vp8'),field('MPEG-2','mpeg2video'),(desktop||(android&&vc1Hardware))&&field('VC-1','vc1')
    ],
    'Video output':[
      mobile&&platform==='ios'&&field('Aspect Ratio','fit',['Contain','Cover']),
      windows?field('Match frame rate in fullscreen','windowsMatchRate'):(android||desktop)&&field('Match content frame rate','matchRate'),
      !mobile&&platform==='ios'&&field('Match Frame Rate & Dynamic Range','match'),
      windows?displays.length===1&&field('Match resolution in fullscreen','windowsMatchResolution'):!mobile&&(android||desktop)&&field('Match resolution','matchResolution'),
      (!mobile||android)&&(desktop?field('Display Switch Delay',windows?'windowsSwitchDelay':'switchDelay',[0,1,2,3,5,8,10],' s'):{
        ...field('Display Switch Delay','switchDelay',[-1,0,1,2,3,5,8,10]),
        labels:{[-1]:'Auto',0:'No Extra Delay',1:'1 s',2:'2 s',3:'3 s',5:'5 s',8:'8 s',10:'10 s'}
      }),
      (desktop||android)&&field('HDR output','hdr'),
      windows&&field('Match dynamic range in fullscreen','windowsMatchRange'),
      desktop&&platformName==='Linux'&&field('HDR tone mapping by','hdrMapping',['Compositor','Player']),
      desktop&&platformName==='Linux'&&field('HDR peak detection','linuxHdrPeak',['Auto','Off']),
      android&&field('HDR to SDR conversion','hdrConversion',['Auto','Device','Player']),
      platform==='ios'&&!mobile&&field('Disable Dolby Vision','disableDolbyVision'),
      desktop&&field('Dolby Vision processing','dvProcessing',['Auto','HDR fallback']),
      android&&field('Dolby Vision processing','dvProcessing',['Auto','Original','Profile 8.1','HDR fallback']),
      (android||desktop)&&field(desktop?'Direct GPU decoding':'Direct video surface','directSurface')
    ],
    'Video processing':[
      !(mobile&&platform==='ios')&&field('Aspect Ratio','fit',['Contain','Cover']),field('Hardware Decoding','hardware'),
      field('Deinterlace','deinterlaceMode',['Off','Video','Film']),
      ...(android||desktop?[
        field('Default shader','globalShader',shaderChoices),
        field('Ambient lighting','ambient'),action('Custom shader presets','shaderPresets'),
        field('Video scaler','scaler',['Default','Bilinear','Bicubic','Lanczos']),
        field('HDR tone mapping','toneMap',['Auto','Clip','Mobius','Reinhard','Hable']),
        field('Target peak brightness','targetPeak',[0,100,200,300,400,600,800,1000],' nits'),
        field('Frame interpolation','interpolation'),
        field('Debanding','debBand'),field('Temporal dithering','dither')]:[])
    ],
    'Playback controls':[
      field('Playback speed','speed',[0.5,0.75,1,1.25,1.5,1.75,2],'×'),
      field('Sleep timer','sleep',[0,15,30,45,60,90,120],' min'),
      field('Seek interval','seek',[5,10,15,20,30,60],' s'),
      field('Large seek interval','largeSeek',[15,30,60,90,120,300],' s'),
      desktop&&field('Navigate player with arrow keys','playerNavigation'),desktop&&field('Click to pause or resume','clickPause'),
      field('Keep Controls Hidden on Pause and Play','quietPause'),
      field('Hide controls after','controls',[3,5,8,10,15],' s'),field('Show Finish Time','showEndTime'),
      field('Show Playback Percentage','showPlaybackPercent'),
      field('Show Chapter Markers','chapterMarkers'),field('Show Chapter Title','showChapterTitle')
    ],
    Audio:[
      field('Preferred audio','audio',['Server Selected',...languages.slice(1)]),
      field('Volume','volume',[10,25,50,75,90,100,125,150,175,200,225,250,275,300],'%'),field('Audio delay','audioDelay',lag,' s'),
      desktop&&action('Audio output device','audioDevice'),
      (android||desktop)&&action('Audio passthrough'),
      platform==='ios'&&!mobile&&field('Audio passthrough','passthrough'),
      field('Audio channel limit','channels',['Auto','Stereo','5.1','7.1']),
      field('Follow server track selections','followServer'),field('Normalize downmix','normalize'),field('Loudness normalization','loudness'),
      field('Maximum volume','maxVolume',[100,125,150,175,200,225,250,275,300],'%'),
      field('Stereo Center Boost','centerBoost',[0,1,2,3,4,5,6,9,12],' dB')
    ],
    'Audio passthrough':[
      field('Audio passthrough','passthrough'),field('Automatic formats','autoFormats'),
      ...[
        field('Dolby Digital (AC-3)','ac3'),field('Dolby Digital Plus (E-AC-3)','eac3'),
        field('Dolby TrueHD','truehd'),field('DTS','dts'),field('DTS-HD','dts-hd')
      ].map(row=>({...row,manualFormat:true}))
    ],
    Subtitles:[
      field('Preferred subtitles','subtitle',['Server Selected','Off','First available',...languages.slice(1)]),
      field('Subtitle delay','subtitleDelay',lag,' s'),action('Text style'),action('Border and background'),
      plex&&field('Subtitle search language','subtitleSearch',languages.slice(1)),
      field('Subtitle size reference','renderSize',[480,720,1080,1440,2160],'p'),
      field('ASS Override','ass',['No','Yes','Force'])
    ],
    'Text style':[
      field('Font Size','font',[24,30,34,38,42,48,54,64]),
      field('Text Color','text',['White','Medium Grey','Yellow','Cyan','Black']),field('Bold','bold'),
      field('Italic','italic'),field('Position','position',['Bottom','Center','Top']),
      field('Use margins','margins'),action('Typography')
    ],
    Typography:[
      (android||desktop)&&field('Font family','subtitleFont',desktop?['Roboto','Arial','Consolas','Georgia']:['Roboto','Noto Sans','Droid Sans Mono','Noto Serif']),
      field('Text scale','subtitleScale',[75,90,100,110,125,150,175,200],'%'),
      field('Vertical position','subtitlePos',[50,60,70,75,80,85,90,95,100],'%'),
      field('Character spacing','subtitleSpacing',[0,1,2,3,4]),
      field('Shadow distance','subtitleShadow',[0,1,2,3,4,5])
    ],
    'Border and background':[
      field('Border size','border',[0,1,2,3,4,5]),
      field('Border color','outline',['Black','White','Grey']),
      field('Background color','background',['Black','White','Grey']),
      field('Background opacity','opacity',[0,25,50,75,100],'%')
    ],
    Downloads:[field('Include specials in show downloads','includeSpecials'),field('Download on Wi-Fi only','wifiOnly'),field('Move finished downloads to trash after playback','removeWatched'),field('Download Location','downloadLocation',['Downloads','Videos']),field('Ask Where to Save','askDownload'),action('Play Download','offline'),action('Open Download Folder','downloadFolder')],
    'Manage Libraries':[
      action('Edit Libraries','edit'),action('Edit Home Sections','editHome'),action('Refresh','refresh')
    ],
    Advanced:[
      platform==='android'&&fireCube3&&field('Use Fire TV AV picture filters','fireTvChroma'),
      action('Performance'),action('Diagnostics'),action('Settings backup'),
      action('Edit mpv.conf','mpvConfig'),action('mpv presets','mpvPresets'),action('Clear image cache','clearImages'),
      action('Reset settings','reset')
    ],
    Diagnostics:[
      crashEndpoint&&field('Send anonymous app error reports','reportCrashes'),
      action('Device information','device'),field('Show playback info','playInfo'),
      field('Auto-hide playback info','hideInfo'),field('Debug logging','debug'),
      action('View session log','logs'),action('Playback diagnostics','frames')
    ],
    'Settings backup':[action('Save on this device','backup'),action('Restore from device','restore'),action('Delete saved copy','deleteBackup'),
      action('Export changed settings','exportSettings'),action('Import settings','importSettings'),desktop&&action('Import beta 5 device settings','previousDevice')],
    Performance:[
      android&&field('Video Buffer','androidCacheMode',['Automatic','Manual']),
      platform==='ios'&&field('Forward Buffer','bufferSeconds',[0,5,10,15,30,60],' s'),
      (android||desktop)&&field(android?'Forward Buffer':'Video cache','cache',android?[16,32,48,64,100,150,200]:[16,32,48,64],' MiB'),
      android&&field('Back Buffer','cacheBack',[0,8,16,32,50,64],' MiB'),
      (android||desktop)&&field('Network timeout','timeout',[10,15,20,30],' s'),
      field('Poster buffer','buffer',[2,4,6,8,10],' rows'),
      field('Alphabet jump delay','letterDelay',['Select only','0.5 seconds','1 second','2 seconds'])
    ],
    About:[]
  };
}
// Read and write only fields offered by the current provider.
function accountFields(plex,labels) {
  const data=Object.fromEntries(labels.map(v=>v.split('=')));
  const fields=[];
  function add(key,title,choices,values=choices.map((_,i)=>String(i))) {
    if(!(key in data)) return;
    const raw=data[key],index=values.indexOf(raw);
    fields.push({key,title:titleCase(title),choices,values,index,display:choices[index]||raw||'Default'});
  }
  const languageValues=['',...codes.slice(1).map(v=>v.split('|')[plex?0:1])];
  const yes=['Off','On'];
  add(plex?'defaultAudioLanguage':'AudioLanguagePreference','Audio language',languages,languageValues);
  add(plex?'defaultSubtitleLanguage':'SubtitleLanguagePreference','Subtitle language',languages,languageValues);
  if(plex) {
    add('autoSelectAudio','Auto-select audio',yes);
    add('autoSelectSubtitle','Subtitle mode',['Manual','Smart','Always']);
    add('defaultSubtitleAccessibility','Accessibility',['Prefer non-SDH','Prefer SDH','Only SDH','Only non-SDH']);
    add('defaultSubtitleForced','Forced subtitles',['Prefer regular','Prefer forced','Only forced','Only regular']);
    add('watchedIndicator','Watched indicators',['None','Movies and shows','Movies','Shows']);
    add('mediaReviewsVisibility','Reviews',['Users and critics','Users','Critics','Nobody']);
  } else {
    add('SubtitleMode','Subtitle mode',['None','Default','Always','Only forced','Smart'],['None','Default','Always','OnlyForced','Smart']);
    for(const [key,title] of Object.entries({
      PlayDefaultAudioTrack:'Play default audio track',RememberAudioSelections:'Remember audio',
      RememberSubtitleSelections:'Remember subtitles',EnableNextEpisodeAutoPlay:'Auto-play next episode',
      enableRewatchingInNextUp:'Rewatching in Next Up',DisplayMissingEpisodes:'Show missing episodes',HidePlayedInLatest:'Hide played in Latest',DisplayCollectionsView:'Collections view'
    })) add(key,title,yes,['false','true']);
  }
  return fields;
}
// Only a fixed error category, OS and version may cross the reporting boundary.
// Never include exception text, filenames, stack traces, device IDs or media.
const registration=/^https:\/\/([a-z0-9]+)@([a-z0-9.-]+)\/(\d+)$/i.exec(/* crash-registration */'');
const crashEndpoint=registration?'https://'+registration[2]+'/api/'+registration[3]+'/store/?sentry_version=7&sentry_key='+registration[1]:'';
function reportCategory(name){
  return ['Error','TypeError','ReferenceError','RangeError','SyntaxError','URIError'].includes(name)?name:'Error';
}
function sendError(name,os,version,request=fetch){
  if(!crashEndpoint)return;
  const platform=['Windows','Linux','macOS','iOS','tvOS','Android','Android TV'].includes(os)?os:'Other';
  const release=/^\d+\.\d+\.\d+(?:-beta\.\d+(?:\.\d+)?)?$/.test(version)?version:'unknown';
  const category=reportCategory(name);
  const event={platform:'javascript',level:'error',message:'Unhandled '+category,release:'felzy@'+release,tags:{platform}};
  return request(crashEndpoint,{method:'POST',credentials:'omit',redirect:'error',
    headers:{'Content-Type':'application/json'},body:JSON.stringify(event)}).catch(()=>{});
}
let uninstallReport;
function captureErrors(enabled,platform,version,host=globalThis){
  uninstallReport?.();uninstallReport=null;
  if(!enabled||!crashEndpoint)return;
  let remaining=3;
  const record=e=>{
    if(remaining--<=0)return;
    try{
      const name=reportCategory(e?.name);
      if(platform==='web')host.fetch('/client-error',{method:'POST',body:name}).catch(()=>{});
      else sendError(name,platform,version,host.fetch.bind(host));
    }catch{}
  };
  if(platform==='web'){
    const listener=e=>{if(e.error)record(e.error);};
    host.addEventListener('error',listener);
    uninstallReport=()=>host.removeEventListener('error',listener);
  }else if(host.ErrorUtils?.getGlobalHandler){
    const errors=host.ErrorUtils,previous=errors.getGlobalHandler();
    if(typeof previous!=='function')return;
    const handler=(error,fatal)=>{if(fatal)record(error);previous(error,fatal);};
    errors.setGlobalHandler(handler);
    uninstallReport=()=>{if(errors.getGlobalHandler()===handler)errors.setGlobalHandler(previous);};
  }
}
module.exports={hideSpoilersFor,cardArtwork,isHexColor,subtitleColor,deviceRules,previousDevice,captureErrors,sendError,shaderPresets,searchLanguage:name=>codes[languages.indexOf(name)]?.split('|')[0]||'en',translator,validAudioDevice,exportPreferences,importPreferences,themePalette,validRelay,shortcutMap,shortcutAction,languageMatches,validMpvLine,defaults,titleCase,preferencesFor,settingsPages,trackIndex,colors,accountFields};
