const assert=require('node:assert/strict');
const {restore,navigate,windowStart,markPlayback}=require('./home-state');
{
  const memory=new Map([['activeWatchedKey','refreshWatched:one']]);
  for(const state of [{},{ready:true,live:true},{ready:true,music:true},{failed:true,ended:true}])
    markPlayback(memory,state);
  assert.equal(memory.size,1);
  markPlayback(memory,{ready:true});
  markPlayback(memory,{ended:true});
  assert.equal(memory.get('refreshWatched:one'),true);
  assert.equal(memory.has('refreshWatched:two'),false);
  assert.equal(memory.size,2);
}
{
  const {combinedHome}=require('./home-state');
  const card=(art,played,id,edition)=>({art,action:'item:'+art,kind:'movie',title:'A',
    ratingIds:id?{Imdb:id}:{},facets:{played},edition,homeSection:'2'});
  const first=card('1',10,'tt123'),second=card('1',20);
  second.ratingIds=[{id:'imdb://tt123'}];
  const shelf=(...items)=>({title:'Continue Watching',items});
  const sections={sectionKeys:['2'],libraries:['Movies']};
  const home={view:'home',rows:[shelf(first,card('2',5))],homeServers:[
    {...sections,key:'a',label:'One',current:true},
    {...sections,key:'b',label:'Two',rows:[shelf(second,card('2',6),card('3',2,'tt123','Extended'))]},
    {key:'c',label:'Offline',unavailable:true}]};
  assert.equal(combinedHome(home),home);
  const many=Array.from({length:52},(_,i)=>({...card(String(i),i),mediaId:'id'+i,facets:{played:i,added:i}}));
  const large={...home,rows:[shelf(...many),{title:'Recently Added',items:many}],
    layout:{homeSources:['all','include:a','include:b']},
    homeServers:[{...home.homeServers[0],provider:'Plex'},
      {...home.homeServers[1],label:'Jellyfin · Private · Zeus',serverName:'Zeus',ticket:'t',hasLiveTV:true,rows:[]}]};
  const start=combinedHome(large);
  assert.deepEqual(start.serverGroups.map(g=>g.items.at(-1).action),['guide','visit:t:guide:0']);
  assert.equal(start.serverGroups[1].title,'Zeus');
  assert.equal(start.serverGroups[1].label,'Jellyfin · Zeus');
  for(const r of start.rows){
    assert.equal(r.items.length,41);
    assert.equal(r.items.at(-1).title,'More');
    assert.equal(r.allItems.length,52);
  }
  many[0].facets={played:999,added:999};
  const refresh=combinedHome(large,start);
  assert.deepEqual(refresh.rows.map(r=>r.items[0].mediaId),['id51','id51']);
  const combine=(...exclusions)=>combinedHome({...home,layout:{homeSources:['all',...['a','b','c'].filter(k=>!exclusions.includes(k)).map(k=>'include:'+k),...exclusions]}}).rows;
  const [row]=combine();
  assert.equal(combine().length,1);
  assert.equal(row.items.length,4);
  assert.deepEqual(row.items[0].copies.map(v=>v.action),['visit:b:lookup:1','item:1']);
  assert.equal(row.items[1].mediaId,'b:2');

  assert.deepEqual(combine('b'),combine('b:2'));
  assert.equal(combine('a','b').length,0);
  assert.equal(first.sourceLabel,undefined);
  const flat=combinedHome({...home,preferences:{groupServers:false},
    layout:{homeSources:['all','include:a','include:b']}});
  assert.equal(flat.rows.length,1);
  assert.deepEqual(flat.serverGroups.map(g=>g.items[0].action),['library:0','visit:b:section:2']);
  assert.deepEqual(flat.optionalSections.map(r=>r.title),['One · Continue Watching','One · Movies · Continue Watching',
    'Two · Continue Watching','Two · Movies · Continue Watching']);
  assert.ok(flat.optionalSections.every(row=>row.items.every(item=>!item.copies)));
  assert.equal(flat.optionalSections.at(-1).items[0].action,'visit:b:lookup:1');
  const excluded=combinedHome({...home,layout:{homeSources:['all','include:a','include:b','include:c','b:2']}});
  assert.deepEqual(excluded.serverGroups.map(g=>g.label),['One']);
  assert.ok(excluded.optionalSections.every(r=>r.title.startsWith('One · ')));
  const recent=combinedHome({...home,rows:[{title:'Recently Added',items:[card('4',2)]}],
    layout:{homeSources:['all','include:a']}});
  assert.deepEqual(recent.rows.map(r=>r.title),['Recently Added']);
  for(const platform of ['android','apple']){
    const streams=['Plex','Jellyfin','Emby'].map((label,i)=>{
      const item=card('123',10+i,'tt123');
      const ticket='snapshot-'+i;
      Object.assign(item,{mediaId:'123',art:platform==='android'?1000000+i:ticket+':0',routeId:i,
        ratingIds:i?{Imdb:'tt123'}:[{id:'imdb://tt123'}]});
      return {key:label,label,ticket,current:i===0,...sections,
        rows:[shelf(item),{title:'Recently Added Movies',items:[{...item,facets:{added:12-i}}]}]};
    });
    const model={view:'home',layoutScope:'parent',homeOwner:'parent',version:27,rows:[],homeServers:streams,
      layout:{homeSources:['all',...streams.map(s=>'include:'+s.key)]}};
    const combined=combinedHome(model);
    assert.equal(combined.rows[0].items.length,1);
    const copies=combined.rows[0].items[0].copies;
    assert.deepEqual(copies.map(c=>c.sourceLabel),['Emby','Jellyfin','Plex']);
    assert.equal(copies[0].action,'visit:snapshot-2:lookup:2');
    assert.equal(copies[0].art,platform==='android'?1000002:'snapshot-2:0');
    assert.equal(copies[0].version,27);
    assert.equal(combined.rows[1].items[0].sourceLabel,'Plex');
    assert.equal(combined.serverGroups[1].items[0].action,'visit:snapshot-1:section:2');
    const switched={...model,layoutScope:'child'};
    switched.rows=[shelf(first)];
    assert.equal(combinedHome(switched).homeServers,undefined);
    assert.deepEqual(combinedHome(switched).rows,[]);
    assert.deepEqual(combinedHome({...model,layout:{}}).rows,[]);
  }
  console.log('PASS Home opt-in, ordering, duplicate versions, source isolation and exclusions');
}
const library={view:'collection',libraryIndex:0,nav:['home','library:2','library:0'].map(action=>({action})),rows:[{items:[{}]}]};
assert.equal(navigate(library,restore(library),'left').cursor.tab,2);
assert.equal(restore({...library,nav:[{action:'home'},{action:'libraryGroup'}]}).tab,1);
assert.equal(restore({...library,libraryIndex:1}).tab,0);
const model={
  view:'home',nav:[{action:'home'},{action:'libraries'},{action:'account'}],
  rows:[2,40,1].map((length,i)=>({items:Array.from({length},(_,j)=>({action:'item:'+i+'-'+j}))}))
};
{
  const group=(title,...ids)=>({title,items:ids.map(mediaId=>({mediaId}))});
  for(const title of ['Continue Watching','On Deck','Plex · Continue Watching']){
    const saved={row:1,indices:[0,2,0],homeFocus:{title,id:'finished'}};
    const recent=group('Recently Added','finished');
    const check=(rows,row,index)=>{
      const next=restore({...model,rows},saved);
      assert.deepEqual([next.row,next.indices[next.row]],[row,index]);
    };
    check([recent,group(title,'a','b','next')],1,2);
    check([group(title,'a','next'),recent],0,1);
    check([recent,group(title,'finished','a')],1,0);
    check([recent,group('Movies','other')],1,0);
  }
}
let cursor=restore(model);
function press(key) {
  const result=navigate(model,cursor,key);
  if(result.cursor) cursor=result.cursor;
  return result.action;
}
assert.equal(press('select'),'item:0-0');
press('right');
press('right');
assert.equal(press('select'),'item:0-1');
press('down');
for(let n=0;n<48;n++) press('right');
assert.equal(press('select'),'item:1-39');
press('down');
press('down');
assert.equal(press('select'),'item:2-0');
press('up');
assert.equal(press('select'),'item:1-39');
assert.deepEqual(restore(model,cursor),cursor);
const short={...model,rows:[model.rows[0],model.rows[2]]};
assert.equal(restore(short,cursor).indices[1],0);
press('up');
assert.equal(press('select'),'item:0-1');
press('back');
press('down');
assert.equal(press('select'),'libraries');
press('right');
assert.equal(press('select'),'item:0-1');
press('left');
press('left');
press('down');
press('down');
assert.equal(press('select'),'account');
press('back');
assert.equal(press('select'),'item:0-0');
const collection={...model,view:'collection'};
assert.equal(navigate(collection,restore(collection),'back').action,'back');
const empty={...model,rows:[]};
assert.equal(navigate(empty,restore(empty),'select').action,'home');
for(const count of [2,6]) {
  for(let length=1;length<=40;length++) {
    for(let index=0;index<length;index++) {
      const start=windowStart(index,length,count);
      assert.ok(start>=0 && start<=index && start+count>index);
      assert.ok(length<count || start+count<=length);
    }
  }
}
const {gridRows}=require('./home-state');
const items=['C','A','B'].map((title,art)=>({title,art,watched:art===1,year:2020-art,action:title}));
const grid={...model,grid:true,view:'collection',rows:gridRows([{items}],2,0,1)};
assert.deepEqual(grid.rows.map(r=>r.items.map(i=>i.title)),[['A','B'],['C']]);
assert.equal(items[0].title,'C');
assert.deepEqual(gridRows([{items}],2,1,3)[0].items,[items[0],items[2]]);
assert.deepEqual(gridRows([{items}],2,2,2)[0].items,[items[1]]);
const right=navigate(grid,restore(grid),'right').cursor;
const down=navigate(grid,right,'down').cursor;
assert.equal(navigate(grid,down,'select').action,'C');
assert.equal(navigate(grid,down,'back').action,'back');
const {letterIndex}=require('./home-state');
assert.deepEqual(letterIndex([{items:[{title:'2',art:0},{title:'Alpha',art:1}]},
  {items:[{title:'Again',art:2},{title:'Bravo',art:3},{title:'Next page'}]}]),
  [{letter:'#',row:0,column:0},{letter:'A',row:0,column:1},{letter:'B',row:1,column:1}]);
console.log('PASS Home navigation, row memory, empty and shorter results, narrow and wide windows');

const {initial}=require('./home-state');
assert.equal(initial({title:'The Abyss'}),'A');
assert.equal(initial({title:'The Abyss',sortName:'Water'}),'W');
assert.equal(initial({title:'1917'}),'#');

const {defaults,settingsPages,trackIndex,accountFields}=require('./preferences');
for(const platform of ['android','ios','web']) for(const plex of [true,false]) {
  const pages=settingsPages(platform,plex,['Movies']);
  for(const [page,rows] of Object.entries(pages)) for(const row of rows.filter(Boolean)) {
    assert.ok(row.title&&Boolean(row.go)!==Boolean(row.key),page);
    if(row.choices) assert.ok(row.choices.includes(defaults[row.key]),row.title);
    else if(row.key) assert.equal(typeof defaults[row.key],'boolean');
  }
  assert.equal(pages.Navigation.some(r=>r&&r.key==='explore'),true);
  assert.deepEqual(Object.values(pages).flat().filter(r=>r&&/density/i.test(r.title)).map(r=>r.key),
    platform==='web'?['density','homeDensity']:['density']);
  assert.ok(!pages.Appearance.some(r=>r.go==='editHome'));
  assert.equal(pages['Video & Audio'].some(r=>r&&r.go==='Video processing'),true);
  assert.equal(pages['Video processing'].some(r=>r&&r.key==='toneMap'),platform!=='ios');
  assert.equal(pages.Audio.some(r=>r&&r.go==='Audio passthrough'),platform!=='ios');
  assert.deepEqual(pages['Manage Libraries'].map(v=>v.go),['edit','editHome','refresh']);
  assert.ok(pages['Quality & codecs'][0].key==='onlyDirect');
  assert.ok(pages['Playback controls'].some(v=>v.key==='speed'));
  assert.equal(defaults.matchResolution,true);
  assert.equal(defaults.matchRate,true);
  assert.equal(pages['Video output'].some(v=>v.key==='hdr'),platform!=='ios');
  assert.ok(!Object.values(pages).flat().some(v=>v&&['audioHelp','videoHelp'].includes(v.go)));
  assert.equal(defaults.passthrough,true);
  assert.equal(defaults.autoFormats,true);
  assert.equal(defaults.dvProcessing,'Auto');
  assert.ok(pages['Home Artwork'].some(r=>r.key==='episodePoster'));
  assert.equal(pages.Appearance.find(r=>r.key==='spoilers').title,'Hide Spoilers for Unwatched Episodes');
  assert.equal(pages.Spoilers,undefined);
  const art=pages['Home Artwork'];
  assert.deepEqual(art.slice(0,2).map(r=>[r.key,r.choices]),[
    ['homeArtwork',['Posters','Thumbnails']],['episodePoster',['Season','Series']]
  ]);
  assert.ok(!art.some(r=>r.key==='seasonPosters'||/spoiler/i.test(r.key)));
}
{
  const {hideSpoilersFor,cardArtwork,preferencesFor,importPreferences}=require('./preferences');
  for(const kind of ['movie','episode','show','season'])for(const watched of [true,false]){
    const item={kind,watched};
    assert.equal(hideSpoilersFor(item,{spoilers:true}),!watched&&kind==='episode');
    assert.equal(hideSpoilersFor(item,{spoilers:false}),false);
  }
  for(const episodePoster of ['Series','Season']){
    const prefs={...defaults,episodePoster};
    assert.equal(cardArtwork('episode',prefs,true,false),episodePoster);
    prefs.homeArtwork='Thumbnails';
    assert.equal(cardArtwork('episode',prefs,true,false),'Thumbnail');
    assert.equal(cardArtwork('episode',prefs,false,false),episodePoster);
    assert.equal(cardArtwork('episode',prefs,false,true),'Thumbnail');
  }
  for(const kind of ['movie','show','season','episode']){
    const prefs={...defaults,homeArtwork:'Thumbnails',spoilers:true};
    assert.equal(cardArtwork(kind,prefs,true,false),'Thumbnail');
    assert.notEqual(cardArtwork(kind,prefs,false,false),'Thumbnail');
    assert.equal(hideSpoilersFor({kind,watched:false},prefs),kind==='episode');
  }
  const legacy={episodePoster:'Thumbnail'};
  assert.equal(preferencesFor(legacy,'android').homeArtwork,'Thumbnails');
  assert.equal(importPreferences(JSON.stringify({felzy:1,values:legacy}),defaults,'android').homeArtwork,'Thumbnails');
}
assert.equal(trackIndex(['fr','ENG 5.1'],'English'),2);
assert.equal(trackIndex(['Japanese stereo'],'Spanish'),0);
assert.equal(trackIndex(['English SDH'],'First available'),1);
assert.equal(accountFields(true,['autoSelectSubtitle=1'])[0].display,'Smart');
assert.equal(accountFields(false,['AudioLanguagePreference=fra'])[0].display,'French');
console.log('PASS settings defaults, service coverage and language preferences');
