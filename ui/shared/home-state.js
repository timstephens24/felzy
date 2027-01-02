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

function isWatchingRow(title) {
  return /(?:^| · )(continue watching|on deck)$/i.test(title);
}

// Home and the player share a session map, even when one unmounts.
function markPlayback(memory,state) {
  if(!memory||state.live||state.music||state.failed||(!state.ready&&!state.ended))return;
  const key=memory.get('activeWatchedKey');
  if(key)memory.set(key,true);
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
    if(isWatchingRow(focus.title)){
      // A completed title can still be in Recently Added. Stay on the progress
      // shelf, or use the nearest row if the entire shelf disappeared.
      if(original>=0){
        row=original;
        const index=match(row);
        indices[row]=index>=0?index:Math.max(0,Math.min(rows[row].items.length-1,previous.indices?.[at]||0));
      }
    }else{
      const target=match(original)>=0?original:rows.findIndex((r,i)=>match(i)>=0);
      if(target>=0){row=target;indices[row]=match(row);}
    }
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

// Stable catalog IDs are safe to merge across providers. Local IDs, titles and
// episode numbers alone are not. Keep distinct editions and all source choices.
function catalogKeys(item) {
  const ids=item.ratingIds||{};
  const values=Array.isArray(ids)?ids.map(v=>v?.id):Object.entries(ids)
    .filter(([,v])=>v!=null&&v!=='').map(([k,v])=>k+'://'+v);
  return values.filter(v=>/^(imdb|tmdb|tvdb):\/\/[a-z0-9]+$/i.test(v))
    .map(v=>JSON.stringify([item.kind,item.edition||'',v.toLowerCase()]));
}

function combinedHome(model,previous) {
  const config=model.layout?.homeSources;
  // Native hosts attach a snapshot to one profile and validate its nonce on visit.
  if(model.homeOwner&&model.homeOwner!==(model.homeProfile||model.layoutScope)){
    return {...model,rows:[],homeServers:undefined};
  }
  if(model.view!=='home'||!config?.includes('all')||!model.homeServers)return model;
  const watching=[],recent=[],extra=[],serverGroups=[],optionalSections=[];
  for(const server of model.homeServers) {
    const {key,label,current}=server;
    if(!config.includes('include:'+key)||server.unavailable)continue;
    const excluded=id=>config.includes(key+':'+id);
    const route=(type,id)=>'visit:'+(server.ticket||key)+':'+type+':'+id;
    const sections=server.sectionKeys||[];
    const items=sections.flatMap((id,i)=>excluded(id)?[]:[{
      title:server.libraries[i],sourceLabel:label,action:current?'library:'+i:route('section',id)
    }]);
    const provider=server.provider||label.split(' · ')[0];
    const title=server.serverName||label.split(' · ').pop();
    const heading=title===provider?provider:provider+' · '+title;
    if(provider==='Plex'||server.hasLiveTV||(current&&model.hasLiveTV))
      items.push({title:'Live TV',action:current?'guide':route('guide','0')});
    if(items.length)serverGroups.push({key,label:heading,provider,title,current,items});
    const optional=new Map();
    function offer(name,card){
      if(!optional.has(name))optional.set(name,[]);
      optional.get(name).push({...card});
    }
    for(const row of server.rows??(current?model.rows:[])) {
      if(/^(?:.* · )?libraries$/i.test(row.title))continue;
      const cards=row.items.filter(item=>!excluded(item.homeSection)).map(item=>({
        ...item,sourceLabel:label,...(server.ticket?{version:model.version}:{}),...(current?{}:{
          mediaId:key+':'+(item.mediaId??item.art),art:server.ticket?item.art:key+'/'+item.art,
          action:route('lookup',server.ticket?item.routeId:item.art),remoteHome:true
        })
      }));
      const progress=/^(continue watching|on deck)$/i.test(row.title);
      const added=/^recently added(?: movies| tv| shows| episodes)?$/i.test(row.title);
      if(progress||added){
        (progress?watching:recent).push(...cards);
        // Retain each contribution before merging duplicates across providers.
        for(const card of cards){
          offer(row.title,card);
          const index=card.homeSection==null?-1:sections.indexOf(String(card.homeSection));
          if(index>=0)offer(server.libraries[index]+' · '+row.title,card);
        }
      }else if(cards.length)extra.push({title:label+' · '+row.title,items:cards});
    }
    for(const [name,items] of optional)optionalSections.push({title:label+' · '+name,items});
  }
  function merge(title,cards,field) {
    const seen=new Map(),items=[];
    cards.sort((a,b)=>(b.facets?.[field]||0)-(a.facets?.[field]||0));
    for(const item of cards) {
      const keys=catalogKeys(item);
      const match=keys.map(key=>seen.get(key)).find(Boolean);
      if(match){
        if(match.action===item.action)continue;
        if(!match.copies)match.copies=[{...match}];
        if(!match.copies.some(v=>v.action===item.action))match.copies.push(item);
      }else{
        item.homeId=keys[0]||item.mediaId||item.action;
        items.push(item);
        for(const key of keys)seen.set(key,item);
      }
    }
    // Refresh routes and progress without shuffling a shelf under the cursor.
    const before=previous?.rows.find(r=>r.title===title);
    if(before){
      const positions=new Map((before.allItems||before.items).map((v,i)=>[v.homeId,i]));
      items.sort((a,b)=>(positions.get(a.homeId)??Infinity)-(positions.get(b.homeId)??Infinity));
    }
    if(items.length<=40)return {title,items};
    return {title,allItems:items,items:[...items.slice(0,40),
      {title:'More',action:'combinedMore:'+field,more:true,mediaId:'combinedMore:'+field}]};
  }
  const seen=new Set(extra.map(row=>row.title));
  const optional=optionalSections.filter(row=>!seen.has(row.title));
  return {...model,serverGroups,optionalSections:optional,rows:[merge('Continue Watching',watching,'played'),merge('Recently Added',recent,'added'),
    ...extra].filter(row=>row.items.length)};
}

module.exports={isWatchingRow,markPlayback,combinedHome,activeTab,initial,sortName,restore,navigate,windowStart,gridRows,letterIndex};
