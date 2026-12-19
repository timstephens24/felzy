import React,{useEffect,useRef} from 'react';
export function useInput(send) {
  useEffect(()=>{
    const handle=e=>{
      const key={ArrowUp:'up',ArrowDown:'down',ArrowLeft:'left',ArrowRight:'right',
        Enter:'select',Escape:'back',Backspace:'back',' ':'select'}[e.key];
      if (key) {e.preventDefault();send(key);}
    };
    window.addEventListener('keydown',handle);
    return ()=>window.removeEventListener('keydown',handle);
  },[send]);
  return {};
}

import Hls from 'hls.js';
export function Player({onClick,style,paused,stream,resume=0,failed,picks,warn,seek,preferences}) {
  const ref=useRef(null),live=stream?.startsWith("/live/");
  useEffect(()=>{
    if(!seek||live) return;
    seek.current=delta=>{
      const video=ref.current;
      if(Number.isFinite(video?.duration)) video.currentTime=Math.max(0,Math.min(video.duration,video.currentTime+delta));
    };
    return ()=>{seek.current=null;};
  },[seek,live]);
  useEffect(()=>{
    if(live&&!ref.current.src) return;
    if (paused) ref.current.pause();
    else ref.current.play().catch(e=>{
      if(e.name==='AbortError') return;
      if(failed) failed(); else throw e;
    });
  },[paused]);
  useEffect(()=>{
    if(!live) return;
    const hls=new Hls({enableWorker:false});
    hls.on(Hls.Events.ERROR,(_,error)=>{if(error.fatal) failed(error.details);});
    const video=ref.current;
    const start=()=>video.play().catch(e=>{if(e.name!=='AbortError') failed(e.name);});
    video.addEventListener('canplay',start,{once:true});
    hls.attachMedia(ref.current);
    hls.loadSource(stream);
    return ()=>{video.removeEventListener('canplay',start);hls.destroy();};
  },[stream]);
  return <video onClick={onClick} ref={ref} src={live?undefined:stream} style={style} loop={!stream} muted={!stream} playsInline
    onLoadedMetadata={e=>{
      const video=e.target;
      if(preferences) {
        video.volume=preferences.volume/100;
        if(!live) video.playbackRate=preferences.speed;
      }
      if(resume>0 && resume<video.duration) video.currentTime=Math.max(0,resume-(preferences?.rewind||0));
      if(!picks) return;
      const [audio,subs]=picks;
      const sounds=Array.from(video.audioTracks||[]);
      const captions=Array.from(video.textTracks||[]).filter(t=>['captions','subtitles'].includes(t.kind));
      if(audio && sounds[audio-1]) sounds[audio-1].enabled=true;
      captions.forEach((t,i)=>{t.mode=i===subs-1?'showing':'disabled';});
      if(audio>sounds.length||subs>captions.length) warn('This player cannot use every selected track.');
    }}
    onError={e=>failed?.('Video '+e.target.error?.code)} controls={!!stream}>
  </video>;
}
