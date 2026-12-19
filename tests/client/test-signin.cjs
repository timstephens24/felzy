// Run against a disposable loopback fixture with no real accounts.
const assert=require('node:assert/strict');
const http=require('node:http');
const {openHome}=require('./open-home.cjs');

async function run() {
  let attempts=0,logouts=0;
  const fixture=http.createServer(async(req,res)=>{
    res.setHeader('Content-Type','application/json');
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
    const {page,closed}=await openHome(process.argv[2],true);
    try {
      page.setDefaultTimeout(8000);
      const url=page.url();
      const origin=new URL(url).origin;
      assert.equal((await fetch(url)).status,403);
      assert.equal((await page.request.get(origin+'/library')).status(),403);
      assert.equal((await page.request.post(origin+'/accounts',{headers:{Origin:'https://example.invalid'}})).status(),403);
      assert.equal((await page.request.get(origin+'/signin.js')).status(),403);
      await page.getByRole('button',{name:'Jellyfin',exact:true}).click();
      const server=page.getByLabel('Server address');
      const submit=page.getByRole('button',{name:'Sign in'});
      await server.fill('http://example.invalid');
      await page.getByLabel('Username').fill('tester');
      await submit.click();
      await page.getByText(/Check the HTTPS server/).waitFor();
      assert.equal(attempts,0);
      await server.fill('http://127.0.0.1:'+fixture.address().port);
      await submit.click();
      await page.getByText(/Check your username/).waitFor();
      await page.getByLabel('Password').fill('test & +');
      await submit.click();
      await page.getByTestId('home-home').waitFor();
      await page.getByTestId('shelf-0').getByLabel(/^Open Local video/).waitFor();
      assert.equal(page.url(),origin+'/jellyfin');
      assert.equal(attempts,2);
      await page.getByRole('button',{name:'Menu',exact:true}).click();
      await page.getByTestId('home-home').getByRole('button',{name:/^(Jellyfin|tester)$/i}).first().click();
      assert.equal(await page.getByLabel('Explore',{exact:true}).count(),0);
      assert.equal(await page.getByLabel('Switch Server',{exact:true}).count(),0);
      await page.getByLabel('Settings',{exact:true}).click();
      await page.getByLabel('Manage Servers',{exact:true}).click();
      await page.getByRole('button',{name:/^Sign out of/}).click();
      await page.getByRole('button',{name:'Sign out',exact:true}).click();
      await page.getByRole('button',{name:'Jellyfin',exact:true}).waitFor();
      assert.equal((await page.request.get(origin+'/library')).status(),403);
    } finally {
      await page.close();
      await closed;
    }
    assert.equal(logouts,1);
    console.log('PASS desktop sign-in, access checks, retry, Home and logout');
  } finally {
    fixture.close();
    fixture.closeAllConnections();
  }
}
run().catch(error=>{console.error(error);process.exitCode=1;});
