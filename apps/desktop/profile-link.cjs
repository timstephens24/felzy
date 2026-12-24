// A single, user-initiated exchange. TLS identities are local to profile
// sync and have no relationship to casting, sign-in or release signing.
const tls=require('node:tls');
const {randomBytes,createHash}=require('node:crypto');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {promisify}=require('node:util');
const exec=promisify(require('node:child_process').execFile);
const privateIP=ip=>require('node:net').isIPv4(ip)&&/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip);
const networks=()=>Object.values(os.networkInterfaces()).flat().filter(n=>!n.internal&&privateIP(n.address)).map(n=>n.address);
const limit=512*1024;

async function credentials(){
  const folder=await fs.mkdtemp(path.join(os.tmpdir(),'felzy-link-'));
  const store=path.join(folder,'local.p12'),passphrase=randomBytes(24).toString('hex');
  const bundled=path.join(__dirname,'jre','bin',process.platform==='win32'?'keytool.exe':'keytool');
  try{
    const binary=await fs.access(bundled).then(()=>bundled,()=> 'keytool');
    await exec(binary,['-genkeypair','-alias','local','-keystore',store,'-storetype','PKCS12',
      '-storepass:env','FELZY_LINK_PASSWORD','-keyalg','EC','-groupname','secp256r1',
      '-validity','3650','-dname','CN=Felzy Local Profiles','-noprompt'],{
      timeout:30000,windowsHide:true,env:{...process.env,FELZY_LINK_PASSWORD:passphrase}});
    return {pfx:await fs.readFile(store,'base64'),passphrase,peers:[]};
  }finally{await fs.rm(store,{force:true});await fs.rmdir(folder);}
}
// Phone, TV and desktop use the same shared transport for a portable
// session. It runs in a dedicated process with no cast identity or discovery.
function portableLink(){
  let child,pending,idle;
  function close(){
    clearTimeout(idle);
    const old=child;
    child=undefined;
    old?.kill();
    pending?.({closed:true});
    pending=null;
  }
  function request(command){
    if(command.action==='cancel'){close();return {closed:true};}
    if(pending)throw Error('Another exchange request is pending.');
    if(!child){
      const java=process.platform==='win32'?path.join(__dirname,'jre/bin/java.exe'):require('./unix-mpv.cjs').java();
      const proc=child=require('node:child_process').spawn(java,
        ['-Dstdout.encoding=UTF-8','-cp',path.join(__dirname,'cast/*'),'com.timstephens24.felzy.cast.DesktopProfilesKt'],
        {windowsHide:true,stdio:['pipe','pipe','ignore']});
      const stop=()=>{if(child===proc)close();};
      proc.on('exit',stop);proc.on('error',stop);proc.stdin.on('error',stop);
      require('node:readline').createInterface({input:proc.stdout}).on('line',line=>{
        if(child!==proc||!pending)return;
        let data;
        try{data=JSON.parse(line);}catch{return;}
        const resolve=pending;
        pending=null;
        resolve(data);
      });
    }
    clearTimeout(idle);
    idle=setTimeout(close,130000);
    return new Promise(resolve=>{
      const timer=setTimeout(close,15000);
      pending=data=>{clearTimeout(timer);resolve(data);};
      child.stdin.write(JSON.stringify(command)+'\n');
    });
  }
  return {request,close};
}
function profileLink(vault,addresses=networks){
  const portable=portableLink();
  let current,creating;
  function close(){
    const run=current;
    current=null;
    if(!run)return;
    clearTimeout(run.timer);
    run.server?.close();
    run.socket?.destroy();
    run.connecting?.destroy();
  }
  function fail(run){
    if(current!==run||run.received)return;
    close();
  }
  function send(run){
    if(!run.approved||!run.otherApproved||run.sent)return;
    run.sent=true;
    run.socket.write(run.payload+'\n');
  }
  function attach(run,socket){
    if(current!==run||run.socket||!addresses().includes(socket.localAddress)||
       !(privateIP(socket.remoteAddress)||socket.remoteAddress===socket.localAddress)){
      socket.destroy();return;
    }
    run.socket=socket;
    run.server?.close();
    run.server=null;
    socket.on('error',()=>fail(run));
    socket.on('close',()=>fail(run));
    const cert=socket.getPeerCertificate();
    if(!cert.raw||!socket.exportKeyingMaterial)return fail(run);
    run.peer=createHash('sha256').update(cert.raw).digest('hex');
    // Self-issued certificates have no public CA. Bind the comparison to
    // this TLS channel. Neither side sends a record until both confirm.
    run.code=socket.exportKeyingMaterial(4,'EXPORTER-Felzy-Profiles-v1').readUInt32BE().toString().padStart(10,'0');
    let buffer='';
    socket.setEncoding('utf8');
    socket.on('data',chunk=>{
      if(current!==run)return;
      buffer+=chunk;
      if(Buffer.byteLength(buffer)>limit+16)return fail(run);
      while(buffer.includes('\n')){
        const end=buffer.indexOf('\n'),line=buffer.slice(0,end);
        buffer=buffer.slice(end+1);
        if(!run.otherApproved&&line==='accept'){
          run.otherApproved=true;send(run);continue;
        }
        if(!run.sent||run.received)return fail(run);
        try{
          const packet=JSON.parse(line);
          if(packet.version!==1||!Array.isArray(packet.changes))return fail(run);
          run.received=packet;
          socket.end();
        }catch{return fail(run);}
      }
    });
  }
  async function request(command){
    const {action,address,payload,peer}=command;
    if(command.transport==='portable')return portable.request(command);
    if(action==='cancel'){close();return {};}
    if(action==='list')return {addresses:addresses(),peers:vault.syncIdentity?.peers||[]};
    if(action==='forget'){
      close();
      const id=vault.syncIdentity;
      if(id)vault.saveSyncIdentity({...id,peers:id.peers.filter(k=>k!==peer)});
      return {};
    }
    if(action==='listen'||action==='connect'){
      if(current)throw Error('Already active');
      const encoded=JSON.stringify(payload);
      if(!encoded||Buffer.byteLength(encoded)>limit)throw Error('Sync data too large');
      if(!vault.syncIdentity){
        creating??=credentials().then(id=>vault.saveSyncIdentity(id)).finally(()=>{creating=null;});
        await creating;
      }
      if(current)throw Error('Already active');
      const {pfx,passphrase}=vault.syncIdentity;
      const options={pfx:Buffer.from(pfx,'base64'),passphrase,minVersion:'TLSv1.3',
        rejectUnauthorized:false,requestCert:true,handshakeTimeout:10000};
      const run=current={payload:encoded};
      run.timer=setTimeout(()=>failAndClose(),120000);
      function failAndClose(){if(current===run)close();}
      try{
        if(action==='listen'){
          if(!addresses().includes(address))throw Error('Choose a local interface');
          run.server=tls.createServer(options,socket=>attach(run,socket));
          run.server.maxConnections=2;
          await new Promise((resolve,reject)=>{
              // Keep desktop pairing separate from portable profile exchange.
              const server=run.server;
              const ready=()=>{server.off('error',failed);resolve();};
              let port=48642;
              function failed(error){
                if(port&&error.code==='EADDRINUSE'&&current===run){
                  port=0;
                  server.listen(port,address);
                }else{
                  server.off('error',failed);
                  server.off('listening',ready);
                  reject(error);
                }
              }
              server.on('error',failed);
              server.once('listening',ready);
              server.listen(port,address);
          });
          run.address=address+':'+run.server.address().port;
        }else{
          const [host,port,extra]=String(address).split(':');
          if(extra!==undefined||(!privateIP(host)&&!addresses().includes(host))||
            !/^[1-9]\d{3,4}$/.test(port)||Number(port)>65535||Number(port)<1024)throw Error('Invalid endpoint');
          run.connecting=tls.connect({...options,host,port:Number(port)},()=>attach(run,run.connecting));
          run.connecting.on('error',()=>fail(run));
        }
      }catch(e){failAndClose();throw e;}
    }
    const run=current;
    if(!run)return {closed:true};
    const known=vault.syncIdentity.peers.includes(run.peer);
    if(action==='approve'){
      if(!run.code||peer!==run.peer||run.approved)throw Error('Expired confirmation');
      run.approved=true;run.socket.write('accept\n');send(run);
    }
    if(run.received){
      if(!known){
        const id=vault.syncIdentity;
        vault.saveSyncIdentity({...id,peers:[...id.peers,run.peer].slice(-32)});
      }
      close();
      return {packet:run.received};
    }
    return {address:run.address,code:run.code,peer:run.peer,known,approved:!!run.approved};
  }
  return {request,close(){portable.close();close();}};
}
module.exports={profileLink};
