// Render the shared playback controls without connecting to a server.
const {chromium}=require('playwright-core');
const assert=require('node:assert/strict');
const source=`
import React from 'react';
import {createRoot} from 'react-dom/client';
import Overlay from './PlayerOverlay';
const root=createRoot(document.body.appendChild(document.createElement('div')));
const input={current:null},memory={current:new Map()};
window.commands=[];window.input=input;window.memory=memory;
window.render=preferences=>root.render(<Overlay key={String(preferences.paused)+String(preferences.scale)} input={input} memory={memory} command={(...args)=>window.commands.push(args)}
 state={{queue:preferences.queue,queueIndex:preferences.queueIndex,audio:preferences.audio,subs:preferences.subs,music:preferences.music,ended:preferences.ended,gpu:preferences.gpu,animeSingle:preferences.single,fastShaders:preferences.fast,animeTier:preferences.tiers,animeWidth:preferences.w,animeHeight:preferences.h,shaderScale:preferences.scale,shaderSwitch:preferences.direct,shaderLocked:preferences.locked,gamma:preferences.gamma,profile:preferences.profile,effect:preferences.effect,title:'Test Feature',diagnostics:preferences.diagnostics??(preferences.supportsDiagnostics?undefined:{
   display:'1920 × 1080','frame-drop-count':preferences.dropped||0,'video-params/max-cll':1000,'video-params/gamma':'pq','current-vo':'AVPlayer','audio-codec-name':'aac'}),supportsDiagnostics:preferences.supportsDiagnostics||!!preferences.diagnostics,series:preferences.series,episodeLabel:preferences.episodeLabel,summary:'A story about a journey.',markers:preferences.markers,paused:preferences.paused!==false,ready:!preferences.loading,info:['Plex','Decoder · VideoToolbox','Channels · 7.1','DV Profile · 7','Dropped Frames · '+(preferences.dropped||0)],duration:3600,position:900,speed:2,
 chapters:[{title:'Opening',time:0},{title:'Crossing',time:600},{title:'Finale',time:1200}],preferences}}/>);
window.render({loading:true});`;
(async()=>{
 const js=require('esbuild').buildSync({stdin:{contents:source,resolveDir:__dirname,loader:'jsx'},bundle:true,write:false,
   loader:{'.js':'jsx','.png':'dataurl'},nodePaths:require.resolve.paths('react'),alias:{'react-native':'react-native-web'},
   define:{global:'globalThis','process.env.NODE_ENV':'"production"'}}).outputFiles[0].text;
 const browser=await chromium.launch({executablePath:process.argv[2]});
 try{
   const page=await browser.newPage({viewport:{width:1280,height:720}});
   page.setDefaultTimeout(5000);
   page.on('pageerror',e=>console.error(e.message));
   await page.addScriptTag({content:js});
   await page.waitForFunction(()=>[...document.querySelectorAll('div')].some(el=>getComputedStyle(el).backgroundColor==='rgb(0, 0, 0)'&&el.clientWidth===innerWidth));
   assert.equal((await page.locator('body').innerText()).trim(),'');
   await page.evaluate(()=>window.render({showPlaybackPercent:true,quietPause:false}));
   await page.getByText('Crossing',{exact:true}).waitFor();
   for(const name of ['Previous Chapter','Next Chapter'])
     assert.equal(await page.getByRole('button',{name,exact:true}).count(),1);
   for(const name of ['Previous Episode','Next Episode'])
     assert.equal(await page.getByRole('button',{name,exact:true}).count(),0);
   await page.getByText(/25%/).waitFor();
   await page.evaluate(()=>window.render({quietPause:false,showChapterTitle:false,showPlaybackPercent:false,showEndTime:false}));
   await page.getByText('Crossing',{exact:true}).waitFor({state:'hidden'});
   assert(!/25%/.test(await page.locator('body').innerText()));
   await page.getByRole('button',{name:'Forward',exact:true}).click();
   assert(await page.evaluate(()=>window.commands.some(([k,v])=>k==='jump'&&v===910)));
   await page.evaluate(()=>window.render({paused:false,seek:10}));
   await page.waitForTimeout(350);
   await page.evaluate(()=>{window.commands=[];window.input.current('showControls');});
   await page.getByText('Crossing',{exact:true}).waitFor();
   assert.deepEqual(await page.evaluate(()=>window.commands),[]);
   await page.evaluate(()=>window.input.current('back'));
   await page.waitForTimeout(350);
   await page.evaluate(()=>{window.commands=[];for(const k of ['right','right','right'])window.input.current(k);});
   await page.getByText('+30 s',{exact:true}).waitFor();
   assert.deepEqual(await page.evaluate(()=>window.commands),[['jump',910],['jump',920],['jump',930]]);
   await page.evaluate(()=>window.input.current('left'));
   await page.getByText('-10 s',{exact:true}).waitFor();
   assert.deepEqual(await page.evaluate(()=>window.commands.at(-1)),['jump',920]);
   assert.equal(await page.getByRole('button',{name:'Forward',exact:true}).evaluate(el=>{
     for(;el;el=el.parentElement)if(getComputedStyle(el).opacity==='0')return true;
     return false;
   }),true);
   const key=k=>page.evaluate(k=>window.input.current(k),k);
   const hidden=()=>page.getByRole('button',{name:'Forward',exact:true}).evaluate(el=>{
     for(;el;el=el.parentElement)if(getComputedStyle(el).opacity==='0')return true;
     return false;
   });
   await page.getByText('-10 s',{exact:true}).waitFor({state:'hidden'});
   await key('down');await key('up');await key('right');
   await page.getByText('+10 s',{exact:true}).waitFor();
   await key('right');
   await page.getByText('+20 s',{exact:true}).waitFor();
   assert.deepEqual(await page.evaluate(()=>window.commands.slice(-2)),[['jump',910],['jump',920]]);
   await key('back');
   await key('select');
   assert.deepEqual(await page.evaluate(()=>window.commands.at(-1)),['toggle',undefined]);
   await page.evaluate(()=>window.render({paused:true}));
   await page.waitForTimeout(280);
   assert(await hidden());
   await key('down');
   await page.waitForTimeout(250);
   assert(!await hidden());
   await key('back');
   await page.waitForTimeout(280);
   assert(await hidden());
   assert.deepEqual(await page.evaluate(()=>window.commands.at(-1)),['toggle',undefined]);
   await key('back');
   assert.deepEqual(await page.evaluate(()=>window.commands.at(-1)),['back',undefined]);
   await page.evaluate(()=>window.render({paused:false,markers:[{type:'intro',start:850,end:935}]}));
   await page.getByRole('button',{name:'Skip Intro'}).waitFor();
   await key('select');
   await page.waitForTimeout(240);
   assert(await hidden());
   assert.deepEqual(await page.evaluate(()=>window.commands.at(-1)),['jump',935]);
   await key('up');
   await page.getByText('A story about a journey.').waitFor();
   assert.equal(await page.getByRole('button',{name:'Back',exact:true}).count(),0);
   await key('down');
   await page.getByText('A story about a journey.').waitFor({state:'hidden'});
   await page.getByRole('button',{name:'Advanced Playback Information'}).click();
   const dashboard=page.getByText('Source Metadata',{exact:true});
   await dashboard.waitFor();
   for(const name of ['Video','Processing','System','Audio','HDR'])await page.getByText(name,{exact:true}).first().waitFor();
   await page.evaluate(()=>window.render({paused:false,dropped:5}));
   await page.getByText('Dropped Frames',{exact:true}).waitFor();
   await page.getByTestId('playback-dashboard').getByText('5',{exact:true}).waitFor();
   await page.waitForTimeout(280);
   assert(await hidden());
   await key('right');
   await dashboard.waitFor();
   await key('back');
   await dashboard.waitFor({state:'hidden'});
   await key('down');
   await key('down');
   await page.getByRole('button',{name:'Chapter 2 · Crossing'}).waitFor();
   const before=await page.evaluate(()=>window.commands.length);
   await key('left');
   await page.getByText('1 / 3',{exact:true}).waitFor();
   assert.equal(await page.evaluate(()=>window.commands.length),before);
   await key('select');
   await page.getByRole('button',{name:'Close Chapters'}).waitFor({state:'hidden'});
   assert.deepEqual(await page.evaluate(()=>window.commands.at(-1)),['jump',0]);
   await page.evaluate(()=>window.render({paused:true,series:'Example Show',episodeLabel:'S1 E3 · The Return'}));
   await key('down');
   await page.getByText(/S1 E3 · The Return/).waitFor();
   await key('playbackInfo');
   const stats=page.getByTestId('playback-dashboard');
   await stats.waitFor();
   assert.ok((await stats.boundingBox()).y>300);
   assert.ok(await stats.locator('img').count()>=4);
   await key('playbackInfo');
   await stats.waitFor({state:'hidden'});
   await key('down');
   await page.getByRole('button',{name:'Settings',exact:true}).click();
   const file=page.getByRole('button',{name:/^File Info /});
   await file.waitFor();
   assert.equal(await page.getByRole('button',{name:/^Advanced Playback Information [0-9]/}).count(),0);
   await file.click();
   const info=page.getByTestId('info-panel');
   await info.getByText('Duration',{exact:true}).waitFor();
   await info.getByText('1:00:00',{exact:true}).waitFor();
   assert.equal(await info.getByRole('button').count(),1);
   await key('back');
   await file.waitFor();
   await page.evaluate(()=>{
     window.sample={display:'3840 × 2160',refresh:23.976,profile:7,backend:'Fire TV AV',
       'current-tracks/video/dolby-vision-level':'6','video-format':'hevc',width:3840,height:2160,
       'container-fps':'23.976','video-params/gamma':'pq','video-params/primaries':'bt.2020',
       'video-params/colormatrix':'bt.2020-ncl','hwdec-current':'mediacodec','video-bitrate':61000000,
       'frame-drop-count':1,'decoder-frame-drop-count':0,'demuxer-cache-duration':'11.3',rate:8000000,
       'audio-out-params/format':'spdif-truehd','current-ao':'audiotrack','current-tracks/audio/lang':'eng',
       'current-tracks/audio/codec':'truehd','current-tracks/audio/demux-channel-count':8,
       'current-tracks/audio/demux-samplerate':48000,system:['App CPU · 18%','App Heap · 25/256 MiB','System RAM · 754/2000 MiB'],
       fel:{active:1,cm:40,sourceMin:7,sourceMax:3079,l1Min:1,l1Max:2567,l1Avg:405,masteringMin:50,masteringMax:1000,cll:900,fall:310,bits:12}};
     window.render({paused:false,supportsDiagnostics:true});
   });
   await page.waitForTimeout(250);
   await key('playbackInfo');
   await stats.getByText('Display',{exact:true}).waitFor();
   const initialBounds=await stats.boundingBox();
   assert.equal(await stats.getByText('Decoder · VideoToolbox').count(),0);
   await page.evaluate(()=>window.render({paused:false,diagnostics:{}}));
   await stats.getByText('Play Method',{exact:true}).waitFor();
   await page.evaluate(()=>window.render({paused:false,diagnostics:window.sample}));
   for(const line of ['Native Profile 7 FEL','Fire TV AV','7 / 6','Dolby Vision · Decoder Input','CM 4.0',
     '1 / 2567 / 405','0.0050 / 1000 nits','900 / 310 nits','12-bit','TRUEHD · 7.1 · 48 kHz','Dolby TrueHD \u00b7 Passthrough','64.00 Mbps'])
     await stats.getByText(line,{exact:true}).waitFor();
   assert.equal(await page.evaluate(()=>window.commands.at(-1)[0]),'diagnostics:on');
   assert.deepEqual(await stats.boundingBox(),initialBounds);
   const audio=await stats.getByText('Audio',{exact:true}).evaluate(el=>el.parentElement.parentElement.innerText);
   assert.doesNotMatch(audio,/FEL|Dolby Vision/);
   assert.match(audio,/Dolby TrueHD · Passthrough/);
   assert.doesNotMatch(audio,/HDMI|Atmos/);
   if(process.env.DASHBOARD_CAPTURE)await page.screenshot({path:process.env.DASHBOARD_CAPTURE});
   await page.evaluate(()=>window.render({paused:false,diagnostics:{...window.sample,fel:null,policy:'convert'}}));
   await stats.getByText('P7 → 8.1 requested',{exact:true}).waitFor();
   assert.equal(await stats.getByText('Native Profile 7 FEL').count(),0);
   await page.evaluate(()=>window.render({paused:false,diagnostics:{...window.sample,profile:0,fel:null,policy:null,
     'current-vo':'gpu-next','video-target-params/gamma':'pq',route:'HDMI'}}));
   for(const value of ['Renderer','gpu-next','Target Transfer','HDMI · Dolby TrueHD · Passthrough'])await stats.getByText(value,{exact:true}).first().waitFor();
   await page.evaluate(()=>window.render({paused:false,audio:[{name:'Dolby Atmos',selected:true}],diagnostics:{...window.sample,route:'HDMI'}}));
   await stats.getByText('HDMI · Dolby TrueHD Atmos · Passthrough',{exact:true}).waitFor();
   await page.evaluate(()=>window.render({paused:false,audio:[{name:'Dolby Atmos',selected:true}],diagnostics:{...window.sample,route:'HDMI','audio-out-params/format':'s16'}}));
   await stats.getByText('HDMI · PCM',{exact:true}).waitFor();
   for(const [sourceTransfer,range,transfer] of [['smpte2084','HDR10','PQ'],['arib-std-b67','HLG','HLG'],[null,'SDR','BT.1886']]){
     await page.evaluate(sourceTransfer=>window.render({paused:false,diagnostics:{sourceTransfer,
       'video-params/primaries':'bt.2020','video-params/gamma':'bt.1886'}}),sourceTransfer);
     for(const value of [range,transfer,'BT.1886'])await stats.getByText(value,{exact:true}).first().waitFor();
     assert.equal(await stats.getByText('Player Transfer',{exact:true}).count(),sourceTransfer?1:0);
   }
   await key('playbackInfo');
   await stats.waitFor({state:'hidden'});
   await page.waitForFunction(()=>window.commands.at(-1)[0]==='diagnostics:off');
   const button=name=>page.getByRole('button',{name});
   const shaders=async prefs=>{
     await page.evaluate(p=>{window.commands=[];window.render(p);},prefs);
     await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
     await key('down');
     await button(/^Settings$/).click();
     const shaderButton=button(/^Shaders /);
     if(prefs.locked||prefs.gamma==='pq'||prefs.gamma==='hlg'||prefs.profile){
       await button(/^File Info /).waitFor();
       assert.equal(await shaderButton.count(),0);
       return;
     }
     await shaderButton.waitFor();
     const order=()=>page.getByRole('button').evaluateAll(nodes=>nodes.map(n=>n.getAttribute('aria-label')).filter(v=>/ [0-9]+$/.test(v)).map(v=>v.replace(/ [0-9]+$/,'')));
     const options=await order();
     assert.ok(options.indexOf('Playback Speed')>=0&&options.indexOf('Playback Speed')<options.indexOf('Sleep Timer'));
     assert.ok(options.indexOf('Sleep Timer')<options.indexOf('Shaders')&&options.indexOf('Shaders')<options.indexOf('File Info'));
     await shaderButton.click();
     await button(/^Off /).waitFor();
     const filters=await order();
     assert.ok(filters.indexOf('Off')<filters.indexOf('Sharpen')&&filters.indexOf('Sharpen')<filters.indexOf('Ambient Lighting'));
     if(prefs.single)assert.ok(filters.findIndex(v=>v.startsWith('Anime4K Presets'))<filters.findIndex(v=>v.startsWith('NVScaler')));

   };
   await shaders({paused:true,direct:true,shaderScope:'Everywhere'});
   await button(/^ArtCNN Upscaling only/).click();
   assert.deepEqual(await page.evaluate(()=>window.commands.filter(([op])=>op==='shader')),[['shader',2]]);
   const playerChanges=await page.evaluate(()=>window.commands.find(([op])=>op==='remember')[1]);
   const remembered={shaderScope:'Everywhere',playerChanges};
   await shaders({paused:true,direct:true,scale:1,...remembered});
   assert.deepEqual(await page.evaluate(()=>window.commands.filter(([op])=>op==='shader')),[['shader',2]]);
   await button(/^NVScaler Upscaling only/).click();
   assert.deepEqual(await page.evaluate(()=>window.commands.filter(([op])=>op==='shader').pop()),['shader',1]);
   for(const [name,id] of [['Sharpen',6],['Denoise',7],['Anime4K Restore',8]]){
     await shaders({paused:true,gpu:true,scale:id/10});
     await button(new RegExp('^'+name+' ')).click();
     assert.deepEqual(await page.evaluate(()=>window.commands.filter(([op])=>op==='shader')),[['shader',id]]);
   }
   for(const [name,id] of [['Fast Upscale',9],['Anime Lite',10]]){
     await shaders({paused:true,direct:true,fast:true,scale:id/10});
     await button(new RegExp('^'+name+' Upscaling only')).click();
     assert.deepEqual(await page.evaluate(()=>window.commands.filter(([op])=>op==='shader')),[['shader',id]]);
   }
   for(const [name,w,h,id] of [['Auto',1920,1080,10],['Auto',1280,720,30],['Restore S',1920,1080,29],['Upscale S',1920,1080,30]]){
     await shaders({paused:true,direct:true,fast:true,tiers:0,single:true,scale:name+w,w,h});
     await button(/^Anime4K Presets/).click();
     assert.equal(await button(/^(Small|Fast |High Quality)/).count(),0);
     await button(new RegExp('^'+name+' ')).click();
     assert.deepEqual(await page.evaluate(()=>window.commands.filter(([op])=>op==='shader')),[['shader',id]]);
   }
   for(const [fast,tiers,tier,label,w,h,id] of [
     [true,2,'Small','Auto',1920,800,11],[true,2,'Fast','Auto',1280,720,18],
     [false,3,'High Quality','Auto',720,480,25],[false,3,'High Quality','Mode C\\+A',1920,1080,28]]){
     await shaders({paused:true,gpu:true,scale:id,fast,tiers,w,h});
     await button(/^Anime4K Presets/).click();
     assert.equal(await button(/^High Quality /).count(),tiers===3?1:0);
     await button(new RegExp('^'+tier+' ')).click();
     await key('back');
     await button(new RegExp('^'+tier+' ')).click();
     await button(new RegExp('^'+label+' ')).click();
     assert.deepEqual(await page.evaluate(()=>window.commands.filter(([op])=>op==='shader')),[['shader',id]]);
   }
   await shaders({paused:false,gpu:true,scale:1,effect:2});
   await button(/^ArtCNN Inactive at this size/).waitFor();
   await shaders({paused:false,gpu:true,effect:2});
   await button(/^Off /).click();
   assert.deepEqual(await page.evaluate(()=>window.commands.filter(([op])=>op==='shader')),[['shader',0]]);
   await shaders({paused:true,direct:true,locked:true});
   await shaders({paused:false,gpu:true,gamma:'pq',...remembered});
   assert.equal(await page.evaluate(()=>window.commands.some(([op])=>op==='shader')),false);
   await shaders({paused:true,gpu:true,gamma:'hlg'});
   await shaders({paused:false,gpu:true,profile:7,...remembered});
   assert.equal(await page.evaluate(()=>window.commands.some(([op])=>op==='shader')),false);
   await shaders({paused:true,direct:true,...remembered});
   assert.deepEqual(await page.evaluate(()=>window.commands.filter(([op])=>op==='shader')),[['shader',2]]);
   await page.evaluate(()=>{
     window.commands=[];
     window.memory.current.set('nowPlaying',{current:1,cover:()=>null,album:'Example Album',tracks:['Alpha','Beta','Gamma'].map(title=>({title,artist:'Example Artist'}))});
     window.render({music:true,paused:false});
   });
   await page.getByText('Next Up').waitFor();
   await page.getByText('Gamma').waitFor();
   await page.getByText('Example Album').waitFor();
   await page.evaluate(()=>window.render({music:true,paused:false,ended:true}));
   await page.waitForFunction(()=>window.memory.current.get('nowPlaying').next===2);
   assert.equal(await page.evaluate(()=>window.commands.filter(([op])=>op==='back').length),1);
   console.log('PASS album queue advances from selected track on natural completion');
   const beforeCancel=await page.evaluate(()=>window.commands.filter(([op])=>op==='back').length);
   await page.evaluate(()=>window.render({queue:['First','Second'],queueIndex:0,ended:true,autoplay:true,countdown:10,paused:true}));
   await button('Play Now').waitFor();
   await key('right');
   await page.getByText('Up Next',{exact:true}).waitFor();
   await key('select');
   assert.equal(await page.evaluate(()=>window.commands.at(-1)[0]),'back');
   assert.equal(await page.evaluate(()=>window.commands.filter(([op])=>op==='back').length),beforeCancel+1);
   await key('left');
   await page.getByText(/Up Next.*s/).waitFor();
   await key('select');
   assert.equal(await page.evaluate(()=>window.commands.at(-1)[0]),'next');
   console.log('PASS Up Next remote focus, Cancel and Play Now');
   console.log('PASS direct SDR Shaders, Off and hidden HDR/Dolby Vision controls');
   console.log('PASS live TV diagnostics, native FEL isolation, metadata, route changes and sampling lifetime');
   console.log('PASS episode heading, Menu toggle, bottom dashboard and file information');
   console.log('PASS overlay chapter title, percentage, visibility and ten-second forward seek');
   await page.evaluate(()=>window.render({paused:false,audio:[{id:2,selected:true},{id:5,name:'Commentary'}],
     subs:[{id:0,name:'Off'},{id:4,name:'English',selected:true}]}));
   await page.waitForFunction(()=>!document.body.innerText.includes('Up Next'));
   await key('nextAudio');
   await key('nextSubtitle');
   assert.deepEqual(await page.evaluate(()=>window.commands.slice(-2)),[['audio',5],['subs',0]]);
   console.log('PASS audio shortcut advances and subtitles wrap to Off');
 }finally{await browser.close();}
})();
