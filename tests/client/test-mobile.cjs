// Exercise the same React components used by the touch hosts, without a device account.
const {chromium}=require('playwright-core');
const assert=require('node:assert/strict');
const {preferencesFor}=require('./preferences');
for(const platform of ['android','ios']){
 assert.equal(preferencesFor({},platform,true).episodePoster,'Season');
 assert.equal(preferencesFor({episodePoster:'Series'},platform,true).episodePoster,'Series');
 assert.equal(preferencesFor({},platform,false).episodePoster,'Series');
}
const source=`
import React from 'react';
import {createRoot} from 'react-dom/client';
import Home from './Home';
import Overlay from './PlayerOverlay';
import PlexAccess from './PlexAccess';
const root=createRoot(document.getElementById('root'));
const input={current:null},memory={current:new Map()};
const issue=(...v)=>window.commands.push(v);
window.commands=[];
window.screenFor=(view,service='Plex',guide,localCopies={entries:[]},libraryIndex)=>{
 const row={title:'Arrival',kind:'movie',summary:'A visitor arrives.',art:0,action:'item:0',runtime:2400,resumable:true,progress:0,
   audioTracks:['English'],subtitleTracks:['French']};
 const model={name:service,serviceView:{hasSeerr:service==='Plex'},hasLiveTV:service==='Emby',canCast:true,view:libraryIndex==null?'home':'collection',libraryIndex,profileName:'Reader',libraries:['Movies','Series'],
   scope:service,guide,localCopies,rows:[{title:'Featured',items:[row]}]};
 const shared={mobile:true,key:(view==='seeking'?'player':view)+service+libraryIndex,input,memory};
 root.render(view==='home'?<Home {...shared} model={model} dispatch={issue} Art={({station,item})=>station?<span data-testid="channel-logo">{item.art}</span>:null}/>:
   view==='busy'?<PlexAccess {...shared} model={{kind:'busy',title:'Checking server…'}} cancel={()=>issue('cancel')}/>:
   view==='quick'?<PlexAccess {...shared} model={{kind:'choices',title:'Jellyfin Quick Connect',code:'482135',items:['Cancel']}}
     pick={()=>issue('cancel')} cancel={()=>issue('cancel')}/>:
   view==='loginError'?<PlexAccess {...shared} mobile={false} model={{kind:'loginError'}} pick={i=>issue('retry',i)} cancel={()=>issue('cancel')}/>:
   view==='retryForm'?<PlexAccess {...shared} mobile={false} model={{kind:'credentials',title:service,items:['http://media.local:8097','viewer']}}/>:
   view==='tvForm'?<PlexAccess {...shared} mobile={false} model={{kind:'credentials',title:service}}/>:
   view==='seerr'?<PlexAccess {...shared} model={{kind:'credentials',service:'seerr',title:'Seerr'}}
     cancel={()=>issue('cancel')} signIn={url=>issue('seerr',url)}/>:
   view==='form'?<PlexAccess {...shared} model={{kind:'credentials',title:service}}
     cancel={()=>issue('cancel')} signIn={(url,user,pw)=>issue('signIn',url,user,pw.length)}/>:
   <Overlay {...shared} command={issue} pip={()=>issue('pip')} listen={()=>issue('listen')}
    state={{title:'Arrival',playerLogo:require('./generated/felzy-mark.png'),details:['Format · HEVC'],provider:'Plex',dropSummary:'0 startup / 2 ongoing',diagnostics:{'decoder-frame-drop-count':0,width:3840,height:2160,'current-vo':'AVPlayer','audio-codec-name':'aac'},paused:view!=='seeking'&&view!=='playing',live:view==='startingLive',ready:view!=='startingLive'&&view!=='seeking',controlsReady:view==='seeking',position:200,duration:1800,preferences:{seek:10},
    audio:[],subs:[],chapters:[{title:'Opening',time:0},{title:'Finale',time:900}]}}/>);
};
window.explorePage=()=>{
 const local={title:'Local Film',kind:'movie',art:0,mediaId:'17',action:'item:0',summary:'Featured locally'};
 const cloud={title:'Discover Film',kind:'movie',art:1,action:'discover:1'};
 const model={name:'Plex',serviceView:{hasSeerr:true},scope:'discover',view:'explore',libraries:[],
   rows:[{title:'Watchlist',items:[local]},{title:'Trending',items:[cloud]}]};
 root.render(<Home key="explore" mobile model={model} input={input} memory={memory} dispatch={issue}
   Art={({hero})=>hero?<span data-testid="explore-art"/>:null}/>);
};
window.homeKey=key=>input.current(key);
window.multiHome=(platform,profile,mobile=true,many=false)=>{
 const item={title:'Other Film',art:platform==='android'?1000000:'snapshot:0',routeId:0,mediaId:'1',kind:'movie'};
 const model={name:'Plex',scope:platform,version:7,view:'home',libraries:[],rows:[],profileName:profile,
   layoutScope:'same-display-name',homeProfile:platform+profile,homeOwner:platform+(many?'Large':'Parent'),layout:{homeSources:['all','include:b']},
   homeServers:[{label:'Emby · User · Zeus',serverName:'Zeus',hasLiveTV:true,ticket:'snapshot',key:'b',sectionKeys:['a'],libraries:['Kids'],
     rows:[{title:'Recently Added',items:many?Array.from({length:51},(_,i)=>({...item,mediaId:String(i),routeId:i,title:'Film '+i})): [item]}]}]};
 root.render(<Home key={platform+profile+mobile} mobile={mobile} model={model} dispatch={issue} input={input} memory={memory}
   Art={({item})=><span data-testid="remote-art">{String(item.art)}</span>}/>);
};
window.dvrHome=(name,restricted,remote=false)=>{
 const scope='dvr'+name+restricted+remote;
 const guide=[{title:'Station · News',start:Date.now()/1000-60,end:Date.now()/1000+120}];
 let serial=0;
 function dispatch(kind){
   issue(kind);
   if(kind==='back')return;
   if(kind==='guide:0')return draw(guide);
   const labels=kind.startsWith('cancelrule:')?[]:restricted?['denied']:['rules',
     JSON.stringify({type:'air',ticket:'one',name:'Pilot',status:'Scheduled'}),
     JSON.stringify({type:'series',ticket:'show',name:'Film'})];
   draw(guide,{kind,labels,serial:scope+ ++serial});
 }
 function draw(list,directory){
   const model={name,scope,profileName:'Reader',hasLiveTV:true,view:'home',libraries:[],rows:[],guide:list,directory,homeVisit:remote,homeGuide:remote?scope:null};
   root.render(<Home key={scope} mobile model={model} input={input} memory={memory} dispatch={dispatch} Art={()=>null}/>);
 }
 draw();
};
window.adminHome=(platform,restricted)=>{
 const model={name:'Emby',scope:'admin'+platform+restricted,view:'home',profileName:'Reader',libraries:[],rows:[]};
 const servers={labels:['Emby · Test'],keys:['Emby'],active:0};
 if(platform==='android')Object.assign(model,{serverLabels:servers.labels,serverKeys:servers.keys,currentServerKey:'Emby'});
 let serial=0;
 function dispatch(kind){
   issue(kind);
   const result=kind==='servers'?servers:restricted?{denied:true}:
     {server:'Test',tasks:[{name:'Scan',ticket:'test',state:'Running',progress:23}]};
   draw({kind,serial:model.scope+ ++serial,...result});
 }
 function draw(directory){
   root.render(<Home key={model.scope} mobile model={{...model,directory}} input={input}
     memory={memory} dispatch={dispatch} Art={()=>null}/>);
 }
 draw();
};
window.mixedShelf=()=>{
 const items=['show','season','episode'].map((kind,i)=>({kind,title:'Sample '+kind,art:i,action:'item:'+i}));
 const model={name:'Plex',scope:'mixed',view:'home',libraries:[],rows:[{title:'Recently Added TV Shows',items}]};
 root.render(<Home key="mixed" mobile model={model} dispatch={issue} input={input}
   memory={{current:new Map()}} Art={()=>null}/>);
};
window.episodes=showStart=>{
 const items=Array.from({length:30},(_,i)=>({title:'Series',caption:'Episode '+(i+1),kind:'episode',
   art:i,action:'item:'+i,mediaId:String(i),watched:i<15}));
 const model={name:'Plex',scope:'episodes',view:'collection',libraries:[],children:true,seasons:['Season 1'],
   preferences:{showStart,spoilers:false},seriesTitle:'Series',rows:[{title:'Season 1',items}]};
 root.render(<Home key={showStart} mobile model={model} dispatch={issue} input={input}
   memory={{current:new Map()}} Art={()=>null}/>);
};
window.screenFor('home');`;
(async()=>{
 const js=require('esbuild').buildSync({stdin:{contents:source,resolveDir:__dirname,loader:'jsx'},bundle:true,write:false,
   loader:{'.js':'jsx','.png':'dataurl'},nodePaths:require.resolve.paths('react'),alias:{'react-native':'react-native-web'},
   define:{global:'globalThis','process.env.NODE_ENV':'"production"'}}).outputFiles[0].text;
 const browser=await chromium.launch({executablePath:process.argv[2]});
 try{
   for(const viewport of [{width:390,height:844},{width:1024,height:600},{width:1024,height:768},{width:844,height:390}]){
     const page=await browser.newPage({viewport,hasTouch:true});
     const errors=[];
     page.on('pageerror',e=>errors.push(e.message));
     page.setDefaultTimeout(4000);
     await page.setContent('<style>body{margin:0}#root{height:100vh;display:flex;flex-direction:column}</style><div id="root"></div>');
     await page.addScriptTag({content:js});
     const button=name=>page.getByRole('button',{name,exact:true}).first();
     const tap=name=>button(name).tap();
     await button('Explore').waitFor();
     await button('Libraries').waitFor();
     for(const platform of ['android','apple']){
       await page.evaluate(p=>window.multiHome(p,'Parent'),platform);
       await button('Other Film').waitFor();
       assert.equal(await page.getByTestId('remote-art').first().textContent(),platform==='android'?'1000000':'snapshot:0');
       await tap('Other Film');
       assert.equal(await page.evaluate(()=>window.commands.at(-1)[0]),'visit:snapshot:lookup:0');
       assert.equal(await button('Kids').count(),0);
       await tap('Servers');
       await tap('Zeus');
       await tap('Live TV');
       assert.equal(await page.evaluate(()=>window.commands.at(-1)[0]),'visit:snapshot:guide:0');
       await tap('Servers');
       await tap('Zeus');
       await tap('Kids');
       assert.equal(await page.evaluate(()=>window.commands.at(-1)[0]),'visit:snapshot:section:a');
       await page.evaluate(p=>window.multiHome(p,'Child'),platform);
       await button('Child').waitFor();
       assert.equal(await button('Other Film').count(),0);
       if(viewport.width===1024&&viewport.height===600){
         await page.evaluate(p=>{window.commands=[];window.multiHome(p,'Parent',false);},platform);
         await button('Open Other Film').waitFor();
         await page.evaluate(()=>window.homeKey('select'));
         assert.equal(await page.evaluate(()=>window.commands.at(-1)[0]),'visit:snapshot:lookup:0');
         for(const key of ['left','down','right','select']){
           await page.evaluate(k=>window.homeKey(k),key);
           await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
         }
         assert.equal(await page.evaluate(()=>window.commands.at(-1)[0]),'visit:snapshot:section:a');
         await page.evaluate(p=>window.multiHome(p,'Large',false,true),platform);
         await button('Open Film 0').waitFor();
         for(let i=0;i<40;i++)await page.evaluate(()=>window.homeKey('right'));
         await button('More').waitFor();
         await page.evaluate(()=>window.homeKey('select'));
         await page.getByTestId('home-libraries').waitFor();
         await page.evaluate(()=>window.homeKey('back'));
         await page.getByTestId('home-home').waitFor();
       }
     }
     for(const [name,restricted] of [['Jellyfin',false],['Emby',true]]){
       // The previous provider also has a Scheduled button behind its dialog.
       // Wait for the new guide request before sending Back to its input handler.
       const start=await page.evaluate(([n,r])=>{
         const index=window.commands.length;
         window.dvrHome(n,r,true);
         return index;
       },[name,restricted]);
       await page.waitForFunction(i=>window.commands.slice(i).some(([kind])=>kind==='guide:0'),start);
       await button('Scheduled').waitFor();
       await page.evaluate(()=>window.homeKey('back'));
       assert.equal(await page.evaluate(()=>commands.at(-1)[0]),'back');
       await page.evaluate(([n,r])=>window.dvrHome(n,r),[name,restricted]);
       await tap('Live TV');
       await tap('Scheduled');
       if(restricted){
         await page.getByText('Recording management is unavailable for this account.',{exact:true}).waitFor();
         assert.equal(await button('Cancel This Airing').count(),0);
       }else{
         await tap('Series · Film');
         await tap('Keep Recording');
         assert.equal(await page.evaluate(()=>commands.at(-1)[0]),'recordings');
         await tap('Scheduled · Pilot');
         await tap('Cancel This Airing');
         await page.getByText('Cancellation not confirmed',{exact:true}).waitFor();
         await tap('Refresh Schedule');
         await button('Scheduled · Pilot').waitFor();
         assert.equal(await page.evaluate(()=>commands.filter(([v])=>v==='cancelrule:one').length),1);
       }
     }
     for(const platform of ['ios','android'])for(const restricted of [true,false]){
       await page.evaluate(([p,r])=>window.adminHome(p,r),[platform,restricted]);
       await tap('Reader');
       await tap('Manage Servers');
       await tap('Emby · Test');
       await tap('Scheduled Tasks');
       if(restricted){
         await page.getByText('Server administrator access required.',{exact:true}).waitFor();
         assert.equal(await button('Stop').count(),0);
       } else {
         await tap('Scan · Running 23%');
         await tap('Stop');
         assert.equal(await page.evaluate(()=>window.commands.at(-1)[0]),'tasks:Emby:stop:test');
       }
     }
     await page.evaluate(()=>{window.commands=[];window.screenFor('home');});
     await button('Explore').waitFor();
     const progress=page.getByTestId('poster-progress').first();
     assert.equal((await progress.boundingBox()).height,4);
     assert.equal((await progress.locator('div').first().boundingBox()).width,4);
     assert.equal(await button('Movies').count(),0);
     await tap('Libraries');
     assert.equal(await button('Movies').evaluate(el=>getComputedStyle(el).backgroundColor),'rgba(0, 0, 0, 0)');
     await button('Dismiss').tap({position:{x:100,y:20}});
     await page.evaluate(()=>window.screenFor('home','Plex',undefined,undefined,1));
     await tap('Libraries');
     assert.equal(await button('Series').evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(255, 255, 255)');
     assert.ok((await button('Series').boundingBox()).y<(await button('Movies').boundingBox()).y);
     await tap('Movies');
     assert.equal(await page.evaluate(()=>window.commands.at(-1)[0]),'library:0');
     await page.evaluate(()=>window.screenFor('home'));
     await tap('Libraries');
     assert.ok((await button('Movies').boundingBox()).y<(await button('Series').boundingBox()).y);
     await button('Dismiss').tap({position:{x:100,y:20}});
     await tap('Live TV');
     await page.evaluate(()=>window.screenFor('home','Plex',Array.from({length:80},(_,i)=>({
       title:'Station '+i+' · News',station:-1-i,start:Date.now()/1000+(i===2?600:-600),end:Date.now()/1000+(i===1?-30:3600)
     }))));
     const list=page.getByTestId('guide-channels');
     await list.waitFor();
     await button('Channel Station 0').getByTestId('channel-logo').waitFor();
     await tap('What’s On');
     const current=page.getByRole('button',{name:/^\d.*Station 0 · News$/});
     await current.waitFor();
     assert.equal(await page.getByRole('button',{name:/^\d.*Station [12] · News$/}).count(),0);
     await current.tap();
     await page.getByTestId('info-panel').getByRole('button',{name:'Back',exact:true}).tap();
     await current.waitFor();
     await page.evaluate(()=>window.homeKey('back'));
     await current.waitFor({state:'hidden'});
     await list.evaluate(el=>el.scrollTop=720);
     await page.waitForFunction(()=>document.querySelector('[data-testid=guide-channels]').scrollTop>600);
     await tap('Home');
     await list.waitFor({state:'hidden'});
     await tap('Cast to Device');
     assert.equal((await page.evaluate(()=>window.commands)).at(-1)[0],'castPicker');
     await tap('View All');
     const cdp=await page.context().newCDPSession(page);
     const swipe=async(endX,endY)=>{
       for(let n=0;n<=8;n++){
         const x=5+(endX-5)*n/8,y=140+(endY-140)*n/8;
         await cdp.send('Input.dispatchTouchEvent',{type:n?'touchMove':'touchStart',touchPoints:[{x,y}]});
         await page.waitForTimeout(24);
       }
       await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
     };
     await swipe(8,245);
     await button('Back').waitFor();
     await swipe(125,146);
     await button('Back').waitFor({state:'hidden'});
     await tap('View All');
     await tap('Back');
     await tap('Reader');
     await tap('Settings');
     await tap('Advanced');
     await tap('Diagnostics');
     for(const name of ['Device Information','View Session Log']){
       await tap(name);
       const panel=page.getByTestId('info-panel');
       await panel.waitFor();
       assert.equal(await panel.getByRole('button').count(),1);
       assert((await panel.boundingBox()).height<220);
       if(name==='Device Information')await panel.getByRole('button',{name:'Back'}).tap();
       else await swipe(130,145);
       await button('Device Information').waitFor();
     }
     await page.touchscreen.tap(28,48);
     const bar=await button('Home').boundingBox();
     assert(bar.y>viewport.height-90);
     await tap('Arrival');
     await button('Download').waitFor();
     await button('Subtitles').waitFor();
     assert.equal(await button('Play').count(),0);
     for(const name of ['Info','Download','Watched','Watchlist','Options']){
       const control=button(name);
       assert.equal(await control.innerText(),'');
       const box=await control.boundingBox();
       assert(box.width>=44&&box.height>=44&&box.x>=0&&box.x+box.width<=viewport.width);
     }
     assert.match(await button('Audio').innerText(),/English/);
     assert.match(await button('Subtitles').innerText(),/Off/);
     for(const [action,viaMenu] of [['Watched',false],['Watched',true],['Unwatched',true]]){
       if(viaMenu)await tap('Options');
       await tap(viaMenu?'Mark as '+action:action);
       const confirm=await button('Confirm').boundingBox(),cancel=await button('Cancel').boundingBox();
       assert(confirm.y<cancel.y);
       await tap('Cancel');
       assert(!(await page.evaluate(()=>window.commands)).some(([v])=>v.startsWith('media:')));
     }
     assert.equal(await button('Resume').locator('img').first().getAttribute('src'),require('./PlayerIcons').PlayArrowDark);
     await tap('Resume');
     assert((await page.evaluate(()=>window.commands)).some(([v])=>v.startsWith('resume:')));
     await page.evaluate(()=>window.screenFor('home','Plex',null,{busy:true,status:'Downloading',entries:[]}));
     await tap('Download');
     await button('Cancel Download').waitFor();
     await page.evaluate(()=>window.screenFor('home','Plex',null,{busy:false,entries:[{title:'Saved episode',key:'one'}]}));
     await button('Saved episode').waitFor();
     assert.equal(await button('Cancel Download').count(),0);
     await tap('Saved episode');
     await tap('Play');
     assert.deepEqual(await page.evaluate(()=>window.commands.at(-1)),['local:play:one']);
     for(const [action,op,provider] of [['Watched','seen','Jellyfin'],['Unwatched','unseen','Emby']]){
       await page.evaluate(p=>window.screenFor('home',p),provider);
       await tap('Arrival');
       await tap('Options');
       await tap('Mark as '+action);
       await tap('Confirm');
       assert.deepEqual(await page.evaluate(()=>window.commands.at(-1)),['media:'+op+':0']);
     }
     await page.evaluate(()=>window.screenFor('home','Jellyfin'));
     await button('Live TV').waitFor({state:'hidden'});
     await page.evaluate(()=>window.screenFor('home','Emby'));
     await tap('Live TV');
     await page.evaluate(()=>window.screenFor('home','Emby',[{
       title:'Station',station:'scope:0',start:Date.now()/1000-60,end:Date.now()/1000+1200,watch:true,
       episodic:true,record:false,recordSeries:true
     },{
       title:'Film',start:Date.now()/1000-60,end:Date.now()/1000+1200,watch:true,
       episodic:false,record:true,recordSeries:false
     }]));
     await list.waitFor();
     await button('Scheduled').waitFor();
     await button('Channel Station').getByTestId('channel-logo').waitFor();
     assert.equal(await button('Channel Film').getByTestId('channel-logo').count(),0);
     await tap('Station');
     await button('Record Series').waitFor();
     assert.equal(await button('Record once').count(),0);
     await tap('Record Series');
     await tap('Confirm recording');
     assert.equal(await page.evaluate(()=>window.commands.at(-1)[0]),'recordseries:0');
     await tap('Film');
     await button('Record once').waitFor();
     assert.equal(await button('Record Series').count(),0);
     await tap('Record once');
     await tap('Confirm recording');
     assert.equal(await page.evaluate(()=>window.commands.at(-1)[0]),'record:1');
     await tap('Home');
     await list.waitFor({state:'hidden'});
     await button('Explore').waitFor({state:'hidden'});
     await tap('Search');
     await page.getByPlaceholder('Search your library').fill('Arrival');
     await page.keyboard.press('Enter');
     assert((await page.evaluate(()=>window.commands)).some(([v])=>v==='term:Arrival'));
     await page.evaluate(()=>window.screenFor('busy'));
     const back=await button('Back').boundingBox();
     assert(back.y+back.height<viewport.height-36);
     await tap('Back');
     assert.deepEqual(await page.evaluate(()=>window.commands.at(-1)),['cancel']);
     await page.evaluate(()=>window.screenFor('quick'));
     await page.getByText('Waiting for approval').waitFor();
     const cancelBox=await button('Cancel').boundingBox();
     assert(cancelBox.y+cancelBox.height<=viewport.height);
     await tap('Cancel');
     assert.deepEqual(await page.evaluate(()=>window.commands.at(-1)),['cancel']);
     if(viewport.width>viewport.height){
       for(const name of ['Jellyfin','Emby']){
         await page.evaluate(name=>window.screenFor('loginError',name),name);
         await button('Back').waitFor();
         assert.equal(await button('Try Again').count(),0);
         await page.keyboard.press('Escape');
         assert.deepEqual(await page.evaluate(()=>window.commands.at(-1)),['retry',0]);
         await page.evaluate(name=>window.screenFor('retryForm',name),name);
         await button('Username').waitFor();
         for(const [field,value] of [['Server address','media.local'],['Port','8097'],['Username','viewer'],['Password','']])
           assert.equal(await button(field).textContent(),value);
       }
       await page.evaluate(()=>window.screenFor('tvForm','Jellyfin'));
       const checkBack=async()=>{
         await page.keyboard.press('ArrowLeft');
         await button('Back').evaluate(el=>getComputedStyle(el).backgroundColor).then(color=>assert.equal(color,'rgb(255, 255, 255)'));
         await page.keyboard.press('ArrowRight');
         await button('Back').evaluate(el=>getComputedStyle(el).backgroundColor).then(color=>assert.equal(color,'rgb(36, 36, 39)'));
       };
       await button('Quick Connect').waitFor();
       await checkBack();
       assert.equal(await button('Password').count(),0);
       await tap('Server address');
       await page.getByRole('textbox').fill('media.local');
       await page.getByRole('textbox').blur();
       await tap('Sign In');
       await button('Username').waitFor();
       await page.evaluate(()=>window.screenFor('tvForm','Emby'));
       await button('Use Server').waitFor();
       assert.equal(await button('Server address').count(),0);
       for(const cloud of [true,false]){
         if(!cloud)await tap('Use Server');
         await checkBack();
         const pass=await button('Password').boundingBox(),submit=await button('Sign In').boundingBox();
         assert(submit.y-pass.y-pass.height>viewport.height*.025);
         assert(submit.y+submit.height<viewport.height);
       }
     }
     await page.evaluate(()=>window.screenFor('seerr'));
     await tap('HTTP');
     await page.getByPlaceholder('IP address or hostname').fill('192.168.1.4');
     await tap('Continue');
     assert.deepEqual(await page.evaluate(()=>window.commands.at(-1)),['seerr','http://192.168.1.4:5055']);
     await page.getByPlaceholder('IP address or hostname').fill('https://media.example.org:444/seerr/');
     await tap('Continue');
     assert.deepEqual(await page.evaluate(()=>window.commands.at(-1)),['seerr','https://media.example.org:444/seerr']);
     await page.evaluate(()=>window.screenFor('form','Emby'));
     await page.getByPlaceholder('Email or Username').fill('sample');
     await tap('Use Server');
     await page.getByPlaceholder('IP address or hostname').waitFor();
     assert.equal(await page.getByPlaceholder('Username').inputValue(),'');
     await page.evaluate(()=>window.screenFor('form','Jellyfin'));
     await page.getByPlaceholder('Password').waitFor({state:'detached'});
     await page.getByPlaceholder('IP address or hostname').fill('https://example.invalid');
     await tap('Quick Connect');
     assert.deepEqual(await page.evaluate(()=>window.commands.at(-1)),['signIn','https://example.invalid','',0]);
     await tap('Sign In');
     for(const [field,value] of [['Username','reader'],['Password','sample']])
       await page.getByPlaceholder(field).fill(value);
     await tap('Sign In');
     assert.deepEqual(await page.evaluate(()=>window.commands.at(-1)),['signIn','https://example.invalid','reader',6]);
     await page.evaluate(()=>window.screenFor('startingLive'));
     await tap('Stop');
     assert.equal((await page.evaluate(()=>window.commands.at(-1)))[0],'back');
     await page.evaluate(()=>{
       document.getElementById('root').style.cssText='position:relative;height:calc(100vh - 60px)';
       window.screenFor('player');
     });
     await page.evaluate(()=>window.screenFor('playing'));
     const doubleTap=async x=>{
       await page.touchscreen.tap(x,120);
       await page.touchscreen.tap(x,120);
     };
     await button('Playback Controls').waitFor();
     await doubleTap(viewport.width-60);
     await page.getByText('+10 s',{exact:true}).waitFor();
     assert.deepEqual(await page.evaluate(()=>window.commands.at(-1)),['jump',210]);
     await doubleTap(60);
     await page.getByText('-10 s',{exact:true}).waitFor();
     assert.deepEqual(await page.evaluate(()=>window.commands.at(-1)),['jump',200]);
     assert.equal(await page.getByTestId('touch-transport').count(),0);
     await page.evaluate(()=>window.screenFor('player'));
     await tap('Playback Controls');
     await button('Forward').waitFor();
     assert.equal(await button('Resume').locator('img').first().getAttribute('src'),require('./PlayerIcons').PlayArrowDark);
     const forward=await button('Forward').boundingBox();
     assert(forward.y+forward.height<=viewport.height-60);
     const info=await button('Advanced Playback Information').boundingBox();
     assert(Math.abs(viewport.height-60-(info.y+info.height)-4)<1);
     for(const name of ['Stop','Resume','Forward','Audio Only','PiP','Settings']){
       assert.equal(await button(name).innerText(),'');
       assert(await button(name).locator('img').count()>0);
     }
     const headerLogo=page.locator('img').filter({visible:true}).first();
     assert((await headerLogo.boundingBox()).width>=70);
     await tap('Settings');
     await tap(/^File Info/);
     const compact=page.getByTestId('info-panel');
     await compact.getByText('HEVC',{exact:true}).waitFor();
     assert((await compact.boundingBox()).width<=449);
     const top=await compact.getByText('Duration',{exact:true}).boundingBox();
     const bottom=await compact.getByText('Format',{exact:true}).boundingBox();
     assert(bottom.y-top.y<=26);
     assert.equal(await page.getByRole('button',{name:/Format|Duration/}).count(),0);
     await tap('Back');
     await tap('Back');
     const jumps=await page.evaluate(()=>{
       window.homeKey('left');window.homeKey('right');
       return window.commands.filter(([op])=>op==='jump').slice(-2);
     });
     assert.deepEqual(jumps,[['jump',190],['jump',200]]);
     await page.evaluate(()=>window.homeKey('playbackInfo'));
     const dashboard=page.getByTestId('playback-dashboard');
     await dashboard.waitFor();
     assert.equal(await dashboard.evaluate(el=>getComputedStyle(el.firstElementChild).flexDirection),viewport.width<720?'column':'row');
     await dashboard.getByText('Video',{exact:true}).waitFor();
     const drops=dashboard.getByText('0 startup / 2 ongoing',{exact:true});
     await drops.waitFor();
     assert(await drops.evaluate(el=>el.scrollWidth<=el.clientWidth),'Player counter clipped');
     assert.equal(await dashboard.getByText('Decoder Drops',{exact:true}).locator('..').getByText('0',{exact:true}).count(),1);
     assert(await dashboard.locator('img').count()>0);
     assert.equal(await dashboard.getByRole('button').count(),0);
     await button('Playback Controls').tap({position:{x:32,y:12}});
     await tap('Advanced Playback Information');
     await dashboard.waitFor({state:'hidden'});
     await tap('Playback Controls');
     await page.getByTestId('chapter-marker').waitFor();
     const shade=page.getByTestId('transport-shade');
     const safeBar=page.getByTestId('touch-transport');
     const safeBase=await safeBar.boundingBox();
     await safeBar.evaluate(el=>el.style.marginBottom='34px');
     const painted=await shade.boundingBox();
     assert(painted.y+painted.height>=safeBase.y+safeBase.height,'shade extends behind home indicator');
     await safeBar.evaluate(el=>el.style.marginBottom='');
     const transportBar=page.getByTestId('touch-transport');
     const beforeSeek=await transportBar.boundingBox();
     // Let the preceding keyboard seek burst expire before the touch sequence.
     await page.getByText(/^[+-]\d+ s$/).waitFor({state:'hidden'});
     for(const [x,target] of [[viewport.width-60,210],[60,200]]){
       await doubleTap(x);
       await page.getByText(target===210?'+10 s':'-10 s',{exact:true}).waitFor();
       assert.deepEqual(await page.evaluate(()=>window.commands.at(-1)),['jump',target]);
       assert.deepEqual(await transportBar.boundingBox(),beforeSeek,'double tap must preserve visible controls');
     }
     await tap('Forward');
     await page.getByText('+10 s',{exact:true}).waitFor();
     assert.deepEqual(await transportBar.boundingBox(),beforeSeek,'seek feedback must not resize the controls');
     assert.deepEqual(await page.evaluate(()=>window.commands.at(-1)),['jump',210]);
     const audioOnly=await button('Audio Only').boundingBox();
     await page.evaluate(()=>window.screenFor('seeking'));
     await button('Pause').waitFor();
     assert.deepEqual(await button('Audio Only').boundingBox(),audioOnly);
     assert.deepEqual(await transportBar.boundingBox(),beforeSeek);
     await page.evaluate(()=>window.screenFor('player'));
     await button('Resume').waitFor();
     await tap('Chapters');
     await tap(/^Finale/);
     assert.deepEqual(await page.evaluate(()=>window.commands.at(-1)),['jump',900]);
     await tap('Playback Controls');
     await tap('PiP');
     assert.deepEqual(await page.evaluate(()=>window.commands.at(-1)),['pip']);
     await tap('Playback Controls');
     await tap('Audio Only');
     assert.deepEqual(await page.evaluate(()=>window.commands.at(-1)),['listen']);
     await page.evaluate(()=>{
       // The shorter player viewport belongs only to the overlay checks.
       document.getElementById('root').style.cssText='';
       window.screenFor('home');
     });
     const shelfTop=async()=>{
       const link=button('View All');
       // Compare the two layouts after the controls are visible and stable.
       await link.tap({trial:true});
       return (await link.boundingBox()).y;
     };
     const homeTop=await shelfTop();
     await tap('Explore');
     assert.match(await page.evaluate(()=>window.commands.at(-1)[0]),/^service:.*:seerr:browse:1:$/);
     await page.evaluate(()=>window.explorePage());

     await page.getByText('Watchlist',{exact:true}).waitFor();
     assert.equal(await page.getByTestId('explore-art').count(),0);
     assert.equal(await shelfTop(),homeTop);
     assert.equal(await page.getByText('Explore',{exact:true}).count(),1);
     await tap('View All');
     await tap('Back');
     await tap('Discover Film');
     assert.equal(await page.evaluate(()=>window.commands.at(-1)[0]),'discover:1');
     await tap('Local Film');
     await button('Play').waitFor();
     await tap('Back');
     await swipe(125,146);
     assert.equal(await page.evaluate(()=>window.commands.at(-1)[0]),'back');
     await page.evaluate(()=>window.mixedShelf());
     for(const type of ['show','season','episode']){
       const card=button('Sample '+type);
       await card.waitFor();
       assert.equal((await card.boundingBox()).width,108);
       assert.equal((await card.locator('div').first().boundingBox()).height,162);
     }
     for(const [setting,title] of [['First Unwatched Episode','Episode 16'],['Show Overview','Episode 1']]){
       await page.evaluate(value=>window.episodes(value),setting);
       await button(title).waitFor();
       await page.waitForFunction(name=>Array.from(document.querySelectorAll('[role=button]')).some(v=>{
         const box=v.getBoundingClientRect();
         return v.getAttribute('aria-label')===name&&box.x>=0&&box.right<=innerWidth;
       }),title);
     }
     assert.deepEqual(errors,[]);
     console.log('PASS',viewport.width,viewport.height);
     await page.close();
   }
 }finally{await browser.close();}
})();
