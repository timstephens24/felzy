import React,{useCallback,useEffect,useRef,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {ActivityIndicator,Image,Pressable,Text,View} from 'react-native';

import NativePlayback from './NativePlayback';
import DesktopLogin from './DesktopLogin';
import PlexAccess from './PlexAccess';
import Home from './Home';
import {defaults,colors,subtitleColor} from './preferences';
import {releaseInfo} from './releases';
import {Player,useInput} from './host';

function Art({item,style,hero,logo,fallback,station,posterMode,blurred}) {
  const [loaded,setLoaded]=useState(false);
  if(station) return <img alt="" src={'/station/'+item.art} style={{...style,objectFit:'contain'}}/>;
  if(logo) return <>{!loaded&&fallback}
    <img alt="" src={'/logo/'+item.art} onLoad={()=>setLoaded(true)}
      style={{...style,opacity:loaded?1:0,objectFit:'contain',objectPosition:'left center'}}/>
  </>;
  return <Image blurRadius={blurred?18:0} source={{uri:(hero?'/hero/':posterMode==='Season'?'/season/':posterMode==='Thumbnail'?'/still/':'/art/')+item.art}} resizeMode="cover" style={style}/>;
}

function Button({name,action}) {
  return <Pressable accessibilityRole="button" accessibilityLabel={name} onPress={action}
    style={{paddingHorizontal:26,paddingVertical:13,borderRadius:26,backgroundColor:'#fff'}}>
    <Text style={{fontWeight:'700',fontSize:17,color:'#080f1b'}}>{name}</Text>
  </Pressable>;
}

function Playback({item,close,preferences:p}) {
  const seek=useRef(null);
  const shadow=p.border?'0 0 '+p.border+'px '+colors[p.outline]:'none';
  const background=colors[p.background]+Math.round(p.opacity*2.55).toString(16).padStart(2,'0');
  const [warning,warn]=useState('');
  const [paused,setPaused]=useState(false);
  useEffect(()=>{
    if(!p.sleep) return;
    const timer=setTimeout(()=>setPaused(true),p.sleep*60000);
    return ()=>clearTimeout(timer);
  },[p.sleep]);
  const [info,setInfo]=useState(true);
  useEffect(()=>{
    setInfo(true);
    if(paused||!p.hideInfo) return;
    const timer=setTimeout(()=>setInfo(false),5000);
    return ()=>clearTimeout(timer);
  },[paused,p.hideInfo]);
  const [failed,setFailed]=useState(false);
  useInput(useCallback(key=>{
    if(key==='back') close();
    if(key==='left'||key==='right') seek.current?.(key==='left'?-p.seek:p.seek);
    if(key==='up'||key==='down') seek.current?.(key==='down'?-p.largeSeek:p.largeSeek);
    if(key==='select') setPaused(p=>!p);
  },[close]));
  return <View testID="stream-player" style={{flex:1,justifyContent:'center',alignItems:'center',gap:18}}>
    <style>{'video::cue {color:'+subtitleColor(p.text)+';background-color:'+background+';font-size:'+p.font+'px;font-weight:'+
      (p.bold?'bold':'normal')+';font-style:'+(p.italic?'italic':'normal')+';text-shadow:'+shadow+';}'}</style>
    {failed?<Text style={{color:'white'}}>{item.stream?'Live playback failed ('+failed+')':'This format could not play on this desktop.'}</Text>:
      <Player onClick={p.clickPause?()=>setPaused(v=>!v):undefined} seek={seek} preferences={p} style={{width:'96%',height:'80%',objectFit:p.fit==='Cover'?'cover':'contain'}} stream={item.stream||'/stream/'+item.art}
        picks={item.picks} warn={warn} resume={item.resume} paused={paused} failed={reason=>{if(item.stream) fetch('/stop',{method:'POST'}).catch(()=>{});setFailed(item.stream?reason:true);}}/>}
    <View style={{flexDirection:'row',gap:14}}>
      {p.playInfo&&info&&<Text style={{color:'white'}}>{[item.stream?'Live TV':'Desktop',item.resolution,item.codec,item.audio,!item.stream&&p.speed+'×'].filter(Boolean).join(' · ')}</Text>}
      {!!warning&&<Text style={{color:'white'}}>{warning}</Text>}
      {!failed&&<Button name={paused?'Resume':'Pause'} action={()=>setPaused(!paused)}/>}
      <Button name="Back" action={close}/>
    </View>
  </View>;
}

async function profileRequest(data){
  const result=await fetch('/local-profiles',{method:'POST',body:JSON.stringify(data)});
  if(!result.ok)throw Error('Profile operation failed. Reopen the app and retry.');
  return result.json();
}
function Live() {
  const [path,setPath]=useState('/library');
  const [profile,setProfile]=useState({});
  useEffect(()=>{fetch('/portrait').then(r=>r.json()).then(data=>setProfile(data)).catch(()=>{});},[]);
  const [refresh,reload]=useState(0);
  const [page,setPage]=useState(null);
  const [selected,setSelected]=useState(null);
  const [room,setRoom]=useState(null);
  const [tuning,setTuning]=useState(false);
  const [search,setSearch]=useState(false);
  const input=useRef(null),memory=useRef(new Map()),stack=useRef([]);
  const returning=useRef(null),visiting=useRef(false),switching=useRef(false);
  async function visit(target,type,item){
    if(switching.current)return;
    switching.current=true;
    setPage(null);
    try{
      await writes.current;
      const action=target?'homeVisit':'homeReturn';
      const index=target?page.layoutScope+':'+target:'';
      const result=await fetch('/accounts',{method:'POST',body:new URLSearchParams({action,index})});
      if(!result.ok)throw Error();
      visiting.current=!!target;
      stack.current=[];
      memory.current.clear();
      memory.current.set('started',true);
      setProfile({});
      setRoom(null);
      const portrait=await fetch('/portrait').then(r=>r.json()).catch(()=>null);
      if(portrait)setProfile(portrait);
      if(target){
        const sections=await fetch('/libraries');
        if(!sections.ok)throw Error();
        if(type==='guide'){
          const directory=await sections.json();
          if(directory.name!=='Plex'&&!directory.hasLiveTV)throw Error();
          setPage({...directory,homeVisit:true,homeGuide:crypto.randomUUID()});
          return;
        }
        go(type==='lookup'?'/lookup/'+item:'/section/'+item+'/0',true);
      }else go('/library',true);
    }catch{
      setPage({error:'network',homeVisit:visiting.current});
    }finally{switching.current=false;}
  }
  useEffect(()=>{
    if(returning.current?.path===path) {
      setPage(returning.current.page);
      returning.current=null;
      return;
    }
    const task=new AbortController();
    setPage(null);
    const deadline=setTimeout(()=>{task.abort();setPage({error:'timeout'});},90000);
    fetch(path,{cache:'no-store',signal:task.signal}).then(res=>{
      if(!res.ok)throw Error(res.status===401?'auth':'network');
      return res.json();
    }).then(model=>{if(!task.signal.aborted) setPage(model);})
      .catch(e=>{if(!task.signal.aborted)setPage({error:e.message==='auth'?'auth':'network'});})
      .finally(()=>clearTimeout(deadline));
    return ()=>{clearTimeout(deadline);task.abort();};
  },[path,refresh]);
  function go(next,replace=false) {
    if(next===path) {reload(n=>n+1);return;}
    if(!replace) {
      // Preserve the library on Back, without retaining an unbounded set of grids.
      if(page?.query) for(const entry of stack.current) delete entry.page;
      if(stack.current.length>=32)stack.current.shift();
      stack.current.push({path,page:page?.query? page:undefined});
    }
    setPath(next);
  }
  const [adding,setAdding]=useState(null);
  const linkRun=useRef(0);
  async function connect(form) {
    const attempt=++linkRun.current;
    if(form.action!=='poll')setAdding(v=>({...v,busy:true,error:false}));
    try {
      const response=await fetch('/accounts',{method:'POST',body:new URLSearchParams(form)});
      if(!response.ok) throw Error();
      const data=await response.json();
      if(attempt!==linkRun.current) return;
      if(data.ready) return location.reload();
      if(data.servers?.length) return setAdding({servers:data.servers});
      if(!data.code&&!data.waiting) throw Error();
      if(data.code) setAdding({code:data.code});
      setTimeout(()=>{if(attempt===linkRun.current) connect({action:'poll'});},data.retryAfter||5000);
    } catch {
      if(attempt===linkRun.current) setAdding(v=>({...v,error:true,busy:false}));
    }
  }
  const [pinFor,setPinFor]=useState(null);
  async function directory(action,index,pin) {
    const result=await fetch('/accounts',{method:'POST',body:new URLSearchParams({action,index,pin:pin||''})});
    if(!result.ok) throw Error();
    const data=await result.json();
    if(data.ready) return location.reload();
    if(data.pin) return setPinFor(index);
    if(data.term) return go('/search/'+encodeURIComponent(data.term));
    setPage(prev=>prev?.scope===page.scope?{...prev,directory:{...data,serial:Date.now()}}:prev);
  }
  const writes=useRef(Promise.resolve());
  const preferences={...defaults,...page?.preferences,...memory.current.get('preferences')};
  const checkedRelease=useRef(0);
  const [newRelease,setNewRelease]=useState('');
  useEffect(()=>{
    if(!page?.appVersion||preferences.checkAtStartup!==true){setNewRelease('');return;}
    const task=new AbortController();
    let busy=false;
    async function check(){
      if(Date.now()-checkedRelease.current<6*60*60*1000||busy||navigator.onLine===false)return;
      busy=true;
      try{
        const response=await fetch('/releases',{signal:task.signal});
        if(!response.ok)return;
        const {available,newer}=releaseInfo(await response.json(),page.appVersion);
        if(task.signal.aborted)return;
        checkedRelease.current=Date.now();
        if(newer)setNewRelease(available[0].version);
      }catch{}finally{busy=false;}
    }
    check();
    window.addEventListener('online',check);
    const timer=setInterval(check,15*60*1000);
    return ()=>{task.abort();clearInterval(timer);window.removeEventListener('online',check);};
  },[page?.appVersion,preferences.checkAtStartup]);
  const [downloads,setDownloads]=useState(null);
  useEffect(()=>{
    if(!page||selected||room||downloads||search||tuning||page.directory||page.homeVisit)return;
    const retry=['network','timeout'].includes(page.error);
    if(!retry&&page.view!=='home')return;
    const task=new AbortController();
    let busy=false;
    async function refreshHome(){
      if(busy||switching.current||navigator.onLine===false||document.hidden)return;
      if(retry){reload(n=>n+1);return;}
      busy=true;
      try{
        const result=await fetch('/library',{cache:'no-store',signal:task.signal});
        if(!result.ok)return;
        const fresh=await result.json();
        if(!task.signal.aborted&&fresh.view==='home'&&fresh.rows?.some(row=>row.items.length))
          setPage(prev=>prev===page?{...prev,...fresh}:prev);
      }catch{}finally{busy=false;}
    }
    const timer=setInterval(refreshHome,60000);
    window.addEventListener('online',refreshHome);
    window.addEventListener('focus',refreshHome);
    document.addEventListener('visibilitychange',refreshHome);
    return ()=>{
      task.abort();clearInterval(timer);
      window.removeEventListener('online',refreshHome);
      window.removeEventListener('focus',refreshHome);
      document.removeEventListener('visibilitychange',refreshHome);
    };
  },[page,selected,room,downloads,search,tuning]);
  useEffect(()=>{
    if(!navigator.userAgent.includes('Electron/'))return;
    async function reconnect(){
      if(switching.current)return;
      const run=downloadRun.current;
      try{
        const response=await fetch('/downloads',{method:'POST',body:JSON.stringify({action:'reconnect'})});
        if(!response.ok)return;
        const rows=await response.json();
        if(run===downloadRun.current&&Array.isArray(rows))setDownloads(current=>current?rows:current);
      }catch{ /* The manual Resume action remains available. */ }
    }
    window.addEventListener('online',reconnect);
    return ()=>window.removeEventListener('online',reconnect);
  },[]);
  const downloadRun=useRef(0),pollBusy=useRef(false);
  const polling=downloads?.some(d=>['Queued','Downloading','Saving'].includes(d.status));
  useEffect(()=>{
    if(!polling)return;
    const timer=setInterval(()=>{if(!pollBusy.current)savedVideos();},1500);
    return ()=>clearInterval(timer);
  },[polling]);
  function closeDownloads(){downloadRun.current++;memory.current.set('returnProfile',true);setDownloads(null);}
  async function savedVideos(action='list',key){
    const run=++downloadRun.current;
    pollBusy.current=true;
    try{
      const res=await fetch('/downloads',{method:'POST',body:JSON.stringify({action,key})});
      if(!res.ok)throw Error();
      const data=await res.json();
      if(run!==downloadRun.current)return;
      if(action==='play')setSelected(data);
      else setDownloads(data);
    }catch{
      if(action!=='list'||!downloads)window.alert('Unable to open download. Check that the file is still available.');
    }finally{if(run===downloadRun.current)pollBusy.current=false;}
  }
  async function playDownload() {
    try {
      const res=await fetch('/offline',{method:'POST'});
      if(!res.ok)throw Error();
      const item=await res.json();
      if(item)setSelected(item);
    } catch {window.alert('Could not open download. Choose a local video file.');}
  }
  function dispatch(action) {
    if(action.startsWith('service:')){
      const [,ticket,...args]=action.split(':');
      const send=view=>setPage(prev=>prev?.layoutScope===page.layoutScope?{...prev,serviceView:{...view,ticket}}:prev);
      return fetch('/services',{method:'POST',body:args.join(':')}).then(async response=>{
        if(!response.ok)throw Error();
        const reader=response.body.pipeThrough(new TextDecoderStream()).getReader();
        let buffer='',finished=false;
        for(;;){
          const {done,value}=await reader.read();
          if(done)break;
          buffer+=value;
          const lines=buffer.split('\n');
          buffer=lines.pop();
          for(const line of lines){
            const view=JSON.parse(line);
            send(view);
            finished=!view.qr&&!view.code;
          }
        }
        if(!finished)send({failed:true});
      }).catch(()=>send({failed:true}));
    }
    if(action==='downloads')return savedVideos();
    if(action==='watchRoom')return setRoom({editing:true});
    if(action==='offline')return playDownload();
    const parts=action.split(':');
    const [key,id,start]=parts.length===5?[parts[0],parts[4]]:parts.length===4?[parts[0],parts[3]]:parts;
    if(key==='song'||key==='songStart')return fetch('/song/'+encodeURIComponent(id),{method:'POST'}).then(r=>{
      if(!r.ok)throw Error();
      return r.json();
    }).then(track=>setSelected(key==='songStart'?{...track,resume:0}:track)).catch(()=>window.alert('Track unavailable.'));
    if(key==='external')return fetch('/external/'+encodeURIComponent(id),{method:'POST'}).then(r=>{
      if(!r.ok&&r.status!==409)window.alert('Could not open this player. Select Choose Application in Video Player settings.');
    }).catch(()=>window.alert('External player unavailable.'));
    if(key==='cast')return fetch('/cast/'+encodeURIComponent(id),{method:'POST'});
    if(key==='refreshHomeSources')return writes.current.then(()=>{
      memory.current.delete('homeLayout:'+page.layoutScope);
      memory.current.delete('homeLayout:'+page.layoutScope+':home');
      go('/library',true);
    });
    if(key==='visit'&&parts.length===4)return visit(parts[1],parts[2],parts[3]);
    if((visiting.current||page?.homeVisit)&&(key==='home'||key==='back'&&!stack.current.length))return visit();
    if(key==='lookup') return go('/lookup/'+encodeURIComponent(id));
    if(key==='goShow'||key==='goSeason')return go('/series/'+id+'/'+(key==='goSeason'?'season':preferences.showStart==='Show Overview'?'overview':'show'));
    if(key==='season'&&page.seasons?.[id]!=null) return go('/series/'+(page.seriesId||path.split('/')[2])+'/'+id,true);
    if((key==='recommended'||key==='collections')&&page.query) return go('/'+key+'/'+path.split('/')[2]);
    if(key==='streams'&&page.query) return go('/streams/'+path.split('/')[2]+'/0/'+page.query,true);
    if(key==='favorites') return go('/favorites');
    if(key==='history') return go('/history');
    if(key==='term') return go('/search/'+encodeURIComponent(action.slice(5)));
    if(key==='guidefind'){
      fetch('/guidefind/'+parts[2],{method:'POST'}).then(r=>r.ok?r.json():[]).catch(()=>[])
        .then(labels=>setPage(prev=>prev?.scope===page.scope?{...prev,directory:{kind:action,labels,serial:Date.now()}}:prev));
      return;
    }
    if(key==='music'||key==='recordings'||key==='cancelrule'||key==='subfind'||key==='subsave') {
      const musicPage=key==='music'&&parts.length===5;
      fetch(musicPage?'/music-page':'/'+action.replace(':','/'),{method:'POST',body:musicPage?action.slice(6):undefined}).then(r=>r.ok?r.json():[]).catch(()=>[])
        .then(labels=>setPage(prev=>prev?.scope===page.scope?{...prev,directory:{kind:action,labels,serial:Date.now()}}:prev));
      return;
    }
    if(key==='syncWatched') {
      if(page.view==='home')fetch('/library',{cache:'no-store'}).then(r=>r.ok?r.json():null).then(fresh=>{
        if(fresh?.view==='home'&&fresh.rows?.some(row=>row.items.length))
          setPage(prev=>prev===page?{...fresh,directory:null}:prev);
      }).catch(()=>{}); // Retain the current shelves on a failed refresh.
      return;
    }
    if(key==='media') {
      const finish=ok=>setPage(prev=>prev?.scope===page.scope?{...prev,directory:{kind:action,labels:ok?['Saved']:[],serial:Date.now()}}:prev);
      fetch('/media/'+id+'/'+start,{method:'POST'}).then(r=>finish(r.ok),()=>finish(false));
      return;
    }
    if(key==='refreshLibraries') {
      fetch('/libraries',{cache:'no-store'}).then(r=>{
        if(!r.ok) throw Error();
        return r.json();
      }).then(({libraries,sectionKeys})=>{
        if(Array.isArray(libraries)&&Array.isArray(sectionKeys))
          setPage(prev=>prev?.scope===page.scope?{...prev,libraries,sectionKeys}:prev);
      }).catch(()=>window.alert('Unable to refresh libraries.'));
      return;
    }
    if(key==='addserver') {
      const service=['Plex','Jellyfin','Emby'][Number(id)];
      setAdding({service});
      if(service==='Plex') connect({action:'link'});
      return;
    }
    if(key==='server'||key==='servers'||key==='signoutall'||key==='forgetserver') {
      directory(key,id).catch(()=>{
        if(key==='servers') setPage(prev=>prev&&({...prev,directory:{kind:key,labels:[],serial:Date.now()}}));
        else window.alert('Could not open the selected server.');
      });
      return;
    }
    if(key==='tasks') {
      directory(key,action).catch(()=>setPage(prev=>prev?.scope===page.scope?
        {...prev,directory:{kind:action,failed:true,serial:Date.now()}}:prev));
      return;
    }
    if(key==='accountprefs') {
      directory(key,action).catch(()=>setPage(prev=>({...prev,directory:{kind:action,labels:[],serial:Date.now()}})));
      return;
    }
    if(key==='explore'&&page.name==='Plex')return go('/explore');
    if(key==='discover') {
      const item=page.rows.flatMap(row=>row.items).find(v=>v.action===action);
      if(item&&page.view==='explore')go('/search/'+encodeURIComponent(item.title));
      return;
    }
    if(['profiles','member','watchlist','find'].includes(key)) {
      directory(key,id).catch(()=>{
        if(key==='member'||key==='find') return window.alert('Unable to complete this request.');
        setPage(prev=>({...prev,directory:{kind:action,labels:[],serial:Date.now()}}));
      });
      return;
    }
    if(key==='clearImages') return location.reload();
    if(key==='exit') return window.close();
    if(key==='query' && page.query) return go('/section/'+path.split('/')[2]+'/0/'+action.slice(6),true);
    if(key==='preferences') {
      writes.current=writes.current.then(()=>fetch('/preferences',{method:'POST',body:action.slice(12)}))
        .then(r=>{if(!r.ok) throw Error();}).catch(()=>window.alert('Could not save settings.'));
      return;
    }
    if(key==='layout') {
      writes.current=writes.current.then(()=>fetch('/layout',{method:'POST',body:action.slice(7)}))
        .then(r=>{if(!r.ok) throw Error();}).catch(()=>window.alert('Could not save profile changes.'));
      return;
    }
    if(key==='sidebar') {
      setPage(prev=>({...prev,hidden:id.split(',').filter(Boolean).map(Number)}));
      writes.current=writes.current.then(()=>fetch('/sidebar/'+id,{method:'POST'}))
        .then(r=>{if(!r.ok) throw Error();}).catch(()=>window.alert('Could not save library visibility.'));
      return;
    }
    if(key==='live'||key==='record'||key==='recordseries') {
      setTuning(key==='live');
      fetch('/'+key+'/'+id,{method:'POST'}).then(r=>{if(!r.ok)throw Error();return r.json();}).then(data=>{
        if(data.stream) setSelected(data);
        else if(data.scheduled)window.alert('Recording scheduled');
        else throw Error();
      }).catch(()=>window.alert(key==='live'?'Channel unavailable':'Recording not confirmed. Check your DVR.')).finally(()=>setTuning(false));
      return;
    }
    if(key==='playlists') {
      fetch('/playlists').then(r=>r.json()).catch(()=>({playlists:[]})).then(data=>
        setPage(prev=>prev?.scope===page.scope?{...prev,playlists:data.playlists}:prev));
      return;
    }
    if(key==='playlist') return go('/playlist/'+id);
    if(key==='guide') {
      const scope=page.scope;
      fetch('/guide/'+(id||0)).then(r=>r.json()).catch(()=>({guide:[{title:'Guide unavailable'}]}))
        .then(data=>setPage(prev=>prev?.scope===scope?{...prev,guide:data.guide}:prev));
      return;
    }
    if(key==='metadata') {
      const scope=page.scope;
      fetch('/metadata/'+id).then(response=>response.json()).then(({full})=>{
        if(full?.art===id) setPage(prev=>prev?.scope===scope?{...prev,full}:prev);
      }).catch(()=>{});
      return;
    }
    if(key==='extras') {
      const scope=page.scope;
      fetch('/details/'+id).then(response=>response.json()).then(data=>{
        if(data.owner===id) setPage(prev=>prev?.scope===scope?{...prev,...data}:prev);
      }).catch(()=>{});
      return;
    }
    if(key==='play'||key==='resume') {
      const extra=page.extras?.find(v=>v.art===id);
      const item=page.rows.flatMap(r=>r.items).find(i=>i.action==='item:'+(extra?page.owner:id));
      if(!item) return;
      if(item.kind==='show') return go('/series/'+id+(preferences.showStart==='Show Overview'?'/first':'/start'));
      if(['season','collection'].includes(item.kind)) return go('/children/'+id+'/0');
      memory.current.set('reopen',item);
      const copies=(page.full?.art===id?page.full:item).versions;
      const version=parts.length===5?decodeURIComponent(parts[3]):
        !extra&&preferences.versionChoice==='Highest Bitrate'&&copies?.length?
          copies.reduce((a,b)=>b.pixels>a.pixels||b.pixels===a.pixels&&b.bitrate>a.bitrate?b:a).id:undefined;
      setSelected({...(extra||item),version,picks:parts.length>=4?parts.slice(1,3).map(Number):null,resume:key==='resume'?item.resume:0});
    } else if(key==='search') setSearch(true);
    else if(key==='library') go('/section/'+page.sectionKeys[id]+'/0');
    else if(key==='account') location.assign('/account');
    else if(key==='section'||key==='children') go('/'+key+'/'+id+'/'+(start||0)+(page.query&&key==='section'?'/'+page.query:''),start!=null);
    else if(key==='refresh') reload(n=>n+1);
    else if(key==='back') {
      if(path!=='/library') {
        const previous=stack.current.pop();
        returning.current=previous?.page?previous:null;
        setPath(previous?.path||'/library');
      }
    } else {
      stack.current=key==='libraries'?[{path:'/library'}]:[];
      go(key==='libraries'?'/libraries':'/library',true);
    }
  }
  if(room?.editing)return <form style={{margin:'auto',width:'min(88vw,34em)',padding:'2em',boxSizing:'border-box',
      borderRadius:'1.4em',background:'#18181b',color:'white',font:'clamp(16px,1.5vw,30px)/1.45 system-ui'}}
    onKeyDown={e=>{if(e.key==='Escape')setRoom(null);}}
    onSubmit={e=>{
      e.preventDefault();
      const code=e.currentTarget.elements.code.value.replace(/[\s-]/g,'').toUpperCase();
      if(code&&!/^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{6}$/.test(code))return setRoom({editing:true,error:true});
      setRoom({code});
    }}>
    <img alt="Felzy" src="/felzy-mark.png" style={{height:'2em'}}/>
    <h1 style={{margin:'.25em 0'}}>Watch Together</h1>
    <p>Enter a room code to join, or leave it blank to host. Then play the same movie or episode as everyone else.</p>
    <p style={{color:"#b8b8be",fontSize:".86em"}}>Felzy shares the title, duration and playback state with Open Watch Party and room members when playback starts. Everyone streams their own copy.</p>
    <input autoFocus name="code" aria-label="Room code" placeholder="Room code (optional)" maxLength={9}
      style={{boxSizing:'border-box',width:'100%',font:'inherit',background:'#303035',border:'1px solid #555',
        borderRadius:12,color:'white',padding:'.7em 1em'}}/>
    {room.error&&<p role="alert" style={{color:'#ffb883'}}>Enter the six characters shown by the host.</p>}
    <button style={{font:"inherit",fontWeight:650,padding:".65em 1.2em",marginTop:"1em",border:0,borderRadius:60}}>Choose Video</button>
    <button type="button" style={{font:'inherit',padding:'.65em 1.2em',color:'white',background:'transparent',border:0}} onClick={()=>setRoom(null)}>Cancel</button>
  </form>;
  if(search) return <form style={{margin:'auto',color:'white',font:'20px system-ui'}}
    onKeyDown={e=>{if(e.key==='Escape') setSearch(false);}}
    onSubmit={e=>{
      e.preventDefault();
      const term=e.currentTarget.elements.query.value.trim();
      if(term) {go('/search/'+encodeURIComponent(term));setSearch(false);}
    }}>
    <h1>Search {page.name}</h1>
    <input name="query" autoFocus required maxLength="120" aria-label="Search titles"
      style={{padding:14,borderRadius:12,fontSize:20,width:'50vw'}}/>
    <button style={{padding:16,margin:8,borderRadius:12}}>Search</button>
    <button type="button" style={{padding:16,borderRadius:12}} onClick={()=>setSearch(false)}>Back</button>
  </form>;
  if(selected?.offline)return <NativePlayback item={selected} preferences={preferences} provider="Downloads"
    checkpoint={()=>{}} save={()=>{}} close={()=>setSelected(null)}/>;
  if(downloads)return <div style={{margin:'auto',width:'min(85vw,44em)',maxHeight:'82vh',overflowY:'auto',
    font:'clamp(16px,1.5vw,28px) system-ui',color:'white',padding:'1.5em',background:'#171719',borderRadius:24}}
    onKeyDown={e=>{if(e.key==='Escape')closeDownloads();}}>
    <button autoFocus onClick={closeDownloads} style={{border:0,borderRadius:32,padding:'0.6em 1em',font:'inherit'}}>‹ Back</button>
    <h1>Downloads</h1>
    {downloads.length===0&&<p>Save a movie or episode from its details page to see it here.</p>}
    {downloads.map(d=><div key={d.key} style={{display:'flex',alignItems:'center',gap:14,padding:'0.6em 0',borderTop:'1px solid #444'}}>
      {d.status?<><div style={{flex:1}}>{d.title}<div style={{color:'#ccc',fontSize:'80%'}}>{d.status} · {Math.floor(d.size/1048576)} MB {d.total>0?' · '+Math.floor(d.size*100/d.total)+'%':''}</div>
        <progress value={d.total?d.size:undefined} max={d.total||1} style={{width:'100%'}}/></div>
        {d.status!=='Saving'&&(d.status==='Queued'?['first','pause','cancel']:d.status==='Downloading'?['pause','cancel']:['resume','cancel']).map(action=>
          <button key={action} style={{background:'#303033',color:'white',border:0,borderRadius:22,padding:12,font:'inherit'}}
            onClick={()=>savedVideos(action,d.key)}>{action==='first'?'Download Next':action==='pause'?'Pause':action==='cancel'?'Cancel':d.status==='Paused'?'Resume':'Retry'}</button>)}</>:<>
      <button style={{background:'none',color:'white',textAlign:'left',border:0,font:'inherit',flex:1}} onClick={()=>savedVideos('play',d.key)}>▶  {d.title}</button>
      <span style={{color:'#bbb'}}>{Math.ceil(d.size/1048576)} MB</span>
      <button style={{background:'#303033',color:'white',border:0,borderRadius:22,padding:12,font:'inherit'}} onClick={()=>savedVideos('forget',d.key)}>Hide from List</button></>}
    </div>)}
    <button style={{border:0,padding:14,borderRadius:24,font:'inherit',marginTop:16}} onClick={playDownload}>Open Local Video</button>
  </div>;
  if(!page || page.error) return <View style={{flex:1,justifyContent:'center',alignItems:'center',gap:24}}>
    {!page&&<ActivityIndicator size="large" color="#ffa124" style={{position:'absolute',bottom:'58%'}}/>}
    <Text style={{color:'white',fontSize:22,textAlign:'center'}}>{!page?'Loading…':page.error==='auth'?'Sign in again to access this server':page.error==='timeout'?'The server took too long to respond':'Could not reach the server'}</Text>
    {page?.error&&navigator.userAgent.includes('Electron/')&&<Button name="Downloads" action={()=>savedVideos()}/>}
    {page && <><Button name="Retry" action={()=>reload(n=>n+1)}/>
      {(path!=='/library'||page.homeVisit)&&<Button name="Home" action={()=>dispatch('home')}/>}
      <Button name="Account" action={()=>dispatch('account')}/></>}
  </View>;
  if(tuning) return <View style={{flex:1,justifyContent:'center',alignItems:'center'}}>
    <Text style={{color:'white',fontSize:24}}>Tuning channel…</Text>
  </View>;
  const VideoPlayer=page?.nativePlayer?NativePlayback:Playback;
  if(selected) return <VideoPlayer memory={memory} item={selected} room={selected.stream?null:room} leaveRoom={()=>setRoom(null)} provider={page.name}
    checkpoint={value=>{
      const patch=v=>v?.art===value.art?{...v,...value}:v;
      memory.current.set('reopen',patch(memory.current.get('reopen')));
      setPage(prev=>({...prev,rows:prev.rows.map(r=>({...r,items:r.items.map(patch)})),full:patch(prev.full)}));
    }}
    save={value=>{const updated={...preferences,playerChanges:value};memory.current.set('preferences',updated);dispatch('preferences:'+JSON.stringify(updated));}}
    advance={next=>{memory.current.set('reopen',next);setSelected({...next,resume:0});}} preferences={preferences} close={()=>{
    if(selected.kind!=='track'&&preferences.closeFullscreen&&document.fullscreenElement) document.exitFullscreen();
    setRoom(null);
    if(selected.stream) fetch('/stop',{method:'POST'}).catch(()=>{});setSelected(null);}}/>;
  if(pinFor!==null) return <form style={{margin:'20vh auto',color:'white'}} onSubmit={e=>{
    e.preventDefault();
    const pin=e.target.elements.pin.value;
    setPinFor(null);
    directory('member',pinFor,pin).catch(()=>window.alert('Unable to switch profile. Check your PIN.'));
  }}><label>Profile PIN <input autoFocus required name="pin" type="password" autoComplete="off"
    onKeyDown={e=>{if(e.key==='Escape') setPinFor(null);}}/></label>
    <button>Continue</button><button type="button" onClick={()=>setPinFor(null)}>Cancel</button></form>;
  const cancel=()=>{
    linkRun.current++;
    setAdding(null);
  };
  if(adding&&(!adding.service||adding.service==='Plex')){
    const model=adding.error?{kind:'error',title:'Could Not Link Plex',detail:'Check your connection and try again.'}:
      adding.servers&&!adding.busy?{kind:'servers',items:adding.servers}:
      adding.code?{kind:'link',code:adding.code}:{kind:'busy',title:adding.servers?'Opening Server…':'Connecting to Plex…'};
    return <PlexAccess key={model.kind} model={model} cancel={cancel} pick={index=>{
      if(model.kind==='servers')return connect({action:'connect',index});
      setAdding({service:'Plex'});connect({action:'link'});
    }}/>;
  }
  return <>{newRelease&&<button onClick={()=>setNewRelease('')} title="Dismiss" style={{position:'fixed',bottom:20,right:24,zIndex:80,borderRadius:16,padding:'12px 18px',background:'#202431',color:'#fff',border:'1px solid #6d7182'}}>
    Felzy {newRelease} available · See About for release notes ×</button>}{room&&<button onClick={()=>setRoom(null)} style={{position:'fixed',top:12,right:82,zIndex:80,borderRadius:24,padding:12}}>
    Watch Together · {room.code?'Join':'Host'} Next Video · Cancel</button>}<Home key={JSON.stringify([page.layoutScope,page.scope])} profileRequest={page.profileHost?profileRequest:null} model={{...page,...profile}} input={input} memory={memory} dispatch={dispatch} Art={Art}/>
    {adding&&<DesktopLogin service={adding.service} onCancel={cancel} onReady={()=>location.reload()}/>}
  </>;
}
const root=createRoot(document.getElementById('root'));
root.render(<Live/>);
