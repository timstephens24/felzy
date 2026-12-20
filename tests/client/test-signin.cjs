// Run against a disposable loopback fixture with no real accounts.
const assert=require('node:assert/strict');
const http=require('node:http');
const {openHome}=require('./open-home.cjs');

async function run() {
  let attempts=0,logouts=0,pollStarted,exchanges=0;
  const fixture=http.createServer(async(req,res)=>{
    res.setHeader('Content-Type','application/json');
    if(req.url==='/QuickConnect/Initiate')return res.end(JSON.stringify({Secret:'fixture',Code:'123456'}));
    if(req.url.startsWith('/QuickConnect/Connect?')){
      pollStarted(()=>res.end(JSON.stringify({Authenticated:true})));
      return;
    }
    if(req.url==='/Users/AuthenticateWithQuickConnect'){
      exchanges++;
      return res.end(JSON.stringify({AccessToken:'fixture-token',User:{Id:'other',Name:'other'}}));
    }
    if(req.url==='/Users/AuthenticateByName') {
      attempts++;
      let body='';
      for await(const chunk of req) body+=chunk;
      const {Username,Pw}=JSON.parse(body);
      if(Username==='tester' && Pw==='test & +') {
        return res.end(JSON.stringify({AccessToken:'fixture-token',User:{Id:'abc'}}));
      }
      res.writeHead(401);
      return res.end();
    }
    if(!req.headers.authorization?.includes('Token="fixture-token"')) {
      res.writeHead(403);
      return res.end();
    }
    if(req.url==='/Sessions/Logout') logouts++;
    res.end(JSON.stringify({Items:[{Id:'abc',Name:'Local video',Type:'Video'}]}));
  });
  await new Promise(resolve=>fixture.listen(0,'127.0.0.1',resolve));
  try {
    let approve,stalled,cancelled=false;
    const {page,closed}=await openHome(process.argv[2],true,{
      close(){},
      request(account,command,res){
        if(command==='list'&&!stalled){stalled=res;return;}
        if(command==='cancel'){cancelled=true;stalled.end();return res.end();}
        const status=value=>res.end(JSON.stringify({states:{trakt:value,mal:'disconnected',simkl:'disconnected',mdblist:'disconnected',anilist:'disconnected',seerr:approve?'connected':'disconnected'}})+'\n');
        if(command.startsWith('connect:seerr:')){
          const data=JSON.parse(command.slice('connect:seerr:'.length));
          assert.deepEqual(data,{server:'http://192.168.1.25:5055/requests',method:'plex',confirmHttp:true});
          stalled=res;
          res.write(JSON.stringify({id:'plex',url:'plex.tv/link',qr:'https://example.test/link',code:'SEER'})+'\n');
          return;
        }
        if(/^connect:(mal|simkl|mdblist|anilist)$/.test(command)){
          stalled=res;
          res.write(JSON.stringify({id:command.slice(8),qr:'https://example.test/link?session=PRIVATE_TEST'})+'\n');
          return;
        }
        if(command==='connect:trakt'){
          res.write(JSON.stringify({id:'trakt',qr:'https://trakt.tv/activate/TEST',url:'https://trakt.tv/activate',code:'TEST'})+'\n');
          approve=()=>status('connected');
        }else if(command==='seerr:browse:1:')res.end(JSON.stringify({titles:[
          {id:42,title:'Fixture Film',type:'movie',status:'unknown'}]})+'\n');
        else if(command==='seerr:request:42:movie')res.end(JSON.stringify({requested:'pending'})+'\n');
        else status('disconnected');
      }
    });
    try {
      page.setDefaultTimeout(8000);
      const url=page.url();
      const origin=new URL(url).origin;
      assert.equal((await fetch(url)).status,403);
      assert.equal((await page.request.get(origin+'/library')).status(),403);
      assert.equal((await page.request.post(origin+'/accounts',{headers:{Origin:'https://example.invalid'}})).status(),403);
      assert.equal((await page.request.get(origin+'/signin.js')).status(),403);
      // Intercept both the pairing service and external window. No real link or token.
      async function linkPlex(){
        let issued=0,approved=false;
        const route=async r=>{
          const action=new URLSearchParams(r.request().postData()).get('action');
          if(action==='link')return r.fulfill({json:{code:++issued===1?'ABCD':'EFGH'}});
          if(action==='poll')return r.fulfill({json:approved?{servers:['Fixture Plex']}:{waiting:true}});
          return r.continue();
        };
        await page.route('**/accounts',route);
        const target='https://www.plex.tv/link/?pin=';
        await page.context().route('https://www.plex.tv/**',r=>r.fulfill({body:'Fixture'}));
        const start=page.url();
        await page.getByRole('button',{name:'Plex',exact:true}).click();
        for(const code of ['ABCD','EFGH']){
          const link=page.getByRole('link',{name:'plex.tv/link'});
          await link.waitFor();
          assert.equal(await link.getAttribute('href'),target+code);
          await page.getByLabel('Scan to link Plex').waitFor();
          const popup=page.context().waitForEvent('page');
          await link.click();
          const browser=await popup;
          await browser.waitForURL(target+code);
          await browser.close();
          assert.equal(page.url(),start);
          if(code==='ABCD')await page.getByText('Get a New Code',{exact:true}).click();
        }
        approved=true;
        await page.getByText('Fixture Plex',{exact:true}).waitFor();
        assert.equal(issued,2);
        await page.unroute('**/accounts',route);
        await page.reload();
      }
      await linkPlex();
      await page.getByRole('button',{name:'Emby',exact:true}).click();
      assert.equal(await page.getByLabel('Server address').isVisible(),false);
      await page.getByRole('button',{name:'Use Server'}).click();
      await page.getByLabel('Server address').waitFor();
      await page.getByRole('button',{name:'Cancel',exact:true}).click();
      await page.getByRole('button',{name:'Jellyfin',exact:true}).click();
      const server=page.getByLabel('Server address');
      const submit=page.getByRole('button',{name:'Sign in'});
      await server.fill('http://example.invalid');
      assert.equal(await page.getByLabel('Username').isVisible(),false);
      await submit.click();
      await page.getByText(/For HTTP, use a private IP/).waitFor();
      assert.equal(attempts,0);
      await server.fill('http://127.0.0.1:'+fixture.address().port);
      async function cancelPendingLogin(){
        let started;
        const pending=new Promise(resolve=>started=resolve);
        pollStarted=started;
        const pollDone=page.waitForResponse(r=>r.request().postData()?.includes('action=quickPoll'));
        await page.getByRole('button',{name:'Quick Connect',exact:true}).click();
        let timer;
        const timeout=new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('No Quick Connect poll')),7000);});
        const release=await Promise.race([pending,timeout]).finally(()=>clearTimeout(timer));
        const canceled=page.waitForResponse(r=>r.url()===origin+'/accounts/quick-cancel');
        await page.getByRole('button',{name:'Cancel',exact:true}).click();
        assert.equal((await canceled).status(),204);
        release();
        await pollDone;
        assert.equal(exchanges,0);
      }
      await cancelPendingLogin();
      assert.equal((await page.request.get(origin+'/library')).status(),403);
      await submit.click();
      await page.getByLabel('Username').fill('tester');
      await submit.click();
      await page.getByText(/Check your username/).waitFor();
      await page.getByLabel('Password').fill('test & +');
      await submit.click();
      await page.getByTestId('home-home').waitFor();
      await page.getByTestId('shelf-0').getByLabel(/^Open Local video/).waitFor();
      assert.equal(page.url(),origin+'/jellyfin');
      assert.equal(attempts,2);
      async function manageServers(shortcut=false){
        await page.getByRole('button',{name:'Menu',exact:true}).click();
        await page.getByTestId('home-home').getByRole('button',{name:/^(Jellyfin|tester)$/i}).first().click();
        if(!approve)assert.equal(await page.getByLabel('Explore',{exact:true}).count(),0);
        const switcher=page.getByLabel('Manage Servers',{exact:true});
        await switcher.waitFor();
        if(shortcut)return switcher.click();
        await page.getByLabel('Settings',{exact:true}).click();
        if(!approve){
          const select=name=>page.getByLabel(name,{exact:true}).click();
          const pending=page.waitForRequest(r=>r.url()===origin+'/services'&&r.postData()==='list');
          await select('Services');
          await pending;
          // A hung provider must not serialize the Home route or trap the user.
          const home=await page.request.get(origin+'/library',{timeout:3000});
          assert.equal(home.status(),200);
          await page.keyboard.press('Escape');
          await select('Services');
          assert.equal(cancelled,true);
          await select('Seerr · Disconnected');
          await page.getByText('Connect Seerr',{exact:true}).waitFor();
          assert.equal(await page.getByRole('textbox').count(),0);
          await select('Server address');
          await page.getByRole('textbox',{name:'Server address'}).fill('http://192.168.1.25:5055/requests');
          await page.keyboard.press('Enter');
          await select('Continue');
          await page.getByLabel('Local account',{exact:true}).waitFor();
          await select('Plex');
          await page.getByText('SEER',{exact:true}).waitFor();
          await page.keyboard.press('Escape');
          for(const tracker of ['MyAnimeList','Simkl','MDBList','AniList']){
            await select(tracker+' · Disconnected');
            await page.getByLabel('Scan to connect '+tracker).waitFor();
            assert(!(await page.locator('body').innerText()).includes('PRIVATE_TEST'));
            await page.keyboard.press('Escape');
            await page.getByLabel(tracker+' · Disconnected',{exact:true}).waitFor();
          }
          await select('Trakt · Disconnected');
          await page.getByText('TEST',{exact:true}).waitFor();
          await page.getByLabel('Scan to connect Trakt').waitFor();
          approve();
          await select('Trakt · Connected');
          for(const label of ['Real-time scrobbling · Off','Sync watched status · Off','Library Filter','Server Filter'])
            await page.getByLabel(label,{exact:true}).waitFor();
          await select('Server Filter');
          await page.getByLabel('Save',{exact:true}).waitFor();
          await page.keyboard.press('Escape');
          await select('Sign Out');
          await page.getByLabel('Trakt · Disconnected',{exact:true}).waitFor();
          await select('Seerr · Connected');
          await select('Manage Seerr Explore Sections');
          await page.getByText('Upcoming Series',{exact:true}).first().waitFor();
          await page.keyboard.press('Escape');
          await select('Browse and Search');
          await select('Fixture Film · Movie');
          await select('Request Movie');
          await page.getByText('Request status',{exact:true}).waitFor();
          await page.getByText('pending',{exact:true}).waitFor();
          await page.keyboard.press('Escape');
          await page.getByLabel('Search',{exact:true}).last().waitFor();
          await page.keyboard.press('Escape');
          await page.getByLabel('Browse and Search',{exact:true}).waitFor();
          await page.keyboard.press('Escape');
          await page.getByLabel('Seerr · Connected',{exact:true}).waitFor();
          await page.keyboard.press('Escape');
          console.log('PASS stalled provider cancellation, Home, Trakt approval, sign-out and Seerr request confirmation');
        }
        await page.keyboard.press('Escape');
        await switcher.click();
      }
      await manageServers();
      await page.getByRole('button',{name:'Add Server',exact:true}).click();
      await linkPlex();
      console.log('PASS Plex first login and Add Server, fresh codes and automatic approval');
      await manageServers(true);
      await page.getByRole('button',{name:'Add Server',exact:true}).click();
      await page.getByRole('button',{name:'Jellyfin',exact:true}).click();
      await page.locator('select[name=protocol]').selectOption('http');
      await page.locator('input[name=server]').fill('127.0.0.1:'+fixture.address().port);
      await cancelPendingLogin();
      const saved=await page.request.post(origin+'/accounts',{headers:{Origin:origin},form:{action:'list'}});
      assert.equal((await saved.json()).list.length,1);
      await page.reload();
      await manageServers();
      await page.getByRole('button',{name:'Add Server',exact:true}).click();
      await page.getByRole('button',{name:'Emby',exact:true}).click();
      await page.route('**/accounts',route=>route.fulfill({status:401,body:'{}'}),{times:1});
      const username=page.locator('input[name=username]'),password=page.locator('input[name=password]');
      await username.fill('fixture');
      await password.fill('fixture-password');
      await page.getByRole('button',{name:'Sign In',exact:true}).click();
      await page.getByText(/Unable to connect/).waitFor();
      assert.equal(await password.inputValue(),'');
      assert.equal(await username.inputValue(),'fixture');
      await page.getByRole('button',{name:'Cancel',exact:true}).click();
      await page.reload();
      await manageServers();
      await page.getByRole('button',{name:/^Jellyfin ·/}).first().click();
      assert.equal(await page.getByLabel('Switch to Server',{exact:true}).count(),0);
      await page.getByLabel('Log out of Server',{exact:true}).click();
      await page.getByRole('button',{name:'Log Out',exact:true}).click();
      await page.getByRole('button',{name:'Jellyfin',exact:true}).waitFor();
      assert.equal((await page.request.get(origin+'/library')).status(),403);
      const account=async(action,params={})=>{
        const response=await page.request.post(origin+'/accounts',{headers:{Origin:origin},form:{action,...params}});
        assert.equal(response.status(),200);
        return response.json();
      };
      for(const service of ['Jellyfin','Emby'])await account('login',{service,server:'http://127.0.0.1:'+fixture.address().port,username:'tester',password:'test & +'});
      const {labels}=await account('servers');
      await account('forgetserver',{index:labels.findIndex(x=>x.startsWith('Emby'))});
      await page.goto(origin+'/jellyfin');
      await page.getByText('Select Server',{exact:true}).waitFor();
      assert.equal((await page.request.get(origin+'/library')).status(),403);
      await page.getByRole('button',{name:/^Jellyfin ·/}).click();
      await page.getByTestId('home-home').waitFor();
    } finally {
      await page.close();
      await closed;
    }
    assert.equal(logouts,2);
    console.log('PASS desktop sign-in, access checks, retry, Home and logout');
  } finally {
    fixture.close();
    fixture.closeAllConnections();
  }
}
run().catch(error=>{console.error(error);process.exitCode=1;});
