const {version:appVersion}=require('./package.json');
const plexPlatform={win32:'Windows',linux:'Linux',darwin:'macOS'}[process.platform]||process.platform;
const {randomUUID}=require('node:crypto');

function endpoint(address,allowLocal=false) {
  const url=new URL(address);
  if(url.username||url.password||url.search||url.hash||
     !(url.protocol==='https:'||(allowLocal&&url.protocol==='http:'&&require('./serverAddress').localHost(url.hostname))))
    throw Error('Use a secure server');
  return url.href.replace(/\/$/,'');
}

function connectEndpoint(address) {
  const base=endpoint(address,true);
  const {protocol,hostname}=new URL(base);
  if(protocol==='http:'&&(!require('node:net').isIP(hostname.replace(/^\[|\]$/g,''))||
      hostname==='127.0.0.1'||hostname==='[::1]'))throw Error('Expected a private server IP');
  return base;
}

async function send(base,path,headers,method='GET',body,range,signal) {
  // A file can play for hours. Bound the wait for its headers without expiring its body.
  const stream=range||/^\/(library\/parts|Videos\/[^/]+\/stream)/i.test(path);
  const controller=new AbortController();
  const timer=setTimeout(()=>controller.abort(),stream?90000:path.includes('/tune?')?45000:15000);
  let res;
  try {
    res=await fetch(base+path,{method,headers:{...headers,...(range?{Range:range}:{})},
      body,redirect:'error',signal:signal?AbortSignal.any([signal,controller.signal]):controller.signal});
  } finally {
    if(stream||!res) clearTimeout(timer);
    else timer.unref();
  }
  if(!res.ok) {
    await res.body?.cancel();
    if(res.status===429&&base==='https://plex.tv'&&path.startsWith('/api/v2/pins/')){
      const value=res.headers.get('Retry-After')||'';
      const delay=/^\d+$/.test(value)?Number(value)*1000:Date.parse(value)-Date.now();
      throw Object.assign(Error('Slow down'),{retryAfter:Math.max(5000,delay||30000)});
    }
    throw Error([401,403].includes(res.status)?'Unauthorized':'Service unavailable');
  }
  return res;
}

function request(account,path,body,range,method=body?'POST':'GET',signal) {
  const {base,token,device,service}=account;
  const headers={Accept:'application/json'};
  if(service==='Plex') {
    Object.assign(headers,{'X-Plex-Product':'Felzy Beta','X-Plex-Version':appVersion,'X-Plex-Platform':plexPlatform,
      'X-Plex-Client-Identifier':device,'X-Plex-Device-Name':'Felzy Beta'});
    if(token) headers['X-Plex-Token']=token;
  } else {
    const auth='MediaBrowser Client="Felzy%20Beta", Device="Desktop", DeviceId="'+device+'", Version="'+appVersion+'"'+
      (token?', Token="'+token+'"':'');
    headers.Authorization=headers['X-Emby-Authorization']=auth;
    if(token) headers['X-Emby-Token']=token;
  }
  if(body) headers['Content-Type']='application/json';
  return send(base,path,headers,method,body?JSON.stringify(body):undefined,range,signal);
}

async function login(service,address,user,password) {
  if(!['Jellyfin','Emby'].includes(service)) throw Error('Invalid service');
  const account={base:endpoint(address,true),service,device:randomUUID()};
  const data=await (await request(account,'/Users/AuthenticateByName',{Username:user,Pw:password})).json();
  if(!data.AccessToken||!data.User?.Id) throw Error('Unauthorized');
  return {...account,token:data.AccessToken,userId:encodeURIComponent(data.User.Id),
    label:service+' · '+(data.User.Name||user)+' · '+new URL(account.base).hostname};
}

// The renderer can select a discovered Plex server by index, never supply
// a destination for an existing account token.
async function publicPortrait(thumb) {
  if(!thumb) return null;
  let url=new URL(thumb),response;
  // Public images only. Never forward the account headers to a redirect.
  for(let i=0;i<3;i++) {
    if(url.protocol!=='https:'||url.port||url.username||url.password||
       !['plex.tv','www.plex.tv','clients.plex.tv','assets.plex.tv'].includes(url.hostname)) return null;
    response=await fetch(url,{redirect:'manual',signal:AbortSignal.timeout(5000)});
    const next=response.headers.get('location');
    if(!next||response.status<300||response.status>=400) break;
    await response.body?.cancel();
    url=new URL(next,url);
  }
  const type=response.headers.get('content-type')?.split(';')[0];
  if(!response.ok||!['image/png','image/jpeg','image/webp'].includes(type)) return null;
  let size=0;
  const parts=[];
  for await(const part of response.body) {
    if((size+=part.length)>256000) return null;
    parts.push(part);
  }
  return 'data:'+type+';base64,'+Buffer.concat(parts).toString('base64');
}

async function profileIcon(account,m) {
  try {
    if(account.service==='Plex') return await publicPortrait(m.thumb);
    const res=await request(account,'/plugins/profiles/image/'+m.id);
    const type=res.headers.get('content-type')?.split(';')[0];
    if(!['image/png','image/jpeg','image/webp'].includes(type)) return null;
    const parts=[];
    let size=0;
    for await(const part of res.body) {
      if((size+=part.length)>256000) return null;
      parts.push(part);
    }
    return 'data:'+type+';base64,'+Buffer.concat(parts).toString('base64');
  } catch {return null;}
}

function previousDevice(file){
  const {deviceRules,previousDevice:convert}=require('./preferences.js');
  const keys=Object.keys(deviceRules);
  const db=new (require('node:sqlite').DatabaseSync)(file,{readOnly:true,allowExtension:false});
  try{
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON');
    if(!db.prepare("SELECT 1 FROM sqlite_schema WHERE name='device_setting' AND type='table'").get())throw Error('Missing settings');
    const rows={};
    for(const row of db.prepare('SELECT setting_key,value_json FROM device_setting WHERE setting_key IN ('+
        keys.map(()=>'?').join(',')+') AND length(value_json)<=4096 LIMIT 256').all(...keys)){
      try{rows[row.setting_key]=JSON.parse(row.value_json);}catch{}
    }
    return convert(rows,'web');
  }finally{db.close();}
}
function homeKey(account){
  return require('node:crypto').createHash('sha256').update(JSON.stringify([
    account.service,account.device,account.userId,account.profileId,account.base])).digest('hex');
}
function accounts(state,save) {
  // A Home card can visit another account without changing the saved startup account.
  let visiting;
  const current=()=>state.list.find(a=>a.device===(visiting||state.active));
  let serverChoices=[],portraitId,taskMenu;
  // Bind confirmations to a single account and snapshot. Never accept a path or task ID from the renderer.
  async function scheduledTasks(active,kind) {
    const previous=taskMenu;
    taskMenu=undefined;
    const [,key,verb,ticket,...extra]=kind.split(':');
    const plex=active?.service==='Plex',butler=plex&&key?.startsWith('Butler-');
    if(!active?.userId||!['Jellyfin','Emby','Plex'].includes(active.service)||
       key!==(butler?'Butler':active.service)+'-'+(plex?active.userId:active.device)||extra.length) throw Error('Invalid server');
    const changing=verb!==undefined;
    const selected=changing&&previous?.account===active&&previous.key===key&&previous.tasks.find(t=>t.ticket===ticket);
    const verbs=plex&&!butler?['scan','analyze','metadata']:['start','stop'];
    if(changing&&(!selected||!verbs.includes(verb)))throw Error('Expired task');
    if(plex){
      // PMS restricts /library to owners. Shared users can still read /library/sections.
      try{
        const root=(await (await request(active,'/library')).json()).MediaContainer;
        if(!Array.isArray(root?.Directory))return {kind,denied:true};
      }catch(error){
        if(error.message==='Unauthorized')return {kind,denied:true};
        throw error;
      }
      const list=async()=>{
        if(butler){
          const supported=['BackupDatabase','OptimizeDatabase','RefreshLibraries','RefreshEpgGuides','GenerateChapterThumbs','DeepMediaAnalysis'];
          const {ButlerTasks,MediaContainer}=await (await request(active,'/butler')).json();
          const tasks=(ButlerTasks??MediaContainer)?.ButlerTask;
          if(!Array.isArray(tasks))throw Error('Invalid Plex task list');
          return tasks.filter(t=>supported.includes(t.name))
            .map(t=>({id:t.name,name:t.title||t.name,ticket:randomUUID()}));
        }
        const {MediaContainer}=await (await request(active,'/library/sections')).json();
        return (MediaContainer.Directory||[]).filter(t=>typeof t.title==='string'&&t.title&&
          /^[0-9]+$/.test(t.key))
          .map(t=>({id:String(t.key),name:t.title,ticket:randomUUID()}));
      };
      const tasks=await list();
      if(changing){
        if(current()!==active||tasks.filter(t=>t.id===selected.id&&t.name===selected.name).length!==1)throw Error('Library changed');
        const path={scan:'refresh',analyze:'analyze',metadata:'refresh?force=1'}[verb];
        const result=butler?await request(active,'/butler/'+selected.id,null,null,verb==='start'?'POST':'DELETE'):
          await request(active,'/library/sections/'+selected.id+'/'+path);
        await result.body?.cancel();
      }
      taskMenu={account:active,key,tasks};
      return {kind,server:active.label,submitted:changing,tasks:tasks.map(({id,...summary})=>summary)};
    }
    const user=await (await request(active,'/Users/'+encodeURIComponent(active.userId))).json();
    if(user?.Id!==active.userId||user.Policy?.IsAdministrator!==true||user.Policy.IsDisabled===true)
      return {kind,denied:true};
    const list=async()=>{
      const rows=await (await request(active,'/ScheduledTasks')).json();
      if(!Array.isArray(rows))throw Error('Invalid task list');
      return rows.filter(t=>typeof t?.Id==='string'&&/^[a-z0-9_-]+$/i.test(t.Id)&&
        typeof t.Name==='string'&&t.Name.trim()&&!t.IsHidden&&t.IsEnabled!==false);
    };
    let rows=await list();
    if(changing){
      const matches=rows.filter(t=>t.Id===selected.id);
      const expected=verb==='start'?'Idle':'Running';
      if(matches.length!==1||matches[0].State!==expected||selected.state!==expected||
         matches[0].Name!==selected.name||current()!==active)throw Error('Task changed');
      const result=await request(active,'/ScheduledTasks/Running/'+selected.id,null,null,verb==='start'?'POST':'DELETE');
      await result.body?.cancel();
      try { rows=await list(); } catch { return {kind,submitted:true,refreshFailed:true}; }
    }
    const tasks=rows.map(t=>({id:t.Id,name:t.Name,state:t.State,ticket:randomUUID(),
      progress:Number.isFinite(t.CurrentProgressPercentage)?Math.round(t.CurrentProgressPercentage):null}));
    taskMenu={account:active,key,tasks};
    return {kind,server:active.label,submitted:changing,tasks:tasks.map(({id,...summary})=>summary)};
  }
  function switchLayout(active,target) {
    const previous=active.profileId||(active.service==='Plex'?portraitId:active.userId);
    const layouts={...active.layouts};
    if(previous&&active.layout) layouts['user:'+previous]=active.layout;
    const sidebars={...active.sidebars};
    if(previous) sidebars['user:'+previous]=active.hidden||[];
    return {profileId:target,layouts,sidebars,layout:layouts['user:'+target],hidden:sidebars['user:'+target]||[]};
  }
  let quick,embyChoices=[];
  let pin,servers=[],busy=false,members=[],titles=[],owner;
  const cloud=(base,token=state.plex)=>({service:'Plex',device:state.device,base:'https://'+base,token});
  const clients=()=>cloud('clients.plex.tv');
  const catalog=()=>cloud('discover.provider.plex.tv');
  const plex=async(path,body)=> (await request({service:'Plex',base:'https://plex.tv',device:state.device,
    token:path.startsWith('resources?')?state.plex:undefined},'/api/v2/'+path,body)).json();
  async function discover() {
    const all=await plex('resources?includeHttps=1&includeRelay=1');
    servers=all.filter(s=>s.provides?.split(',').includes('server')&&s.accessToken&&s.connections?.length);
    return {servers:servers.map(s=>s.name)};
  }
  function update(changes) {
    const next={...state,...changes};
    save(next);
    taskMenu=undefined;
    state=next;
    if('active' in changes||!state.list.some(a=>a.device===visiting))visiting=undefined;
  }
  function select(account) {
    const list=state.list.filter(a=>!(a.service===account.service&&a.base===account.base&&a.userId===account.userId));
    update({list:[account,...list],active:account.device});
    return {ready:true};
  }
  async function command(form) {
    const value=k=>form.get(k);
    const index=Number(value('index'));
    const selected=state.list[index];
    const active=current();
    const isPlex=active?.service==='Plex'&&state.plex;
    switch(value('action')) {
      case 'tasks': return scheduledTasks(active,value('index'));
      case 'accountprefs': {
        const kind=value('index'),[,field,setting]=kind.split(':');
        const allowed=(isPlex?'defaultAudioLanguage autoSelectAudio defaultSubtitleLanguage autoSelectSubtitle watchedIndicator mediaReviewsVisibility defaultSubtitleAccessibility defaultSubtitleForced':'AudioLanguagePreference PlayDefaultAudioTrack SubtitleLanguagePreference SubtitleMode RememberAudioSelections RememberSubtitleSelections EnableNextEpisodeAutoPlay DisplayMissingEpisodes HidePlayedInLatest DisplayCollectionsView enableRewatchingInNextUp').split(' ');
        if(!active||field&&(!allowed.includes(field)||!/^([a-zA-Z]{0,14}|[0-3])$/.test(setting))) throw Error();
        let data;
        if(isPlex) {
          const path='/api/v2/user/profile';
          if(field) {
            const query=new URLSearchParams({[field]:setting});
            if(field==='autoSelectAudio'&&setting==='0') query.set('autoSelectSubtitle','0');
            await request(clients(),path+'?'+query,null,null,'PUT');
          }
          const result=await (await request(clients(),path)).json();
          data=result.profile||result;
        } else {
          const path='/Users/'+active.userId;
          const read=async()=>(await (await request(active,path)).json()).Configuration;
          data=await read();
          const next='enableRewatchingInNextUp';
          delete data[next];
          if(field===next&&active.service!=='Jellyfin')throw Error();
          if(field&&field!==next) {
            if(!(field in data)) throw Error();
            data[field]=['true','false'].includes(setting)?setting==='true':setting;
            await request(active,path+'/Configuration',data);
            data=await read();
          }
          const enabled=field===next?await nextUpPreference(active,setting):await nextUpPreference(active).catch(()=>undefined);
          if(enabled!==undefined)data[next]=enabled;
        }
        return {kind,labels:allowed.filter(k=>k in data).map(k=>{
          const v=data[k];
          return k+'='+(isPlex&&typeof v==='boolean'?Number(v):v??'');
        })};
      }
      case 'servers': {
        serverChoices=state.list.map(a=>({device:a.device,label:a.label}));
        if(state.plex) {
          await discover().then(()=>{
            servers.forEach((s,i)=>{
              if(!state.list.some(a=>a.service==='Plex'&&a.userId===s.clientIdentifier))
                serverChoices.push({index:i,label:'Plex · '+s.name});
            });
          }).catch(()=>{});
        }
        return {kind:'servers',labels:serverChoices.map(c=>c.label),active:serverChoices.findIndex(c=>c.device===active?.device),
          keys:serverChoices.map(c=>{
            const a=state.list.find(v=>v.device===c.device);
            return a?(a.service==='Plex'?'Plex-'+a.userId:a.service+'-'+a.device):'Plex-'+servers[c.index].clientIdentifier;
          })};
      }
      case 'server': {
        const row=serverChoices[index];
        if(!row) throw Error();
        if(!row.device) return command(new URLSearchParams({action:'connect',index:row.index}));
        const saved=state.list.find(a=>a.device===row.device);
        if(!saved) throw Error();
        update({active:saved.device});
        return {ready:true};
      }
      case 'profiles': {
        members=[];owner=active;
        if(isPlex) {
          const data=await (await request(clients(),'/api/v2/home/users')).json();
          members=data.users.map(u=>({name:u.friendlyName||u.title,id:u.uuid,pin:u.protected,thumb:u.thumb}));
        } else if(active?.service==='Jellyfin') {
          const data=await (await request(active,'/plugins/profiles/list')).json();
          members=data.map(u=>({name:u.ProfileName||u.profileName,id:u.ProfileUserId||u.profileUserId,pin:u.RequiresPin??u.requiresPin}));
        }
        members=members.filter(m=>m.name&&/^[a-zA-Z0-9_-]+$/.test(m.id||''));
        return {kind:'profiles',labels:members.map(m=>m.name),icons:await Promise.all(members.map(m=>profileIcon(active,m)))};
      }
      case 'member': {
        const member=members[index];
        if(!active||owner!==active||!member) throw Error();
        const code=value('pin');
        if(member.pin&&!code) return {pin:true};
        if(!isPlex) {
          const info=await (await request(active,'/plugins/profiles/switch',{ProfileId:member.id,Pin:code||null})).json();
          const token=info.ActiveProfileToken||info.activeProfileToken,userId=info.JellyfinUserId||info.jellyfinUserId;
          if(!token||!userId) throw Error();
          const account={...active,userId,token,label:'Jellyfin · '+member.name,...switchLayout(active,userId)};
          update({list:[account,...state.list.filter(a=>a!==active)]});
          return {ready:true};
        }
        const q=new URLSearchParams({'X-Plex-Product':'Felzy Beta','X-Plex-Client-Identifier':state.device,
          'X-Plex-Platform':plexPlatform,'X-Plex-Version':appVersion,'X-Plex-Token':state.plex,...(code?{pin:code}:{})});
        const {authToken}=await (await send('https://clients.plex.tv','/api/v2/home/users/'+member.id+'/switch?'+q,
          {Accept:'application/json'},'POST')).json();
        if(!authToken) throw Error();
        const all=await (await request(cloud('plex.tv',authToken),'/api/v2/resources?includeHttps=1&includeRelay=1')).json();
        const server=all.find(s=>s.clientIdentifier===active.userId&&s.accessToken);
        if(!server) throw Error();
        const next={...active,token:server.accessToken,...switchLayout(active,member.id)};
        await request(next,'/library/sections');
        servers=[];
        update({plex:authToken,list:[next,...state.list.filter(a=>a.service!=='Plex')]});
        return {ready:true};
      }
      case 'watchlist': {
        if(!isPlex) throw Error();
        owner=active;titles=[];
        const data=await (await request(catalog(),'/library/sections/watchlist/all?X-Plex-Container-Size=50')).json();
        titles=(data.MediaContainer.Metadata||[]).map(m=>m.title).filter(Boolean);
        return {kind:'watchlist',labels:titles};
      }
      case 'find':
        if(!isPlex||owner!==active||!titles[index]) throw Error();
        return {term:titles[index]};
      case 'list':return {list:state.list.map(a=>a.label),linked:!!state.plex,...(!active&&state.list.length?{choose:true}:{})};
      case 'quick': {
        const account={service:'Jellyfin',base:endpoint(value('server'),true),device:randomUUID()};
        const result=await (await request(account,'/QuickConnect/Initiate',undefined,undefined,'POST')).json();
        if(!result.Secret||!result.Code)throw Error();
        quick={account,secret:result.Secret,until:Date.now()+300000,controller:new AbortController()};
        return {quick:result.Code,attempt:account.device};
      }
      case 'quickPoll': {
        const pending=quick;
        if(!pending||Date.now()>pending.until){quick=null;throw Error();}
        const {account,secret,controller}=pending;
        if(value('attempt')!==account.device)throw Error();
        const status=await (await request(account,'/QuickConnect/Connect?secret='+encodeURIComponent(secret),
          undefined,undefined,'GET',controller.signal)).json();
        if(quick!==pending)throw Error();
        if(!status.Authenticated)return {quickWaiting:true,attempt:account.device};
        const data=await (await request(account,'/Users/AuthenticateWithQuickConnect',{Secret:secret},
          undefined,'POST',controller.signal)).json();
        if(quick!==pending||!data.AccessToken||!data.User?.Id)throw Error();
        quick=null;
        return select({...account,token:data.AccessToken,userId:encodeURIComponent(data.User.Id),
          label:'Jellyfin · '+data.User.Name+' · '+new URL(account.base).hostname});
      }
      case 'embyLogin': {
        embyChoices=[];
        const base='https://connect.emby.media/service',headers={'X-Application':'Felzy Beta/'+appVersion};
        const auth=await (await send(base,'/user/authenticate',{...headers,'Content-Type':'application/x-www-form-urlencoded; charset=UTF-8'},'POST',
          new URLSearchParams({nameOrEmail:value('username'),rawpw:value('password')}).toString())).json();
        const token=auth.AccessToken||auth.ConnectAccessToken,id=auth.User?.Id||auth.ConnectUserId;
        if(!token||!id)throw Error();
        const user=encodeURIComponent(id);
        const list=await (await send(base,'/servers?userId='+user,{...headers,'X-Connect-UserToken':token})).json();
        for(const row of list)for(const url of new Set([row.Url,row.LocalAddress])){
          if(!url||!row.SystemId||!row.AccessKey)continue;
          try {embyChoices.push({base:connectEndpoint(url),name:row.Name,id:row.SystemId,user,key:row.AccessKey,until:Date.now()+300000});}
          catch {}
        }
        if(!embyChoices.length)throw Error();
        return {emby:embyChoices.map(s=>s.name+' · '+s.base)};
      }
      case 'embySelect': {
        const choice=embyChoices[index];
        if(!choice||Date.now()>choice.until)throw Error();
        const account={base:connectEndpoint(choice.base),service:'Emby',device:randomUUID()};
        const info=await (await request(account,'/System/Info/Public')).json();
        if(info.Id!==choice.id)throw Error();
        const data=await (await request({...account,token:choice.key},'/Connect/Exchange?format=json&ConnectUserId='+choice.user)).json();
        if(!data.AccessToken||!data.LocalUserId)throw Error();
        account.token=data.AccessToken;
        account.userId=encodeURIComponent(data.LocalUserId);
        const profile=await (await request(account,'/Users/'+account.userId)).json();
        embyChoices=[];
        return select({...account,label:'Emby · '+profile.Name+' · '+choice.name});
      }
      case 'login':return select(await login(value('service'),value('server'),value('username'),value('password')));
      case 'switch':
        if(!selected) throw Error();
        update({active:selected.device});
        return {ready:true};
      case 'signoutall':
        servers=[];pin=null;quick=null;embyChoices=[];serverChoices=[];members=[];titles=[];
        update({plex:null,list:[],active:null});
        return {ready:true};
      case 'forgetserver': {
        const row=serverChoices[index];
        if(!row)throw Error();
        const saved=state.list.find(a=>a.device===row.device);
        if(row.device&&!saved)throw Error();
        const linked=!saved||saved.service==='Plex';
        const list=state.list.filter(a=>linked?a.service!=='Plex':a!==saved);
        if(linked){servers=[];pin=null;}
        serverChoices=[];members=[];titles=[];quick=null;embyChoices=[];
        update({list,active:list.some(a=>a.device===state.active)?state.active:null,
          ...(linked?{plex:null}:{})});
        if(!linked)await request(saved,'/Sessions/Logout',{}).catch(()=>{});
        return {ready:true};
      }
      case 'signout':
        if(!active) throw Error();
        await command(new URLSearchParams({action:isPlex?'unlink':'remove',index:state.list.indexOf(active)}));
        return {ready:true};
      case 'remove':
        if(!selected) throw Error();
        update({list:state.list.filter(a=>a!==selected),active:state.active===selected.device?null:state.active});
        if(selected.service!=='Plex') await request(selected,'/Sessions/Logout',{}).catch(()=>{});
        return {};
      case 'unlink':
        servers=[];pin=null;
        update({plex:null,list:state.list.filter(a=>a.service!=='Plex'),active:active?.service==='Plex'?null:state.active});
        return {};
      case 'link':
        if(state.plex) return discover();
        pin=null;
        pin=await plex('pins?strong=false',{});
        if(!Number.isInteger(pin.id)||typeof pin.code!=='string'||!pin.code){pin=null;throw Error();}
        return {code:pin.code};
      case 'poll': {
        if(!pin) throw Error();
        if(pin.retryAt>Date.now())return {waiting:true,retryAfter:pin.retryAt-Date.now()};
        let authToken;
        try {({authToken}=await plex('pins/'+pin.id));}
        catch(error){
          if(!error.retryAfter||error.retryAfter>300000)throw error;
          pin.retryAt=Date.now()+error.retryAfter;
          return {waiting:true,retryAfter:error.retryAfter};
        }
        if(!authToken) return {waiting:true};
        pin=null;
        update({plex:authToken});
        return discover();
      }
      case 'connect': {
        const server=servers[index];
        if(!server) throw Error();
        const options=server.connections.filter(c=>c.uri?.startsWith('https://')).sort((a,b)=>Number(b.local)-Number(a.local));
        for(const c of options) {
          const account={service:'Plex',device:randomUUID(),token:server.accessToken,base:endpoint(c.uri),
            label:'Plex · '+server.name,userId:server.clientIdentifier};
          try {
            const info=await (await request(account,'/library/sections')).json();
            if(!info.MediaContainer) continue;
          } catch {continue;}
          return select(account);
        }
        throw Error('No secure connection');
      }
      default:throw Error('Invalid action');
    }
  }
  return {
    async discoverImage(account,url) {
      if(account!==this.active||account.service!=='Plex')throw Error('Unavailable');
      if(url.hostname==='discover.provider.plex.tv')return request(catalog(),url.pathname+url.search);
      return fetch(url,{redirect:'error',signal:AbortSignal.timeout(10000)});
    },
    async discover(account,path) {
      if(account!==this.active||account.service!=='Plex'||!state.plex||!/^\/(?![\/\\])/.test(path))throw Error('Unavailable');
      return (await (await request(catalog(),path)).json()).MediaContainer;
    },
    async portrait() {
      if(!state.plex||this.active?.service!=='Plex') return null;
      const info=await (await request({service:'Plex',base:'https://plex.tv',device:state.device,
        token:state.plex},'/api/v2/user')).json();
      portraitId=info.uuid;
      this.profileName=info.title||info.username;
      return publicPortrait(info.thumb);
    },
    get syncIdentity(){return state.profileLink;},
    saveSyncIdentity(profileLink){update({profileLink});},
    get localProfiles(){return state.localProfiles||'';},
    saveLocalProfiles(data){update({localProfiles:data});},
    get preferences(){return state.preferences||{};},
    savePreferences(preferences){update({preferences});},
    async watch(id,add){
      if(!state.plex||this.active?.service!=='Plex'||!/^[a-z0-9]+$/i.test(id)) throw Error('Invalid Plex title');
      const reply=await request(catalog(),'/actions/'+(add?'addToWatchlist':'removeFromWatchlist')+'?ratingKey='+id,null,null,'PUT');
      await reply.body?.cancel();
    },
    saveSong(owner,id,position){
      if(this.active?.device!==owner.device||this.active?.profileId!==owner.profileId)return;
      update({music:{device:owner.device,profileId:owner.profileId,id,position}});
    },
    songPosition(owner,id){
      const last=state.music;
      return last?.device===owner.device&&last.profileId===owner.profileId&&last.id===id?last.position:0;
    },
    saveLayout(layout){
      const active=this.active;
      update({list:state.list.map(a=>a===active?{...a,layout}:a)});
    },
    saveSidebar(hidden){
      const active=this.active;
      update({list:state.list.map(a=>a===active?{...a,hidden}:a)});
    },
    get serverCount(){return state.list.length+servers.filter(s=>!state.list.some(a=>a.service==='Plex'&&a.userId===s.clientIdentifier)).length;},
    get pendingLink(){
      return pin?.code?'https://www.plex.tv/link/?pin='+encodeURIComponent(pin.code):null;
    },
    serviceGroup(account){
      const members={...state.serviceMembers};
      const allowed=state.list.filter(row=>{
        const member=row.profileId||row.userId||row.device;
        const key=row.service==='Plex'?'Plex':row.service+'@'+row.base;
        if(members[key]==null)members[key]=member;
        return members[key]===member;
      });
      if(JSON.stringify(members)!==JSON.stringify(state.serviceMembers))update({serviceMembers:members});
      return allowed.some(row=>row.device===account.device)?allowed:[];
    },
    get active(){return current();},
    get visiting(){return !!visiting;},
    homeKey,
    homeAccounts(){
      const active=current();
      if(!active||visiting)return [];
      // Plex userId identifies the server. Compare profile IDs instead.
      // A switched, restricted profile must never inherit another user's feeds.
      const permitted=a=>{
        if(a.service==='Plex')return !a.profileId||
          (active.service==='Plex'&&active.profileId===a.profileId);
        const member=state.serviceMembers?.[a.service+'@'+a.base];
        return member?member===(a.profileId||a.userId||a.device):!a.profileId;
      };
      if(!permitted(active))return [active];
      return [active,...state.list.filter(a=>{
        if(a===active||!permitted(a))return false;
        if(active.service==='Plex'&&active.profileId)return a.service==='Plex'&&a.profileId===active.profileId;
        return a.service!==active.service||a.base!==active.base;
      })];
    },
    cancelQuick(attempt){
      if(!quick||quick.account.device!==attempt)return;
      quick.controller.abort();
      quick=null;
    },
    async run(form) {
      if(busy) throw Error('Busy');
      busy=true;
      try {
        if(visiting&&form.get('action')==='member')throw Error('Return Home before switching profiles');
        if(form.get('action')==='homeVisit'){
          const [owner,target]=String(form.get('index')).split(':');
          const active=current(),config=active?.layout?.homeSources;
          if(visiting||!config?.includes('all')||!config.includes('include:'+target)||homeKey(active)!==owner)throw Error();
          const account=this.homeAccounts().find(a=>a!==active&&homeKey(a)===target);
          if(!account)throw Error();
          taskMenu=undefined;
          visiting=account.device;
          return {ready:true};
        }
        if(form.get('action')==='homeReturn'){
          taskMenu=undefined;
          visiting=undefined;
          return {ready:true};
        }
        return await command(form);
      } finally {busy=false;}
    }
  };
}
async function nextUpPreference(account,value) {
  if(account.service!=='Jellyfin')return;
  const path='/DisplayPreferences/usersettings?userId='+encodeURIComponent(account.userId)+'&client=Felzy';
  const row=await (await request(account,path)).json();
  if(!row||typeof row!=='object'||Array.isArray(row)||row.CustomPrefs!=null&&
    (typeof row.CustomPrefs!=='object'||Array.isArray(row.CustomPrefs)))throw Error('Invalid display preferences');
  const key='enableRewatchingInNextUp';
  if(value===undefined)return String(row.CustomPrefs?.[key])==='true';
  if(!['true','false'].includes(value))throw Error('Invalid rewatching preference');
  await request(account,path,{...row,CustomPrefs:{...row.CustomPrefs,[key]:value}});
  return value==='true';
}
module.exports={previousDevice,request,login,accounts,nextUpPreference};
