// Bundle the ESM SDK for Hermes. Keep it out of the startup path until a user opts in.
const {buildSync}=require('esbuild');
const fs=require('node:fs');
const path=require('node:path');
const dir=__dirname;
buildSync({absWorkingDir:dir,entryPoints:['watch.js'],outfile:'generated/room.js',
  bundle:true,format:'cjs',platform:'browser',target:'es2019',minify:true,
  nodePaths:process.env.NODE_PATH?.split(path.delimiter)||[],
  banner:{js:`if(!globalThis.TextEncoder)globalThis.TextEncoder=class{
    encode(text){return Uint8Array.from(encodeURIComponent(text).replace(/%([A-F0-9]{2})/g,(_,hex)=>String.fromCharCode(parseInt(hex,16))),c=>c.charCodeAt(0));}
  };
  if(!Promise.withResolvers)Promise.withResolvers=function(){
    let resolve,reject;
    const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});
    return {promise,resolve,reject};
  };
  if(!String.prototype.isWellFormed)Object.defineProperty(String.prototype,'isWellFormed',{
    value:function(){try{encodeURIComponent(this);return true;}catch{return false;}},
    writable:true,configurable:true
  });`}});
fs.copyFileSync(path.join(dir,'openwatchparty-license.txt'),path.join(dir,'generated/openwatchparty-license.txt'));
