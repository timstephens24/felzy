import React,{useCallback,useEffect,useLayoutEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {frames} from './frame-report';
import PlayerOverlay from './PlayerOverlay';

// Windows embeds mpv. On Unix the owned window hosts controls beside native video.
import {shortcutAction} from './preferences';
import {roomFor} from './watch';
export default function NativePlayback({memory,room,leaveRoom,item,preferences:p,close,advance,save,provider,checkpoint}) {
  const party=useRef(null);
  const [notice,report]=useState('');
  const [id]=useState(()=>crypto.randomUUID());
  const [state,update]=useState({status:'loading'});
  const [layer,attach]=useState(null);
  const [sleep,setSleep]=useState(p.sleep);
  const [delivery,setDelivery]=useState(item.delivery||p.videoDelivery);
  const input=useRef(),leaving=useRef(false),startAt=useRef(item.resume),restarted=useRef(false);
  const post=useCallback(async(op,value,extra)=>{
    const response=await fetch('/player',{method:'POST',body:JSON.stringify({id,op,value,...extra})});
    if(!response.ok) throw Error();
    return response.json();
  },[id]);
  useEffect(()=>{
    if(!room||!state.duration||state.status!=='playing'||party.current)return;
    const session=roomFor(item.title,state.duration,(op,n)=>post(op,n),report,undefined,false,p.relayUrl);
    party.current=session;
    report('Connecting…');
    session.open(room.code,state).catch(()=>{
      if(party.current===session){report('Could not connect');session.close();}
    });
  },[room,state.status,state.duration,item.art]);
  useEffect(()=>{party.current?.update(state);},[state]);
  useEffect(()=>()=>{party.current?.close();party.current=null;},[room,item.art]);
  function exit(next) {
    if(room){party.current?.close();party.current=null;leaveRoom();}
    if(leaving.current)return;
    leaving.current=true;
    post('stop').then(result=>{if(result.checkpoint)checkpoint(result.checkpoint);}).catch(()=>{}).finally(()=>{
      if(!next)return close();
      startAt.current=0;restarted.current=false;
      update({status:'loading'});
      advance(next);
    });
  }
  useLayoutEffect(()=>{
    const win=window.open('about:blank','felzy-controls');
    if(!win){update({status:'failed'});return;}
    const doc=win.document;
    doc.title='Felzy Playback';
    doc.body.style='margin:0;overflow:hidden;background:transparent';
    const css=doc.createElement('style');doc.head.append(css);
    let count=-1;
    function styles(){
      const sheets=Array.from(document.styleSheets);
      const size=sheets.reduce((n,s)=>n+s.cssRules.length,0);
      if(count===size)return;
      count=size;
      css.textContent=sheets.flatMap(s=>Array.from(s.cssRules,r=>r.cssText)).join('\n')+
        '\nhtml,body{background-color:transparent!important}';
    }
    styles();
    const interval=setInterval(styles,150);
    const keys=e=>{
      if(e.altKey||e.ctrlKey||e.metaKey)return;
      if(e.target?.isContentEditable||/^(INPUT|TEXTAREA|SELECT)$/.test(e.target?.tagName))return;
      const k=shortcutAction(e.code==='Space'?' ':e.key,p.shortcuts);
      if(!k)return;
      e.preventDefault();e.stopPropagation();
      if(e.repeat&&!['left','right','up','down'].includes(k))return;
      if(k==='full')command('full');
      else input.current?.(k);
    };
    const closed=()=>exit();
    win.addEventListener('keydown',keys,true);window.addEventListener('keydown',keys,true);
    win.addEventListener('beforeunload',closed);
    attach(win);
    return ()=>{
      clearInterval(interval);
      win.removeEventListener('beforeunload',closed);window.removeEventListener('keydown',keys,true);
      win.removeEventListener('keydown',keys,true);
      if(!win.closed)win.close();
    };
  },[]);
  useEffect(()=>{
    if(!layer)return;
    leaving.current=false;
    let poll,disconnected=false;
    const fail=()=>{if(!disconnected)update({status:'failed'});};
    async function refresh() {
      if(disconnected||leaving.current)return;
      try {
        const next=await post('status');
        if(disconnected||leaving.current)return;
        if(next.status==='closed')return exit();
        if(next.status==='playing')next.dropSummary=frames.sample(next);
        update(next);
        if(!['failed','ended'].includes(next.status))poll=setTimeout(refresh,300);
      } catch {fail();}
    }
    const {art,stream,picks}=item;
    update({status:'loading'});
    frames.reset();
    post('start',0,{item:{art,stream,picks,version:item.version,resume:startAt.current,delivery,restart:restarted.current},bottom:0}).then(refresh).catch(fail);
    return ()=>{disconnected=true;clearTimeout(poll);if(!leaving.current)post('stop').catch(()=>{});};
  },[id,delivery,layer,item.art]);
  useEffect(()=>{
    if(!sleep)return;
    const t=setTimeout(()=>post('pause',1).catch(()=>{}),sleep*60000);
    return ()=>clearTimeout(t);
  },[id,sleep]);
  function command(k,v) {
    if(k==='diagnostics:on'||k==='diagnostics:off')return post('diagnostics',k==='diagnostics:on'?1:0).catch(()=>{});
    if(k==='back')return exit();
    if(k==='queue'||k==='next'){
      const n=k==='queue'?v:state.context?.queueIndex+1,art=state.context?.queueKeys?.[n];
      if(art)return exit({title:state.context.queue[n],art,kind:'episode',action:'item:'+art});
      return exit();
    }
    if(k==='sleep')return setSleep(v);
    if(k==='full')return post('fullscreen').catch(()=>{});
    if(k==='remember')return save(v);
    if(k==='quality'){
      startAt.current=state.position;restarted.current=true;setDelivery(v);return;
    }
    if(k==='toggle'){k='pause';v=state.paused?0:1;}
    if(party.current?.control(k,v))return;
    if(k==='audio')k='aid';
    if(k==='subs')k='sid';
    if(k==='fit')v=v==='Cover'?1:0;
    if(['speed','audioDelay','subtitleDelay'].includes(k))v=Math.round(v*1000);
    post(k,v).catch(()=>update({status:'failed'}));
  }
  const {width,height,fps,hw,video,sound,output,detected,gamma,dv,vo,target,ao,status,context}=state;
  const info=[provider,delivery,state.container&&'Container · '+state.container,vo&&'Renderer · '+vo,width&&height&&width+'×'+height,fps&&fps.toFixed(2)+' fps',video&&'Video · '+video,'Decoder · '+(hw||'Software'),
    dv&&'DV P'+dv,gamma,target&&'Output '+target,sound&&'Audio · '+sound,ao&&'Device Output · '+ao,state.channels,state.hz&&state.hz+' Hz',state.bitrate&&Math.round(state.bitrate/1000)+' kbps video',state.dropped!=null&&'Dropped frames · '+(state.dropSummary||state.dropped),output&&(/spdif/.test(output)?'Passthrough '+output.slice(6):'PCM '+output),
    state.checkedRoute&&(detected?'Route '+detected:'PCM audio route'),state.unsupported?.length&&'Unavailable: '+state.unsupported.join(', ')];
  return <div data-testid="stream-player" style={{position:'fixed',inset:0,background:'black',color:'white'}}>
    {!layer&&status==='failed'&&<button onClick={()=>exit()}>Playback unavailable · Back</button>}
    {layer&&room&&createPortal(<button onClick={leaveRoom}
      style={{position:'fixed',zIndex:100,top:12,right:20,borderRadius:24,background:'#171719',color:'white',border:0,fontSize:16,padding:14}}>
      {notice||'Watch Together'} · Leave Room</button>,layer.document.body)}
    {layer&&createPortal(<PlayerOverlay memory={memory} input={input} command={command} key={delivery+':'+item.art}
      state={{...state,music:item.kind==='track',supportsDiagnostics:true,playerLogo:!item.offline&&item.art!=null?'/logo/'+item.art:null,summary:item.summary||context?.summary,gpu:true,queueKeys:context?.queueKeys,provider,preferences:p,awaitContext:!item.stream&&!context,series:context?.series,library:context?.library,queue:context?.queue,queueIndex:context?.queueIndex,
        markers:context?.markers,title:(context?.series&&item.title?.startsWith(context.series+' · ')?item.title.slice(context.series.length+3):item.title)||'Live TV',live:!!item.stream,ready:status==='playing',ended:status==='ended',failed:status==='failed',
        quality:delivery,qualities:item.offline?[]:['Automatic','Transcode'],chapters:context?.chapters?.length?context.chapters:state.chapters,info}}/>,layer.document.body)}
  </div>;
}
