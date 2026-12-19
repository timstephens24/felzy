import React from 'react';
import {createRoot} from 'react-dom/client';
import PlexAccess from './PlexAccess';
const overlay=document.createElement('div');
document.body.append(overlay);
const access=createRoot(overlay);
function show(model){
  document.querySelector('main').hidden=true;
  access.render(<PlexAccess key={model.kind} model={model} cancel={()=>{
    ++generation;clearTimeout(timer);service=null;access.render(null);
    document.querySelector('main').hidden=false;
    for(const b of document.querySelectorAll('nav button'))b.removeAttribute('aria-pressed');
    plex.hidden=true;
  }} pick={index=>run(model.kind==='servers'?'connect':'link',{index})}/>);
}
const find=s=>document.querySelector(s);
const saved=find('#saved'),plex=find('#plex'),form=find('form'),error=find('#error');
let service,timer,generation=0;
function button(label,action,parent) {
  const b=document.createElement('button');
  b.textContent=label;
  b.onclick=action;
  parent.append(b);
}
function row() {
  const line=document.createElement('div');
  line.className='row';
  saved.append(line);
  return line;
}
async function run(action,params={}) {
  const current=++generation;
  clearTimeout(timer);
  error.textContent='';
  if(action==='link'||action==='connect')show({kind:'busy',title:action==='connect'?'Opening Server…':'Connecting to Plex…'});
  try {
    const res=await fetch('/accounts',{method:'POST',body:new URLSearchParams({action,...params})});
    if(current!==generation) return;
    if(!res.ok) {
      if(service==='Plex')return show({kind:'error',title:'Could Not Link Plex',detail:'Check your connection and try again.'});
      error.textContent=res.status===401?'Check your username and password.':'Could not connect. Check the HTTPS server address or try again.';
      return;
    }
    const data=await res.json();
    if(data.ready) return location.replace('/jellyfin');
    if(data.list) {
      saved.replaceChildren();
      data.list.forEach((name,index)=>{
        const line=row();
        button(name,()=>run('switch',{index}),line);
        button('Remove',()=>run('remove',{index}),line);
      });
      if(data.linked) {
        button('Disconnect Plex',()=>run('unlink'),row());
        if(!data.list.length&&!service) find('nav button').click();
      }
    } else if(data.servers) {
      show(data.servers.length?{kind:'servers',items:data.servers}:{kind:'error',title:'No Plex Servers Found'});
    } else if(data.code||data.waiting) {
      if(data.code)show({kind:'link',code:data.code});
      timer=setTimeout(()=>run('poll'),3000);
    } else {
      plex.replaceChildren();
      run('list');
    }
  } catch {if(current!==generation)return;if(service==='Plex')return show({kind:'error',title:'Could Not Reach Plex'});error.textContent='Unable to reach Felzy Beta. Reopen the app to retry.';}
}
for(const tab of document.querySelectorAll('nav button')) {
  tab.onclick=()=>{
    generation++;
    clearTimeout(timer);
    service=tab.textContent;
    for(const b of document.querySelectorAll('nav button')) b.setAttribute('aria-pressed',String(b===tab));
    error.textContent='';
    form.reset();
    form.hidden=service==='Plex';
    plex.hidden=!form.hidden;
    if(form.hidden) {plex.textContent='Connecting to Plex…';run('link');}
    else form.elements.server.focus();
  };
}
form.onsubmit=e=>{
  e.preventDefault();
  run('login',{service,...Object.fromEntries(new FormData(form))});
  form.elements.password.value='';
};
run('list');
