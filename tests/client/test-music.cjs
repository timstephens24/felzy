const {chromium}=require('playwright-core');
const assert=require('node:assert/strict');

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
    if(path==='/jellyfin')return route.fulfill({contentType:'text/html',path:'build/web/index.html'});
    if(path==='/app.js')return route.fulfill({contentType:'text/javascript',path:'build/web/app.js'});
    return route.fulfill({status:404});
  });
  for(const name of ['Jellyfin','Emby']){
    const id='fab-123';
    await page.route('**/library',r=>r.fulfill({json:{nav:[],name,scope:'music',layoutScope:name,view:'home',
      preferences:{resumeMusic:true,musicSession:JSON.stringify([name,'cf-6'])},
      libraries:['Records'],sectionKeys:[id],musicSections:[id],rows:[{title:'Recent',items}]}}));
    const requests=[];
    await page.route('**/music-page',r=>{
      const body=r.request().postData();
      requests.push(body);
      if(body.includes('GroupItemsIntoCollections=true')){
        const rows=body.endsWith(':0')?Array.from({length:51},(_,i)=>({Id:'a'+i,Type:'MusicAlbum',Name:'Loose Album'})):
          [{Id:'c10',Name:'Concerts',Type:'BoxSet',musicArt:'c10'}];
        return r.fulfill({json:rows.map(row=>JSON.stringify(row))});
      }
      const data=body.includes('artists~')?{Id:'fa-4',Name:'Ensemble',Type:'MusicArtist'}:
        body.includes('AlbumArtistIds=fa-4')?{Id:'be-5',Name:'Live Album',Type:'MusicAlbum',AlbumArtist:'Ensemble'}:
        {Id:'cf-6',Name:'Overture',Type:'Audio',RunTimeTicks:1230000000};
      return r.fulfill({json:[JSON.stringify({...data,musicArt:data.Id})]});
    });
    await page.goto('http://localhost/jellyfin');
    await button('Menu').waitFor();
    assert.equal(await button('Continue Listening').count(),0);
    await click('Menu');
    await click('Records');
    await click('Ensemble');
    await click('Live Album');
    await button('Overture').waitFor();
    assert.match(requests[0],/artists~ParentId=fab-123/);
    assert.match(requests[1],/ArtistIds=fa-4/);
    assert.match(requests[2],/AlbumIds=be-5&IncludeItemTypes=Audio/);
    await back();
    await button('Live Album').waitFor();
    await back();
    await click('Collections');
    await button('Concerts').waitFor();
    assert.equal(await button('Loose Album').count(),0);
    assert.match(requests.at(-1),/ParentId=fab-123.*IncludeItemTypes=MusicAlbum.*GroupItemsIntoCollections=true.*:50$/);
  }
  assert.deepEqual(errors,[]);
  console.log('PASS Jellyfin and Emby music browsing, artist, album, tracks and Back');
}
(async()=>{
  const browser=await chromium.launch({executablePath:process.argv[2]});
  try{await test(browser);}finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
