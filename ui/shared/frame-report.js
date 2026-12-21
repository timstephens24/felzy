// Only numeric measurements and flags cross the export boundary. Never serialize a player snapshot.
const number=v=>typeof v==='number'&&Number.isFinite(v)&&v>=0&&v<=Number.MAX_SAFE_INTEGER?Math.floor(v):null;
function createReport(clock=()=>performance.now()){
  let start,last,active,playing,previous,startup,ongoing,rows,flags,sampled,known,mode;
  function reset(){
    start=last=clock();
    active=previous=startup=ongoing=0;
    playing=known=false;
    rows=[];
    flags=mode=null;
    sampled=-Infinity;
  }
  reset();
  function sample({position,dropped,paused,buffering,refresh,switching,displayChanged}){
    const now=clock(),count=number(dropped);
    if(playing)active+=Math.max(0,now-last);
    last=now;
    const moving=!paused&&!buffering&&!switching;
    const delta=count==null?0:count>=previous?count-previous:count;
    if(count!=null){known=true;previous=count;}
    if(active<5000)startup+=delta;
    else ongoing+=delta;
    playing=moving;
    const hz=typeof refresh==="number"?number(refresh*100):null;
    if(hz>0)mode=hz/100;
    const state=[+!!paused,+!!buffering,+!!switching,+!!displayChanged,mode??'-'].join(',');
    if(delta||flags!==state||now-sampled>=5000){
      rows.push([Math.round(now-start),number(position)??'-',known?startup:'-',known?ongoing:'-',state].join(','));
      if(rows.length>512)rows.shift();
      flags=state;
      sampled=now;
    }
    return known?startup+' startup / '+ongoing+' ongoing':null;
  }
  const header='Felzy | startup < 5 active seconds | - unavailable\nms,posSec,startup,ongoing,paused,buffering,switching,modeChanged,displayHz';
  function pages(limit=Infinity){
    const result=[];
    for(const row of rows){
      if(!result.length||result[result.length-1].length+row.length+1>limit)result.push(header);
      result[result.length-1]+='\n'+row;
    }
    return result;
  }
  return {reset,sample,pages};
}
module.exports={createReport,frames:createReport()};
