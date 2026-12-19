const {serve}=require('./live.cjs');
const {accounts}=require('./accounts.cjs');
async function start(session) {
  const vault=accounts({device:require('node:crypto').randomUUID(),list:[]},()=>{});
  await vault.run(new URLSearchParams({action:'login',service:'Jellyfin',server:session.base,username:session.user,password:session.password}));
  delete session.password;
  const host=await serve(session.secret,process.argv[2]||'build/web',vault);
  return {port:host.port,close:async()=>{await host.close();if(vault.active)await vault.run(new URLSearchParams({action:'signout'}));}};
}
if(require.main===module) {
  // Read a single JSON line through a private pipe. EOF ends the session.
  const rl=require('node:readline').createInterface({input:process.stdin});
  rl.once('line',line=>{
    const session=JSON.parse(line);
    start(session).then(({port,close})=>{
      const stop=()=>close().finally(()=>process.exit());
      process.on('SIGINT',stop);
      process.on('SIGTERM',stop);
      if(process.stdin.readableEnded) return stop();
      process.stdin.once('end',stop);
      process.stdin.resume();
      console.log(port);
    }).catch(()=>{
      console.error('Unable to start the Jellyfin test host');process.exit(1);
    });
  });
}
