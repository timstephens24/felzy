// Entry point in a disposable copy of the packaged application.
const {app,BrowserWindow}=require('electron');
const assert=require('node:assert/strict');
const path=require('node:path');
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const picture=require('./TestMacPicture.node');
const surface=require('./player/FelzyVideo.node');
const native=require('./native.cjs');
const create=native.controller;
let host;
native.controller=(...args)=>host=create(...args);
app.setPath('appData',process.env.FELZY_TEST_PROFILE);
// Never access the user's Keychain in the unsigned test copy.
assert(!require('node:fs').existsSync(path.join(process.env.FELZY_TEST_PROFILE,'Felzy Home Lab')));
const storage=require('electron').safeStorage;
storage.isEncryptionAvailable=()=>true;
storage.encryptString=storage.decryptString=()=>{throw Error('Unexpected credential access');};
const timeout=setTimeout(()=>{console.error('Embedded playback timed out');app.exit(1);},45000);
async function exercise(win){
  async function visible(label){
    await wait(450);
    const fraction=await picture(win.getNativeWindowHandle());
    console.log(label,'test pattern fraction',fraction);
    assert(fraction>=0,'Could not sample the test window');
    assert(fraction>0.4,'Video obscured after '+label);
  }
  const cmd=(op,value)=>host.command({id:1,op,value});
  async function until(fn){
    for(let i=0;i<100;i++){
      const s=await cmd('status');
      if(fn(s))return s;
      assert(!['failed','closed','ended'].includes(s.status),s.status);
      await wait(100);
    }
    throw Error('Timeout waiting for playback');
  }
  try{
    for(let iteration=0;iteration<2;iteration++){
      assert(await win.webContents.executeJavaScript("!!window.open('about:blank','felzy-controls')",true));
      const overlay=win.getChildWindows()[0];
      assert(overlay);
      const art=host.authorizeFile(path.resolve(process.env.CLIP));
      await host.command({id:1,op:'start',item:{art,offline:true}},null,null,null,
        {displayDefaults:true,matchRate:false,matchResolution:false,playbackFullscreen:false});
      const s=await until(s=>s.position>0.5);
      console.log('Playback',s.hw,s.vo,s.ao,s.duration);
      assert.equal(s.vo,'libmpv');
      const first=surface.frames();
      await wait(300);
      assert(first>0 && surface.frames()>first,'Visible NSView must submit frames');
      console.log('Rendered frames',surface.frames());
      assert.equal(BrowserWindow.getAllWindows().length,2);
      await visible('initial playback');
      await cmd('pause',1);
      await until(s=>s.paused);
      win.setContentSize(950,540);
      await visible('paused resize');
      assert(overlay.isVisible());
      assert.equal(overlay.getBounds().width,win.getContentBounds().width);
      await cmd('jump',5);
      await until(s=>s.paused&&s.position>=4.9);
      console.log('Paused, resized and sought with overlay');
      if(iteration){
        await cmd('jump',0);
        await until(s=>s.paused&&s.position<1);
        await cmd('pause',0);
        await until(s=>!s.paused);
      }
      {
        for(const full of [true,false]){
          const changed=new Promise(resolve=>win.once(full?'enter-full-screen':'leave-full-screen',resolve));
          console.log('Request fullscreen',full);
          await cmd('fullscreen');
          await Promise.race([changed,wait(10000).then(()=>{throw Error('Fullscreen transition timeout');})]);
          assert.equal(win.isFullScreen(),full);
          await visible(full?'fullscreen':'fullscreen exit');
        }
      }
      await cmd('pause',0);
      await until(s=>!s.paused&&s.position>(iteration?1:5.5));
      for(const [width,height] of [[800,580],[1320,760],[940,640],[1150,660]]){
        win.setContentSize(width,height);
        await wait(75);
      }
      await visible('playing resize');
      if(iteration)await until(s=>s.status==='ended');
      console.log('Playback resumed');
      await cmd('stop');
      overlay.close();
      await wait(250);
      assert(host.idle());
      assert.equal(surface.frames(),0);
    }
  }finally{await host.close();}
  console.log('Embedded playback, resize, fullscreen, controls, stop, restart and EOF passed');
  clearTimeout(timeout);
  app.quit();
}
app.once('browser-window-created',(_,win)=>{
  win.webContents.once('did-finish-load',()=>{
    exercise(win).catch(error=>{console.error(error);app.exit(1);});
  });
});
require('./desktop-host.cjs');
