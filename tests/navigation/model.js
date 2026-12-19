const catalog = require('./catalog.json');
const tabs = ['Home', 'Library', 'Search', 'Settings'];
const keys = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ<-';
const settings = ['Sort library A-Z', 'Show progress', 'High contrast'];
const initial = {tab:0, zone:'grid', home:0, library:0, letter:0, result:0,
  query:'', setting:0, options:2, layer:0};

function items(s) {
  const ids = catalog.map((_,i)=>i);
  if (s.tab===0) return ids.slice(0,4);
  if (s.tab===2) return ids.filter(i=>catalog[i][0].toUpperCase().includes(s.query));
  if (s.options&1) ids.sort((a,b)=>catalog[a][0].localeCompare(catalog[b][0]));
  return ids;
}
function selected(s) {
  return items(s)[[s.home,s.library,s.result][s.tab]];
}
function describe(s) {
  if (s.layer) return ['','details','playing','paused'][s.layer]+'-'+selected(s);
  switch(s.zone) {
    case 'tabs': return 'tab-'+s.tab;
    case 'keys': return 'keys-'+s.letter+'-'+s.query;
    case 'settings': return 'setting-'+s.setting+'-'+s.options;
    default: return tabs[s.tab].toLowerCase()+'-'+selected(s);
  }
}
function move(s, key) {
  if (typeof key==='object') {
    if (key.page) {
      if (s.tab===1) return {...s,zone:'grid',library:Math.max(0,Math.min(catalog.length-1,s.library+key.page*8))};
      if (!items(s).length) return s;
      return {...s,zone:'results',result:Math.max(0,Math.min(items(s).length-1,s.result+key.page*5))};
    }
    if (key.tab!==undefined) return move({...s,zone:'tabs',tab:key.tab},'down');
    return move({...s,...key},'select');
  }
  const dx=key==='left'?-1:key==='right'?1:0;
  const dy=key==='up'?-1:key==='down'?1:0;
  const select=key==='select';
  const back=key==='back';
  if (s.layer) {
    if (back) return {...s,layer:s.layer===1?0:1};
    if (select) return {...s,layer:s.layer===3?2:s.layer+1};
    return s;
  }
  if (back) {
    if (s.zone==='results') return {...s,zone:'keys'};
    if (s.zone==='tabs') return {...s,tab:0,zone:'grid'};
    return {...s,zone:'tabs'};
  }
  if (s.zone==='tabs') {
    if (select || dy===1) return {...s,zone:['grid','grid','keys','settings'][s.tab]};
    return {...s,tab:Math.max(0,Math.min(3,s.tab+dx))};
  }
  if (s.zone==='settings') {
    if (select) return {...s,options:s.options^(1<<s.setting)};
    if (dy<0 && !s.setting) return {...s,zone:'tabs'};
    return {...s,setting:Math.min(2,s.setting+dy)};
  }
  if (s.zone==='keys') {
    const k=s.letter;
    if (select) {
      const value=keys[k];
      const query=value==='<'?s.query.slice(0,-1):value==='-'?'':(s.query+value).slice(0,12);
      return {...s,query,result:0};
    }
    if (k<7 && dy<0) return {...s,zone:'tabs'};
    if (dx>0 && k%7===6 && items(s).length) return {...s,zone:'results'};
    if ((dx<0 && k%7===0) || (dx>0 && k%7===6) || k+7*dy>=28) return s;
    return {...s,letter:k+dx+dy*7};
  }
  if (select) return {...s,layer:1};
  if (s.zone==='results') {
    if (dx<0) return {...s,zone:'keys'};
    return {...s,result:Math.max(0,Math.min(items(s).length-1,s.result+dy))};
  }
  const field=s.tab?'library':'home', i=s[field];
  if (dy<0 && i<4) return {...s,zone:'tabs'};
  const next=i+dx+4*dy;
  return next>=0 && next<items(s).length ? {...s,[field]:next} : s;
}
module.exports={catalog,tabs,keys,settings,initial,items,selected,move,describe};
