import React,{useCallback,useEffect,useMemo,useRef,useState} from 'react';
import {ActivityIndicator,AppState,StyleSheet,Image,NativeEventEmitter,NativeModules,Pressable,Text,View,
  requireNativeComponent,useWindowDimensions} from 'react-native';
import {TVEventControl,Platform} from 'react-native';
import Video from 'react-native-video';
import {useTVEventHandler} from 'react-native';
import {createRemote,createMotion} from './remote';

const mobile=!Platform.isTV;
function useInput(send,screen,playing) {
  const momentum=useRef(null),motion=useRef(null);
  useEffect(()=>{
    if(!screen||mobile)return;
    motion.current=createMotion();
    TVEventControl.enableTVPanGesture();
    return ()=>{
      clearTimeout(momentum.current);
      motion.current=null;
      TVEventControl.disableTVPanGesture();
    };
  },[screen]);
  useEffect(()=>{
    if(mobile&&!playing)return;
    const sub=emitter.addListener('FelzyRemoteSelection',key=>{
      if(mobile){
        send(key);
        return;
      }
      clearTimeout(momentum.current);
      if(key==='touchTap'){
        if(playing)send('showControls');
        return;
      }
      send(key==='context'&&!screen?'select':key);
    });
    return ()=>sub.remove();
  },[send,screen,playing]);
  const remoteAction=useMemo(createRemote,[]);
  const held=useRef(null);
  useEffect(()=>{
    const stop=()=>{clearTimeout(momentum.current);clearInterval(held.current);held.current=null;};
    const sub=AppState.addEventListener('change',stop);
    return ()=>{stop();sub.remove();};
  },[]);
  useEffect(()=>{
    if(mobile)return;
    TVEventControl.enableTVMenuKey();
    return ()=>TVEventControl.disableTVMenuKey();
  },[]);
  useTVEventHandler(useCallback(event=>{
    if(event.eventType==='pan'&&event.body?.state==='Began')clearTimeout(momentum.current);
    const direction={longLeft:'left',longRight:'right',longUp:'up',longDown:'down'}[event.eventType];
    if(direction){
      clearTimeout(momentum.current);
      clearInterval(held.current);
      if(event.eventKeyAction===0){
        send(direction);
        held.current=setInterval(()=>send(direction),110);
      }
      return;
    }
    const pan=event.eventType==='pan';
    if(screen&&event.eventType==='playPause'&&event.eventKeyAction!==0){send('albumPlay');return;}
    const action=pan?null:remoteAction(event,1);
    if(!pan&&!action)return;
    if(!motion.current||(!pan&&!['left','right','up','down'].includes(action))){
      if(action){clearTimeout(momentum.current);send(action);}
      return;
    }
    const move=motion.current(event);
    if(!move)return;
    clearTimeout(momentum.current);
    let remaining=move.steps;
    const tick=()=>{
      send(move.key);
      if(--remaining)momentum.current=setTimeout(tick,95);
    };
    if(move.delayed)momentum.current=setTimeout(tick,95);else tick();
  },[send,remoteAction,screen]));
}

import {frames} from './frame-report';
import PlayerOverlay from './PlayerOverlay';
import PlexAccess from './PlexAccess';
import Home from './Home';
const Picture=requireNativeComponent('FelzyHomeArt');
function Art({item,style,hero,logo,fallback,station,posterMode,blurred}) {
  const [ratio,setRatio]=useState(0);
  const width=ratio?Math.min(style.width,style.height*ratio):style.width;
  return <>{logo&&!ratio&&fallback}
    <Picture blurred={!!blurred} handle={item.art+':'+(station?'station':logo?'logo':hero?'hero':posterMode||'poster')}
      onReady={logo?e=>setRatio(e.nativeEvent.ratio):undefined}
      style={logo?{...style,width}:style}/>
  </>;
}
const plex=NativeModules.PlexControl;
const emitter=new NativeEventEmitter(plex);
const send=key=>plex.command(key);
const ink='#0b0b0d';

const TapSurface=mobile?requireNativeComponent('FelzyPlaybackSurface'):null;
const NativeMpv=requireNativeComponent('FelzyMpv');
function LaunchBrand(){
  return <View style={{flex:1,backgroundColor:'#0b0b0d',alignItems:'center',justifyContent:'center'}}>
    <Image accessibilityLabel="Felzy" source={require('./felzy-wordmark.png')} resizeMode="contain"
      style={mobile?{width:200,height:85}:{width:'28%',height:'22%'}}/>
  </View>;
}
export default function PlexApp() {
  const [state,set]=useState({page:'starting'});
  useEffect(()=>{
    const sub=emitter.addListener('FelzyPlexChanged',set);
    send('start');
    return ()=>sub.remove();
  },[]);
  const [launching,setLaunching]=useState(mobile);
  useEffect(()=>{
    if(!launching)return;
    if(!['starting','loading'].includes(state.page)){setLaunching(false);return;}
    // A slow restore must still expose the cancel action.
    const id=setTimeout(()=>setLaunching(false),6000);
    return ()=>clearTimeout(id);
  },[launching,state.page]);
  if(state.page==='starting'||(launching&&state.page==='loading'))return <LaunchBrand/>;
  return <Connected state={state}/>;
}

function Connected({state:s}) {
  const {width,height}=useWindowDimensions();
  const scale=Math.min(width/960,height/540);
  const playing=s.page==='player';
  const [dropSummary,setDrops]=useState(null);
  const switching=useRef(false),cacheWait=useRef(false);
  React.useLayoutEffect(()=>{
    if(!playing)return;
    frames.reset();
    switching.current=cacheWait.current=false;
    setDrops(null);
  },[playing,s.mpv,s.url]);
  const [sampling,sample]=useState(null),[reading,receive]=useState(null);
  const diagnostics=s.mpv&&sampling===s.mpv&&reading?.token===s.mpv?reading.values:null;
  const [tuning,tune]=useState({});
  const [ended,end]=useState(false);
  useEffect(()=>{end(false);if(!playing)tune({});},[s.url,playing]);
  const source=useMemo(()=>s.url?{uri:s.url,headers:s.headers,type:s.direct?'mp4':'m3u8'}:null,[s.url]);
  const videoHeight=useRef(0),videoWidth=useRef(0),video=useRef(null),loaded=useRef(null);
  useEffect(()=>{
    if (s.url && loaded.current===s.url) video.current?.seek(s.seek,0.5);
    if (!s.url) loaded.current=null;
  },[s.serial,s.url]);
  // Some streams stop emitting progress at the last decodable frame.
  const clock=useRef({}),[attempt,reload]=useState(0);
  const finish=()=>s.music||(s.next&&s.preferences?.autoplay!==false)?end(true):send('end');
  useEffect(()=>{
    const sample=clock.current={at:Date.now(),time:s.position||0,target:s.seek||0};
    if(!playing||s.mpv||s.live||s.paused||ended)return;
    const timer=setInterval(()=>{
      if(Date.now()-sample.at<6000)return;
      const remaining=s.duration-sample.time;
      if(s.duration>30&&remaining>=-2&&remaining<=5&&sample.advanced){
        clearInterval(timer);
        finish();
      }else if(!sample.retried&&sample.target>0&&Math.abs(sample.target-sample.time)>6){
        // Reopen the same rendition once if AVPlayer never completed the seek.
        sample.retried=true;
        loaded.current=null;
        reload(n=>n+1);
      }
    },500);
    return ()=>clearInterval(timer);
  },[playing,s.url,s.serial,s.paused,ended,s.live,s.duration,s.next]);
  const trackName=(t,i)=>[t.title,t.language].filter(Boolean).join(' · ')||("Track "+(i+1));
  const input=useRef(null),memory=useRef(new Map());
  const waiting=!!s.loadingShelf||s.page==='prepare'||s.page==='retry';
  const waitRef=useRef(false);
  waitRef.current=waiting;
  const route=useCallback(key=>{
    if(waitRef.current){if(key==='back')send('back');return;}
    (input.current||send)(key);
  },[]);
  useInput(route,s.page==='dashboard'&&!s.loadingShelf?s.model?.scope||'dashboard':null,playing);
  useEffect(()=>{
    const sub=AppState.addEventListener('change',v=>{if(!mobile&&v==='background') send('background');});
    return ()=>sub.remove();
  },[]);
  const frame=(left,top,w,h)=>({position:'absolute',left:left*scale,top:top*scale,width:w*scale,height:h*scale});
  const access=s.page==='login'?{kind:'credentials',title:s.title}:s.page==='link'?{kind:'link',code:s.title}:s.page==='account'&&s.serverNames?
    {kind:'servers',items:s.serverNames,selection:s.selection}:s.page==='loading'&&!s.loadingShelf?
    {kind:'busy',title:s.title}:s.page==='provider'||s.page==='menu'?
    {kind:'choices',title:s.title,code:s.code,detail:s.subtitle,items:s.options,selection:s.selection}:
    s.page==='account'?{kind:'choices',title:s.title,items:['Media Services','Sign Out']}:
    !playing&&!waiting&&s.page!=='dashboard'?{kind:'choices',title:s.title||'Felzy',detail:s.subtitle,
      items:s.page==='confirm'?['Cancel','Sign Out']:['Try Again']}:null;
  function pickAccess(i) {
    if(s.page==='provider'||s.page==='menu')return send('option:'+i);
    if(s.page==='account')return send(s.serverNames?'openServer:'+i:i?'down':'up');
    if(s.page==='confirm'&&!i)return send('back');
    send(s.page==='link'?'newCode':'select');
  }
  return <View style={{backgroundColor:playing?'#000':ink,flex:1}}>
    {access?<PlexAccess mobile={mobile} key={s.page+':'+(access.code||access.title||'')} model={access} input={input}
      signIn={(url,user,password)=>plex.signIn(url,user,password)} pick={pickAccess} cancel={()=>send(['link','error','account'].includes(s.page)?'up':'back')}/>:
    s.page==='dashboard'||s.loadingShelf?<View style={{flex:1}}>
      <Home profileRequest={data=>plex.profileRequest(JSON.stringify(data))} mobile={mobile} libraryLoading={!mobile&&s.loadingShelf&&s.loadingLibrary} TVEventControl={TVEventControl} key={JSON.stringify([s.model.layoutScope,s.model.scope])} model={s.model} input={input} memory={memory} dispatch={send} Art={Art}/>
      {mobile&&s.loadingShelf&&<View style={{position:'absolute',left:0,right:0,top:0,bottom:0,backgroundColor:'rgba(0,0,0,0.42)',alignItems:'center',justifyContent:'center'}}>
        <ActivityIndicator size="large" color="#fff"/>
      </View>}
    </View>:mobile&&s.page==='prepare'&&s.title==='Tuning channel'?<View style={{flex:1,backgroundColor:'#000',alignItems:'center',justifyContent:'center'}}>
      <ActivityIndicator size="large" color="#fff"/>
      <Text style={{color:'white',marginVertical:16,fontSize:18}}>Tuning channel…</Text>
      <Pressable accessibilityRole="button" onPress={()=>send('back')} style={{borderRadius:24,paddingHorizontal:32,paddingVertical:14,backgroundColor:'#27272b'}}>
        <Text style={{color:'white',fontSize:16}}>Cancel</Text>
      </Pressable>
    </View>:(s.page==='prepare'||s.page==='retry')?<View style={{flex:1,backgroundColor:'#000'}}/>:waiting?<View style={{flex:1,alignItems:'center',justifyContent:'center',backgroundColor:'#090909'}}>
      <ActivityIndicator size="large" color="#fff"/>
      <Text style={{color:'#fff',marginTop:16*scale,fontSize:18*scale}}>{s.title}</Text>
    </View>:<View style={{width:mobile?width:960*scale,height:mobile?height:540*scale}}>
      {playing?<React.Fragment>
        {s.mpv?<NativeMpv key={s.mpv} pointerEvents="none" onFinish={finish}
          onDiagnostics={({nativeEvent:e})=>{
            if(e.token!==s.mpv)return;
            if(e.switching!=null){
              switching.current=e.switching;
              frames.sample({switching:e.switching,paused:true});
            }
            if(e.measurement)setDrops(frames.sample({...e.measurement,switching:switching.current}));
            if(e.values&&sampling===s.mpv)receive(e);
          }}
          style={{backgroundColor:'#000',...(mobile?{width,height}:frame(0,0,960,540)),transform:[{scale:1+(tuning.zoom||0)/100}]}}
          config={{token:s.mpv,diagnostics:sampling===s.mpv?'yes':'no',serial:String(s.serial),seek:String(s.seek),listening:s.listening?'yes':'no',pause:s.paused?'yes':'no',
            speed:String(tuning.speed||s.preferences?.speed||1),volume:String(tuning.volume??s.preferences?.volume??100),
            'audio-delay':String(tuning.audioDelay??s.preferences?.audioDelay??0),
            'sub-delay':String(tuning.subtitleDelay??s.preferences?.subtitleDelay??0),
            mute:s.muted?'yes':'no',fit:tuning.fit??s.preferences?.fit??'Contain',
            aid:String(s.audioIndex??0),sid:String(s.captionIndex??-1)}}/>:<Video playInBackground={mobile} enterPictureInPictureOnLeave={mobile&&!s.listening&&s.preferences?.autoPip!==false} key={attempt} preferredForwardBufferDuration={s.preferences?.bufferSeconds??0} ref={video} source={source} focusable={false}
          selectedAudioTrack={s.audioIndex==null?undefined:{type:'index',value:s.audioIndex}}
          selectedTextTrack={s.captionIndex==null?undefined:s.captionIndex<0?{type:'disabled'}:{type:'index',value:s.captionIndex}} paused={s.paused} muted={s.muted} resizeMode={(tuning.fit??s.preferences?.fit)==='Cover'?'cover':'contain'}
          volume={Math.min(1,(tuning.volume??s.preferences?.volume??100)/100)} rate={s.live?1:tuning.speed||s.preferences?.speed||1}
          style={{backgroundColor:'#000',...(mobile?{width,height}:frame(0,0,960,540)),transform:[{scale:1+(tuning.zoom||0)/100}]}} progressUpdateInterval={250}
          onLoad={e=>{
            videoHeight.current=Math.round(e.naturalSize.height);
            videoWidth.current=Math.round(e.naturalSize.width);
            loaded.current=s.url;
            plex.tracks((e.audioTracks||[]).map(trackName),(e.textTracks||[]).map(trackName));
            if (s.seek>0) video.current?.seek(s.seek);
          }}
          onBuffer={e=>{
            cacheWait.current=e.isBuffering;
            frames.sample({position:clock.current.time,paused:s.paused,buffering:e.isBuffering});
          }}
          onProgress={e=>{
            setDrops(frames.sample({position:e.currentTime,paused:s.paused,buffering:cacheWait.current,
              dropped:s.rendererDrops,switching:s.displaySwitching}));
            const sample=clock.current;
            if(e.currentTime!==sample.time){
              sample.advanced=sample.advanced||e.currentTime>sample.time;
              if(Math.abs(e.currentTime-sample.target)<3)sample.target=0;
              sample.time=e.currentTime;
              sample.at=Date.now();
            }
            plex.progress(e.currentTime,videoWidth.current);
          }}
          onReadyForDisplay={()=>send('ready')} onEnd={finish} onError={e=>send('failed-'+(Number(e.error?.code)||0))}/>}
        {mobile&&s.listening&&<View pointerEvents="none" style={{...StyleSheet.absoluteFillObject,backgroundColor:'#090909',alignItems:'center',justifyContent:'center'}}>
          <Text style={{color:'white',fontSize:18}}>Audio Only</Text>
        </View>}
        <PlayerOverlay mobile={mobile} listen={mobile&&(s.controlsReady||s.listening)?()=>send('listen'):null}
          pip={mobile&&!s.listening?()=>s.mpv?send('pip'):video.current?.enterPictureInPicture():null} memory={memory} loadRoom={()=>require('./generated/room').roomFor} Picture={Picture} key={s.url} input={input} state={{...s,TapSurface,dropSummary,diagnostics:s.mpv?diagnostics:{
            width:videoWidth.current,height:videoHeight.current,'current-vo':'AVPlayer',
            'video-format':s.sourceDiagnostics?.videoCodec,'audio-codec-name':s.sourceDiagnostics?.audioCodec,
            'current-tracks/audio/demux-channel-count':s.sourceDiagnostics?.audioChannels
          },supportsDiagnostics:!!s.mpv,playMethod:s.mode?.split('   ')[0],provider:s.service,ready:s.progressing||s.paused,ended,
          info:[s.castService||s.service,s.mode,s.mpv?'mpv':'AVPlayer',s.mpv?s.outputInfo:videoWidth.current&&videoWidth.current+' × '+videoHeight.current,...(s.playbackStats||[]).map(line=>dropSummary&&line.startsWith('Dropped Frames ·')?'Dropped Frames · '+dropSummary:line),...(s.fileInfo||[]).filter(line=>!s.playbackStats?.some(stat=>stat.split(" · ")[0]===line.split(" · ")[0]))],qualities:s.canChangeQuality===false?[]:['Automatic','Direct stream','Transcode'],
          audio:(s.soundNames||[]).map((name,id)=>({name,id,selected:id===(s.audioIndex??0)})),
          subs:['Off',...(s.captionNames||[])].map((name,i)=>({name,id:i-1,selected:i-1===(s.captionIndex??-1)}))}}
          command={(k,v)=>{
            if(k==='diagnostics:on'||k==='diagnostics:off'){
              receive(null);sample(k==='diagnostics:on'?s.mpv:null);return;
            }
            if(k==='remember'||k==='videoDim')memory.current.delete('preferences');
            if(['fit','zoom','speed','audioDelay','subtitleDelay','volume'].includes(k))return tune(old=>({...old,[k]:v}));
            send(k==='toggle'?'select':k==='back'&&ended?'end':v===undefined?k:k+':'+(k==='jump'?Math.floor(v):v));
          }}/>
      </React.Fragment>:null}
    </View>}
    {!mobile&&<Pressable key={s.loadingShelf?'dashboard':s.page} focusable hasTVPreferredFocus accessibilityLabel={'Felzy '+s.page} testID={s.model?'shared-'+s.model.view:playing && s.progressing?'video-progress':'page-'+s.page}
      tvParallaxProperties={{enabled:false}} onAccessibilityTap={()=>route('select')}
      style={{position:'absolute',left:0,right:0,top:0,bottom:0}}/>}
  </View>;
}
