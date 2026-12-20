// Exercise the account bundle with a mock PIN and server names. No external requests.
const assert=require('node:assert/strict');
const {chromium}=require('playwright-core');
const fs=require('node:fs');
(async()=>{
  const browser=await chromium.launch({executablePath:process.argv[2]});
  try{
    const page=await browser.newPage({viewport:{width:1280,height:720}});
    page.setDefaultTimeout(6000);
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    let chosen,requests=0,release;
    const pending=new Promise(resolve=>{release=resolve;});
    await page.route('**/*',route=>{
      const req=route.request(),url=new URL(req.url());
      assert.equal(url.origin,'http://localhost');
      if(url.pathname==='/account')return route.fulfill({contentType:'text/html',body:fs.readFileSync('account.html')});
      if(url.pathname==='/account.js')return route.fulfill({contentType:'text/javascript',body:fs.readFileSync('build/web/account.js')});
      if(url.pathname!=='/accounts')return route.abort();
      const params=new URLSearchParams(req.postData());
      const action=params.get('action');
      if(action==='embyLogin'){
        assert.equal(params.get('server'),'');
        assert.equal(params.get('username'),'viewer');
        return route.fulfill({json:{emby:['Living Room','Studio']}});
      }
      if(action==='embySelect'){
        chosen=params.get('index');
        return route.fulfill({status:401,body:'{}'});
      }
      if(action==='connect')chosen=params.get('index');
      if(action==='link'&&!requests)return pending.then(()=>route.fulfill({json:{code:++requests===1?'AB12':'6TWW'}}));
      return route.fulfill({json:action==='list'?{list:[]}:action==='link'?{code:++requests===1?'AB12':'6TWW'}:
        {servers:['Cinema','Family Room','Media Library','Home Theater','Archive','Studio','Office']}});
    });
    await page.goto('http://localhost/account');
    const button=name=>page.getByRole('button',{name,exact:true});
    await button('Plex').click();
    const busy=page.getByText('Connecting to Plex…',{exact:true}).last();
    await busy.waitFor();
    for(const [width,height] of [[1280,720],[1200,860],[1920,1080]]){
      await page.setViewportSize({width,height});
      await page.waitForFunction(([w,h])=>[...document.querySelectorAll('*')].some(item=>{
        if(item.children.length||item.textContent!=='Connecting to Plex…')return false;
        const r=item.getBoundingClientRect();
        return Math.abs(r.x+r.width/2-w/2)<2&&Math.abs(r.y+r.height/2-h/2)<2;
      }),[width,height]);
    }
    await page.screenshot({path:'build/centered-loading.png'});
    await page.setViewportSize({width:1280,height:720});
    release();
    await button('Get a New Code').click();
    await page.getByText('Waiting for approval').waitFor();
    assert.equal(requests,2);
    await page.screenshot({path:'build/link68.png'});
    await button('Cinema').waitFor();
    await page.keyboard.press('ArrowDown');
    await page.screenshot({path:'build/servers68.png'});
    for(let i=0;i<5;i++)await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await button('Cinema').waitFor();
    assert.equal(chosen,'6');
    await page.keyboard.press('Escape');
    await button('Plex').waitFor();
    await button('Emby').click();
    await page.getByRole('heading',{name:'Emby Connect'}).waitFor();
    await page.getByLabel('Email or Username').fill('viewer');
    await page.getByLabel('Password').fill('fixture');
    await button('Sign In').click();
    await page.getByRole('heading',{name:'Select Server'}).waitFor();
    await button('Studio').click();
    await page.getByText(/Unable to connect/).waitFor();
    assert.equal(chosen,'1');
    await button('Use Server').click();
    await page.getByRole('heading',{name:'Sign In to Emby'}).waitFor();
    assert.equal(await page.getByLabel('Password').inputValue(),'');
    await page.keyboard.press('Escape');
    await button('Jellyfin').click();
    await page.getByRole('heading',{name:'Sign In to Jellyfin'}).waitFor();
    assert.equal(await page.getByLabel('Password').count(),0);
    await page.getByLabel('Server address').fill('https://demo.local:8920');
    await button('Sign In').click();
    await page.getByLabel('Username').waitFor();
    assert.equal(await page.getByLabel('Port',{exact:true}).inputValue(),'8920');
    await button('Cancel').click();
    await button('Plex').waitFor();
    assert.deepEqual(errors,[]);
    console.log('Link refresh, server scrolling, selection and Back passed');
  }finally{await browser.close();}
})();
