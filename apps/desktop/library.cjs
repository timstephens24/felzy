const {request,nextUpPreference}=require('./accounts.cjs');
const safe=id=>typeof id==='string'&&/^[a-f0-9-]+$/i.test(id);
const mediaPath=path=>typeof path==='string'&&/^\/library\/(metadata|parts)\/[\w./-]+$/.test(path)&&!path.includes('..');

// Convert provider stream IDs/indexes to one-based positions within each mpv track type.
function selectedSidecar(streams) {
  const sub=streams?.find(t=>t.streamType===3&&t.key&&(t.selected===true||t.selected===1||t.selected==='1'));
  if(!sub||!/^\/library\/streams\/\d+$/.test(sub.key))return null;
  const ext=['ass','ssa','vtt','srt'].includes(sub.codec)?sub.codec:'srt';
  return {path:sub.key+'.'+ext+'?encoding=utf-8',label:sub.displayTitle||sub.language||'External subtitles',id:sub.id};
}
function sources(item) {
  const all=[...(item?.MediaSources||[]),...(item?.AlternateMediaSources||[])];
  return all.filter((s,i)=>s&&(!s.Id||all.findIndex(t=>t?.Id===s.Id)===i));
}
function seconds(value) {
  const time=Date.parse(value);
  return Number.isFinite(time)?Math.floor(time/1000):undefined;
}
function serverTracks(plex,item,version) {
  const copies=(plex?item?.Media:sources(item))||[];
  const copy=version==null?copies[0]:copies.find((v,i)=>String(plex?v.id??i:v.Id)===String(version));
  return ['Audio','Subtitle'].map((kind,n)=>{
    if(plex)return (copy?.Part?.[0]?.Stream||[]).filter(t=>t.streamType===2+n&&!t.key)
      .findIndex(t=>t.selected===true||t.selected===1||t.selected==='1')+1;
    const preferred=copy?.['Default'+kind+'StreamIndex'];
    return (copy?.MediaStreams?.length?copy.MediaStreams:item?.MediaStreams||[])
      .filter(t=>t.Type===kind&&!t.IsExternal&&t.DeliveryMethod!=='External')
      .findIndex(t=>preferred==null?t.IsDefault===true:preferred>=0&&t.Index===preferred)+1;
  });
}
function orderedEpisodes(items,mode,include=true){
  const season=e=>Number(e.parentIndex??e.ParentIndexNumber??0);
  const number=e=>Number(e.index??e.IndexNumber??0);
  const date=e=>Date.parse(e.originallyAvailableAt||e.PremiereDate)||Infinity;
  const list=items.filter(e=>include||season(e)>0);
  if(mode==='Server order')return list;
  const sequence=(a,b)=>(season(a)||Infinity)-(season(b)||Infinity)||number(a)-number(b);
  return list.sort(mode==='Air date'?(a,b)=>date(a)-date(b)||sequence(a,b):sequence);
}
function library(account,vault,services) {
  const playbackPrefs=()=>require('./preferences.js').preferencesFor(vault?.preferences,'web');
  const catalogArt=new Map();
  const {service:name,userId}=account;
  const plex=name==='Plex',videos=new Map(),sourceIds=new Map(),sections=new Map(),sectionTypes=new Map();
  const nav=['Home','Libraries','Search','Settings','Account','Refresh'].map(title=>({title,action:title.toLowerCase()}));
  const get=async path=>{
    const body=await (await request(account,path)).json();
    return plex?body.MediaContainer:body;
  };
  let subtitleResults;
  const music=new Map();
  let currentLibrary,hasLiveTV=false,serverName;
  let listings=[],playlists=[],playing,pending;
  const scheduled=new Map();
  async function stop() {
    await pending?.catch(()=>{});
    await playing?.stop();
    playing=null;
  }
  async function broadcast(action,i) {
    const row=listings[i];
    if(!row||row.end<=Date.now()/1000) throw Error('Listing expired');
    if(action==='record'||action==='recordseries') {
      if(!plex) {
        const series=action==='recordseries',key=action+':'+row.guid;
        if(!(series?row.recordSeries:row.record)||scheduled.has(key)) throw Error('Check DVR');
        scheduled.set(key,null);
        try {
          await require('./dvr.cjs').recordMediaBrowser(account,row.guid,series);
          row[series?'recordSeries':'record']=false;
          return {scheduled:true};
        } finally { scheduled.delete(key); }
      }
      if(action==='recordseries'&&!row.episodic)throw Error('Not a series');
      if(!row.record||scheduled.has(row.guid)) throw Error('Check DVR');
      scheduled.set(row.guid,null);
      // Keep the guard after an ambiguous network failure. The DVR may have accepted it.
      const rule=await require('./dvr.cjs').record(account,row.guid,action==='recordseries');
      scheduled.set(row.guid,String(rule.key));
      return {scheduled:true};
    }
    if(!row.watch||row.start>Date.now()/1000||pending||playing) throw Error('Unavailable');
    try {
      pending=plex?require('./dvr.cjs').tune(account,row):
        require('./vod.cjs').transcode(account,{art:row.channel},{quality:8},true);
      playing=await pending;
      return {stream:playing.stream};
    } finally { pending=null; }
  }
  const user='/Users/'+userId;
  // Emby withholds both scores on list endpoints unless requested explicitly.
  const fields='Fields=Overview,UserData,Genres,MediaSources,PremiereDate'+
    (name==='Emby'?',CommunityRating,CriticRating,AlternateMediaSources':'')+',ProviderIds,Studios,ProductionLocations,DateCreated,SortName&EnableUserData=true&Limit=40';
  const recent='/Items?Recursive=true&IncludeItemTypes=Movie,Video,Episode&SortBy=DateCreated&SortOrder=Descending&UserId='+userId+'&'+fields;
  const pendingSegments=new Map();
  function segments(id) {
    if(name!=='Jellyfin'||!safe(id))return Promise.resolve([]);
    if(!pendingSegments.has(id))pendingSegments.set(id,get('/MediaSegments/'+id).then(data=>
      (data.Items||[]).flatMap(({Type,StartTicks,EndTicks})=>{
        if(!['Intro','Outro','Credits'].includes(Type)||!Number.isFinite(StartTicks)||!Number.isFinite(EndTicks)||
          StartTicks<0||EndTicks<=StartTicks)return [];
        return [{type:Type==='Intro'?'intro':'credits',startTimeOffset:StartTicks/10000,endTimeOffset:EndTicks/10000}];
      })).catch(()=>[]).finally(()=>pendingSegments.delete(id)));
    return pendingSegments.get(id);
  }
  function cards(items) {
    return (items||[]).flatMap(v=>{
      const id=plex?v.ratingKey:v.Id;
      const type=plex?v.type:v.Type;
      const kind=type==='BoxSet'?'collection':type==='Series'?'show':type?.toLowerCase();
      const title=plex?v.title:v.Name;
      if(!safe(id)||!title||!['movie','show','season','episode','video','clip','collection'].includes(kind)) return [];
      if(!videos.has(id)||v.viewOffset||v.UserData?.PlaybackPositionTicks) videos.set(id,v);
      const series=plex?v.grandparentTitle:v.SeriesName;
      const remaining=kind!=='show'&&kind!=='season'?undefined:!plex?v.UserData?.UnplayedItemCount:
        v.leafCount>0&&v.viewedLeafCount!=null?Math.max(0,v.leafCount-Math.max(0,v.viewedLeafCount)):undefined;
      const ratings={};
      for(const r of v.Rating||[]) if(r.image&&r.value) ratings[r.image]=Number(r.value);
      if(plex&&v.rating)ratings[v.ratingImage||'rating']=v.rating;
      if(!plex&&v.Type!=='Photo'){
        if(Number.isFinite(v.CommunityRating)&&v.CommunityRating>=0&&v.CommunityRating<=10)ratings.community=v.CommunityRating;
        if(Number.isFinite(v.CriticRating)&&v.CriticRating>=0&&v.CriticRating<=100)ratings.critic=v.CriticRating/10;
      }
      if(v.audienceRating) ratings[v.audienceRatingImage||'audience']=v.audienceRating;
      const copies=(plex?v.Media:sources(v))||[];
      const versions=copies.length>1?copies.flatMap((copy,i)=>{
        const part=copy.Part?.[0];
        if(plex&&(copy.Part?.length!==1||part.exists===false||part.accessible===false))return [];
        const track=plex?part.Stream?.find(t=>t.streamType===1):copy.MediaStreams?.find(t=>t.Type==='Video');
        const w=copy.width||track?.Width||0,h=copy.height||track?.Height||0;
        const profile=track?.DOVIProfile||track?.DvProfile||track?.DoviProfile;
        const id=plex?String(copy.id??i):copy.Id;
        return id?[{id,size:h?h+'p':copy.videoResolution,pixels:w*h,codec:(copy.videoCodec||track?.Codec||'').toUpperCase(),
          range:profile?'DV P'+profile:'',bitrate:copy.bitrate||Math.round((copy.Bitrate||track?.BitRate||0)/1000)}]:[];
      }):undefined;
      const media=v.Media?.[0]||{},source=plex?undefined:copies[0];
      const tracksFromServer=source?.MediaStreams?.length?source.MediaStreams:v.MediaStreams||[];
      const embedded=tracksFromServer.filter(t=>!t.IsExternal&&t.DeliveryMethod!=='External');
      if(!plex&&source?.Id&&!sourceIds.has(id)) sourceIds.set(id,source.Id);
      const audio=tracksFromServer.find(t=>t.Type==='Audio');
      const video=tracksFromServer.find(t=>t.Type==='Video');
      const [serverAudio,serverSubtitle]=serverTracks(plex,v);
      const serverSidecar=plex?selectedSidecar(media.Part?.[0]?.Stream)?.label:undefined;
      const tracks=type=>!plex?embedded.filter(t=>t.Type===(type===2?'Audio':'Subtitle'))
        .map((t,i)=>t.DisplayTitle||t.Language||'Track '+(i+1)):
        (media.Part?.[0]?.Stream||[]).filter(s=>s.streamType===type&&!s.key)
        .map((s,i)=>s.displayTitle||s.language||'Track '+(i+1));
      const resume=Math.floor(plex?(v.viewOffset||0)/1000:(v.UserData?.PlaybackPositionTicks||0)/1e7);
      const duration=Math.floor(plex?(v.duration||0)/1000:(v.RunTimeTicks||0)/1e7);
      const tags=key=>v[key]?.map(t=>t.tag).filter(Boolean);
      const streams=media.Part?.[0]?.Stream||tracksFromServer.map(s=>({
        streamType:s.Type==='Audio'?2:s.Type==='Subtitle'?3:1,language:s.Language,DOVIProfile:s.DvProfile||s.DoviProfile||s.DOVIProfile,
        dv:s.Type==='Video'&&(/dovi|dolby ?vision/i.test([s.VideoRangeType,s.VideoRange,s.VideoDoViTitle].join(' '))||s.DvVersionMajor>0),
        colorTrc:s.ColorTransfer,displayTitle:s.DisplayTitle
      }));
      const facets={unmatched:v.guid?.startsWith('local://'),duplicate:copies.length>1,
        atmos:streams.some(s=>/Atmos/i.test(s.displayTitle)),hdr:streams.some(s=>s.DOVIProfile||s.dv||s.colorTrc==='smpte2084'||s.colorTrc==='arib-std-b67'),
        dovi:streams.some(s=>s.DOVIProfile||s.dv),audience:v.audienceRating,
        languages:streams.filter(s=>s.streamType===2).map(s=>s.language),
        captions:streams.filter(s=>s.streamType===3).map(s=>s.language),added:v.addedAt??seconds(v.DateCreated),played:v.lastViewedAt??seconds(v.UserData?.LastPlayedDate),plays:v.viewCount??v.UserData?.PlayCount,release:v.originallyAvailableAt||v.PremiereDate,
        score:plex?v.rating:ratings.community,userRating:v.userRating??(Number.isFinite(v.UserData?.Rating)&&v.UserData.Rating>=0&&v.UserData.Rating<=10?v.UserData.Rating:undefined),studio:v.studio??v.Studios?.[0]?.Name,directors:tags('Director')||v.People?.filter(p=>p.Type==='Director').map(p=>p.Name),countries:tags('Country')??v.ProductionLocations,
        actors:tags('Role')||v.People?.filter(p=>p.Type==='Actor').map(p=>p.Name),collections:tags('Collection'),bitrate:media.bitrate||video?.BitRate/1000||undefined};
      return [{homeSection:v.librarySectionID==null?undefined:String(v.librarySectionID),versions,sortName:v.titleSort||v.SortName,facets,title:series?series+' · '+title:title,action:'item:'+id,kind,art:id,resume,ratings,ratingIds:v.ProviderIds??v.Guid,
        runtime:duration,edition:v.editionTitle,certificate:v.contentRating||v.OfficialRating,
        year:v.year||v.ProductionYear,unwatchedCount:remaining,
        watched:remaining!=null?remaining===0:!!(v.viewCount||v.UserData?.Played),
        caption:series?'S'+(v.parentIndex??v.ParentIndexNumber??'')+' E'+(v.index??v.IndexNumber??'')+' · '+title:'',
        genres:v.Genres||v.Genre?.map(g=>g.tag),resolution:media.videoResolution||String(video?.Height||''),
        channels:media.audioChannels||audio?.Channels,bytes:source?.Size||media.Part?.reduce((sum,p)=>sum+Number(p.size),0)||undefined,
        codec:media.videoCodec||video?.Codec,audio:media.audioCodec||audio?.Codec,audioTracks:tracks(2),subtitleTracks:tracks(3),serverAudio,serverSubtitle,serverSidecar,
        profile:video?.DvProfile??video?.DoviProfile??video?.DOVIProfile??media.Part?.[0]?.Stream?.find(s=>s.streamType===1)?.DOVIProfile,
        summary:(v.Overview||v.summary||'').slice(0,500),
        detail:[type,v.ProductionYear||v.year,duration?Math.ceil(duration/60)+' min':'',
          resume?'Resume at '+Math.floor(resume/60)+':'+String(resume%60).padStart(2,'0'):''].filter(Boolean).join('   ·   '),
        progress:duration?100*resume/duration:0}];
    });
  }
  const items=data=>plex?data.Metadata:data.Items;
  async function browse(path,home,searchGuide=false) {
    const rows=[];
    let seriesTitle,seriesId,seasons,seasonIndex,shelfTitle;
    const detailed=path.startsWith('/streams/');
    const add=(title,items)=>{if(items.length) rows.push({title,items});};
    let query=null,seasonFlags;
    if(/^\/guide(?:\/\d{1,3})?$/.test(path)) {
      const now=Math.floor(Date.now()/1800000)*1800+Math.min(336,Number(path.split('/')[2]||0))*1800;
      if(!plex) {
        const end=now+(searchGuide?43200:14400);
        const stamp=t=>new Date(t*1000).toISOString();
        const [channels,programs,permitted]=await Promise.all([
          get('/LiveTv/Channels?UserId='+userId),
          get('/LiveTv/Programs?UserId='+userId+'&'+new URLSearchParams({
            MinEndDate:stamp(now),MaxStartDate:stamp(end),Fields:'Overview'
          })).catch(error=>{if(searchGuide)throw error;return null;}),
          !searchGuide&&require('./dvr.cjs').canManage(account).catch(()=>false)
        ]);
        const schedule=new Map();
        for(const p of programs?.Items||[]){
          const start=Math.floor(Date.parse(p.StartDate)/1000),finish=Math.floor(Date.parse(p.EndDate)/1000);
          if(!(start<end&&finish>now&&finish>start))continue;
          if(!schedule.has(p.ChannelId))schedule.set(p.ChannelId,[]);
          const recordable=permitted&&typeof p.Id==='string'&&!!p.Id.trim()&&finish>Date.now()/1000;
          schedule.get(p.ChannelId).push({guid:p.Id,episodic:p.IsSeries===true,
            record:recordable&&!p.TimerId,recordSeries:recordable&&p.IsSeries===true&&!p.SeriesTimerId,name:p.Name,episode:p.EpisodeTitle,summary:p.Overview,
            seasonNumber:p.ParentIndexNumber,episodeNumber:p.IndexNumber,start,end:finish});
        }
        if(searchGuide&&(!Array.isArray(programs?.Items)||!Array.isArray(channels.Items)))throw Error('Guide unavailable');
        const rows=(channels.Items||[]).flatMap(c=>{
          if(!safe(c.Id))return [];
          const shows=schedule.get(c.Id)||[{start:now,end,record:false,recordSeries:false}];
          return shows.sort((a,b)=>a.start-b.start).map(({name,...show})=>({...show,
            title:(c.Name||c.Number||'Live TV')+' · '+(name||'No program information'),
            number:c.Number,channel:c.Id,watch:true}));
        });
        if(searchGuide)return rows.filter(r=>r.guid);
        listings=rows;
        return {guide:listings.map(({channel,guid,...show},i)=>({...show,station:String(i)}))};
      }
      const providers=(await get('/media/providers')).MediaProvider||[];
      const programs=new Map(),stations=new Map();
      const dvrs=searchGuide?[]:(await get('/livetv/dvrs').catch(()=>null))?.Dvr||[];
      const dvr=dvrs.length===1&&dvrs[0].key;
      for(const provider of providers.filter(p=>p.protocols?.includes('livetv'))) {
        const id=provider.identifier;
        if(!searchGuide&&id&&/^[a-zA-Z0-9_.:-]+$/.test(id)&&!id.includes('..')) {
          const paths=['/'+id+'/lineups/dvr/channels'];
          if(id.startsWith('tv.plex.providers.epg')) paths.unshift('/lineups/plex/channels');
          for(const path of paths) {
            const data=await get(path).catch(()=>null);
            for(const c of data?.Channel||data?.Metadata||[]) {
              const image=c.thumb||c.art;
              if(image) for(const k of [c.key,c.identifier,c.callSign]) if(k) stations.set(String(k),image);
            }
          }
        }
        for(const feature of provider.Feature||[]) {
          if(feature.type!=='grid'||!/^\/[a-zA-Z0-9_./:-]+$/.test(feature.key)||feature.key.includes('..')) continue;
          const guide=await get(feature.key+'?endsAt%3E='+now+'&beginsAt%3C='+(now+(searchGuide?43200:14400))).catch(error=>{if(searchGuide)throw error;return null;});
          if(!guide) continue;
          const entries=[...(guide.Metadata||[]),...(guide.Hub||[]).flatMap(h=>h.Metadata||[])];
          for(const m of entries) if(m.title) for(const airing of m.Media?.length?m.Media:[{}]) {
            const title=[airing?.channelCallSign||m.channelCallSign,m.grandparentTitle||m.title].filter(Boolean).join(' · ');
            const channel=airing.channelIdentifier,guid=m.guid;
            programs.set(title+airing.beginsAt,{title,episode:m.grandparentTitle?m.title:null,seasonNumber:m.parentIndex,episodeNumber:m.index,premiere:[1,true,"1"].includes(airing.premiere),number:airing.channelNumber,dvr,channel,guid,icon:stations.get(String(channel))||stations.get(airing.channelCallSign)||airing.channelThumb,watch:/^\d+$/.test(dvr)&&/^\d+$/.test(channel),episodic:m.type==='episode',record:!!(dvr&&guid),summary:m.summary?.slice(0,480),start:airing?.beginsAt,end:airing?.endsAt});
          }
        }
      }
      if(searchGuide)return [...programs.values()];
      listings=[...programs.values()];
      return {guide:programs.size?listings.map(({channel,guid,dvr,icon,...rest},i)=>icon?{...rest,station:String(i)}:rest):[{title:'No current listings'}]};
    }
    let view='home',empty='No titles available. Try Libraries or refresh.';
    if(plex&&path==='/playlists') {
      playlists=(await get('/playlists?playlistType=video')).Metadata?.filter(v=>/^\d+$/.test(v.ratingKey))||[];
      return {playlists:playlists.map(v=>v.title)};
    }
    if(plex&&/^\/playlist\/\d+$/.test(path)) {
      const list=playlists[Number(path.split('/')[2])];
      if(!list) throw Error('Unknown playlist');
      add(list.title,cards((await get('/playlists/'+list.ratingKey+'/items')).Metadata||[]));
      return {scope:path,view:'collection',name,nav,rows,empty:'Empty playlist',hasLiveTV,musicSections:[...sections.keys()].filter(id=>sectionTypes.get(id)===10),libraries:[...sections.values()],sectionKeys:[...sections.keys()]};
    }
    if(path.startsWith('/metadata/')) {
      const id=path.slice(10);
      if(!videos.has(id)) return {};
      const item=plex?(await get('/library/metadata/'+id+'?includeGuids=1')).Metadata?.[0]:await get(user+'/Items/'+id);
      return {full:item?cards([item])[0]:null};
    }
    if(path.startsWith('/details/')) {
      const id=path.slice(9);
      if(!plex||!videos.has(id)) return {};
      const [info,extra]=await Promise.allSettled([
        get('/library/metadata/'+id+'?includeGuids=1'),get('/library/metadata/'+id+'/extras')]);
      const item=info.value?.Metadata?.[0];
      const extras=cards(extra.value?.Metadata||[]).slice(0,12)
        .map(clip=>({...clip,action:'play:'+clip.art}));
      return {extras,owner:id,full:item?cards([item])[0]:null};
    }
    if(path==='/explore') {
      if(!plex||!vault)throw Error('Explore requires Plex');
      view='explore';
      empty='No Explore titles available. Select Explore to retry.';
      const cloud=path=>vault.discover(account,path).catch(()=>null);
      const [watch,home]=await Promise.all([cloud('/library/sections/watchlist/all?X-Plex-Container-Size=50'),
        cloud('/hubs/sections/home?includeMeta=1')]);
      const names=new Set(['Watchlist']);
      const shelves=[{title:'Watchlist',items:watch?.Metadata||[]}];
      for(const hub of home?.Hub||[]){
        const key=hub.key||hub.hubKey;
        if(!hub.title||names.has(hub.title)||['directory','clip'].includes(hub.type))continue;
        if(!hub.Metadata?.length&&!key?.startsWith('/'))continue;
        shelves.push({title:hub.title,items:hub.Metadata,key});
        names.add(hub.title);
        if(shelves.length===17)break;
      }
      // Limit parallel cloud requests and match by exact local GUID, never by title alone.
      const work=shelves.filter(s=>!s.items?.length&&s.key);
      await Promise.all(Array.from({length:4},async()=>{
        while(work.length){
          const shelf=work.shift();
          const result=await cloud(shelf.key+(shelf.key.includes('?')?'&':'?')+'limit=20&includeMeta=1&X-Plex-Container-Size=20');
          shelf.items=result?.Metadata||result?.Hub?.[0]?.Metadata||[];
        }
      }));
      const local=new Map();
      for(const shelf of shelves){
        const byGuid=new Map();
        for(const v of shelf.items||[]){
          if(!['movie','show'].includes(v.type)||!v.title)continue;
          const guid=v.guid||'plex://'+v.type+'/'+(v.ratingKey||'');
          if(typeof guid==='string'&&guid.startsWith('plex://'+v.type+'/')&&/^[a-zA-Z0-9_-]+$/.test(guid.slice(('plex://'+v.type+'/').length)))byGuid.set(guid,{...v,guid});
          if(byGuid.size===(shelf.title==='Watchlist'?50:20))break;
        }
        shelf.items=[...byGuid.values()];
      }
      await Promise.all(['movie','show'].map(async type=>{
        const ids=[...new Set(shelves.flatMap(s=>s.items.filter(v=>v.type===type).map(v=>v.guid)))];
        for(let i=0;i<ids.length;i+=40){
          const batch=ids.slice(i,i+40);
          const result=await get('/library/all?'+new URLSearchParams({type:type==='movie'?1:2,includeGuids:1,guid:batch.join(',')})).catch(()=>null);
          for(const v of result?.Metadata||[])if(v.type===type&&batch.includes(v.guid)&&/^\d+$/.test(v.ratingKey)&&v.title)
            local.set(v.guid,v);
        }
      }));
      catalogArt.clear();
      for(const shelf of shelves)add(shelf.title,shelf.items.flatMap(v=>{
        if(local.has(v.guid))return cards([local.get(v.guid)]);
        const art='dc-'+require('node:crypto').createHash('sha256').update(v.guid).digest('hex');
        catalogArt.set(art,v);
        return [{art,action:'discover:'+art,kind:v.type,title:v.title,
          year:v.year,summary:v.summary,certificate:v.contentRating,runtime:Math.floor((v.duration||0)/1000)}];
      }));
    } else if(path==='/libraries') {
      view='libraries';
      const data=await get(plex?'/library/sections':user+'/Views');
      sections.clear();
      const isTV=v=>String(v.CollectionType||v.Type).toLowerCase()==='livetv'||v.Type==='LiveTvChannelFolder';
      hasLiveTV=!plex&&data.Items.some(isTV);
      if(!plex&&!serverName)serverName=await get('/System/Info/Public').then(info=>info.ServerName).catch(()=>undefined);
      add('Libraries',(plex?data.Directory:data.Items).flatMap(v=>{
        if(!plex&&isTV(v))return [];
        const id=plex?v.key:v.Id,title=plex?v.title:v.Name;
        if(!safe(id)||!title||(plex?!['movie','show','artist'].includes(v.type):['photos','books'].includes(v.CollectionType))) return [];
        sections.set(id,title);
        sectionTypes.set(id,(plex?v.type==='artist':v.CollectionType?.toLowerCase()==='music')?10:v.type==='show'?4:1);
        return [{title,detail:'Open library',action:'section:'+id}];
      }));
    } else if(path==='/library') {
      const directory=browse('/libraries');
      async function homeHubs(){
        if((vault?.preferences?.globalHubs??vault?.preferences?.use_global_hubs)!==false)
          return get('/hubs/promoted?count=60&includeGuids=1');
        await directory;
        const list=[...sections],Hub=[];
        for(let i=0;i<list.length;i+=3){
          const batch=await Promise.allSettled(list.slice(i,i+3).map(async([id,title])=>{
            const data=await get('/hubs/sections/'+id+'?count=16');
            return (data.Hub||[]).filter(h=>h.title&&!/^(continue watching|on deck)$/i.test(h.title))
              .map(h=>({...h,title:title+' · '+h.title}));
          }));
          for(const result of batch)Hub.push(...(result.value||[]));
        }
        return {Hub};
      }
      // MediaBrowser global feeds don't reliably carry a top-level library ID.
      // When filtering, request only the allowed parents rather than guessing.
      async function scoped(url){
        if(plex||!home?.excluded.length)return get(url);
        await directory;
        const ids=[...sections.keys()].filter(id=>sectionTypes.get(id)!==10&&!home.excluded.includes(id));
        const results=await Promise.allSettled(ids.map(id=>get(url+'&ParentId='+id)));
        if(ids.length&&results.every(r=>r.status==='rejected'))throw Error('Home unavailable');
        return {Items:results.flatMap((r,i)=>(r.value?.Items||[]).map(item=>({...item,librarySectionID:ids[i]})))};
      }
      const [watching,latest,promoted,next]=await Promise.allSettled([
        scoped(plex?'/hubs/continueWatching/items?X-Plex-Container-Size=100'+(home?'&includeGuids=1':''):user+'/Items/Resume?MediaTypes=Video&'+fields),
        scoped(plex?'/library/recentlyAdded?X-Plex-Container-Size=40'+(home?'&includeGuids=1':''):recent),
        plex?homeHubs():null,
        name==='Jellyfin'?Promise.resolve().then(()=>nextUpPreference(account)).catch(()=>false).then(enabled=>
          scoped('/Shows/NextUp?UserId='+userId+(enabled?'&EnableRewatching=true':'')+'&'+fields)):null,directory]);
      if(watching.status==='rejected'&&latest.status==='rejected'&&!promoted.value) throw Error('Home unavailable');
      if(watching.value) {
        const unique=new Map();
        for(const item of items(watching.value)||watching.value.Hub?.[0]?.Metadata||[]) {
          const id=item.grandparentRatingKey||item.ratingKey||item.Id;
          if(!unique.has(id)||(!unique.get(id).viewOffset&&item.viewOffset)) unique.set(id,item);
        }
        for(const item of next.value?.Items||[])if(!unique.has(item.Id))unique.set(item.Id,item);
        add('Continue Watching',cards([...unique.values()]));
      }
      const before=rows.length;
      for(const hub of (promoted.value?.Hub||[]).slice(0,16)) {
        if(!hub.title||/^(continue watching|on deck)$/i.test(hub.title)||
           (home&&latest.value&&/^recently added/i.test(hub.title)))continue;
        add(hub.title,cards(hub.Metadata));
      }
      if((home||rows.length===before)&&latest.value) add('Recently added',cards(items(latest.value)).slice(0,40));
    } else if(path.startsWith('/lookup/')) {
      const id=path.slice(8);
      if(!safe(id)) throw Error('Invalid title');
      view='collection';
      const result=await get(plex?'/library/metadata/'+id:user+'/Items/'+id);
      add('Saved Title',cards(plex?result.Metadata:[result]));
    } else if(path.startsWith('/series/')) {
      let [,,id,number]=path.split('/');
      if(!safe(id)||!videos.has(id)||!(/^(start|first|show|season|overview|\d+)$/.test(number))) throw Error('Invalid series');
      let target;
      if(['show','season','overview'].includes(number)){
        const episode=plex?(await get('/library/metadata/'+id)).Metadata?.[0]:await get(user+'/Items/'+id);
        if(number==='season'){
          target=episode?.parentRatingKey||episode?.SeasonId;
          if(!safe(target))throw Error('Missing season');
        }
        id=episode?.grandparentRatingKey||episode?.SeriesId;
        if(!safe(id))throw Error('Missing series');
        if(!videos.has(id))videos.set(id,{title:episode.grandparentTitle||episode.SeriesName});
        number=number==='overview'?'first':'start';
      }
      seriesId=id;
      const children=async parent=>{
        const all=[];
        for(;;) {
          const url=plex?'/library/metadata/'+parent+'/children?X-Plex-Container-Size=100&X-Plex-Container-Start=':
            user+'/Items?ParentId='+parent+'&Recursive=false&IncludeItemTypes=Season,Episode&SortBy=ParentIndexNumber,IndexNumber&'+fields+'&StartIndex=';
          const data=await get(url+all.length),batch=items(data)||[];
          if(!batch.length) break;
          if(all.length&&(plex?batch[0].ratingKey===all[0].ratingKey:batch[0].Id===all[0].Id)) break;
          all.push(...batch);
          if(all.length>=(data.totalSize??data.TotalRecordCount??0)) break;
        }
        return cards(all);
      };
      view='collection';
      const parent=videos.get(id),members=await children(id);
      seriesTitle=parent.title||parent.Name;
      const options=members.filter(v=>v.kind==='season');
      seasonFlags=options.map(v=>v.watched);
      seasons=options.map(v=>videos.get(v.art)?.Name||v.title);
      const regular=v=>(videos.get(v.art).index??videos.get(v.art).IndexNumber)!==0;
      const first=Math.max(0,options.findIndex(regular));
      seasonIndex=target?options.findIndex(v=>v.art===target):number==='first'?first:
        number==='start'?options.findIndex(v=>regular(v)&&!v.watched):Number(number);
      if(target&&seasonIndex<0)throw Error('Missing season');
      if(seasonIndex<0)seasonIndex=first;
      const season=options[seasonIndex];
      if(season) add(seasons[seasonIndex],await children(season.art));
      else if(!options.length) add(seriesTitle,members);
      if(season&&rows.length) {
        const result=await get(plex?'/hubs/metadata/'+id+'/related?count=10':
          '/Items/'+id+'/Similar?UserId='+account.userId+'&Limit=10').catch(()=>null);
        if(plex) {
          const clips=await get('/library/metadata/'+id+'/extras').catch(()=>null);
          add('Trailers & Extras',cards(clips?.Metadata||[]).slice(0,12));
        }
        const shows=plex?result?.Hub?.flatMap(h=>h.Metadata||[]):result?.Items;
        const related=cards(shows).filter(v=>v.kind==='show'&&v.art!==id);
        add('Related Shows',related.filter((v,i)=>related.findIndex(x=>x.art===v.art)===i).slice(0,10));
      }
      empty='No episodes in this season';
    } else if(path.startsWith('/collections/')) {
      const id=path.split('/')[2];
      if(!safe(id)||!sections.has(id)) throw Error('Invalid section');
      view='collection';
      shelfTitle='Collections';
      const list=[];
      const seen=new Set();
      for(let offset=0;;) {
        const data=await get(plex?'/library/sections/'+id+'/collections?X-Plex-Container-Size=120&X-Plex-Container-Start='+offset:
          '/Items?UserId='+userId+'&IncludeItemTypes=BoxSet&Recursive=true&SortBy=SortName&Limit=120&StartIndex='+offset);
        const raw=items(data)||[];
        if(!raw.length) break;
        const first=raw[0].Id||raw[0].ratingKey;
        if(seen.has(first)) break;
        seen.add(first);
        list.push(...cards(raw).filter(v=>v.kind==='collection'));
        offset+=raw.length;
        if(offset>=(data.totalSize??data.TotalRecordCount??offset)) break;
      }
      add(shelfTitle,list);
      empty='No collections available';
    } else if(path.startsWith('/recommended/')) {
      shelfTitle='Recommended';
      const id=path.split('/')[2];
      if(!safe(id)||!sections.has(id)) throw Error('Invalid section');
      view='collection';
      if(!plex) {
        if(currentLibrary?.id!==id) await browse('/section/'+id+'/0');
        const scoped=currentLibrary;
        if(!scoped.picks) {
          const pool=scoped.items.filter(v=>['movie','show'].includes(v.kind));
          const data=await get(user+'/Suggestions?Limit=100'+(name==='Emby'?'&Type=Movie,Series&ParentId='+id:'')).catch(()=>null);
          const ranks=new Map((data?.Items||[]).map((v,i)=>[v.Id,i]));
          const rating=v=>videos.get(v.art)?.CommunityRating||0;
          scoped.picks=pool.filter(v=>ranks.has(v.art)||!v.watched)
            .sort((a,b)=>(ranks.get(a.art)??101)-(ranks.get(b.art)??101)||rating(b)-rating(a)).slice(0,40);
        }
        add('Recommended',scoped.picks);
      } else {
        const data=await get('/hubs/sections/'+id+'?count=16');
        const raw=(data.Hub||[]).flatMap(h=>h.Metadata||[]);
        add('Recommended',cards([...new Map(raw.map(v=>[v.ratingKey,v])).values()]));
      }
      empty='No recommendations from '+name;
    } else if(!plex&&(path==='/history'||path==='/favorites')) {
      view='collection';
      const history=path==='/history';
      const data=await get(recent.replace('DateCreated',history?'DatePlayed':'SortName').replace('Video,Episode','Video,Episode,Series')+'&Filters='+(history?'IsPlayed':'IsFavorite'));
      add(history?'Watch History':'Favorites',cards(data.Items));
      empty=history?'No recent plays':'No favorites';
    } else if(path==='/history'&&plex) {
      view='collection';
      const pages=await Promise.all([...sections.keys()].map(async id=>{
        const data=await get('/library/sections/'+id+'/all?type='+sectionTypes.get(id)+'&sort=lastViewedAt:desc&X-Plex-Container-Start=0&X-Plex-Container-Size=40');
        return data.Metadata||[];
      }));
      add('Watch History',cards(pages.flat().filter(v=>v.lastViewedAt).sort((a,b)=>b.lastViewedAt-a.lastViewedAt).slice(0,40)));
      empty='No recent plays';
    } else if(path.startsWith('/search/')) {
      view='search';
      const query=encodeURIComponent(decodeURIComponent(path.slice(8)).slice(0,120));
      const data=await get(plex?'/library/search?limit=60&searchTypes=movies,tv,otherVideos&query='+query:
        recent.replace('Movie,Video,Episode','Movie,Video,Episode,Series,Season')+'&SearchTerm='+query);
      add('Search results',cards(plex?data.SearchResult?.map(x=>x.Metadata).filter(Boolean):data.Items));
      empty='No matches. Try another title.';
    } else {
      view='collection';
      const [,route,id,offset,spec='0:0:0']=path.split('/');
      if(!/^[0-2]:[0-3]:[0A-Z]$/.test(spec)) throw Error('Invalid query');
      const [filter,sort,letter]=spec.split(':');
      if(route==='section'||detailed) query=spec;
      const plexParams='?includeCollections=1&sort='+['titleSort:asc','titleSort:asc','titleSort:desc','year:desc'][sort]+
        ['','&unwatched=1','&unwatched!=1'][filter]+(letter==='0'?'':'&title%3C='+letter)+'&';
      const browserParams='&SortBy='+(sort==='3'?'ProductionYear':'SortName')+'&SortOrder='+(sort>1?'Descending':'Ascending')+
        ['','&IsPlayed=false','&IsPlayed=true'][filter]+(letter==='0'?'':'&NameStartsWith='+letter);
      const child=route==='children',parent=videos.get(id);
      if(!safe(id)||!/^\d{1,7}$/.test(offset)||(child?!parent:!sections.has(id))) throw Error('Invalid section');
      const endpoint=plex?(child?(parent.type==='collection'?'/library/collections/':'/library/metadata/')+id+'/children':'/library/sections/'+id+'/all')+
        (child?'?':plexParams)+'X-Plex-Container-Size=40&X-Plex-Container-Start='+offset:
        user+'/Items?ParentId='+id+'&'+fields+'&StartIndex='+offset+
        (child?parent.Type==='BoxSet'?'&Recursive=false':'&Recursive=false&IncludeItemTypes=Season,Episode&SortBy=ParentIndexNumber,IndexNumber':
          '&Recursive=true&IncludeItemTypes=Movie,Series,Video'+browserParams);
      {
        const list=[];
        let cursor=0,previous;
        for(;;) {
          const url=endpoint.replace('Size=40','Size=500').replace('Limit=40','Limit=500')
            .replace('Fields=Overview,UserData,Genres,MediaSources,PremiereDate',detailed?'Fields=Overview,UserData,Genres,MediaStreams,MediaSources':'Fields=Overview,UserData,Genres').replace(/(StartIndex|Container-Start)=\d+/,'$1='+cursor);
          const data=await get(url+(plex&&detailed?'&includeStreams=1':'')),raw=items(data)||[];
          const first=raw[0]?.Id||raw[0]?.ratingKey;
          if(first&&first===previous) throw Error('Repeated library page');
          previous=first;
          list.push(...cards(raw));
          cursor+=raw.length;
          if(!raw.length||cursor>=(data.TotalRecordCount??data.totalSize??cursor)) break;
        }
        if(!child&&!plex) currentLibrary={id,items:list};
        add(child?(parent.Name||parent.title):sections.get(id),list);
      }
    }
    if(home?.excluded.length&&plex){
      for(const row of rows)row.items=row.items.filter(item=>item.homeSection&&!home.excluded.includes(item.homeSection));
    }
    const sectionKeys=[...sections.keys()];
    const libraryIndex=/^\/(section|recommended|collections)\//.test(path)?sectionKeys.indexOf(path.split('/')[2]):undefined;
    return {scope:path,serverName,shelfTitle,libraryIndex,canLoadStreams:!!query&&!detailed,seasons,seriesId,seasonWatched:seasonFlags,seriesTitle,seasonIndex,children:!!seasons||path.startsWith("/children/"),view,name,nav,rows,empty,query,searchTerm:view==='search'?decodeURIComponent(path.slice(8)):undefined,hasLiveTV,musicSections:[...sections.keys()].filter(id=>sectionTypes.get(id)===10),libraries:[...sections.values()],sectionKeys};
  }
  const chapterPaths=new Map();
  const chapterPath=path=>mediaPath(path)||typeof path==='string'&&/^\/library\/media\/\d+\/chapterImages\/\d+$/.test(path);
  async function asset(type,id,range,version) {
    if(type==='chapter'){
      const path=chapterPaths.get(id);
      if(!plex)return path?request(account,path):null;
      if(!chapterPath(path))return null;
      return request(account,'/photo/:/transcode?width=400&height=225&minSize=0&upscale=0&url='+encodeURIComponent(path));
    }
    if(type==='station') {
      if(!plex){
        const idChannel=listings[Number(id)]?.channel;
        return safe(idChannel)?request(account,'/Items/'+idChannel+'/Images/Primary?maxWidth=150&maxHeight=100'):null;
      }
      const path=listings[Number(id)]?.icon;
      if(!path) return null;
      return request(account,'/photo/:/transcode?width=150&height=100&minSize=0&upscale=0&url='+encodeURIComponent(path));
    }
    if(catalogArt.has(id)){
      if(!['hero','art','season','still','logo'].includes(type))return null;
      const v=catalogArt.get(id);
      const image=(...types)=>v.Image?.find(i=>types.includes(i.type))?.url;
      const poster=v.thumb||image('coverPoster','coverArt');
      const path=type==='logo'?image('clearLogoWide','clearLogo'):type==='hero'?v.art||image('background')||poster:poster||v.art;
      if(!path)return null;
      const url=new URL(path,'https://discover.provider.plex.tv');
      if(url.protocol!=='https:'||url.port||url.username||url.password||
        !(url.hostname.endsWith('.plex.tv')||url.hostname==='image.tmdb.org'))return null;
      return vault.discoverImage(account,url);
    }
    if(plex&&/^-[1-9][0-9]*$/.test(id)&&['art','hero'].includes(type)){
      const dims=type==='hero'?'width=960&height=540':'width=300&height=300';
      const path='/library/metadata/'+id.slice(1)+(type==='hero'?'/art':'/thumb');
      return request(account,'/photo/:/transcode?'+dims+'&minSize=1&upscale=0&url='+encodeURIComponent(path));
    }
    if(type==='stream'&&music.has(id))return request(account,music.get(id),null,range);
    const v=videos.get(id);
    if(!v) return null;
    if(type!=='stream') {
      if(plex) {
        if(type==='logo') {
          const find=row=>row?.Image?.find(i=>i.type==='clearLogo')?.url||row?.clearLogo;
          let path=find(v);
          const owner=v.grandparentRatingKey||id;
          if(!path&&safe(owner)) path=find((await get('/library/metadata/'+owner)).Metadata?.[0]);
          if(!mediaPath(path)||!path.startsWith('/library/metadata/')) return null;
          return request(account,path);
        }
        const path=(type==='hero'&&v.type!=='clip'?[v.grandparentArt,v.art,v.thumb]:type==='still'?[v.thumb,v.grandparentThumb]:[(type==='season'||v.type==='season')&&v.parentThumb,v.grandparentThumb,v.thumb,v.art]).find(mediaPath);
        if(!path) return null;
        const dims=type==='hero'?'width=1400&height=788':type==='still'?'width=400&height=225':'width=300&height=450';
        return request(account,'/photo/:/transcode?'+dims+'&minSize=1&upscale=0&url='+encodeURIComponent(path));
      }
      const image=type==='logo'?'Logo':type==='hero'&&v.BackdropImageTags?.length?'Backdrop':'Primary';
      const owner=type==='still'?id:type==='season'&&safe(v.SeasonId)?v.SeasonId:safe(v.SeriesId)?v.SeriesId:id;
      return request(account,'/Items/'+owner+'/Images/'+image+'?maxWidth='+(type==='hero'?1600:640)+'&format='+(type==='logo'?'png':'jpg'));
    }
    return downloadStream(id,range,version);
  }
  async function downloadStream(id,range,version){
    if(!safe(id))throw Error('Invalid download');
    if(!plex) {
      let source=sourceIds.get(id);
      if(version!=null){
        const detail=await get(user+'/Items/'+id);
        if(!sources(detail).some(s=>s.Id===version))return null;
        source=version;
      }
      return request(account,'/Videos/'+id+'/stream?Static=true'+(source?'&MediaSourceId='+encodeURIComponent(source):''),null,range);
    }
    const detail=await get('/library/metadata/'+id);
    const versions=detail.Metadata?.[0]?.Media||[];
    const selected=version==null?versions[0]:versions.find((v,i)=>String(v.id??i)===version);
    const part=selected?.Part?.[0]?.key;
    if(!mediaPath(part)||!part.startsWith('/library/parts/')) return null;
    return request(account,part,null,range);
  }
  const keys=()=>[...sections.keys()];
  function history(item,watched,manual=false,playback,percent) {
    services?.history?.(account,async()=>{
      const kind=(item.type||item.Type||'').toLowerCase();
      if(!['episode','movie'].includes(kind))return;
      const series=kind==='episode';
      const key=series?(item.grandparentRatingKey||item.SeriesId):(item.ratingKey||item.Id);
      if(!key||!safe(key))return;
      const row=plex?(await get('/library/metadata/'+key+'?includeGuids=1')).Metadata?.[0]:
        await get(user+'/Items/'+key+'?Fields=ProviderIds');
      if(!row)return;
      const event={watched,manual,playback,percent,server:plex?'Plex-'+userId:name+'-'+account.device,guids:row.Guid,providers:row.ProviderIds};
      if(plex)event.library=String(row.librarySectionID??item.librarySectionID??'');
      else {
        const parents=await get('/Items/'+key+'/Ancestors?userId='+encodeURIComponent(userId)).catch(()=>null);
        if(Array.isArray(parents))event.library=parents.find(v=>v.Type==='CollectionFolder')?.Id;
      }
      if(series){
        event.season=item.parentIndex??item.ParentIndexNumber;
        event.episode=item.index??item.IndexNumber;
        if(!Number.isInteger(event.episode)||!Number.isInteger(event.season))return;
      }
      return event;
    }).catch(()=>{});
  }
  async function change(op,id,vault) {
    if(!safe(id)||!videos.has(id)) throw Error('Unknown item');
    if(plex&&(op==='watch'||op==='unwatch')) {
      const item=videos.get(id);
      const guid=item.guid||(await get('/library/metadata/'+id)).Metadata?.[0]?.guid;
      const key=/^plex:\/\/(?:show|movie)\/([a-z0-9]+)$/i.exec(guid)?.[1];
      if(!key) throw Error('Missing Plex ID');
      return vault.watch(key,op==='watch');
    }
    if(!plex&&['star','unstar','like','dislike','clear'].includes(op)) {
      const suffix=op==='star'||op==='unstar'?'/FavoriteItems/'+id:
        '/Items/'+id+'/Rating'+(op==='clear'?'':'?Likes='+(op==='like'));
      const reply=await request(account,user+suffix,null,null,['unstar','clear'].includes(op)?'DELETE':'POST');
      await reply.body?.cancel();
      return;
    }
    const action=op==='seen'?'scrobble':op==='unseen'?'unscrobble':null;
    if(!action&&(!plex||!/^(?:[1-9]|10)$/.test(op))) throw Error('Invalid operation');
    const path=plex?'/:/'+(action||'rate')+'?key='+id+'&identifier=com.plexapp.plugins.library'+(action?'':'&rating='+op):
      '/Users/'+userId+'/PlayedItems/'+id;
    const response=await request(account,path,null,null,plex?'PUT':op==='seen'?'POST':'DELETE');
    await response.body?.cancel();
    const item=videos.get(id);
    if(action){discard(id);history(item,op==='seen',true);}
    if(!action) item.userRating=Number(op);
    else if(plex) {item.viewCount=op==='seen'?1:0;item.viewOffset=0;}
    else item.UserData={...item.UserData,Played:op==='seen',PlaybackPositionTicks:0};
  }
  const journal=vault?.progress;
  function discard(id,key){
    try{journal?.clear(account,id,key);}catch{ /* Storage may be locked. */ }
  }
  function checkpoint(id,sample){
    try{return journal?.save(account,id,sample);}catch{return null;}
  }
  async function remoteProgress(id,signal){
    const path=plex?'/library/metadata/'+id:user+'/Items/'+id;
    const data=await (await request(account,path,null,null,'GET',signal)).json();
    const item=plex?data?.MediaContainer?.Metadata?.[0]:data;
    if(!item||(plex?item.ratingKey:item.Id)!==id)throw Error('Unknown remote item');
    const stamp=plex?Number(item.lastViewedAt)*1000:Date.parse(item.UserData?.LastPlayedDate);
    const position=plex?item.viewOffset/1000:item.UserData?.PlaybackPositionTicks/1e7;
    return {stamp,resume:Number.isFinite(position)&&position>0?Math.floor(position):0};
  }
  async function offlineTracker(id,active){
    if(!safe(id)||!journal)return;
    let last,finished=false;
    let resume=0;
    try{
      const local=journal.lookup(account,id);
      if(local&&local.position<local.duration-2)resume=Math.floor(local.position);
      const remote=await remoteProgress(id,AbortSignal.timeout(1200));
      if(!local||local.synced||remote.stamp>local.at)resume=remote.resume;
    }catch{ /* Opening a download must work offline. */ }
    return {resume,sample(m){
      if(finished)return;
      if(m.status==='ended'&&last)last.position=last.duration;
      if(m.status==='playing'&&Number.isFinite(m.duration)&&m.duration>0&&m.position>0)
        last={position:Math.min(m.duration,m.position),duration:m.duration,download:true};
    },finish(){
      if(finished)return;
      finished=true;
      if(last&&checkpoint(id,last)&&active)void replay(active);
    }};
  }
  async function transmit(id,state,last,session,started,transcoding){
      const {position,duration,paused}=last;
      const time=Math.round(Math.min(duration,position)*1000);
      const route=plex?'/:/timeline?ratingKey='+id+'&key=/library/metadata/'+id+'&state='+state+
        '&time='+time+'&duration='+Math.round(duration*1000):'/Sessions/Playing'+
        (state==='stopped'?'/Stopped':started?'/Progress':'');
      const body=plex?null:{ItemId:id,PlaySessionId:session,PositionTicks:time*10000,
        IsPaused:!!paused,CanSeek:true,PlayMethod:transcoding?'Transcode':'DirectPlay'};
      const response=await request(account,route,body);
      await response.body?.cancel();
  }
  async function replay(active){
    if(!journal)return;
    let rows;
    try{rows=journal.list(account);}catch{return;}
    for(const row of rows){
      const {id,key}=row;
      if(!active())return;
      if(!safe(id)||journal.busy.has(key))continue;
      journal.busy.add(key);
      try{
        const {stamp}=await remoteProgress(id);
        const current=()=>active()&&journal.list(account).some(r=>r.key===key);
        if(!current())continue;
        if(stamp>row.at){discard(id);continue;}
        const session=require('node:crypto').randomUUID().replaceAll('-','');
        if(!plex)await transmit(id,'playing',row,session,false,false);
        if(!current())continue;
        await transmit(id,'stopped',row,session,true,false);
        discard(id,key);
      }catch{ /* Retry on the next successful connection. */ }
      finally{journal.busy.delete(key);}
    }
  }
  function track(id,transcoding) {
    if(music.has(id)){
      let position=0;
      return {sample(m){
        if(m.status==='ended')position=0;
        else if(Number.isFinite(m.position))position=Math.floor(m.position);
      },finish(){if(vault?.preferences?.resumeMusic!==false)vault?.saveSong?.(account,id,position);}};
    }
    const video=videos.get(id);
    if(!video||!['episode','movie'].includes((video.type||video.Type||'').toLowerCase())) return;
    const session=require('node:crypto').randomUUID().replaceAll('-','');
    let last,started=false,ended=false,finished=false,result;
    let reports=Promise.resolve();
    function report(state) {
      const sample={...last},wasStarted=started;
      const pending=state==='stopped'&&checkpoint(id,last);
      if(pending)journal.busy.add(pending.key);
      reports=reports.then(async()=>{
        await transmit(id,state,sample,session,wasStarted,transcoding);
        if(pending)discard(id,pending.key);
      }).catch(()=>{}).finally(()=>{if(pending)journal.busy.delete(pending.key);});
      started=true;
    }
    return {
      sample(m) {
        if(finished||ended)return;
        if(m.status==='ended') {ended=true;return;}
        if(m.status!=='playing'||!(m.duration>0)||!(m.position>0)) return;
        if(!last||m.paused!==last.paused)history(video,false,false,m.paused?'PAUSE':'START',Math.min(100,100*m.position/m.duration));
        const send=!last||m.paused!==last.paused||Date.now()-last.sent>=10000;
        last={...m,sent:send?Date.now():last.sent};
        if(send) report(m.paused?'paused':'playing');
      },
      finish() {
        if(finished)return result;
        finished=true;
        if(!last)return;
        if(ended)last.position=last.duration;
        history(video,ended,false,'STOP',Math.min(100,100*last.position/last.duration));
        report('stopped');
        const resume=ended||last.position>=last.duration-2?0:Math.floor(last.position);
        if(plex) video.viewOffset=resume*1000;
        else video.UserData={...video.UserData,PlaybackPositionTicks:resume*1e7};
        result={art:id,resume,progress:100*resume/last.duration,...(ended?{watched:true}:{})};
        return result;
      }
    };
  }
  async function castVideo(id) {
    if(!safe(id))throw Error('Invalid cast');
    const row=plex?(await get('/library/metadata/'+id)).Metadata?.[0]:await get(user+'/Items/'+id+'?'+fields);
    const item=row&&cards([row])[0];
    if(!item||item.art!==id||!['movie','episode'].includes(item.kind))throw Error('Invalid video');
    return item;
  }
  return {castVideo,browse,asset,downloadStream,broadcast,stop,change,track,offlineTracker,replay,
    async guideWindow(slot){
      if(!Number.isInteger(slot)||slot<0||slot>336||slot%24)throw Error('Invalid guide window');
      const rows=await browse('/guide/'+slot,null,true);
      return ['guide',...rows.map(({title,number,episode,seasonNumber,episodeNumber,summary,start,end})=>
        JSON.stringify({title,number,episode,seasonNumber,episodeNumber,summary,start,end}))];
    },
    async selectedTracks(id,version) {
      if(!safe(id)||!videos.has(id))return [0,0];
      const detail=await get(plex?'/library/metadata/'+id:user+'/Items/'+id);
      const item=plex?detail.Metadata?.[0]:detail;
      const tracks=serverTracks(plex,item,version);
      const copy=version==null?item?.Media?.[0]:item?.Media?.find((v,i)=>String(v.id??i)===version);
      const streams=copy?.Part?.[0]?.Stream;
      const sub=plex&&selectedSidecar(streams);
      if(sub&&!tracks[1])return {tracks,sidecar:sub,index:1+streams.filter(t=>t.streamType===3&&!t.key).length};
      return {tracks};
    },
    canceledRule(id) {
      for(const [guid,key] of scheduled)if(key===id)scheduled.delete(guid);
    },
    async musicPage(request){
      const [section,kind,id,offset]=request.split(':');
      if(sectionTypes.get(section)!==10||!safe(id)||!/^\d{1,8}$/.test(offset))throw Error('Invalid music page');
      if(!plex){
        const [route,query]=kind.split('~');
        if(!query||!/^[a-zA-Z0-9_=,&-]+$/.test(query))throw Error('Invalid music query');
        const start=route==='artists'?'/Artists/AlbumArtists?UserId='+userId+'&':route==='playlist'?'/Playlists/'+id+'/Items?UserId='+userId+'&':
          route==='items'?user+'/Items?':null;
        if(!start)throw Error('Invalid music route');
        const result=await get(start+query+'&Fields=Overview&Limit=51&StartIndex='+offset);
        return (result.Items||[]).filter(row=>safe(row.Id)).map(row=>{
          videos.set(row.Id,row);
          return JSON.stringify({...row,musicArt:row.Id});
        });
      }
      if(!/^\d+$/.test(id))throw Error('Invalid music id');
      const base='/library/sections/'+section;
      const path=({artists:base+'/all?type=8',albums:base+'/all?type=9',byArtist:base+'/all?type=9&sort=artist.titleSort,album.titleSort',
        tracks:base+'/all?type=10',recent:base+'/all?type=9&sort=addedAt:desc',folders:base+(id==='0'?'/folder?includeCollections=0':'/folder?parent='+id),
        collections:base+'/collections?',collection:'/library/collections/'+id+'/children?',playlists:'/playlists?playlistType=audio',
        playlist:'/playlists/'+id+'/items?',children:'/library/metadata/'+id+'/children?'})[kind];
      if(typeof path!=='string')throw Error('Invalid music category');
      const box=await get(path+'&X-Plex-Container-Start='+offset+'&X-Plex-Container-Size=51');
      return [...box.Directory||[],...box.Metadata||[]].flatMap(v=>{
        const key=String(v.ratingKey||v.key?.match?.(/[?&]parent=(\d+)/)?.[1]||v.key||'');
        const type=v.playlistType?'playlist':v.type||'directory';
        return /^\d+$/.test(key)&&v.title?[JSON.stringify({id:key,type,title:v.title,year:v.year,duration:v.duration,summary:v.summary?.slice(0,500),artist:v.grandparentTitle||v.parentTitle})]:[];
      });
    },
    async recentMusic(section){
      if(section&&(!plex||!sections.has(section)||sectionTypes.get(section)!==10))throw Error('Unknown music library');
      const location=section?'/library/sections/'+section+'/all':'/library/all';
      const data=await get(plex?location+'?type=10&sort=addedAt:desc&X-Plex-Container-Size=100':
        user+'/Items?Recursive=true&IncludeItemTypes=Audio&SortBy=DateCreated&SortOrder=Descending&Limit=100');
      return (plex?data.Metadata||[]:data.Items||[]).filter(row=>safe(row.ratingKey||row.Id)&&['track','Audio'].includes(row.type||row.Type)).map(row=>
        (row.ratingKey||row.Id)+'|'+[row.grandparentTitle||row.AlbumArtist,row.title||row.Name].filter(Boolean).join(' · '));
    },
    async song(id){
      if(!safe(id))throw Error('Invalid track');
      const detail=await get(plex?'/library/metadata/'+id:user+'/Items/'+id);
      const row=plex?detail.Metadata?.[0]:detail;
      if(!row||!['track','Audio'].includes(row.type||row.Type))throw Error('Invalid track');
      const prefs=require('./preferences.js').preferencesFor(vault?.preferences,'web');
      const rate=parseInt(prefs.musicQuality,10),quality=[320,192,128].includes(rate)?rate:0;
      let path=plex?row.Media?.[0]?.Part?.[0]?.key:'/Audio/'+id+'/stream?Static=true';
      if(plex&&!quality&&(!mediaPath(path)||!path.startsWith('/library/parts/')))throw Error('Missing track');
      if(quality)path=plex?'/music/:/transcode/universal/start.mp3?'+new URLSearchParams({
        path:'/library/metadata/'+id,hasMDE:1,mediaIndex:0,partIndex:0,protocol:'http',directPlay:0,directStream:0,
        musicBitrate:quality,session:require('node:crypto').randomUUID(),'X-Plex-Session-Identifier':require('node:crypto').randomUUID(),
        'X-Plex-Client-Profile-Extra':'add-transcode-target(type=musicProfile&context=streaming&protocol=http&container=mp3&audioCodec=mp3)'}):
        '/Audio/'+id+'/stream.mp3?AudioCodec=mp3&AudioBitRate='+quality*1000;
      music.set(id,path);
      videos.set(id,row);
      const resume=prefs.resumeMusic?vault?.songPosition?.(account,id)||0:0;
      return {title:row.title||row.Name,art:id,kind:'track',resume,picks:[0,0]};
    },
    isMusic:id=>music.has(id),
    async subtitleAction(command){
      const parts=command.split(':'),[op,language]=parts,id=parts.at(-1);
      if(!plex||!videos.has(id)||!/^\d+$/.test(id)||!/^[a-z]{2}$/.test(language))throw Error('Invalid search');
      const path='/library/metadata/'+id+'/subtitles';
      if(op==='subfind'){
        const data=await get(path+'?language='+language+'&hearingImpaired=0&forced=0');
        const rows=(data.Stream||[]).filter(s=>s.key).slice(0,50);
        subtitleResults={id,language,rows};
        return ['results',...rows.map(s=>s.displayTitle||s.title||s.providerTitle||language)];
      }
      if(op!=='subsave'||parts.length!==4||subtitleResults?.id!==id||subtitleResults.language!==language)throw Error('Expired search');
      const row=subtitleResults.rows[Number(parts[2])];
      subtitleResults=null;
      const query=new URLSearchParams({key:row.key,codec:row.codec||'',language:row.languageCode||language,
        forced:Number(row.forced)===1?'1':'0',hearingImpaired:Number(row.hearingImpaired)===1?'1':'0',providerTitle:row.providerTitle||''});
      const result=await request(account,path+'?'+query,null,null,'PUT');
      if(!result.ok)throw Error('Subtitle failed');
      return ['Saved'];
    },
    presenceTitle(id){
      const row=videos.get(id);
      return row?.grandparentTitle||row?.SeriesName||row?.title||row?.Name;
    },
    async showDownloads(id){
      const parent=videos.get(id);
      if(!safe(id)||!parent||!['show','Series'].includes(parent.type||parent.Type))throw Error('Unknown show');
      const prefs=playbackPrefs(),items=[],seen=new Set();
      for(let start=0;;){
        const page=await get(plex?'/library/metadata/'+id+'/allLeaves?X-Plex-Container-Start='+start+'&X-Plex-Container-Size=200':
          user+'/Items?ParentId='+id+'&Recursive=true&IncludeItemTypes=Episode&Fields=MediaSources,PremiereDate&StartIndex='+start+'&Limit=200');
        const rows=(plex?page.Metadata:page.Items)||[];
        const before=seen.size;
        for(const row of rows){
          const key=plex?row.ratingKey:row.Id;
          if(!safe(key)||seen.has(key)||(row.type||row.Type)?.toLowerCase()!=='episode')continue;
          seen.add(key);
          items.push(row);
        }
        start+=rows.length;
        if(start>=(page.totalSize??page.TotalRecordCount??(rows.length<200?start:Infinity)))break;
        if(before===seen.size)throw Error('Invalid episode page');
      }
      return orderedEpisodes(items,prefs.specialsOrder,prefs.includeSpecials).map(row=>{
        const n=v=>String(v??0).padStart(2,'0');
        const label='S'+n(row.parentIndex??row.ParentIndexNumber)+'E'+n(row.index??row.IndexNumber);
        return {id:row.ratingKey||row.Id,title:(parent.title||parent.Name)+' '+label+' '+(row.title||row.Name||''),
          container:row.Media?.[0]?.container||row.MediaSources?.[0]?.Container||row.Container};
      });
    },
    downloadInfo(id) {
      const item=videos.get(id);
      if(!item||!safe(id)) throw Error('Unknown item');
      return {title:item.title||item.Name||'Video',container:item.Media?.[0]?.container||item.Container};
    },
    async context(id) {
      if(!videos.has(id))return {};
      if(!plex){
        const [detail,marks]=await Promise.all([get(user+'/Items/'+id),segments(id)]);
        chapterPaths.clear();
        const context={series:detail.SeriesName,markers:marks.map(m=>({type:m.type,start:m.startTimeOffset/1000,end:m.endTimeOffset/1000})),chapters:(detail.Chapters||[]).map((c,i)=>{
          const key=id+'-'+i;
          if(c.ImageTag)chapterPaths.set(key,'/Items/'+id+'/Images/Chapter/'+i+'?maxWidth=400&tag='+encodeURIComponent(c.ImageTag));
          return {time:c.StartPositionTicks/1e7,title:c.Name,art:c.ImageTag?'/chapter/'+key:null};
        })};
        if(safe(detail.SeasonId)){
          const mode=playbackPrefs().specialsOrder;
          const parent=mode!=='Server order'&&safe(detail.SeriesId)?detail.SeriesId+'&Recursive=true':detail.SeasonId;
          const list=await get(user+'/Items?ParentId='+parent+'&IncludeItemTypes=Episode&SortBy=IndexNumber').catch(()=>null);
          const episodes=orderedEpisodes((list?.Items||[]).filter(e=>safe(e.Id)&&e.Name),mode);
          const index=episodes.findIndex(e=>e.Id===id);
          if(index>=0){
            context.queueIndex=index;
            context.queue=episodes.map(e=>e.Name);
            context.queueKeys=episodes.map(e=>e.Id);
            for(const e of episodes)if(!videos.has(e.Id))videos.set(e.Id,e);
          }
        }
        return context;
      }
      const item=(await get('/library/metadata/'+id+'?includeChapters=1&includeMarkers=1')).Metadata?.[0];
      if(!item)return {};
      chapterPaths.clear();
      const context={series:item.grandparentTitle,library:item.librarySectionTitle,
        markers:item.Marker?.map(m=>({type:m.type,start:m.startTimeOffset/1000,end:m.endTimeOffset/1000})),
        chapters:item.Chapter?.map((c,i)=>{
          const key=id+'-'+i;
          if(chapterPath(c.thumb))chapterPaths.set(key,c.thumb);
          return {time:c.startTimeOffset/1000,title:c.title,art:chapterPaths.has(key)?'/chapter/'+key:null};
        })};
      if(item.type==='episode'&&safe(item.parentRatingKey)){
        const path=safe(item.grandparentRatingKey)?item.grandparentRatingKey+'/allLeaves':item.parentRatingKey+'/children';
        const episodes=(await get('/library/metadata/'+path)).Metadata||[];
        const order=orderedEpisodes(episodes.filter(e=>e.type==='episode'&&safe(e.ratingKey)&&e.title),playbackPrefs().specialsOrder);
        const index=order.findIndex(e=>e.ratingKey===id);
        if(index>=0){
          context.queue=order.map(e=>e.title);
          context.queueIndex=index;
          context.queueKeys=order.map(e=>e.ratingKey);
          for(const e of order)if(!videos.has(e.ratingKey))videos.set(e.ratingKey,e);
        }
      }
      return context;
    },
    async markers(id) {
      if(!videos.has(id))return [];
      if(!plex)return segments(id);
      return (await get('/library/metadata/'+id+'?includeMarkers=1')).Metadata?.[0]?.Marker||[];
    },hasVideo:id=>safe(id)&&videos.has(id),relay:(path,res)=>playing.relay(path,res),
    sidebar:list=>list.map(i=>keys()[i]).filter(Boolean),
    hidden:list=>keys().flatMap((id,i)=>list?.includes(id)?[i]:[])};
}
module.exports={library,serverTracks,selectedSidecar,orderedEpisodes};
