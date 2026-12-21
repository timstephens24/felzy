const {chromium}=require('playwright-core');
const assert=require('node:assert/strict');
const {library}=require('./library.cjs');
const http=require('node:http');
const {releaseInfo,aboutItems}=require('./releases');
for(const platform of ['android','ios','tvos','unknown']){
  assert.deepEqual(aboutItems('Installed',platform),['Installed','Third-Party Licenses']);
}
assert.deepEqual(aboutItems('Installed','web'),['Installed','Check for Updates','Release Notes','Third-Party Licenses']);
const {languageMatches}=require('./preferences');
const versions=[{tag_name:'1.0.0-beta.6.10',prerelease:true,body:'Example notes'},
  {tag_name:'1.0.0-beta.7',draft:true},{tag_name:'0.9.46'}];
assert.equal(releaseInfo(versions,'1.0.0-beta.6.2').newer,true);
assert.equal(releaseInfo(versions,'1.0.0-beta.6.10').newer,false);
assert.equal(releaseInfo(versions,'0.9.46').available.length,1);
assert.deepEqual(languageMatches(['French','German'],'deu'),[{label:'German',index:1}]);

async function check(browser,service){
  const media={Id:'abc',Type:'Movie',Name:'Test film',CommunityRating:7.4,CriticRating:83};
  const server=http.createServer((req,res)=>{
    const full=req.url==='/Users/def/Items/abc';
    if(service==='Emby'&&!full&&req.url.includes('/Items')&&
      !req.url.includes('CommunityRating,CriticRating'))return res.end(JSON.stringify({Items:[]}));
    res.end(JSON.stringify(full?{...media,CommunityRating:8.1,CriticRating:95}:
      {Items:[media,{...media,Id:'def',CommunityRating:null,CriticRating:101},
        {...media,Id:'ccc',CommunityRating:0,CriticRating:0}]}));
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const page=await browser.newPage({viewport:{width:1440,height:810}});
  page.setDefaultTimeout(5000);
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  try{
    const client=library({base:'http://127.0.0.1:'+server.address().port,userId:'def',token:'fixture',device:'test',service},{});
    const model=await client.browse('/library');
    const [card,missing,zero]=model.rows[0].items;
    assert.deepEqual(card.ratings,{community:7.4,critic:8.3});
    assert.deepEqual(missing.ratings,{});
    assert.deepEqual(zero.ratings,{community:0,critic:0});
    const details=await client.browse('/metadata/abc');
    assert.deepEqual(details.full.ratings,{community:8.1,critic:9.5});
    let offline=false;
    await page.route('**/*',route=>{
      const path=new URL(route.request().url()).pathname;
      if(path==='/jellyfin')return route.fulfill({contentType:'text/html',path:'build/web/index.html'});
      if(path==='/app.js')return route.fulfill({contentType:'text/javascript',path:'build/web/app.js'});
      if(path==='/library')return route.fulfill({json:{...model,providerTools:true,profileName:'Viewer',appVersion:'1.0.0-beta.6.2'}});
      if(path==='/metadata/abc')return route.fulfill({json:details});
      if(path==='/releases')return offline?route.abort():route.fulfill({json:versions});
      if(path==='/preferences')return route.fulfill({json:{}});
      return route.fulfill({status:404});
    });
    await page.goto('http://localhost/jellyfin');
    const click=name=>page.getByRole('button',{name,exact:true}).first().click();
    const visible=text=>page.getByText(text,{exact:true}).first().waitFor();
    const back=()=>page.keyboard.press('Escape');
    await visible('7.4');await visible('83%');
    await click('Open Test film');
    await visible('8.1');await visible('95%');
    await back();
    await click('Menu');await click('Viewer');await click('Settings');
    await click('Subtitles');await click('Preferred Subtitles');await click('Search languages');
    await page.getByRole('textbox').fill('fre');
    await click('Continue');await click('French');await back();
    await click('About');await click('Third-Party Licenses');
    await page.keyboard.press('Enter');
    await page.getByTestId('info-panel').waitFor();
    await back();await back();await click('Check for Updates');await visible('Update Available');
    await back();await click('Release Notes');await click('1.0.0-beta.6.10');await visible('Example notes');
    await back();await back();offline=true;
    await click('Check for Updates');await visible('Could Not Check Releases');
    assert.deepEqual(errors,[]);
    console.log('PASS',service,'Home, Details, languages, notices, updates, offline');
  }finally{await page.close();server.close();}
}
(async()=>{
  const browser=await chromium.launch({executablePath:process.argv[2]});
  try{for(const service of ['Jellyfin','Emby'])await check(browser,service);}
  finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
