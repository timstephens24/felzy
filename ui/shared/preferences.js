// Shared option definitions. Only advertise values that the current host consumes.
const languages=['Automatic','English','Spanish','French','German','Italian','Portuguese','Japanese','Korean','Chinese','Dutch','Arabic','Danish','Finnish','Hindi','Norwegian','Polish','Russian','Swedish','Turkish','Ukrainian'];
const codes=['','en|eng','es|spa','fr|fra|fre','de|deu|ger','it|ita','pt|por','ja|jpn','ko|kor','zh|zho|chi','nl|nld|dut','ar|ara','da|dan','fi|fin','hi|hin','no|nor','pl|pol','ru|rus','sv|swe','tr|tur','uk|ukr'];
function trackIndex(tracks,preference) {
  if(preference==='First available') return tracks.length?1:0;
  const n=languages.indexOf(preference);
  if(n<1) return 0;
  const pattern=new RegExp('\\b('+languages[n]+'|'+codes[n]+')\\b','i');
  return tracks.findIndex(name=>pattern.test(name))+1;
}
const colors={White:'#ffffff',Yellow:'#ffe467',Cyan:'#80eeff',Black:'#000000',Grey:'#777777'};
const scopes=['Don’t Save','Everywhere','Per Library','Per Show or Movie'];
const defaults={
  playerChanges:'{}',shaderScope:scopes[0],speedScope:scopes[0],fitScope:scopes[0],syncScope:scopes[0],zoomScope:scopes[0],
  h264:true,hevc:true,vp9:true,av1:true,mpeg2video:true,vc1:true,encode:'H.264',hdr:true,matchResolution:true,displayDefaults:true,downloadLocation:'Downloads',askDownload:true,trackChanges:'{}',trackScope:'Session',onlyDirect:false,vp8:true,mpvConfig:'',skipIntro:false,skipCredits:false,skipDelay:0,bufferSeconds:0,
  passthrough:true,dvProcessing:'Auto',autoFormats:true,ac3:true,eac3:true,truehd:true,dts:true,'dts-hd':true,
  directSurface:true,matchRate:true,videoDelivery:'Automatic',quality:8,directAudio:true,
  episodePoster:'Series',seasonPosters:true,showYear:true,logos:true,heroArt:true,showGenres:true,
  clockMode:'System',guideNumbers:true,guideSummary:true,showFormat:true,
  subtitleFont:'Roboto',subtitleSpacing:0,subtitleShadow:0,subtitleScale:100,
  toneMap:'Auto',targetPeak:0,debBand:false,subtitlePos:100,
  pinned:false,labels:false,counts:false,fullCards:false,serverLabel:false,groupServers:false,unwatchedCounts:true,favoritesOnly:false,favorites:'[]',
  largeSeek:30,showEndTime:true,showChapterTitle:true,showPlaybackPercent:false,chapterMarkers:true,centerBoost:0,switchDelay:0,chapterFallback:false,introTitles:'/\\bintro\\b|\\bintroduction\\b|\\bopening\\b|^op\\s?\\d*$/',creditTitles:'/\\boutro\\b|\\bcredits?\\b|\\bending\\b|^ed\\s?\\d*$/',quietPause:true,clickPause:false,playInfo:false,hideInfo:true,debug:false,backup:'',
  renderSize:720,scaler:'Default',dither:false,interpolation:false,
  layout:'Grid',sleep:0,startup:'Home',fullscreen:false,ask:false,autoplay:true,countdown:8,match:true,theme:'OLED',effects:true,focus:'White',density:2,spacing:'Normal',
  summaries:true,scores:true,progress:true,watched:true,episode:true,spoilers:false,explore:true,
  continueAction:'Details',episodeAction:'Details',letterDelay:'1 second',view:'Browse',buffer:6,
  versionChoice:'Server Default',showStart:'First Unwatched Episode',resumeBehavior:'Resume from Current Position',rewind:0,seek:10,speed:1,fit:'Contain',volume:100,audio:'Automatic',subtitle:'Off',remember:false,
  font:38,text:'White',bold:false,italic:false,background:'Black',opacity:0,border:2,outline:'Black',
  position:'Bottom',margins:true,ass:'No',hardware:true,normalize:false,channels:'Auto',
  androidCacheMode:'Automatic',cacheBack:50,deinterlace:false,cache:32,timeout:15,controls:5,subtitleDelay:0,audioDelay:0,closeFullscreen:false,playbackFullscreen:false,playbackMonitor:'current'
};

function validMpvLine(line) {
  return /^(?:(?:deband|deinterlace|temporal-dither|correct-downscaling|linear-downscaling|sigmoid-upscaling)=(?:yes|no)|(?:brightness|contrast|saturation|hue|gamma|sharpness)=-?(?:100|[0-9]{1,2})|demuxer-readahead-secs=[1-9][0-9]?|(?:scale|cscale|dscale)=(?:bilinear|bicubic|lanczos|spline36))$/.test(line);
}
function titleCase(s) {
  return s.replace(/[A-Za-z]+(?:['’][a-z]+)*/g,(w,i)=>i&&['a','an','and','at','for','from','in','of','on','or','to','with'].includes(w)?w:w[0].toUpperCase()+w.slice(1));
}
function preferencesFor(saved,platform,mobile=false) {
  const p={...defaults,...(!mobile&&platform!=='web'?{versionChoice:'Highest Bitrate',switchDelay:-1}:{}),...(mobile?{episodePoster:"Season"}:{}),...(platform==='ios'?{buffer:2}:{}),...saved};
  if(!saved?.displayDefaults) p.matchRate=p.matchResolution=true;
  if(platform==='android'&&!saved?.androidCacheMode) {
    // Older releases serialized the 32 MiB default even when untouched.
    p.androidCacheMode=saved?.cache&&saved.cache!==32?'Manual':'Automatic';
  }
  return p;
}
function settingsPages(platform,plex,libraries,displays=[],mobile=false) {
  const monitors=Object.fromEntries(displays.map(d=>[d.id,d.label]));
  const android=platform==='android',desktop=platform==='web';
  const field=(title,key,choices,unit='')=>({title:titleCase(title),key,choices,unit});
  const action=(title,go=title)=>({title:go==='mpvConfig'?title:titleCase(title),go});
  const lag=[-2,-1,-0.5,-0.25,0,0.25,0.5,1,2];
  return {
    Settings:[
      action('General'),action('Appearance'),action('Video & Audio'),action('Subtitles'),
      action('Manage Libraries'),desktop&&action('Downloads'),action('Manage Servers','servers'),
      action('Account preferences'),action('Advanced'),action('About')
    ],
    General:[
      field('Startup Section','startup',['Home',...libraries]),
      field('Ask for profile on app open','ask'),
      platform==='ios'&&action('App icon','appIcon'),
      desktop&&field('Start in fullscreen','fullscreen'),
    ],
    Appearance:[
      field('Theme','theme',['OLED','Charcoal','Midnight','Forest','Plum','Slate']),field('Visual Effects','effects'),
      field('Focus ring','focus',['White','Yellow','Cyan']),
      action('Layout'),action('Artwork'),action('Card details'),action('Navigation'),plex&&action('Live TV')
    ],
    'Live TV':[field('Start with favorites','favoritesOnly'),action('Edit favorite channels','favorites'),
      field('Channel numbers','guideNumbers'),field('Program descriptions','guideSummary'),
      field('Time format','clockMode',['System','12-hour','24-hour'])],
    Layout:[
      field('Library layout','layout',['Grid','List']),field('Card density','density',[1,2,3,4]),field('Grid Spacing','spacing',['Compact','Normal','Wide']),
      field('Default library view','view',['Browse','Recommended','Collections']),
      field('Fit full Home cards','fullCards'),field('Show item counts','counts')
    ],
    Artwork:[
      field('Episode poster style','episodePoster',['Series','Season','Thumbnail']),
      field('Show season posters','seasonPosters'),field('Show title logos','logos'),
      field('Background artwork','heroArt'),field('Hide spoilers','spoilers')
    ],
    'Card details':[
      field('Show Episode Number on Cards','episode'),field('Show watched indicators','watched'),
      field('Show progress','progress'),field('Show summaries','summaries'),field('Show ratings','scores'),
      field('Release year','showYear'),field('Genres','showGenres'),field('Media format','showFormat')
    ],
    Navigation:[field('Keep sidebar open','pinned'),field('Show navigation labels','labels'),
      field('Show service name','serverLabel'),field('Group Libraries by Server','groupServers'),
      field('Show Unwatched Counts','unwatchedCounts'),plex&&field('Show Explore tab','explore'),
    ],
    'Video & Audio':[
      action('Playback controls'),(!mobile||android)&&action('Video output'),action('Video processing'),action('Audio'),
      action('Quality & codecs'),action('Behavior'),action('Auto-Play & Skip')
    ],
    Behavior:[field('Default Version','versionChoice',['Highest Bitrate','Server Default']),
      field('Open Shows At','showStart',['First Unwatched Episode','Show Overview']),
      field('Resume Behavior','resumeBehavior',['Resume from Current Position','Prompt','Always Start from the Beginning']),
      action('Remember Player Changes'),field('Rewind on resume','rewind',[0,2,5,10,15,30],' s'),
      field('Continue Watching action','continueAction',['Details','Play']),field('Episode action','episodeAction',['Details','Play']),
      desktop&&displays.length>0&&{...field('Playback Monitor','playbackMonitor',['current',...displays.map(d=>d.id)]),labels:{current:'Current Monitor',...monitors}},
      desktop&&displays.length>0&&field('Start Playback in Fullscreen','playbackFullscreen'),
      desktop&&field('Exit fullscreen after playback','closeFullscreen')],
    'Remember Player Changes':[field('Playback Speed','speedScope',scopes),field('Aspect Ratio','fitScope',scopes),
      field('Zoom','zoomScope',scopes),(desktop||android)&&field('Video Shaders','shaderScope',scopes),field('Audio & Subtitle Sync','syncScope',scopes),
      field('Remember Track Selections','remember'),
      field('Keep Selections','trackScope',['Session','On Device'])],
    'Auto-Play & Skip':[
      field('Auto-play next episode','autoplay'),field('Play next countdown','countdown',[3,5,8,10,15,30],' s'),
      field('Auto-Skip Intro','skipIntro'),field('Auto-Skip Credits','skipCredits'),
      field('Auto-Skip Delay','skipDelay',[0,3,5,10,15],' s'),
      field('Use Chapter Names for Missing Markers','chapterFallback'),
      action('Intro Chapter Names','introTitles'),action('Credits Chapter Names','creditTitles')
    ],
    'Quality & codecs':[
      field('Only Direct Play','onlyDirect'),
      field('Video delivery','videoDelivery',desktop||android?['Automatic','Transcode']:['Automatic','Direct stream','Transcode']),
      field('Transcode limit','quality',android?[2,3,4,8,10,12,20]:[2,4,8,12,20,40],' Mbps'),
      desktop&&field('Transcode codec','encode',['H.264','HEVC']),
      platform==='ios'&&field('Allow audio stream copy','directAudio'),
      (desktop||android)&&action('Hardware codecs')
    ],
    'Hardware codecs':[field('H.264','h264'),field('HEVC','hevc'),android&&field('VP8','vp8'),field('VP9','vp9'),field('AV1','av1'),field('MPEG-2','mpeg2video'),desktop&&field('VC-1','vc1')],
    'Video output':[
      !mobile&&(android||desktop)&&field('Match resolution','matchResolution'),
      (android||desktop)&&field('Match content frame rate','matchRate'),
      !mobile&&(desktop?field('Display Switch Delay','switchDelay',[0,1,2,3,5,8,10],' s'):{
        ...field('Display Switch Delay','switchDelay',[-1,0,1,2,3,5,8,10]),
        labels:{[-1]:'Auto',0:'No Extra Delay',1:'1 s',2:'2 s',3:'3 s',5:'5 s',8:'8 s',10:'10 s'}
      }),
      !mobile&&platform==='ios'&&field('Match Frame Rate & Dynamic Range','match'),
      (desktop||android)&&field('HDR output','hdr'),
      desktop&&field('Dolby Vision processing','dvProcessing',['Auto','HDR fallback']),
      android&&field('Dolby Vision processing','dvProcessing',['Auto','Original','Profile 8.1','HDR fallback']),
      (android||desktop)&&field(desktop?'Direct GPU decoding':'Direct video surface','directSurface')
    ],
    'Video processing':[
      field('Aspect Ratio','fit',['Contain','Cover']),field('Hardware Decoding','hardware'),
      ...(android||desktop?[
      field('Deinterlace','deinterlace'),field('Video scaler','scaler',['Default','Bilinear','Bicubic','Lanczos']),
      field('Temporal dithering','dither'),field('Frame interpolation','interpolation'),
      field('Debanding','debBand'),field('HDR tone mapping','toneMap',['Auto','Clip','Mobius','Reinhard','Hable']),
      field('Target peak brightness','targetPeak',[0,100,200,300,400,600,800,1000],' nits')]:[])
    ],
    'Playback controls':[
      field('Keep Controls Hidden on Pause and Play','quietPause'),
      field('Seek interval','seek',[5,10,15,20,30,60],' s'),field('Large seek interval','largeSeek',[15,30,60,90,120,300],' s'),
      field('Show Chapter Markers','chapterMarkers'),field('Show Chapter Title','showChapterTitle'),
      field('Show Finish Time','showEndTime'),field('Show Playback Percentage','showPlaybackPercent'),desktop&&field('Click to pause or resume','clickPause'),
      field('Playback speed','speed',[0.5,0.75,1,1.25,1.5,1.75,2],'×'),
      field('Sleep timer','sleep',[0,15,30,45,60,90,120],' min'),
      field('Hide controls after','controls',[3,5,8,10,15],' s')
    ],
    Audio:[
      (android||desktop)&&action('Audio passthrough'),
      field('Preferred audio','audio',languages),field('Volume','volume',[10,25,50,75,90,100],'%'),
      (android||desktop)&&field('Audio channel limit','channels',['Auto','Stereo','5.1','7.1']),
      (android||desktop)&&field('Stereo Center Boost','centerBoost',[0,1,2,3,4,5,6,9,12],' dB'),
      (android||desktop)&&field('Normalize downmix','normalize'),field('Audio delay','audioDelay',lag,' s'),

    ],
    'Audio passthrough':[
      field('Audio passthrough','passthrough'),field('Automatic formats','autoFormats'),
      ...[
        field('Dolby Digital (AC-3)','ac3'),field('Dolby Digital Plus (E-AC-3)','eac3'),
        field('Dolby TrueHD','truehd'),field('DTS','dts'),field('DTS-HD','dts-hd')
      ].map(row=>({...row,manualFormat:true}))
    ],
    Subtitles:[
      field('Preferred subtitles','subtitle',['Off','First available',...languages.slice(1)]),
      (android||desktop)&&field('Subtitle size reference','renderSize',[480,720,1080,1440,2160],'p'),
      (android||desktop)&&field('ASS Override','ass',['No','Yes','Force']),
      field('Subtitle delay','subtitleDelay',lag,' s'),
      action('Text style'),action('Border and background')
    ],
    'Text style':[
      field('Font Size','font',[24,30,34,38,42,48,54,64]),
      field('Text Color','text',['White','Yellow','Cyan','Black']),
      (android||desktop)&&action('Typography'),
      (android||desktop)&&field('Position','position',['Bottom','Center','Top']),(android||desktop)&&field('Use margins','margins'),
      field('Bold','bold'),field('Italic','italic'),
    ],
    Typography:[
      field('Font family','subtitleFont',desktop?['Roboto','Arial','Consolas','Georgia']:['Roboto','Noto Sans','Droid Sans Mono','Noto Serif']),
      field('Character spacing','subtitleSpacing',[0,1,2,3,4]),
      field('Shadow distance','subtitleShadow',[0,1,2,3,4,5]),
      field('Text scale','subtitleScale',[75,90,100,110,125,150,175,200],'%'),
      field('Vertical position','subtitlePos',[50,60,70,75,80,85,90,95,100],'%')
    ],
    'Border and background':[
      (android||desktop)&&field('Border size','border',[0,1,2,3,4,5]),
      (android||desktop)&&field('Border color','outline',['Black','White','Grey']),
      field('Background color','background',['Black','White','Grey']),
      field('Background opacity','opacity',[0,25,50,75,100],'%')
    ],
    Downloads:[field('Download Location','downloadLocation',['Downloads','Videos']),field('Ask Where to Save','askDownload'),action('Play Download','offline'),action('Open Download Folder','downloadFolder')],
    'Manage Libraries':[action('Refresh','refresh'),action('Edit Libraries','edit'),action('Edit Home Sections','editHome')],
    Advanced:[(android||desktop)&&action('Edit mpv.conf','mpvConfig'),action('Performance'),action('Diagnostics'),action('Settings backup'),action('Clear image cache','clearImages'),action('Reset settings','reset')],
    Diagnostics:[field('Debug logging','debug'),action('View session log','logs'),action('Device information','device'),
      field('Show playback info','playInfo'),field('Auto-hide playback info','hideInfo')],
    'Settings backup':[action('Save on this device','backup'),action('Restore from device','restore'),action('Delete saved copy','deleteBackup')],
    Performance:[platform==='ios'&&field('Forward Buffer','bufferSeconds',[0,5,10,15,30,60],' s'),field('Alphabet jump delay','letterDelay',['Select only','0.5 seconds','1 second','2 seconds']),
      field('Poster buffer','buffer',[2,4,6,8,10],' rows'),
      android&&field('Video Buffer','androidCacheMode',['Automatic','Manual']),
      (android||desktop)&&field(android?'Forward Buffer':'Video cache','cache',android?[16,32,48,64,100,150,200]:[16,32,48,64],' MiB'),
      android&&field('Back Buffer','cacheBack',[0,8,16,32,50,64],' MiB'),(android||desktop)&&field('Network timeout','timeout',[10,15,20,30],' s')],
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
      DisplayMissingEpisodes:'Show missing episodes',HidePlayedInLatest:'Hide played in Latest',DisplayCollectionsView:'Collections view'
    })) add(key,title,yes,['false','true']);
  }
  return fields;
}
module.exports={validMpvLine,defaults,titleCase,preferencesFor,settingsPages,trackIndex,colors,accountFields};
