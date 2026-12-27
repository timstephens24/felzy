// Exercise the live renderer without credentials or a network connection.
const {chromium}=require('playwright-core');
const assert=require('node:assert/strict');

async function combinedServers(browser) {
  const {accounts}=require('./accounts.cjs');
  const {serve}=require('./live.cjs');
  const list=['One','Two','Offline'].map((label,i)=>({service:'Emby',label:'Emby · '+label,
    device:'test'+i,userId:'abc',base:'https://'+label.toLowerCase()+'.invalid',token:'fixture'+i}));
  list.push({service:'Jellyfin',label:'Jellyfin · Three',device:'test3',userId:'aa',base:'https://three.invalid',token:'fixture3'},
    {service:'Plex',label:'Plex · Four',device:'test4',userId:'server',base:'https://four.invalid',token:'fixture4'});
  const vault=accounts({active:list[0].device,list},()=>{});
  let taskState='Idle';
  const original=global.fetch,requests=[];
  global.fetch=async(url,opts)=>{
    const {hostname,pathname,searchParams}=new URL(url);
    const source=list.find(a=>a.base==='https://'+hostname);
    if(!source||source===list[2])throw Error('Offline');
    requests.push([source,pathname,searchParams.get('ParentId'),opts.headers['X-Emby-Token']||opts.headers['X-Plex-Token']]);
    if(pathname==='/Users/abc')return Response.json({Id:'abc',Policy:{IsAdministrator:true}});
    if(pathname==='/ScheduledTasks')return Response.json([{Id:'abc',Name:'Library scan',State:taskState}]);
    if(pathname==='/ScheduledTasks/Running/abc'&&source===list[0]&&opts.method==='POST'){
      taskState='Running';
      return new Response(null,{status:204});
    }
    if(pathname==='/butler')return Response.json({MediaContainer:{ButlerTask:[{name:'BackupDatabase',title:'Back up database'}]}});
    if(source.service==='Plex'){
      const movie={title:'Fourth',type:'movie',ratingKey:'123',librarySectionID:1};
      return Response.json({MediaContainer:{Directory:[{key:'1',type:'movie',title:'Films'}],Metadata:[movie],Hub:[]}});
    }
    if(source.service==='Jellyfin'){
      if(pathname.endsWith('/Views'))return Response.json({Items:[{Id:'a',Name:'Films'}]});
      return Response.json({Items:[{Id:'123',Name:'Third',Type:'Movie',UserData:{}}]});
    }
    const item={Name:source===list[0]?'First':'Second',Id:'123',Type:'Movie',UserData:{}};
    if(pathname.endsWith('/Views'))return Response.json({Items:[{Id:'a',Name:'Movies'},{Id:'b',Name:'Kids'}]});
    if(pathname.endsWith('/Items/123'))return Response.json(item);
    return Response.json({Items:searchParams.get('ParentId')==='b'?[]:[item]});
  };
  const secret='a'.repeat(48),server=await serve(secret,'build/web',vault);
  const page=await browser.newPage({viewport:{width:1440,height:810}});
  const origin='http://127.0.0.1:'+server.port;
  const button=name=>page.getByRole('button',{name,exact:true}).first();
  const click=name=>button(name).click();
  page.setDefaultTimeout(4500);
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  try{
    await page.context().addCookies([{name:'lab',value:secret,url:origin}]);
    await page.goto(origin+'/jellyfin');
    await button('Open First').waitFor();
    assert.ok(requests.every(([source])=>source===list[0]));
    await click('Menu');
    await click('One');
    await click('Manage Servers');
    await click('Emby · One');
    await click('Scheduled Tasks');
    await click('Library scan · Idle');
    await page.getByText('Start Library scan on Emby · One?',{exact:true}).waitFor();
    await click('Cancel');
    assert.equal(taskState,'Idle');
    await click('Library scan · Idle');
    await click('Start');
    await button('Library scan · Running').waitFor();
    await page.reload();
    await button('Open First').waitFor();
    if(!await button('One').isVisible())await click('Menu');
    await click('One');
    await click('Home sources');
    await click('Combine servers · Off');
    await click('Apply');
    await button('Open Second').waitFor();
    await button('Open Third').waitFor();
    await button('Open Fourth').waitFor();
    if(!await button('Two').isVisible())await click('Menu');
    await click('Two');
    await button('Movies').waitFor();
    await button('Kids').waitFor();
    await page.keyboard.press('Escape');
    if(!await button('One').isVisible())await click('Menu');
    await click('One');
    await click('Edit Home Sections');
    await page.getByText(/Emby · Two · (Continue Watching|Recently Added)/).first().waitFor();
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    const snapshot=await (await page.request.get(origin+'/library')).json();
    assert.ok(!JSON.stringify(snapshot).includes('fixture'));
    assert.ok(snapshot.homeServers.some(s=>s.unavailable));
    const stale=await page.request.post(origin+'/accounts',{headers:{Origin:origin},
      form:{action:'homeVisit',index:'stale:'+snapshot.homeServers[1].key}});
    assert.equal(stale.status(),400);
    assert.equal(vault.active.device,list[0].device);
    if(await button('Close sidebar').isVisible())await click('Close sidebar');
    await Promise.all([page.waitForResponse(r=>r.url().endsWith('/lookup/123')),click('Open Second')]);
    await button('Play').waitFor();
    assert.equal(vault.active.device,list[1].device);
    assert.ok(requests.some(([a,path])=>a===list[1]&&path.endsWith('/Items/123')));
    const write=await page.request.post(origin+'/media/seen/123',{headers:{Origin:origin}});
    assert.equal(write.status(),204);
    assert.deepEqual(requests.filter(([,path])=>path.endsWith('/PlayedItems/123')).map(([a])=>a.label),['Emby · Two']);
    assert.ok(requests.every(([a,,,token])=>a.token===token));
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await button('Open First').waitFor();
    assert.equal(vault.active.device,list[0].device);
    await click('Menu');
    await click('One');
    await click('Home sources');
    await click('Emby · Two · On');
    await click('Movies · On');
    await click('Done');
    await click('Apply');
    await button('Open First').waitFor();
    await button('Open Second').waitFor({state:'detached',timeout:5000});
    assert.ok(requests.some(([a,,parent])=>a===list[1]&&parent==='b'));
    const switched=await page.request.post(origin+'/accounts',{headers:{Origin:origin},form:{action:'switch',index:4}});
    assert.equal(switched.status(),200);
    await page.reload();
    await button('Open Fourth').waitFor();
    await click('Menu');
    await click('Plex');
    await click('Manage Servers');
    await click('Plex · Four');
    await click('Scheduled Tasks');
    await click('Back up database');
    await click('Start');
    await click('Start');
    await button('Back up database').waitFor();
    assert.equal(requests.filter(([a,path])=>a===list[4]&&path==='/butler/BackupDatabase').length,1);
    await click('Back to previous menu');
    await click('Manage Libraries');
    const films=page.getByRole('button',{name:'Films',exact:true}).nth(1);
    await films.click();
    await click('Analyze Library');
    await click('Cancel');
    assert.ok(!requests.some(([,path])=>path.endsWith('/analyze')));
    await click('Scan Library Files');
    await click('Scan Library Files');
    await films.waitFor();
    assert.equal(requests.filter(([a,path])=>a===list[4]&&path==='/library/sections/1/refresh').length,1);
    assert.deepEqual(errors,[]);
    console.log('PASS multi-server Home, offline fallback, scoped lookup and watched write, return and library exclusion');
  }catch(error){
    console.error(errors,await page.getByRole('button').evaluateAll(nodes=>nodes.map(n=>n.getAttribute('aria-label')).slice(0,24)));
    throw error;
  }finally{
    global.fetch=original;
    await page.close();
    await server.close();
  }
}

async function recovery(browser){
  const page=await browser.newPage();
  page.setDefaultTimeout(5000);
  let reads=0,checks=0;
  await page.route('**/*',route=>{
    const path=new URL(route.request().url()).pathname;
    if(path==='/jellyfin')return route.fulfill({contentType:'text/html',path:'build/web/index.html'});
    if(path==='/app.js')return route.fulfill({contentType:'text/javascript',path:process.argv[3]||'build/web/app.js'});
    if(path==='/releases')return route.fulfill(++checks===1?{status:503}:{json:[{tag_name:'v1.0.0-beta.8',prerelease:true}]});
    if(path==='/library'){
      if(++reads===1)return route.fulfill({status:503});
      const title=reads===2?'Before':'Remote';
      return route.fulfill({json:{name:'Plex',scope:path,view:'home',nav:[],libraries:['TV'],
        appVersion:'1.0.0-beta.7',preferences:{checkAtStartup:true},rows:[{title:'Continue Watching',
          items:[{title,art:'7',mediaId:'7',kind:'movie',action:'item:7',resume:reads*10}]}]}});
    }
    return route.fulfill({status:404});
  });
  const online=()=>page.evaluate(()=>window.dispatchEvent(new Event('online')));
  await page.goto('http://localhost/jellyfin');
  await page.getByText('Could not reach the server').waitFor();
  await Promise.all([page.waitForResponse('**/releases'),online()]);
  await page.getByRole('button',{name:'Open Before'}).waitFor();
  await online();
  await page.getByText(/beta.8 available/).waitFor();
  await page.getByRole('button',{name:'Open Remote'}).waitFor();
  await Promise.all([page.waitForResponse('**/library'),online()]);
  assert.equal(checks,2);
  await page.close();
  console.log('PASS offline recovery, remote Home refresh and update retry');
}

async function scrollHome(browser) {
  const page=await browser.newPage({viewport:{width:1440,height:810}});
  page.setDefaultTimeout(5000);
  const posters=new Set();
  const rows=['Continue Watching','Recently Added'].map((title,r)=>({title,
    items:Array.from({length:r?25:62},(_,n)=>{
      const art=String(100*r+n);
      return {title:'Movie '+art,art,mediaId:art,action:'item:'+art,kind:'movie'};
    })}));
  await page.route('**/*',route=>{
    const path=new URL(route.request().url()).pathname;
    if(path==='/jellyfin')return route.fulfill({contentType:'text/html',path:'build/web/index.html'});
    if(path==='/app.js')return route.fulfill({contentType:'text/javascript',path:process.argv[3]||'build/web/app.js'});
    if(path==='/library')return route.fulfill({json:{name:'Plex',scope:path,view:'home',nav:[],libraries:['TV'],rows}});
    if(path.startsWith('/art/'))posters.add(path.slice(5));
    return route.fulfill({status:404});
  });
  await page.goto('http://localhost/jellyfin');
  const button=name=>page.getByRole('button',{name,exact:true});
  await button('Open Movie 0').waitFor();
  assert(!posters.has('20'));
  for(let n=1;n<=61;n++) {
    await page.keyboard.press('ArrowRight');
    if([20,40,61].includes(n)) {
      await button('Open Movie '+n).waitFor();
      assert.equal(await button('Show More').count(),0);
      if(n===20)assert(!posters.has('40'));
    }
  }
  await page.keyboard.press('ArrowDown');
  assert(!posters.has('120'));
  for(let n=0;n<24;n++)await page.keyboard.press('ArrowRight');
  await button('Open Movie 124').waitFor();
  await page.close();
}

async function watchedHome(browser) {
  const page=await browser.newPage({viewport:{width:1440,height:810}});
  page.setDefaultTimeout(5000);
  let reads=0,fail=true;
  const item={title:'Pilot',mediaId:'a',kind:'episode',action:'item:0',art:'0',resume:100,progress:.2};
  await page.route('**/*',route=>{
    const path=new URL(route.request().url()).pathname;
    if(path==='/jellyfin')return route.fulfill({contentType:'text/html',path:'build/web/index.html'});
    if(path==='/app.js')return route.fulfill({contentType:'text/javascript',path:process.argv[3]||'build/web/app.js'});
    if(path.startsWith('/media/'))return route.fulfill({status:fail?500:200});
    if(path==='/library'){
      reads++;
      const next={...item,title:'Next',mediaId:'b',resume:0,progress:0};
      return route.fulfill({json:{name:'Plex',scope:path,view:'home',nav:[],preferences:{watched:true},
        libraries:['TV'],rows:[{title:'Continue Watching',items:[reads===3?next:item]},
          {title:'Recently Added TV',items:[{...item,action:'item:1',art:'1'}]}]}});
    }
    return route.fulfill({status:404});
  });
  const button=name=>page.getByRole('button',{name,exact:true});
  const mark=async label=>{
    await button('Open Pilot').first().click({button:'right'});
    await button(label).click();
    await button('Confirm').waitFor();
    await page.keyboard.press('Enter');
  };
  await page.goto('http://localhost/jellyfin');
  await mark('Mark as Watched');
  await page.getByText('Change Failed',{exact:true}).waitFor();
  assert.equal(await button('Open Pilot').count(),2);
  assert.equal(await page.getByTestId('watched-badge').count(),0);
  await page.keyboard.press('Escape');
  fail=false;
  // A partially played episode can still be next in the series after clearing progress.
  const refreshed=page.waitForResponse(r=>r.url().endsWith('/library'));
  await mark('Mark as Unwatched');
  await refreshed;
  assert.equal(await button('Open Pilot').count(),2);
  await mark('Mark as Watched');
  await page.getByTestId('watched-badge').waitFor();
  assert.equal(await button('Open Pilot').count(),1);
  await button('Open Next').waitFor();
  await page.getByTestId('watched-badge').waitFor();
  await mark('Mark as Unwatched');
  await page.getByTestId('watched-badge').waitFor({state:'detached'});
  // Quick actions moved focus to Recently Added. Scroll back to Continue Watching.
  await page.keyboard.press('ArrowUp');
  await button('Open Pilot').nth(1).waitFor();
  assert.equal(await button('Open Next').count(),0);
  assert.equal(await button('Open Pilot').count(),2);
  await page.close();
}

// A real, playable stream with one audio track and no subtitles. Chromium's
// headless shell need not ship proprietary codecs or a local sample movie.
function singleTrackAudio() {
  const rate=8000, bytes=rate*15;
  const wav=Buffer.alloc(44+bytes,128);
  wav.write('RIFF',0);
  wav.writeUInt32LE(36+bytes,4);
  wav.write('WAVEfmt ',8);
  wav.writeUInt32LE(16,16);
  wav.writeUInt16LE(1,20); // PCM
  wav.writeUInt16LE(1,22);
  wav.writeUInt32LE(rate,24);
  wav.writeUInt32LE(rate,28);
  wav.writeUInt16LE(1,32);
  wav.writeUInt16LE(8,34);
  wav.write('data',36);
  wav.writeUInt32LE(bytes,40);
  return wav;
}

async function test(browser) {
  const page=await browser.newPage({viewport:{width:1440,height:810}});
  const errors=[],writes=[],changes=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.setDefaultTimeout(5000);
  const titles=['One','Two','3','Zenith','Orange','Amber','Fine','End'];
  const items=titles.map((title,i)=>({title,kind:'movie',action:'item:'+i,art:String(i),ratings:{upright:9.5,imdb:7,fresh:8.3,spilled:5.7,tmdb:7.4},genres:[i?'Drama':'Comedy'],resolution:i?'1080':'4K',
    audioTracks:['English','French'],subtitleTracks:['Spanish'],serverSubtitle:1,serverAudio:2,watched:i===1}));
  let missingWindow=true;
  const guideRows=[{title:'Channel One',station:'scope:0',summary:'News',start:Date.now()/1000-300,end:Date.now()/1000+5400,episodic:true,record:true,watch:true},
      {title:'Channel Two · Series',number:'829',episode:'Pilot',seasonNumber:2,episodeNumber:3,premiere:true,start:Date.now()/1000-60,end:Date.now()/1000+3600}];
  const later={title:'Later · Future show',start:Math.floor(Date.now()/1800000)*1800+96*1800,end:Date.now()/1000+97*1800,record:true};
  await page.route('**/*',route=>{
    const path=new URL(route.request().url()).pathname;
    if(path==='/recordings') return route.fulfill({json:['rules',JSON.stringify({type:'rule',ticket:'42',name:'Film'})]});
    if(path.startsWith('/guidefind/')){
      const slot=Number(path.split('/').pop());
      if(missingWindow&&slot===48)return route.fulfill({status:503,body:''});
      const rows=slot===0?guideRows:slot===96?[later]:[];
      return route.fulfill({json:['guide',...rows.map(v=>JSON.stringify(v))]});
    }
    if(path==='/guide/96'||path==='/guide/95')return route.fulfill({json:{guide:[later]}});
    if(path==='/guide/5')return route.fulfill({json:{guide:[{title:'Later · Future show',
      start:Date.now()/1000+7200,end:Date.now()/1000+14400}]}});
    if(path==='/guide/0')return route.fulfill({json:{guide:guideRows}});
    if(path==='/accounts') return route.fulfill({json:{kind:'servers',labels:['Plex · One','Jellyfin']}});
    if(route.request().method()==='POST') {
      if(path==='/preferences') {
        const {density,watched,speed,bold}=route.request().postDataJSON();
        changes.push({density,watched,speed,bold});
      }
      writes.push(path);
      return route.fulfill({json:{scheduled:true}});
    }
    if(path==='/search/One') return route.fulfill({json:{
      name:'Plex',scope:path,view:'search',searchTerm:'One',nav:[],libraries:['Movies'],
      sectionKeys:['1'],rows:[{title:'Search results',items:[items[0]]}]}});
    if(path==='/jellyfin') return route.fulfill({contentType:'text/html',path:'build/web/index.html'});
    if(path==='/app.js') return route.fulfill({contentType:'text/javascript',path:process.argv[3]||'build/web/app.js'});
    if(path==='/stream/0') return route.fulfill({contentType:'audio/wav',body:singleTrackAudio()});
    if(path==='/library'||path==='/section/1/0') return route.fulfill({json:{
      name:'Plex',scope:path,libraryIndex:path==='/library'?undefined:0,view:path==='/library'?'home':'collection',nav:[],
      libraries:['Movies'],sectionKeys:['1'],rows:[{title:'Movies',items}]}});
    return route.fulfill({status:404});
  });
  const button=name=>page.getByRole('button',{name,exact:true});
  const click=name=>button(name).click();
  await page.goto('http://localhost/jellyfin');
  const fullscreen=button('Toggle fullscreen');
  await fullscreen.waitFor();
  const originalSize=page.viewportSize();
  for(const size of [{width:1380,height:840},{width:2560,height:1440},originalSize]){
    await page.setViewportSize(size);
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    const box=await fullscreen.boundingBox();
    const corners=await fullscreen.locator(':scope > div > div').evaluateAll(nodes=>nodes.map(n=>n.getBoundingClientRect().toJSON()));
    assert.equal(corners.length,4);
    for(const [lo,hi] of [['left','right'],['top','bottom']]){
      const center=(Math.min(...corners.map(c=>c[lo]))+Math.max(...corners.map(c=>c[hi])))/2;
      const target=lo==='left'?box.x+box.width/2:box.y+box.height/2;
      assert(Math.abs(center-target)<1,'Fullscreen icon must be centered');
    }
  }
  assert.equal(await button('View details').count(),0);
  await page.mouse.click(540,140);
  assert.equal(await page.getByTestId('stream-details').count(),0);
  await page.keyboard.press('Backspace');
  await page.keyboard.press('Backspace');
  await button('Cancel').waitFor();
  await page.keyboard.press('Enter');
  await click('Menu');
  await click('Home');
  assert.equal(await button('Libraries').count(),0);
  await click('Live TV');
  await button('Channel Channel One').waitFor();
  await click('Menu');
  assert.equal(await button('Live TV').getAttribute('aria-current'),'page');
  await click('Close sidebar');
  await click('Home');
  await click('Home');
  await page.getByTestId('guide').waitFor({state:'hidden'});
  await click('Menu');
  await click('Live TV');
  const logoBox=page.getByTestId('guide-station-background').first();
  await logoBox.waitFor();
  assert.equal(await logoBox.evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(22, 22, 24)');
  await click('Scheduled');
  await Promise.all([page.waitForRequest(r=>r.url().endsWith('/recordings')),click('Refresh Schedule')]);
  await click('Rule · Film');
  await page.getByText('Remove recording rule? Film',{exact:true}).waitFor();
  await click('Keep Recording');
  await button('Rule · Film').waitFor();
  await page.keyboard.press('Escape');
  await click('Search Guide');
  await page.locator('input').last().fill('Future show');
  await button('Search').last().click();
  await page.getByText('Guide Results · Incomplete',{exact:true}).waitFor();
  missingWindow=false;
  await page.getByRole('button',{name:/Later · Future show/}).click();
  await page.getByTestId('info-panel').getByText('Record once',{exact:true}).waitFor();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await click('Jump to now');
  await button('Channel Channel One').waitFor();
  await click('Search Guide');
  await page.locator('input').last().fill('News');
  await button('Search').last().click();
  await page.getByText('Guide Results',{exact:true}).waitFor();
  await page.keyboard.press('Escape');
  for(const term of ['829','Pilot','pilot 829 S2E3']){
    await click('Search Guide');
    await page.locator('input').last().fill(term);
    await button('Search').last().click();
    await page.getByRole('button',{name:/829.*Channel Two/}).click();
    const program=page.getByTestId('info-panel');
    await program.getByText('Series',{exact:true}).waitFor();
    await program.getByText('S2E3 · Pilot',{exact:true}).waitFor();
    assert.equal(await program.getByRole('button').count(),1);
    if(term==='829')await program.getByRole('button',{name:'Back',exact:true}).click();
    else await page.keyboard.press('Escape');
    await program.waitFor({state:'hidden'});
    await page.getByText('Guide Results',{exact:true}).waitFor();
    await page.keyboard.press('Escape');
    await button('Channel Channel One').waitFor();
  }
  for(let i=0;i<5;i++)await click('Next half hour');
  await button('Channel Later').waitFor();
  await Promise.all([page.waitForRequest(r=>r.url().endsWith('/guide/0')),click('What’s On')]);
  await page.getByRole('button',{name:/829.*Channel Two.*Pilot/}).waitFor();
  assert.equal(await button('Channel Later').count(),0);
  await page.keyboard.press('Escape');
  await click('Next half hour');
  await click('Jump to now');
  await click('Channel One');
  const livePanel=page.getByTestId('info-panel');
  await livePanel.getByText('Watch live',{exact:true}).waitFor();
  assert.equal(await livePanel.getByRole('button',{name:/show in guide|back to guide/i}).count(),0);
  await page.keyboard.press('Escape');
  await click('Channel One');
  await click('Record once');
  await click('Cancel');
  assert.deepEqual(writes,[]);
  await click('Channel One');
  await click('Record Series');
  await page.getByText('Record this series using server defaults?',{exact:true}).waitFor();
  await click('Cancel');
  assert.deepEqual(writes,[]);
  await click('Channel One');
  await click('Record Series');
  await Promise.all([page.waitForRequest(r=>r.url().endsWith('/recordseries/0')),click('Confirm recording')]);
  assert.deepEqual(writes.splice(0),['/recordseries/0']);
  await click('Channel One');
  await click('Record once');
  await Promise.all([page.waitForRequest(r=>r.url().endsWith('/record/0')),click('Confirm recording')]);
  assert.deepEqual(writes,['/record/0']);
  await click('Back to sidebar');
  await click('Menu');
  await button('Open One').click({button:'right'});
  await button('Mark as Watched').waitFor();
  await button('Play').waitFor();
  await button('Info').waitFor();
  assert.equal(await page.getByTestId('stream-details').count(),0);
  assert.equal(await button('Rate Title').count(),0);
  await page.keyboard.press('Escape');
  await button('Open One').click();
  await page.keyboard.press('ArrowLeft');
  await button('Edit Libraries').waitFor();
  await page.keyboard.press('ArrowRight');
  await click('Menu');
  await button('Edit Libraries').waitFor();
  await click('Close sidebar');
  await click('Info');
  const mediaPanel=page.getByTestId('info-panel');
  for(const text of ['Audio','English','Subtitles','Spanish'])
    await mediaPanel.getByText(text,{exact:true}).first().waitFor();
  assert.equal(await mediaPanel.getByRole('button').count(),1);
  await page.keyboard.press('Escape');
  for(const score of ['57%','83%','74%']) await page.getByText(score,{exact:true}).first().waitFor();
  assert.equal(await page.getByText('95%',{exact:true}).count(),0); // Only one audience badge
  await click('Watched');
  await click('Cancel');
  assert.deepEqual(writes,['/record/0']);
  await click('Watched');
  await button('Confirm').waitFor();
  await page.keyboard.press('Enter');
  await button('Unwatched').waitFor();
  assert.equal(await button('Updated on Plex').count(),0);
  await click('Options');
  await click('Rate Title');
  await click('7 / 10');
  await click('Watchlist');
  await click('Remove');
  await button('Watchlist').waitFor();
  assert.deepEqual(writes.splice(1),['/media/seen/0','/media/7/0','/layout','/layout']);
  await click('Unwatched');
  await button('Confirm').waitFor();
  await page.keyboard.press('Enter');
  await button('Watched').waitFor();
  assert.equal(writes.pop(),'/media/unseen/0');
  await page.getByText('French',{exact:true}).first().waitFor();
  await page.getByText('Spanish',{exact:true}).first().waitFor();
  await click('Subtitles');
  await click('Off');
  await page.getByText('Off',{exact:true}).first().waitFor();
  await click('Audio');
  await click('French');
  await click('Subtitles');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await page.getByText('Spanish',{exact:true}).waitFor();
  await click('Play');
  await page.getByText('This player cannot use every selected track.').waitFor();
  await click('Back');
  await page.getByTestId('stream-details').waitFor();
  await page.keyboard.press('Escape');
  await click('Menu');
  await click('Edit Libraries');
  await click('Hide Movies');
  await page.keyboard.press('Escape');
  assert.equal(await button('Movies').count(),0);
  await click('Edit Libraries');
  assert.deepEqual(writes,['/record/0','/sidebar/0']);
  await click('Show Movies');
  await page.keyboard.press('Escape');
  await click('Movies');
  await button('Browse').waitFor();
  await click('Menu');
  assert.equal(await button('Movies').getAttribute('aria-current'),'page');
  assert.equal(await button('Movies').evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(255, 255, 255)');
  assert.notEqual(await button('Home').getAttribute('aria-current'),'page');
  await page.keyboard.press('ArrowUp');
  assert.equal(await button('Movies').getAttribute('aria-current'),'page');
  await click('Close sidebar');
  await click('Browse');
  await click('Recommended');
  await button('Open One').waitFor();
  assert.equal(await button('Open Two').count(),0);
  await click('Recommended');
  await click('Genres');
  await click('Comedy');
  await button('Open One').waitFor();
  assert.equal(await button('Open Two').count(),0);
  await click('Genres');
  await click('Browse');
  await button('Open Two').waitFor();
  await click('Filters');
  await click('Watched');
  await button('Open Two').waitFor();
  assert.equal(await button('Open One').count(),0);
  await click('Filters · 1');
  await click('Clear all');
  await click('Filters');
  await click('Resolution');
  await click('4K');
  await button('Open One').waitFor();
  assert.equal(await button('Open Two').count(),0);
  await click('Filters · 1');
  await click('Clear all');
  await click('Sort');
  await click('Title');
  await click('Descending');
  await click('Jump to Z');
  await button('Open Zenith').waitFor();
  // A large catalog should mount only the viewport plus the poster buffer.
  const many=Array.from({length:520},(_,i)=>({
    title:String.fromCharCode(65+Math.floor(i/20))+'-film '+i,kind:'movie',art:String(i),action:'item:'+i
  }));
  await page.route('**/section/1/0',route=>route.fulfill({json:{
    name:'Plex',scope:'many',view:'collection',nav:[],libraries:['Movies'],sectionKeys:['1'],
    rows:[{title:'Movies',items:many}]}}));
  await page.reload();
  await click('Menu');
  await click('Movies');
  await button('Open A-film 0').waitFor();
  assert.equal(await button('Open Z-film 519').count(),0);
  for(let i=0;i<7;i++) await page.keyboard.press('ArrowRight');
  for(let i=0;i<10;i++) await page.keyboard.press('ArrowDown');
  assert.equal(await button('Open K-film 200').count(),0);
  await button('Open K-film 200').waitFor();
  assert.equal(await button('Open A-film 0').count(),0);
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Enter');
  await page.getByTestId('stream-details').waitFor();
  await page.setViewportSize({width:1600,height:760});
  await page.route('**/library',route=>route.fulfill({json:{name:'Plex',providerTools:true,layoutScope:'one',profileName:'Viewer',scope:'home',view:'home',
    libraries:['Movies'],rows:titles.map((title,i)=>({title:'Row '+i,items:[items[i]]}))}}));
  await page.reload();
  const first=page.getByTestId('shelf-0');
  await first.waitFor();
  assert.equal((await page.getByTestId('home-home').locator(':scope > div').first().boundingBox()).x,0);
  await page.mouse.move(700,100);
  await page.mouse.wheel(0,490);
  await page.getByTestId('shelf-5').waitFor();
  await page.mouse.wheel(0,-490);
  await first.waitFor();
  await click('Menu');
  await click('Viewer');
  assert.equal(await button('Manage Servers').count(),1);
  await click('Settings');
  await click('Appearance');
  await click('Custom Palette');
  await click('Accent');
  await button('Custom color').waitFor();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await click('Home Artwork');
  const artwork=page.waitForRequest(r=>r.url().endsWith('/layout'));
  await click('Background Artwork');
  assert.equal((await artwork).postDataJSON().artwork[0],'off');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await click('Edit Home Sections');
  await click('Move down Row 0');
  await button('Move up Row 0').waitFor();
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Enter');
  assert.ok((await first.innerText()).includes('Row 0'));
  await click('Hide Row 0');
  await click('Show Row 0');
  await click('Move down Row 0');
  assert.ok(writes.includes('/layout'));
  await page.keyboard.press('Escape');
  assert.ok((await first.innerText()).includes('Row 1'));
  await click('Dismiss');
  await page.mouse.wheel(0,-850);
  await page.waitForTimeout(150);
  assert.equal(await button('Close sidebar').count(),0);
  await click('Home');
  await button('Close sidebar').waitFor();
  await page.mouse.click(800,420);
  assert.equal(await button('Close sidebar').count(),0);
  assert.equal(await page.getByTestId('stream-details').count(),0);
  await click('Viewer');
  const profileButton=await button('Viewer').boundingBox();
  const settingsButton=await button('Settings').boundingBox();
  assert.ok(settingsButton.x>profileButton.x+profileButton.width);
  await click('Settings');
  await click('Appearance');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('Enter');
  await click('Appearance');
  await click('Layout');
  await click('Card Density');
  await click('3');
  await page.keyboard.press('Escape');
  await click('Card Details');
  await click('Show Watched Indicators');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await click('Video & Audio');
  await click('Playback Controls');
  await click('Playback Speed');
  await click('1.25×');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await click('Subtitles');
  await click('Text Style');
  const saved=page.waitForResponse(r=>r.url().endsWith('/preferences')&&r.request().postDataJSON().bold);
  await click('Bold');
  await saved;
  await page.waitForFunction(()=>!document.body.innerText.includes('Select to apply'));
  assert.equal(writes.filter(p=>p==='/preferences').length,5);
  assert.deepEqual(changes.at(-1),{density:3,watched:false,speed:1.25,bold:true});
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  const back=()=>page.keyboard.press('Escape');
  await page.route('**/libraries',r=>r.fulfill({json:{libraries:['Movies'],sectionKeys:['1']}}));
  await click('Manage Libraries');
  const refreshed=page.waitForResponse(r=>r.url().endsWith('/libraries'));
  await click('Refresh');
  await refreshed;
  await button('Refresh').waitFor();
  await back();
  await click('Video & Audio');
  await click('Audio');
  await click('Audio Passthrough');
  const formats=['Dolby Digital (AC-3)','Dolby Digital Plus (E-AC-3)','Dolby TrueHD','DTS','DTS-HD'];
  assert.equal(await button('Passthrough Formats').count(),0);
  for(const name of formats) assert.equal(await button(name).count(),0);
  await click('Automatic Formats');
  for(const name of formats) await button(name).waitFor();
  await click('DTS');
  await click('Automatic Formats');
  assert.equal(await button('DTS').count(),0);
  const manual=page.waitForResponse(r=>r.url().endsWith('/preferences')&&r.request().postDataJSON().autoFormats===false);
  await click('Automatic Formats');
  assert.equal((await manual).request().postDataJSON().dts,false);
  await click('DTS');
  await click('Automatic Formats');
  await back();
  await back();
  await click('Quality & Codecs');
  await click('Only Direct Play');
  assert.equal(await button('Video Delivery').count(),0);
  await click('Only Direct Play');
  await button('Video Delivery').waitFor();
  await back();
  await back();
  await click('Advanced');
  await click('Diagnostics');
  await click('Device Information');
  await page.getByText(/libraries$/).first().waitFor();
  assert.equal(await page.getByRole('button',{name:/libraries$| rows$| × /}).count(),0);
  await back();
  await click('View Session Log');
  await page.getByText('Session Log',{exact:true}).waitFor();
  await back();
  await button('Device Information').waitFor();
  await back();
  await click('Edit mpv.conf');
  await page.locator('textarea').fill('deband=yes');
  await click('Save');
  await button('Edit mpv.conf').waitFor();
  await click('Settings Backup');
  await click('Save on This Device');
  await click('Confirm');
  await back();
  await click('Reset Settings');
  await click('Restore Defaults');
  await click('Settings Backup');
  await click('Restore from Device');
  const restored=page.waitForResponse(r=>r.url().endsWith('/preferences')&&r.request().postDataJSON().density===3);
  await click('Confirm');
  const prefs=(await restored).request().postDataJSON();
  assert.equal(JSON.parse(prefs.backup).bold,true);
  assert.equal(JSON.parse(prefs.backup).backup,undefined);
  assert.equal(prefs.speed,1.25);
  assert.equal(prefs.watched,false);
  await back();
  await back();
  await click('Appearance');
  await button('Live TV').last().click();
  await click('Edit Favorite Channels');
  await click('☆  Channel One');
  await button('★  Channel One').waitFor();
  await back();
  await back();
  await back();
  await click('Appearance');
  await click('Home Artwork');
  await click('Episode Poster Style');
  const changed=page.waitForResponse(r=>r.url().endsWith('/preferences')&&r.request().postDataJSON().episodePoster==='Season');
  await click('Season');
  await changed;
  await back();
  await back();
  assert.equal(await button('Manage Servers').count(),0);
  await back();
  const before=page.url();
  await click('Manage Servers');
  await click('Add Server');
  await click('Emby');
  await page.getByLabel('Email or Username',{exact:true}).fill('sample');
  await page.getByText('Use Server',{exact:true}).click();
  await page.getByPlaceholder('IP address or hostname').waitFor();
  assert.equal(await page.getByLabel('Username',{exact:true}).inputValue(),'');
  await page.getByText('Cancel',{exact:true}).click();
  await page.goto('http://localhost/jellyfin');
  await page.getByTestId('home-home').waitFor();
  await click('Viewer');
  await click('Manage Servers');
  await click('Add Server');
  await click('Jellyfin');
  await page.getByPlaceholder('IP address or hostname').fill('media.local');
  assert.equal(await page.getByLabel('Password',{exact:true}).count(),0);
  await page.getByText('Sign In',{exact:true}).click();
  await page.getByLabel('Password',{exact:true}).waitFor();
  assert.equal(page.url(),before);
  await page.getByText('Cancel',{exact:true}).click();
  await page.goto('http://localhost/jellyfin');
  await click('Menu');
  await click('Search');
  await page.getByLabel('Search titles').fill('One');
  const recent=page.waitForRequest(r=>r.url().endsWith('/layout'));
  await page.getByLabel('Search titles').press('Enter');
  assert.deepEqual((await recent).postDataJSON().recent,['One']);
  await click('All Types');
  await click('Movie');
  await button('Movie').waitFor();
  await click('Movie');
  await click('All Types');
  await click('Menu');
  await click('Search');
  await button('One').waitFor();
  const cleared=page.waitForRequest(r=>r.url().endsWith('/layout'));
  await click('Clear Recent Searches');
  assert.deepEqual((await cleared).postDataJSON().recent,[]);
  await page.route('**/library',route=>route.fulfill({json:{name:'Plex',scope:'episodes',view:'collection',
    providerTools:true,children:true,libraries:['TV'],rows:[{title:'Season 1',items:items.slice(0,3).map((item,i)=>({
      ...item,kind:'episode',watched:i===0,caption:'Episode '+(i+1)}))}]}}));
  await page.reload();
  await page.getByText('Season 1',{exact:true}).waitFor();
  await page.keyboard.press('Enter');
  await click('Options');
  await click('Next Episode');
  await click('Options');
  await button('Previous Episode').waitFor();
  assert.equal(await button('Next Episode').count(),0);
  await page.route('**/library',route=>route.fulfill({json:{name:'Plex',scope:'series',view:'home',providerTools:true,
    libraries:[],rows:[{title:'TV',items:[{...items[0],kind:'show'}]}]}}));
  let showEpisodeNumbers=true;
  await page.route('**/series/0/*',route=>{
    const i=Number(route.request().url().split('/').pop())||0;
    return route.fulfill({json:{name:'Plex',scope:'season'+i,view:'collection',providerTools:true,children:true,
      preferences:{episode:showEpisodeNumbers},seriesTitle:'Example',seasonWatched:[true,false],seasons:Array.from({length:30},(_,n)=>'Season '+(n+1)),seasonIndex:i,libraries:[],
      rows:i>1?[]:[{title:'Episodes',items:[{...items[i+1],kind:'episode',caption:'S'+(i+1)+' E1 · Pilot',
      runtime:1401,facets:{release:'2023-04-12'},resolution:'1080',audio:'eac3',channels:2,bytes:2899102925}]},
      {title:'Related Shows',items:[{...items[4],kind:'show',watched:false,unwatchedCount:20},
        {...items[5],kind:'show',watched:true},{...items[6],kind:'show',watched:false}]}]}});
  });
  await page.reload();
  await click('Open One');
  await button('Season 1').waitFor();
  await button('Season 1').getByText(/✓/).waitFor();
  await button('Open Two').click({button:'right'});
  await button('Go to Show').waitFor();
  await button('Go to Season').waitFor();
  assert.equal(await button('Rate Title').count(),0);
  await page.keyboard.press('Escape');
  await button('Open Two').getByText('1',{exact:true}).waitFor();
  await button('Open Two').getByText('✓',{exact:true}).waitFor();
  await page.getByText(/23 min.*April 12, 2023.*1080p.*EAC3 Stereo.*2.7 GB/).waitFor();
  await page.getByText('Related Shows',{exact:true}).waitFor();
  await button('Open Orange').getByText('20',{exact:true}).waitFor();
  await button('Open Amber').getByText('✓',{exact:true}).waitFor();
  assert.equal(await button('Open Fine').getByText(/^(✓|[0-9]+)$/).count(),0);
  const opacity=value=>page.waitForFunction(v=>getComputedStyle(document.querySelector('[data-testid="season-control"]')).opacity===v,value);
  await page.mouse.move(500,380);
  await opacity('1');
  await opacity('0');
  await page.keyboard.press('ArrowDown');
  await button('Season 1').waitFor({state:'hidden'});
  await page.keyboard.press('ArrowUp');
  await button('Season 1').waitFor();
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowRight');
  await button('Open 3').waitFor();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowRight');
  await page.getByText('No episodes in this season',{exact:true}).waitFor();
  for(let n=0;n<30;n++) await page.keyboard.press('ArrowRight');
  await button('Season 30').waitFor();
  await page.keyboard.press('Escape');
  await button('Open One').waitFor();
  showEpisodeNumbers=false;
  await page.reload();
  await click('Open One');
  await button('Season 1').waitFor();
  assert.equal(await button('Open Two').getByText('1',{exact:true}).count(),0);
  // A new Plex installation needs the same route to add its second server.
  await page.route('**/library',route=>route.fulfill({json:{name:'Plex',scope:'single',view:'home',
    profileName:'Viewer',sectionKeys:['1'],serverLabels:['Plex · Server'],libraries:['TV'],rows:[{title:'Continue Watching',items}]}}));
  await page.reload();
  await click('Menu');
  await click('Viewer');
  await click('Manage Servers');
  await click('Add Server');
  for(const service of ['Plex','Jellyfin','Emby'])await button(service).waitFor();
  await page.route('**/library',route=>route.fulfill({json:{name:'Emby',scope:'shared',view:'home',
    profileName:'Viewer',sectionKeys:['1'],serverLabels:['Plex · First','Plex · Second','Jellyfin','Emby'],libraries:['TV'],rows:[{title:'Continue Watching',items}]}}));
  await page.reload();
  for(let n=0;n<3;n++) {
    await click('Viewer');
    await click('Manage Servers');
    await button('Add Server').waitFor();
    if(n===0){
      await click('Emby');
      await button('Switch to Server').waitFor();
      await button('Refresh').waitFor();
      await click('Log out of Server');
      await page.getByText('Log out of Emby?',{exact:true}).waitFor();
      await click('Cancel');
      await back();
      await button('Add Server').waitFor();
    }
    assert.equal(await page.getByText('Loading…').count(),0);
    await click('Dismiss');
  }
  const jf={name:'Jellyfin',view:'collection',providerTools:true,libraries:['TV'],sectionKeys:['1']};
  await page.route('**/section/1/0',r=>r.fulfill({json:{...jf,scope:'shows',query:'0:0:0',rows:[{title:'TV',items}]}}));
  await page.route('**/recommended/1',r=>r.fulfill({json:{...jf,scope:'recommended',rows:[{title:'Recommended',items}]}}));
  await click('Menu');
  await click('TV');
  await click('Browse');
  await click('Recommended');
  await page.getByTestId('home-collection').waitFor();
  await click('Recommended');
  await click('Browse');
  await button('Browse').waitFor();
  await page.route('**/recommended/1',r=>r.fulfill({json:{...jf,scope:'empty',rows:[{title:'Recommended',items:[]}]}}));
  await click('Browse');
  await click('Recommended');
  await page.getByText('No recommendations available',{exact:true}).waitFor();
  await page.keyboard.press('Escape');
  await button('Browse').waitFor();
  const plex={...jf,name:'Plex'};
  await page.route('**/section/1/0',r=>r.fulfill({json:{...plex,scope:'movies',query:'0:0:0',rows:[{title:'Movies',items}]}}));
  await page.route('**/playlists',r=>r.fulfill({json:{playlists:['Weekend']}}));
  await page.route('**/playlist/0',r=>r.fulfill({json:{...plex,scope:'weekend',rows:[{title:'Weekend',items:[{...items[0],title:'Weekend pick'}]}]}}));
  await click('Menu');
  await click('TV');
  await click('Browse');
  await click('Playlists');
  await click('Weekend');
  await button('Open Weekend pick').waitFor();
  const sidebarItems=()=>page.locator('[aria-label]').evaluateAll(nodes=>nodes
    .filter(n=>n.getBoundingClientRect().x<40&&n.getBoundingClientRect().width>0)
    .map(n=>n.getAttribute('aria-label')).filter(n=>n!=='Menu'));
  await page.route('**/library',r=>r.fulfill({json:{...plex,scope:'ordered',view:'home',profileName:'Viewer',
    libraries:['Movies','Hidden','TV'],hidden:[1],layout:{libraryOrder:['TV','Movies']},
    preferences:{explore:true,groupServers:false},rows:[{title:'Recently Added',items:[...items,...items.map(v=>({...v,title:v.title+' copy'}))]}]}}));
  await page.goto('http://localhost/jellyfin');
  await button('Viewer').waitFor();
  await button('Next in Recently Added').hover();
  await page.mouse.down();
  await page.waitForTimeout(1150);
  await page.mouse.up();
  await button('Open One copy').waitFor();
  await button('Previous in Recently Added').hover();
  await page.mouse.down();
  await page.waitForTimeout(1250);
  await page.mouse.up();
  await button('Open One').waitFor();
  const expected=['Viewer','Explore','Search','Home','TV','Movies','Live TV','Edit Libraries'];
  assert.deepEqual(await sidebarItems(),expected.slice(0,4));
  await click('Menu');
  assert.deepEqual(await sidebarItems(),expected);
  assert.equal(await button('Explore').count(),1);
  await page.route('**/explore',r=>r.fulfill({json:{...plex,scope:'discover',view:'explore',
    rows:[{title:'Plex picks',items:[{...items[0],title:'Plex Discovery'}]}]}}));
  await click('Explore');
  await button('Open Plex Discovery').waitFor();
  assert.equal(await page.getByTestId('seerr-icon').count(),0);
  await page.route('**/library',r=>r.fulfill({json:{...plex,scope:'music',layoutScope:'test-profile',view:'home',profileName:'Viewer',
    libraries:['Music'],sectionKeys:['8'],musicSections:['8'],servicesAvailable:true,rows:[{title:'Recent',items}]}}));
  await page.route('**/music-page',r=>{
    const kind=r.request().postData().split(':')[1];
    const data=({
      artists:{id:'91',title:'Ensemble',type:'artist'},
      collections:{id:'93',title:'Box Sets',type:'collection'},
      collection:{id:'94',title:'Live Album',type:'album'},
      playlists:{id:'95',title:'Road Trip',type:'playlist'},
      playlist:{id:'96',title:'Opening Track',type:'track'},
      folders:{id:'97',title:'Live Recordings',type:'folder'}
    })[kind]||{id:'92',title:'Concert',type:'album'};
    return r.fulfill({json:[JSON.stringify(data)]});
  });
  const feeds=[];
  await page.route('**/services',r=>{
    const command=r.request().postData();
    if(command==='presence')return r.fulfill({body:JSON.stringify({hasSeerr:true})+'\n'});
    if(command==='seerr:request:123:movie')return r.fulfill({body:JSON.stringify({requested:'pending'})+'\n'});
    feeds.push(command);
    if(command==='seerr:browse:1:Film')return r.fulfill({body:JSON.stringify({titles:[
      {title:'Other',type:'movie',id:126,status:'unknown'},{title:'Film',type:'movie',id:127,status:'available'}]})+'\n'});
    return r.fulfill({body:JSON.stringify({titles:[{title:'Requestable',id:123,type:'movie',status:'unknown'},
      {title:'In Flight',id:124,type:'tv',status:'processing'},{title:'On Server',id:125,type:'tv',status:'available'}]})+'\n'});
  });
  await page.reload();
  await click('Menu');
  await click('Music');
  await button('Ensemble').waitFor();
  await button('Browse').waitFor();
  assert.equal(await button('Back').count(),0);
  await page.keyboard.press('ArrowLeft');
  await button('Music').waitFor();
  await page.keyboard.press('ArrowRight');
  await button('Music').waitFor({state:'hidden'});
  await button('Ensemble').waitFor();
  assert.equal(await button('Next Page').count(),0);
  for(const [tab,list,child] of [['Playlists','Road Trip','Opening Track'],['Collections','Box Sets','Live Album']]){
    await click(tab);
    await click(list);
    await button(child).waitFor();
    await back();
    await button(list).waitFor();
  }
  await click('Browse');
  await button('Ensemble').waitFor();
  await click('Artists');
  await button('Ensemble').waitFor();
  for(const name of ['Albums by Artist','Tracks','Folders'])await button(name).waitFor();
  await click('Albums');
  await button('Concert').waitFor();
  await button('Concert').click({button:'right'});
  await button('Play').waitFor();
  let releaseAlbum;
  const pendingAlbum=new Promise(resolve=>{releaseAlbum=resolve;});
  await page.route('**/music-page',async r=>{await pendingAlbum;await r.fulfill({json:[]});});
  await click('Play');
  await page.getByTestId('library-spinner').waitFor();
  assert.equal(await button('Concert').count(),0);
  await back();
  releaseAlbum();
  await button('Concert').waitFor();
  await back();
  await click('Explore');
  await button('Open Requestable').first().waitFor();
  await page.getByTestId('seerr-icon').waitFor();
  assert.deepEqual(feeds,['browse','movies','series','upcomingMovies','upcomingSeries'].map(id=>'seerr:'+id+':1:'));
  await button('Open Requestable').first().click();
  await button('Request Movie').waitFor();
  assert.equal(await button('Cancel').count(),0);
  await back();
  await button('Search Seerr').waitFor();
  await button('Open In Flight').first().click();
  await page.getByText('The Show has already been requested but is not currently available.',{exact:true}).waitFor();
  await back();
  await button('Open On Server').first().click();
  await button('Go to Show').waitFor();
  await back();
  await button('Open Requestable').first().click();
  await click('Request Movie');
  await page.getByText('pending',{exact:true}).waitFor();
  await back();
  await page.route('**/search/On%20Server',r=>r.fulfill({json:{...plex,scope:'seerr-search',layoutScope:'test-profile',searchTerm:'On Server',
    rows:[{title:'Search results',items:[{title:'On Server',kind:'show',art:'99',action:'item:99',ratingIds:{Tmdb:125}}]}]}}));
  await page.route('**/series/99/*',r=>r.fulfill({json:{...plex,scope:'show-99',layoutScope:'test-profile',rows:[{title:'Season',items:[{...items[0],title:'Found episode'}]}]}}));
  await button('Open On Server').first().click();
  await click('Go to Show');
  await button('Open Found episode').waitFor();
  await back();
  await button('Open On Server').first().waitFor();
  await page.getByTestId('seerr-icon').waitFor();
  await page.route('**/search/Film',r=>r.fulfill({json:{...plex,scope:'film-search',layoutScope:'test-profile',searchTerm:'Film',
    rows:[{title:'Search results',items:[{...items[0],title:'Film',ratingIds:{Tmdb:127}}]}]}}));
  await click('Search Seerr');
  await page.getByRole('textbox',{name:'Search Seerr',exact:true}).fill('Film');
  await page.keyboard.press('Enter');
  await click('Film · Movie · available');
  await click('Go to Movie');
  await button('Play').waitFor();
  await back();
  await button('Film · Movie · available').waitFor();
  await page.keyboard.press('Enter');
  await button('Go to Movie').waitFor();
  assert.equal(feeds.filter(c=>c==='seerr:browse:1:Film').length,1);
  await page.unroute('**/services');
  await page.route('**/services',r=>r.fulfill({body:JSON.stringify(r.request().postData()==='presence'?{hasSeerr:true}:{failed:true})+'\n'}));
  await page.reload();
  await click('Menu');
  await click('Explore');
  await button('Open Plex Discovery').waitFor();
  assert.equal(await page.getByTestId('seerr-icon').count(),0);
  await page.unroute('**/explore');
  await page.unroute('**/services');
  await page.unroute('**/music-page');
  await page.route('**/library',r=>r.fulfill({json:{...plex,nativePlayer:true,scope:'grouped',view:'home',
    profileName:'Viewer',preferences:{groupServers:true},rows:[{title:'Recently Added',items}]}}));
  await page.goto('http://localhost/jellyfin');
  await click('Menu');
  await click('Plex Libraries');
  await click('TV');
  await button('Browse').waitFor();
  await page.goto('http://localhost/jellyfin');
  await click('Menu');
  await click('Viewer');
  await click('Watch Together');
  await page.getByLabel('Room code').fill('bad');
  await click('Choose Video');
  await page.getByRole('alert').waitFor();
  await click('Cancel');
  let hidden=false,pending='Queued';
  await page.route('**/downloads',r=>{
    const body=r.request().postDataJSON();
    if(body.action==='forget'&&body.key==='sample')hidden=true;
    if(body.key==='pending')pending=({first:'Downloading',pause:'Paused',resume:'Downloading',cancel:null})[body.action];
    const files=hidden?[]:[{title:'Downloaded Movie',size:2048,key:'sample'}];
    if(pending)files.push({title:'Transfer',key:'pending',size:1024,total:2048,status:pending});
    return r.fulfill({json:files});
  });
  await page.goto('http://localhost/jellyfin');
  await button('Viewer').waitFor();
  const collapsed=await sidebarItems();
  assert.equal(collapsed[0],'Viewer');
  assert(!collapsed.includes('Open Downloads'));
  await click('Menu');
  assert.deepEqual((await sidebarItems()).slice(0,collapsed.length),collapsed);
  for(let i=0;i<=collapsed.length;i++)await page.keyboard.press('ArrowUp');
  await button('Edit Home Sections').waitFor();
  await page.keyboard.press('ArrowDown');
  await button('Edit Home Sections').waitFor({state:'hidden'});
  await click('Viewer');
  await click('Downloads');
  await click('Download Next');
  await click('Pause');
  await click('Resume');
  await button('Pause').waitFor();
  await click('Cancel');
  await page.getByText('Transfer',{exact:true}).waitFor({state:'hidden'});
  assert.equal(pending,null);
  await click('Hide from List');
  await page.getByText('Save a movie or episode',{exact:false}).waitFor();
  assert(hidden);
  await click('‹ Back');
  await button('Edit Home Sections').waitFor();
  await button('Menu').waitFor();
  let failed=401;
  await page.route('**/library',r=>failed?r.fulfill({status:failed}):r.fallback());
  await page.goto('http://localhost/jellyfin');
  await page.getByText('Sign in again to access this server').waitFor();
  failed=503;
  await click('Retry');
  await page.getByText('Could not reach the server').waitFor();
  failed=0;
  await click('Retry');
  await button('Menu').waitFor();
  assert.deepEqual(errors,[]);
  console.log('PASS watched state, rating, lists, search history, empty recommendations, playlists, resolution, views, tracks, focus, filters, sorting, alphabet, wheel, outside click, Home editor and preferences');
}
(async()=>{
  const browser=await chromium.launch({executablePath:process.argv[2]});
  try {await combinedServers(browser);await recovery(browser);await scrollHome(browser);await watchedHome(browser);await test(browser);} finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
