const scopes=['Don’t Save','Everywhere','Per Library','Per Show or Movie'];
const groups={shader:'shaderScope',speed:'speedScope',fit:'fitScope',zoom:'zoomScope',audioDelay:'syncScope',subtitleDelay:'syncScope'};
function id(text) {
  let n=2166136261;
  for(const c of text)n=Math.imul(n^c.charCodeAt(0),16777619);
  return (n>>>0).toString(36);
}
function prefKey(p,item,name) {
  const scope=p[groups[name]];
  const key=scope===scopes[1]?'all':scope===scopes[2]?item.library:scope===scopes[3]?item.series||item.title:null;
  return key?name+':'+scope[0]+scope.length+':'+id(scope===scopes[1]?key:[item.provider,key].join('/')):null;
}
function changes(p) {
  try {return Object.entries(JSON.parse(p.playerChanges||'{}'));}catch{return [];}
}
function remembered(p,item) {
  const values=Object.fromEntries(changes(p)),out={};
  for(const name of Object.keys(groups)) {
    const key=prefKey(p,item,name);
    if(key&&Object.prototype.hasOwnProperty.call(values,key))out[name]=values[key];
  }
  return out;
}
function save(p,item,name,value) {
  const key=prefKey(p,item,name);
  if(!key)return;
  return JSON.stringify(Object.fromEntries([...changes(p).filter(([k])=>k!==key),[key,value]].slice(-72)));
}
function clock(t) {
  const n=Math.max(0,Math.floor(t||0)),h=Math.floor(n/3600);
  return (h?h+':':'')+[Math.floor(n/60)%60,n%60].map(v=>String(v).padStart(2,'0')).join(':');
}
function countdown(left,paused) {return paused?left:Math.max(0,left-1);}
// Keep comma-separated literal lists compatible. Slash-delimited patterns
// support anchors, alternatives and character classes without backtracking
// through repeated groups or unbounded chains of quantifiers.
function chapterRule(value) {
  if(typeof value!=='string'||!value.trim()||value.length>240)return null;
  const rule=value.trim();
  if(!rule.startsWith('/')){
    const names=rule.split(',').map(v=>v.trim().toLowerCase()).filter(Boolean);
    return names.length?title=>names.includes(title.toLowerCase()):null;
  }
  const source=rule.slice(1,-1);
  if(!rule.endsWith('/')||!source||/[(){}]|\\[1-9]/.test(source)||
      source.split('|').some(part=>!part||(part.match(/[+*?]/g)||[]).length>2))return null;
  try {
    const re=new RegExp(source,'i');
    return re.test('')?null:title=>title.length<=240&&re.test(title);
  } catch {return null;}
}
function chapterMarker(p,chapters,markers,time,duration) {
  if(!p.chapterFallback||!duration)return;
  const i=chapters.findIndex((c,n)=>c.time<=time&&time<(chapters[n+1]?.time??duration));
  if(i<0)return;
  const title=chapters[i].title?.trim().toLowerCase();
  if(!title)return;
  for(const [type,field] of [['intro','introTitles'],['credits','creditTitles']]) {
    if(markers.some(m=>m.type===type))continue;
    if(chapterRule(p[field])?.(title)){
      const start=chapters[i].time,end=chapters[i+1]?.time??duration;
      if(end<=duration&&(type!=='intro'||i+1<chapters.length))return {type,start,end};
    }
  }
}
module.exports={chapterRule,chapterMarker,clock,remembered,save,scopes,countdown};
