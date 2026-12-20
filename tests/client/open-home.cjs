const {randomBytes}=require('node:crypto');
const path=require('node:path');
const {chromium}=require('playwright-core');
const {serve}=require('./live.cjs');

async function openHome(executablePath,headless=false,services) {
  const secret=randomBytes(24).toString('hex');
  const browser=await chromium.launch({executablePath,headless});
  let host;
  try {
    const vault=require('./accounts.cjs').accounts({device:'fixture',list:[]},()=>{});
    host=await serve(secret,path.join(__dirname,'build/web'),vault,services?{services,access:()=>false,close:async()=>{}}:undefined);
    const url='http://127.0.0.1:'+host.port;
    const page=await browser.newPage({viewport:null});
    await page.context().addCookies([{url,name:'lab',value:secret,httpOnly:true,sameSite:'Strict'}]);
    const response=await page.goto(url+'/jellyfin');
    if(!response.ok()) throw Error('Could not open Home');
    const closed=page.waitForEvent('close',{timeout:0}).finally(async()=>{
      await Promise.all([host.close(),browser.close()]);
    });
    return {page,closed};
  } catch(error) {
    await Promise.all([host?.close(),browser.close()]);
    throw error;
  }
}

module.exports={openHome};
