// Exercise the shared UI against a Home refresh that renumbers the same titles.
const {chromium}=require('playwright-core');
const assert=require('node:assert/strict');
const source=`
import React from 'react';
import {createRoot} from 'react-dom/client';
import Home from './Home';
import {frames} from './frame-report';
frames.sample({position:12,dropped:3,title:'PRIVATE',token:'SECRET'});
const root=createRoot(document.getElementById('root'));
const input={current:null},memory={current:new Map()};
window.actions=[];
window.send=k=>input.current(k);
window.display=(resumeBehavior,refresh=false,directory)=>{
  const items=(refresh?['B','A']:['A','B']).map((id,i)=>({mediaId:id,art:i,title:'Feature '+id,
    versions:id==='B'?[{id:'11',size:'1080p',pixels:2073600,bitrate:80000},
      {id:'22',size:'2160p',pixels:8294400,bitrate:61458,range:'DV P7'}]:[],
    kind:'movie',action:'item:'+i,resume:125,resumable:true,progress:10,year:2025}));
  const model={directory,name:'Plex',layoutScope:'viewer',scope:refresh?'new':'old',view:'home',
    preferences:resumeBehavior?{resumeBehavior}:{},libraries:[],rows:[{title:'Continue Watching',items}]};
  root.render(<Home key={resumeBehavior+refresh} model={model} input={input} memory={memory}
    dispatch={v=>window.actions.push(v)} Art={()=>null}/>);
};
window.display('Prompt');`;
(async()=>{
 const js=require('esbuild').buildSync({stdin:{contents:source,resolveDir:__dirname,loader:'jsx'},bundle:true,write:false,
   loader:{'.js':'jsx','.png':'dataurl'},nodePaths:require.resolve.paths('react'),alias:{'react-native':'react-native-web'},
   define:{global:'globalThis','process.env.NODE_ENV':'"production"'}}).outputFiles[0].text;
 const browser=await chromium.launch({executablePath:process.argv[2]});
 try{
   const page=await browser.newPage();
   page.setDefaultTimeout(3500);
   page.on('pageerror',e=>console.error(e.message));
   await page.setContent('<div id="root" style="height:100vh;display:flex"></div>');
   await page.addScriptTag({content:js});
   const button=name=>page.getByRole('button',{name,exact:true});
   const key=async k=>{await page.evaluate(k=>window.send(k),k);await page.waitForTimeout(80);};
   await button('Open Feature A').first().waitFor();
   await key('right');
   await key('context');
   await button('Mark as Watched').waitFor();
   await button('Mark as Unwatched').waitFor();
   await key('back');
   await key('select');
   await button('Resume').waitFor();
   assert.equal(await button('Play').count(),0);
   await button('Version').click();
   await page.getByText(/2160p.*DV P7.*61.5 Mbps/).click();
   await button('Resume from 02:05').click();
   // Keep both track choices on the server defaults when switching versions.
   assert.equal(await page.evaluate(()=>actions.at(-1)),'resume:-1:-1:22:1');
   await button('Info').click();
   await page.getByText('Media Information',{exact:true}).waitFor();
   assert.equal(await button('2025').count(),0);
   await key('back');
   await button('Resume').click();
   await button('Resume from 02:05').waitFor();
   await button('Play from Beginning').click();
   assert.equal(await page.evaluate(()=>actions.at(-1)),'play:1');
   await page.evaluate(()=>display(undefined,true));
   await page.waitForTimeout(120);
   await key('select');
   await button('Resume').click();
   assert.equal(await page.evaluate(()=>actions.at(-1)),'resume:0');
   await page.evaluate(()=>display('Always Start from the Beginning',true));
   await page.waitForTimeout(120);
   await key('select');
   await button('Play').click();
   assert.equal(await page.evaluate(()=>actions.at(-1)),'play:0');
   await page.evaluate(()=>display('Prompt'));
   await button('Open Feature A').first().waitFor();
   await button('Plex').first().click();
   await button('Settings').click();
   const prefs=button('Account Preferences');
   const reply=serial=>page.evaluate(serial=>display('Prompt',false,{
     kind:actions.at(-1),serial,labels:['autoSelectAudio=0']
   }),serial);
   for(let i=1;i<=3;i++){
     await prefs.click();
     await key('back');
     await reply(i);
     await prefs.waitFor();
     await prefs.click();
     await reply(10+i);
     await button('Auto-Select Audio').waitFor();
     await key('back');
     await prefs.waitFor();
   }
   await prefs.click();
   await reply(20);
   await button('Auto-Select Audio').click();
   await button('On').click();
   await button('Save On').click();
   assert.equal(await page.evaluate(()=>actions.at(-1)),'accountprefs:autoSelectAudio:1');
   await key('back');
   await reply(21);
   await prefs.waitFor();
   console.log('PASS account preferences Back during load, after load and during save');
   await button('Advanced').click();
   await button('Diagnostics').click();
   await button('Playback Diagnostics').click();
   const download=page.waitForEvent('download');
   await button('Save CSV').click();
   const file=await download;
   assert.equal(file.suggestedFilename(),'felzy-frames.csv');
   const csv=require('node:fs').readFileSync(await file.path(),'utf8');
   assert.match(csv,/^ms,posSec,startup,ongoing/);
   assert.match(csv,/,12,3,0,/);
   assert.doesNotMatch(csv,/PRIVATE|SECRET/);
   await button('Share by QR code').click();
   await page.getByText('Scan report 1 of 1',{exact:true}).waitFor();
   await key('back');
   await button('Save CSV').waitFor();
   console.log('PASS playback CSV, QR and Back');
   console.log('PASS resume choices, watched actions, information and Home reorder');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
