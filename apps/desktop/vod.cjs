// On-demand and live HLS. Only the opaque, session-local indices leave this relay.
const {randomUUID}=require('node:crypto');
const {request}=require('./accounts.cjs');
async function transcode(account,item,p,live=false,sidecarId=null) {
  const sid=randomUUID(),plex=account.service==='Plex',id=item.art;
  const codec=p.encode==='HEVC'?'hevc':'h264',hd=p.quality>4;
  const prefix=plex?'/video/:/transcode/universal/':'/Videos/'+id+'/';
  const bitrate=p.quality*1000;
  const params=new URLSearchParams(plex?{
    path:'/library/metadata/'+id,session:sid,'X-Plex-Session-Identifier':sid,mediaIndex:0,partIndex:0,
    protocol:'hls',directPlay:0,directStream:0,directStreamAudio:0,hasMDE:1,fastSeek:1,
    location:'lan',maxVideoBitrate:bitrate,videoResolution:hd?'1920x1080':'1280x720',
    videoQuality:100,subtitles:'none','X-Plex-Platform':'Generic',
    'X-Plex-Client-Profile-Name':'Generic',
    'X-Plex-Client-Profile-Extra':'add-transcode-target(type=videoProfile&context=streaming&protocol=hls&container=mpegts&videoCodec='+codec+'&audioCodec=aac)'
  }:{
    DeviceId:account.device,PlaySessionId:sid,VideoCodec:codec,AudioCodec:'aac',
    VideoBitrate:bitrate*1000,AudioBitrate:256000,MaxWidth:hd?1920:1280,MaxHeight:hd?1080:720,
    SegmentContainer:'ts',AllowVideoStreamCopy:false,AllowAudioStreamCopy:false
  });
  const closeTuner=id=>request(account,'/LiveStreams/Close?liveStreamId='+encodeURIComponent(id),{}).then(r=>r.body?.cancel());
  let tuner;
  if(live){
    const segments=account.service==='Emby'?3:1;
    const settings={AutoOpenLiveStream:true,EnableDirectPlay:false,EnableDirectStream:false,
      EnableTranscoding:true,MaxStreamingBitrate:8000000};
    const info=await (await request(account,'/Items/'+id+'/PlaybackInfo?UserId='+account.userId+'&'+new URLSearchParams(settings),
      {...settings,UserId:account.userId,AllowVideoStreamCopy:false,AllowAudioStreamCopy:false,
        DeviceProfile:{Name:'Felzy Beta',MaxStreamingBitrate:8000000,DirectPlayProfiles:[],
          TranscodingProfiles:[{Type:'Video',Context:'Streaming',Protocol:'hls',Container:'ts',
            VideoCodec:'h264',AudioCodec:'aac',MaxAudioChannels:'2',MinSegments:segments}]}})).json();
    const source=info.MediaSources?.[0];
    tuner=source?.LiveStreamId;
    if(!source?.Id){
      if(tuner)await closeTuner(tuner);
      throw Error('No live source');
    }
    params.set('MediaSourceId',source.Id);
    if(tuner)params.set('LiveStreamId',tuner);
    if(info.PlaySessionId)params.set('PlaySessionId',info.PlaySessionId);
    params.set('MinSegments',segments);
  }
  const meta=live?null:await (await request(account,plex?'/library/metadata/'+id:'/Users/'+account.userId+'/Items/'+id)).json();
  if(plex) {
    const copies=meta.MediaContainer?.Metadata?.[0]?.Media||[];
    const index=item.version==null?0:copies.findIndex((v,i)=>String(v.id??i)===item.version);
    if(index<0)throw Error('Version unavailable');
    params.set('mediaIndex',index);
    const tracks=copies[index]?.Part?.[0]?.Stream||[];
    const pick=(type,i)=>tracks.filter(t=>t.streamType===type&&!t.key)[i-1]?.id;
    const audio=pick(2,item.picks?.[0]),sub=sidecarId??pick(3,item.picks?.[1]);
    if(audio) params.set('audioStreamID',audio);
    if(sub) {params.set('subtitleStreamID',sub);params.set('subtitles','burn');}
    await (await request(account,prefix+'decision?'+params)).body?.cancel();
  } else if(!live) {
    if(item.version!=null&&!meta.MediaSources?.some(v=>v.Id===item.version))throw Error('Version unavailable');
    const copy=item.version==null?meta.MediaSources?.[0]:meta.MediaSources.find(v=>v.Id===item.version);
    params.set('MediaSourceId',copy?.Id||id);
    for(const [i,kind] of ['Audio','Subtitle'].entries()){
      const track=(copy?.MediaStreams||meta.MediaStreams||[]).filter(t=>t.Type===kind&&!t.IsExternal&&t.DeliveryMethod!=='External')[(item.picks?.[i]||0)-1];
      if(track?.Index>=0){
        params.set(kind+'StreamIndex',track.Index);
        if(i===1)params.set('SubtitleMethod','Encode');
      }
    }
  }
  let closed=false;
  const route=live?'/live/'+sid+'/':'/vod/';
  const paths=[prefix+(plex?'start':'master')+'.m3u8?'+params],ids=new Map();
  async function relay(url,res) {
    const file=url.startsWith(route)&&paths[Number(url.slice(route.length))];
    if(closed||!file) throw Error('Expired');
    const response=await request(account,file);
    if(!file.split('?')[0].endsWith('.m3u8')) {
      res.setHeader('Content-Type','video/mp2t');
      return res.end(Buffer.from(await response.arrayBuffer()));
    }
    const local=uri=>{
      const u=new URL(uri,account.base+file),base=new URL(account.base);
      if(u.origin!==base.origin||!u.pathname.toLowerCase().startsWith((base.pathname.replace(/\/$/,'')+prefix).toLowerCase()))
        throw Error('Unexpected media path');
      for(const k of [...u.searchParams.keys()]) if(/^(api_key|x-plex-token)$/i.test(k))u.searchParams.delete(k);
      const key=u.pathname.slice(base.pathname.replace(/\/$/,'').length)+u.search;
      if(!ids.has(key)){
        ids.set(key,paths.push(key)-1);
        if(live&&ids.size>4096){
          const oldest=ids.keys().next().value;
          delete paths[ids.get(oldest)];
          ids.delete(oldest);
        }
      }
      return route+ids.get(key);
    };
    res.setHeader('Content-Type','application/vnd.apple.mpegurl');
    res.end((await response.text()).split(/\r?\n/).map(s=>s.startsWith('#')?
      s.replace(/URI="([^"]+)"/g,(_,uri)=>'URI="'+local(uri)+'"'):s?local(s):s).join('\n'));
  }
  return {relay,stream:route+0,async stop(){
    if(closed)return;
    closed=true;
    const stop=request(account,plex?prefix+'stop?session='+sid:
      '/Videos/ActiveEncodings?'+new URLSearchParams({DeviceId:account.device,PlaySessionId:params.get('PlaySessionId')}),null,null,plex?'GET':'DELETE').then(r=>r.body?.cancel());
    if(live)await Promise.allSettled([stop,tuner&&closeTuner(tuner)]);
    else await stop;
  }};
}
module.exports={transcode};
