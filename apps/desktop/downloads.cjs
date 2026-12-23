const fs=require('node:fs');
const path=require('node:path');
const {randomUUID,createHash}=require('node:crypto');

function owner(account){
  return createHash('sha256').update(JSON.stringify([account.service,account.device,account.profileId||account.userId])).digest('hex');
}
function encryptedRows(file,storage) {
  const read=()=>fs.existsSync(file)?JSON.parse(storage.decryptString(fs.readFileSync(file))):[];
  const write=rows=>{
    const temp=file+'.'+randomUUID();
    try{
      fs.writeFileSync(temp,storage.encryptString(JSON.stringify(rows)),{flag:'wx'});
      fs.renameSync(temp,file);
    }finally{fs.rmSync(temp,{force:true});}
  };
  return {read,write};
}
function scope(a){
  return createHash('sha256').update(JSON.stringify([owner(a),a.base,a.userId,a.profileId])).digest('hex');
}
function progress(folder,storage){
  const {read,write}=encryptedRows(path.join(folder,'progress.bin'),storage);
  const busy=new Set();
  const lookup=(a,id)=>read().find(r=>r.scope===scope(a)&&r.id===id);
  const list=a=>read().filter(r=>r.scope===scope(a)&&!r.synced);
  function save(a,id,sample){
    const row={scope:scope(a),id,position:sample.position,duration:sample.duration,download:!!sample.download,at:Date.now(),key:randomUUID()};
    write([row,...read().filter(r=>r.scope!==row.scope||r.id!==id)]);
    return row;
  }
  function clear(a,id,key){
    const rows=read(),next=rows.filter(r=>r.scope!==scope(a)||r.id!==id||(key&&key!==r.key));
    if(next.length===rows.length)return;
    const saved=key&&rows.find(r=>r.key===key&&r.download&&r.position<r.duration-2);
    if(saved)next.push({...saved,synced:true});
    write(next);
  }
  return {list,lookup,save,clear,busy};
}
function catalog(folder,storage) {
  const {read,write}=encryptedRows(path.join(folder,'downloads.bin'),storage);
  const identity=target=>{
    const s=fs.lstatSync(target,{bigint:true});
    if(!s.isFile()||s.nlink!==1n||!s.ino)return null;
    return [s.dev,s.ino,s.birthtimeNs,s.mtimeNs,s.size].join('/');
  };
  const list=account=>read().filter(r=>r.owner===owner(account));
  return {
    remember(account,title,target,managed=false,id){
      const size=fs.statSync(target).size;
      if(!size)throw Error('Empty file');
      write([{owner:owner(account),title,target,size,...(managed&&id?{id,scope:scope(account)}:{}),identity:managed?identity(target):null,key:randomUUID()},
        ...read().filter(r=>r.target!==target||r.owner!==owner(account))]);
    },
    list:account=>list(account).map(({title,key,size})=>({title,key,size})),
    async open(account,key){
      const row=list(account).find(v=>v.key===key);
      if(!row)throw Error('Unknown download');
      const stat=await fs.promises.lstat(row.target);
      if(!stat.isFile()||stat.size!==row.size)throw Error('File changed');
      if(row.id&&(!row.identity||row.identity!==identity(row.target)||row.scope!==scope(account)))
        throw Error('Download identity changed');
      return row;
    },
    async completed(account,key,trash){
      const row=list(account).find(v=>v.key===key);
      if(!row?.identity||row.identity!==identity(row.target))return false;
      await trash(row.target);
      this.forget(account,key);
      return true;
    },
    forget(account,key){
      write(read().filter(r=>r.owner!==owner(account)||r.key!==key));
    }
  };
}
module.exports={catalog,progress};

// Unknown routes (including VPNs) pause a Wi-Fi-only transfer.
async function wifiRoute(){
  const run=async(file,args)=>(await require('node:util').promisify(require('node:child_process').execFile)(
    file,args,{timeout:6000,windowsHide:true})).stdout.trim();
  try{
    if(process.platform==='win32'){
      const script="$route=Get-NetRoute -DestinationPrefix '0.0.0.0/0' | Sort-Object { $_.RouteMetric + $_.InterfaceMetric } | Select-Object -First 1; if($route){(Get-NetAdapter -InterfaceIndex $route.InterfaceIndex).ifType}";
      return await run('powershell.exe',['-NoProfile','-NonInteractive','-Command',script])==='71';
    }
    if(process.platform==='darwin'){
      const route=await run('/sbin/route',['-n','get','default']);
      const ports=await run('/usr/sbin/networksetup',['-listallhardwareports']);
      const device=ports.match(/Hardware Port: (?:Wi-Fi|AirPort)\\s+Device: (en\\d+)/)?.[1];
      return !!device&&route.match(/interface:\\s+(\\S+)/)?.[1]===device;
    }
    const routes=(await fs.promises.readFile('/proc/net/route','utf8')).trim().split('\\n')
      .map(line=>line.split(/\\s+/)).filter(r=>r[1]==='00000000'&&(Number.parseInt(r[3],16)&1))
      .sort((a,b)=>Number(a[6])-Number(b[6]));
    const device=routes[0]?.[0];
    return !!device&&fs.existsSync('/sys/class/net/'+device+'/wireless');
  }catch{return false;}
}
module.exports.wifiRoute=wifiRoute;

function queue(folder,storage,saved,stream,space=fs.statfsSync,allowed=()=>true){
  const {pipeline}=require('node:stream/promises');
  const file=path.join(folder,'pending-downloads.bin');
  const sessions=new Map();
  let active,abort;
  const jobs=fs.existsSync(file)?JSON.parse(storage.decryptString(fs.readFileSync(file))):[];
  const partial=j=>j.target+'.'+j.key+'.part';
  for(const j of jobs)j.status='Paused';
  function persist(){
    const tmp=file+'.new';
    fs.writeFileSync(tmp,storage.encryptString(JSON.stringify(jobs)));
    fs.renameSync(tmp,file);
  }
  function size(j){
    try{const f=fs.lstatSync(partial(j));if(!f.isFile())throw Error();return f.size;}
    catch(e){if(e.code==='ENOENT')return 0;throw e;}
  }
  async function run(j,account,signal){
    let nextCheck=0;
    async function checkNetwork(){
      if(!await allowed())throw Object.assign(Error('Network restricted'),{code:'WIFI'});
      signal.throwIfAborted();
      nextCheck=Date.now()+10000;
    }
    await checkNetwork();
    let offset=size(j);
    if(fs.existsSync(j.target))throw Object.assign(Error('Exists'),{code:'EEXIST'});
    if(offset&&(!j.validator||j.validator.startsWith('W/')||!j.total||offset>=j.total))offset=0;
    // A paused job must release its queue slot even while waiting for headers.
    const pending=Promise.resolve().then(()=>stream(account,j.id,offset?'bytes='+offset+'-':undefined));
    let stopWaiting,res;
    try{
      res=await Promise.race([pending,new Promise((_,reject)=>{
        stopWaiting=()=>reject(Error('Stopped'));
        signal.addEventListener('abort',stopWaiting,{once:true});
      })]);
    }catch(e){
      if(signal.aborted)pending.then(r=>r?.body?.cancel()).catch(()=>{});
      throw e;
    }finally{signal.removeEventListener('abort',stopWaiting);}
    try{
      if(!res?.ok)throw Error();
      const etag=res.headers.get('etag');
      const validator=etag&&!etag.startsWith('W/')?etag:res.headers.get('last-modified');
      const length=Number(res.headers.get('content-length'));
      if(res.status===206){
        const range=res.headers.get('content-range')?.match(/^bytes (\d+)-(\d+)\/(\d+)$/);
        if(!range||+range[1]!==offset||+range[2]+1!==+range[3]||
          offset&&(j.validator!==validator||j.total!==+range[3])){
          j.validator=null;
          throw Error('Source changed');
        }
        j.total=+range[3];
      }else{
        offset=0;
        j.total=length;
      }
      signal.throwIfAborted();
      const disk=space(path.dirname(j.target));
      if(disk.bavail*disk.bsize<j.total-offset+16*1024*1024)throw Object.assign(Error(),{code:'ENOSPC'});
      if(!offset)fs.rmSync(partial(j),{force:true});
      j.validator=validator;
      persist();
      const output=fs.createWriteStream(partial(j),{flags:offset?'a':'wx'});
      const stalled=setTimeout(()=>output.destroy(Error('Transfer stalled')),90000);
      try{
        await pipeline(res.body,async function*(chunks){
          let written=offset,untilCheck=0;
          for await(const chunk of chunks){
            if(Date.now()>=nextCheck)await checkNetwork();
            stalled.refresh();
            if(j.total&&written+chunk.length>j.total)throw Error('Source length changed');
            if(untilCheck<=0||chunk.length>untilCheck){
              const free=space(path.dirname(j.target));
              const budget=free.bavail*free.bsize-16*1024*1024;
              if(budget<Math.max(chunk.length,j.total-written))throw Object.assign(Error(),{code:'ENOSPC'});
              untilCheck=Math.min(budget,8*1024*1024);
            }
            untilCheck-=chunk.length;
            written+=chunk.length;
            yield chunk;
          }
        },output,{signal});
      }finally{clearTimeout(stalled);}
      signal.throwIfAborted();
      const bytes=size(j);
      if(!bytes||j.total&&bytes!==j.total)throw Error('Incomplete');
      j.status='Saving';
      await fs.promises.link(partial(j),j.target).catch(()=>fs.promises.copyFile(partial(j),j.target,fs.constants.COPYFILE_EXCL));
      // Drop the temporary hard link before recording the file's identity.
      fs.rmSync(partial(j),{force:true});
      try{saved.remember(account,j.title,j.target,true,j.id);}
      catch{fs.unlinkSync(j.target);throw Error('Catalog');}
      jobs.splice(jobs.indexOf(j),1);
    }finally{await res?.body?.cancel().catch(()=>{});}
  }
  function pump(){
    if(active)return;
    const j=jobs.find(v=>v.status==='Queued');
    if(!j)return;
    active=j;
    abort=new AbortController();
    j.status='Downloading';
    run(j,sessions.get(j.key),abort.signal).catch(e=>{
      if(!abort.signal.aborted)j.status=e.code==='WIFI'?'Wi-Fi Required':e.code==='ENOSPC'?'Low Disk Space':e.code==='EEXIST'?'File Already Exists':'Interrupted';
    }).finally(()=>{
      if(j.status!=='Queued')sessions.delete(j.key);
      active=null;
      try{
        if(!jobs.includes(j))fs.rmSync(partial(j),{force:true});
        persist();
      }catch{/* Recovery opens the last saved queue paused. */}
      pump();
    });
  }
  return {
    add(account,id,title,target){
      if(jobs.some(j=>j.target.toLowerCase()===target.toLowerCase())||fs.existsSync(target))return false;
      const j={id,title,target,key:randomUUID(),owner:owner(account),status:'Queued'};
      jobs.push(j);
      try{persist();}catch(e){jobs.pop();throw e;}
      sessions.set(j.key,account);
      pump();
      return true;
    },
    reconnect(account){
      for(const job of jobs){
        if(job.owner===owner(account)&&['Interrupted','Wi-Fi Required'].includes(job.status))
          this.update(account,'resume',job.key);
      }
    },
    update(account,action,key){
      const j=jobs.find(v=>v.owner===owner(account)&&v.key===key);
      if(!j||j.status==='Saving')return;
      if(action==='first'&&j.status==='Queued'){
        jobs.splice(jobs.indexOf(j),1);
        jobs.unshift(j);
      }else if(action==='resume'&&!['Queued','Downloading'].includes(j.status)){
        sessions.set(key,account);
        j.status='Queued';
      }else if(action==='pause'||action==='cancel'){
        if(active===j)abort.abort();
        sessions.delete(key);
        j.status='Paused';
        if(action==='cancel'){
          if(active!==j)fs.rmSync(partial(j),{force:true});
          jobs.splice(jobs.indexOf(j),1);
        }
      }
      persist();
      pump();
    },
    list:account=>jobs.filter(j=>j.owner===owner(account)).map(j=>({
      key:j.key,title:j.title,status:j.status,total:j.total,size:size(j)
    }))
  };
}
module.exports.queue=queue;
