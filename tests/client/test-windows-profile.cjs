// Run with Node from the staged portable directory, passing a Windows Electron executable.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {createHash}=require('node:crypto');
const legacy='Felzy Home Lab',beta='Felzy Beta';
const state={device:'test-device',active:'one',preferences:{speed:1.25},list:[
  {device:'one',service:'Plex',userId:'example',token:'fixture',hidden:['2'],layout:{homeSources:['all','include:two']}},
  {device:'two',service:'Emby',userId:'example2',token:'fixture2'}]};
const id=createHash('sha256').update('Felzy Cast/'+state.device).digest('hex').slice(0,32);
if(!process.versions.electron){
  assert.equal(process.platform,'win32');
  const exe=path.resolve(process.argv[2]);
  const root=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'felzy-protected-test-'));
  try {
    for(const phase of ['seed','upgrade','restart','rollback']){
      const result=require('node:child_process').spawnSync(exe,[__filename,root,phase],{
        windowsHide:true,timeout:30000,env:{...process.env,APPDATA:root,LOCALAPPDATA:root}});
      assert.equal(result.status,0,'Electron '+phase+' failed');
      assert.ok(fs.existsSync(path.join(root,phase+'.ok')),phase);
    }
    console.log('PASS Windows Electron encrypted account, preferences, libraries, casting, restart and rollback');
  } finally {fs.rmSync(root,{force:true,recursive:true,maxRetries:3});}
}else{
  const {app,safeStorage}=require('electron');
  const [root,phase]=process.argv.slice(-2);
  assert.ok(['seed','upgrade','restart','rollback'].includes(phase));
  assert.equal(root,process.env.APPDATA);
  app.setPath('appData',root);
  app.setName(beta);
  const old=phase==='seed'||phase==='rollback';
  const folder=old?path.join(root,legacy):require('./windows-profile.cjs').windowsProfile(root,false);
  assert.equal(folder,path.join(root,old?legacy:beta));
  fs.mkdirSync(folder,{recursive:true});
  app.setPath('userData',folder);
  app.whenReady().then(()=>{
    assert.ok(safeStorage.isEncryptionAvailable());
    const save=(file,text)=>fs.writeFileSync(path.join(folder,file),safeStorage.encryptString(text));
    const read=file=>safeStorage.decryptString(fs.readFileSync(path.join(folder,file)));
    const roles=['senders','receivers'];
    if(phase==='seed'){
      save('servers.bin',JSON.stringify(state));
      save('downloads.bin',JSON.stringify([{account:'one',id:'movie',bytes:4096}]));
      save('pending-downloads.bin',JSON.stringify([{account:'two',id:'episode',bytes:32}]));
      for(const role of roles)save('cast-'+role+'-'+id+'.bin','paired-'+role);
    }else{
      const saved=JSON.parse(read('servers.bin'));
      assert.deepEqual(JSON.parse(read('downloads.bin')),[{account:'one',id:'movie',bytes:4096}]);
      assert.deepEqual(JSON.parse(read('pending-downloads.bin')),[{account:'two',id:'episode',bytes:32}]);
      if(phase==='restart')state.preferences.speed=1.5;
      assert.deepEqual(saved,state);
      const vault=require('./accounts.cjs').accounts(saved,next=>save('servers.bin',JSON.stringify(next)));
      assert.deepEqual(vault.active,state.list[0]);
      assert.deepEqual(vault.preferences,state.preferences);
      for(const role of roles)assert.equal(read('cast-'+role+'-'+id+'.bin'),'paired-'+role);
      if(phase==='upgrade')vault.savePreferences({speed:1.5});
    }
    fs.writeFileSync(path.join(root,phase+'.ok'),'ok');
    app.quit();
  }).catch(error=>{console.error(error);app.exit(1);});
}
