// Run the Android TV React entry point with a controllable native library request.
const {chromium}=require('playwright-core');
const assert=require('node:assert/strict');
const source=require('fs').readFileSync('../index.js','utf8')
  .replace(/import {AppRegistry,[^;]+;/,`
    import {View,useWindowDimensions} from 'react-native';
    import {createRoot} from 'react-dom/client';
    const AppRegistry={registerComponent(name,get){const Lab=get();createRoot(document.getElementById('root')).render(<Lab keyChannel="labKey-active"/>);}};
    const AppState={addEventListener(){return {remove(){}}}};
    const BackHandler={addEventListener(){return {remove(){}}}};
    const DeviceEventEmitter={addListener(name,callback){window.channel=name;window.key=callback;return {remove(){}}}};
    const requireNativeComponent=()=>({handle})=><span data-handle={handle}/>;
    window.warmed=[];
    window.paints=[];
    const GridProbe=props=>{window.paints.push(props.item.art);return <GridImage {...props}/>;};
    const NativeModules={Transport:{async profileRequest(request){if(JSON.parse(request).op==='read')return '';throw Error('Unexpected profile request');},report(){},homeLogo(){return 0;},homeArt(v,i){return i===0&&!window.ready?0:i+1;},scene(action){
      if(action.startsWith('page:'))window.request=action;
      if(action==='paint:2')return 'paint';
      if(action==='library:0')window.busy=true;
      if(action==='back'&&window.busy){window.cancelled=true;window.busy=false;}
      if(window.busy)return 'library-loading';
      if(window.finished)return JSON.stringify({...model,version:2,view:'collection',rows:[{title:'Movies',items:Array.from({length:1394},(_,i)=>({title:'Orbit '+i,kind:'movie',mediaId:'movie:'+i,art:i,action:'item:'+i}))}]});
      return action==='paint:1'?'paint':JSON.stringify(model);
    }}};
    const model={name:'Plex',version:1,scope:'movies',nav:[],libraries:['Movies'],view:'home',
      rows:[{title:'Movies',items:[{title:'Orbit',action:'item:0'}]}]};
  `)
  .replace("import Home from './portable/Home';",`
    import ActualHome from './portable/Home';
    function Home(props){
      window.openLibrary=()=>props.dispatch('library:0');
      React.useEffect(()=>{if(!window.finished)props.input.current=key=>window.keys.push(key);});
      return <ActualHome {...props} gridImage={GridProbe} warmPoster={warm}/>;
    }
    const warm=item=>window.warmed.push(item.art);
    window.keys=[];
  `);
(async()=>{
 const js=require('esbuild').buildSync({stdin:{contents:source,resolveDir:require('path').resolve(__dirname,'..'),loader:'jsx'},
   bundle:true,write:false,loader:{'.js':'jsx','.png':'dataurl'},nodePaths:require.resolve.paths('react'),
   // The Android and portable toolchains can both be installed. The
   // browser fixture must resolve hooks against react-dom's own React.
   alias:{react:require.resolve('react'),'react-native':'react-native-web'},define:{global:'globalThis','process.env.NODE_ENV':'"production"'}}).outputFiles[0].text;
 const browser=await chromium.launch({executablePath:process.argv[2]});
 try{
   const page=await browser.newPage();
   page.setDefaultTimeout(4000);
   page.on('pageerror',e=>console.error(e.message));
   await page.setContent('<div id="root" style="height:100vh;display:flex"></div>');
   await page.addScriptTag({content:js});
   await page.waitForFunction(()=>window.openLibrary&&window.key);
   await page.evaluate(()=>{openLibrary();for(const k of ['up','left','right','down','select','context',''])key(k);});
   await page.getByTestId('library-wait').waitFor();
   assert.equal(await page.getByTestId('library-spinner').count(),0);
   await page.getByTestId('library-spinner').waitFor();
   await page.evaluate(()=>key('back'));
   await page.getByTestId('library-wait').waitFor({state:'detached'});
   assert.deepEqual(await page.evaluate(()=>[window.cancelled,keys]),[true,[]]);
   await page.evaluate(()=>{key('down');openLibrary();key('up');window.busy=false;window.finished=true;key('');});
   await page.getByTestId('home-collection').waitFor();
   await page.waitForTimeout(260);
   assert.equal(await page.getByTestId('library-spinner').count(),0);
   assert.deepEqual(await page.evaluate(()=>keys),['down']);
   await page.waitForFunction(()=>warmed.length>0);
   const before=await page.evaluate(()=>[...paints]);
   assert.ok(before.length>1&&before.length<50);
   assert.ok(!before.includes(await page.evaluate(()=>warmed[0])));
   await page.evaluate(()=>{window.ready=true;key('');});
   await page.locator('[data-handle="1"]').waitFor({state:'attached'});
   await page.evaluate(()=>{paints.length=0;key('right');});
   await page.waitForFunction(()=>paints.length>0);
   assert.deepEqual(await page.evaluate(()=>paints),[0,1]);
   // A one-row viewport change must not mount a new row during the key press.
   for(let n=0;n<3;n++){
     await page.evaluate(()=>{paints.length=0;key('down');});
     await page.waitForFunction(()=>paints.length>=2);
     assert.equal(await page.evaluate(()=>paints.length),2);
     await page.waitForTimeout(260);
   }
   assert.equal(await page.evaluate(()=>window.channel),'labKey-active');
   await page.evaluate(()=>key('select'));
   await page.getByRole('button',{name:'Play',exact:true}).click();
   await page.waitForFunction(()=>window.request);
   const request=await page.evaluate(()=>window.request);
   assert.match(request,/^page:2:media:movie%3A(\d+):play:\1$/);
   console.log('PASS root-specific input channel and ID-bound playback request');
   console.log('PASS bounded grid, background poster warmup, late images and two-tile focus update');
   console.log('PASS immediate input lock, repaint, delayed spinner, cancellation and fast completion');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
