import React,{useEffect,useRef,useState} from 'react';
import PlexAccess from './PlexAccess';
import ServerSignIn from './ServerSignIn';

// First-run setup and Add Server use the same connection and cancellation flow.
export default function DesktopLogin({service,onCancel,onReady}){
  const [state,setState]=useState({});
  const run=useRef(0),timer=useRef(),attempt=useRef();
  function invalidate(){
    ++run.current;
    clearTimeout(timer.current);
    if(attempt.current){
      fetch('/accounts/quick-cancel',{method:'POST',headers:{'X-Quick-Attempt':attempt.current}}).catch(()=>{});
      attempt.current=null;
    }
  }
  useEffect(()=>invalidate,[]);
  function back(){
    invalidate();
    if(state.quick)setState({});
    else onCancel();
  }
  async function connect(form){
    const current=++run.current;
    setState(prev=>({...prev,busy:true,message:''}));
    try{
      const res=await fetch('/accounts',{method:'POST',body:new URLSearchParams(form)});
      if(current!==run.current)return;
      if(!res.ok){
        const message=res.status===401?'Unable to connect. Check your username and password.':
          'Unable to connect. Check the server address and port or try again.';
        invalidate();
        setState({message});
        return;
      }
      const data=await res.json();
      if(current!==run.current)return;
      if(data.ready){
        attempt.current=null;
        return onReady();
      }
      if(data.emby)return setState({emby:data.emby});
      if(data.quick||data.quickWaiting){
        attempt.current=data.attempt||attempt.current;
        setState(prev=>({quick:data.quick||prev.quick}));
        timer.current=setTimeout(()=>{
          if(current===run.current)connect({action:'quickPoll',attempt:attempt.current});
        },2000);
        return;
      }
      throw Error('Unexpected server response');
    }catch{
      if(current!==run.current)return;
      invalidate();
      setState({message:'Unable to connect. Please try again.'});
    }
  }
  return <div data-server-form="">
    <div hidden={!!state.quick}>
      <ServerSignIn service={service} busy={!!state.busy} message={state.message}
        emby={state.emby} onConnect={connect} onCancel={back}/>
    </div>
    {state.quick&&<PlexAccess model={{kind:'choices',title:'Jellyfin Quick Connect',code:state.quick,items:['Cancel']}}
      pick={back} cancel={back}/>}
  </div>;
}
