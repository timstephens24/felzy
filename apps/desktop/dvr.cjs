const {version:appVersion}=require('./package.json');
const {randomUUID}=require('node:crypto');
const {request}=require('./accounts.cjs');

async function canManage(account) {
  const user=await (await request(account,'/Users/'+encodeURIComponent(account.userId))).json();
  return user.Id===account.userId&&user.Policy?.IsDisabled!==true&&
    user.Policy?.EnableLiveTvAccess!==false&&user.Policy?.EnableLiveTvManagement===true;
}

async function recordMediaBrowser(account,guid,series) {
  if(!await canManage(account))throw Error('Recording unavailable');
  const id=encodeURIComponent(guid);
  const show=await (await request(account,'/LiveTv/Programs/'+id+'?userId='+encodeURIComponent(account.userId))).json();
  if(show.Id!==guid||!(Date.parse(show.EndDate)>Date.now())||
      (series?show.IsSeries!==true||show.SeriesTimerId:show.TimerId))throw Error('Check DVR');
  const defaults=await (await request(account,'/LiveTv/Timers/Defaults?programId='+id)).json();
  if(!defaults||defaults.ProgramId!==guid||Date.parse(show.EndDate)<=Date.now())throw Error('Invalid timer defaults');
  await request(account,series?'/LiveTv/SeriesTimers':'/LiveTv/Timers',defaults);
}

async function record(account,guid,series=false) {
  if(!guid) throw Error('Missing listing');
  const templates=(await (await request(account,'/media/subscriptions/template?guid='+encodeURIComponent(guid))).json())
    .MediaContainer.SubscriptionTemplate.flatMap(t=>t.MediaSubscription||[]);
  const chosen=series?templates.find(t=>Number(t.type)===2):templates.find(t=>t.selected===true)||(templates.length===1&&templates[0]);
  if(!chosen?.parameters||!chosen.targetLibrarySectionID||!chosen.Setting?.some(s=>s.id==='oneShot'))
    throw Error('No matching recording template');
  const prefs=new URLSearchParams(chosen.parameters);
  for(const key of ['type','targetLibrarySectionID','targetSectionLocationID'])
    if(chosen[key]!=null) prefs.set(key,chosen[key]);
  for(const s of chosen.Setting) if((s.value??s.default)!=null) prefs.set('prefs['+s.id+']',s.value??s.default);
  prefs.set('prefs[oneShot]',String(!series));
  const result=await request(account,'/media/subscriptions?'+prefs,null,null,'POST');
  const rule=(await result.json()).MediaContainer.MediaSubscription?.[0];
  if(!rule?.key) throw Error('Unconfirmed recording');
  return rule;
}

const universal='/video/:/transcode/universal/';
async function tune(account,{dvr,channel}) {
  if(!/^\d+$/.test(dvr)||!/^\d+$/.test(channel)) throw Error('Invalid channel');
  const session=randomUUID(),sid=randomUUID(),started=Date.now();
  const identity={'X-Plex-Session-Identifier':sid,'X-Plex-Client-Identifier':account.device};
  const call=(path,method)=>request(account,path,null,null,method);
  const response=await call('/livetv/dvrs/'+dvr+'/channels/'+channel+'/tune?'+new URLSearchParams(identity),'POST');
  const box=(await response.json()).MediaContainer;
  const first=v=>Array.isArray(v)?v[0]:v;
  const grab=first(first(box.MediaSubscription)?.MediaGrabOperation);
  const item=first(grab?.Metadata)||first(box.Metadata);
  if(!item?.key) throw Error('Channel unavailable');
  const params=new URLSearchParams({...identity,path:item.key,session,mediaIndex:0,partIndex:0,protocol:'hls',
    hasMDE:1,fastSeek:1,directPlay:0,directStream:0,directStreamAudio:0,location:'lan',subtitleSize:100,
    audioBoost:100,subtitles:'none',copyts:0,maxVideoBitrate:8000,videoResolution:'1920x1080',videoQuality:60,
    'X-Plex-Platform':'Generic','X-Plex-Product':'Felzy Beta','X-Plex-Version':appVersion,
    'X-Plex-Client-Profile-Extra':'add-transcode-target(type=videoProfile&context=streaming&protocol=hls&container=mpegts&videoCodec=h264&audioCodec=aac)'});
  const files=new Map([[0,universal+'start.m3u8?'+params]]);
  const ids=new Map();
  const stream='/live/'+session+'/';
  let next=1,last=Date.now(),timer,closed=false;
  async function timeline(state) {
    const time=Date.now()-started;
    await (await call('/:/timeline?'+new URLSearchParams({...identity,ratingKey:item.ratingKey,key:item.key,
      state,hasMDE:1,time,duration:time,playbackTime:time}),'POST')).body?.cancel();
  }
  async function stop() {
    if(closed) return;
    closed=true;
    clearInterval(timer);
    await Promise.allSettled([timeline('stopped'),call(universal+'stop?session='+session).then(r=>r.body?.cancel())]);
  }
  async function relay(path,res) {
    const file=files.get(Number(path.slice(stream.length)));
    if(closed||!path.startsWith(stream)||!file) throw Error('Unknown stream');
    last=Date.now();
    const data=await call(file);
    if(!file.split('?')[0].endsWith('.m3u8')) {
      res.setHeader('Content-Type','video/mp2t');
      return res.end(Buffer.from(await data.arrayBuffer()));
    }
    function local(uri) {
      const url=new URL(uri,account.base+file);
      if(url.origin!==new URL(account.base).origin||!url.pathname.startsWith('/video/:/transcode/')) throw Error('Invalid segment');
      url.searchParams.delete('X-Plex-Token');
      // HLS clients require the same URL for overlapping media sequences.
      const path=url.pathname+url.search;
      if(ids.has(path)) return stream+ids.get(path);
      const key=next++;
      ids.set(path,key);
      files.set(key,path);
      if(ids.size>4096) {
        const oldest=key-4096;
        ids.delete(files.get(oldest));
        files.delete(oldest);
      }
      return stream+key;
    }
    res.setHeader('Content-Type','application/vnd.apple.mpegurl');
    // A freshly tuned DVR can initially advertise only an unfinished segment.
    let playlist=await data.text();
    for(let attempt=0;attempt<16&&!closed&&playlist.includes('#EXT-X-TARGETDURATION')&&
      !playlist.split('\n').some(line=>line.startsWith('#EXTINF:')&&parseFloat(line.slice(8))>0);attempt++) {
      await new Promise(resolve=>setTimeout(resolve,450));
      if(closed) throw Error('Stopped');
      playlist=await (await call(file)).text();
    }
    res.end(playlist.split(/\r?\n/).map(line=>line.startsWith('#')?
      line.replace(/URI="([^"]+)"/g,(_,uri)=>'URI="'+local(uri)+'"'):line?local(line):line).join('\n'));
  }
  try {
    await (await call(universal+'decision?'+params)).body?.cancel();
    timer=setInterval(()=>Date.now()-last>90000?stop():timeline('playing').catch(()=>{}),10000);
    return {stop,relay,stream:stream+0};
  } catch(e) {await stop();throw e;}
}
// Never accept a provider path or an unverified recording ID from the renderer.
const schedules=new WeakMap();
async function recordings(account,ticket,current=()=>true) {
  const plex=account.service==='Plex';
  const previous=schedules.get(account);
  schedules.delete(account);
  const selected=ticket===undefined?null:previous?.get(ticket);
  if(ticket!==undefined&&!selected)throw Error('Expired recording');
  const get=async path=>(await request(account,path)).json();
  const read=async()=>{
    const result=[];
    if(plex){
      const rules=(await get('/media/subscriptions')).MediaContainer;
      const airings=(await get('/media/subscriptions/scheduled')).MediaContainer;
      if(!Array.isArray(rules.MediaSubscription)&&rules.size!==0||
         !Array.isArray(airings.MediaGrabOperation)&&airings.size!==0)throw Error('Invalid DVR response');
      for(const r of rules.MediaSubscription||[]){
        if(!/^\d+$/.test(r.key))continue;
        const media=r.Video||r.Directory||r.Playlist;
        result.push({id:String(r.key),type:'rule',name:r.title||(media?.[0]||media)?.title||'Recording '+r.key});
      }
      for(const r of airings.MediaGrabOperation||[]){
        const id=String(r.key||r.id||'').replace(/^\/?media\/grabbers\/operations\//,'');
        if(!/^[\w-]+$/.test(id)||['complete','completed','cancelled','canceled'].includes(r.status))continue;
        const m=r.Metadata||r.Video,show=m?.[0]||m||{};
        result.push({id,type:'air',name:show.title||'Recording '+id,status:r.status||'Scheduled',
          start:Number(show.beginsAt||show.Media?.[r.mediaIndex||0]?.beginsAt)||0});
      }
    }else{
      if(!['Emby','Jellyfin'].includes(account.service)||!await canManage(account))return null;
      for(const type of ['air','series']){
        const rows=(await get(type==='air'?'/LiveTv/Timers':'/LiveTv/SeriesTimers')).Items;
        if(!Array.isArray(rows))throw Error('Invalid schedule');
        for(const r of rows){
          if(typeof r.Id!=='string'||!(/^[\w-]+$/).test(r.Id)||['Cancelled','Canceled','Completed'].includes(r.Status))continue;
          result.push({id:r.Id,type,name:r.Name||'Recording '+r.Id,status:r.Status||'Scheduled',
            start:type==='air'?Math.floor(Date.parse(r.StartDate)/1000)||0:0});
        }
      }
    }
    return result;
  };
  try{
    const rows=await read();
    if(!rows)return ['denied'];
    if(!current())throw Error('Account changed');
    if(selected){
      const matches=r=>r.id===selected.id&&r.type===selected.type;
      const found=rows.filter(matches);
      if(found.length!==1||JSON.stringify(found[0])!==JSON.stringify(selected))throw Error('Schedule changed');
      const path=plex?(selected.type==='air'?'/media/grabbers/operations/':'/media/subscriptions/'):
        (selected.type==='air'?'/LiveTv/Timers/':'/LiveTv/SeriesTimers/');
      await (await request(account,path+selected.id,null,null,'DELETE')).body?.cancel();
      const updated=await read();
      if(!updated||updated.some(matches))throw Error('Cancellation not confirmed');
      return ['removed',selected.type==='rule'?selected.id:''];
    }
    const menu=new Map(rows.map(row=>[randomUUID(),row]));
    schedules.set(account,menu);
    return ['rules',...Array.from(menu,([ticket,{id,...row}])=>JSON.stringify({ticket,...row}))];
  }catch(error){
    if(!selected&&error.message==='Unauthorized')return ['denied'];
    throw error;
  }
}
module.exports={record,tune,recordings,canManage,recordMediaBrowser};
