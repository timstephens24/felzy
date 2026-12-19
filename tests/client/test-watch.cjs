const assert=require('node:assert/strict');
const {buildSync}=require('esbuild');
const wrapper={exports:{}};
const bundle=buildSync({entryPoints:['watch.js'],write:false,platform:'node',bundle:true,
  nodePaths:process.env.NODE_PATH?.split(require('node:path').delimiter)||[]});
new Function('module','require',bundle.outputFiles[0].text)(wrapper,require);
const {roomFor}=wrapper.exports;
let fake;
class Session {
  constructor(options){fake=this;this.resolver=options.resolver;this.state={connection:'connected',room:{code:'234567',participants:[{}]}};}
  on(_,fn){this.changed=fn;}
  async create(){this.host=true;}
  async join(code){this.code=code;}
  setMedia(media,ref,start){this.media=media;this.start=start;}
  playerChanged(){}
  attachPlayer(adapter){this.adapter=adapter;}
  play(){this.adapter.play();}
  pause(){this.adapter.pause();}
  seek(ms){this.adapter.seek(ms);}
  setRate(n){this.adapter.setRate(n);}
  leave(){this.left=true;}
  async close(){}
}
(async()=>{
  const commands=[];
  for(const code of ['','234567']){
    const room=roomFor('Example',5400,(...a)=>commands.push(a),()=>{},Session);
    await room.open(code,{position:22,status:'playing'});
    if(!code){
      assert.deepEqual(fake.media,{title:'Example',durationMs:5400000,kind:'video'});
      assert.equal(fake.start,22000);
    } else assert.equal(fake.code,code);
    assert.deepEqual(fake.resolver.resolve({title:'Other'}),[]);
    assert.equal(fake.resolver.resolve({title:'Example'})[0].durationMs,5400000);
    room.control('jump',90);room.control('pause',1);room.control('pause',0);room.control('speed',1.5);
    assert.deepEqual(commands.splice(0),[['jump',90],['pause',1],['pause',0],['speed',1500]]);
    fake.state.connection='reconnecting';
    fake.adapter.seek(30000);fake.adapter.play();room.control('pause',0);
    assert.deepEqual(commands,[]);
    fake.state.connection='connected';
    fake.adapter.seek(11000);
    assert.deepEqual(commands.splice(0),[['jump',11]]);
    fake.state.connection='ended';
    assert(!room.control('pause',1));
    room.close();assert(fake.left);assert(!room.control('jump',10));
    fake.state.connection='connected';fake.adapter.seek(12000);
    assert.deepEqual(commands,[]);
  }
  const tv=roomFor('Example',5400,()=>{},()=>{},Session,true);
  await tv.open('',{status:'playing',position:12,roomPosition:12.625});
  assert.equal(fake.adapter.positionMs,12625);
  assert.equal(fake.adapter.setRate,undefined);
  tv.update({status:'playing',position:13,roomPosition:13.125});
  assert.equal(fake.adapter.positionMs,13125);
  tv.close();
  console.log('PASS room adapter, host, guest, mismatched titles, controls and leave');
})().catch(e=>{console.error(e);process.exitCode=1;});
