// Parse explicitly, since React Native's URL implementation varies across hosts.
function splitAddress(value, scheme='https') {
  const input=value.trim();
  const match=/^(?:(https?):\/\/)?(\[[0-9a-f:]+\]|[a-z0-9.-]+)(?::([0-9]+))?(\/[^\s\\?#]*)?$/i.exec(input);
  if(!match) return null;
  const [,protocol,raw,port='',path='']=match;
  const host=raw.toLowerCase();
  const ip=host.startsWith('[')||/^[\d.]+$/.test(host);
  if(ip&&!host.startsWith('[')&&(host.split('.').length!==4||
      host.split('.').some(x=>String(Number(x))!==x||Number(x)>255)))return null;
  if(!ip&&!host.split('.').every(x=>/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(x)))return null;
  scheme=protocol?protocol.toLowerCase():scheme;
  const defaultPort=scheme==='https'?(ip?'8920':'443'):(ip?'8096':'80');
  return {scheme,host,path:path.replace(/\/+$/,''),port,defaultPort};
}
function localHost(host) {
  return (/^\d+\.\d+\.\d+\.\d+$/.test(host)&&/^(?:10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.|127\.0\.0\.1$)/.test(host))||/^\[f[cd][0-9a-f]{2}:/i.test(host)||
    host.endsWith('.local')||host==='localhost'||host==='[::1]';
}
function defaultPort(info,service) {
  if(!info||service!=='seerr')return info?.defaultPort||'Auto';
  if(info?.scheme!=='http')return '443';
  return localHost(info.host)||!info.host.includes('.')?'5055':'80';
}
function serverAddress(address,scheme,override,service) {
  const info=splitAddress(address,scheme);
  if(!info)return {error:'Enter a server IP address or hostname, without credentials, query or fragment.'};
  const port=override.trim()||info.port||explicitPort(address,service)||defaultPort(info,service);
  if(!/^\d{1,5}$/.test(port)||+port<1||+port>65535)return {error:'Enter a port from 1 to 65535.'};
  if(service!=='seerr'&&info.scheme==='http'&&!localHost(info.host))return {error:'For HTTP, use a private IP or .local hostname. Use HTTPS for a remote server.'};
  return {url:info.scheme+'://'+info.host+((info.scheme==='https'?443:80)===+port?'':':'+Number(port))+info.path};
}
// A pasted URL names its exact origin. Only a bare LAN host implies port 5055.
function explicitPort(value,service){
  return service==='seerr'&&/^http:\/\//i.test(value.trim())?'80':'';
}
function addressFields(value='',scheme='https',port='',service){
  const parts=splitAddress(value,scheme);
  if(!parts)return {address:value.replace(/^https?:\/\/$/i,''),scheme,port};
  return {address:parts.host+parts.path,scheme:parts.scheme,port:parts.port||explicitPort(value,service)||port};
}
const warning='HTTP is unencrypted. Only use it on a trusted local network.';
function updateForm(form,normalize=false){
  const {protocol,server,port}=form.elements;
  const parsed=splitAddress(server.value,protocol.value);
  if(normalize&&parsed){
    server.value=parsed.host+parsed.path;
    protocol.value=parsed.scheme;
    if(parsed.port)port.value=parsed.port;
  }
  port.placeholder=parsed?.defaultPort||'Auto';
  const note=form.querySelector('[data-insecure]');
  note.hidden=(parsed?.scheme||protocol.value)!=='http';
  note.textContent=warning;
  return serverAddress(server.value,protocol.value,port.value);
}
module.exports={updateForm,splitAddress,localHost,serverAddress,addressFields,defaultPort,warning};
