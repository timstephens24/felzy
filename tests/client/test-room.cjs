// Two actual SDK clients. The in-memory relay never opens a socket.
const assert=require('node:assert/strict');
const {buildSync}=require('esbuild');
const wrapper={exports:{}};
const bundle=buildSync({entryPoints:['watch.js'],write:false,platform:'node',bundle:true,
  nodePaths:process.env.NODE_PATH?.split(require('node:path').delimiter)||[]});
require('./build-watch.cjs');
const statuses=[],peers=[],code='234567',clients=[];
let media=null;
const room={rev:1,code,phase:'idle',epoch:0,positionMs:0,atMs:Date.now(),rate:1,control:'everyone',
  locked:false,waitingOn:[],participants:[]};
class Socket {
  static OPEN=1;
  constructor(){queueMicrotask(()=>{this.readyState=1;this.onopen();});}
  receive(msg){const data=JSON.stringify(msg);queueMicrotask(()=>this.onmessage?.({data}));}
  send(raw){
    const msg=JSON.parse(raw);
    if(msg.type==='status'&&this===peers[1])statuses.push(msg.player);
    if(msg.type==='ping')return this.receive({type:'pong',id:msg.id,serverTime:Date.now()});
    if(msg.type==='join'||msg.type==='create'){
      const peerId='p'+peers.length;peers.push(this);
      room.participants.push({peerId,name:msg.name,client:msg.client,host:peers.length===1,
        connected:true,player:'ready',match:null,offsetMs:0});
      this.receive({type:'joined',code,you:{peerId,token:'a'.repeat(43)},serverTime:Date.now(),room,media});
    }else if(msg.type==='setMedia'){
      media=msg.media;room.epoch++;room.phase='paused';room.positionMs=msg.positionMs;
    }else if(msg.type==='seek')room.positionMs=msg.positionMs;
    else if(msg.type==='play'||msg.type==='pause')room.phase=msg.type==='play'?'playing':'paused';
    else return;
    room.rev++;room.atMs=Date.now();
    for(const p of peers)p.receive({type:'room',...room,media});
  }
  close(){this.readyState=3;}
}
global.WebSocket=Socket;
new Function('module','require',bundle.outputFiles[0].text)(wrapper,require);
const wait=()=>new Promise(r=>setTimeout(r,350));
(async()=>{
  const events=[];
  for(let i=0;i<2;i++){
    const implementation=i?require('./generated/room.js'):wrapper.exports;
    const client=implementation.roomFor('Example',7200,(k,v)=>{if(i)events.push([k,v]);},()=>{},undefined,i===1);
    clients.push(client);
    await client.open(i?code:'',{status:'playing',position:0,paused:true});
    await wait();
  }
  clients[0].control('jump',90);await wait();
  assert.equal(room.positionMs,90000);
  assert(events.some(([k,v])=>k==='jump'&&v===90));
  clients[0].control('pause',0);await wait();
  assert(events.some(([k,v])=>k==='pause'&&v===0));
  for(let i=0;i<5;i++){
    clients[1].update({status:'playing',position:90+Math.floor(i*0.2),paused:false});
    await new Promise(r=>setTimeout(r,160));
  }
  assert(!events.some(([k])=>k==='speed'),'TV sync must not change HDMI playback speed');
  clients[1].update({status:'playing',position:91,paused:false,buffering:true});
  await wait();await wait();
  assert.equal(statuses.at(-1),'buffering');
  clients[1].update({status:'playing',position:92,paused:false,buffering:false});
  await wait();await wait();
  assert.equal(statuses.at(-1),'ready');
  // Same title, substantially different cut. An edition mismatch must
  // never seek the local player to the other cut's timeline.
  const mismatch=[],labels=[];
  const other=wrapper.exports.roomFor('Example',4800,(k,v)=>mismatch.push([k,v]),v=>labels.push(v));
  clients.push(other);
  await other.open(code,{status:'playing',position:0,paused:true});
  await wait();
  assert(labels.includes('Choose the same title and edition'));
  clients[0].control('jump',310);await wait();
  assert(!mismatch.some(([k])=>k==='jump'));
  console.log('PASS Watch Together SDK clients, local relay, remote seek and play, buffering recovery, conflicting editions');
})().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>clients.forEach(c=>c.close()));
