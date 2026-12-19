// Exercise repeated open/Back navigation with a large, in-memory library.
const {chromium}=require('playwright-core');
const assert=require('node:assert/strict');
(async()=>{
  const browser=await chromium.launch({executablePath:process.argv[2]});
  try{
    const page=await browser.newPage({viewport:{width:1440,height:810}});
    const failures=[];
    page.on('pageerror',e=>failures.push(e.message));
    page.setDefaultTimeout(7000);
    const items=Array.from({length:1500},(_,i)=>({title:'Feature '+i,kind:'movie',action:'item:'+i,art:String(i)}));
    await page.route('**/*',route=>{
      const path=new URL(route.request().url()).pathname;
      if(path==='/jellyfin')return route.fulfill({contentType:'text/html',path:'build/web/index.html'});
      if(path==='/app.js')return route.fulfill({contentType:'text/javascript',path:'build/web/app.js'});
      if(path==='/library'||path==='/section/1/0')return route.fulfill({json:{name:'Plex',scope:path,
        view:path==='/library'?'home':'collection',nav:[],libraries:['Movies'],sectionKeys:['1'],rows:[{title:'Movies',items}]}});
      return route.fulfill({status:404});
    });
    await page.goto('http://localhost/jellyfin');
    const click=name=>page.getByRole('button',{name,exact:true}).click();
    const cdp=await page.context().newCDPSession(page);
    await click('Menu');await click('Movies');
    const samples=[];
    for(let i=1;i<=40;i++){
      await click('Open Feature 0');
      await page.getByTestId('stream-details').waitFor();
      await page.keyboard.press('Backspace');
      await page.getByTestId('stream-details').waitFor({state:'detached'});
      if(i%10===0){
        await cdp.send('HeapProfiler.collectGarbage');
        samples.push({cycle:i,nodes:await page.locator('*').count(),heap:(await cdp.send('Runtime.getHeapUsage')).usedSize});
      }
    }
    console.log(samples);
    assert.deepEqual(failures,[]);
    assert(samples.at(-1).nodes<=samples[0].nodes+50);
    assert(samples.at(-1).heap<samples[0].heap+8*1024*1024);
  }finally{await browser.close();}
})();
