const assert=require('node:assert/strict');
const accounts=require('./accounts.cjs');
const paths=[];
accounts.request=async ({service},path)=>{
  paths.push(path);
  const episodes=['1','2'].map(id=>({Id:id,Name:'Episode '+id,Type:'Episode',SeasonId:'3'}));
  const plex=episodes.map(e=>({ratingKey:e.Id,title:e.Name,type:'episode',parentRatingKey:'3',thumb:'/library/metadata/'+e.Id+'/thumb'}));
  const chapters=[{title:'First',thumb:'/library/media/42/chapterImages/1',startTimeOffset:5000},
    {title:'Second',thumb:'https://invalid.example',startTimeOffset:16000}];
  const item={...episodes[0],Chapters:[{Name:'First',StartPositionTicks:50000000,ImageTag:'safe'},{Name:'Second',StartPositionTicks:160000000}]};
  return {json:async()=>service==='Plex'?{MediaContainer:{Metadata:path.includes('includeChapters')?[{...plex[0],Chapter:chapters}]:plex}}:
    path.endsWith('/Items/1')?item:{Items:episodes}};
};
const {library}=require('./library.cjs');
async function test(service){
  const media=library({service,userId:'abc'});
  await media.browse('/library');
  const context=await media.context('1');
  assert.deepEqual(context.queueKeys,['1','2']);
  assert.equal(context.queueIndex,0);
  assert.equal(context.chapters[0].time,5);
  assert.equal(context.chapters[0].art,'/chapter/1-0');
  assert.equal(context.chapters[1].art,null);
  assert.equal(await media.asset('chapter','1-1'),null);
  await media.asset('chapter','1-0');
  assert.match(paths.at(-1),service==='Plex'?/chapterImages/:/Images\/Chapter\/0/);
  await media.asset('still','2');
  assert.match(paths.at(-1),service==='Plex'?/thumb/:/Items\/2\/Images\/Primary/);
}
(async()=>{
  for(const name of ['Plex','Jellyfin','Emby'])await test(name);
  console.log('Chapter and queue images passed for all providers');
})();
