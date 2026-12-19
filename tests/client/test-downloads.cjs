const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {catalog}=require('./downloads.cjs');
const folder=fs.mkdtempSync(path.join(os.tmpdir(),'felzy-downloads-'));
const storage={encryptString:s=>Buffer.from(s),decryptString:b=>b.toString()};
const account={device:'local',service:'Plex',profileId:'first'};
(async()=>{
  const video=path.join(folder,'test file.mkv');
  fs.writeFileSync(video,'example');
  const downloads=catalog(folder,storage);
  downloads.remember(account,'Example',video);
  const [item]=catalog(folder,storage).list(account);
  assert.equal(item.title,'Example');
  assert.equal(item.target,undefined);
  assert.equal((await downloads.open(account,item.key)).target,video);
  for(const other of [{...account,device:'remote'},{...account,profileId:'second'}]){
    assert.deepEqual(downloads.list(other),[]);
    await assert.rejects(downloads.open(other,item.key));
    downloads.forget(other,item.key);
  }
  fs.truncateSync(video,1);
  await assert.rejects(downloads.open(account,item.key));
  downloads.forget(account,item.key);
  assert.deepEqual(downloads.list(account),[]);
  assert(fs.existsSync(video));
  console.log('PASS download restart, profile isolation, file validation and hide without deletion');
})().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>fs.rmSync(folder,{recursive:true,force:true}));
