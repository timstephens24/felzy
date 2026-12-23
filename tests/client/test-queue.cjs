const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {queue,catalog}=require('./downloads.cjs');
const folder=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'felzy-queue-'));
const storage={encryptString:s=>Buffer.from(s),decryptString:b=>b.toString()};
const saved=catalog(folder,storage),a={device:'one'},b={device:'two'};
const file=path.join(folder,'test.mp4');
const wait=ms=>new Promise(r=>setTimeout(r,ms));
async function until(check){
  for(let i=0;i<200;i++){if(check())return;await wait(10);}
  throw Error('Timed out');
}
async function main(){
  let allowed=false,opened=false;
  const restricted=queue(folder,storage,saved,async()=>{opened=true;return new Response('test');},undefined,()=>allowed);
  assert(restricted.add(a,'wifi','Wi-Fi',file+'.wifi'));
  await until(()=>restricted.list(a)[0]?.status==='Wi-Fi Required');
  assert(!opened);
  allowed=true;
  restricted.update(a,'resume',restricted.list(a)[0].key);
  await until(()=>restricted.list(a).length===0);
  assert(opened);
  saved.forget(a,saved.list(a)[0].key);
  // Exercise the real volume check without filling the user's drive.
  const disk=fs.statfsSync(folder);
  const huge=queue(folder,storage,saved,async()=>new Response('small',{
    headers:{'Content-Length':String(disk.blocks*disk.bsize+1)}}));
  const oversized=file+'oversized';
  assert(huge.add(a,'oversized','Too Large',oversized));
  await until(()=>huge.list(a)[0]?.status==='Low Disk Space');
  assert(!fs.existsSync(oversized));
  huge.update(a,'cancel',huge.list(a)[0].key);
  let room=0,mode='short';
  const stream=async(account,id,range)=>{
    if(mode==='resume'){
      assert.equal(range,'bytes=3-');
      return new Response('def',{status:206,headers:{etag:'"one"','Content-Range':'bytes 3-5/6'}});
    }
    return new Response(mode==='short'?'abc':'abcdef',{headers:{etag:'"one"','Content-Length':6}});
  };
  const start=()=>queue(folder,storage,saved,stream,()=>({bsize:1,bavail:room}));
  let q=start();
  assert(q.add(a,'1','Film',file));
  assert(!q.add(a,'1','Film',file));
  await until(()=>q.list(a)[0]?.status==='Low Disk Space');
  const key=q.list(a)[0].key;
  assert.deepEqual(q.list(b),[]);
  q.update(b,'cancel',key);
  room=1e9;
  q.update(a,'resume',key);
  await until(()=>q.list(a)[0]?.status==='Interrupted');
  q=start();
  assert.equal(q.list(a)[0].status,'Paused');
  mode='resume';
  q.update(a,'resume',key);
  await until(()=>saved.list(a).length===1);
  assert.equal(fs.readFileSync(file,'utf8'),'abcdef');
  assert(!q.add(a,'2','Film',file));
  const second=file+'2';
  mode='short';
  q.add(a,'2','Next',second);
  q.add(a,'3','Last',file+'3');
  const last=q.list(a)[1].key;
  q.update(a,'pause',last);
  await until(()=>q.list(a)[0]?.status==='Interrupted');
  mode='restart';
  q.reconnect(b);
  assert.equal(q.list(a)[0].status,'Interrupted');
  q.reconnect(a);
  assert.equal(q.list(a)[1].status,'Paused');
  await until(()=>saved.list(a).length===2);
  assert.equal(fs.readFileSync(second,'utf8'),'abcdef');
  const row=await saved.open(a,saved.list(a)[0].key);
  assert.equal(row.id,'2');
  await assert.rejects(saved.open({...a,base:'https://other.invalid'},row.key),/identity/);
  q.update(a,'cancel',last);
  assert.equal(q.list(a).length,0);
  assert(!fs.readdirSync(folder).some(n=>n.endsWith('.part')));
  let checks=0;
  const falling=queue(folder,storage,saved,async()=>new Response('payload'),
    ()=>({bsize:1,bavail:++checks===1?1e9:1024}));
  assert(falling.add(a,'low','Space',file+'low'));
  await until(()=>falling.list(a)[0]?.status==='Low Disk Space');
  assert(!fs.existsSync(file+'low'));
  falling.update(a,'cancel',falling.list(a)[0].key);
  const order=[];
  let release;
  const held=new Promise(resolve=>{release=resolve;});
  const ordered=queue(folder,storage,saved,async(_,id)=>{
    order.push(id);
    if(id==='4')await held;
    return new Response('data',{headers:{'Content-Length':4}});
  });
  for(const id of ['4','5','6'])ordered.add(a,id,'Film '+id,file+id);
  await until(()=>order.length===1);
  const [first,,lastJob]=ordered.list(a);
  ordered.update(a,'first',lastJob.key);
  ordered.update(a,'pause',first.key);
  await until(()=>saved.list(a).length===4);
  assert.deepEqual(order,['4','6','5']);
  release();
  ordered.update(a,'cancel',first.key);
  await wait(20);
  assert(!fs.existsSync(file+'4'));
  assert.equal(ordered.list(a).length,0);
  console.log('PASS queue, disk space, interruption, restart, ranges, isolation, cancel and existing files');
}
main().finally(()=>fs.rmSync(folder,{recursive:true,force:true}));
