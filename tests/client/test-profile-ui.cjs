const {chromium}=require('playwright-core');
const assert=require('node:assert/strict');
const web=process.argv[3]||'build/web';

async function test(browser){
  const page=await browser.newPage({viewport:{width:1440,height:810}});
  page.setDefaultTimeout(5000);
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  const items=[{title:'Movie',kind:'movie',action:'item:0',art:'1'}];
  const button=name=>page.getByRole('button',{name,exact:false});
  const click=name=>button(name).click();
  const back=()=>page.keyboard.press('Escape');
  await page.route('**/*',route=>{
    const path=new URL(route.request().url()).pathname;
    if(path==='/jellyfin')return route.fulfill({contentType:'text/html',path:web+'/index.html'});
    if(path==='/app.js')return route.fulfill({contentType:'text/javascript',path:web+'/app.js'});
    return route.fulfill({status:404});
  });
  const vault={localProfiles:"",saveLocalProfiles(data){this.localProfiles=data;}};
  const {profileRequest}=require('./profile-host.cjs');
  await page.route('**/library',r=>r.fulfill({json:{nav:[],name:'Plex',scope:'demo',layoutScope:'a',view:'home',
    profileHost:true,profileName:'Account',preferences:{},libraries:['Films'],rows:[{title:'Recent',items}]}}));
  const calls=[];
  let releasePoll,started,endpoint;
  const held=new Promise(resolve=>{releasePoll=resolve;});
  const polling=new Promise(resolve=>{started=resolve;});
  await page.route('**/local-profiles',async r=>{
    const msg=r.request().postDataJSON();
    // Exercise the serialized response returned by Android and Apple.
    if(msg.op==='sync'){
      calls.push([msg.transport,msg.action]);
      if(msg.action==='connect')endpoint=msg.address;
      if(msg.action==='status'){started();await held;}
      const reply=msg.action==='list'?{addresses:['local'],peers:[],temporary:true}:
        msg.action==='listen'?{address:'local'}:msg.action==='status'?{code:'1234567890'}:{closed:true};
      return r.fulfill({contentType:'application/json',body:JSON.stringify(JSON.stringify(reply))});
    }
    const result=await profileRequest(vault,msg);
    return r.fulfill({contentType:'application/json',body:JSON.stringify(result)});
  });
  await page.route('**/preferences',r=>r.fulfill({status:204}));
  await page.goto('http://localhost/jellyfin');
  const menu=async name=>{
    await click('Menu');await click(name);await click('Local profiles');
  };
  try{
    await menu('Account');
    await click('Create profile');
    await page.locator('input').nth(0).fill('Casey');
    await page.locator('input').nth(1).fill('4729');
    await page.locator('input').nth(2).fill('4729');
    await click('Save');
    await menu('Casey');
    await click('Sync profiles');
    await click('Host on local');
    await page.getByText(/Waiting for a connection/).waitFor();
    await Promise.race([polling,page.waitForTimeout(3000).then(()=>{throw Error('No status poll');})]);
    assert.equal(await page.getByText('Saving…').count(),0);
    assert(await button('Cancel').isEnabled());
    const cancelled=page.waitForRequest(r=>r.url().endsWith('/local-profiles')&&r.postDataJSON().action==='cancel');
    await click('Cancel');
    await cancelled;
    const returned=page.waitForResponse(r=>r.url().endsWith('/local-profiles')&&r.request().postDataJSON().action==='status');
    releasePoll();
    await returned;
    await button('Sync profiles').waitFor();
    assert.deepEqual(calls.slice(0,2),[['portable','list'],['portable','listen']]);
    await click('Sync profiles');
    await click('Host on local');
    await page.getByText(/Waiting for a connection/).waitFor();
    const disconnected=page.waitForRequest(r=>r.url().endsWith('/local-profiles')&&r.postDataJSON().action==='cancel');
    await page.evaluate(()=>{
      Object.defineProperty(document,'visibilityState',{configurable:true,value:'hidden'});
      document.dispatchEvent(new Event('visibilitychange'));
      delete document.visibilityState;
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await disconnected;
    await button('Sync profiles').waitFor();
    await page.waitForTimeout(850);
    assert.equal(calls.filter(([,action])=>action==='cancel').length,2);
    assert.equal(calls.at(-1)[1],'cancel');
    for(const [mode,port] of [['Desktop pairing',48642],['Sync profiles',48641]]){
      await click(mode);
      await page.getByLabel('IP address (port '+port+' unless specified)').fill('192.168.1.5');
      await page.getByRole('button',{name:'Connect',exact:true}).click();
      await page.getByText('Connection closed.',{exact:true}).waitFor();
      assert.equal(endpoint,'192.168.1.5:'+port);
      await button('Desktop pairing').waitFor();
    }
    await click('Casey');
    await click('Lock now');
    await page.reload();
    await click('Casey');
    await page.locator('input').fill('0001');
    await click('Unlock');
    await page.getByText('Incorrect PIN.').waitFor();
    await page.locator('input').fill('4729');
    await click('Unlock');
    await button('Menu').waitFor();
  }catch(e){console.error(await page.locator('body').innerText(),errors);throw e;}
  assert.deepEqual(errors,[]);
  console.log('PASS create, switch, lock, restart, incorrect PIN and unlock in desktop UI');
}
(async()=>{
  const browser=await chromium.launch({executablePath:process.argv[2]});
  try{await test(browser);}finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
