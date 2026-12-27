// The child handles discovery and encryption. Its pipe is never forwarded to a renderer.
const {spawn}=require('node:child_process');
const {createInterface}=require('node:readline');
const path=require('node:path');
const {randomUUID}=require('node:crypto');
const {library}=require('./library.cjs');

function listen(native,origin,active,preferences,allow,deviceID=randomUUID(),pairings) {
  let proc,session,closed=false;
  async function finish(s) {
    if(!s||session!==s)return;
    session=null;
    clearInterval(s.timer);
    await native.command({op:'stop',id:s.id}).catch(()=>{});
    s.reply({generation:s.generation});
  }
  async function report(s) {
    if(session!==s||s.reporting)return;
    s.reporting=true;
    try {
      const m=await native.command({op:'read',id:s.id});
      if(session!==s)return;
      if(m.status==='loading'&&Date.now()-s.start<25000)return;
      if(m.status!=='playing')return finish(s);
      s.paused=m.paused;
      s.reply({generation:s.generation,playing:{kind:'VIDEO',title:s.title,from:s.sender,paused:!!m.paused,
        buffering:!!m.buffering,positionMs:Math.round((m.position||0)*1000),durationMs:Math.round((m.duration||0)*1000),canSeek:m.duration>0}});
    } finally {s.reporting=false;}
  }
  function start() {
    if(closed||preferences?.()?.allowCasting===false)return;
    const child=proc=spawn(process.platform==='win32'?path.join(__dirname,'jre/bin/java.exe'):require('./unix-mpv.cjs').java(),
      ['-Dstdout.encoding=UTF-8','-cp',path.join(__dirname,'cast/*'),'com.timstephens24.felzy.cast.DesktopReceiver'],
      {windowsHide:true,stdio:['pipe','pipe','ignore']});
    const reply=data=>child===proc&&child.stdin.writable&&child.stdin.write(JSON.stringify(data)+'\n');
    const ended=()=>{if(child===proc){proc=null;finish(session);child.kill();}};
    child.once('error',ended);child.once('exit',ended);child.stdin.on('error',ended);
    child.stdin.write(deviceID+'\n'+(pairings?.read()||'')+'\n');
    createInterface({input:child.stdout}).on('line',async line=>{
      if(child!==proc||line.length>65536)return;
      let msg;
      try {
        msg=JSON.parse(line);
        if(msg.event==='pairings'){
          if(typeof msg.value==='string'&&msg.value.length<=5500&&/^[A-Za-z0-9+/]*={0,2}$/.test(msg.value))
            pairings?.write(msg.value);
          return;
        }
        if(msg.event==='pair'){
          const accept=!!active()&&native.idle()&&await allow('Allow '+msg.name+' to cast? Confirm the same code on both devices.\n\n'+msg.code);
          reply({code:msg.code,accept});
        }else if(msg.event==='load'){
          const a=msg.access,service=({PLEX:'Plex',JELLYFIN:'Jellyfin',EMBY:'Emby'})[a.kind];
          const url=new URL(a.baseUrls[0]);
          if(!active()||session||!native.idle()||!service||url.protocol!=='https:'||url.username||url.password||url.search||url.hash)throw Error();
          const account={service,base:url.href.replace(/\/$/,''),device:a.deviceId||randomUUID(),token:a.token,
            userId:service==='Plex'?a.serverId:encodeURIComponent(a.userId)};
          const media=library(account),item=await media.castVideo(msg.video);
          if(child!==proc||session||!native.idle())throw Error();
          if(msg.offset!=null)item.resume=msg.offset/1000;
          const s=session={media,id:randomUUID(),generation:msg.generation,title:item.title,sender:msg.sender,reply,start:Date.now()};
          await native.command({op:'start',id:s.id,item,bottom:0},media,account,origin,{...preferences(),onlyDirect:true});
          if(session===s)s.timer=setInterval(()=>report(s).catch(()=>finish(s)),500);
        }else if(msg.event==='control'&&session){
          const s=session,c=msg.command;
          if(c.type==='stop')return finish(s);
          if(c.type==='togglePause')await native.command({id:s.id,op:'pause',value:s.paused?0:1});
          if(c.type==='seekTo'||c.type==='seekBy')await native.command({id:s.id,op:c.type==='seekTo'?'jump':'seek',value:c.ms/1000});
        }
      } catch {
        if(msg?.event==='load'){
          if(session?.generation===msg.generation)await finish(session);
          else reply({generation:msg.generation});
        }
      }
    });
  }
  // A second desktop session must not advertise a fallback port for the same receiver.
  const lease=require('node:net').createServer(socket=>socket.destroy());
  lease.on('error',()=>{closed=true;});
  if(process.platform!=='win32')start(); // Electron already owns the profile lock.
  else lease.listen('\\\\.\\pipe\\felzy-cast-'+deviceID,()=>{if(closed)lease.close();else start();});
  const retiring=new Set();
  function retire() {
    finish(session);
    const previous=proc;
    proc=null;
    if(!previous)return;
    // EOF lets the Java host unregister Bonjour before exiting.
    const stopped=new Promise(resolve=>{
      const kill=setTimeout(()=>{previous.kill();resolve();},2500);
      previous.once('exit',()=>{clearTimeout(kill);resolve();});
    });
    retiring.add(stopped);
    stopped.then(()=>retiring.delete(stopped));
    previous.stdin.end();
    return previous;
  }
  function close(){
    closed=true;
    retire();
    if(lease.listening)lease.close();
    return Promise.all(retiring);
  }
  function reset(){
    if(closed||(process.platform==='win32'&&!lease.listening))return;
    const previous=retire();
    if(previous)previous.once('exit',()=>{if(!proc)start();});
    else start();
  }
  return {get media(){return session?.media;},close,reset};
}
module.exports={listen};
