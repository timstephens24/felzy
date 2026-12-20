import React,{useLayoutEffect,useRef,useState} from 'react';
const {updateForm}=require('./serverAddress');
const brand=require('./felzy-wordmark.png');

// Keep the TV access screen's 960 × 540 coordinate system on both desktop pages.
const styles=`
.server-access{position:fixed;inset:0;z-index:1000;overflow:auto;display:flex;background:#0b0b0d;color:white;
  font:500 max(.85px,min(.104167vw,.185185vh))/1.2 system-ui;color-scheme:dark}
.server-access *{box-sizing:border-box}
.server-access form{margin:auto;width:820em;min-height:490em;display:flex;flex-direction:column}
.server-access img{width:102em;height:38em;object-fit:contain}
.server-access .columns{display:flex;flex:1;align-items:center;justify-content:space-between}
.server-access .intro{width:350em}
.server-access .fields{width:405em}
.server-access .tag{font-size:12em;letter-spacing:.167em;font-weight:700;color:#ffa124;margin-bottom:.833em}
.server-access h1{font-size:36em;line-height:1.15;letter-spacing:-.028em;margin:0 0 .389em}
.server-access .detail{font-size:17em;line-height:1.41;font-weight:400;color:#b7b7bf;overflow-wrap:anywhere}
.server-access label{display:block;margin-bottom:5em}
.server-access label span{display:block;font-size:14em;margin-bottom:.286em;font-weight:600;color:#b7b7bf}
.server-access label:focus-within span{color:#ffa124}
.server-access :is(input,select,button){display:block;margin:0;width:100%;border:0;padding:0 .824em;
  font:inherit;font-size:17em;height:2.235em;border-radius:.588em;background:#242427;color:white;outline:none}
.server-access :is(input,select):hover{box-shadow:inset 0 0 0 .118em white}
.server-access :is(input,select):focus{box-shadow:inset 0 0 0 .118em #ffa124}
.server-access .actions{display:flex;gap:12em;padding-top:11em}
.server-access button{cursor:pointer;font-weight:600;border-radius:2em;height:2.824em}
.server-access button:is(:focus,:hover):enabled{background:white;color:#111114}
.server-access button:disabled{opacity:.55;cursor:wait}
.server-access button.cancel{width:auto;align-self:flex-start;font-size:15em;height:2.733em;padding:0 1.2em;margin-bottom:.533em}
.server-access .servers{max-height:310em;overflow:auto}
.server-access .servers button{text-align:left;border-radius:.72em;font-size:18em;height:3em;padding:0 1em;
  margin-bottom:.444em;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
@media(max-width:760px){
  .server-access{font-size:1px}
  .server-access form{width:min(90vw,405em);padding:24em 0}
  .server-access .columns{flex-direction:column;gap:20em;margin:24em 0}
  .server-access .intro,.server-access .fields{width:100%}
  .server-access .actions{flex-wrap:wrap}
  .server-access .actions button{flex:1 0 145em}
}`;

export default function ServerSignIn({service,busy,message,emby,onConnect,onCancel}){
  const form=useRef(null);
  const [cloud,setCloud]=useState(service==='Emby');
  const [manual,setManual]=useState(service==='Emby');
  const [error,setError]=useState('');
  const choosing=!!emby?.length;
  useLayoutEffect(()=>{
    const node=form.current;
    if(choosing)return node.querySelector('.servers button')?.focus();
    if(!cloud)updateForm(node);
    node.elements[cloud||manual&&service==='Jellyfin'?'username':'server'].focus();
  },[cloud,manual,choosing,service]);
  function connect(quick){
    if(busy)return;
    const node=form.current;
    const {username,password}=node.elements;
    const result=cloud?{url:''}:updateForm(node,true);
    if(result.error){
      setError(result.error);
      node.elements.server.focus();
      return;
    }
    setError('');
    if(quick)return onConnect({action:'quick',server:result.url});
    if(!manual)return setManual(true);
    const payload={action:cloud?'embyLogin':'login',service,server:result.url,username:username.value,password:password.value};
    password.value='';
    onConnect(payload);
  }
  function keys(e){
    if(e.isComposing)return;
    if(e.key==='Escape'){e.preventDefault();onCancel();return;}
    const button=e.target.tagName==='BUTTON';
    if(e.target.tagName==='SELECT'||(!button&&!['ArrowUp','ArrowDown'].includes(e.key)))return;
    const step={ArrowUp:-1,ArrowDown:1,ArrowLeft:-1,ArrowRight:1}[e.key];
    if(!step)return;
    const fields=[...form.current.querySelectorAll('button:enabled,input:enabled,select:enabled')];
    e.preventDefault();
    fields[fields.indexOf(e.target)+step]?.focus();
  }
  const quick=<button type="button" disabled={busy} onClick={()=>connect(true)}>Quick Connect</button>;
  const signIn=<button type="submit" disabled={busy}>Sign In</button>;
  return <div className="server-access" onKeyDown={keys}>
    <style>{styles}</style>
    <form ref={form} method="post" aria-busy={!!busy} onSubmit={e=>{e.preventDefault();connect(false);}}
      onInput={()=>{setError('');if(!cloud)updateForm(form.current);}}>
      <img src={brand} alt="Felzy Beta"/>
      <div className="columns">
        <div className="intro">
          <div className="tag">{choosing?'EMBY':'ADD SERVER'}</div>
          <h1>{choosing?'Select Server':cloud?'Emby Connect':'Sign In to '+service}</h1>
          <div className="detail" role="status">
            {error||message||(busy?'Connecting…':choosing?'Choose an Emby server to open its libraries.':
              cloud?'Sign in with your Emby Connect email and password at connect.emby.media.':
              'Enter an IP address or hostname. Leave the port blank to use the default.')}
            {!cloud&&!choosing&&<div data-insecure hidden/>}
          </div>
        </div>
        {choosing?<div className="fields servers">{emby.map((name,index)=>
          <button key={index} type="button" disabled={busy} onClick={()=>onConnect({action:'embySelect',index})}>{name}</button>
        )}</div>:<div className="fields">
          {!cloud&&<>
            <label><span>Protocol</span><select name="protocol" disabled={busy}>
              <option value="https">HTTPS</option><option value="http">HTTP</option>
            </select></label>
            <label><span>Server address</span><input name="server" autoComplete="off" placeholder="IP address or hostname"
              disabled={busy} onBlur={()=>updateForm(form.current,true)}/></label>
            <label><span>Port</span><input name="port" inputMode="numeric" disabled={busy}/></label>
          </>}
          {manual&&<React.Fragment key={String(cloud)}>
            <label><span>{cloud?'Email or Username':'Username'}</span><input name="username" autoComplete="username" required disabled={busy}/></label>
            <label><span>Password</span><input name="password" type="password" autoComplete="current-password" disabled={busy}/></label>
          </React.Fragment>}
          <div className="actions">
            {!manual&&quick}
            {signIn}
            {manual&&(service==='Jellyfin'?quick:<button type="button" disabled={busy}
              onClick={()=>{setError('');setCloud(!cloud);}}>{cloud?'Use Server':'Emby Connect'}</button>)}
          </div>
        </div>}
      </div>
      <button type="button" className="cancel" onClick={onCancel}>Cancel</button>
    </form>
  </div>;
}
