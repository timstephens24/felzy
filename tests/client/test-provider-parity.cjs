// Run from the public checkout root. Synthetic input only. No network.
const path=require('node:path'),assert=require('node:assert/strict');
const app=require('node:fs').existsSync(path.join(__dirname,'library.cjs'))?__dirname:path.resolve(__dirname,'../../apps/desktop');
const plex={Guid:[{id:'imdb://tt1234567'}],ratingKey:'123',type:'movie',title:'Test',titleSort:'Sorted',summary:'Summary',year:2025,contentRating:'PG',duration:900000,viewOffset:30000,viewCount:4,lastViewedAt:1700000000,addedAt:1690000000,originallyAvailableAt:'2025-01-02',studio:'Studio',Country:[{tag:'USA'}],Role:[{tag:'Actor'}],Director:[{tag:'Director'}],Collection:[{tag:'Collection'}],Genre:[{tag:'Drama'}],rating:7.4,audienceRating:8.1,userRating:9,editionTitle:'Extended',Media:[1,2].map(id=>({id,width:3840,height:2160,videoResolution:'4k',videoCodec:'hevc',audioCodec:'truehd',bitrate:22000,Part:[{size:10000000,Stream:[{streamType:1,DOVIProfile:7},{streamType:2,displayTitle:'Atmos',language:'English'}]}]}))};
const alt={Id:'123',Type:'Movie',Name:'Test',SortName:'Sorted',Overview:'Summary',ProductionYear:2025,OfficialRating:'PG',PremiereDate:'2025-01-02',RunTimeTicks:9000000000,UserData:{PlayCount:4,PlaybackPositionTicks:300000000,Played:true,LastPlayedDate:'2023-11-14T22:13:20Z',Rating:9,IsFavorite:true},DateCreated:'2023-07-22T04:26:40Z',Studios:[{Name:'Studio'}],ProductionLocations:['USA'],People:[{Type:'Actor',Name:'Actor'},{Type:'Director',Name:'Director'}],Genres:['Drama'],ProviderIds:{Imdb:"tt1234567"},CommunityRating:7.4,CriticRating:83,MediaSources:['aa','bb'].map(Id=>({Id,Name:'Extended',Size:10000000,MediaStreams:[{Type:'Video',Height:2160,Width:3840,Codec:'hevc',BitRate:22000000,DvProfile:7},{Type:'Audio',Codec:'truehd',DisplayTitle:'Atmos',Language:'eng'}]}))};
const requests={};
const file=path.join(app,'accounts.cjs');
require.cache[file]={exports:{nextUpPreference:async()=>true,request:async(a,url)=>{
 (requests[a.service]??=[]).push(url);
 return {json:async()=>a.service==='Plex'?{MediaContainer:{Metadata:[plex]}}:url==='/MediaSegments/123'?{Items:[
   {Type:'Intro',StartTicks:10000000,EndTicks:40000000},
   {Type:'Outro',StartTicks:50000000,EndTicks:60000000},
   {Type:'Intro',StartTicks:1,EndTicks:0},{Type:'Preview',StartTicks:0,EndTicks:1}
 ]}:url==='/Users/def/Items/123'?alt:{Items:[alt]}};
}}};
const {library}=require(path.join(app,'library.cjs'));
(async()=>{
 const output={};
 for(const service of ['Plex','Jellyfin','Emby']){
  const client=library({service,userId:'def',device:'fixture'},{});
  const home=await client.browse('/library');
  const {full}=await client.browse('/metadata/123');
  assert(full&&home.rows.length);
  if(service!=='Plex'){
   const [ctx,marks]=await Promise.all([client.context('123'),client.markers('123')]);
   assert.deepEqual(ctx.markers,service==='Emby'?[]:[{type:'intro',start:1,end:4},{type:'credits',start:5,end:6}]);
   assert.equal(marks.length,ctx.markers.length);
   assert.equal(requests[service].filter(p=>p.startsWith('/MediaSegments')).length,service==='Emby'?0:1);
  }
  output[service]={home:home.rows[0].items[0],details:full};
 }
 for(const service of ['Jellyfin','Emby']){
  const p=output.Plex.details,v=output[service].details;
  assert.deepEqual(p.ratingIds,plex.Guid);
  for(const k of ['studio','countries','added','played','plays','userRating']){
   assert.ok(p.facets[k]);assert.deepEqual(v.facets[k],p.facets[k]);
  }
  assert.equal(p.profile,7);assert.equal(v.profile,7);
  assert.equal(p.facets.duplicate,true);assert.equal(v.facets.duplicate,true);
  assert.equal(v.versions.length,2);
  assert.equal(v.facets.dovi,true);
  assert.equal(v.ratingIds.Imdb,"tt1234567");assert.equal(v.ratings.critic,8.3);assert.equal(v.ratings.community,7.4);
  assert.equal(v.resume,30);assert.equal(v.runtime,900);
  assert.equal(v.watched,true);assert.equal(v.facets.directors[0],'Director');
 }
 assert(requests.Jellyfin.some(p=>p.includes('/Shows/NextUp?')&&p.includes('EnableRewatching=true')));
 assert(!requests.Emby.some(p=>p.includes('/Shows/NextUp?')));
 const versions=alt.MediaSources;
 alt.MediaSources=versions.slice(0,1);alt.AlternateMediaSources=versions;
 const client=library({service:'Emby',userId:'def',device:'fixture'},{});
 await client.browse('/library');
 output.Emby.alternateOnly=(await client.browse('/metadata/123')).full;
 assert.equal(output.Emby.alternateOnly.versions.length,2);
 console.log('Provider metadata, versions and segments passed');
})().catch(e=>{console.error(e);process.exitCode=1});
