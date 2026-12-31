import React,{useCallback,useEffect,useRef,useState} from 'react';
import {AppRegistry,AppState,BackHandler,DeviceEventEmitter,NativeModules,
  View,requireNativeComponent,useWindowDimensions} from 'react-native';

import PlayerOverlay from './portable/PlayerOverlay';
import PlexAccess from './portable/PlexAccess';
import Home from './portable/Home';
const Artwork=requireNativeComponent('FelzyArt');
const transport=NativeModules.Transport;
const mobile=transport.mobile===true;

// Mounted tiles keep their decoded image even after cache eviction. Only missing images listen for cache fills.
const pendingPosters=new Set();
function GridImage({item,style,preview,station,blurred}) {
  const read=()=>station?transport.homeLogo(item.version,item.art):transport.homeArt(item.version,item.art,false,!!preview);
  const [handle,setHandle]=useState(read);
  React.useLayoutEffect(()=>{
    if(handle)return;
    const retry=()=>{
      const id=read();
      if(id){pendingPosters.delete(retry);setHandle(id);}
    };
    pendingPosters.add(retry);
    retry();
    return ()=>pendingPosters.delete(retry);
  },[item,preview,station,handle]);
  return handle?<Artwork blurred={!!blurred} handle={handle} style={style}/>:null;
}
function warmPoster(item){
  transport.homeArt(item.version,item.art,false,false);
}

function NativeArt({item,style,hero,logo,fallback,preview,station,blurred}) {
  if(mobile&&!hero&&!logo){
    const key=item.version+':'+item.art+':'+(station?'station:'+item.guideRevision:!!preview);
    return <GridImage key={key} item={item} style={style} preview={preview} station={station} blurred={blurred}/>;
  }
  const handle=logo||station?transport.homeLogo(item.version,item.art):transport.homeArt(item.version,item.art,!!hero,!!preview);
  if(logo&&!handle) return fallback;
  // Android caches logos on a left-aligned 720 x 154 transparent canvas.
  // Match its aspect ratio so CENTER_CROP never trims the title.
  if(logo) style={...style,width:style.height*720/154};
  return handle?<Artwork blurred={!!blurred} handle={handle} style={style}/>:null;
}

function Client({keyChannel='labKey'}) {
  const {width,height}=useWindowDimensions();
  const addingServer=useRef(false);
  const [frame,setFrame]=useState(null);
  const input=useRef(null),memory=useRef(new Map());
  const last=useRef(null),opening=useRef(false);
  const [restoring,setRestoring]=useState(!mobile);
  useEffect(()=>{
    if(mobile)return;
    // The native host reports welcome synchronously, before the saved account check runs.
    const timer=setTimeout(()=>setRestoring(false),180);
    return ()=>clearTimeout(timer);
  },[]);
  const send=useCallback((action,x=0,y=0)=>{
    const scene=transport.scene(!action&&last.current?'paint:'+last.current.version:action,width,height,x,y);
    opening.current=scene==='library-loading';
    if(opening.current){
      setFrame(previous=>previous?.loading?previous:{...previous,loading:true});
      return;
    }
    if(scene==='paint'&&last.current) {
      for(const retry of pendingPosters)retry();
      setFrame({model:last.current});return;
    }
    if (!scene) return false;
    if(scene[0]==='!'){last.current=null;setFrame({access:JSON.parse(scene.slice(1))});return;}
    if(scene[0]==='@') {last.current=null;setFrame({player:JSON.parse(scene.slice(1))});return;}
    if(scene==='welcome') {addingServer.current=false;last.current=null;setFrame({welcome:true});return;}
    if (scene[0]==='{') {
      let model=last.current;
      if(!model || model.raw!==scene) {
        model=JSON.parse(scene);
        for(const group of model.rows) for(const item of group.items) item.version=model.version;
        last.current=model;
        model.raw=scene;
        transport.report('home-'+model.view);
      }
      addingServer.current=false;
      setFrame({model});
      return;
    }
    setFrame({welcome:true});
  },[width,height]);
  useEffect(()=>{
    // A recreated TV root may mount before currentActivity is attached. Retry only
    // a passive read, never replay the button press that opened the screen.
    let timer;
    const refresh=(attempt=0)=>{
      clearTimeout(timer);
      if(send('')===false&&!mobile&&attempt<7)
        timer=setTimeout(()=>refresh(attempt+1),Math.min(500,40*2**attempt));
    };
    const route=action=>{
      if(opening.current&&action&&action!=='back')return;
      if(action&&!opening.current&&input.current)input.current(action);
      else send(action);
    };
    const key=DeviceEventEmitter.addListener(keyChannel,route);
    const back=BackHandler.addEventListener('hardwareBackPress',()=>{route('back');return true;});
    const state=mobile?null:AppState.addEventListener('change',value=>{
      if(value==='active')refresh();else clearTimeout(timer);
    });
    refresh();
    return ()=>{clearTimeout(timer);state?.remove();key.remove();back.remove();};
  },[send,keyChannel]);
  if(frame?.access){
    const pick=i=>{
      if(i<0&&addingServer.current)memory.current.set('returnToServers',true);
      send('access:'+frame.access.id+':'+i);
    };
    return <PlexAccess mobile={mobile} onField={(row,editor)=>transport.report('form-focus-'+row+'-'+editor)} signIn={(url,user,password)=>transport.signIn(frame.access.id,url,user,password)} key={frame.access.id} model={frame.access} input={input} pick={pick} cancel={()=>pick(-1)}/>;
  }
  if(!mobile&&(!frame||(restoring&&frame.welcome)))return <PlexAccess model={{kind:'busy',title:'Felzy'}}
    input={input} cancel={()=>send('back')} pick={()=>{}}/>;
  if(!frame)return <View style={{flex:1,backgroundColor:'#0b0b0d'}}/>;
  if(frame.welcome)return <PlexAccess mobile={mobile} model={{kind:'providers',items:['Plex','Jellyfin','Emby']}}
    input={input} pick={i=>send('service:'+i)} cancel={()=>send('back')}/>;
  if(frame.player) return <PlayerOverlay mobile={mobile} listen={()=>transport.listen()} pip={transport.canPip?()=>transport.pip():null} memory={memory} loadRoom={()=>require('./portable/generated/room').roomFor} Picture={Artwork} key={frame.player.id} state={frame.player} input={input} command={(key,v)=>{
    if(key==='remember'||key==='videoDim') memory.current.delete('preferences');
    send(v===undefined?key:(key==='preview'||key==='sleep'||key==='queue'||key==='quality'||key==='remember'||key==='videoDim'||key==='jump'?'':'osd:')+key+':'+v);
  }}/>;
  if(frame.model) return <Home profileRequest={data=>transport.profileRequest(JSON.stringify(data))} gridImage={mobile?null:GridImage} warmPoster={mobile?null:warmPoster} mobile={mobile} libraryLoading={frame.loading} key={frame.model.version} model={frame.model}
    input={input} memory={memory} dispatch={(action,selected)=>{
      if(action.startsWith('addserver:'))addingServer.current=true;
      if(!/^(item|play|resume):/.test(action))return send(action);
      const target=selected?.mediaId!=null?'media:'+encodeURIComponent(String(selected.mediaId))+':':'';
      send('page:'+frame.model.version+':'+target+action);
    }} Art={NativeArt}/>;
  return null;
}
AppRegistry.registerComponent('FelzyBeta',()=>Client);
