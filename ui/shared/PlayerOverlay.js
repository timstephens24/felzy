import {InfoPanel,TouchPlayer} from './Mobile';
import React,{useState,useEffect,useLayoutEffect,useRef} from 'react';
import icons from './PlayerIcons';
import {Animated,Image,Platform,Pressable,Text,View,useWindowDimensions} from 'react-native';
import {chapterMarker,clock,remembered,save,countdown} from './player-state';
import {defaults} from './preferences';
import {markPlayback} from './home-state';

const web=Platform.OS==='web',apple=Platform.OS==='ios';
const accent='#ffa124',white='#fff',muted='#d6d6da';
const speeds=[0.5,0.75,1,1.25,1.5,1.75,2],delays=[-2,-1,-0.5,-0.25,-0.1,0,0.1,0.25,0.5,1,2];
const effects=['Off','NVScaler','ArtCNN','ArtCNN Denoise','Anime4K','Ambient Lighting','Sharpen','Denoise','Anime4K Restore','Fast Upscale','Anime Lite'];
// Keep native preset IDs stable while putting resolution-independent filters first.
const baseSettings={shader:[0,6,7,5,1,2,3,8,4].map(id=>effects[id]),sleep:[0,15,30,45,60,90,120],speed:speeds,fit:['Contain','Cover'],zoom:[0,10,20,30,50],audioDelay:delays,subtitleDelay:delays};
const names={file:'File Info',leaveRoom:'Leave Room',shader:'Shaders',queue:'Episode Queue',sleep:'Sleep Timer',speed:'Playback Speed',fit:'Aspect Ratio',zoom:'Zoom',audioDelay:'Audio Delay',subtitleDelay:'Subtitle Delay',audio:'Audio',subs:'Subtitles',chapters:'Chapters',quality:'Quality',options:'Playback Settings',info:'Advanced Playback Information'};
const format=(k,v)=>k==='sleep'?(v?v+' min':'Off'):k==='speed'?(v===1?'Normal':v+'×'):k==='zoom'?(100+v)+'%':k.endsWith('Delay')?v+' s':String(v);
// Keep the stats independent of control focus and the OSD idle timer.
const sectionIcon={Video:'VideoLibrary',Processing:'Tune',System:'Memory',Audio:'VolumeUp','Source Metadata':'Movie',HDR:'Tv','Dolby Vision · Decoder Input':'Tv'};
function episodeText(s){
  if(s.episodeLabel)return s.episodeLabel;
  let title=s.title||'';
  if(s.series&&title.startsWith(s.series))title=title.slice(s.series.length).replace(/^[ ·–—:-]+/,'');
  if(!title||/^episode$/i.test(title))title=s.queue?.[s.queueIndex]||'';
  return title===s.series?'':title;
}
function fileDetails(s){
  const info=s.details?.length?s.details:(s.info||[]).filter(v=>/^(Container|File|Format|Size|Width|Height|Video|Audio|Channels|Sample Rate|Frame Rate|Transfer|Color|Primaries|DV Profile|Codec|Bitrate|Resolution)/i.test(v));
  return [...new Set([s.episodeLabel||s.title,s.duration>0&&'Duration · '+clock(s.duration),s.quality&&'Quality · '+s.quality,...info,
    ...(s.audio||[]).filter(t=>t.selected&&t.name).map(t=>'Audio Track · '+t.name),
    ...(s.subs||[]).filter(t=>t.selected&&t.name).map(t=>'Subtitles · '+t.name)].filter(Boolean))];
}
// Native properties are grouped by meaning, never by searching the audio output for a video flag.
function playbackDashboard(s,d,mobile){
  const video=[],processing=[],system=[],audio=[],source=[],hdr=[];
  const waiting=!!s.supportsDiagnostics&&!d.display;
  const row=(group,label,value)=>{
    if(value!=null&&value!=='')group.push(label+' · '+value);
    else if(waiting)group.push(label+' · —');
  };
  const join=(...parts)=>parts.filter(Boolean).join(' · ');
  const hz=v=>Number(v)>0?Number(Number(v).toFixed(3))+' Hz':'';
  const size=(w,h)=>w&&h?w+' × '+h:'';
  const rate=v=>Number(v)>0?(Number(v)/1e6).toFixed(2)+' Mbps':'—';
  const nice=v=>v?.replace(/^bt\.?/i,'BT.').replace(/^pq$/i,'PQ').replace(/^hlg$/i,'HLG');
  const fel=d.fel?.active===1?d.fel:null;
  const profile=Number(d.profile||d['current-tracks/video/dolby-vision-profile']);
  const level=d['current-tracks/video/dolby-vision-level'];
  // MediaCodec can report BT.1886 for PQ video. Keep the file tag separate from mpv's frame properties.
  const playerGamma=d['video-params/gamma'];
  const tag=d.sourceTransfer?.trim().toLowerCase();
  const gamma=['pq','smpte2084','smpte-st-2084'].includes(tag)?'pq':
    ['hlg','arib-std-b67'].includes(tag)?'hlg':playerGamma;
  const range=profile?'Dolby Vision P'+profile:gamma==='pq'?'HDR10':gamma==='hlg'?'HLG':gamma?'SDR':'';
  const width=d.width||s.width,height=d.height||s.height;
  const aspect=Number(d['video-params/aspect'])||width/height;
  const decoder=d['hwdec-current'];
  row(video,'Display',join(d.display,hz(d.refresh)));
  row(video,'Codec',(d['video-format']||s.format)?.toUpperCase());
  row(video,'Resolution',join(size(width,height),+d['container-fps']>0&&Number(Number(d['container-fps']).toFixed(3))+' fps'));
  const vc1=Platform.OS==='android'&&/^vc-?1$/i.test(d['video-format']||s.format||'');
  // hwdec-current follows the live decoder, including software fallback.
  const active=vc1&&/^mediacodec(-copy)?$/.test(decoder)?'vc1_mediacodec'+(decoder.endsWith('-copy')?' (copy)':''):decoder;
  row(video,'Decoder',decoder==='no'?(vc1?'Software (VC-1)':'Software'):active&&'Hardware ('+active+')');
  row(video,'Aspect',aspect>0&&Number.isFinite(aspect)?aspect.toFixed(2)+':1':null);
  row(processing,'Play Method',s.playMethod||(s.live?'Live TV':s.quality&&s.quality!=='Original'?'Transcoding · '+s.quality:'Direct Play'));
  if(d['current-vo']&&d.policy==null)row(processing,'Renderer',d['current-vo']);
  if(d['video-target-params/gamma']&&d.policy==null)row(processing,'Target Transfer',nice(d['video-target-params/gamma']));
  if(fel){
    row(processing,'Native Pipeline','Native Profile 7 FEL');
    row(processing,'FEL Interface',d.backend);
  }else if(profile&&d.policy){
    const path=d.policy==='strip'?'Base layer':profile===7&&d.policy==='convert'?'P7 → 8.1 requested':
      profile===7&&d.policy==='auto'?'Auto · FEL inactive':d.policy==='native'?'Original requested':'Dolby Vision source';
    row(processing,'Native Pipeline',path);
  }
  row(processing,'Source Video',rate(d['video-bitrate']));
  if(s.duration>0)row(processing,'Position',clock(s.position||0)+' / '+clock(s.duration));
  system.push(...(d.system||[]).filter(v=>v.includes(' · ')&&!v.startsWith('Device ·')));
  if(waiting&&!system.length)system.push('CPU · —','Memory · —','System RAM · —');
  const seconds=d['demuxer-cache-duration'],bytes=+d['demuxer-cache-state/fw-bytes'];
  row(system,'Buffered',join(seconds!=null&&Number(seconds).toFixed(1)+' s',bytes>0&&(bytes/1048576).toFixed(1)+' MiB')||d.buffer?.replace(/^Buffer · /,''));
  const renderer=s.dropSummary??d['frame-drop-count'];
  const decoderDrops=d['decoder-frame-drop-count'];
  if(mobile){
    row(system,'Dropped Frames',renderer??'—');
    if(decoderDrops!=null)row(system,'Decoder Drops',decoderDrops);
  }else{
    row(system,'Dropped Frames',renderer!=null?renderer+(decoderDrops!=null?' (decoder '+decoderDrops+')':''):'—');
  }
  row(system,'Last Transfer Rate',rate(d.rate*8));
  if(d.memoryWarnings!=null)row(system,'Memory Warnings',String(d.memoryWarnings));
  if(d.avSyncMs!=null)row(audio,'A/V Sync',d.avSyncMs+' ms');
  if(d.avCorrectionMs!=null)row(audio,'Sync Correction',d.avCorrectionMs+' ms');
  if(d.pcmQueueMs!=null)row(audio,'PCM Queue',d.pcmQueueMs+' ms');
  if(d.audioUnderruns!=null)row(audio,'Underruns',String(d.audioUnderruns));
  if(d.audioReloads!=null)row(audio,'Reload Attempts',String(d.audioReloads));
  const track=s.audio?.find(t=>t.selected);
  const codec=d['current-tracks/audio/codec']||d['audio-codec-name'];
  const format=d['audio-out-params/format'],passthrough=format?.startsWith('spdif-');
  const channels=+d['current-tracks/audio/demux-channel-count'];
  const layout=channels?({1:'Mono',2:'Stereo',6:'5.1',8:'7.1'}[channels]||channels+' ch'):!passthrough&&d['audio-params/hr-channels'];
  const sample=+d['current-tracks/audio/demux-samplerate']||(!passthrough&&+d['audio-params/samplerate']);
  row(audio,'Stream',join(codec?.toUpperCase(),layout,sample>0&&sample/1000+' kHz'));
  row(audio,'Language',d['current-tracks/audio/lang']);
  const encoded=passthrough&&format.slice(6).toLowerCase();
  const atmos=/\batmos\b/i.test(track?.name||'')||d.atmos===true;
  const bitstream=encoded&&({truehd:'Dolby TrueHD',eac3:'Dolby Digital Plus',ac3:'Dolby Digital',dts:'DTS',dts_hd:'DTS-HD'}[encoded]||encoded.toUpperCase());
  const spatial=atmos&&['truehd','eac3'].includes(encoded)?' Atmos':'';
  row(audio,'Rendering',format?join(d.route,passthrough?bitstream+spatial:null,passthrough?'Passthrough':'PCM'):null);
  if(!format&&d.route)row(audio,'Output Device',d.route);
  row(audio,'Audio Sink',join(d['current-ao'],format));
  if(s.unsupported?.length)row(audio,'Unavailable',s.unsupported.join(', '));
  row(source,'Dynamic Range',range);
  if(profile)row(source,'DV Profile / Level',profile+' / '+(level||'—'));
  const pixel=d['video-params/pixelformat'];
  const bits=fel?.bits>=8?fel.bits:pixel?.match(/(?:p|p0)(10|12|16)(?:le|be)?$/)?.[1];
  row(source,bits?'Bit Depth':'Pixel Format',bits?bits+'-bit':pixel);
  row(source,'Primaries',nice(d['video-params/primaries']));
  row(source,'Transfer',nice(gamma));
  if(playerGamma&&gamma!==playerGamma)row(processing,'Player Transfer',nice(playerGamma));
  row(source,'Matrix',nice(d['video-params/colormatrix']));
  row(source,'Audio Format',track?.name);
  if(fel){
    if([29,40].includes(fel.cm))row(hdr,'Metadata','CM '+(fel.cm/10).toFixed(1));
    if(fel.sourceMin!=null&&fel.sourceMax!=null)row(hdr,'Source PQ',fel.sourceMin+' / '+fel.sourceMax);
    if([fel.l1Min,fel.l1Max,fel.l1Avg].every(Number.isFinite))row(hdr,'L1 Min/Max/Avg PQ',[fel.l1Min,fel.l1Max,fel.l1Avg].join(' / '));
    if(fel.masteringMin!=null&&fel.masteringMax!=null)row(hdr,'L6 Mastering',(fel.masteringMin/10000).toFixed(4)+' / '+fel.masteringMax+' nits');
    if(fel.cll!=null&&fel.fall!=null)row(hdr,'L6 CLL / FALL',fel.cll+' / '+fel.fall+' nits');
  }
  const input=hdr.length>0;
  if(!input){
    if(+d['video-params/max-luma']>0)row(hdr,'Mastering Display',join(d['video-params/min-luma'],d['video-params/max-luma'])+' nits');
    if(+d['video-params/max-cll']>0)row(hdr,'CLL / FALL',d['video-params/max-cll']+' / '+(d['video-params/max-fall']||'—')+' nits');
  }
  return [[['Video',video],['Processing',processing]],[['System',system],['Audio',audio]],
    [['Source Metadata',source],[input?'Dolby Vision · Decoder Input':'HDR',hdr]]];
}
function dashboardSections(columns,u,stacked,sampling,mobile){
  return columns.map((groups,i)=><View key={i} style={{flex:stacked?undefined:1,paddingHorizontal:12*u,borderLeftWidth:i&&!stacked?u:0,borderColor:'#ffffff26'}}>
        {/* Reserve space for delayed codec, audio route and HDR readings. */}
        {groups.map(([title,lines],index)=>!!lines.length&&<View key={title} style={sampling&&!stacked&&!index?{minHeight:(24+17*[5,6,7][i])*u}:null}>
          <View style={{flexDirection:'row',alignItems:'center'}}>
            <Image source={{uri:icons[sectionIcon[title]]}} style={{width:16*u,height:16*u,tintColor:accent,marginRight:6*u}}/>
            <Text style={{fontSize:15*u,fontWeight:'600',color:accent,lineHeight:24*u}}>{title}</Text>
          </View>
          {lines.map((line,n)=>{
            const split=line.indexOf(' · ');
            const style={fontSize:12*u,lineHeight:17*u,color:white};
            return <View key={n} style={{flexDirection:'row',height:17*u,alignItems:'center'}}>
              <Text numberOfLines={1} adjustsFontSizeToFit={!mobile} style={{...style,color:'#bec1ca',width:'40%'}}>{line.slice(0,split)}</Text>
              <Text numberOfLines={1} adjustsFontSizeToFit={!mobile} style={{...style,flex:1,textAlign:'right',fontVariant:['tabular-nums']}}>{line.slice(split+3)}</Text>
            </View>;
          })}
        </View>)}
      </View>);
}
const tiers=['Small','Fast','High Quality'];
const modes=['A','B','C','A+A','B+B','C+A'];
const animeName=(tier,mode)=>'Anime4K '+tiers[tier]+' · '+mode;
const animeLabels=tiers.map((_,tier)=>['Auto',...modes].map(mode=>animeName(tier,mode)));
const fastSettings={...baseSettings,shader:[0,9,10,6,7,5,1,2,3,8,4].map(id=>effects[id])};
export default function PlayerOverlay({mobile=false,pip,listen,state:s,input,command:send,Picture,memory,loadRoom}) {
  const base=s.fastShaders?fastSettings:baseSettings;
  const [animeMenu,setAnimeMenu]=useState(null);
  const available=animeLabels.slice(0,s.animeTier||0);
  const singles=s.animeSingle?['Anime4K Restore S','Anime4K Upscale S']:[];
  const adaptive=singles.length&&!available.length;
  const hasPresets=!!(singles.length||available.length);
  const adaptiveLabel='Anime Auto';
  const settings={...base,shader:[...base.shader,...available.flat(),...singles,...(adaptive?[adaptiveLabel]:[])]};
  // Classify cropped widescreen material by its resolution class too.
  const autoMode=s.animeHeight>=900||s.animeWidth>=1600?0:s.animeHeight>=600||s.animeWidth>=1100?1:2;
  const shaderId=value=>{
    if(adaptive&&value===adaptiveLabel)return autoMode===0?10:30;
    if(singles.includes(value))return 29+singles.indexOf(value);
    const tier=available.findIndex(labels=>labels.includes(value));
    if(tier<0)return effects.indexOf(value);
    const mode=available[tier].indexOf(value);
    return 11+tier*6+(mode===0?autoMode:mode-1);
  };
  useLayoutEffect(()=>{
    markPlayback(memory?.current,s);
  },[memory,s.live,s.music,s.failed,s.ready,s.ended]);
  // The room selection expires and can only be consumed by one non-live title.
  const party=useRef(null),native=useRef(send);
  native.current=send;
  const [roomLabel,report]=useState('');
  const leave=()=>{
    const c=party.current;party.current=null;c?.close();report('');
  };
  useEffect(()=>()=>{party.current?.close();party.current=null;},[]);
  useEffect(()=>{
    const intent=memory?.current.get('roomIntent');
    if(!loadRoom||!intent||s.live||!s.ready||!s.duration||!s.title)return;
    memory.current.delete('roomIntent');
    if(intent.until<Date.now())return;
    const title=s.series&&!s.title.startsWith(s.series+' · ')?s.series+' · '+s.title:s.title;
    try {
      const connection=loadRoom()(title,s.duration,(key,n)=>{
        if(party.current!==connection)return;
        if(key==='pause')return native.current(n?'pause':'play');
        native.current(key,key==='speed'?n/1000:n);
      },report,undefined,true,s.preferences?.relayUrl);
      party.current=connection;
      report('Connecting…');
      connection.open(intent.code,{...s,status:'playing'}).catch(()=>{
        if(party.current===connection){connection.close();report('Unable to Join Room');}
      });
    } catch {report('Room Unavailable');}
  },[s.ready,s.duration,s.title]);
  useEffect(()=>{
    party.current?.update({...s,status:s.ready?'playing':'loading'});
  },[s.ready,s.paused,s.position,s.roomPosition,s.buffering]);
  function command(k,v){
    if(party.current?.control(k==='toggle'?'pause':k,k==='toggle'?(s.paused?0:1):v))return;
    return send(k,v);
  }
  const {width,height}=useWindowDimensions();
  const u=Math.min(width/960,height/540)*(mobile?1:0.7),w=width/u,h=height/u;
  const p={...defaults,...s.preferences};
  const [focus,setFocus]=useState(s.live?1:4),[page,menu]=useState(null),[index,select]=useState(0);
  const [preview,scrub]=useState(null),[visible,show]=useState(false),[hint,flash]=useState('');
  const gesture=useRef(null);
  const [dim,setDim]=useState(()=>mobile&&p.rememberBrightness?Math.min(.85,Math.max(0,memory?.current?.get('videoDim')??p.videoDim)):0);
  const [cancelNext,setCancelNext]=useState(false);
  const [values,change]=useState({}),[left,tick]=useState(p.countdown);
  const timer=useRef(),message=useRef(),applied=useRef(false),prefs=useRef(p);
  const latest=useRef(command);latest.current=command;
  const fade=useRef(new Animated.Value(0)).current;
  const burst=useRef(null),seekTimer=useRef(null);
  const [delta,showSkip]=useState(0);
  const queue=s.queue||[],at=s.queueIndex??-1,next=at>=0?queue[at+1]:null;
  const live=s.live,duration=s.duration||0,pos=preview??s.position??0;
  const ratio=duration?Math.min(1,Math.max(0,pos/duration)):0;
  const loading=!s.ready&&!s.controlsReady&&!s.failed&&!s.ended;
  const summary=String(s.summary||'').replace(/<[^>]+>/g,' ').replace(/\s+/g,' ').trim();
  const showingSummary=focus===-2&&!!summary;
  const open=visible||page||preview!==null||s.failed||s.ended;
  const chapters=s.chapters||[];
  const cur=chapters.reduce((n,c,i)=>c.time<=pos?i:n,-1);
  const still=s.ended&&next?'queue:'+(at+1):page==='queue'||page==='chapters'?page+':'+index:
    preview!==null&&cur>=0?'chapters:'+cur:null;
  const [target,resolve]=useState(null);
  useEffect(()=>{
    const id=setTimeout(()=>{
      resolve(still);
      if(!web&&!apple&&(still||target))latest.current('preview',still||'');
    },still?130:0);
    return ()=>clearTimeout(id);
  },[still]);
  function artwork(style,key=still){
    if(!key||(page!=='chapters'&&target!==key))return null;
    const [kind,id]=key.split(':');
    if(web){
      const item=s.queueKeys?.[id];
      const uri=kind==='queue'?(item&&'/still/'+item):chapters[id]?.art;
      return uri?<Image key={uri} source={{uri}} style={style} resizeMode="cover"/>:null;
    }
    const handle=apple?s.artScope+':preview:'+key:s.chapterPictures?.[id]||(s.previewKey===key&&s.picture);
    return handle&&Picture?<Picture key={key} handle={handle} style={style}/>:null;
  }
  const controls=[
    ['previous','Previous Episode',at<=0],['prevChapter','Previous Chapter',cur<0],['rewind','Rewind'],
    ['back','Stop'],['toggle',s.paused?'Resume':'Pause'],['forward','Forward'],
    ['nextChapter','Next Chapter',!chapters[cur+1]],['next','Next Episode',!next],
    ...(!live&&chapters.length?[['chapters','Chapters']]:[]),['audio','Audio'],
    ['subs','Subtitles'],['options','Settings'],['fit','Aspect Ratio'],['info','Advanced Playback Information'],...(web?[['full','Fullscreen']]:[])
  ].filter(([k])=>!live||['back','toggle','options','audio','subs','fit','info','full'].includes(k));
  const play=live?1:4;
  const transportEnd=live?2:8;
  const unavailable=!!controls[focus]?.[2];
  useLayoutEffect(()=>{if(unavailable)setFocus(play);},[unavailable,play]);
  const fallback=!live&&!s.ended&&chapterMarker(p,chapters,s.markers||[],pos,duration);
  const skipped=useRef(new Set());
  useEffect(()=>{
    if(!fallback||!s.ready||s.paused||preview!==null||pos<fallback.start+p.skipDelay)return;
    if(!(fallback.type==='intro'?p.skipIntro:p.skipCredits)||skipped.current.has(fallback.start))return;
    skipped.current.add(fallback.start);
    latest.current('jump',Math.ceil(fallback.end));
  },[fallback?.start,pos,s.ready,s.paused,preview]);
  const candidate=(!live&&!s.ended&&s.markers?.find(m=>['intro','credits'].includes(m.type)&&m.start<=pos&&pos<m.end&&m.end<=duration))||fallback;
  const marker=candidate&&p[candidate.type==='intro'?'skipIntroMode':'skipCreditsMode']!=='Off'?candidate:null;
  const skip=()=>{hide();command('jump',Math.ceil(marker.end));announce(marker.type==='intro'?'Intro Skipped':'Credits Skipped');};
  const interval=[5,10,30].includes(p.seek)?p.seek:'';
  const glyph={rewind:'Replay'+interval,forward:'Forward'+interval,toggle:s.paused?'PlayArrow':'Pause',
    options:'Tune',audio:'Audiotrack',subs:'Subtitles',chapters:'MenuBook',info:'Info',next:'SkipNext',
    previous:'SkipPrevious',prevChapter:'FirstPage',nextChapter:'LastPage',stop:'Stop',fit:'AspectRatio',
    pip:'PictureInPicture',listen:'VolumeUp',full:s.full?'FullscreenExit':'Fullscreen',back:'ArrowBack'};
  const icon=(key,on,size=(key==='toggle'?24:19)*u)=><Image source={{uri:icons[on?glyph[key]+'Dark':glyph[key]]}} resizeMode="contain" style={{width:size,height:size}}/>;
  const activeTier=s.effect>=11&&s.effect<=28?Math.floor((s.effect-11)/6):-1;
  const singleIndex=singles.length&&s.effect>=29?s.effect-29:-1;
  const activeShader=values.shader&&shaderId(values.shader)===s.effect?values.shader:
    singleIndex>=0?singles[singleIndex]:activeTier>=0?animeName(activeTier,modes[(s.effect-11)%6]):effects[s.effect??0];
  const activePreset=activeTier>=0||singleIndex>=0||activeShader===adaptiveLabel;
  const current=k=>k==='shader'?activeShader:(values[k]??s[k]??p[k]??0);
  const apply=(k,value)=>command(k,k==='shader'?shaderId(value):value);
  const hdr=s.shaderLocked||s.hdr||Number(s.profile)>0||/^(pq|hlg|smpte2084|arib-std-b67)$/i.test(s.gamma||'');
  const shaders=!hdr&&(s.gpu||s.shaderSwitch);
  const options=[
    ...(!live?['speed']:[]),'sleep',...(s.qualities?.length&&!p.onlyDirect&&!live?['quality']:[]),
    ...(!live?['chapters']:[]),...(queue.length?['queue']:[]),'zoom',
    ...(!apple||s.mpv?['audioDelay','subtitleDelay']:[]),...(shaders?['shader']:[]),
    ...(!live?['file']:[]),...(roomLabel?['leaveRoom']:[])
  ];
  function shaderDetail(value){
    const threshold=[0,1,1.3,1.3,1.2,0,0,0,0,1,1][effects.indexOf(value)];
    if(!threshold)return undefined;
    return value===current('shader')&&s.shaderScale>0&&s.shaderScale<=threshold?'Inactive at this size':'Upscaling only';
  }
  // Put presets ahead of the specialist upscalers without changing native IDs.
  const presetIndex=base.shader.indexOf('NVScaler');
  const inPresets=page==='shader'&&animeMenu!==null;
  const menuTitle=inPresets?'Anime4K'+(animeMenu<0?' Presets':' · '+tiers[animeMenu]):names[page];
  const shaderRows=()=>{
    if(animeMenu===-1)return [
      ...(adaptive?[{name:'Auto',value:adaptiveLabel,detail:autoMode===0?'Anime Lite':'Upscale S',checked:activeShader===adaptiveLabel}]:[]),
      ...available.map((labels,tier)=>({name:tiers[tier],tier,detail:['S networks  ›','M + S  ›','VL + M  ›'][tier],checked:tier===activeTier})),
      ...singles.map((value,i)=>({name:i?'Upscale S':'Restore S',value,checked:activeShader===value,
        detail:i&&adaptive&&autoMode===0?'Slow at 1080p':i?'Single upscale':'Single restore'}))
    ];
    if(animeMenu!==null)return (available[animeMenu]||[]).map((value,i)=>({
      name:i?'Mode '+modes[i-1]:'Auto',value,checked:value===activeShader,
      detail:i?['1080p','720p','480p','Double restore','Double soft restore','Denoise + restore'][i-1]:'Mode '+modes[autoMode]}));
    const list=base.shader.map(value=>({name:value==='Anime4K'?'Anime4K Upscale':value,value,checked:value===activeShader,detail:shaderDetail(value)}));
    if(hasPresets)list.splice(presetIndex,0,{name:'Anime4K Presets',tier:-1,detail:'›',checked:activePreset});
    return list;
  };
  const rows=page==='shader'?shaderRows():page==='options'?options.map(k=>({name:names[k],detail:settings[k]||k==='quality'?format(k,current(k))+'  ›':'›',value:k})):
    page==='file'?fileDetails(s).map(name=>({name,readOnly:true})):
    page==='queue'?queue.map((name,i)=>({name,value:i,checked:i===at})):
    page==='chapters'?chapters.map((c,i)=>({name:c.title||'Chapter '+(i+1),detail:clock(c.time),value:c.time,checked:i===cur})):
    page==='audio'||page==='subs'?(s[page]||[]).map(t=>({name:t.name|| (page==='audio'?'Audio':'Subtitle')+' '+t.id,value:t.id,checked:t.selected,detail:t.selected?'Selected':undefined})):
    (page==='quality'?s.qualities:settings[page]||[]).map(v=>({name:format(page,v),value:v,checked:v===current(page)}));
  function hide(){
    clearTimeout(timer.current);show(false);menu(null);scrub(null);setFocus(play);
  }
  function wake(){
    show(true);clearTimeout(timer.current);
    timer.current=setTimeout(()=>{show(false);setFocus(n=>n===-2?play:n);},p.controls*1000);
  }
  useEffect(()=>{
    if(preview===null||focus!==-1||page||!s.ready)return;
    const commit=setTimeout(()=>{command('jump',preview);scrub(null);wake();},750);
    return ()=>clearTimeout(commit);
  },[preview,focus,page,s.ready]);
  function announce(v){flash(v);clearTimeout(message.current);message.current=setTimeout(()=>flash(''),1400);}
  useEffect(()=>()=>{clearTimeout(timer.current);clearTimeout(message.current);clearTimeout(seekTimer.current);},[]);
  const wasPaused=useRef(!!s.paused);
  useEffect(()=>{
    if(!s.ready)return;
    if(!p.quietPause&&(s.paused||wasPaused.current!==!!s.paused))wake();
    wasPaused.current=!!s.paused;
  },[s.ready,s.paused,p.quietPause]);
  const [stats,setStats]=useState(null);
  const sampling=!!stats&&!!s.supportsDiagnostics;
  const [sampleTimeout,setSampleTimeout]=useState(false);
  useEffect(()=>{
    if(!sampling)return;
    const id=setTimeout(()=>setSampleTimeout(true),500);
    return ()=>{clearTimeout(id);setSampleTimeout(false);};
  },[sampling]);
  const showDashboard=!!stats&&(!sampling||s.diagnostics?.display||sampleTimeout);
  useEffect(()=>{
    if(!sampling)return;
    native.current('diagnostics:on');
    return ()=>native.current('diagnostics:off');
  },[sampling]);
  const dvOverlay=!!(loading||open||showDashboard||marker||hint||s.buffering);
  useEffect(()=>{
    if(!s.dvLevels)return;
    // Keep the bars clear through the controls' 210 ms fade-out.
    if(dvOverlay){native.current('dvOverlay:on');return;}
    const id=setTimeout(()=>native.current('dvOverlay:off'),210);
    return ()=>clearTimeout(id);
  },[s.dvLevels,dvOverlay]);
  const activity=useRef(s.activity);
  useEffect(()=>{
    if(s.activity!==activity.current){activity.current=s.activity;wake();}
  },[s.activity]);
  function quickSeek(direction){
    // Player timestamps can lag behind the remote during repeated seeks.
    const previous=burst.current;
    const from=previous?.target??pos;
    const target=Math.min(duration,Math.max(0,from+direction*p.seek));
    const base=previous?.direction===direction?previous.base:from;
    burst.current={direction,target,base};
    showSkip(Math.round(target-base));
    clearTimeout(seekTimer.current);
    seekTimer.current=setTimeout(()=>{burst.current=null;showSkip(0);},1100);
    if(target!==from)command('jump',target);
  }
  useEffect(()=>{Animated.timing(fade,{toValue:open?1:0,duration:open?120:210,useNativeDriver:!web}).start();},[!!open]);
  useEffect(()=>{
    if(!s.ready||s.awaitContext||applied.current)return;
    applied.current=true;
    prefs.current=p;
    const v=remembered(p,s);
    if(shaders&&v.shader==null){
      const preset=p.ambient?'Ambient Lighting':p.globalShader;
      if(preset&&preset!=='Off'&&settings.shader.includes(preset))v.shader=preset;
    }
    for(const k of [...options.filter(k=>k!=='shader'),'fit',...(shaders?['shader']:[])]) if(settings[k]?.includes(v[k])){if(k!=='shader'||v.shader!=='Ambient Lighting'||(!(v.zoom??p.zoom)&&(v.fit??p.fit)!=='Cover'))apply(k,v[k]);}
    change(v);
    if(p.playInfo)setStats('auto');
  },[s.ready,s.awaitContext]);
  useEffect(()=>{
    if(stats==='auto'&&p.hideInfo){const id=setTimeout(()=>setStats(null),8000);return ()=>clearTimeout(id);}
  },[stats,p.hideInfo]);
  useEffect(()=>{
    if(!s.ended){setCancelNext(false);tick(p.countdown);return;}
    if(s.music)return changeSong(songIndex+1,true);
    if(!next||!p.autoplay){latest.current('back');return;}
    if(cancelNext)return;
    if(!left){latest.current('next');return;}
    const t=setTimeout(()=>tick(countdown(left,false)),1000);return ()=>clearTimeout(t);
  },[s.ended,left,cancelNext]);
  function enter(key) {
    wake();scrub(null);
    if(key==='leaveRoom'){leave();menu(null);return;}
    if(key==='previous'||key==='next')return command('queue',at+(key==='previous'?-1:1));
    if(key==='prevChapter'||key==='nextChapter'){
      const to=key==='nextChapter'?cur+1:Math.max(0,cur-1);
      if(chapters[to])command('jump',chapters[to].time);
      return;
    }
    if(key==='shader'){
      setAnimeMenu(null);menu(key);
      const n=base.shader.indexOf(activeShader);
      select(n<0?presetIndex:n+(hasPresets&&n>=presetIndex?1:0));return;
    }
    if(names[key]){
      if(key==='info'){setStats(v=>v?null:'pinned');hide();return;}
      menu(key);select(Math.max(0,key==='chapters'?cur:key==='queue'?at:key==='quality'?s.qualities.indexOf(s.quality):key==='audio'||key==='subs'?(s[key]||[]).findIndex(v=>v.selected):settings[key]?.indexOf(current(key))??0));
    }else if(key==='rewind'||key==='forward'){
      if(web&&!mobile)return quickSeek(key==='forward'?1:-1);
      const delta=(key==='rewind'?-1:1)*p.seek;
      command('jump',Math.min(duration,Math.max(0,pos+delta)));announce((delta>0?'+':'')+delta+' s');
    }else command(key);
  }
  function pick(i){
    const row=rows[i];if(row?.readOnly)return;wake();
    if(!row){menu(null);return;}
    if(page==='shader'&&!shaders){menu(null);return;}
    if(page==='shader'&&row.tier!=null){
      setAnimeMenu(row.tier);
      const parent=singleIndex>=0&&activeShader!==adaptiveLabel?available.length+Number(adaptive)+singleIndex:Math.max(0,activeTier);
      select(row.tier<0?parent:Math.max(0,available[row.tier].indexOf(activeShader)));return;
    }
    if(page==='options')return enter(row.value);
    if(page==='queue'){if(i!==at)command('queue',i);menu(null);return;}
    if(page==='chapters'){command('jump',row.value);hide();return;}
    else {
      if(page==='shader'&&row.value==='Ambient Lighting'){
        apply('fit','Contain');apply('zoom',0);
        change(v=>({...v,fit:'Contain',zoom:0}));
      }
      if((page==='fit'||page==='zoom')&&s.effect===5)apply('shader','Off');
      if(page!=='quality'||row.value!==current('quality'))apply(page,row.value);
      if(settings[page]){
        change(v=>({...v,[page]:row.value}));
        const serialized=save(prefs.current,s,page,row.value);
        if(serialized){
          prefs.current.playerChanges=serialized;
          command('remember',serialized);
        }
      }
    }
    if(page!=='shader')announce(row.name);menu(null);
  }
  const keyboard=useRef(false),fileScroll=useRef(null);
  const songQueue=s.music?memory?.current.get('nowPlaying'):null;
  const songIndex=songQueue?.current??0, songs=songQueue?.tracks||[];
  const [musicControl,focusMusic]=useState(1),[songFocus,focusSong]=useState(-1);
  const [editingSong,setEditingSong]=useState(null);
  const [,redrawQueue]=useState(0);
  function songActions(i){
    return [['play',i===songIndex?'Restart':'Play'],...(i===songIndex?[]:[['next','Play Next']]),
      ...(i>0?[['up','Move Up']]:[]),...(i+1<songs.length?[['down','Move Down']]:[]),['remove','Remove']];
  }
  function editSong(i,n){
    setEditingSong(null);
    const action=songActions(i)[n]?.[0];
    if(!action||!songQueue)return;
    if(action==='play')return i===songIndex?command('jump',0):changeSong(i);
    const changed=songQueue.edit(i,action);
    if(changed)return changeSong(songQueue.current,true);
    focusSong(Math.min(songs.length-1,i+(action==='up'?-1:action==='down'?1:0)));
    redrawQueue(v=>v+1);
  }
  function toggleShuffle(){
    songQueue?.shuffle();
    focusSong(-1);
    redrawQueue(v=>v+1);
  }
  const leaving=useRef(false);
  function changeSong(index,finished=false){
    if(leaving.current)return;
    if(songs[index])songQueue.next=index;
    else if(!finished)return;
    leaving.current=true;
    command('back');
  }
  function transport(index){
    if(index===3)return toggleShuffle();
    if(index===1)return command(s.failed||s.ended?'back':'toggle');
    if(index===0&&!songIndex)return command('jump',0);
    changeSong(songIndex+index-1);
  }
  function key(k){
    if(s.music){
      if(editingSong){
        const {i,n}=editingSong;
        if(k==='back'||k==='left')setEditingSong(null);
        else if(k==='select')editSong(i,n);
        else if(k==='up'||k==='down')setEditingSong({i,n:Math.max(0,Math.min(songActions(i).length-1,n+(k==='up'?-1:1)))});
        return;
      }
      if(songQueue&&(k==='context'||(k==='right'&&songFocus>=0)))return setEditingSong({i:songFocus<0?songIndex:songFocus,n:0});
      if(k==='back')return command('back');
      if(k==='toggle')return transport(1);
      if(k==='select')return songFocus<0?transport(musicControl):songFocus===songIndex?transport(1):changeSong(songFocus);
      if(songFocus>=0){
        if(k==='left'||(k==='up'&&songFocus===0))focusSong(-1);
        else if(k==='up'||k==='down')focusSong(Math.min(songs.length-1,songFocus+(k==='up'?-1:1)));
      }else if(k==='up'||k==='down'||(k==='right'&&musicControl===(songQueue?3:2))){
        if(songs.length)focusSong(Math.min(songIndex+1,songs.length-1));
      }else if(k==='left'||k==='right')focusMusic(Math.max(0,musicControl+(k==='right'?1:-1)));
      else if(k==='forward'||k==='rewind')quickSeek(k==='forward'?1:-1);
      return;
    }
    if(s.ended){
      if(k==='left'||k==='up')setCancelNext(false);
      if(k==='right'||k==='down')setCancelNext(true);
      if(k==='select'||k==='back')command(k==='back'||cancelNext?'back':'next');
      return;
    }
    if((k==='nextAudio'||k==='nextSubtitle')&&!s.ended&&!s.failed){
      const type=k==='nextAudio'?'audio':'subs',tracks=s[type]||[];
      const label=type==='audio'?'Audio':'Subtitles';
      if(!tracks.length)return announce(label+' unavailable');
      const next=tracks[(tracks.findIndex(t=>t.selected)+1)%tracks.length];
      if(!next.selected)apply(type,next.id);
      announce(label+' · '+(next.name||next.id));
      return;
    }
    if(k==='showControls'){
      if(!s.ended&&!s.failed)wake();
      return;
    }
    if(!page&&(mobile||web&&(!open||focus===play||focus===-1||p.playerNavigation===false))&&(k==='left'||k==='right')){
      if(!live&&!s.ended&&!s.failed&&duration>0){scrub(null);quickSeek(k==='right'?1:-1);}
      return;
    }
    if(web&&p.playerNavigation===false&&!page&&(k==='up'||k==='down'))return;
    keyboard.current=true;
    if(k==='playbackInfo'&&!s.ended&&!s.failed)return enter('info');
    if(!s.ended&&!s.failed){
      if(k==='back'&&!page) {
        if(open)return hide();
        if(stats)return setStats(null);
        return command('back');
      }
      if(!open&&marker&&k==='select')return skip();
      if(!open&&(k==='select'||k==='toggle')) {
        if(!p.quietPause)wake();
        return command('toggle');
      }
      if(!open&&(k==='up'||k==='down')){
        setFocus(k==='up'&&summary?-2:play);wake();return;
      }
    }
    if(!open&&!live&&(k==='left'||k==='right')){
      if(duration>0)quickSeek(k==='right'?1:-1);
      return;
    }
    wake();
    if(page){
      if(page==='file'){
        if(['select','back','left'].includes(k)){menu('options');select(options.indexOf('file'));}
        if(k==='up'||k==='down')fileScroll.current?.(k==='up'?-1:1);
        return;
      }
      if(page==='chapters'){
        if(k==='left'||k==='right')select(i=>Math.max(0,Math.min(chapters.length-1,i+(k==='left'?-1:1))));
        if(k==='up'||k==='back'){menu(null);setFocus(play);}
        if(k==='down'&&queue.length)enter('queue');
        if(k==='select')pick(index);
        return;
      }
      if(page==='queue'&&queue.length&&(k==='left'||k==='right'))return enter(page==='queue'?'chapters':'queue');
      if(inPresets&&(k==='back'||k==='left')){
        setAnimeMenu(animeMenu<0?null:-1);select(animeMenu<0?presetIndex:animeMenu);return;
      }
      if(k==='back'||k==='left'){menu((settings[page]&&page!=='fit')||page==='quality'?'options':null);select(Math.max(0,options.indexOf(page)));}
      else if(k==='up'||k==='down')select(Math.max(0,Math.min(rows.length-1,index+(k==='up'?-1:1))));
      else if(k==='select')pick(index);
      return;
    }
    if(k==='back'){if(preview!==null){scrub(null);return;}return command('back');}
    if(k==='toggle')return command('toggle');
    if(!open)setFocus(play);
    if(showingSummary){
      if(k==='down'||k==='select')setFocus(play);
      return;
    }
    if(k==='up'){
      if(focus===-1&&marker)setFocus(-3);
      else if((focus<0||live)&&summary){scrub(null);setFocus(-2);}
      else if(!live)setFocus(-1);
      return;
    }
    if(k==='down'){if(!live&&focus>=0)return enter(chapters.length||!queue.length?'chapters':'queue');scrub(null);setFocus(play);return;}
    if(k==='select'){
      if(focus===-3&&marker)return skip();
      if(preview!==null){command('jump',preview);scrub(null);return;}
      if(controls[focus]?.[2])return;
      return enter(controls[focus]?.[0]||'toggle');
    }
    if(k==='left'||k==='right'){
      const d=k==='right'?1:-1;
      if(!live&&(!open||focus===-1||web&&focus===play)){
        const t=Math.max(0,Math.min(duration,pos+d*(focus===-1?p.largeSeek:p.seek)));
        if(focus===-1)scrub(t);else {command('jump',t);announce(clock(t));}
      }else {
        let n=focus+d;
        while(controls[n]?.[2])n+=d;
        if(controls[n])setFocus(n);
      }
    }
  }
  useLayoutEffect(()=>{input.current=key;return ()=>{if(input.current===key)input.current=null;};});
  const frame=(x,y,a,b)=>({position:'absolute',left:x*u,top:y*u,width:a*u,height:b*u});
  const text=(v,size,color=white,extra={})=><Text numberOfLines={1} style={{fontSize:size*u,fontWeight:'600',color,...extra}}>{v}</Text>;
  function gestureStart({nativeEvent:{touches}}){
    if(!touches?.length)return;
    const [a,b]=touches;
    if(b&&p.pinchZoom){
      gesture.current={span:Math.hypot(a.pageX-b.pageX,a.pageY-b.pageY),zoom:values.zoom||0,moved:true};
    }else if(!b){
      gesture.current={x:a.pageX,y:a.pageY,dim,volume:values.volume??p.volume};
    }
  }
  function gestureMove({nativeEvent:{touches}}){
    const start=gesture.current;
    if(!start||!touches?.length)return;
    const [a,b]=touches;
    if(start.span){
      if(!b||s.effect===5)return;
      const ratio=Math.hypot(a.pageX-b.pageX,a.pageY-b.pageY)/start.span;
      const zoom=Math.min(50,Math.max(0,Math.round((100+start.zoom)*ratio)-100));
      if(values.zoom!==zoom){apply('zoom',zoom);change(v=>({...v,zoom}));announce('Zoom '+(100+zoom)+'%');}
      return;
    }
    const delta=start.y-a.pageY;
    if(b||Math.abs(delta)<14||Math.abs(delta)<Math.abs(start.x-a.pageX))return;
    if(start.x<width/2&&p.swipeBrightness){
      const opacity=Math.max(0,Math.min(.85,start.dim-delta/height));
      setDim(opacity);
      if(p.rememberBrightness){start.videoDim=opacity;memory?.current?.set('videoDim',opacity);}
      announce('Brightness '+Math.round(100-opacity*100)+'%');
    }else if(start.x>=width/2&&p.swipeVolume){
      const volume=Math.max(0,Math.min(p.maxVolume,Math.round(start.volume+100*delta/height)));
      apply('volume',volume);change(v=>({...v,volume}));announce('Volume '+volume+'%');
    }else return;
    start.moved=true;
  }
  const hit=(name,fn,style,body,hover)=> <Pressable key={name} focusable={false} accessibilityRole="button" accessibilityLabel={name}
    onPress={fn} {...(web?{onHoverIn:()=>{if(!keyboard.current)hover?.();}}:null)} style={style}>{body}</Pressable>;
  const center={justifyContent:'center',alignItems:'center'};
  const chapterCount=Math.max(1,Math.ceil((w-12)/204));
  const chapterStart=Math.max(0,Math.min(chapters.length-chapterCount+1,index-Math.floor(chapterCount/2)));
  // Keep short settings menus stationary under the mouse as focus changes.
  const fitMenu=page==='shader'||page==='options';
  const rowHeight=fitMenu?Math.min(49,Math.floor((h-108)/Math.max(1,rows.length))):49;
  const count=Math.max(3,Math.min(fitMenu?rows.length:8,Math.floor((h-108)/rowHeight)));
  const start=Math.max(0,Math.min(rows.length-count,index-Math.floor(count/2)));
  const end=p.showEndTime&&duration>pos?new Date(Date.now()+Math.max(0,duration-pos)*1000/Math.max(.1,Number(current('speed'))||1))
    .toLocaleTimeString([],{hour:'numeric',minute:'2-digit'}):'';
  const chapter=cur>=0&&p.showChapterTitle?(chapters[cur].title||'Chapter '+(cur+1)):'';
  const status=[p.showPlaybackPercent&&duration>0&&Math.floor(100*ratio)+'%',end].filter(Boolean).join(' · ');
  const columns=stats?playbackDashboard(s,s.diagnostics||{},mobile):[];
  const logo=style=>!!s.playerLogo&&(web?<Image resizeMode="contain" style={style} source={{uri:s.playerLogo}}/>:
        Picture?<Picture handle={s.playerLogo} {...(!apple?{contain:true}:{})} style={style}/>:null);
  const stacked=mobile&&width<720;
  const dashboardScale=mobile?(stacked?1.08:Math.min(1.25,Math.max(1,width/960))):u;
  const dashboardGroups=showDashboard&&!page&&!s.ended&&!s.failed&&dashboardSections(columns,dashboardScale,stacked,sampling,mobile);
  if(s.music){
    const song=songs[songIndex],artist=song?.artist||songQueue?.artist;
    const portrait=h>w,unit=portrait?width/480:u;
    const box=(x,y,a,b)=>({position:'absolute',left:x*unit,top:y*unit,width:a*unit,height:b*unit});
    const cover=portrait?214:282,left=portrait?32:40,span=portrait?416:290;
    const start=portrait?430:38,qx=portrait?24:378,qw=portrait?432:w-qx-40;
    const capacity=Math.max(1,Math.floor((height/unit-start-126)/57));
    const from=Math.max(0,Math.min(songs.length-capacity-1,Math.max(0,songFocus-songIndex-capacity)))+songIndex+1;
    const begin=songFocus>=0&&songFocus<songIndex?songFocus:from;
    const row=(i,y)=>{
      const track=songs[i],active=i===songIndex,on=songFocus===i;
      if(!track&&!active)return null;
      return <View key={i} style={box(qx,y,qw,54)}>
        <Pressable accessibilityRole="button" accessibilityLabel={track?.title||s.title}
        onLongPress={()=>track&&setEditingSong({i,n:0})}
        onPress={()=>active?transport(1):changeSong(i)} onFocus={()=>focusSong(i)}
        style={{...box(0,0,qw-44,54),backgroundColor:on?'#fafafa':active?'#ffffff18':'#ffffff08',borderRadius:8*unit}}>
        <View style={{...box(10,6,42,42),overflow:'hidden',borderRadius:4*unit,backgroundColor:'#303039'}}>
          {songQueue?.cover({width:42*unit,height:42*unit})}
        </View>
        <View style={{...box(66,5,qw-189,44),justifyContent:'center'}}>
          {text(track?.title||s.title,16,on?'#16161a':active?accent:white)}
          {text(track?.artist||artist||songQueue?.album||'',13,on?'#444':muted)}
        </View>
        <View style={{...box(qw-119,0,60,54),alignItems:'flex-end',justifyContent:'center'}}>
          {text(clock(Math.floor(+track?.duration/1000)||(active?duration:0)),14,on?'#222':muted)}
        </View>
        </Pressable>
        {track&&<Pressable accessibilityRole="button" accessibilityLabel={'Queue options · '+track.title}
          onPress={()=>setEditingSong({i,n:0})} style={{...box(qw-44,0,44,54),alignItems:'center',justifyContent:'center'}}>
          {text('•••',17,on?accent:white)}</Pressable>}
      </View>;
    };
    const y=cover+48;
    return <View style={{position:'absolute',top:0,left:0,right:0,bottom:0,backgroundColor:'#0e0e13'}}>
      <View style={{...box(left+(span-cover)/2,32,cover,cover),alignItems:'center',justifyContent:'center',overflow:'hidden',
        borderRadius:12*unit,backgroundColor:'#24242e'}}>
        {songQueue?.cover({width:cover*unit,height:cover*unit})||text('♫',64,accent)}
      </View>
      {mobile&&<Pressable accessibilityLabel="Back" onPress={()=>command('back')} style={box(12,8,48,48)}>{icon('back',false,28*unit)}</Pressable>}
      <View style={box(left,y,span,78)}>
        {text(song?.title||s.title,21)}
        {text(songQueue?.album||'',15,muted,{marginTop:4*unit})}
        {text(artist||'',15,muted)}
      </View>
      <Pressable accessibilityLabel="Seek" onPress={e=>{if(duration)command('jump',duration*Math.min(1,Math.max(0,e.nativeEvent.locationX/(span*unit))));}}
        style={{...box(left,y+72,span,22),justifyContent:'center'}}>
        <View pointerEvents="none" style={{height:4*unit,borderRadius:2*unit,backgroundColor:'#45454a'}}>
          <View style={{width:(100*ratio)+'%',height:'100%',backgroundColor:accent}}/>
        </View>
      </Pressable>
      <View style={{...box(left,y+96,span,24),flexDirection:'row',justifyContent:'space-between'}}>
        {text(clock(pos),13,muted)}{text(s.failed?'Track unavailable':loading?'Opening…':s.paused?'Paused':'',13,accent)}
        {text('−'+clock(Math.max(0,duration-pos)),13,muted)}
      </View>
      {['previous','toggle','next'].map((name,i)=>{
        const on=songFocus<0&&musicControl===i,disabled=i===2&&!songs[songIndex+1];
        return <Pressable key={name} accessibilityRole="button" accessibilityLabel={i===1?(s.paused?'Resume':'Pause'):i?'Next track':'Previous track'}
          disabled={disabled} onPress={()=>transport(i)} onFocus={()=>{focusSong(-1);focusMusic(i);}}
          style={{...box(left+span/2-25+(i-1)*78,y+124,50,50),backgroundColor:on?white:'#27272c',opacity:disabled ? .35 : 1,
            alignItems:'center',justifyContent:'center',borderRadius:25*unit}}>{icon(name,on,26*unit)}</Pressable>;
      })}
      {songQueue&&<Pressable accessibilityRole="button" accessibilityLabel={songQueue.shuffled?'Restore original order':'Shuffle'}
        onPress={toggleShuffle} onFocus={()=>{focusMusic(3);focusSong(-1);}}
        style={{...box(qx+qw-173,start-10,173,36),borderRadius:18*unit,alignItems:'center',justifyContent:'center',
          backgroundColor:musicControl===3&&songFocus<0?white:'#292932'}}>
        {text(songQueue.shuffled?'Restore order':'Shuffle',15,musicControl===3&&songFocus<0?'#16161a':accent)}
      </Pressable>}
      <View style={box(qx,start,qw-180,25)}>{text('Now Playing',16)}</View>
      {row(songIndex,start+30)}
      {songs.length>1&&<View style={box(qx,start+100,360,25)}>{text(begin<=songIndex?'Queue':'Next Up',16)}</View>}
      {Array.from({length:capacity},(_,i)=>row(begin+i+(begin<=songIndex&&begin+i>=songIndex?1:0),start+130+i*57))}
      {editingSong&&<View style={{position:'absolute',top:0,bottom:0,left:0,right:0,backgroundColor:'#000b',alignItems:'center',justifyContent:'center'}}>
        <View style={{width:Math.min(390,width-32),padding:14,backgroundColor:'#1e1e25',borderRadius:18}}>
          {text(songs[editingSong.i]?.title,18,white,{marginBottom:12})}
          {[...songActions(editingSong.i),['close','Cancel']].map(([id,title],n)=>
            <Pressable key={id} accessibilityRole="button" accessibilityLabel={title}
              onPress={()=>editSong(editingSong.i,n)} style={{height:Math.min(48,(height-94)/6),borderRadius:8,justifyContent:'center',
                paddingLeft:14,backgroundColor:n===editingSong.n?white:'transparent'}}>
              {text(title,16,n===editingSong.n?'#15151b':id==='remove'?'#ff8686':white)}
            </Pressable>)}
        </View>
      </View>}
    </View>;
  }
  if(loading&&mobile&&live)return <View style={{position:'absolute',top:0,bottom:0,left:0,right:0,alignItems:'center',justifyContent:'center',backgroundColor:'#000'}}>
    <Text style={{color:'white',fontSize:18,marginBottom:16}}>Starting Live TV…</Text>
    <Pressable accessibilityRole="button" onPress={()=>command('back')} style={{borderRadius:24,paddingHorizontal:32,paddingVertical:14,backgroundColor:'#27272b'}}>
      <Text style={{color:'white',fontSize:16}}>Stop</Text>
    </Pressable>
  </View>;
  if(loading)return <View style={{...frame(0,0,w,h),backgroundColor:'#000'}}/>;
  if(mobile)return <TouchPlayer logo={logo} dashboard={dashboardGroups} episode={episodeText(s)} menuTitle={menuTitle} {...{s,open,controls,icon,chapter,status,ratio,enter,rows,pick,page,hide,wake,columns,clock,duration,pos,command,quickSeek,hint:delta?(delta>0?'+':'')+delta+' s':hint,pip,listen,roomLabel}}
    skip={marker} onSkip={skip} closeMenu={()=>key('back')} back={()=>key('back')}
    {...{next,left,summary,artwork}} markers={p.chapterMarkers}/>;
  return <View style={frame(0,0,w,h)} {...(web?{onPointerMove:()=>{keyboard.current=false;wake();}}:null)}>
    {mobile&&dim>0&&<View pointerEvents="none" style={{...frame(0,0,w,h),backgroundColor:'#000',opacity:dim}}/>}
    <Pressable focusable={false} accessibilityRole="button" accessibilityLabel="Show Playback Controls"
      onTouchEnd={mobile?()=>{
        const g=gesture.current;
        if(g?.videoDim!=null){send('videoDim',g.videoDim);delete g.videoDim;}
      }:undefined}
      onTouchStart={mobile?gestureStart:undefined} onTouchMove={mobile?gestureMove:undefined}
      onPress={()=>{if(mobile&&gesture.current?.moved)return;if(!p.clickPause||!p.quietPause)wake();if(p.clickPause)command('toggle');}} style={frame(0,0,w,h)}/>
    {showDashboard&&!page&&!showingSummary&&!s.ended&&!s.failed&&<View pointerEvents="none"
      testID="playback-dashboard" style={{position:'absolute',bottom:(open?140:18)*u,left:24*u,right:24*u,
        flexDirection:'row',padding:12*u,borderRadius:14*u,backgroundColor:'#09090dce',minHeight:(sampling?276:0)*u}}>
      {dashboardGroups}
    </View>}
    <Animated.View pointerEvents={open&&page!=='chapters'?'box-none':'none'} style={{...frame(0,0,w,h),opacity:page==='chapters'?0:fade}}>
      <View pointerEvents="none" style={{position:'absolute',top:0,left:0,right:0,height:(showingSummary?194:64)*u,backgroundColor:'rgba(0,0,0,.72)'}}/>
      <View pointerEvents="none" style={{position:'absolute',bottom:0,left:0,right:0,height:(live?72:100)*u,backgroundColor:'rgba(0,0,0,.72)'}}/>
      {showingSummary&&<Text numberOfLines={5} style={{...frame(48,78,w-96,108),color:white,fontSize:16*u,lineHeight:21*u}}>{summary}</Text>}
      {logo(frame(38,5,110,54))}
      <View style={{...(s.playerLogo?frame(162,4,w-210,56):frame(48,4,w-96,56)),justifyContent:'center'}}>
        {text(s.series||s.title||'Live TV',21)}
        {!live&&!!chapter&&!s.series&&text(chapter,15,muted)}
        {!!roomLabel&&text(roomLabel,15,accent)}
        {!!s.series&&text([...new Set([episodeText(s),chapter].filter(Boolean))].join('  ·  '),15,muted)}
      </View>
      {!live&&<View style={frame(48,h-98,w-96,40)}>
        {text(clock(pos),14,white,frame(0,10,72,23))}
        {hit('Seek',e=>{wake();scrub(null);command('jump',Math.round(duration*Math.min(1,Math.max(0,e.nativeEvent.locationX/((w-294)*u)))));},
          {...frame(53,0,w-294,38),justifyContent:'center'},<View pointerEvents="none" style={{height:(focus===-1?7:4)*u,borderRadius:6*u,backgroundColor:'#ffffff66'}}>
            <View style={{width:(ratio*100)+'%',height:'100%',backgroundColor:accent,borderRadius:4*u}}/>
            {p.chapterMarkers&&(s.markers||[]).filter(m=>['intro','credits'].includes(m.type)&&
              m.start>=0&&m.end>m.start&&m.end<=duration).map((m,i)=><View key={'range'+i}
              style={{...frame(m.start/duration*(w-294),0,(m.end-m.start)/duration*(w-294),focus===-1?7:4),backgroundColor:'#ffce80'}}/>)}
            {p.chapterMarkers&&chapters.filter(c=>duration>c.time&&c.time>0).map((c,i)=><View key={i} style={{...frame(c.time/duration*(w-294),0,2,5),backgroundColor:'#151515'}}/>)}
            <View style={{...frame(ratio*(w-294)-6,-4,13,13),borderRadius:8*u,backgroundColor:white}}/>
          </View>,()=>setFocus(-1))}
        {text('−'+clock(Math.max(0,duration-pos))+(status?'  ·  '+status:''),p.showPlaybackPercent&&end?11:13,white,{...frame(w-244,10,148,24),textAlign:'right'})}
      </View>}
      {controls.map(([k,name,disabled],i)=>{
        if(disabled)return null;
        const on=i===focus&&!page;
        const slot=controls.slice(0,i).filter(control=>!control[2]).length;
        const x=i<transportEnd?60+slot*45+(!live&&i>=play?(i===play?3:6):0):w-60-(controls.length-1-i)*45;
        return hit(name,()=>enter(k),{...frame(x-22,h-61,44,44),borderRadius:999,overflow:'hidden',...center},
          <View style={{...center,width:34*u,height:34*u,borderRadius:999,overflow:'hidden',backgroundColor:on?white:k==='info'&&stats?accent:'#34343be6'}}>{icon(k==='back'?'stop':k,on)}</View>,()=>{wake();setFocus(i);});
      })}
      {focus>=0&&!!controls[focus]&&!page&&focus!==play&&
        <View pointerEvents="none" style={{position:'absolute',bottom:(live?76:104)*u,
          ...(focus<transportEnd?{left:38*u}:{right:38*u}),backgroundColor:'rgba(0,0,0,.76)',
          paddingHorizontal:10*u,paddingVertical:4*u,borderRadius:8*u,maxWidth:(w-76)*u}}>
          {text(controls[focus][1]+(['rewind','forward'].includes(controls[focus][0])?' '+p.seek+'s':''),15)}
        </View>}
    </Animated.View>
    {(!open||web&&!page)&&delta!==0&&<View pointerEvents="none" style={{...frame(delta>0?w-152:40,h/2-32,112,64),
      ...center,backgroundColor:'rgba(0,0,0,.68)',borderRadius:32*u}}>
      {text((delta>0?'+':'')+delta+' s',23,white)}
    </View>}
    {!!still&&page!=='chapters'&&!s.ended&&artwork({...frame(page?(w-399)/2-148:w/2-118,page?h/2-98:h/2-172,page?296:236,page?167:133),borderRadius:10*u})}
    {!!s.effectError&&!page&&open&&text(s.effectError,14,accent,frame(90,78,w-144,28))}
    {!!(hint||preview!==null||s.failed||s.buffering)&&<View pointerEvents="none" style={{...frame(w/2-165,h/2-25,330,50),...center,backgroundColor:'#101012dc',borderRadius:25*u}}>
      {text(s.failed?'Playback Failed':s.buffering?'Buffering…':preview!==null?[clock(pos),chapter].filter(Boolean).join('  ·  '):hint,17)}
    </View>}
    {!!marker&&!page&&hit(marker.type==='intro'?'Skip Intro':'Skip Credits',skip,
      {...frame(w-201,h-(open?197:78),162,44),...center,borderRadius:24*u,backgroundColor:focus===-3||!open?white:'#111111de'},
      text(marker.type==='intro'?'Skip Intro':'Skip Credits',16,focus===-3||!open?'black':white),()=>setFocus(-3))}
    {page==='chapters'&&<View style={{...frame(0,h-190,w,190),backgroundColor:'rgba(0,0,0,.80)'}}
      {...(web?{onWheel:e=>{e.stopPropagation();key((e.deltaY||e.deltaX)<0?'left':'right');}}:null)}>
      {hit('Close Chapters',()=>key('up'),{...frame(12,4,180,30),justifyContent:'center'},text('Chapters',16))}
      {text(chapters.length?(index+1)+' / '+chapters.length:'No Chapters',14,muted,{...frame(w-158,10,144,24),textAlign:'right'})}
      {chapters.slice(chapterStart,chapterStart+chapterCount).map((chapter,j)=>{
        const i=chapterStart+j,on=i===index,title=chapter.title||'Chapter '+(i+1);
        return hit('Chapter '+(i+1)+' · '+title,()=>pick(i),frame(12+204*j,35,188,140),<>
          <View style={{...frame(0,0,188,106),...center,backgroundColor:'#242428',borderRadius:7*u,overflow:'hidden'}}>
            {text(String(i+1),24,muted)}
            {artwork(frame(0,0,188,106),'chapters:'+i)}
            {text(clock(chapter.time),12,white,{position:'absolute',bottom:6*u,right:6*u,backgroundColor:'#000b',padding:3*u,borderRadius:4*u})}
            {on&&<View style={{...frame(0,0,188,106),borderWidth:3*u,borderRadius:7*u,borderColor:white}}/>}
          </View>
          {text(title,14,on?white:muted,frame(1,113,186,23))}
        </>,()=>select(i));
      })}
    </View>}
    {page==='file'&&<View style={{...frame(0,0,w,h),justifyContent:'center',backgroundColor:'#0009'}}>
      <InfoPanel title={names.file} unit={u} items={rows.map(r=>r.name)} scrollBy={fileScroll} back={()=>key('back')}/>
    </View>}
    {!!page&&page!=='file'&&page!=='chapters'&&<View {...(web?{onWheel:e=>{e.stopPropagation();key(e.deltaY<0?'up':'down');}}:null)} style={{...frame(w-399,0,399,h),backgroundColor:'#101013f7',padding:24*u}}>
      {hit('Close Menu',()=>key('back'),{height:53*u},text('‹   '+menuTitle,22))}
      {(page==='chapters'||page==='queue')&&queue.length>0&&hit(page==='chapters'?'Queue':'Chapters',()=>enter(page==='chapters'?'queue':'chapters'),{...frame(260,24,116,43),...center},text(page==='chapters'?'Queue':'Chapters',16,accent))}
      {!rows.length&&text('None Available',16,muted)}
      {rows.slice(start,start+count).map((r,i)=>{
        const n=start+i,on=n===index;
        return hit(r.name+(page==='shader'&&r.detail?' '+r.detail:'')+' '+n,()=>pick(n),{height:rowHeight*u,borderRadius:24*u,paddingHorizontal:15*u,flexDirection:'row',alignItems:'center',backgroundColor:on?white:'transparent'},
          <>{text((r.checked?'✓  ':'')+r.name,15,on?'black':white,{flex:1,marginRight:8*u})}{!!r.detail&&text(r.detail,14,on?'black':muted)}</>,()=>select(n));
      })}
      {rows.length>count&&<View style={{flexDirection:'row',...center}}>
        {hit('Scroll Up',()=>key('up'),{width:65*u,...center},text('▲',17))}
        {text((index+1)+' / '+rows.length,13,muted)}
        {hit('Scroll Down',()=>key('down'),{width:65*u,...center},text('▼',17))}
      </View>}
    </View>}
    {s.ended&&!!next&&<View style={{...frame(w-380,h-165,352,140),padding:18*u,backgroundColor:'#18181b',borderRadius:20*u}}>
      {artwork({...frame(232,10,104,58),borderRadius:6*u})}
      {text(cancelNext?'Up Next':'Up Next   ·   '+left+' s',14,accent)}{text(next,18,white,{width:210*u})}
      <View style={{flexDirection:'row',marginTop:12*u}}>{['Play Now','Cancel'].map((v,i)=>hit(v,()=>command(i?'back':'next'),{...center,width:134*u,height:40*u,borderRadius:24*u,backgroundColor:!!i===cancelNext?'white':'#343438'},text(v,15,!!i===cancelNext?'black':white),()=>setCancelNext(!!i)))}</View>
    </View>}
  </View>;
}
