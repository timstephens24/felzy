const {app,BrowserWindow,safeStorage,session,dialog}=require('electron');
const fs=require('node:fs');
const path=require('node:path');
const {randomUUID,randomBytes}=require('node:crypto');
const {serve}=require('./live.cjs');
const {accounts}=require('./accounts.cjs');

// A covered maximized window can start with a blank surface on Windows.
// Keep GPU rendering and timer throttling, but allow Chromium to paint it.
const windows=process.platform==='win32';
if(windows)app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
// mpv embeds into the X11 client window. Wayland sessions use XWayland.
if(process.platform==='linux')app.commandLine.appendSwitch('ozone-platform',require('./unix-mpv.cjs').nativeWayland()?'wayland':'x11');
// Keep the existing Windows taskbar identities across upgrades.
const stable=require('./package.json').productName==='Felzy';
const product=stable?'Felzy':'Felzy Beta';
app.setName(product);
function prepareProfile(){
  const root=app.getPath('appData');
  try {
    const dataDir=windows?require('./windows-profile.cjs').windowsProfile(root,stable):path.join(root,stable?'Felzy':'Felzy Home Lab');
    fs.mkdirSync(dataDir,{recursive:true,mode:0o700});
    app.setPath('userData',dataDir);
    return true;
  } catch {
    dialog.showErrorBox(product,'Could not prepare your profile. Close other copies of Felzy, check disk space and folder permissions, then try again.');
    return false;
  }
}
if(windows)app.setAppUserModelId(stable?'com.timstephens24.felzy.windows':'com.timstephens24.felzy.desktoplab');
let window,host;
if(!prepareProfile()||!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance',()=>{
    if(window?.isMinimized()) window.restore();
    window?.focus();
  });
  app.whenReady().then(start).catch(()=>{
    dialog.showErrorBox(product,'Could not start the desktop app. Check the system keyring or keychain and the installed files.');
    app.quit();
  });
}
app.on('window-all-closed',()=>app.quit());
app.on('before-quit',event=>{
  if(!host) return;
  event.preventDefault();
  const current=host;
  host=null;
  // Give Plex a chance to release a live tuner before Electron exits.
  Promise.race([current.close().catch(()=>{}),new Promise(resolve=>setTimeout(resolve,6000))])
    .finally(()=>app.quit());
});

// Keep pairing approval in a separate, sandboxed window owned by the host.
let castPrompt;
async function castMenu(message,buttons,transport) {
  if(castPrompt||!window||window.isDestroyed())return 0;
  const modal=castPrompt=new BrowserWindow({...window.getContentBounds(),parent:window,modal:true,
    frame:false,transparent:true,resizable:false,skipTaskbar:true,show:false,title:product+' · Cast',
    webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false,devTools:false}});
  modal.setMenu(null);
  modal.webContents.setWindowOpenHandler(()=>({action:'deny'}));
  modal.webContents.on('will-navigate',event=>event.preventDefault());
  const sync=()=>{if(!modal.isDestroyed()&&!window.isDestroyed())modal.setBounds(window.getContentBounds());};
  window.on('move',sync);
  window.on('resize',sync);
  const closed=new Promise(resolve=>modal.once('closed',()=>resolve(0)));
  try {
    const html=`<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
      <style>body{margin:0;background:#0009;color:white;font:20px 'Segoe UI';display:grid;place-items:center;height:100vh}
      main{width:min(78vw,550px);background:#151517;border-radius:29px;padding:18px;max-height:80vh;overflow:auto}
      h1{margin:10px 20px 24px;font-size:24px;white-space:pre-line;overflow-wrap:anywhere}
      button{display:block;background:#232325;border:0;color:white;border-radius:34px;width:100%;text-align:left;
      font:inherit;padding:15px 23px;margin-top:6px;overflow-wrap:anywhere}
      button:focus{background:white;color:#111;outline:none}button:hover{box-shadow:inset 0 0 0 2px #fff}</style>
      <main><h1></h1></main>`;
    await modal.loadURL('data:text/html;charset=utf-8,'+encodeURIComponent(html));
    await modal.webContents.executeJavaScript(`(()=>{
      document.querySelector('h1').textContent=${JSON.stringify(message)};
      const rows=${JSON.stringify(buttons)}.map((title,i)=>{
        const b=document.createElement('button');
        b.textContent=title;b.onclick=()=>window.pick?.(i);
        document.querySelector('main').appendChild(b);return b;
      });
      rows[0].focus();
      onkeydown=e=>{
        if(['Escape','Backspace'].includes(e.key))window.pick?.(0);
        if(e.key==='ArrowUp'||e.key==='ArrowDown'){
          e.preventDefault();
          rows[rows.indexOf(document.activeElement)+(e.key==='ArrowUp'?-1:1)]?.focus();
        }
      };
    })()`);
    // Reuse the same buttons and keyboard focus for transport commands.
    while(!modal.isDestroyed()){
      const choice=modal.webContents.executeJavaScript('new Promise(resolve=>{window.pick=resolve})');
      if(!modal.isVisible())modal.show();
      const index=await Promise.race([choice,closed]);
      if(!transport||!transport(index))return index;
    }
    return 0;
  } catch {return 0;}
  finally {
    window.removeListener('move',sync);
    window.removeListener('resize',sync);
    if(!modal.isDestroyed())modal.destroy();
    castPrompt=null;
  }
}

function desktopServices(vault,state) {
  const native=require('./native.cjs').controller(()=>window,require('electron').screen);
  vault.progress=require('./downloads.cjs').progress(app.getPath('userData'),safeStorage);
  const catalog=require('./downloads.cjs').catalog(app.getPath('userData'),safeStorage);
  native.downloads=async(account,action,key)=>{
    if(action==='play'){
      const row=await catalog.open(account,key);
      if(vault.active!==account)throw Error('Account changed');
      const completed=async()=>{
        if(vault.active===account&&vault.preferences.removeWatched===true)
          await catalog.completed(account,key,file=>require('electron').shell.trashItem(file));
      };
      const tracker=row.id&&await require('./library.cjs').library(account,vault)
        .offlineTracker(row.id,()=>vault.active===account&&native.idle());
      if(vault.active!==account)throw Error('Account changed');
      return {title:row.title,resume:tracker?.resume,art:native.authorizeFile(row.target,completed,tracker),offline:true};
    }
    if(action==='reconnect'&&vault.active===account)transfers.reconnect(account);
    if(action==='forget')catalog.forget(account,key);
    if(['pause','resume','cancel','first'].includes(action))transfers.update(account,action,key);
    return [...transfers.list(account),...catalog.list(account)];
  };
  native.external=async(url,player)=>{
    const mac=process.platform==='darwin';
    let program;
    if(player==='Choose application'){
      const result=await dialog.showOpenDialog(window,{title:'Choose a video player',properties:['openFile'],
        ...(windows||mac?{filters:[{name:'Application',extensions:[mac?'app':'exe']}]}:{})});
      if(result.canceled)return false;
      program=result.filePaths[0];
      if(!path.isAbsolute(program)||windows&&!/^[a-z]:[\\/].*\.exe$/i.test(program)||mac&&!program.endsWith('.app'))return false;
    }else if(['VLC','mpv'].includes(player)){
      program=mac?'/Applications/'+player+'.app':windows?path.join(process.env.ProgramFiles,player==='VLC'?'VideoLAN/VLC/vlc.exe':'mpv/mpv.exe'):'/usr/bin/'+player.toLowerCase();
    }else return false;
    return new Promise((resolve,reject)=>{
      const proc=require('node:child_process').spawn(mac?'/usr/bin/open':program,mac?['-a',program,url]:[url],
        {stdio:'ignore',shell:false,windowsHide:true});
      proc.on('error',reject);
      if(mac)proc.once('exit',code=>resolve(code===0));
      else proc.once('spawn',()=>{proc.unref();resolve(true);});
    });
  };
  native.pickVideo=async prefs=>{
    const extensions=['mp4','mkv','webm','m4v','avi','ts','mov'];
    const result=await dialog.showOpenDialog(window,{title:'Play Download',properties:['openFile'],
      defaultPath:app.getPath(prefs.downloadLocation==='Videos'?'videos':'downloads'),
      filters:[{name:'Video',extensions}]});
    if(result.canceled)return null;
    const file=result.filePaths[0];
    if(!extensions.includes(path.extname(file).slice(1).toLowerCase())||
       !(windows?/^[a-z]:[\\/]/i.test(file):path.posix.isAbsolute(file))||!(await fs.promises.stat(file)).isFile())throw Error('Choose a local video');
    return {title:path.parse(file).name,art:native.authorizeFile(file),offline:true};
  };
  const transfers=require('./downloads.cjs').queue(app.getPath('userData'),safeStorage,catalog,
    (account,id,range)=>require('./library.cjs').library(account).downloadStream(id,range),fs.statfsSync,
    ()=>vault.preferences.wifiOnly!==true||require('./downloads.cjs').wifiRoute());
  function downloadName(title,container){
    const ext=/^(mp4|mkv|webm|m4v|avi|ts|mov)$/i.test(container)?container:'mkv';
    const name=title.replace(/[^\p{L}\p{N} _-]/gu,' ').trim().slice(0,120)||'Video';
    return {name,ext};
  }
  native.download=async(media,id,prefs,owner,show)=>{
    const folder=app.getPath(prefs.downloadLocation==='Videos'?'videos':'downloads');
    if(id===undefined) {
      const error=await require('electron').shell.openPath(folder);
      return {message:error?'Folder Unavailable':'Opened Download Folder'};
    }
    if(show){
      const episodes=await media.showDownloads(id);
      if(!episodes.length)return {message:'No episodes available'};
      let directory=folder;
      if(prefs.askDownload!==false){
        const choice=await dialog.showOpenDialog(window,{defaultPath:folder,properties:['openDirectory','createDirectory']});
        if(choice.canceled)return {message:'Download Canceled'};
        directory=choice.filePaths[0];
      }
      if(vault.active!==owner)throw Error('Account changed');
      let queued=0;
      for(const episode of episodes){
        const {name,ext}=downloadName(episode.title,episode.container);
        if(transfers.add(owner,episode.id,episode.title,path.join(directory,name+'.'+ext)))queued++;
      }
      return {message:queued+' queued · '+(episodes.length-queued)+' already present'};
    }
    const {title,container}=media.downloadInfo(id);
    const {name,ext}=downloadName(title,container);
    let target=path.join(folder,name+'.'+ext);
    if(prefs.askDownload!==false) {
      const choice=await dialog.showSaveDialog(window,{defaultPath:target,filters:[{name:'Video',extensions:[ext]}]});
      if(choice.canceled)return {message:'Download Canceled'};
      target=choice.filePath;
      if(path.extname(target).toLowerCase()!=='.'+ext.toLowerCase())throw Error('Invalid extension');
    }
    return {message:transfers.add(owner,id,title,target)?'Queued · Open Downloads for Progress':'Choose a New File Name'};
  };
  // Keep Bonjour identity stable across restarts without advertising the Plex client ID.
  const castID=require('node:crypto').createHash('sha256').update('Felzy Cast/'+state.device).digest('hex').slice(0,32);
  function pairingStore(role){
    const pairingFile=path.join(app.getPath('userData'),'cast-'+role+'-'+castID+'.bin');
    return {
      clear(){fs.rmSync(pairingFile,{force:true});},
      read(){
        try{return safeStorage.decryptString(fs.readFileSync(pairingFile));}
        catch{return '';}
      },
      write(value){
        if(!value||value===this.read())return;
        fs.writeFileSync(pairingFile+'.new',safeStorage.encryptString(value));
        fs.renameSync(pairingFile+'.new',pairingFile);
      }
    };
  }
  const outgoing=pairingStore('receivers'),incoming=pairingStore('senders');
  native.cast=require('./cast.cjs').sender(castMenu,()=>vault.active,castID,outgoing,()=>{
    incoming.clear();
    native.receiver?.reset();
  });
  native.receive=origin=>require('./receiver.cjs').listen(native,origin,()=>vault.active,()=>vault.preferences,
    async message=>window?.isVisible()&&!window.isMinimized()&&await castMenu(message,['Refuse','Allow & Remember'])===1,castID,incoming);
  return native;
}

async function start() {
  const backend=process.platform==='linux'?safeStorage.getSelectedStorageBackend():null;
  if(backend==='basic_text'||backend==='unknown'||!safeStorage.isEncryptionAvailable()) throw Error('No protected storage');
  const file=path.join(app.getPath('userData'),'servers.bin');
  const state=fs.existsSync(file)?JSON.parse(safeStorage.decryptString(fs.readFileSync(file))):
    {device:randomUUID(),list:[]};
  const vault=accounts(state,next=>{
    fs.writeFileSync(file+'.new',safeStorage.encryptString(JSON.stringify(next)));
    fs.renameSync(file+'.new',file);
  });
  const secret=randomBytes(24).toString('hex');
  const native=desktopServices(vault,state);
  if(native)native.previousDevice=async()=>{
    const {canceled,filePaths}=await dialog.showOpenDialog(window,{title:'Choose the beta 5 plezy.db file',
      properties:['openFile'],filters:[{name:'Beta 5 device settings',extensions:['db']}]});
    if(canceled)return null;
    return require('./accounts.cjs').previousDevice(filePaths[0]);
  };
  if(native)native.services=require('./services.cjs').services(app.getPath('userData'),safeStorage,require('./package.json').version,account=>vault.serviceGroup(account));
  const web=windows||app.isPackaged?path.join(__dirname,'web'):path.join(__dirname,'build','web');
  await fs.promises.access(path.join(web,'app.js'));
  host=await serve(secret,web,vault,native,require('./package.json').version);
  const url='http://127.0.0.1:'+host.port;
  const isolated=session.fromPartition('felzy-home',{cache:false});
  isolated.setPermissionRequestHandler((_wc,permission,reply)=>reply(permission==='fullscreen'&&_wc?.getURL().startsWith(url+'/')));
  isolated.setPermissionCheckHandler((wc,permission)=>permission==='fullscreen'&&wc?.getURL().startsWith(url+'/'));
  await isolated.cookies.set({url,name:'lab',value:secret,httpOnly:true,sameSite:'strict'});
  window=new BrowserWindow({width:1380,height:840,minWidth:600,minHeight:520,
    backgroundColor:'#09090a',icon:windows?path.join(__dirname,'icon.ico'):path.join(web,'felzy-mark.png'),autoHideMenuBar:true,
    webPreferences:{session:isolated,sandbox:true,contextIsolation:true,nodeIntegration:false,devTools:false}});
  window.setMenu(null);
  window.webContents.on('did-start-navigation',(_e,_url,inPlace,main)=>{if(main&&!inPlace) native?.close();});
  window.webContents.on('render-process-gone',()=>native?.close());
  if(vault.preferences.fullscreen===true||vault.preferences.forceTv===true) window.setFullScreen(true);
  window.on('app-command',(event,cmd)=>{
    if(cmd==='browser-backward') {
      event.preventDefault();
      window.webContents.sendInputEvent({type:'keyDown',keyCode:'Backspace'});
      window.webContents.sendInputEvent({type:'keyUp',keyCode:'Backspace'});
    }
  });
  let overlay;
  const layout=()=>{
    if(overlay&&!overlay.isDestroyed()&&!window.isDestroyed()&&!window.isMinimized())overlay.setBounds(window.getContentBounds());
  };
  for(const event of ['move','resize','restore','enter-full-screen','leave-full-screen'])window.on(event,layout);
  window.webContents.setWindowOpenHandler(({url:target,frameName})=>{
    // Only the current host-issued code may leave the app. Never forward an arbitrary renderer URL.
    const link=vault.pendingLink;
    if(link&&target===link&&[url+'/account',url+'/jellyfin'].includes(window.webContents.getURL())){
      require('electron').shell.openExternal(link).catch(()=>{
        dialog.showErrorBox('Could not open the browser','Open plex.tv/link and enter the code shown in Felzy.');
      });
      return {action:'deny'};
    }
    if(!native||target!=='about:blank'||frameName!=='felzy-controls'||overlay)return {action:'deny'};
    return {action:'allow',overrideBrowserWindowOptions:{...window.getContentBounds(),parent:window,
      transparent:true,backgroundColor:'#00000000',frame:false,resizable:false,skipTaskbar:true,hasShadow:false,
      webPreferences:{session:isolated,sandbox:true,nodeIntegration:false,contextIsolation:true,devTools:false}}};
  });
  window.webContents.on('did-create-window',child=>{
    overlay=child;
    child.setMenu(null);
    child.webContents.setWindowOpenHandler(()=>({action:'deny'}));
    child.webContents.on('will-navigate',e=>e.preventDefault());
    child.on('closed',()=>{overlay=null;});
    layout();
  });
  window.webContents.on('will-navigate',(event,target)=>{
    if(![url+'/account',url+'/jellyfin'].includes(target)) event.preventDefault();
  });
  await window.loadURL(url+(vault.active?'/jellyfin':'/account'));
}
