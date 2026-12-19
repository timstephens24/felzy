// Exercise the Plex boundary without a real account or tuner.
const assert=require('node:assert/strict');
const {record,tune,recordings}=require('./dvr.cjs');
const account={service:'Plex',base:'https://media.invalid',token:'private-test-token',device:'test'};
const original=global.fetch;
let ruleActive=true;
let creates=0,stops=0,releases=0,unsafe=false,initial=true;
global.fetch=async(url,options)=>{
  const {pathname,searchParams:q}=new URL(url);
  const box=body=>Response.json({MediaContainer:body});
  assert.equal(options.headers['X-Plex-Token'],account.token);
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
  assert.deepEqual(await recordings(account),['rules','42|Film']);
  await assert.rejects(recordings(account,'99'));
  await assert.rejects(recordings(account,'../42'));
  assert.deepEqual(await recordings(account,'42'),['removed']);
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
  console.log('PASS one-shot and series templates, recording guard, stable playlist URLs, token isolation and tuner release');
}
check().finally(()=>{global.fetch=original;}).catch(e=>{console.error(e);process.exitCode=1;});
