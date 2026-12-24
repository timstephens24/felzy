// Run after exportCast on a test host with a private IPv4 address.
// Uses a selected local interface, synthetic data and a second competing host.
const assert=require('node:assert/strict');
const {profileLink}=require('./profile-link.cjs');
const host=profileLink({}),guest=profileLink({});
const call=(link,action,rest={})=>link.request({transport:'portable',action,...rest});
const wait=async(link,key)=>{
  for(let retry=0;retry<150;retry++){
    const value=await call(link,'status');
    if(value[key])return value;
    assert(!value.closed,'Exchange closed');
    await new Promise(r=>setTimeout(r,40));
  }
  throw Error('Timed out waiting for '+key);
};
(async()=>{
  try{
    const {addresses,temporary}=await call(host,'list');
    assert(temporary);
    assert(addresses?.length,'Select a machine with a private LAN address');
    const ip=addresses[0];
    const payload={version:1,changes:[]};
    assert((await call(guest,'connect',{address:'example.org:1234',payload})).closed);
    assert((await call(guest,'connect',{address:'127.0.0.1:1234',payload})).closed);
    assert((await call(guest,'connect',{address:'8.8.8.8:1234',payload})).closed);
    const big={version:1,changes:Array.from({length:420},(_,index)=>({index,value:'ø'.repeat(490)}))};
    async function start(){
      await call(host,'listen',{address:ip,payload:big});
      const {address}=await wait(host,'address');
      assert.equal(address,ip+':48641');
      await call(guest,'connect',{address,payload});
      const a=await wait(host,'code'),b=await wait(guest,'code');
      assert.match(a.code,/^[0-9]{10}$/);
      assert.equal(a.code,b.code);
      assert.notEqual(a.peer,b.peer);
      await call(host,'approve',{peer:a.peer});
      assert.equal((await call(guest,'status')).packet,undefined);
      return b;
    }
    const previous=await start();
    await call(guest,'cancel');
    await wait(host,'closed');
    const next=await start();
    assert.notEqual(previous.peer,next.peer);
    await call(guest,'approve',{peer:next.peer});
    assert.deepEqual((await wait(host,'packet')).packet,payload);
    assert.deepEqual((await wait(guest,'packet')).packet,big);
    assert((await call(host,'status')).closed);
    await call(host,'listen',{address:ip,payload});
    assert.equal((await wait(host,'address')).address,ip+':48641');
    await call(guest,'listen',{address:ip,payload});
    const fallback=(await wait(guest,'address')).address;
    assert(fallback.startsWith(ip+':')&&fallback!==ip+':48641');
    await call(guest,'cancel');
    await call(host,'cancel');
    console.log('PASS shared device exchange, endpoint filters, user consent, cancellation, reconnect and Unicode payload');
  }finally{host.close();guest.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
