const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const {EventEmitter}=require('node:events');
const {test}=require('node:test');

function run(file,platform,overrides={},globals={}){
  const source=fs.readFileSync(path.join(__dirname,file),'utf8');
  const module={exports:{}};
  vm.runInNewContext(source,{module,__dirname,process:{platform},setTimeout,clearTimeout,
    URL,URLSearchParams,AbortController,...globals,require:name=>{
      if(Object.hasOwn(overrides,name))return overrides[name];
      assert.ok(!['./native.cjs','./cast.cjs','./receiver.cjs'].includes(name),name);
      return require(name);
    }},{filename:file});
  return module.exports;
}

function profileFixture(t){
  const root=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'felzy-profile-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const legacy=path.join(root,'Felzy Home Lab'),beta=path.join(root,'Felzy Beta'),stable=path.join(root,'Felzy');
  const {windowsProfile}=require('./windows-profile.cjs');
  return {root,legacy,beta,stable,upgrade:()=>windowsProfile(root,false)};
}

test('Windows fresh beta and stable choose separate roots without importing each other',t=>{
  const {root,legacy,beta,stable,upgrade}=profileFixture(t);
  assert.equal(upgrade(),beta);
  fs.mkdirSync(legacy);
  fs.writeFileSync(path.join(legacy,'servers.bin'),'legacy');
  assert.equal(require('./windows-profile.cjs').windowsProfile(root,true),stable);
  assert.ok(!fs.existsSync(stable));
  fs.mkdirSync(stable);
  fs.writeFileSync(path.join(stable,'servers.bin'),'stable');
  fs.mkdirSync(beta);
  fs.writeFileSync(path.join(beta,'services-linked-v1.bin'),'existing');
  assert.equal(upgrade(),beta);
  assert.deepEqual(fs.readdirSync(beta),['services-linked-v1.bin']);
  assert.equal(fs.readFileSync(path.join(stable,'servers.bin'),'utf8'),'stable');
});

test('Windows upgrade preserves encrypted files, rollback data and subsequent edits',t=>{
  const {root,legacy,beta,upgrade}=profileFixture(t);
  fs.mkdirSync(legacy);
  fs.mkdirSync(beta);
  const files=['Local State','servers.bin','downloads.bin','pending-downloads.bin',
    'cast-receivers-test.bin','cast-senders-test.bin','services-linked-v1.bin','services-test.bin'];
  files.forEach((file,i)=>fs.writeFileSync(path.join(legacy,file),Buffer.from([i,255,0,1])));
  fs.writeFileSync(path.join(legacy,'servers.bin.new'),'unfinished');
  fs.mkdirSync(path.join(legacy,'Cache'));
  const interrupted=fs.mkdtempSync(path.join(root,'Felzy Beta.migrating-'));
  fs.writeFileSync(path.join(interrupted,'servers.bin'),'partial');
  assert.equal(upgrade(),beta);
  assert.deepEqual(fs.readdirSync(beta).sort(),files.sort());
  for(const name of files)assert.deepEqual(fs.readFileSync(path.join(beta,name)),fs.readFileSync(path.join(legacy,name)));
  fs.writeFileSync(path.join(beta,'servers.bin'),'updated');
  assert.equal(upgrade(),beta);
  assert.equal(fs.readFileSync(path.join(beta,'servers.bin'),'utf8'),'updated');
  assert.deepEqual(fs.readFileSync(path.join(legacy,'servers.bin')),Buffer.from([1,255,0,1]));
});

test('Windows profile retries a failed copy and refuses a changing source',t=>{
  const {root,legacy,beta,upgrade}=profileFixture(t);
  fs.mkdirSync(legacy);
  const file=path.join(legacy,'servers.bin');
  fs.writeFileSync(file,'original');
  fs.writeFileSync(path.join(legacy,'Local State'),'key');
  for(const failure of ['full','changed','busy']){
    const mock={...fs,copyFileSync(from,to,flags){
      if(from===file&&failure==='full')throw Error('full');
      fs.copyFileSync(from,to,flags);
      if(from===file&&failure==='changed')fs.writeFileSync(file,'updated by another process');
    },renameSync(){throw Error('busy');}};
    const profile=run('windows-profile.cjs','win32',{'node:fs':mock});
    assert.throws(()=>profile.windowsProfile(root,false),new RegExp(failure));
    assert.ok(!fs.existsSync(beta));
    assert.deepEqual(fs.readdirSync(root),['Felzy Home Lab']);
  }
  assert.equal(upgrade(),beta);
  assert.equal(fs.readFileSync(path.join(beta,'servers.bin'),'utf8'),'updated by another process');
});

test('A failed Windows migration stops startup before opening an empty profile',t=>{
  const {root}=profileFixture(t);
  const app=new EventEmitter();
  let quit=false,notified=false;
  Object.assign(app,{getPath:()=>root,setName(){},setAppUserModelId(){},commandLine:{appendSwitch(){}},
    quit(){quit=true;},requestSingleInstanceLock:()=>assert.fail('unexpected lock')});
  run('desktop.cjs','win32',{electron:{app,dialog:{showErrorBox(){notified=true;}}},
    './package.json':{productName:'Felzy Beta'},
    './windows-profile.cjs':{windowsProfile(){throw Error('copy failed');}}});
  assert.ok(quit&&notified);
  assert.deepEqual(fs.readdirSync(root),[]);
});

test('Windows beta does not follow a profile junction into stable storage',t=>{
  const {legacy,stable,upgrade}=profileFixture(t);
  fs.mkdirSync(stable);
  fs.writeFileSync(path.join(stable,'servers.bin'),'stable');
  fs.symlinkSync(stable,legacy,'junction');
  assert.throws(upgrade,/Invalid profile/);
});

for(const [platform,backend,stable] of [['linux','gnome_libsecret'],['darwin','Keychain'],['win32','DPAPI'],['win32','DPAPI',true],['linux','gnome_libsecret',true],['darwin','Keychain',true],['linux','basic_text'],['linux','unknown']]){
  test(platform+' '+backend+(stable?' stable':''),async t=>{
    const dir=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'felzy-test-'));
    t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
    const app=new EventEmitter();
    let ready,cookie,error,opened,server,receiverOrigin,appId;
    const switches=new Map(),external=[];
    let currentLink;
    app.commandLine={appendSwitch:(key,value)=>switches.set(key,value)};
    if(platform==='win32'){
      app.setAppUserModelId=id=>{appId=id;};
    }
    Object.assign(app,{setName:name=>assert.equal(name,stable?'Felzy':'Felzy Beta'),
      setPath:(key,value)=>{
        assert.equal(key,'userData');
        assert.equal(value,path.join(dir,stable?'Felzy':platform==='win32'?'Felzy Beta':'Felzy Home Lab'));
      },getPath:()=>dir,requestSingleInstanceLock:()=>true,
      whenReady:()=>({then(fn){return ready=fn();}}),quit(){}});
    const isolated={setPermissionCheckHandler(){},setPermissionRequestHandler(){},
      cookies:{set:async options=>{cookie=options;}}};
    class BrowserWindow extends EventEmitter {
      constructor(options){
        super();
        assert.equal(options.webPreferences.sandbox,true);
        this.webContents=new EventEmitter();
        this.webContents.setWindowOpenHandler=fn=>this.open=fn;
      }
      setMenu(){}
      getContentBounds(){return {};}
      async loadURL(url){
        opened=url;
        for(const page of ['/account','/jellyfin']){
          this.webContents.getURL=()=>cookie.url+page;
          currentLink='https://www.plex.tv/link/?pin=FIRST';
          const stale=currentLink;
          assert.equal(this.open({url:currentLink}).action,'deny');
          currentLink='https://www.plex.tv/link/?pin=NEXT';
          assert.equal(this.open({url:stale}).action,'deny');
          assert.equal(this.open({url:currentLink+'&extra=1'}).action,'deny');
          assert.equal(this.open({url:currentLink}).action,'deny');
          assert.deepEqual(external.splice(0),[stale,currentLink]);
          currentLink=null;
        }
        this.webContents.emit('did-start-navigation',{},url,false,true);
        const overlay=this.open({url:'about:blank',frameName:'felzy-controls'});
        assert.equal(overlay.action,'allow');
        assert.equal(overlay.overrideBrowserWindowOptions.webPreferences.sandbox,true);
        assert.equal(this.open({url,frameName:'felzy-controls'}).action,'deny');
      }
    }
    const electron={app,BrowserWindow,shell:{openExternal:async url=>external.push(url)},session:{fromPartition:()=>isolated},
      dialog:{showOpenDialog:async()=>({filePaths:[platform==='win32'?'C:/test.mp4':'/tmp/test.mp4']}),showErrorBox:()=>{error=true;}},safeStorage:{isEncryptionAvailable:()=>true,
        getSelectedStorageBackend:()=>backend}};
    const native={authorizeFile:()=> 'local-test',access:()=>false,close(){}};
    const sender={close(){}};
    const receiver={close(){}};
    // The Windows package places web assets directly beside desktop.cjs.
    const web=path.join(__dirname,'build','web');
    const fixture=file=>file===path.join(__dirname,'web','app.js')?path.join(web,'app.js'):file;
    run('desktop.cjs',platform,{electron,'./package.json':{productName:stable?'Felzy':'Felzy Beta'},
      'node:fs':{...fs,promises:{...fs.promises,stat:async()=>({isFile:()=>true}),access:file=>fs.promises.access(fixture(file))}},
      './native.cjs':{controller:()=>native},
      './cast.cjs':{sender:()=>sender},
      './receiver.cjs':{listen:(controller,origin)=>{
        assert.equal(controller,native);
        receiverOrigin=origin;
        return receiver;
      }},
      './live.cjs':{serve:async(...args)=>{
        Object.defineProperty(args[2],'pendingLink',{get:()=>currentLink});
        assert.equal(args[3],native);
        assert.equal(native.cast,sender);
        assert.equal(typeof native.download,'function');
        assert.equal((await native.pickVideo({})).art,'local-test');
        assert.equal((await native.downloads({device:'fixture'})).length,0);
        assert.equal(args[1],platform==='win32'?path.join(__dirname,'web'):web);
        args[1]=web;
        server=await require('./live.cjs').serve(...args);
        t.after(()=>server.close());
        return server;
      }}});
    if(['basic_text','unknown'].includes(backend)){
      await assert.rejects(ready,/No protected storage/);
      assert.ok(error&&!opened&&!server);
      return;
    }
    await ready;
    if(platform==='linux')assert.equal(switches.get('ozone-platform'),'x11');
    assert.equal(appId,platform==='win32'&&stable?'com.timstephens24.felzy.windows':platform==='win32'?'com.timstephens24.felzy.desktoplab':undefined);
    assert.equal(native.receiver,receiver);
    assert.equal(receiverOrigin,cookie.url);
    assert.equal(opened,cookie.url+'/account');
    assert.equal(cookie.httpOnly,true);
    assert.equal((await fetch(opened)).status,403);
    const blocked=await fetch(cookie.url+'/app.js',{headers:{Cookie:'lab='+cookie.value}});
    assert.equal(blocked.status,403,'Home requires a signed-in account');
    for(const route of ['/account','/account.js','/felzy-mark.png']){
      const res=await fetch(cookie.url+route,{headers:{Cookie:'lab='+cookie.value}});
      assert.equal(res.status,200,route);
      await res.arrayBuffer();
    }
  });
}

for(const [platform,label] of [['linux','Linux'],['darwin','macOS'],['win32','Windows']]){
  test('Plex reports '+label,async()=>{
    const {request}=run('accounts.cjs',platform,{},{
      fetch:async(_,options)=>{
        assert.equal(options.headers['X-Plex-Platform'],label);
        return {ok:true};
      }
    });
    await request({service:'Plex',base:'https://fixture.invalid',device:'test'},'/identity');
  });
}

test('external playback grants one short-lived original file without credentials',async t=>{
  const secret='a'.repeat(48),payload=Buffer.from('test');
  let link;
  const account={token:'private-token'},vault={active:account,preferences:{externalPlayer:'VLC'},
    savePreferences(next){this.preferences=next;}};
  const media={hasVideo:id=>id==='123',stop:async()=>{},asset:async(kind,id)=>{
    assert.equal(kind,'stream');assert.equal(id,'123');
    return new Response(payload,{headers:{'content-type':'video/mp4'}});
  }};
  const native={access:()=>false,external:async url=>{link=url;return true;},close:async()=>{}};
  const {serve}=run('live.cjs',process.platform,{'./library.cjs':{library:()=>media}},{Buffer});
  const server=await serve(secret,__dirname,vault,native);
  t.after(()=>server.close());
  const origin='http://127.0.0.1:'+server.port;
  const post=(route,body)=>fetch(origin+route,{method:'POST',headers:{origin,cookie:'lab='+secret},body});
  assert.equal((await post('/external/345')).status,404);
  assert.equal((await post('/external/123')).status,204);
  assert(!link.includes(secret)&&!link.includes(account.token));
  assert.equal((await fetch(link,{headers:{origin:'https://other.invalid'}})).status,403);
  assert.equal((await fetch(link,{method:'HEAD'})).status,200);
  assert.equal(await (await fetch(link)).text(),'test');
  await post('/preferences',JSON.stringify({externalPlayer:'Felzy'}));
  assert.equal((await fetch(link)).status,403);
});

for(const scenario of ['exit','timeout','reset during shutdown']){
  test('receiver shutdown waits for '+scenario,async()=>{
    const {PassThrough}=require('node:stream');
    let timeout,kills=0,starts=0;
    const child=Object.assign(new EventEmitter(),{stdin:new PassThrough(),stdout:new PassThrough(),
      kill(){kills++;return true;}});
    const {listen}=run('receiver.cjs','darwin',{
      './library.cjs':{},'./unix-mpv.cjs':{java:()=>'/usr/bin/java'},
      'node:child_process':{spawn:()=>{starts++;return child;}},
    },{setTimeout(fn,ms){assert.equal(ms,2500);timeout=fn;return fn;},
      clearTimeout(fn){if(fn===timeout)timeout=null;}});
    const receiver=listen(null,null,null,()=>({allowCasting:true}),null,'test');
    if(scenario==='reset during shutdown')receiver.reset();
    let settled=false;
    const done=receiver.close().then(()=>{settled=true;});
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(child.stdin.writableEnded,true);
    assert.equal(settled,false);
    if(scenario==='timeout')timeout();
    else child.emit('exit',0);
    await done;
    assert.equal(starts,1);
    assert.equal(kills,scenario==='timeout'?1:0);
    if(!kills)assert.equal(timeout,null);
  });
}
