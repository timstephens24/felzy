// Entry identity is the occurrence, never the provider's track id. The
// renderer owns this queue across player replacements on all three hosts.
function musicQueue(rows=[],current=0,random=Math.random){
  const original=rows.map(row=>({...row}));
  const q={tracks:original.slice(),current:original[current]?current:original.length?0:-1,shuffled:false};
  const insert=(list,row,after)=>list.splice(after?list.indexOf(after)+1:list.length,0,row);
  const active=()=>q.tracks[q.current];
  function shuffle(){
    const playing=active();
    if(!playing)return;
    if(q.shuffled)q.tracks=original.slice();
    else{
      const rest=q.tracks.filter(track=>track!==playing);
      for(let i=rest.length-1;i>0;i--){
        const j=Math.floor(random()*(i+1));
        [rest[i],rest[j]]=[rest[j],rest[i]];
      }
      q.tracks=[playing,...rest];
    }
    q.current=q.tracks.indexOf(playing);
    q.shuffled=!q.shuffled;
  }
  function add(row,next=false){
    const item={...row},after=next&&active();
    insert(original,item,after);
    insert(q.tracks,item,after);
    if(q.current<0)q.current=0;
  }
  function edit(index,action){
    const item=q.tracks[index],playing=active();
    if(!item)return false;
    const remove=list=>list.splice(list.indexOf(item),1);
    if(action==='remove'){
      remove(original);remove(q.tracks);
      if(item===playing){
        q.current=Math.min(index,q.tracks.length-1);
        return true;
      }
    }else if(action==='next'&&item!==playing){
      for(const list of [original,q.tracks]){remove(list);insert(list,item,playing);}
    }else if(action==='up'||action==='down'){
      const to=index+(action==='up'?-1:1);
      if(!q.tracks[to])return false;
      remove(q.tracks);q.tracks.splice(to,0,item);
      // A manual move edits the visible order. Unshuffle still recovers
      // the source order, including explicit Play Next and append requests.
      if(!q.shuffled)original.splice(0,original.length,...q.tracks);
    }
    q.current=q.tracks.indexOf(playing);
    return false;
  }
  function snapshot(){
    const indexes=new Map(original.map((row,i)=>[row,i]));
    return {original,order:q.tracks.map(row=>indexes.get(row)),current:q.current,shuffled:q.shuffled};
  }
  return Object.assign(q,{shuffle,add,edit,snapshot});
}
function restoreQueue(data){
  if(!data||!Array.isArray(data.original)||!Array.isArray(data.order))return;
  const {original,order,current,shuffled}=data,n=original.length;
  if(!Number.isInteger(current)||current<0||current>=n||order.length!==n||
    new Set(order).size!==n||order.some(i=>!Number.isInteger(i)||i<0||i>=n)||
    original.some(t=>!t||typeof t.title!=='string'||!/^[a-zA-Z0-9_-]+$/.test(t.id)))return;
  const q=musicQueue(original,current);
  q.tracks=order.map(i=>q.tracks[i]);
  q.shuffled=shuffled===true;
  return q;
}
module.exports={musicQueue,restoreQueue};
