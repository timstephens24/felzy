const {spawn}=require('node:child_process');
const {createInterface}=require('node:readline');
const {createHash}=require('node:crypto');
const fs=require('node:fs');
const path=require('node:path');

// Scope the worker and encrypted file to the current media account and profile.
function services(folder,storage,version,group=()=>[]){
  let worker,owner,pending;
  let epoch=0;
  function close(){
    epoch++;
    const proc=worker;
    worker=owner=null;
    pending?.end();
    pending=null;
    proc?.kill();
  }
  function start(scope,account){
    const file=path.join(folder,'services-'+scope+'.bin');
    const load=file=>fs.existsSync(file)?JSON.parse(storage.decryptString(fs.readFileSync(file))):{};
    const records=load(file);
    const peers=group(account);
    const linked=path.join(folder,'services-linked-v1.bin');
    const shared=peers.length?load(linked):null;
    const previous=peers.filter(row=>identity(row)!==scope).map(row=>load(path.join(folder,'services-'+identity(row)+'.bin')));
    const java=process.platform==='win32'?path.join(__dirname,'jre/bin/java.exe'):require('./unix-mpv.cjs').java();
    const proc=worker=spawn(java,['-Dstdout.encoding=UTF-8','-cp',path.join(__dirname,'cast/*'),
      'com.timstephens24.felzy.services.DesktopServicesKt'],{windowsHide:true,stdio:['pipe','pipe','ignore']});
    owner=scope;
    const stop=()=>{if(worker===proc)close();};
    proc.on('error',stop).on('exit',stop);
    proc.stdin.on('error',stop);
    proc.stdout.on('error',stop);
    createInterface({input:proc.stdout}).on('line',line=>{
      if(worker!==proc)return;
      try{
        if(!line.startsWith('{'))return;
        const {save,view,connection}=JSON.parse(line);
        if(save){
          const target=connection&&shared?linked:file;
          fs.writeFileSync(target+'.new',storage.encryptString(JSON.stringify(save)),{mode:0o600});
          fs.renameSync(target+'.new',target);
          proc.stdin.write('saved\n');
        }else if(view&&!view.finished&&pending){
          pending.write(JSON.stringify(view)+'\n');
          if(!view.qr&&!view.code){pending.end();pending=null;}
        }
      }catch{stop();}
    });
    proc.stdin.write(JSON.stringify({records,version,shared,previous})+'\n');
  }
  function identity(account){
    return createHash('sha256').update(JSON.stringify([account.service,account.device,account.userId,account.profileId,account.base])).digest('hex');
  }
  // Resolve metadata serially so a fast pause or stop cannot overtake start.
  let historyQueue=Promise.resolve();
  function history(account,resolve){
    const generation=epoch;
    const next=historyQueue.then(()=>generation===epoch?sendHistory(account,resolve):undefined);
    historyQueue=next.catch(()=>{});
    return next;
  }
  async function sendHistory(account,resolve){
    const scope=identity(account);
    if(pending||!fs.existsSync(path.join(folder,'services-'+scope+'.bin')))return;
    const generation=epoch;
    const event=await resolve();
    if(!event||generation!==epoch||pending)return;
    if(owner!==scope)close();
    if(!worker)start(scope,account);
    worker.stdin.write('history:'+JSON.stringify(event)+'\n');
  }
  function request(account,command,res){
    if(command.length>4096||/[\r\n]/.test(command)||
      !/^(list|presence|servers:(trakt|anilist|mal|simkl|mdblist):[A-Za-z0-9_,-]*|cancel|ratings:\{.*\}|manual(On|Off):trakt|libraries:(trakt|anilist|mal|simkl|mdblist):(all|only|except):[A-Za-z0-9_,-]*|(connect|disconnect|enable|progressOn|disable):(trakt|anilist|mal|simkl|mdblist)|disconnect:seerr|seerr:(browse|movies|series|upcomingMovies|upcomingSeries):[1-9]\d*:.{0,256}|seerr:request:[1-9]\d*:(movie|tv)|connect:seerr:\{.*\})$/.test(command))throw Error();
    const scope=identity(account);
    if(command==='cancel'){close();return res.end();}
    if(owner!==scope||pending)close();
    if(!worker)start(scope,account);
    pending=res;
    res.setHeader('Content-Type','application/x-ndjson');
    res.on('close',()=>{if(pending===res)close();});
    worker.stdin.write(command+'\n');
  }
  return {request,history,close};
}
// Use the local Discord client only. The shared JVM formatter owns the app ID,
// activity fields, title limits, clock and seek suppression.
function presence(title,connect=address=>require('node:net').connect(address),launch=spawn){
  const java=process.platform==='win32'?path.join(__dirname,'jre/bin/java.exe'):require('./unix-mpv.cjs').java();
  const proc=launch(java,['-Dstdout.encoding=UTF-8','-Dstdin.encoding=UTF-8','-cp',path.join(__dirname,'cast/*'),
    'com.timstephens24.felzy.services.PresenceMessages'],{windowsHide:true,stdio:['pipe','pipe','ignore']});
  const roots=process.platform==='win32'?['\\\\.\\pipe\\']:[...new Set([process.env.XDG_RUNTIME_DIR,process.env.TMPDIR,'/tmp'].filter(Boolean))];
  const addresses=roots.flatMap(root=>Array.from({length:10},(_,i)=>path.join(root,'discord-ipc-'+i)));
  let socket,hello,activity,ready=false,closed=false,timer,previous,last=0;
  function frame(op,payload){
    const data=Buffer.from(payload),header=Buffer.alloc(8);
    header.writeUInt32LE(op);header.writeUInt32LE(data.length,4);
    return Buffer.concat([header,data]);
  }
  function open(index=0){
    if(closed)return;
    if(index>=addresses.length){timer=setTimeout(open,30000);return;}
    const link=socket=connect(addresses[index]);
    let buffer=Buffer.alloc(0);
    link.setTimeout(5000,()=>link.destroy());
    link.on('error',()=>link.destroy()).on('close',()=>{
      ready=false;
      if(!closed)open(index+1);
    }).on('connect',()=>link.write(frame(0,hello))).on('data',data=>{
      if(closed)return;
      buffer=Buffer.concat([buffer,data]);
      while(buffer.length>=8){
        const op=buffer.readUInt32LE(),size=buffer.readUInt32LE(4);
        if(size>65536||op===2)return link.destroy();
        if(buffer.length<8+size)return;
        const payload=buffer.subarray(8,8+size);
        buffer=buffer.subarray(8+size);
        if(op===3)link.write(frame(4,payload));
        if(op!==1||ready)continue;
        try{
          const msg=JSON.parse(payload);
          if(msg.cmd!=='DISPATCH'||msg.evt!=='READY')return link.destroy();
          link.setTimeout(0);ready=true;
          if(activity)link.write(frame(1,activity));
        }catch{return link.destroy();}
      }
    });
  }
  function close(){
    if(closed)return;
    closed=true;clearTimeout(timer);
    if(ready)socket.end(frame(1,JSON.stringify({cmd:'SET_ACTIVITY',args:{pid:process.pid,activity:null},nonce:'stop'})));
    else socket?.destroy();
    socket?.unref();
    proc.kill();
  }
  proc.on('error',close).on('exit',close);
  proc.stdin.on('error',close);
  createInterface({input:proc.stdout}).on('line',line=>{
    if(closed||!line.startsWith('{'))return;
    if(!hello){hello=line;open();return;}
    activity=line;
    if(ready)socket.write(frame(1,activity));
  });
  return {close,sample(m){
    if(closed||!m.status)return;
    const playing=m.status==='playing'&&!m.paused;
    if(!playing&&previous!==true||playing===previous&&Date.now()-last<2000)return;
    previous=playing;last=Date.now();
    proc.stdin.write(JSON.stringify({title,playing,duration:m.duration,position:m.position,rate:m.speed})+'\n');
  }};
}
module.exports={services,presence};
