const {randomBytes,pbkdf2}=require('node:crypto');
const derive=require('node:util').promisify(pbkdf2);

async function profileRequest(vault,{op,data,revision,salt,pin}){
  if(op==='read')return vault.localProfiles;
  if(op==='random')return randomBytes(16).toString('hex');
  if(op==='derive'&&/^[0-9]{4,8}$/.test(pin)&&/^[a-f0-9]{32}$/.test(salt))
    return (await derive(pin,salt,600000,32,'sha256')).toString('base64');
  if(op==='write'&&typeof data==='string'){
    const current=JSON.parse(vault.localProfiles||'{"revision":0}'),next=JSON.parse(data);
    if(current.revision===revision&&next.revision===revision+1&&next.version===1){
      vault.saveLocalProfiles(data);
      return '';
    }
  }
  throw Error('Profile operation unavailable');
}
module.exports={profileRequest};
