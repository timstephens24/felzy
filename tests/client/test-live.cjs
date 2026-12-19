const {chromium}=require('playwright-core');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');

async function run(browser) {
  const port=Number(process.argv[3]);
  const url='http://127.0.0.1:'+port;
  const secret=readFileSync(0,'utf8').trim();
  assert.ok(/^[a-f0-9]{48}$/.test(secret),'Invalid test session');
  const page=await browser.newPage({viewport:{width:1280,height:800}});
  page.setDefaultTimeout(10000);
  await page.context().addCookies([{url,name:'lab',value:secret,httpOnly:true,sameSite:'Strict'}]);
  assert.equal((await fetch(url+'/library')).status,403);
  const streams=[],art=[];
  page.on('response',res=>{
    if(res.url().startsWith(url+'/stream/')) streams.push(res.status());
    if(res.url().startsWith(url+'/art/')) art.push(res.status());
  });
  await page.goto(url+'/jellyfin');
  if(process.argv.includes('--open')) {
    await page.waitForEvent('close',{timeout:0});
    return;
  }
  await page.getByTestId('home-home').waitFor();
  if(process.argv.includes('--resume')) {
    await page.getByText('Continue Watching',{exact:true}).waitFor();
    await page.getByTestId('hero-progress').waitFor();
    await page.getByTestId('shelf-0').getByLabel(/^Open Orbit/).waitFor();
    await page.keyboard.press('ArrowDown');
    await page.getByTestId('hero-progress').waitFor({state:'detached'});
    await page.keyboard.press('ArrowUp');
    await page.getByTestId('shelf-0').getByLabel(/^Open Orbit/).waitFor();
    await page.setViewportSize({width:480,height:730});
    await page.getByTestId('hero-progress').waitFor();
    await page.setViewportSize({width:1280,height:800});
  }
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await page.getByTestId('home-libraries').waitFor();
  await page.getByLabel('Felzy',{exact:true}).click();
  await page.getByTestId('home-collection').waitFor();
  // The isolated library contains the bundled WebM, named Zenith (2026).
  await page.getByLabel(/^Open Zenith/).first().click();
  await page.getByLabel('Play',{exact:true}).click();
  const video=page.locator('video');
  const advancing=()=>page.waitForFunction(()=>{
    const v=document.querySelector('video');
    return v.videoWidth===640 && v.currentTime>0.3 && !v.paused;
  });
  await advancing();
  await page.keyboard.press('Space');
  await page.waitForFunction(()=>document.querySelector('video').paused);
  const at=await video.evaluate(v=>v.currentTime);
  await page.waitForTimeout(350);
  assert.equal(await video.evaluate(v=>v.currentTime),at);
  await page.getByLabel('Resume',{exact:true}).click();
  await page.waitForFunction(t=>Math.abs(document.querySelector('video').currentTime-t)>.15,at);
  await page.keyboard.press('Escape');
  await page.getByLabel('Play',{exact:true}).waitFor();
  await page.keyboard.press('Escape');
  await page.getByTestId(/^home-collection/).waitFor();
  await page.getByLabel(/^Open Zenith/).waitFor();
  await page.keyboard.press('Escape');
  await page.getByTestId('home-libraries').waitFor();
  await page.keyboard.press('Escape');
  await page.getByTestId('home-home').waitFor();
  assert.ok(streams.includes(206));
  if(process.argv.includes('--resume')) assert.ok(art.includes(200));
  console.log(process.platform,browser.version(),'Jellyfin library, range playback, pause, resume and Back passed');
}
(async()=>{
  const browser=await chromium.launch({executablePath:process.argv[2],headless:!process.argv.includes('--open')});
  try { await run(browser); } finally {await browser.close();}
})().catch(err=>{console.error(err.name,err.stack.split('\n').filter(s=>s.includes('test-live.cjs:')).join('\n'));process.exitCode=1;});
