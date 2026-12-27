// One isolated session. Service credentials stay in the host process.
const http=require('node:http');
const fs=require('node:fs');
const path=require('node:path');
const {Readable}=require('node:stream');
const {pipeline}=require('node:stream/promises');

const {library}=require('./library.cjs');

async function serve(secret,dir,vault,native,appVersion) {
  if(!/^[a-f0-9]{48}$/.test(secret)) throw Error('Invalid session configuration');
  let account=vault.active,signingIn=false,external;
  let media=account&&library(account,vault,native?.services);
  let homeMedia=new Map();
  const link=vault.saveSyncIdentity?require('./profile-link.cjs').profileLink(vault):null;
  async function browseHome(owner,primary){
    const config=owner.layout?.homeSources||[];
    const combined=config.includes('all')&&!vault.visiting;
    const sources=vault.visiting?[owner]:vault.homeAccounts();
    const cache=new Map(),labels=new Set();
    let model;
    const homeServers=await Promise.all(sources.map(async source=>{
      const current=source===owner,key=vault.homeKey(source);
      let label=source.label||source.service;
      for(let n=2;labels.has(label);n++)label=(source.label||source.service)+' ('+n+')';
      labels.add(label);
      const info={key,label,current,provider:source.service};
      if(!current&&(!combined||!config.includes('include:'+key)))return info;
      const client=current?primary:library(source,vault);
      const excluded=config.filter(v=>v.startsWith(key+':')).map(v=>v.slice(key.length+1));
      try{
        const directoryOnly=combined&&current&&!config.includes('include:'+key);
        const data=await client.browse(directoryOnly?'/libraries':'/library',combined?{excluded}:undefined);
        if(directoryOnly)Object.assign(data,{view:'home',scope:'/library',rows:[]});
        if(current)model=data;
        else cache.set(key,client);
        const {sectionKeys,libraries,musicSections,rows}=data;
        return {...info,serverName:data.serverName,hasLiveTV:data.hasLiveTV,sectionKeys,libraries,musicSections,rows:current?undefined:rows};
      }catch(error){
        if(current&&!combined)throw error;
        return {...info,unavailable:true};
      }
    }));
    if(owner!==account||primary!==media)throw Error('Account changed');
    if(!model){
      if(!homeServers.some(s=>s.rows?.length))throw Error('Home unavailable');
      model={scope:'/library',name:owner.service,view:'home',nav:[],libraries:[],sectionKeys:[],rows:[]};
    }
    homeMedia=cache;
    if(!vault.visiting)model.homeServers=homeServers;
    return model;
  }
  const server=http.createServer(async(req,res)=>{
    const end=code=>{res.writeHead(code);res.end();};
    res.setHeader('Cache-Control','no-store');
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Content-Security-Policy',"default-src 'self'; connect-src 'self' wss://na.relay.openwatch.party wss://eu.relay.openwatch.party wss://asia.relay.openwatch.party; media-src 'self' blob:; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; form-action 'self'; base-uri 'none'");
    const host='127.0.0.1:'+server.address().port;
    const origin='http://'+host;
    const castMedia=native?.receiver?.media;
    const castRequest=castMedia&&native.access(req,castMedia);
    const handed=external&&req.url===external.path&&external.media===media&&account===vault.active&&
      !req.headers.origin&&['GET','HEAD'].includes(req.method)&&external.until>Date.now();
    const playback=handed||castRequest||native?.access(req,media);
    if(req.headers.host!==host||(!playback&&req.headers.cookie!=='lab='+secret)||
       (req.headers.origin && req.headers.origin!==origin)) return end(403);
    try {
      if(req.method==='GET'&&req.url==='/releases'){
        const result=await fetch('https://api.github.com/repos/timstephens24/felzy/releases?per_page=30',
          {redirect:'error',signal:AbortSignal.timeout(10000),headers:{'User-Agent':'Felzy'}});
        if(!result.ok)return end(502);
        res.setHeader('Content-Type','application/json');
        return res.end(JSON.stringify(await result.json()));
      }
      if(req.method==='POST'&&req.headers.origin===origin&&native?.cast&&account&&/^\/cast\/[a-zA-Z0-9_-]{1,128}$/.test(req.url)) {
        await native.cast.open(account,req.url.slice(6));
        return end(204);
      }
      if(playback&&req.url==='/selected-subtitle'){
        const upstream=await native.subtitle(req.headers.range);
        for(const key of ['content-length','content-range','accept-ranges']){
          const value=upstream.headers.get(key);
          if(value)res.setHeader(key,value);
        }
        res.writeHead(upstream.status,{'Content-Type':'application/octet-stream'});
        return await pipeline(Readable.fromWeb(upstream.body),res);
      }
      if(playback&&req.url.startsWith('/vod/')) return await native.segment(req.url,res);
      // Cancellation must bypass the sign-in lock while a poll or exchange is pending.
      if(req.method==='POST'&&req.headers.origin===origin&&req.url==='/accounts/quick-cancel'){
        vault.cancelQuick(req.headers['x-quick-attempt']);
        return end(204);
      }
      if(req.method==='POST' && req.headers.origin===origin &&
         req.url==='/accounts') {
        if(signingIn) return end(409);
        signingIn=true;
        try {
          let body='';
          for await(const chunk of req) {
            if(body.length+chunk.length>32768) return end(413);
            body+=chunk;
          }
          const form=new URLSearchParams(body);
          const result=await vault.run(form);
          if(account!==vault.active) {
            external=null;
            native?.receiver?.reset();
            native?.cast?.close();
            await native?.close();
            await media?.stop();
            native?.services?.close();
            homeMedia.clear();
            account=vault.active;
            media=account&&library(account,vault,native?.services);
          }
          res.setHeader('Content-Type','application/json');
          return res.end(JSON.stringify(result));
        } catch(err) {
          return end(err.message==='Unauthorized'?401:400);
        } finally { signingIn=false; }
      }
      if(account&&req.method==='POST'&&req.headers.origin===origin) {
        if(native?.external&&/^\/external\/[a-f0-9-]+$/i.test(req.url)){
          const id=req.url.split('/')[2];
          if(!media.hasVideo(id))return end(404);
          const grant={id,media,path:'/handoff/'+require('node:crypto').randomBytes(32).toString('hex'),
            until:Date.now()+6*3600000};
          external=grant;
          try{
            const started=await native.external(origin+grant.path,vault.preferences.externalPlayer);
            if(!started&&external===grant)external=null;
            return end(started?204:409);
          }catch{if(external===grant)external=null;return end(502);}
        }
        if(req.url==='/music-page'){
          let body='';
          for await(const chunk of req){body+=chunk;if(body.length>512)return end(413);}
          res.setHeader('Content-Type','application/json');
          return res.end(JSON.stringify(await media.musicPage(body)));
        }
        if(/^\/music(?:\/[0-9]+)?$/.test(req.url)||/^\/song\/[a-f0-9-]+$/i.test(req.url)){
          const value=req.url.startsWith('/music')?await media.recentMusic(req.url.split('/')[2]):await media.song(req.url.slice(6));
          res.setHeader('Content-Type','application/json');
          return res.end(JSON.stringify(value));
        }
        if(req.url==='/client-error'){
          if(vault.preferences.reportCrashes!==true)return end(403);
          let name='';
          for await(const part of req){name+=part;if(name.length>32)return end(413);}
          if(vault.preferences.reportCrashes===true)void require('./preferences.js').sendError(name,
            ({win32:'Windows',linux:'Linux',darwin:'macOS'})[process.platform],appVersion);
          return end(204);
        }
        if(native?.services&&req.url==='/services'){
          let body='';
          req.setEncoding('utf8');
          for await(const part of req){
            body+=part;
            if(body.length>4096)return end(413);
          }
          return native.services.request(account,body,res);
        }
        if(native?.downloads&&req.url==='/downloads'){
          let body='';
          for await(const chunk of req){
            if(body.length+chunk.length>256)return end(413);
            body+=chunk;
          }
          const {action,key}=JSON.parse(body);
          const result=await native.downloads(account,action,key);
          res.setHeader('Content-Type','application/json');
          return res.end(JSON.stringify(result));
        }
        if(native?.pickVideo&&req.url==='/offline') {
          res.setHeader('Content-Type','application/json');
          return res.end(JSON.stringify(await native.pickVideo(vault.preferences)));
        }
        if(req.method==='POST'&&/^\/sub(find|save)\/[a-z]{2}:(?:\d+:)?\d+$/.test(req.url)){
          const result=await media.subtitleAction(req.url.slice(1).replace('/',':'));
          res.setHeader('Content-Type','application/json');
          return res.end(JSON.stringify(result));
        }
        if(native?.download&&req.url==='/download') {
          let body='';
          for await(const chunk of req) {
            if(body.length+chunk.length>512) return end(413);
            body+=chunk;
          }
          const {id,show}=JSON.parse(body);
          const result=await native.download(media,id,vault.preferences,account,show===true);
          res.setHeader('Content-Type','application/json');
          return res.end(JSON.stringify(result));
        }
        if(native&&req.url==='/player') {
          let body='';
          for await(const chunk of req) {
            if(body.length+chunk.length>4096)return end(413);
            body+=chunk;
          }
          const result=await native.command(JSON.parse(body),media,account,origin,vault.preferences);
          res.setHeader('Content-Type','application/json');
          return res.end(JSON.stringify(result));
        }
        if(req.url==='/stop') {await media.stop();return end(204);}
        if(native?.previousDevice&&req.url==='/previous-device'){
          const values=await native.previousDevice();
          res.setHeader('Content-Type','application/json');
          return res.end(JSON.stringify(values));
        }
        if(req.url==='/local-profiles'&&vault.saveLocalProfiles){
          let body='';
          for await(const chunk of req){
            if(body.length+chunk.length>2097152)return end(413);
            body+=chunk;
          }
          const data=JSON.parse(body);
          const result=data.op==='sync'&&link?await link.request(data):await require('./profile-host.cjs').profileRequest(vault,data);
          res.setHeader('Content-Type','application/json');
          return res.end(JSON.stringify(result));
        }
        if(req.url==='/preferences') {
          let body='';
          for await(const chunk of req) {
            if(body.length+chunk.length>32768) return end(413);
            body+=chunk;
          }
          const values=JSON.parse(body);
          if(!values||Array.isArray(values)||typeof values!=='object'||
            Object.values(values).some(v=>!['string','number','boolean'].includes(typeof v))) return end(400);
          const changed=(vault.preferences?.allowCasting===false)!==(values.allowCasting===false);
          if(values.externalPlayer!==vault.preferences.externalPlayer)external=null;
          vault.savePreferences(values);
          if(!values.discord)native?.stopPresence?.();
          if(changed)native?.receiver?.reset();
          return end(204);
        }
        if(/^\/media\/(seen|unseen|star|unstar|watch|unwatch|like|dislike|clear|[1-9]|10)\/[a-f0-9-]+$/i.test(req.url)) {
          const [,,op,id]=req.url.split('/');
          await media.change(op,id,vault);
          return end(204);
        }
        if(req.url==='/layout') {
          let body='';
          for await(const chunk of req) {
            if(body.length+chunk.length>65536) return end(413);
            body+=chunk;
          }
          const {order,hidden,libraryOrder=[],recent=[],watchlist=[],stars=[],artwork=[],seerrOrder=[],seerrHidden=[],homeSources=[]}=JSON.parse(body);
          const layout={order,hidden,libraryOrder,recent,watchlist,stars,artwork,seerrOrder,seerrHidden,homeSources};
          if(!Object.values(layout).every(a=>Array.isArray(a)&&a.every(t=>typeof t==='string'))) return end(400);
          if(JSON.stringify(account.layout?.homeSources)!==JSON.stringify(homeSources))homeMedia.clear();
          vault.saveLayout(layout);
          account=vault.active;
          return end(204);
        }
        if(/^\/sidebar\/[\d,]*$/.test(req.url)) {
          vault.saveSidebar(media.sidebar(req.url.slice(9).split(',').filter(Boolean)));
          account=vault.active;
          return end(204);
        }
        if(/^\/guidefind\/\d{1,3}$/.test(req.url)){
          const labels=await media.guideWindow(Number(req.url.split('/')[2]));
          res.setHeader('Content-Type','application/json');
          return res.end(JSON.stringify(labels));
        }
        if(req.url==='/recordings'||/^\/cancelrule\/[a-f0-9-]{36}$/.test(req.url)) {
          const owner=media,id=req.url.split('/')[2];
          const labels=await require('./dvr.cjs').recordings(account,id,()=>owner===media);
          if(labels[0]==='removed')owner.canceledRule(labels.pop());
          res.setHeader('Content-Type','application/json');
          return res.end(JSON.stringify(labels));
        }
        const cmd=/^\/(live|record|recordseries)\/(\d+)$/.exec(req.url);
        if(cmd) {
          const result=await media.broadcast(cmd[1],Number(cmd[2]));
          res.setHeader('Content-Type','application/json');
          return res.end(JSON.stringify(result));
        }
      }
      if(!handed&&req.method!=='GET') return end(403);
      if(req.url==='/shade.png'||req.url==='/felzy-mark.png') {
        res.setHeader('Content-Type','image/png');
        return res.end(fs.readFileSync(path.join(dir,req.url.slice(1))));
      }
      if(req.url==='/icon.ico') {
        res.setHeader('Content-Type','image/x-icon');
        return res.end(fs.readFileSync(path.join(__dirname,'icon.ico')));
      }
      if(req.url==='/account'||req.url==='/account.js') {
        const html=req.url==='/account';
        res.setHeader('Content-Type',html?'text/html; charset=utf-8':'text/javascript');
        return res.end(fs.readFileSync(html?path.join(__dirname,'account.html'):path.join(dir,'account.js')));
      }
      if(!account) {
        if(req.url!=='/jellyfin') return end(403);
        res.writeHead(303,{Location:'/account'});
        return res.end();
      }
      if(req.url.startsWith('/live/')) return await media.relay(req.url,res);
      if(req.url==='/portrait') {
        res.setHeader('Content-Type','application/json');
        return res.end(JSON.stringify({avatar:await vault.portrait().catch(()=>null),profileName:account.service==='Plex'?vault.profileName:account.label?.split(' · ')[1]}));
      }
      if(/^\/guide(?:\/\d{1,3})?$/.test(req.url)||req.url==='/explore'||req.url==='/favorites'||req.url==='/history'||req.url==='/playlists'||/^\/playlist\/\d+$/.test(req.url)||req.url==='/library'||req.url==='/libraries'||/^\/(series|recommended|collections|streams|section|children|search|details|metadata|lookup)\//.test(req.url)) {
        const owner=account;
        if(req.url==='/library'&&native?.idle?.())void media.replay(()=>vault.active===owner&&native.idle());
        const model=req.url==='/library'&&vault.homeKey?await browseHome(owner,media):await media.browse(req.url);
        if(owner!==account)return end(409);
        if(vault.visiting)model.homeVisit=true;
        if(model.libraries) {model.platformName=({win32:'Windows',linux:'Linux',darwin:'macOS'})[process.platform];model.servicesAvailable=!!native?.services;model.appVersion=appVersion;model.nativePlayer=!!native;if(native?.playbackDisplays)model.playbackDisplays=native.playbackDisplays();model.canCast=!!native?.cast;model.preferences=vault.preferences;}
        if(model.libraries) {
          if(vault.saveLocalProfiles)model.profileHost=true;
          model.providerTools=true;
          model.serverCount=vault.serverCount||1;
          model.layout=vault.active?.layout||account.layout;
          model.layoutScope=vault.homeKey?.(account)??require('crypto').createHash('sha256').update(JSON.stringify([account.service,account.device,account.userId,account.profileId,account.base])).digest('hex');
        }
        if(model.libraries) model.hidden=media.hidden(account.hidden);
        res.setHeader('Content-Type','application/json');
        return res.end(JSON.stringify(model));
      }
      const remote=/^\/(art|hero|logo|season|still)\/([a-f0-9]{64})\/([a-f0-9-]+)$/i.exec(req.url);
      const asset=remote?[null,remote[1],remote[3]]:handed?[null,'stream',external.id]:/^\/(stream|art|hero|logo|station|season|still|chapter)\/([a-f0-9-]+)$/i.exec(req.url);
      if(asset) {
        const client=remote?homeMedia.get(remote[2]):castRequest?castMedia:media;
        if(!client)return end(404);
        const response=await client.asset(asset[1],asset[2],req.headers.range,playback&&!handed?native.version:undefined);
        if(!response) return end(404);
        if(asset[1]!=='stream') {
          const art=response;
          const mime=art.headers.get('content-type')||'';
          if(!/^image\/(jpeg|png|webp)$/i.test(mime)) {await art.body.cancel();return end(415);}
          res.setHeader('Content-Type',mime);
          res.setHeader('Cache-Control','private, max-age=120');
          return await pipeline(Readable.fromWeb(art.body),res);
        }
        const stream=response;
        const mime=stream.headers.get('content-type')||'';
        if(!/^(video\/|audio\/|application\/octet-stream)/i.test(mime)) {
          await stream.body?.cancel();
          return end(415);
        }
        for(const header of ['content-type','content-range','accept-ranges','content-length']) {
          const value=stream.headers.get(header);
          if(value) res.setHeader(header,value);
        }
        res.writeHead(stream.status);
        if(req.method==='HEAD'){await stream.body?.cancel();return res.end();}
        return await pipeline(Readable.fromWeb(stream.body),res);
      }
      const file={'/jellyfin':'index.html','/app.js':'app.js'}[req.url];
      if(typeof file!=='string') return end(404);
      res.setHeader('Content-Type',file==='app.js'?'text/javascript':'text/html; charset=utf-8');
      res.end(fs.readFileSync(path.join(dir,file)));
    } catch(e) { if(res.headersSent) res.destroy(); else end(e.message==='Unauthorized'?401:502); }
  });
  await new Promise((resolve,reject)=>{
    server.once('error',reject);
    server.listen(0,'127.0.0.1',resolve);
  });
  if(native?.receive)native.receiver=native.receive('http://127.0.0.1:'+server.address().port);
  const close=async()=>{
    link?.close();
    native?.services?.close();
    const receiverStopped=native?.receiver?.close();
    native?.cast?.close();
    await native?.close();
    server.close();
    server.closeAllConnections();
    // Keep Electron alive through Bonjour withdrawal or the receiver's kill timeout.
    await Promise.all([media?.stop(),receiverStopped]);
  };
  return {port:server.address().port,close};
}

module.exports={serve};
