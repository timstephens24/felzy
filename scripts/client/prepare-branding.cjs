// Live hosts require the Felzy mark even when no comparison fixtures are built.
const fs=require('node:fs');
const path=require('node:path');
const dest=path.join(__dirname,'portable/generated');
fs.mkdirSync(dest,{recursive:true});
fs.copyFileSync(process.env.FELZY_MARK || path.resolve(__dirname,'../../assets/branding/felzy-mark.png'),path.join(dest,'felzy-mark.png'));
