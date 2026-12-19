const {spawn}=require('node:child_process');
const {createInterface}=require('node:readline');
const path=require('node:path');
const {randomUUID,createHash}=require('node:crypto');

// Keep the same label when discovery replies arrive in a different order.
function receiverLabels(devices) {
  return devices.map(({name,id})=>{
    if(!devices.some(other=>other.name===name&&other.id!==id))return name;
    const tag=createHash('sha256').update(String(id)).digest('hex').slice(0,6).toUpperCase();
    return name+' · '+tag;
  });
}

function sender(ask,active,deviceID=randomUUID(),pairings,forgetSenders) {
  let child,owner,state,busy=false;
  function close() {
    child?.kill();
    child=owner=state=null;
  }
  function start(account) {
    if(child&&owner===account)return;
    close();
    owner=account;
    const proc=child=spawn(process.platform==='win32'?path.join(__dirname,'jre/bin/java.exe'):require('./unix-mpv.cjs').java(),
      ['-Dstdout.encoding=UTF-8','-cp',path.join(__dirname,'cast/*'),'com.timstephens24.felzy.cast.DesktopCastKt'],
      {windowsHide:true,stdio:['pipe','pipe','ignore']});
    const ended=()=>{if(child===proc)close()};
    proc.once('exit',ended);
    proc.once('error',ended);
    proc.stdin.on('error',ended);
    createInterface({input:proc.stdout}).on('line',line=>{
      if(proc!==child||line.length>65536)return;
      try {const event=JSON.parse(line);if(event.event==='cast')state=event;
        if(event.event==='pairings'&&typeof event.value==='string'&&event.value.length<=5500&&/^[A-Za-z0-9+/]*={0,2}$/.test(event.value))
          pairings?.write(event.value);}catch{}
    });
    proc.stdin.write(deviceID+'\n'+(pairings?.read()||'')+'\n');
  }
  async function open(account,item) {
    if(busy||!account||!item||active()!==account)return;
    busy=true;
    try {
      start(account);
      const current=child;
      const valid=()=>child===current&&active()===account;
      const send=(action,data={})=>valid()&&child.stdin.write(JSON.stringify({action,...data})+'\n');
      const wait=async(test,ms)=>{
        const end=Date.now()+ms;
        while(valid()&&!test()&&Date.now()<end)await new Promise(r=>setTimeout(r,120));
        return valid()&&test();
      };
      send('open');
      const found=await wait(()=>state?.connected||state?.devices.length,7000);
      if(!valid())return;
      if(!found&&!forgetSenders)return await ask('No Felzy receivers found',['Close']);
      if(!state?.connected) {
        // Different network interfaces and DNS-SD replies arrive independently.
        if(found)await new Promise(r=>setTimeout(r,2000));
        if(!valid())return;
        for(;;){
          const list=state?.devices.slice(0,8)||[];
          const choice=await ask(list.length?'Cast to Device':'No Felzy Receivers Found',
            ['Cancel',...receiverLabels(list),'Refresh',...(forgetSenders?['Forget Paired Senders']:[])]);
          if(!valid()||!choice)return;
          if(choice===list.length+1){
            // Keep the browse alive while the menu is open so late replies appear on refresh.
            await new Promise(r=>setTimeout(r,800));
            if(!valid())return;
            continue;
          }
          if(forgetSenders&&choice===list.length+2){
            if(await ask('Forget all devices allowed to cast here?',['Cancel','Forget'])===1&&valid())forgetSenders();
            return;
          }
          if(!list[choice-1])return;
          send('choose',{target:list[choice-1].id});
          break;
        }
        await wait(()=>state?.connected||state?.notice||state?.code,12000);
        if(state?.code)await ask('Confirm '+state.code+' on the receiver',['OK']);
        if(!await wait(()=>state?.connected||state?.notice,60000)||!state.connected)
          return await ask(state?.notice||'Connection failed',['Close']);
      }
      if(!valid())return;
      const {target,name}=state;
      function transport(index){
        if((index!==2&&index!==3)||!valid()||!state?.connected||state.target!==target)return false;
        send(index===2?'pause':'stop');
        return true;
      }
      while(valid()&&state?.connected&&state.target===target){
        const choice=await ask('Cast to '+name,['Close','Play on Receiver','Play / Pause','Stop Playback','Disconnect','Forget Receiver'],transport);
        if(!valid()||!state?.connected||state.target!==target||!choice)return;
        if(choice===1){
          if(await ask('Share this server account with '+name+' for playback?',['Cancel','Play'])!==1)return;
          if(!valid()||!state?.connected||state.target!==target)return;
          const a=account,plex=a.service==='Plex';
          const serverId=plex?a.userId:(await (await require('./accounts.cjs').request(a,'/System/Info/Public')).json()).Id;
          if(!serverId||!valid()||!state?.connected||state.target!==target)return;
          send('play',{item,target,access:{kind:a.service.toUpperCase(),serverId,
            name:a.label,baseUrls:[a.base],token:a.token,userId:plex?undefined:decodeURIComponent(a.userId),
            deviceId:a.device}});
        }else if(choice===5){
          if(await ask('Forget '+name+'?',['Cancel','Forget'])===1&&state?.target===target)send('forget',{target});
          return;
        }else {
          if(choice===4)send('disconnect');
          return;
        }
      }
    } catch {
      close();
      await ask('Unable to start casting',['Close']);
    } finally {
      if(child&&!state?.connected)close();
      busy=false;
    }
  }
  return {open,close};
}
module.exports={sender,receiverLabels};
