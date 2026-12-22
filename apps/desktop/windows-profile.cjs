const fs=require('node:fs');
const path=require('node:path');

function directory(folder){
  const stat=fs.lstatSync(folder,{throwIfNoEntry:false});
  if(!stat)return false;
  if(!stat.isDirectory()||stat.isSymbolicLink())throw Error('Invalid profile directory');
  return true;
}

// The encrypted stores and Chromium's key must travel together. Leave browser caches,
// transient .new files and the original profile alone so an older build can still run.
function snapshot(folder){
  return fs.readdirSync(folder).filter(name=>/^(Local State|.+[.]bin)$/i.test(name)).sort().map(name=>{
    const stat=fs.lstatSync(path.join(folder,name),{bigint:true});
    if(!stat.isFile()||stat.isSymbolicLink())throw Error('Invalid profile file');
    return {name,size:stat.size.toString(),stamp:stat.mtimeNs.toString(),id:stat.ino.toString()};
  });
}

function windowsProfile(root,stable){
  const target=path.join(root,stable?'Felzy':'Felzy Beta');
  if(stable)return target;
  const populated=()=>directory(target)&&fs.readdirSync(target).length>0;
  if(populated())return target;
  const legacy=path.join(root,'Felzy Home Lab');
  if(!directory(legacy))return target;
  const files=snapshot(legacy);
  if(!files.length)return target;

  // A private sibling keeps incomplete copies out of userData, including after a crash.
  const stage=fs.mkdtempSync(path.join(root,'Felzy Beta.migrating-'));
  try {
    for(const {name,size} of files){
      const copy=path.join(stage,name);
      fs.copyFileSync(path.join(legacy,name),copy,fs.constants.COPYFILE_EXCL);
      if(fs.statSync(copy,{bigint:true}).size.toString()!==size)throw Error('Incomplete profile copy');
    }
    if(JSON.stringify(snapshot(legacy))!==JSON.stringify(files))throw Error('Profile changed during upgrade');
    if(populated())return target;
    // Windows cannot rename a directory over an empty directory. rmdir refuses nonempty targets.
    if(directory(target))fs.rmdirSync(target);
    fs.renameSync(stage,target);
    return target;
  } finally {
    if(fs.existsSync(stage)){
      for(const {name} of files)fs.rmSync(path.join(stage,name),{force:true});
      fs.rmdirSync(stage);
    }
  }
}

module.exports={windowsProfile};
