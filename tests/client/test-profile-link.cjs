const {profileLink}=require('./profile-link.cjs');
const assert=require('node:assert/strict');
const local=()=>['127.0.0.1'];
const vault=()=>({saveSyncIdentity(value){this.syncIdentity=value;}});
const a=vault(),b=vault(),one=profileLink(a,local),two=profileLink(b,local);
async function poll(side,field){
  for(let i=0;i<160;i++){
    const s=await side.request({action:'status'});
    if(s[field])return s;
    if(s.closed)throw Error('Profile link closed');
    await new Promise(r=>setTimeout(r,25));
  }
  throw Error('Timed out');
}
(async()=>{
  try{
    const payload={version:1,changes:[]};
    const {address}=await one.request({action:'listen',address:local()[0],payload});
    assert.equal(address,'127.0.0.1:48642');
    const other=await two.request({action:'listen',address:local()[0],payload});
    assert(other.address.startsWith('127.0.0.1:')&&other.address!==address);
    await two.request({action:'cancel'});
    await two.request({action:'connect',address,payload});
    const left=await poll(one,'code'),right=await poll(two,'code');
    assert.equal(left.code,right.code);
    assert(!left.known&&!right.known);
    await one.request({action:'approve',peer:left.peer});
    assert(!(await two.request({action:'status'})).packet);
    await two.request({action:'approve',peer:right.peer});
    assert.deepEqual((await poll(one,'packet')).packet,payload);
    assert.deepEqual((await poll(two,'packet')).packet,payload);
    assert.equal(a.syncIdentity.peers.length,1);
    await one.request({action:'forget',peer:left.peer});
    assert.deepEqual(a.syncIdentity.peers,[]);
    // Forget is local. A returning device still requires a new confirmation.
    const restarted=profileLink(a,local);
    try{
      const next=await restarted.request({action:'listen',address:local()[0],payload});
      await two.request({action:'connect',address:next.address,payload});
      const incoming=await poll(restarted,'code'),returning=await poll(two,'code');
      assert.equal(incoming.peer,left.peer);
      assert.equal(incoming.known,false);
      assert.equal(returning.known,true);
      await two.request({action:'approve',peer:returning.peer});
      assert.equal((await restarted.request({action:'status'})).packet,undefined);
      await restarted.request({action:'cancel'});
      await two.request({action:'cancel'});
      assert.deepEqual(a.syncIdentity.peers,[]);
    }finally{restarted.close();}
    await assert.rejects(one.request({action:'connect',address:'example.org:1234',payload}));
    console.log('PASS two TLS endpoints, channel confirmation, transfer and revocation');
  }finally{one.close();two.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
