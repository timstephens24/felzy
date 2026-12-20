const {spawn}=require('node:child_process');
const {createInterface}=require('node:readline');
const {createHash}=require('node:crypto');
const fs=require('node:fs');
const path=require('node:path');

// Scope the worker and encrypted file to the current media account and profile.
function services(folder,storage,version){
  let worker,owner,pending;
  function close(){
    const proc=worker;
    worker=owner=null;
    pending?.end();
    pending=null;
    proc?.kill();
  }
  function start(scope){
    const file=path.join(folder,'services-'+scope+'.bin');
    const records=fs.existsSync(file)?JSON.parse(storage.decryptString(fs.readFileSync(file))):{};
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
        const {save,view}=JSON.parse(line);
        if(save){
          fs.writeFileSync(file+'.new',storage.encryptString(JSON.stringify(save)),{mode:0o600});
          fs.renameSync(file+'.new',file);
          proc.stdin.write('saved\n');
        }else if(view&&pending){
          pending.write(JSON.stringify(view)+'\n');
          if(!view.qr&&!view.code){pending.end();pending=null;}
        }
      }catch{stop();}
    });
    proc.stdin.write(JSON.stringify({records,version})+'\n');
  }
  function request(account,command,res){
    if(command.length>4096||/[\r\n]/.test(command)||
      !/^(list|cancel|(connect|disconnect):(trakt|anilist|mal|simkl|mdblist)|disconnect:seerr|connect:seerr:\{.*\})$/.test(command))throw Error();
    const scope=createHash('sha256').update(JSON.stringify([account.service,account.device,account.userId,account.profileId,account.base])).digest('hex');
    if(command==='cancel'){close();return res.end();}
    if(owner!==scope||pending)close();
    if(!worker)start(scope);
    pending=res;
    res.setHeader('Content-Type','application/x-ndjson');
    res.on('close',()=>{if(pending===res)close();});
    worker.stdin.write(command+'\n');
  }
  return {request,close};
}
module.exports={services};
