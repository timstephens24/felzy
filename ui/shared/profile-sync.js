// Only these records can travel. Local account handles, verifiers, playback
// history, pending writes and output settings never enter the wire format.
const portable=['theme','labels','pinned','heroArt','logos','seasonPosters','spoilers','homeArtwork','summaries','scores',
  'episodePoster','view','showStart','specialsOrder','resumeBehavior','skipIntro','skipCredits','autoplay',
  'countdown','layout','focus','includeSpecials','showYear','largeSeek','subtitleSearch','resumeMusic'];
const publicLayout=['order','hidden','libraryOrder','artwork','seerrOrder','seerrHidden'];
const validId=id=>typeof id==='string'&&/^[a-f0-9]{32}$/.test(id);
const validName=name=>typeof name==='string'&&name.trim().length>0&&name.length<=40&&!/[\x00-\x1f\x7f]/.test(name);
const pick=(obj,keys)=>Object.fromEntries(keys.filter(k=>Object.hasOwn(obj||{},k)).map(k=>[k,obj[k]]));
function layoutOf(raw){
  const layout=pick(raw,publicLayout);
  for(const list of Object.values(layout))
    if(!Array.isArray(list)||list.length>512||list.some(x=>typeof x!=='string'||x.length>256))throw Error('Invalid Home layout.');
  return layout;
}
function clean(key,value){
  const [id,kind,field,...extra]=key.split('/');
  if(field==='')throw Error('Invalid field.');
  if(!validId(id)||extra.length)throw Error('Invalid sync record.');
  if(kind==='profile'&&!field&&validName(value?.name)&&typeof value.protected==='boolean')
    return {name:value.name.trim(),protected:value.protected};
  if(kind==='deleted'&&!field&&value===true)return true;
  if(kind==='preference'&&portable.includes(field)&&
    (value===null||typeof value==='boolean'||typeof value==='string'&&value.length<100||Number.isSafeInteger(value)))return value;
  if(kind==='layout'&&validId(field))return layoutOf(value);
  if(kind==='mapping'&&validId(field)&&['Plex','Jellyfin','Emby'].includes(value?.provider))
    return {provider:value.provider};
  throw Error('Unsupported sync record.');
}
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
function clockOf(clock){
  const pairs=Object.entries(clock||{});
  if(!pairs.length||pairs.length>64||pairs.some(([id,n])=>!validId(id)||!Number.isSafeInteger(n)||n<1||n>1e12))
    throw Error('Invalid record version.');
  return Object.fromEntries(pairs);
}
const covers=(a,b)=>Object.keys(b).every(id=>(a[id]||0)>=b[id]);
function join(a,b){
  const clock={...a};
  for(const [id,n] of Object.entries(b))clock[id]=Math.max(clock[id]||0,n);
  return clockOf(clock);
}
function put(state,key,value){
  const prior=state.records[key];
  value=clean(key,value);
  if(prior&&same(prior.value,value))return;
  const clock={...prior?.clock};
  clock[state.device]=(clock[state.device]||0)+1;
  state.records[key]={value,clock:clockOf(clock)};
}
function capture(state){
  if(!state.device)return;
  for(const id of state.deleted)put(state,id+'/deleted',true);
  for(const user of state.profiles){
    if(user.pending||user.original)continue;
    const id=user.id;
    put(state,id+'/profile',{name:user.name,protected:!!user.pin});
    for(const field of portable){
      const key=id+'/preference/'+field;
      if(Object.hasOwn(user.prefs,field)||state.records[key])put(state,key,user.prefs[field]??null);
    }
    for(const [scope,mapping] of Object.entries(state.bindings)){
      if(!user.layouts[scope])continue;
      put(state,id+'/mapping/'+mapping.id,{provider:mapping.provider});
      put(state,id+'/layout/'+mapping.id,layoutOf(user.layouts[scope]));
    }
  }
}
function isLocal(state,key){
  const id=key.split('/')[0];
  return state.profiles.some(user=>user.original&&user.id===id);
}
function packet(state){
  const changes=[];
  for(const [key,record] of Object.entries(state.records)){
    if(isLocal(state,key))continue;
    if(state.deleted.includes(key.split('/')[0])&&!key.endsWith('/deleted'))continue;
    changes.push({key,value:clean(key,record.value),clock:clockOf(record.clock)});
  }
  return {version:1,changes};
}
// Merge into a copy. A caller must explicitly resolve concurrent edits
// before persisting. Deleted IDs are permanent and are never reallocated.
function merge(local,remote,resolutions={}){
  if(remote?.version!==1||!Array.isArray(remote.changes)||remote.changes.length>2048)throw Error('Unsupported sync version.');
  const state=JSON.parse(JSON.stringify(local)),conflicts=[],seen=new Set();
  for(const item of remote.changes){
    const {key}=item;
    if(typeof key!=='string'||seen.has(key))throw Error('Duplicate record.');
    seen.add(key);
    if(isLocal(state,key))continue;
    const value=clean(key,item.value),clock=clockOf(item.clock),own=state.records[key];
    if(own&&covers(own.clock,clock))continue;
    if(own&&!covers(clock,own.clock)){
      const combined=join(clock,own.clock);
      if(!same(own.value,value)){
        if(!['local','remote'].includes(resolutions[key])){conflicts.push(key);continue;}
        combined[state.device]=(combined[state.device]||0)+1;
      }
      state.records[key]={value:resolutions[key]==='local'?own.value:value,clock:combined};
    }else state.records[key]={value,clock};
  }
  if(conflicts.length)return {conflicts};
  for(const key of Object.keys(state.records)){
    const [id,kind]=key.split('/');
    if(!isLocal(state,key)&&kind==='deleted'&&!state.deleted.includes(id))state.deleted.push(id);
  }
  if(state.deleted.includes(state.active))throw Error('A peer deleted the current profile. Switch profiles before syncing.');
  state.profiles=state.profiles.filter(p=>!state.deleted.includes(p.id));
  for(const [key,{value}] of Object.entries(state.records)){
    const [id,kind]=key.split('/');
    if(isLocal(state,key)||kind!=='profile'||state.deleted.includes(id))continue;
    let user=state.profiles.find(p=>p.id===id);
    if(!user){
      if(state.profiles.length>=16)throw Error('Too many profiles.');
      user={id,prefs:{},layouts:{},pending:true};
      state.profiles.push(user);
    }
    user.name=value.name;
    // A peer can require a local lock. It can never remove a local PIN.
    if(value.protected&&!user.pin)user.pending=true;
    if(user.pending)user.needsPin=value.protected;
    for(const field of portable){
      const change=state.records[id+'/preference/'+field];
      if(change?.value===null)delete user.prefs[field];
      else if(change)user.prefs[field]=change.value;
    }
    for(const [scope,mapping] of Object.entries(state.bindings)){
      const layout=state.records[id+'/layout/'+mapping.id];
      if(layout)user.layouts[scope]={...user.layouts[scope],...layout.value};
    }
  }
  return {state,conflicts};
}
module.exports={portable,publicLayout,pick,validName,validId,capture,packet,merge};
