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
      if(action==='list')document.querySelector('main').hidden=false;
      if(action==='quickPoll'){access.render(null);document.querySelector('main').hidden=false;}
      if(service==='Plex')return show({kind:'error',title:'Could Not Link Plex',detail:'Check your connection and try again.'});
      error.textContent=res.status===401?'Check your username and password.':'Could not connect. Check the server address and port or try again.';
      return;
    }
    const data=await res.json();
    if(current!==generation)return;
    if(data.quick||data.quickWaiting){
      if(data.quick){
        document.querySelector('main').hidden=true;
        const cancel=()=>{
          ++generation;clearTimeout(timer);
          fetch('/accounts/quick-cancel',{method:'POST',headers:{'X-Quick-Attempt':data.attempt}}).catch(()=>{});
          access.render(null);document.querySelector('main').hidden=false;
        };
        access.render(<PlexAccess model={{kind:'choices',title:'Jellyfin Quick Connect',code:data.quick,items:['Cancel']}} pick={cancel} cancel={cancel}/>);
      }
      timer=setTimeout(()=>run('quickPoll',{attempt:data.attempt}),2000);return;
    }
    if(data.emby){
      approval.replaceChildren();
      for(const [index,label] of data.emby.entries())button(label,()=>run('embySelect',{index}),approval);
      return;
    }
    if(data.ready) return location.replace('/jellyfin');
    if(data.list) {
      document.querySelector('main').hidden=!!data.choose&&!service;
      saved.replaceChildren();
      data.list.forEach((name,index)=>{
        const line=row();
        button(name,()=>run('switch',{index}),line);
        button('Remove',()=>run('remove',{index}),line);
      });
      if(data.choose&&!service){
        const add=()=>{access.render(null);document.querySelector('main').hidden=false;};
        access.render(<PlexAccess model={{kind:'choices',title:'Select Server',items:[...data.list,'Add Server']}}
          pick={index=>index===data.list.length?add():run('switch',{index})} cancel={add}/>);
        return;
      }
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
  } catch {if(current!==generation)return;if(action==='list')document.querySelector('main').hidden=false;if(service==='Plex')return show({kind:'error',title:'Could Not Reach Plex'});error.textContent='Unable to reach Felzy Beta. Reopen the app to retry.';}
}
for(const tab of document.querySelectorAll('nav button')) {
  tab.onclick=()=>{
    generation++;
    clearTimeout(timer);
    service=tab.textContent;
    for(const b of document.querySelectorAll('nav button')) b.setAttribute('aria-pressed',String(b===tab));
    error.textContent='';
    find('#credentials').hidden=service==='Jellyfin';
    form.elements.username.required=service!=='Jellyfin';
    cloud=false;form.elements.server.required=true;approval.replaceChildren();endpoint.hidden=false;
    alternate.textContent=service==='Emby'?'Emby Connect':'Quick Connect';
    form.reset();updateForm(form);
    form.hidden=service==='Plex';
    plex.hidden=!form.hidden;
    if(form.hidden) {plex.textContent='Connecting to Plex…';run('link');}
    else if(service==='Emby')setEmbyMode(true);
    else form.elements.server.focus();
  };
}
const {updateForm}=require('./serverAddress');
const alternate=find('#alternate'),approval=find('#approval'),endpoint=find('#endpoint');
let cloud=false;
function setEmbyMode(enabled){
    error.textContent='';cloud=enabled;endpoint.hidden=cloud;form.elements.server.required=!cloud;
    form.elements.username.value=form.elements.password.value='';
    approval.replaceChildren();alternate.textContent=cloud?'Use Server':'Emby Connect';
    if(cloud)approval.textContent='Use your Emby Connect email and password at connect.emby.media.';
    (cloud?form.elements.username:form.elements.server).focus();
}
alternate.onclick=()=>{
  if(service==='Emby')return setEmbyMode(!cloud);
  const result=updateForm(form,true);
  if(!cloud&&result.error){error.textContent=result.error;return;}
  run('quick',{server:result.url});
};
form.oninput=()=>updateForm(form);
form.elements.server.onblur=()=>updateForm(form,true);
form.onsubmit=e=>{
  e.preventDefault();
  const result=updateForm(form,true);
  if(!cloud&&result.error){error.textContent=result.error;return;}
  if(find('#credentials').hidden){
    find('#credentials').hidden=false;
    form.elements.username.required=true;
    form.elements.username.focus();
    error.textContent='';
    return;
  }
  run(cloud?'embyLogin':'login',{service,server:cloud?'':result.url,username:form.elements.username.value,password:form.elements.password.value});
  form.elements.password.value='';
};
run('list');
