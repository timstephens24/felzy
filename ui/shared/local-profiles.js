// Local-only state is stored separately from preference backups, accounts
// and provider history. Only explicitly selected settings cross devices.
const {portable,pick,validName,validId,capture,packet,merge}=require('./profile-sync');
const personal=[...portable,'trackChanges','playerChanges','musicSession','musicQueue','favorites'];
const pinPattern=/^[0-9]{4,8}$/;
const maxProfiles=16;
const scopeOf=m=>JSON.stringify([m.name,m.homeProfile||m.layoutScope,m.layoutScope]);
function overlay(base,profile){
  const next={...base};
  for(const k of personal)delete next[k];
  return {...next,...pick(profile.prefs,personal)};
}
function replacementFor(profiles,id){
  const available=profiles.filter(row=>row.id!==id&&!row.pending);
  return available.find(row=>row.original)||available[0];
}
function localStore(call,onChange=()=>{}){
  let state,unlocked,tail=Promise.resolve();
  const serial=fn=>{
    const work=tail.then(fn);
    tail=work.catch(()=>{});
    return work;
  };
  const active=()=>state.profiles.find(p=>p.id===state.active);
  const locked=p=>!!p&&(p.pending||p.pin&&unlocked!==p.id);
  const view=()=>({active:state.active,locked:!!locked(active()),profiles:state.profiles.map(p=>({
    id:p.id,name:p.name,original:!!p.original,protected:!!p.pin,pending:!!p.pending
  }))});
  async function save(next){
    capture(next);
    next.revision=state.revision+1;
    await call({op:'write',revision:state.revision,data:JSON.stringify(next)});
    state=next;
  }
  function copy(){return JSON.parse(JSON.stringify(state));}
  const random=async()=>{const id=await call({op:'random'});if(!validId(id))throw Error('Storage unavailable');return id;};
  async function ensureDefault(model){
    const existing=state.profiles.find(p=>p.original);
    if(existing)return;
    const next=copy(),first=!next.profiles.length;
    // Existing non-owner profiles may already have replaced the host preferences.
    const owner={id:await random(),original:true,name:'Default',
      prefs:first?pick(model.preferences,personal):{},layouts:first?{[scopeOf(model)]:model.layout||{}}:{}};
    // Preserve a legacy custom profile named Default and its PIN as a separate identity.
    if(next.profiles.some(p=>p.name.toLowerCase()==='default'))owner.name='Default (local)';
    next.profiles.unshift(owner);
    if(first)next.active=owner.id;
    await save(next);
  }
  function initialize(model){return serial(async()=>{
    await ensureDefault(model);
    return view();
  });}
  function load(){return serial(async()=>{
    const raw=await call({op:'read'});
    state=raw?JSON.parse(raw):{version:1,revision:0,profiles:[],deleted:[]};
    if(state.version!==1||!Array.isArray(state.profiles)||state.profiles.length&&!active())throw Error('Profile store unavailable');
    if(state.profiles.length)await ensureDefault({});
    return view();
  });}
  async function check(p,pin){
    if(!p.pin)return;
    if(!pinPattern.test(pin)||p.retry>Date.now())throw Error(p.retry>Date.now()?'Wait before trying again.':'Enter your PIN.');
    const derived=await call({op:'derive',pin,salt:p.pin.salt});
    if(derived!==p.pin.verifier){
      const next=copy(),row=next.profiles.find(r=>r.id===p.id);
      row.misses=(row.misses||0)+1;
      if(row.misses>=5)row.retry=Date.now()+Math.min(300,30*(row.misses-4))*1000;
      await save(next);
      throw Error('Incorrect PIN.');
    }
  }
  function change({op,id,name,pin='',newPin},model){return serial(async()=>{
    if(op==='lock'){unlocked=undefined;onChange();return view();}
    const current=active(),p=state.profiles.find(t=>t.id===id);
    if(op!=='switch'&&locked(current))throw Error('Unlock your profile first.');
    if(p?.original&&op==='delete')throw Error('Default cannot be deleted.');
    if(p?.original&&op==='edit'&&name!==p.name)throw Error('Default cannot be renamed.');
    if(op==='bind'){
      if(!p?.pending||!validName(name)||p.needsPin&&!newPin)throw Error('Name and local PIN required.');
    }else if(op!=='create'){
      if(!p||p.pending||!['switch','edit','delete'].includes(op))throw Error('Profile unavailable.');
      await check(p,pin);
    }
    const next=copy();
    let dest=next.profiles.find(t=>t.id===id);
    if(op==='create'){
      if(!next.profiles.length){
        const owner={id:await random(),name:'Default',prefs:pick(model.preferences,personal),
          layouts:{[scopeOf(model)]:model.layout||{}},original:true};
        next.profiles.push(owner);next.active=owner.id;
      }
      if(next.profiles.length>=maxProfiles)throw Error('Profile limit reached.');
      dest={id:await random(),layouts:{},prefs:{}};
      next.profiles.push(dest);
    }
    if(op==='bind'){
      if(dest.needsPin&&!pinPattern.test(newPin))throw Error('Use 4 to 8 digits.');
      delete dest.pending;delete dest.needsPin;
    }
    if(op==='create'||op==='edit'||op==='bind'){
      if(!validName(name)||next.profiles.some(t=>t!==dest&&t.name.toLowerCase()===name.trim().toLowerCase()))
        throw Error('Choose a unique name of up to 40 characters.');
      dest.name=name.trim();
      if(newPin!==undefined){
        if(newPin&&!pinPattern.test(newPin))throw Error('Use 4 to 8 digits.');
        delete dest.pin;
        if(newPin){
          const salt=await random();
          dest.pin={salt,verifier:await call({op:'derive',pin:newPin,salt})};
        }
      }
    }
    delete dest.misses;delete dest.retry;
    if(op==='delete'){
      const replacement=replacementFor(next.profiles,id);
      if(!replacement)throw Error('Default is unavailable.');
      if(id===next.active)next.active=replacement.id;
      next.profiles=next.profiles.filter(t=>t.id!==id);
      next.deleted.push(id);
    }else if(op==='switch'||op==='create')next.active=dest.id;
    await save(next);
    if(op==='delete'&&id===current.id)unlocked=undefined;
    if(op==='switch'||op==='create')unlocked=dest.id;
    onChange();
    return view();
  });}
  function update(id,scope,key,value){return serial(async()=>{
    const p=active();
    if(!p||p.id!==id||locked(p))throw Error('Profile changed.');
    const next=copy(),dest=next.profiles.find(t=>t.id===id);
    if(key==='layout')dest.layouts[scope]=value;
    else dest.prefs=pick(value,personal);
    await save(next);
  });}
  function model(source){
    const user=active();
    if(!user)return source;
    if(locked(user))throw Error('Profile locked.');
    const layout=user.layouts[scopeOf(source)]??(user.original?source.layout:null);
    const result={...source,layout:layout||{},preferences:overlay(source.preferences,user)};
    if(user.original&&state.profiles.length===1)return result;
    return {...result,profileName:user.name,localId:user.id};
  }
  function prepare(model,{receiveOnly=false}={}){return serial(async()=>{
    if(!active()||locked(active()))throw Error('Unlock a local profile first.');
    const next=copy(),scope=scopeOf(model);
    if(!next.device){
      next.device=await random();next.records={};next.bindings={};
    }
    if(!next.bindings[scope])next.bindings[scope]={id:await random(),provider:model.name};
    await save(next);
    return receiveOnly?{version:1,changes:[]}:packet(state);
  });}
  function receive(remote,choices={}){return serial(async()=>{
    if(!state.device||!active()||locked(active()))throw Error('Unlock a local profile first.');
    const result=merge(state,remote,choices);
    if(result.conflicts.length)return result.conflicts;
    if(result.state.profiles.find(p=>p.id===state.active)?.pending)throw Error('Switch profiles before importing a protected profile.');
    await save(result.state);
    return [];
  });}
  function mappings(model){
    const bound=Object.values(state.bindings||{}).map(v=>v.id);
    return [...new Set(Object.entries(state.records||{}).flatMap(([key,r])=>{
      const [id,kind,token]=key.split('/');
      return kind==='mapping'&&r.value.provider===model.name&&!bound.includes(token)&&!state.deleted.includes(id)?[token]:[];
    }))];
  }
  function bindMapping(token,model){return serial(async()=>{
    if(locked(active())||!mappings(model).includes(token))throw Error('Mapping unavailable.');
    const next=copy(),scope=scopeOf(model);
    next.bindings[scope]={id:token,provider:model.name};
    for(const user of next.profiles){
      const record=next.records[user.id+'/layout/'+token];
      if(record&&!user.original)user.layouts[scope]={...user.layouts[scope],...record.value};
    }
    await save(next);
  });}
  return {load,initialize,view,model,change,update,prepare,receive,mappings,bindMapping};
}
module.exports={localStore,scopeOf,replacementFor};
