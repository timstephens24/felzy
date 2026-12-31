const assert=require('node:assert/strict');
const {accounts}=require('./accounts.cjs');
const accountPage=require('node:fs').readFileSync(require.resolve('./account.html'),'utf8');
const product=accountPage.match(/<title>(Felzy(?: Beta)?) · Accounts<\/title>/)?.[1];
assert.ok(product,'Expected the stable or Beta account title');
const {library}=require('./library.cjs');

async function test() {
  for(const service of ['Jellyfin','Emby','Plex']){
    const account={device:'test',userId:'abc',service,base:'https://fixture.invalid',token:'test'};
    const store=accounts({active:'test',list:[account]},()=>{});
    const root='tasks:'+service+'-'+(service==='Plex'?account.userId:account.device);
    const run=(index=root)=>store.run(new URLSearchParams({action:'tasks',index}));
    const original=global.fetch,writes=[];
    let admin=false,state='Idle',offline=false,reads=0;
    global.fetch=async(url,{method})=>{
      if(service==='Plex'){
        if(url===account.base+'/library')return admin?Response.json({MediaContainer:{Directory:[]}}):new Response(null,{status:403});
        if(url===account.base+'/butler')return Response.json({ButlerTasks:{ButlerTask:[
          {name:'BackupDatabase',title:'Backup'},{name:'AutomaticUpdates'},{name:'../bad'}]}});
        if(url===account.base+'/library/sections'){
          reads++;
          return Response.json({MediaContainer:{Directory:[{title:'Movies',key:'1'},{title:'Invalid',key:'../2'}]}});
        }
        writes.push(method+' '+url.slice(account.base.length));
        return new Response(null,{status:204});
      }
      if(url===account.base+'/Users/abc')return Response.json({Id:'abc',Policy:{IsAdministrator:admin}});
      if(url===account.base+'/ScheduledTasks'){
        reads++;
        if(offline)return new Response(null,{status:503});
        return Response.json([{Id:'task1',Name:'Scan',State:state},{Id:'../bad',Name:'Invalid'},
          {Id:'hidden',Name:'Private',IsHidden:true}]);
      }
      assert.equal(url,account.base+'/ScheduledTasks/Running/task1');
      writes.push(method);
      state=method==='POST'?'Running':'Idle';
      return new Response(null,{status:204});
    };
    try{
      await assert.rejects(run(root+'-other'));
      assert.equal((await run()).denied,true);
      assert.equal(reads,0);
      admin=true;
      const action=async verb=>{
        const {tasks}=await run();
        assert.equal(tasks.length,1);
        assert.equal(tasks[0].id,undefined);
        return root+':'+verb+':'+tasks[0].ticket;
      };
      const stale=await action(service==='Plex'?'scan':'start');
      admin=false;
      assert.equal((await run(stale)).denied,true);
      admin=true;
      await assert.rejects(run(stale));
      if(service==='Plex'){
        await assert.rejects(run(await action('start')));
        for(const verb of ['scan','analyze','metadata']){
          const command=await action(verb);
          assert.equal((await run(command)).submitted,true);
          await assert.rejects(run(command));
        }
        const butler='tasks:Butler-abc';
        const menu=await run(butler);
        assert.equal(menu.tasks.length,1);
        admin=false;
        assert.equal((await run(butler+':start:'+menu.tasks[0].ticket)).denied,true);
        admin=true;
        for(const verb of ['start','stop']){
          const item=(await run(butler)).tasks[0];
          assert.equal((await run(butler+':'+verb+':'+item.ticket)).submitted,true);
        }
        assert.deepEqual(writes,['GET /library/sections/1/refresh','GET /library/sections/1/analyze',
          'GET /library/sections/1/refresh?force=1','POST /butler/BackupDatabase','DELETE /butler/BackupDatabase']);
        continue;
      }
      const changed=await action('start');
      state='Running';
      await assert.rejects(run(changed));
      state='Idle';
      const start=await action('start');
      assert.equal((await run(start)).tasks[0].state,'Running');
      await assert.rejects(run(start));
      assert.equal((await run(await action('stop'))).tasks[0].state,'Idle');
      const unavailable=await action('start');
      offline=true;
      await assert.rejects(run(unavailable));
      assert.deepEqual(writes,['POST','DELETE']);
    }finally{global.fetch=original;}
  }
  console.log('PASS Plex library controls, scheduled task permissions, server binding, confirmations, state changes and outages');
  if(Number(process.versions.node.split('.')[0])>=22){
    const fs=require('node:fs'),path=require('node:path');
    const dir=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'felzy-settings-'));
    const file=path.join(dir,'plezy.db');
    try{
      const db=new (require('node:sqlite').DatabaseSync)(file);
      try{
        db.exec('CREATE TABLE device_setting(setting_key TEXT PRIMARY KEY,value_json TEXT)');
        const put=db.prepare('INSERT INTO device_setting VALUES (?,?)');
        for(const [key,value] of Object.entries({match_dynamic_range:true,enable_hdr:false,specials_ordering:'airDate',
          app_locale:'fr',subtitle_font_size:33,server_token:'fixture',auto_remove_watched_downloads:true,crash_reporting:true})){
          put.run(key,JSON.stringify(value));
        }
        put.run('music_volume','malformed');
      }finally{db.close();}
      const before=fs.readFileSync(file);
      assert.deepEqual(require('./accounts.cjs').previousDevice(file),{matchRange:true,hdr:false,specialsOrder:'Air date',appLocale:'fr',font:33});
      assert.deepEqual(fs.readFileSync(file),before);
    }finally{fs.rmSync(file,{force:true});fs.rmdirSync(dir);}
  }
  {
    let stored={device:'test',list:[{device:'one',service:'Emby',label:'First'},
      {device:'two',service:'Jellyfin',base:'https://media.invalid',token:'fixture',label:'Second'}],active:'one'};
    const restart=()=>accounts(structuredClone(stored),value=>{stored=structuredClone(value);});
    const run=(action,index)=>restart().run(new URLSearchParams({action,index}));
    await run('switch',1);
    assert.equal(restart().active.device,'two');
    const fetch=global.fetch;
    try{
      global.fetch=async()=>{throw Error('temporary outage');};
      await assert.rejects(run('profiles',0));
      assert.equal(restart().active.device,'two');
      await run('unlink',0);
      assert.equal(restart().active.device,'two');
      await run('remove',1);
      assert.equal(restart().active,undefined);
      assert.equal((await run('list',0)).choose,true);
    }finally{global.fetch=fetch;}
  }
  const {serverAddress}=require('./serverAddress');
  for(const [input,scheme,port,url] of [
    ['192.168.1.2','http','','http://192.168.1.2:5055'],
    ['192.168.1.2','https','','https://192.168.1.2'],
    ['media','http','','http://media:5055'],
    ['http://media/requests','https','','http://media/requests'],
    ['http://seerr.local:8080/requests/','https','','http://seerr.local:8080/requests'],
    ['media.example.org','http','','http://media.example.org'],
    ['media.example.org','https','444','https://media.example.org:444']
  ])assert.equal(serverAddress(input,scheme,port,'seerr').url,url);
  for(const bad of ['ftp://media','https://user:pass@host','http://host/?key=x','host:65536'])
    assert(serverAddress(bad,'http','','seerr').error);
  for(const [host,scheme,port,url] of [
    ['192.168.1.5','http','','http://192.168.1.5:8096'],
    ['192.168.1.5','https','','https://192.168.1.5:8920'],
    ['192.168.1.5','http','8181','http://192.168.1.5:8181'],
    ['media.local','http','','http://media.local'],
    ['media.example.org','https','','https://media.example.org'],
    ['http://media.local:8080/emby/','https','','http://media.local:8080/emby']
  ])assert.equal(serverAddress(host,scheme,port).url,url);
  for(const host of ['10.example.org','10.0.0.256','media.example.org','user@media.local','media.local:65536','media.local?key=x'])
    assert.ok(serverAddress(host,'http','').error);
  let state={device:'test',list:[]};
  const save=v=>{state=JSON.parse(JSON.stringify(v));};
  let limited=true;
  let vault=accounts(state,save);
  const run=(action,params={})=>vault.run(new URLSearchParams({action,...params}));
  const login=service=>run('login',{server:'https://media.invalid',service,username:'test',password:'form-only'});
  const json=data=>Response.json(data);
  const plex=items=>json({MediaContainer:{Metadata:items}});
  const original=global.fetch;
  const profile={autoSelectAudio:true,autoSelectSubtitle:1,defaultAudioLanguage:'en',privateData:'never forward'};
  const mutations=[];
  const tuned=[],timers=[];
  let permission=true,flags={},guideHours=4;
  const config={DisplayMissingEpisodes:false,Unrelated:22};
  let display={Id:'usersettings',CustomPrefs:{unrelated:'preserved'}};
  global.fetch=async(url,{headers,redirect,method,body})=>{
    assert.equal(redirect,'error');
    if(headers['X-Plex-Product']) assert.equal(headers['X-Plex-Product'],product);
    if(headers.Authorization?.startsWith('MediaBrowser')) assert.ok(headers.Authorization.includes('Client="'+encodeURIComponent(product)+'"'));
    const {hostname,pathname}=new URL(url);
    if(hostname==='clients.plex.tv'&&pathname==='/api/v2/user/profile') {
      assert.equal(headers['X-Plex-Token'],'link');
      if(method==='PUT') Object.assign(profile,Object.fromEntries(new URL(url).searchParams));
      return json({profile});
    }
    if(hostname==='clients.plex.tv'&&pathname==='/api/v2/home/users') return json({users:[{uuid:'a',title:'Parent',protected:true}]});
    if(hostname==='discover.provider.plex.tv'&&pathname.startsWith('/actions/')) {
      assert.equal(headers['X-Plex-Token'],'link');
      assert.equal(new URL(url).searchParams.get('ratingKey'),'abc');
      mutations.push(method+' '+pathname);
      return new Response(null,{status:204});
    }
    if(hostname==='discover.provider.plex.tv') return pathname==='/hubs/sections/home'?
      json({MediaContainer:{Hub:[{title:'Trending',key:'/trending'},{title:'Broken',key:'/broken'}]}}):
      pathname==='/broken'?new Response(null,{status:503}):pathname==='/trending'?
        plex([{title:'Outside',type:'show',guid:'plex://show/cloud',thumb:'https://example.invalid/no'}]):
        plex([{title:'Featured',type:'movie',guid:'plex://movie/catalog'}]);
    if(pathname==='/library/all'&&new URL(url).searchParams.get('type')!=='10')return plex([{title:'Local film',type:'movie',ratingKey:'789',guid:'plex://movie/catalog'},
      {title:'Outside',type:'show',ratingKey:'888',guid:'plex://show/cloud2'}]);
    if(hostname==='plex.tv') {
      if(pathname==='/api/v2/pins') return json({id:1,code:'TEST'});
      if(pathname==='/api/v2/pins/1'&&limited)return new Response(null,{status:429,headers:{'Retry-After':'12'}});
      if(pathname==='/api/v2/pins/1') return json({authToken:'link'});
      assert.equal(headers['X-Plex-Token'],'link');
      return json([{name:'Movies',clientIdentifier:'machine',provides:'server',accessToken:'server',
        connections:[{uri:'http://unsafe.invalid'},{uri:'https://plex.invalid'}]}]);
    }
    if(hostname==='plex.invalid') {
      assert.equal(headers['X-Plex-Token'],'server');
      if(['/:/scrobble','/:/unscrobble','/:/rate'].includes(pathname)) {
        assert.equal(method,'PUT');
        const params=new URL(url).searchParams;
        assert.equal(params.get('key'),'8');
        assert.equal(params.get('identifier'),'com.plexapp.plugins.library');
        if(pathname==='/:/rate') assert.equal(params.get('rating'),'9');
        return new Response(null,{status:204});
      }
      if(pathname==='/library/all'&&new URL(url).searchParams.get('type')==='10')
        return plex([{ratingKey:'90',type:'track',title:'Prelude'}]);
      if(pathname==='/library/metadata/90')return plex([{ratingKey:'90',type:'track',title:'Prelude',Media:[{Part:[{key:'/library/parts/90/song.flac'}]}]}]);
      if(pathname==='/library/metadata/7/subtitles'){
        const params=new URL(url).searchParams;
        assert.equal(params.get('language'),'fr');
        if(params.has('key')){
          assert.equal(params.get('key'),'opaque&provider');
          return json({});
        }
        return json({MediaContainer:{Stream:[{key:'opaque&provider',displayTitle:'French SRT',codec:'srt'}]}});
      }
      if(pathname==='/library/metadata/2/allLeaves')return plex([
        {ratingKey:'31',type:'episode',title:'Special',parentIndex:0,index:1},
        {ratingKey:'32',type:'episode',title:'Pilot',parentIndex:1,index:1}]);
      if(pathname==='/hubs/sections/1') return json({MediaContainer:{Hub:[{title:'Recommended',Metadata:[{ratingKey:'a',type:'show',title:'Server Pick',guid:'plex://show/abc'}]}]}});
      if(pathname==='/library/sections') return json({MediaContainer:{Directory:[{key:'1',type:'show',title:'Television'},{key:'8',type:'artist',title:'Albums'}]}});
      if(pathname==='/library/sections/8/all'){
        const params=new URL(url).searchParams;
        if(params.get('type')==='8')return plex([{type:'artist',title:'Ensemble',ratingKey:'93'}]);
        assert.equal(params.get('type'),'10');
        return plex(params.get('sort')==='addedAt:desc'?[{ratingKey:'91',type:'track',title:'Solo'}]:[]);
      }
      if(pathname==='/media/providers') return json({MediaContainer:{MediaProvider:[
        {identifier:'local:1',protocols:'livetv',Feature:[{type:'grid',key:'/local:1/grid'}]}]}});
      if(pathname==='/local:1/lineups/dvr/channels') return json({MediaContainer:{Channel:[{callSign:'ABC',thumb:'/private/station'}]}});
      if(pathname==='/local:1/grid') return plex([{title:'News',Media:[{channelCallSign:'ABC',beginsAt:1,endsAt:2},{channelCallSign:'XYZ',beginsAt:1,endsAt:2}]}]);
      if(pathname==='/library/sections/1/all') {
        const params=new URL(url).searchParams;
        if(params.get('sort')==='lastViewedAt:desc') {
          assert.equal(params.get('type'),'4');
          return plex([{ratingKey:'9',type:'episode',title:'No Date'},{ratingKey:'10',type:'episode',title:'Last Played',lastViewedAt:55}]);
        }
        if(params.has('title<')) {
          assert.equal(params.get('title<'),'Z');
          assert.equal(params.get('unwatched'),'1');
          assert.equal(params.get('sort'),'year:desc');
          return plex([{ratingKey:'8',type:'movie',title:'Zenith'}]);
        }
        assert.equal(new URL(url).searchParams.get('includeCollections'),'1');
        return plex([{ratingKey:'2',type:'show',title:'Series'},{ratingKey:'6',type:'collection',title:'Pair'}]);
      }
      if(pathname==='/library/sections/1/collections') return plex([{ratingKey:'6',type:'collection',title:'Pair'}]);
      if(pathname==='/library/collections/6/children') return plex([{ratingKey:'7',type:'movie',title:'First'}]);
      if(pathname==='/library/metadata/7') return plex([{ratingKey:'7',type:'movie',title:'First',
        Rating:[{image:'imdb',value:8.9}],Media:[{Part:[{Stream:[{streamType:1,DOVIProfile:7}]}]}]}]);
      if(pathname==='/library/metadata/2/extras') return plex([{ratingKey:'999',type:'clip',title:'Preview'}]);
      if(pathname==='/hubs/metadata/2/related') return json({MediaContainer:{Hub:[{Metadata:[
        {ratingKey:'2',type:'show',title:'Self'},{ratingKey:'5',type:'movie',title:'Wrong type'},
        {ratingKey:'88',type:'show',title:'Similar',leafCount:25,viewedLeafCount:5},
        {ratingKey:'89',type:'show',title:'Complete',leafCount:12,viewedLeafCount:12},
        {ratingKey:'90',type:'show',title:'Unknown'},{ratingKey:'88',type:'show',title:'Duplicate'}]}]}});
      if(pathname==='/library/metadata/2/children') return plex([{ratingKey:'3',type:'season',title:'Season 1',leafCount:1,viewedLeafCount:1},{ratingKey:'33',type:'season',title:'Season 2'}]);
      if(pathname==='/library/metadata/33/children') {
        const start=Number(new URL(url).searchParams.get('X-Plex-Container-Start'));
        const Metadata=Array.from({length:Math.min(100,241-start)},(_,i)=>({
          ratingKey:String(44+start+i),type:'episode',title:start+i?'Episode '+(start+i+1):'Return'
        }));
        return json({MediaContainer:{totalSize:241,Metadata}});
      }
      if(pathname==='/library/metadata/3/children') return plex([{ratingKey:'4',type:'episode',title:'Pilot'}]);
      if(pathname==='/library/metadata/4') return plex([{ratingKey:'4',type:'episode',title:'Pilot',grandparentRatingKey:'2',parentRatingKey:'3',
        Media:[{id:71,Part:[{key:'https://outside.invalid/path'}]},{id:72,width:3840,height:2160,bitrate:61000,Part:[{key:'/library/parts/72/file.mkv'}]}]}]);
      if(pathname==='/library/parts/72/file.mkv')return json({selected:72});
      if(pathname==='/library/search') return json({MediaContainer:{SearchResult:[{Metadata:{ratingKey:'5',title:'Feature',type:'movie'}}]}});
      throw Error('Unexpected Plex request');
    }
    assert.equal(hostname,'media.invalid');
    if(pathname==='/Users/AuthenticateByName') {
      assert.equal(method,'POST');
      return json({User:{Id:'abc',Name:'Viewer'},AccessToken:'saved'});
    }
    if(/^\/Users\/(a|abc)\/Items\/abc2$/.test(pathname)) return json({Id:'abc2',Type:'Movie',Name:'Member',
      ProviderIds:{Tmdb:'42'},Genres:['Family'],CommunityRating:7.448,People:[{Type:'Actor',Name:'Actor A'}],
      MediaSources:[{Id:'edition:1',MediaStreams:[{Type:'Video',Height:2160,Codec:'hevc'},
        {Type:'Audio',Index:2,DisplayTitle:'Atmos'},{Type:'Subtitle',Index:3,IsExternal:true,Language:'External'},
        {Type:'Subtitle',Index:5,Language:'English'}]},{Id:'alternate',MediaStreams:[{Type:'Audio',Language:'Other'}]}]});
    if(pathname.startsWith('/Sessions/Playing')||pathname.endsWith('/PlayedItems/abc2'))return json({});
    if(pathname==='/DisplayPreferences/usersettings'){
      assert.equal(new URL(url).searchParams.get('client'),'Felzy');
      if(method==='POST')display=JSON.parse(body);
      return json(display);
    }
    if(['/Users/abc','/Users/a'].includes(pathname)) return json({Id:pathname.split('/').pop(),Configuration:config,Policy:{EnableLiveTvManagement:permission}});
    if(pathname==='/Users/abc/Configuration') {
      assert.equal(method,'POST');
      const next=JSON.parse(body);
      assert.equal(next.Unrelated,22);
      Object.assign(config,next);
      return new Response(null,{status:204});
    }
    if(pathname==='/plugins/profiles/list') return json([{ProfileUserId:'a',ProfileName:'Child',RequiresPin:true}]);
    if(pathname==='/plugins/profiles/switch') return json({ActiveProfileToken:'saved',JellyfinUserId:'a'});
    assert.equal(headers['X-Emby-Token'],'saved');
    if(pathname.endsWith('/Views'))return json({Items:[
      {Id:'abc',Name:'Feature'},{Id:'abe-123',CollectionType:'music',Name:'Records'},{Id:'ddd',CollectionType:'livetv',Name:'Live TV'}]});
    if(pathname==='/Artists/AlbumArtists'){
      const query=new URL(url).searchParams;
      assert.equal(query.get('ParentId'),'abe-123');
      assert.equal(query.get('Limit'),'51');
      assert.equal(query.get('StartIndex'),'50');
      return json({Items:[{Id:'ace-123',Name:'Band',Type:'MusicArtist'}]});
    }
    if(pathname==='/LiveTv/Channels')return json({Items:[{Id:'ab12',Name:'ABC',Number:'7'}]});
    if(pathname==='/LiveTv/Programs/abc1')return json({Id:'abc1',IsSeries:true,EndDate:new Date(Date.now()+60000),...flags});
    if(pathname==='/LiveTv/Timers/Defaults'){
      assert.equal(new URL(url).searchParams.get('programId'),'abc1');
      return json({ProgramId:'abc1',PrePaddingSeconds:25});
    }
    if(['/LiveTv/Timers','/LiveTv/SeriesTimers'].includes(pathname)){
      assert.equal(method,'POST');
      assert.deepEqual(JSON.parse(body),{ProgramId:'abc1',PrePaddingSeconds:25});
      timers.push(pathname);
      return new Response(null,{status:204});
    }
    if(pathname==='/LiveTv/Programs'){
      const params=new URL(url).searchParams;
      const first=Date.parse(params.get('MinEndDate'));
      assert.equal(first%1800000,0);
      assert.equal(Date.parse(params.get('MaxStartDate'))-first,guideHours*3600000);
      return json({Items:[{ChannelId:'ab12',Id:'abc1',IsSeries:true,...flags,Name:'News',StartDate:new Date(first-1000).toISOString(),
        EndDate:new Date(first+3600000).toISOString()}]});
    }
    if(pathname==='/Items/ab12/PlaybackInfo'){
      assert.equal(JSON.parse(body).AutoOpenLiveStream,true);
      tuned.push('open');
      return json({PlaySessionId:'abc123',MediaSources:[{Id:'source',LiveStreamId:'tuner'}]});
    }
    if(pathname==='/Videos/ab12/master.m3u8'){
      assert.equal(new URL(url).searchParams.get('LiveStreamId'),'tuner');
      return new Response('#EXTM3U\nchunk.ts?api_key=private');
    }
    if(pathname==='/Videos/ActiveEncodings'||pathname==='/LiveStreams/Close'){
      tuned.push(pathname);
      return new Response(null,{status:204});
    }
    if(method==='POST'||method==='DELETE'){
      mutations.push(method+' '+pathname+new URL(url).search);
      return new Response(null,{status:204});
    }
    if(pathname==='/Items'&&new URL(url).searchParams.get('IncludeItemTypes')==='BoxSet')
      return json({Items:[{Id:'abc1',Type:'BoxSet',Name:'Box'}]});
    if(pathname.endsWith('/Items')&&new URL(url).searchParams.get('ParentId')==='abc1')
      return json({Items:[{Id:'abc2',Type:'Movie',Name:'Member'}]});
    if(pathname==='/Users/a/Suggestions') return json({Items:[
      {Id:'bbb',Type:'Movie',Name:'Wrong library'},{Id:'abc',Type:'Series',Name:'Feature'}]});
    if(pathname==='/Users/a/Items'&&new URL(url).searchParams.get('ParentId')==='ccc')
      return json({Items:[{Id:'120',IndexNumber:0,Type:'Season',Name:'Specials'},{Id:'123',IndexNumber:1,Type:'Season',SeriesName:'Fallback',Name:'Season 1'}]});
    if(pathname==='/Users/a/Items'&&new URL(url).searchParams.get('ParentId')==='120')return json({Items:[]});
    if(pathname==='/Users/a/Items'&&new URL(url).searchParams.get('ParentId')==='123')
      return json({Items:[{Id:'124',Type:'Episode',SeriesName:'Fallback',Name:'Pilot'}]});
    if(pathname==='/Users/a/Items'&&new URL(url).searchParams.has('ParentId'))
      return json({Items:[{Id:'ddd',Type:'Series',Name:'Watched',UserData:{Played:true}},
        {Id:'ccc',Type:'Series',Name:'Fallback',CommunityRating:9},{Id:'abc',Type:'Series',Name:'Feature'}]});
    return json({Items:[{Id:'abc',Type:'Movie',Name:'Feature'}]});
  };
  try {
    await assert.rejects(run('login',{service:'Emby',server:'http://example.invalid'}));
    await login('Emby');
    assert.equal(vault.serverCount,1);
    const embyLayout={artwork:['on','off','on','off'],order:['Movies'],hidden:[]};
    vault.saveLayout(embyLayout);
    assert.deepEqual((await run('profiles')).labels,[]);
    await login('Jellyfin');
    assert.equal(vault.serverCount,2);
    assert.equal(vault.serviceGroup(vault.active).length,2);
    assert.equal(vault.active.layout,undefined);
    const parentLayout={artwork:['off','off','on','off'],order:['Episodes','Shows'],hidden:['Shows']};
    vault.saveLayout(parentLayout);
    vault.saveSidebar(['library-1']);
    const preferences=index=>run('accountprefs',{index});
    assert.deepEqual((await preferences('accountprefs:DisplayMissingEpisodes:true')).labels,['DisplayMissingEpisodes=true','enableRewatchingInNextUp=false']);
    await preferences('accountprefs:enableRewatchingInNextUp:true');
    assert.deepEqual(display,{Id:'usersettings',CustomPrefs:{unrelated:'preserved',enableRewatchingInNextUp:'true'}});
    assert.equal(config.enableRewatchingInNextUp,undefined);
    assert.equal(config.DisplayMissingEpisodes,true);
    await assert.rejects(preferences('accountprefs:Unrelated:false'));
    assert.deepEqual((await run('profiles')).labels,['Child']);
    assert.deepEqual(await run('member',{index:0}),{pin:true});
    assert.deepEqual(await run('member',{index:0,pin:'1234'}),{ready:true});
    assert.equal(vault.active.userId,'a');
    assert.deepEqual(vault.serviceGroup(vault.active),[]);
    assert.deepEqual(vault.homeAccounts(),[vault.active]);
    assert.equal(vault.active.layout,undefined);
    assert.deepEqual(vault.active.layouts['user:abc'],parentLayout);
    assert.deepEqual(vault.active.hidden,[]);
    assert.deepEqual(vault.active.sidebars['user:abc'],['library-1']);
    vault.saveSidebar(['library-2']);
    const childLayout={artwork:['on','on','off','on'],order:['Shows','Episodes'],hidden:[]};
    vault.saveLayout(childLayout);
    assert.deepEqual(accounts(JSON.parse(JSON.stringify(state)),save).active.layout,childLayout);
    assert.equal(JSON.stringify(state).includes('form-only'),false);
    assert.equal((await run('link')).code,'TEST');
    assert.equal(vault.pendingLink,'https://www.plex.tv/link/?pin=TEST');
    assert.deepEqual(await run('poll'),{waiting:true,retryAfter:12000});
    limited=false;
    assert.equal((await run('poll')).waiting,true);
    await run('link');
    assert.deepEqual(await run('poll'),{servers:['Movies']});
    assert.equal(vault.pendingLink,null);
    await run('connect',{index:0});
    const prefs=await preferences('accountprefs:autoSelectAudio:0');
    assert.deepEqual(prefs.labels,['defaultAudioLanguage=en','autoSelectAudio=0','autoSelectSubtitle=0']);
    await assert.rejects(preferences('accountprefs:defaultAudioLanguage:en&unexpected=1'));
    vault.savePreferences({density:3});
    assert.equal(accounts(state,save).preferences.density,3);
    assert.deepEqual((await run('profiles')).labels,['Parent']);
    assert.deepEqual(await run('member',{index:0}),{pin:true});
    assert.deepEqual((await run('watchlist')).labels,['Featured']);
    const catalog=library(vault.active,vault);
    const explore=await catalog.browse('/explore');
    assert.equal(explore.view,'explore');
    assert.deepEqual(explore.rows.map(r=>r.title),['Watchlist','Trending']);
    assert.equal(explore.rows[0].items[0].action,'item:789');
    const unknown=explore.rows[1].items[0];
    assert.ok(unknown.action.startsWith('discover:'));
    assert.equal(await catalog.asset('stream',unknown.art),null);
    assert.equal(await catalog.asset('art',unknown.art),null);
    assert.ok(!JSON.stringify(explore).includes('example.invalid'));
    assert.deepEqual(await run('find',{index:0}),{term:'Featured'});
    vault=accounts(state,save);
    const media=library(vault.active);
    assert.equal((await media.castVideo('7')).title,'First');
    assert.deepEqual(await media.subtitleAction('subfind:fr:7'),['results','French SRT']);
    await assert.rejects(media.subtitleAction('subsave:es:0:7'));
    assert.deepEqual(await media.subtitleAction('subsave:fr:0:7'),['Saved']);
    await assert.rejects(media.subtitleAction('subsave:fr:0:7'));
    await assert.rejects(media.castVideo('../7'));
    assert.equal(vault.active.service,'Plex');
    const first=async path=>(await media.browse(path)).rows[0].items[0];
    assert.equal((await first('/libraries')).action,'section:1');
    assert.deepEqual((await media.browse('/libraries')).musicSections,['8']);
    assert.deepEqual(await media.recentMusic('8'),['91|Solo']);
    await assert.rejects(media.recentMusic('1'));
    assert.deepEqual((await media.musicPage('8:artists:0:0')).map(JSON.parse),[{type:'artist',title:'Ensemble',id:'93'}]);
    await assert.rejects(media.musicPage('1:artists:0:0'));
    const music=library(vault.active,vault);
    assert.deepEqual(await music.recentMusic(),['90|Prelude']);
    assert.equal((await music.song('90')).title,'Prelude');
    const playing=music.track('90');
    playing.sample({status:'playing',position:19});playing.finish();
    assert.equal((await music.song('90')).resume,19);
    await assert.rejects(music.song('7'));
    const showPrefs={use_global_hubs:false,download_include_specials:false};
    const sectioned=library(vault.active,{preferences:showPrefs});
    assert.equal((await sectioned.browse('/library')).rows[0].title,'Television · Recommended');
    await sectioned.browse('/section/1/0');
    assert.deepEqual((await sectioned.showDownloads('2')).map(v=>v.id),['32']);
    showPrefs.includeSpecials=true;
    showPrefs.specialsOrder='Specials last';
    assert.deepEqual((await sectioned.showDownloads('2')).map(v=>v.id),['32','31']);
    await assert.rejects(sectioned.showDownloads('999'));
    const section=await media.browse('/section/1/0');
    assert.equal(section.sectionKeys[section.libraryIndex],'1');
    assert.equal((await media.browse('/recommended/1')).libraryIndex,section.libraryIndex);
    assert.equal((await first('/section/1/0/1:3:Z')).title,'Zenith');
    assert.equal((await first('/recommended/1')).title,'Server Pick');
    for(const op of ['watch','unwatch']) await media.change(op,'a',vault);
    assert.deepEqual(mutations.splice(0),['PUT /actions/addToWatchlist','PUT /actions/removeFromWatchlist']);
    const online=global.fetch;
    try {
      global.fetch=async()=>{throw new TypeError('offline')};
      await assert.rejects(media.change('watch','a',vault));
      await assert.rejects(media.browse('/history'));
    } finally {global.fetch=online}
    await media.change('seen','8');
    await media.change('unseen','8');
    await media.change('9','8');
    await assert.rejects(media.change('11','8'));
    await assert.rejects(media.change('seen','999999'));
    assert.equal((await first('/history')).title,'Last Played');
    assert.equal((await media.browse('/search/First%20Film')).searchTerm,'First Film');
    const {guide}=await media.browse('/guide');
    assert.equal(guide[0].station,'0');
    assert.equal(guide[1].station,undefined);
    assert.ok(!JSON.stringify(guide).includes('/private/station'));
    assert.deepEqual(guide.map(p=>p.title),['ABC · News','XYZ · News']);
    await assert.rejects(media.browse('/section/1/0/1:3:Z&extra=1'));
    assert.deepEqual(section.rows[0].items.map(item=>item.kind),['show','collection']);
    assert.equal((await first('/collections/1')).kind,'collection');
    assert.equal((await first('/children/6/0')).title,'First');
    assert.equal((await first('/lookup/7')).title,'First');
    await assert.rejects(media.browse('/lookup/../7'));
    const {full}=await media.browse('/metadata/7');
    assert.equal(full.ratings.imdb,8.9);
    assert.equal(full.profile,7);
    assert.equal((await first('/children/2/0')).kind,'season');
    assert.equal((await first('/children/3/0')).kind,'episode');
    assert.equal((await media.browse('/series/2/start')).seasonIndex,1);
    assert.equal((await media.browse('/series/2/first')).seasonIndex,0);
    assert.equal((await media.browse('/series/4/show')).seasonIndex,1);
    assert.equal((await media.browse('/series/4/season')).seasonIndex,0);
    const episodes=await media.browse('/series/2/0');
    assert.equal(episodes.rows[1].title,'Trailers & Extras');
    assert.equal(episodes.rows[1].items[0].title,'Preview');
    assert.equal(episodes.rows[2].title,'Related Shows');
    assert.deepEqual(episodes.rows[2].items.map(v=>v.title),['Similar','Complete','Unknown']);
    assert.deepEqual(episodes.rows[2].items.map(v=>[v.unwatchedCount,v.watched]),[[20,false],[0,true],[undefined,false]]);
    assert.deepEqual(episodes.seasons,['Season 1','Season 2']);
    assert.equal(episodes.rows[0].items[0].title,'Pilot');
    assert.equal((await first('/series/2/1')).title,'Return');
    assert.equal((await media.browse('/series/2/1')).rows[0].items.length,241);
    await assert.rejects(media.browse('/series/2/abc'));
    assert.equal(await media.asset('stream','4'),null);
    assert.equal((await media.browse('/metadata/4')).full.versions[1].id,'72');
    assert.equal(await media.asset('stream','4',undefined,'73'),null);
    assert.equal((await (await media.asset('stream','4',undefined,'72')).json()).selected,72);
    assert.equal((await first('/search/Feature')).kind,'movie');
    for(const [index,name] of [[1,'Jellyfin'],[2,'Emby']]) {
      await run('switch',{index});
      assert.deepEqual(vault.active.layout,index===1?childLayout:embyLayout);
      const history=[];
      const server=library(vault.active,null,{history:async(account,lookup)=>{
        assert.equal(account,vault.active);
        history.push(lookup());
      }});
      await assert.rejects(server.browse('/explore'));
      assert.equal((await library(vault.active).castVideo('abc2')).art,'abc2');
      await assert.rejects(server.castVideo('../abc2'));
      const result=await server.browse('/library');
      assert.equal(result.hasLiveTV,true);
      assert.deepEqual(result.libraries,['Feature','Records']);
      assert.deepEqual(result.musicSections,['abe-123']);
      const artists=await server.musicPage('abe-123:artists~ParentId=abe-123&SortBy=SortName:0:50');
      assert.equal(JSON.parse(artists[0]).musicArt,'ace-123');
      await assert.rejects(server.musicPage('abc:artists~ParentId=abc:0:50'));
      await assert.rejects(server.musicPage('abe-123:items~../invalid:0:0'));
      const {guide}=await server.browse('/guide/0');
      assert.equal(guide[0].title,'ABC · News');
      guideHours=12;
      const search=await server.guideWindow(0);
      guideHours=4;
      assert.equal(search[0],'guide');
      assert.equal(JSON.parse(search[1]).title,guide[0].title);
      assert.ok(!search[1].includes('abc1'));
      await assert.rejects(server.guideWindow(337));
      assert.equal(guide[0].start%1800,1799);
      assert.equal(guide[0].channel,undefined);
      assert.equal(guide[0].guid,undefined);
      assert.equal(guide[0].record,true);
      assert.equal(guide[0].recordSeries,true);
      permission=false;
      await assert.rejects(server.broadcast('record',0));
      const denied=(await server.browse('/guide/0')).guide[0];
      assert.equal(denied.record,false);
      assert.equal(denied.recordSeries,false);
      assert.equal(denied.watch,true);
      permission=true;
      for(const [state,once,series] of [[{TimerId:'t'},false,true],[{SeriesTimerId:'s'},true,false],
          [{IsSeries:false},true,false],[{Id:null},false,false],[{},true,true]]){
        flags=state;
        const entry=(await server.browse('/guide/0')).guide[0];
        assert.deepEqual([entry.record,entry.recordSeries],[once,series]);
      }
      for(const action of ['record','recordseries']){
        assert.deepEqual(await server.broadcast(action,0),{scheduled:true});
        await assert.rejects(server.broadcast(action,0));
      }
      assert.deepEqual(timers.splice(0),['/LiveTv/Timers','/LiveTv/SeriesTimers']);
      const {stream}=await server.broadcast('live',0);
      assert.match(stream,/^\/live\/[a-f0-9-]+\/0$/);
      let playlist;
      await server.relay(stream,{setHeader(){},end(v){playlist=v;}});
      assert.equal(playlist,'#EXTM3U\n'+stream.slice(0,-1)+'1');
      await server.stop();
      assert.deepEqual(tuned.splice(0),['open','/Videos/ActiveEncodings','/LiveStreams/Close']);
      const collections=await server.browse('/collections/abc');
      assert.equal(collections.rows[0].items[0].kind,'collection');
      assert.equal(collections.sectionKeys[collections.libraryIndex],'abc');
      assert.equal((await server.browse('/children/abc1/0')).rows[0].items[0].title,'Member');
      const detail=(await server.browse('/metadata/abc2')).full;
      assert.deepEqual(detail.genres,['Family']);
      assert.deepEqual(detail.facets.actors,['Actor A']);
      assert.equal(detail.ratings.community,7.448);
      const partial=server.track('abc2',false);
      partial.sample({status:'playing',position:4,duration:100});
      partial.finish();
      assert.deepEqual((await Promise.all(history.splice(0))).map(e=>[e.playback,e.percent,e.watched]),[['START',4,false],['STOP',4,false]]);
      const complete=server.track('abc2',false);
      complete.sample({status:'playing',position:99,duration:100});
      complete.sample({status:'ended'});
      complete.finish();
      await server.change('unseen','abc2');
      assert.deepEqual((await Promise.all(history)).map(e=>[e.watched,e.providers.Tmdb]),[[false,'42'],[true,'42'],[false,'42']]);
      assert.equal(detail.resolution,'2160');
      assert.equal(detail.codec,'hevc');
      assert.deepEqual(detail.audioTracks,['Atmos']);
      assert.deepEqual(detail.subtitleTracks,['English']);
      assert.deepEqual(await server.browse('/metadata/unlisted'),{});
      if(name==='Jellyfin') {
        assert.deepEqual((await server.browse('/recommended/abc')).rows[0].items.map(v=>v.title),['Feature','Fallback']);
        const episodeList=await server.browse('/series/ccc/start');
        assert.deepEqual(episodeList.seasons,['Specials','Season 1']);
        assert.equal(episodeList.seasonIndex,1);
        assert.equal((await server.browse('/series/ccc/0')).rows.length,0);
        assert.equal(episodeList.rows[0].items[0].kind,'episode');
      }
      for(const path of ['/recommended/abc','/history','/favorites'])
        assert.equal((await server.browse(path)).rows[0].items[0].title,'Feature');
      for(const op of ['star','unstar','like','dislike','clear']) await server.change(op,'abc');
      const root='/Users/'+(name==='Jellyfin'?'a':'abc');
      assert.deepEqual(mutations.splice(0),['POST '+root+'/FavoriteItems/abc','DELETE '+root+'/FavoriteItems/abc',
        'POST '+root+'/Items/abc/Rating?Likes=true','POST '+root+'/Items/abc/Rating?Likes=false','DELETE '+root+'/Items/abc/Rating']);
      await assert.rejects(server.change('watch','abc'));
      assert.equal(result.name,name);
      assert.equal(result.rows[0].items[0].title,'Feature');
    }
    await run('remove',{index:2});
    await run('unlink');
    assert.equal(state.list.length,1);
    assert.equal(state.plex,null);
    console.log('PASS Plex link, protected server selection, hierarchy, search, account restore, switch and removal');
  } finally {global.fetch=original;}
}
async function castControls(){
  const {PassThrough}=require('node:stream');
  const cp=require('node:child_process'),original=cp.spawn;
  const proc=new (require('node:events').EventEmitter)();
  proc.stdout=new PassThrough();
  proc.stdin=new PassThrough();
  proc.kill=()=>proc.stdout.end();
  const sent=[];
  proc.stdin.on('data',chunk=>{
    if(!chunk.toString().startsWith('{'))return;
    const {action}=JSON.parse(chunk);
    sent.push(action);
    if(action==='open')proc.stdout.write(JSON.stringify({event:'cast',target:'tv',name:'TV',connected:true})+'\n');
  });
  const account={service:'Plex',userId:'viewer'};
  let count=0;
  cp.spawn=()=>proc;
  try{
    const cast=require('./cast.cjs').sender(async(title,buttons,transport)=>{
      if(title.startsWith('Share'))return 1;
      if(!transport)return 0;
      if(++count===1)return 1;
      transport(2);transport(2);transport(3);
      return 0;
    },()=>account);
    await cast.open(account,{art:'7'});
    cast.close();
    assert.deepEqual(sent,['open','play','pause','pause','stop']);
    assert.equal(count,2);
    console.log('PASS persistent cast controls and single command delivery');
  }finally{cp.spawn=original;}
}
async function connections(){
  const original=global.fetch;
  let state={list:[],device:'test'};
  const vault=accounts(state,next=>state=next);
  const run=(action,params={})=>vault.run(new URLSearchParams({action,...params}));
  let mismatch=true;
  try{
    global.fetch=async(url,{headers,redirect,body})=>{
      assert.equal(redirect,'error');
      const {hostname,pathname}=new URL(url);
      if(hostname!=='192.168.1.42'&&!pathname.startsWith('/QuickConnect/')&&pathname!=='/Users/AuthenticateWithQuickConnect')
        assert.equal(new URL(url).protocol,'https:');
      if(hostname==='connect.emby.media'){
        if(pathname==='/service/user/authenticate'){
          assert.match(headers['Content-Type'],/^application\/x-www-form-urlencoded/);
          assert.equal(new URLSearchParams(body).get('rawpw'),'sample+&=');
          return Response.json({AccessToken:'cloud',User:{Id:'u'}});
        }
        assert.equal(headers['X-Connect-UserToken'],'cloud');
        return Response.json([{Name:'Living Room',SystemId:'server',AccessKey:'grant',Url:'https://media.example.org',LocalAddress:'http://192.168.1.42:8096'},
          {SystemId:'remote',AccessKey:'grant',Url:'http://media.example.org',LocalAddress:'http://203.0.113.1:8096'}]);
      }
      assert.equal(headers['X-Connect-UserToken'],undefined);
      if(pathname==='/System/Info/Public')return Response.json({Id:mismatch?'wrong':'server'});
      if(pathname==='/Connect/Exchange'){
        assert.equal(headers['X-Emby-Token'],'grant');
        return Response.json({LocalUserId:'member',AccessToken:'session'});
      }
      if(pathname==='/Users/member')return Response.json({Name:'reader'});
      if(pathname==='/QuickConnect/Initiate')return Response.json({Code:'123456',Secret:'private'});
      if(pathname==='/QuickConnect/Connect')return Response.json({Authenticated:true});
      if(pathname==='/Users/AuthenticateWithQuickConnect')return Response.json({AccessToken:'local',User:{Id:'a',Name:'reader'}});
      if(pathname==='/Sessions/Logout')return Response.json({});
      throw Error('Unexpected request');
    };
    const startQuick=()=>run('quick',{server:'http://media.local:8096'});
    const normalFetch=global.fetch;
    for(const pause of ['/QuickConnect/Connect','/Users/AuthenticateWithQuickConnect']){
      const {attempt}=await startQuick();
      let entered,release;
      const reached=new Promise(resolve=>entered=resolve);
      const wait=new Promise(resolve=>release=resolve);
      global.fetch=async(url,options)=>{
        if(new URL(url).pathname===pause){
          entered(options.signal);
          await wait; // A response may arrive even after abort.
        }
        return normalFetch(url,options);
      };
      const poll=run('quickPoll',{attempt});
      const signal=await Promise.race([reached,poll.then(()=>{throw Error("Expected Quick Connect request");})]);
      vault.cancelQuick(attempt);
      assert(signal.aborted);
      release();
      await assert.rejects(poll);
      assert.equal(state.list.length,0);
      await assert.rejects(run('quickPoll',{attempt}));
      global.fetch=normalFetch;
    }
    const {quick,attempt}=await startQuick();
    assert.equal(quick,'123456');
    vault.cancelQuick('stale');
    await run('quickPoll',{attempt});
    const list=await run('embyLogin',{username:'reader',password:'sample+&='});
    assert.deepEqual(list.emby,['Living Room · https://media.example.org','Living Room · http://192.168.1.42:8096']);
    await assert.rejects(run('embySelect',{index:1}));
    await assert.rejects(run('embySelect',{index:0}));
    mismatch=false;
    await run('embySelect',{index:1});
    assert.equal(state.list.length,2);
    assert(!/private|grant|cloud|sample/.test(JSON.stringify(state)));
    await run('servers');
    await run('forgetserver',{index:0});
    assert.equal(vault.active,undefined);
    const remaining=await run('list');
    assert.equal(remaining.choose,true);
    assert.equal(remaining.list.length,1);
    await run('switch',{index:0});
    assert.equal(vault.active.service,'Jellyfin');
    await run('signoutall');
    assert.equal(state.list.length,0);
    assert(!((await run('list')).choose));
    console.log('PASS Quick Connect, Emby Connect, server identity and scoped sign-out');
  }finally{global.fetch=original;}
}
test().then(connections).then(castControls).catch(e=>{console.error(e);process.exitCode=1;});
