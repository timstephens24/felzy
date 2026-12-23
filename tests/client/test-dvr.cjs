// Exercise the Plex boundary without a real account or tuner.
const assert=require('node:assert/strict');
const {record,tune,recordings}=require('./dvr.cjs');
const account={service:'Plex',base:'https://media.invalid',token:'private-test-token',device:'test'};
const original=global.fetch;
let ruleActive=true,airActive=true,restricted=false;
let creates=0,stops=0,releases=0,unsafe=false,initial=true;
global.fetch=async(url,options)=>{
  const {pathname,searchParams:q}=new URL(url);
  const box=body=>Response.json({MediaContainer:body});
  assert.equal(options.headers['X-Plex-Token'],account.token);
  if(pathname==='/media/subscriptions/scheduled'){
    if(restricted)return new Response(null,{status:403});
    return box({MediaGrabOperation:airActive?[{key:'/media/grabbers/operations/55',status:'scheduled',Metadata:{title:'Pilot',beginsAt:123}}]:[]});
  }
  if(pathname==='/media/grabbers/operations/55'&&options.method==='DELETE'){
    airActive=false;
    return new Response(null,{status:204});
  }
  if(pathname==='/media/subscriptions/template') return box({SubscriptionTemplate:[{MediaSubscription:[
    {selected:true,parameters:'hints%5Bguid%5D=movie',type:1,targetLibrarySectionID:3,
      Setting:unsafe?[]:[{id:'oneShot',value:'false'}]},
    {type:2,parameters:'hints%5Bguid%5D=show',targetLibrarySectionID:4,Setting:unsafe?[]:[{id:'oneShot'}]}]}]});
  if(pathname==='/media/subscriptions/42'&&options.method==='DELETE'){
    ruleActive=false;
    return new Response(null,{status:204});
  }
  if(pathname==='/media/subscriptions'&&options.method==='GET')
    return box({MediaSubscription:ruleActive?[{key:'42',title:'Film'}]:[]});
  if(pathname==='/media/subscriptions') {
    assert.equal(options.method,'POST');
    assert.equal(q.get('prefs[oneShot]'),creates?'false':'true');
    assert.equal(q.get('hints[guid]'),creates?'show':'movie');
    creates++;
    return box({MediaSubscription:[{key:'42'}]});
  }
  if(pathname.endsWith('/tune')) return box({MediaSubscription:[{MediaGrabOperation:[
    {Metadata:{key:'/library/metadata/123',ratingKey:'123'}}]}]});
  if(pathname.endsWith('/decision')) return box({});
  if(pathname.endsWith('/start.m3u8')) {
    if(initial) {
      initial=false;
      return new Response('#EXTM3U\n#EXT-X-TARGETDURATION:2\n#EXTINF:0.000000,\npart.ts\n');
    }
    return new Response('#EXTM3U\n#EXT-X-TARGETDURATION:2\n#EXTINF:2,\npart.ts?X-Plex-Token='+account.token+'\n');
  }
  if(pathname.endsWith('/part.ts')) {
    assert.equal(q.has('X-Plex-Token'),false);
    return new Response('video');
  }
  if(pathname.endsWith('/stop')) stops++;
  else if(pathname==='/:/timeline'&&q.get('state')==='stopped') releases++;
  else assert.fail('Unexpected request');
  return new Response('');
};
async function check(){
  assert.equal((await record(account,'movie')).key,'42');
  assert.equal((await record(account,'episode',true)).key,'42');
  unsafe=true;
  await assert.rejects(record(account,'series'));
  const menu=async()=> (await recordings(account)).slice(1).map(JSON.parse);
  const [rule,air]=await menu();
  assert.deepEqual([rule.type,rule.name,air.type,air.name,air.start],['rule','Film','air','Pilot',123]);
  restricted=true;
  await assert.rejects(recordings(account,air.ticket));
  assert.deepEqual(await recordings(account),['denied']);
  assert.ok(ruleActive&&airActive);
  restricted=false;
  await assert.rejects(recordings(account,'../42'));
  const ticket=(await menu())[1].ticket;
  assert.deepEqual(await recordings(account,ticket),['removed','']);
  assert.ok(ruleActive&&!airActive);
  await assert.rejects(recordings(account,ticket));
  assert.deepEqual(await recordings(account,(await menu())[0].ticket),['removed','42']);
  assert.deepEqual(await recordings(account),['rules']);
  assert.equal(creates,2);
  const session=await tune(account,{channel:'3',dvr:'1'});
  try {
    async function read(path){
      let value;
      await session.relay(path,{setHeader(){},end:v=>{value=v.toString();}});
      return value;
    }
    const first=await read(session.stream);
    assert.ok(!first.includes(account.token)&&first.includes('#EXTINF:2,'));
    assert.equal(await read(session.stream),first);
    assert.equal(await read(first.trim().split('\n').pop()),'video');
    await assert.rejects(read('/live/unknown/0'));
  } finally {
    await session.stop();
    await session.stop();
  }
  assert.equal(stops,1);
  assert.equal(releases,1);
  for(const service of ['Jellyfin','Emby']){
    const user={service,base:account.base,userId:'abc',token:'test',device:'test'};
    let allowed=false,offline=false,failDelete=false,ignored=false;
    const pending=new Set(['Timers','SeriesTimers']),writes=[];
    global.fetch=async(url,{method})=>{
      const path=new URL(url).pathname;
      if(path==='/Users/abc')return Response.json({Id:'abc',Policy:{EnableLiveTvManagement:allowed}});
      assert.ok(allowed);
      if(offline)throw Error('offline');
      const type=path.split('/')[2];
      assert.ok(['Timers','SeriesTimers'].includes(type));
      if(method==='DELETE'){
        assert.equal(path,'/LiveTv/'+type+'/abc');
        if(failDelete)return new Response(null,{status:503});
        writes.push(type);
        if(!ignored)pending.delete(type);
        return new Response(null,{status:204});
      }
      return Response.json({Items:pending.has(type)?[{Id:'abc',Name:'Show | Pilot',Status:'New'},
        {Id:'../bad'},{Id:'ended',Status:'Completed'}]:[]});
    };
    assert.deepEqual(await recordings(user),['denied']);
    allowed=true;
    const get=async()=> (await recordings(user)).slice(1).map(JSON.parse);
    const [one,series]=await get();
    assert.equal(one.type,'air');assert.equal(series.type,'series');
    allowed=false;
    assert.deepEqual(await recordings(user,one.ticket),['denied']);
    allowed=true;
    const stale=(await get())[0];
    await assert.rejects(recordings(user,stale.ticket,()=>false));
    offline=true;
    await assert.rejects(get());
    offline=false;
    failDelete=true;
    await assert.rejects(recordings(user,(await get())[0].ticket));
    assert.deepEqual(writes,[]);
    failDelete=false;
    ignored=true;
    await assert.rejects(recordings(user,(await get())[0].ticket));
    ignored=false;
    for(const type of ['air','series']){
      const entry=(await get())[0];
      assert.equal(entry.type,type);
      assert.equal((await recordings(user,entry.ticket))[0],'removed');
      await assert.rejects(recordings(user,entry.ticket));
    }
    assert.deepEqual(writes,['Timers','Timers','SeriesTimers']);
  }
  console.log('PASS scoped airing and rule cancellation, restricted accounts, offline and unconfirmed writes');
  console.log('PASS one-shot and series templates, recording guard, stable playlist URLs, token isolation and tuner release');
}
check().finally(()=>{global.fetch=original;}).catch(e=>{console.error(e);process.exitCode=1;});
