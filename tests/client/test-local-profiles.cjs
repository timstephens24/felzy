const assert=require('node:assert/strict');
const {localStore,scopeOf}=require('./local-profiles');
const {profileRequest}=require('./profile-host.cjs');
const source={name:'Plex',layoutScope:'private account',homeProfile:'private home',
  layout:{hidden:['Sports'],homeSources:['local server ID']},
  preferences:{theme:'OLED',hdr:true,linuxHdrPeak:'Off',scaler:'Bilinear',mpvConfig:'local command',favorites:'[42]'}};
function host(){
  const vault={saveLocalProfiles(data){this.localProfiles=data;}};
  return {vault,open:()=>localStore(data=>profileRequest(vault,data))};
}
(async()=>{
  const a=host(),b=host(),one=a.open(),two=b.open();
  await one.load();await two.load();
  assert.equal(one.model(source),source);
  const owner=await one.change({op:'create',name:'Guest',newPin:'0385'},source);
  const id=owner.active,first=owner.profiles[0].id;
  assert(!a.vault.localProfiles.includes('"0385"'));
  assert.deepEqual(one.model(source).layout,{});
  assert.equal(one.model(source).preferences.hdr,true);
  assert.equal(one.model(source).preferences.linuxHdrPeak,'Off');
  assert(!one.model(source).preferences.favorites);
  await one.update(id,scopeOf(source),'preferences',{theme:'Light',hdr:false});
  await one.update(id,scopeOf(source),'layout',{hidden:['News']});
  await one.change({op:'lock'});
  assert.throws(()=>one.model(source),/locked/);
  const again=a.open();
  assert((await again.load()).locked);
  await assert.rejects(again.change({op:'switch',id,pin:'1234'}),/Incorrect/);
  await again.change({op:'switch',id,pin:'0385'});
  await again.change({op:'edit',id,name:'Sam',pin:'0385'});
  await assert.rejects(one.change({op:'switch',id:first}),/unavailable/);
  const snapshot=await again.prepare(source);
  for(const internal of ['private account','0385','local command','local server ID','private home','verifier','salt','hdr','linuxHdrPeak','scaler','favorites'])
    assert(!JSON.stringify(snapshot).includes('"'+internal+'"'));
  await two.change({op:'create',name:'Existing'},source);
  const other={...source,layoutScope:'different server'};
  await two.prepare(other);
  assert.deepEqual(await two.receive(snapshot),[]);
  assert(two.view().profiles.find(p=>p.id===id).pending);
  await assert.rejects(two.change({op:'switch',id}),/unavailable/);
  await assert.rejects(two.change({op:'bind',id,name:'Sam'}),/PIN/);
  await two.change({op:'bind',id,name:'Sam',newPin:'0596'});
  await two.change({op:'switch',id,pin:'0596'});
  assert.deepEqual(two.model(other).layout,{});
  await two.bindMapping(two.mappings(other)[0],other);
  assert.deepEqual(two.model(other).layout,{hidden:['News']});
  assert.equal(two.model(other).preferences.theme,'Light');
  await two.update(id,scopeOf(other),'preferences',{theme:'Other'});
  await again.update(id,scopeOf(source),'preferences',{theme:'New'});
  const changed=await again.prepare(source);
  const key=id+'/preference/theme';
  assert.deepEqual(await two.receive(changed),[key]);
  assert.equal(two.model(other).preferences.theme,'Other');
  assert.deepEqual(await two.receive(changed,{[key]:'remote'}),[]);
  assert.equal(two.model(other).preferences.theme,'New');
  await assert.rejects(two.receive({version:1,changes:[{key:id+'/preference/mpvConfig',value:'whoops'}]}));
  await again.change({op:'switch',id:first});
  assert.deepEqual(again.model(source).layout,source.layout);
  await assert.rejects(again.change({op:'delete',id,pin:'2222'}),/Incorrect/);
  await again.change({op:'delete',id,pin:'0385'});
  const deleted=await again.prepare(source);
  await assert.rejects(two.receive(deleted),/current profile/);
  await two.change({op:'switch',id:two.view().profiles[0].id});
  await two.receive(deleted);
  await two.receive(snapshot);
  assert(!two.view().profiles.some(p=>p.id===id));
  console.log('PASS local storage, PIN, stale writes, portable records, import binding, conflict, tombstone');
})().catch(e=>{console.error(e);process.exitCode=1;});
