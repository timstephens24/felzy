// Cursor coordinates stay local to a host. Only actions cross the bridge.
function activeTab(model) {
  const {nav,view,libraryIndex}=model;
  if(model.guideOpen)return nav.findIndex(v=>v.action==='guide');
  if(view==='explore')return nav.findIndex(v=>v.action==='explore');
  if(view==='search'||model.searchTerm)return nav.findIndex(v=>v.action==='search');
  if(view==='collection'&&Number.isInteger(libraryIndex)&&libraryIndex>=0) {
    return nav.findIndex(v=>v.action==='library:'+libraryIndex||v.action==='libraryGroup');
  }
  return view==='home'?nav.findIndex(v=>v.action==='home'):-1;
}

function tabFor(model) {
  const active=activeTab(model);
  if(active>=0)return active;
  const i=model.nav.findIndex(v=>v.action===(model.view==='home'||!model.nav.some(v=>v.action==='libraries')?'home':'libraries'));
  return i<0?0:i;
}

function sortName(item) {
  return (item.sortName||item.title.replace(/^(the|an|a)\s+/i,'')).trim();
}
function initial(item) {
  const first=sortName(item).normalize('NFD')[0]?.toUpperCase();
  return /^[A-Z]$/.test(first)?first:'#';
}
function gridRows(groups,columns,filter,sort) {
  const rows=[];
  for(const group of groups) {
    const list=group.items.filter(item=>item.art==null||!filter||Boolean(item.watched)===(filter===2));
    if(sort&&list.some(item=>item.art!=null)) list.sort((a,b)=>sort===1?
      a.title.localeCompare(b.title):sort===2?b.title.localeCompare(a.title):(b.year||0)-(a.year||0));
    for(let i=0;i<list.length;i+=columns) rows.push({...group,items:list.slice(i,i+columns)});
  }
  return rows;
}

function restore(model, previous) {
  const rows=model.rows;
  const at=previous?.row ?? 0;
  let row=rows.length?Math.min(rows.length-1,Math.max(-1,at)):-1;
  const indices=rows.map((r,i)=>Math.max(0,Math.min(r.items.length-1,previous?.indices[i]||0)));
  const focus=previous?.homeFocus;
  if(model.view==='home'&&focus&&row>=0){
    // A refreshed Continue Watching shelf can move both the row and its titles.
    const original=rows.findIndex(r=>r.title===focus.title);
    const match=i=>rows[i]?.items.findIndex(item=>item.mediaId===focus.id)??-1;
    const target=match(original)>=0?original:rows.findIndex((r,i)=>match(i)>=0);
    if(target>=0){row=target;indices[row]=match(row);}
  }
  return {row,indices,tab:Math.min(previous?.tab ?? tabFor(model),model.nav.length-1)};
}

function navigate(model,cursor,key) {
  const {row,indices,tab}=cursor;
  if(row<0) {
    if(!model.rows.length && key==='back') return {action:'back'};
    if(key==='right'||key==='back') return {cursor:{row:model.rows.length?Math.min(cursor.from||0,model.rows.length-1):-1,indices,tab}};
    if(key==='up'||key==='down') return {cursor:{...cursor,tab:Math.max(0,Math.min(model.nav.length-1,tab+(key==='up'?-1:1)))}};
  }
  if(key==='left' && row>=0 && indices[row]===0)
    return {cursor:{...cursor,row:-1,from:row,tab:tabFor(model)}};
  if(key==='select') return {action:row<0?model.nav[tab].action:model.rows[row].items[indices[row]].action};
  if(key==='back') {
    if(model.view!=='home') return {action:'back'};
    return {cursor:{...cursor,row:-1,from:row,tab:tabFor(model)}};
  }
  if(key==='up' || key==='down') {
    const next=Math.max(-1,Math.min(model.rows.length-1,row+(key==='up'?-1:1)));
    if(model.grid && next!==row && next>=0) {
      const columns=indices.slice();
      columns[next]=Math.min(indices[row],model.rows[next].items.length-1);
      return {cursor:{...cursor,indices:columns,row:next}};
    }
    return {cursor:{...cursor,row:next}};
  }
  const dx=key==='left'?-1:key==='right'?1:0;
  if(row<0) return {cursor};
  const column=Math.max(0,Math.min(model.rows[row].items.length-1,indices[row]+dx));
  const next=indices.slice();
  next[row]=column;
  return {cursor:{...cursor,indices:next}};
}

function windowStart(index,length,count) {
  return Math.max(0,Math.min(index-count+2,length-count));
}

// Resolve each rail letter to its first poster in the filtered grid.
function letterIndex(rows) {
  const entries=new Map();
  rows.forEach((group,row)=>group.items.forEach((item,column)=>{
    if(item.art==null) return;
    const letter=initial(item);
    if(!entries.has(letter)) entries.set(letter,{letter,row,column});
  }));
  return [...entries.values()].sort((a,b)=>a.letter.localeCompare(b.letter));
}

module.exports={activeTab,initial,sortName,restore,navigate,windowStart,gridRows,letterIndex};
