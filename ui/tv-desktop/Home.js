import LocalProfiles from './LocalProfiles';
import {musicQueue,restoreQueue} from './music-queue';
import {releaseInfo,aboutItems} from './releases';
import {previousDevice,captureErrors,shaderPresets,searchLanguage,translator,validAudioDevice,exportPreferences,importPreferences} from './preferences';
import {frames} from './frame-report';
import PlexAccess,{LinkQR,ServiceLink} from './PlexAccess';
import {chapterRule,clock as elapsedTime} from './player-state';
import {hideSpoilersFor,cardArtwork,isHexColor,subtitleColor,themePalette,shortcutMap,shortcutAction,validRelay,languageMatches,validMpvLine,titleCase,preferencesFor,settingsPages,defaults,colors,trackIndex,accountFields} from './preferences';
import {InfoPanel,MobileHome,SwipeBack,SpoilerText} from './Mobile';
import React,{useMemo,useLayoutEffect,useRef,useState} from 'react';
import {ActivityIndicator,Animated,FlatList,Image,Platform,Pressable,ScrollView,Share,Text,TextInput,View,useWindowDimensions} from 'react-native';
import {isWatchingRow,combinedHome,activeTab,initial,sortName,navigate,restore,windowStart,gridRows,letterIndex} from './home-state';

const ink='#000000',tile='#1d1d1e',white='#ffffff',muted='#bcbcbc';
const web=Platform.OS==='web';
const alphabet=Array.from('#ABCDEFGHIJKLMNOPQRSTUVWXYZ');
const sortKeys={Title:'title',Year:'year','Release date':'release','Date added':'added','Last played':'played',
  'Watch progress':'progress','Unwatched episodes':'unwatchedCount','Play count':'plays',Duration:'runtime','Critic rating':'score','Audience rating':'audience','User rating':'userRating',Resolution:'resolution',Bitrate:'bitrate'};
const mediaKey=item=>String(item.mediaId??item.art);
const categories={'Media Type':'kind',Unmatched:'unmatched',Duplicate:'duplicate',HDR:'hdr',DOVI:'dovi',Atmos:'atmos',
  'Audio language':'languages','Subtitle language':'captions',Genre:'genres',Year:'year',Decade:'decade',Collection:'collections','Content rating':'certificate',
  Resolution:'resolution',Studio:'studio',Country:'countries',Actor:'actors',Director:'directors','User rating':'userRating',
  Audio:'audio','Video codec':'codec','HDR profile':'profile'};
function values(v,key) {
  const raw=key==='atmos'?v.facets?.atmos??v.audioTracks?.some(s=>/Atmos/i.test(s)):key==='decade'?(Number(v.year)?Math.floor(Number(v.year)/10)*10+'s':null):v[key]??v.facets?.[key];
  return [raw].flat() .filter(x=>x!=null&&x!=='').map(x=>typeof x==='boolean'?(x?'Yes':'No'):String(x));
}
function arrange(groups,prefs) {
  const {filters,sort,descending,view}=prefs;
  const key=sortKeys[sort];
  return groups.map(group=>{
    const items=group.items.filter(v=>{
      if(filters.mediaType&&v.kind!==filters.mediaType) return false;
      if(view==='Collections'&&v.kind!=='collection') return false;
      if(view==='Recommended'&&((!filters.status&&v.watched)||v.kind==='collection')) return false;
      return Object.entries(filters).every(([k,value])=>k==='mediaType'?true:k==='status'?
        value==='In progress'?v.progress>0&&v.progress<100:Boolean(v.watched)===(value==='Watched'):values(v,k).includes(value));
    });
    if(sort==='Random') {
      for(let i=items.length-1;i>0;i--) {const j=Math.floor(Math.random()*(i+1));[items[i],items[j]]=[items[j],items[i]];}
    } else if(view==='Recommended'||key) {
      const value=v=>view==='Recommended'&&!key?Number(v.facets?.score||Object.values(v.ratings||{})[0]||0):
        key==='resolution'?({SD:480,HD:720,'4K':2160,'8K':4320}[String(v.resolution).toUpperCase()]||parseInt(v.resolution,10)||0):
        key==='title'?sortName(v):key==='release'?String(v.facets?.release||''):parseFloat(v[key]??v.facets?.[key])||0;
      items.sort((a,b)=>{
        const x=value(a),y=value(b);
        return (typeof x==='string'?x.localeCompare(y):x-y)*(descending||view==='Recommended'&&!key?-1:1);
      });
    }
    return {...group,items};
  });
}
// Raster exports of the existing Felzy RatingLogos asset catalog.
const detailIcons={Watched:'Visibility',Unwatched:'CheckCircle',Options:'MoreVert',Watchlist:'BookmarkBorder',
  Audio:'VolumeUp',Subtitles:'Subtitles',Remove:'Bookmark',Download:'Download',Info:'Info',Version:'VideoLibrary',Back:'ArrowBack',Play:'PlayArrow',Resume:'PlayArrow'};
const glyphs=require('./PlayerIcons');
const logos={
  fresh:require('./rt_fresh.png'),rotten:require('./rt_rotten.png'),
  upright:require('./rt_upright.png'),spilled:require('./rt_spilled.png'),
  IMDb:require('./imdb.png'),TMDB:require('./tmdb.png')
};

function FocusRing({style}) {
  const opacity=useRef(new Animated.Value(.22)).current;
  useLayoutEffect(()=>{
    const fade=Animated.timing(opacity,{toValue:1,duration:160,useNativeDriver:!web});
    fade.start();
    return ()=>fade.stop();
  },[]);
  return <Animated.View pointerEvents="none" style={{...style,opacity}}/>;
}

// Keep decoded poster views mounted across focus changes. A new item, source
// version or geometry still invalidates the image.
// All clients use the same Jellyfin/Emby query and convert server rows to the
// music grid model here. Hosts supply the authenticated user and artwork handle.
function musicQuery(page,service){
  const {section,id,kind,entity}=page;
  const parent='ParentId='+section+'&Recursive=true';
  const albums='&IncludeItemTypes=MusicAlbum&EnableUserData=false';
  const routes={
    artists:'artists~ParentId='+section+'&SortBy=SortName',
    albums:'items~'+parent+albums+'&SortBy=SortName',
    byArtist:'items~'+parent+albums+'&SortBy=AlbumArtist,SortName',
    recent:'items~'+parent+albums+'&SortBy=DateCreated&SortOrder=Descending',
    tracks:'items~'+parent+'&IncludeItemTypes=Audio&SortBy=SortName',
    folders:'items~ParentId='+(id==='0'?section:id)+'&SortBy=SortName',
    playlists:'items~Recursive=true&IncludeItemTypes=Playlist&SortBy=SortName'+(service==='Jellyfin'?'&MediaTypes=Audio':''),
    playlist:'playlist~MediaTypes=Audio',
    // BoxSet-only searches ignore ParentId. Ask the music library to group
    // its own albums and retain only collection rows from the result.
    collections:'items~'+parent+albums+'&GroupItemsIntoCollections=true&SortBy=SortName',
    collection:'items~ParentId='+id+'&IncludeItemTypes=Audio,MusicArtist,MusicAlbum',
    children:entity?.type==='artist'?'items~'+parent+albums+'&AlbumArtistIds='+id+'&SortBy=ProductionYear,SortName&SortOrder=Descending':
      'items~'+parent+'&AlbumIds='+id+'&IncludeItemTypes=Audio&SortBy=ParentIndexNumber,IndexNumber,SortName'
  };
  return routes[kind];
}
function musicRow(raw){
  const v=JSON.parse(raw);
  if(v.id)return v;
  const type=({MusicArtist:'artist',MusicAlbum:'album',Audio:'track',Folder:'folder',Playlist:'playlist',BoxSet:'collection'})[v.Type];
  if(!type||!v.Name||!/^[a-zA-Z0-9_-]+$/.test(v.Id||''))return null;
  return {id:v.Id,type,title:v.Name,year:v.ProductionYear,duration:Math.round((v.RunTimeTicks||0)/10000),
    artist:v.AlbumArtist||v.Artists?.join(', ')||'',summary:v.Overview?.slice(0,500),art:v.musicArt};
}
const musicArt=row=>row.art??-Number(row.id);

function sameArt(a,b) {
  const {style:left,...p}=a,{style:right,...q}=b;
  return Object.keys(p).length===Object.keys(q).length&&Object.keys(p).every(k=>p[k]===q[k])&&
    Object.keys(left).length===Object.keys(right).length&&Object.keys(left).every(k=>left[k]===right[k]);
}
function LibrarySpinner() {
  const [visible,setVisible]=useState(false);
  React.useEffect(()=>{
    const timer=setTimeout(()=>setVisible(true),200);
    return ()=>clearTimeout(timer);
  },[]);
  return <View testID="library-wait" style={{position:'absolute',left:0,right:0,top:0,bottom:0,
      alignItems:'center',justifyContent:'center'}}>
    {visible&&<View testID="library-spinner" style={{padding:12,borderRadius:48,backgroundColor:'#101114dc'}}>
      <ActivityIndicator accessibilityLabel="Loading library" size="large" color="#fff"/>
    </View>}
  </View>;
}

// The remote changes focus independently of the poster data. Keep the remaining
// cells intact, including their native bitmap views, when only focus changes.
const GridTile=React.memo(function GridTile({paint}){
  return paint();
},(a,b)=>a.item===b.item&&a.focused===b.focused&&a.prefs===b.prefs&&
  a.w===b.w&&a.h===b.h&&a.scale===b.scale&&a.gap===b.gap);

function SeerrArt({item,style,logo,fallback}){
  if(logo)return fallback||null;
  if(!/^\/[A-Za-z0-9_-]+\.(jpg|png)$/.test(item?.poster||''))return null;
  return <Image style={style} resizeMode="cover" source={{uri:'https://image.tmdb.org/t/p/w342'+item.poster}}/>;
}
function providerIds(ids){
  if(!Array.isArray(ids))return ids;
  return Object.fromEntries(ids.flatMap(g=>{
    const match=/^(imdb|tmdb|tvdb):\/\/((?:tt)?[0-9]+)$/.exec(g?.id);
    return match?[[match[1],match[2]]]:[];
  }));
}
function EditorTitle({title,width,scale,color,active}){
  const [length,setLength]=useState(0);
  const offset=useRef(new Animated.Value(0)).current;
  useLayoutEffect(()=>{
    offset.setValue(0);
    const distance=length-width;
    if(!active||distance<=1)return;
    const move=value=>Animated.timing(offset,{toValue:value,duration:Math.max(900,32*distance/scale),useNativeDriver:!web});
    const animation=Animated.loop(Animated.sequence([Animated.delay(650),move(-distance),Animated.delay(1100),move(0)]));
    animation.start();
    return ()=>animation.stop();
  },[active,length,width,scale,title]);
  return <View style={{position:'absolute',left:12*scale,top:10*scale,width,overflow:'hidden',flexDirection:'row'}}>
    <View style={{width:Math.max(width,title.length*22*scale),alignItems:'flex-start'}}>
    <Animated.Text numberOfLines={1} onLayout={e=>setLength(e.nativeEvent.layout.width)}
      style={{flexShrink:0,fontWeight:'600',fontSize:15*scale,color,transform:[{translateX:offset}]}}>{title}</Animated.Text>
    </View>
  </View>;
}
export default function Home(props){
  return props.profileRequest?<LocalProfiles screen={ProfileHome} {...props}/>:<ProfileHome {...props}/>;
}
function ProfileHome(props){
  const [explore,setExplore]=useState(null);
  const {dispatch}=props;
  const [more,setMore]=useState(null);
  const previous=useRef(null);
  const owner=JSON.stringify([props.model.layoutScope,props.model.homeProfile,props.model.layout?.homeSources]);
  const model=useMemo(()=>combinedHome(props.model,previous.current?.owner===owner?previous.current.model:null),[props.model,owner]);
  useLayoutEffect(()=>{
    previous.current=model.serverGroups?{owner,model}:null;
    if(!model.serverGroups||more&&more.owner!==owner)setMore(null);
  },[model,owner]);
  const full=more?.owner===owner&&model.rows.find(r=>r.title===more.title);
  if(full)return <HomeScreen {...props} key={more.title} restoreExplore={restoreExplore} showExplore={rows=>{setMore(null);setExplore({owner:model.layoutScope,scope:model.scope,rows});}}
    model={{...model,view:'libraries',scope:'more:'+full.title,shelfTitle:full.title,combinedGrid:true,
      rows:[{title:full.title,items:full.allItems||full.items}]}}
    dispatch={(action,...args)=>{
      if(action==='back'||action==='home')return setMore(null);
      return dispatch(action,...args);
    }}/>;
  function homeAction(action,...args){
    if(action.startsWith('combinedMore:')){
      const row=model.rows.find(r=>r.items.some(item=>item.action===action));
      if(row)return setMore({title:row.title,owner});
      return;
    }
    return dispatch(action,...args);
  }
  const active=explore&&explore.owner===model.layoutScope&&explore.scope===model.scope;
  function restoreExplore(saved){
    setExplore({...saved,owner:model.layoutScope,scope:model.scope,restored:true});
  }
  if(!active)return <HomeScreen {...props} dispatch={homeAction} model={model} restoreExplore={restoreExplore} showExplore={rows=>setExplore({owner:model.layoutScope,scope:model.scope,rows})}/>;
  return <HomeScreen {...props} key="seerr" gridImage={null} warmPoster={null} Art={SeerrArt}
    restoreState={explore.restored?explore:null}
    model={{...model,scope:'seerr',view:'explore',rows:explore.rows,query:null,full:null,
      searchTerm:null,seasons:null,seriesId:null,children:false,libraryIndex:null,shelfTitle:null}}
    dispatch={(action,...args)=>{
      if(action==='back'||action==='home'){
        if(explore.restored&&model.view!=='home')return dispatch('home');
        return setExplore(null);
      }
      // Keep the Explore screen mounted until the server replaces its model.
      if(/^(library:|search$|term:|guide$)/.test(action)&&!props.memory.current.has('seerrTarget'))setExplore(null);
      return dispatch(action,...args);
    }}/>;
}
function HomeScreen({showExplore,restoreState,restoreExplore,gridImage,warmPoster,mobile=false,libraryLoading=false,model:source,Art:Artwork,dispatch,input,memory,TVEventControl}) {
  const Art=useMemo(()=>web||Platform.OS==='ios'?React.memo(Artwork,sameArt):Artwork,[Artwork]);
  const windowSize=useWindowDimensions();
  const [bounds,setBounds]=useState(null);
  const {width,height}=mobile&&bounds?bounds:windowSize;
  const tvLayout=web&&source.preferences?.forceTv===true;
  const narrow=!tvLayout&&width/height<1.16;
  const W=mobile?Math.max(390,width):narrow?470:web&&!tvLayout?Math.max(960,520*width/Math.max(1,height)):960;
  const scale=mobile?width/W:Math.min(width/W,height/(narrow?660:520));
  const H=mobile?height/scale:Math.min(height/scale,narrow?930:720);

  const layoutKey='homeLayout:'+(source.localId?source.localId+':':'')+(source.homeProfile||source.layoutScope||JSON.stringify([source.name,source.profileName,source.libraries]));
  const layout=memory.current.get(layoutKey)||source.layout||{};
  const artKeys=['heroArt','logos','seasonPosters','spoilers'];
  const [artVersion,refreshArt]=useState(0);
  const previous=useMemo(()=>source.previousDevice?previousDevice(source.previousDevice,Platform.OS):null,[]);
  const [globalPrefs,setPreferences]=useState(()=>preferencesFor(memory.current.get('preferences')||{...previous,...source.preferences},Platform.OS,mobile));
  React.useEffect(()=>{
    if(previous&&!memory.current.has('preferences')){
      const merged={...previous,...source.preferences};
      memory.current.set('preferences',merged);
      dispatch('preferences:'+JSON.stringify(merged));
    }
  },[]);
  const preferences=useMemo(()=>({...globalPrefs,...Object.fromEntries(artKeys.flatMap((key,i)=>
    ['on','off'].includes(layout.artwork?.[i])?[[key,layout.artwork[i]==='on']]:[]))}),[globalPrefs,layoutKey,layout.artwork,artVersion]);
  const palette=themePalette(preferences);
  const {surface:tile='#1d1d1e',text:white='#ffffff',textMuted:muted='#bcbcbc'}=palette||{};
  useLayoutEffect(()=>{
    captureErrors(preferences.reportCrashes===true,web?'web':Platform.OS==='ios'?(mobile?'iOS':'tvOS'):(mobile?'Android':'Android TV'),source.appVersion);
  },[preferences.reportCrashes,mobile,source.appVersion]);
  const pinned=preferences.pinned&&!narrow;
  const showLabels=preferences.labels&&!narrow;
  const m=narrow?58:pinned?210:showLabels?164:88,span=W-m-22;
  const backdrop={Custom:/^#[0-9a-f]{6}$/i.test(preferences.customBackground)?preferences.customBackground:ink,OLED:ink,Forest:'#0b2119',Plum:'#241328',Slate:'#1e2531',Charcoal:'#1a1a1c',Midnight:'#091628'}[preferences.theme]||ink;
  function savePreferences(next) {
    if(source.providerTools) {
      if(artKeys.some(key=>next[key]!==preferences[key])) {
        patchLayout({artwork:artKeys.map(key=>next[key]?'on':'off')});
        refreshArt(v=>v+1);
      }
      next={...next,...Object.fromEntries(artKeys.map(k=>[k,globalPrefs[k]]))};
    }
    memory.current.set('preferences',next);
    setPreferences(next);
    dispatch('preferences:'+JSON.stringify(next));
  }
  const [panel,setPanel]=useState(()=>memory.current.get('reopen')||null),[choice,setChoice]=useState(0);
  const [related,setRelated]=useState(-1);
  const heading=source.shelfTitle||source.rows[0]?.title;
  const serverView=source.view==='collection'&&!source.query&&['Recommended','Collections'].includes(heading)?heading:null;
  const prefKey='view:'+layoutKey+':'+(source.searchTerm?'search:'+source.searchTerm:source.rows[0]?.title||source.scope);
  const [prefs,setPrefs]=useState(()=>memory.current.get(prefKey)||{filters:{},view:source.query?preferences.view:'Browse'});
  useLayoutEffect(()=>{
    if(!source.query||!source.providerTools||!['Recommended','Collections'].includes(prefs.view)) return;
    // Back from the server picks returns to Browse without reopening the same feed.
    const browse={...prefs,view:'Browse'};
    memory.current.set(prefKey,browse);
    setPrefs(browse);
    dispatch(prefs.view.toLowerCase());
  },[source.query,prefs.view]);
  const [rail,setRail]=useState(-1);
  const [expandedShelf,setExpandedShelf]=useState(null);
  const [epg,setEpg]=useState(null);
  const [,tickGuide]=useState(0);
  useLayoutEffect(()=>{
    if(!epg)return;
    const timer=setInterval(()=>tickGuide(n=>n+1),30000);
    return ()=>clearInterval(timer);
  },[!!epg]);
  const watchKey='watched:'+layoutKey;
  const dirtyHome='refreshWatched:'+layoutKey;
  useLayoutEffect(()=>{memory.current.set('activeWatchedKey',dirtyHome);},[memory,dirtyHome]);
  // A parent page or a just-refetched hub can still contain the previous
  // server snapshot. Bridge that short window, scoped to this profile.
  const [changes,setChanges]=useState(()=>Object.fromEntries(
    Object.entries(memory.current.get(watchKey)||{}).filter(([,v])=>v.until>Date.now())));
  const homeRows=useMemo(()=>source.view==='home'&&source.optionalSections?.length
    ?[...source.rows,...source.optionalSections]:source.rows,[source.view,source.rows,source.optionalSections]);
  const updated=useMemo(()=>{
    if(!Object.keys(changes).length)return homeRows;
    return homeRows.map(group=>{
      const watching=source.view==='home'&&isWatchingRow(group.title);
      const items=group.items.flatMap(item=>{
        const change=changes[mediaKey(item)];
        if(!change)return [item];
        // An unwatched episode can still be the server's next episode.
        if(watching&&change.watched===true)return [];
        return [{...item,...change}];
      });
      return {...group,items};
    }).filter(group=>group.items.length);
  },[homeRows,source.view,changes]);
  const [order,setOrder]=useState(()=>layout.order||[]);
  const [sections,setSections]=useState(()=>layout.hidden||[]);
  useLayoutEffect(()=>{
    setOrder(layout.order||[]);
    setSections(layout.hidden||[]);
  },[layoutKey]);
  // Combined shelves stay merged until their individual sources are enabled.
  const excludedSections=useMemo(()=>[...sections,...(source.optionalSections||[])
    .map(row=>row.title).filter(title=>!order.includes(title))],[sections,order,source.optionalSections]);
  const filter=Object.keys(prefs.filters).length;
  const [tool,setTool]=useState(source.query&&!source.rows.length?1:-1);
  useLayoutEffect(()=>{
    const pending=memory.current.get('roomIntent');
    if(pending&&(pending.scope!==layoutKey||pending.until<Date.now()))memory.current.delete('roomIntent');
  },[layoutKey]);
  const hiddenKey='hidden:'+layoutKey+':'+JSON.stringify(source.libraries);
  const [hidden,setHidden]=useState(()=>memory.current.get(hiddenKey)||source.hidden||[]);
  useLayoutEffect(()=>setHidden(memory.current.get(hiddenKey)||source.hidden||[]),[hiddenKey]);
  const [guide,setGuide]=useState(null);
  const [picker,setPicker]=useState(null),[option,setOption]=useState(0);
  const [manualAudio,setAudio]=useState(null),[manualSubs,setSubs]=useState(null);
  const childRow=source.children&&(updated.length===1||source.seasons?.length)&&updated[0]?.items;
  const seasons=source.seasons||[],season=source.seasonIndex||0;
  const integrated=seasons.length>0;
  // Reveal desktop navigation without moving the episode layout or stealing focus.
  useLayoutEffect(()=>{
    if(!web||!integrated) return;
    let timer;
    function reveal() {
      document.body.dataset.seasonPointer='1';
      clearTimeout(timer);
      timer=setTimeout(()=>{delete document.body.dataset.seasonPointer;},1800);
    }
    window.addEventListener('pointermove',reveal);
    return ()=>{
      clearTimeout(timer);
      delete document.body.dataset.seasonPointer;
      window.removeEventListener('pointermove',reveal);
    };
  },[integrated]);
  const overview=preferences.showStart==='Show Overview';
  const seasonKey='seasonFocus:'+layoutKey+':'+source.seriesTitle;
  const [tabFocus,focusSeason]=useState(()=>integrated&&(overview||!childRow?.length||memory.current.get(seasonKey)===season)?season:-1);
  useLayoutEffect(()=>{
    if(!integrated)return;
    memory.current.delete(seasonKey);
    if(tabFocus<0||tabFocus===season||panel||picker)return;
    const timer=setTimeout(()=>{
      memory.current.set(seasonKey,tabFocus);
      dispatch('season:'+tabFocus);
    },350);
    return ()=>clearTimeout(timer);
  },[seasonKey,season,tabFocus,integrated,panel,picker]);
  const episodeRow=integrated||!source.searchTerm&&!!childRow?.length&&childRow.every(v=>v.kind==='episode');
  const seasonRow=!source.searchTerm&&!!childRow?.length&&childRow.every(v=>v.kind==='season');
  const grid=!episodeRow&&!seasonRow&&['collection','search','libraries'].includes(source.view);
  const density=web&&source.view==='home'&&preferences.homeDensity||preferences.density;
  const listMode=grid&&preferences.layout==='List';
  const columns=episodeRow?(narrow?2:Math.max(3,Math.floor(span/250))):listMode?1:narrow?[2,3,4,5][density-1]:Math.floor((W-m-22)/850*[6,7,8,9][density-1]);
  const gap={Compact:9,Normal:narrow?11:16,Wide:21}[preferences.spacing];
  const card=Math.floor((span-(columns-1)*gap-(grid?58:57))/columns);
  const thumb=Math.round(card*(episodeRow?9/16:1.4));
  const top=grid?68:narrow?275:integrated?Math.max(210,Math.round(H*.398)):Math.round(H*.485);
  const posterHeight=!grid&&preferences.fullCards?Math.min(thumb,Math.max(88,H-top-85)):thumb;
  const stride=integrated?posterHeight+76:listMode?88:posterHeight+(grid?60:108);
  const visible=Math.max(1,Math.floor((H-top+10)/stride));
  const libraries=source.libraries||[];
  const libraryRank=title=>{
    const at=(memory.current.get(layoutKey)||layout).libraryOrder?.indexOf(title)??-1;
    return at<0?libraries.length:at;
  };
  const musicSection=i=>source.musicSections?.includes(source.sectionKeys?.[i]);
  const shortcuts=libraries.map((title,i)=>({title,action:'library:'+i})).filter((_,i)=>!hidden.includes(i)).sort((a,b)=>libraryRank(a.title)-libraryRank(b.title));
  const tr=translator(preferences.appLocale);
  const profile=source.profileName||source.name||'Profile';
  // Desktop also uses the server picker to add a second account.
  const showServerPicker=web||(source.serverLabels?.length??source.serverCount??0)>1;
  const presenceKey='seerr:'+layoutKey;
  const [presence,setPresence]=useState(null);
  React.useEffect(()=>{
    if(!source.servicesAvailable||memory.current.has(presenceKey)||source.view==='explore')return;
    const timer=setTimeout(()=>{if(!serviceRequest.current)dispatch('service:presence:presence');},100);
    return ()=>clearTimeout(timer);
  },[presenceKey,source.servicesAvailable]);
  React.useEffect(()=>{
    const view=source.serviceView;
    if(!view||(!view.states&&view.hasSeerr==null))return;
    const connected=view.hasSeerr??(view.states.seerr==='connected');
    memory.current.set(presenceKey,connected);
    setPresence({key:presenceKey,connected});
  },[source.serviceView]);
  const hasSeerr=presence?.key===presenceKey?presence.connected:memory.current.get(presenceKey);
  const groups=source.serverGroups;
  const serverNav=groups?.map((g,i)=>({
    title:g.title,
    provider:g.provider,action:'serverGroup:'+i
  }));
  const nav=[{title:profile,action:'account'},...((hasSeerr||source.name==='Plex')&&preferences.explore?['Explore','Search','Home']:['Search','Home']).map(title=>({title:tr(title),action:title.toLowerCase()})),...(serverNav||(preferences.groupServers&&libraries.length?[
    {title:source.name+' Libraries',action:'libraryGroup'},
    ...(showServerPicker?[{title:tr('Manage Servers'),action:'libraryServer'}]:[])
  ]:shortcuts))];
  const homeIndex=nav.findIndex(v=>v.action==='home');
  if(!groups&&(source.name==='Plex'||source.hasLiveTV)) nav.push({title:tr('Live TV'),action:'guide'});
  if(!groups&&libraries.length) nav.push({title:tr('Edit Libraries'),action:'edit'});
  const rows=useMemo(()=>grid?gridRows(source.combinedGrid?updated:arrange(updated,prefs),columns,0,0):
    source.view!=='home'?updated:updated.filter(r=>!excludedSections.includes(r.title))
      .sort((a,b)=>rank(a.title)-rank(b.title)),[updated,source.view,grid,prefs,columns,excludedSections,order]);
  const letters=grid&&source.view!=='libraries'?alphabet:[];
  useLayoutEffect(()=>{if(grid&&!rows.length&&tool<0&&!panel) setTool(1);},[grid,rows.length,panel]);
  const targets=useMemo(()=>grid?letterIndex(rows):[],[rows,grid]);
  // Recommended and Collections can arrive as a separate shelf without a section ID.
  const sectionKey='activeSection:'+layoutKey;
  const libraryIndex=source.libraryIndex??(serverView?memory.current.get(sectionKey):undefined);
  useLayoutEffect(()=>{
    if(source.view==='home')memory.current.delete(sectionKey);
    else if(source.libraryIndex>=0)memory.current.set(sectionKey,source.libraryIndex);
  },[sectionKey,source.view,source.libraryIndex]);
  const seerrBadge=hasSeerr&&(source.view!=='explore'||source.scope==='seerr');
  const model={...source,seerrBadge,libraryIndex,nav,rows,grid,scope:layoutKey+":"+(source.view==="home"?"home":source.scope)};
  const [musicTab,setMusicTab]=useState(null);
  const musicRail=!!picker?.music&&!mobile;
  const currentTab=musicRail?nav.findIndex(n=>n.action==='library:'+source.sectionKeys.indexOf(picker.music.section)):activeTab({...model,guideOpen:!!epg});
  const entryTab=currentTab<0?homeIndex:currentTab;
  const [savedCursor,setCursor]=useState(()=>{
    const saved=restoreState?.cursor||memory.current.get(model.scope);
    if(!saved&&!overview&&episodeRow&&childRow?.length) {
      const next=childRow.findIndex(v=>!v.watched||v.resumable||v.resume>0);
      return restore(model,{indices:[Math.max(0,next)]});
    }
    return {...saved,...restore(model,saved)};
  });
  const cursor={...savedCursor,...restore(model,savedCursor)};
  const pos=useRef(cursor),lastWheel=useRef(0),infoScroll=useRef(null);
  useLayoutEffect(()=>{pos.current=cursor;});
  function commit(next) {
    if(web&&next.row<0&&tabFocus>=0) focusSeason(-1);
    if(source.view==='home') {
      const group=rows[next.row],item=group?.items[next.indices[next.row]];
      next={...next,homeFocus:item?.mediaId!=null?{title:group.title,id:item.mediaId}:null};
    }
    pos.current=next;
    const saved=memory.current;
    if(saved.size>80) {
      const old=[...saved.keys()].find(k=>!['started','preferences','pendingDirectory'].includes(k));
      if(old) saved.delete(old);
    }
    saved.set(model.scope,next);
    setCursor(next);
  }
  useLayoutEffect(()=>{memory.current.delete("reopen");},[]);
  const partial=item=>!!(item?.resumable||item?.resume>0);
  const restart=preferences.resumeBehavior==='Always Start from the Beginning'||(prefs.sort==='Random'&&preferences.shuffleBeginning);
  function startMode(item,start) {
    if(preferences.externalPlayer!=='Felzy'&&['movie','episode'].includes(item.kind)&&
       /^item:[a-zA-Z0-9_-]+$/.test(item.action)&&!memory.current.get('roomIntent')){
      const external=item.action.replace('item:',Platform.OS==='android'&&restart?'externalStart:':'external:');
      return choose('Open in another player?',[preferences.externalPlayer,'Play in Felzy','Cancel'],0,i=>{
        if(i===0)return dispatch(external);
        if(i===1)start(partial(item)&&!restart?'resume':'play');
      },{rule:Platform.OS==='ios'?'Requires an existing download.':Platform.OS==='android'?undefined:'Plays the original file. Felzy cannot track progress.'});
    }
    if(source.view==='home'&&item.mediaId!=null){
      const here=pos.current;
      const row=rows[here.row]?.items.includes(item)?here.row:rows.findIndex(r=>r.items.some(v=>v.mediaId===item.mediaId));
      if(row>=0){
        const indices=here.indices.slice();
        indices[row]=rows[row].items.findIndex(v=>v.mediaId===item.mediaId);
        commit({...here,row,indices});
      }
    }
    const begin=mode=>{
      const saved=memory.current.get(watchKey);
      if(saved)delete saved[mediaKey(item)];
      start(mode);
    };
    if(!partial(item)||restart)return begin('play');
    if(preferences.resumeBehavior!=='Prompt')return begin('resume');
    choose('Playback',[item.resume>0?'Resume from '+elapsedTime(item.resume):'Resume from Current Position','Play from Beginning'],
      0,i=>begin(i===0?'resume':'play'));
  }
  // -1 resolves against the actual playback version. Zero explicitly disables subtitles.
  const trackChoice=(tracks,pref)=>preferences.followServer||pref==='Server Selected'?-1:trackIndex(tracks||[],pref);
  function activate(item) {
    if(item.copies)return choose('Choose a server',item.copies.map(v=>v.sourceLabel),0,i=>activate(item.copies[i]));
    if(item.remoteHome)return dispatch(item.action);
    if(item.seerr)return requestTitle(item.seerr,()=>setPicker(null));
    if(item.art==null||item.action?.startsWith('discover:')) return dispatch(item.action);
    if(item.kind==='collection'||(item.kind==='show'&&source.providerTools)) return dispatch(item.action.replace('item:','play:'));
    const resume=(item.resumable||item.resume)&&preferences.continueAction==='Play';
    if(resume||(item.kind==='episode'&&preferences.episodeAction==='Play')) {
      const a=trackChoice(item.audioTracks,preferences.audio),s=trackChoice(item.subtitleTracks,preferences.subtitle);
      return startMode(item,mode=>dispatch(item.action.replace('item:',(a!==-1||s!==-1?[mode,a,s].join(':'):mode)+':'),item));
    }
    showDetails(item);
  }
  const [detailTab,setDetailTab]=useState(null);
  const [quick,setQuick]=useState(null);
  const subject=quick||panel;
  // Keep index-based detail actions attached to their original server page
  // until the user has returned to the shelves.
  useLayoutEffect(()=>{
    if(source.view!=='home'||panel||quick||picker||!memory.current.get(dirtyHome))return;
    const timer=setTimeout(()=>{
      if(memory.current.delete(dirtyHome))dispatch('syncWatched');
    },300);
    return ()=>clearTimeout(timer);
  },[source.view,dirtyHome,panel,quick,picker,changes]);
  const contextItem=useRef(null);
  function showDetails(item) {
    setDetailTab(null);
    setRelated(-1);
    setAudio(null);setSubs(null);setPanel(item);
    if(source.name==='Plex') dispatch(item.action.replace('item:','extras:'));
    else if(source.lazyMetadata||['Jellyfin','Emby'].includes(source.name)) dispatch(item.action.replace('item:','metadata:'));
    setChoice(0);
  }
  const folder=subject?.kind==='show'||subject?.kind==='season';
  const [button,setButton]=useState(0);
  function choose(title,items,index,apply,props={}) {
    setButton(0);
    setOption(index);
    setPicker({title,items,apply,...props});
  }
  function information(title,lines,props={}) {
    choose(title,lines,0,()=>{},{...props,readOnly:true});
  }
  function pick(i) {
    if(picker.editor) return picker.apply(i,button);
    setPicker(null);
    picker.apply(i);
  }
  function play(mode,version) {
    const audio=audioChoice,subs=subtitleChoice;
    if(preferences.remember) memory.current.set(trackKey,{audio,subs});
    if(preferences.remember&&preferences.trackScope==='On Device') {
      const next={...storedTracks,[trackId]:{audio,subs}};
      savePreferences({...preferences,trackChanges:JSON.stringify(Object.fromEntries(Object.entries(next).slice(-30)))});
    }
    const prefix=version?[mode,-1,subs===0?0:-1,encodeURIComponent(version)].join(':'):audio!==-1||subs!==-1?[mode,audio,subs].join(':'):mode;
    dispatch(subject.action.replace('item:',prefix+':'),subject);
  }
  const actions=subject?[
    folder?[subject.kind==='show'?'Seasons':'Episodes',()=>play('play')]:
      [partial(subject)&&!restart?'Resume':'Play',()=>startMode(subject,play)]
  ]:[];
  const record=subject?(source.full?.art===subject.art?source.full:
    source.rows.flatMap(g=>g.items).find(i=>i.art===subject.art)||subject):null;
  const versions=record?.versions||[];
  if(!folder&&versions.length>1) actions.push(['Version',()=>{
    const best=versions.reduce((a,v,i)=>{
      const b=versions[a];
      return v.pixels>b.pixels||v.pixels===b.pixels&&v.bitrate>b.bitrate?i:a;
    },0);
    choose('Play Version',versions.map((v,i)=>[v.name||'Version '+(i+1),v.size,v.codec,v.range,
      v.bitrate>0&&(v.bitrate/1000).toFixed(1)+' Mbps'].filter(Boolean).join(' · ')),
      preferences.versionChoice==='Highest Bitrate'?best:0,i=>startMode(subject,mode=>play(mode,versions[i].id)));
  }]);
  const primary=actions.length;
  const sounds=record?.audioTracks||[],captions=record?.subtitleTracks||[];
  const trackKey='tracks:'+layoutKey+':'+subject?.title+':'+subject?.year+':'+JSON.stringify([sounds,captions]);
  const trackId=Array.from(trackKey).reduce((h,c)=>Math.imul(h^c.charCodeAt(0),16777619)>>>0,2166136261).toString(36);
  const storedTracks=useMemo(()=>{
    try {return JSON.parse(preferences.trackChanges)||{};} catch {return {};}
  },[preferences.trackChanges]);
  const savedTracks=!preferences.followServer&&preferences.remember?(preferences.trackScope==='On Device'?storedTracks[trackId]:memory.current.get(trackKey)):null;
  const audioChoice=manualAudio??savedTracks?.audio??trackChoice(sounds,preferences.audio);
  const subtitleChoice=manualSubs??savedTracks?.subs??trackChoice(captions,preferences.subtitle);
  const audio=audioChoice<0?(record?.serverAudio||0):audioChoice;
  const subs=subtitleChoice<0?(record?.serverSubtitle||0):subtitleChoice;
  if(record&&!folder&&(mobile||!narrow)) {
    if(sounds.length) actions.push(['Audio',()=>choose('Audio',['Automatic',...sounds],audio,setAudio)]);
    if(captions.length||record.serverSidecar) actions.push(['Subtitles',()=>choose('Subtitles',
      ['Off',...captions,...(record.serverSidecar?[record.serverSidecar]:[])],
      subtitleChoice<0&&record.serverSidecar?captions.length+1:subs,i=>setSubs(i>captions.length?-1:i))]);
  }
  function localCopies() {
    const {entries,busy,status}=source.localCopies;
    const rows=entries.map(({title,key})=>[title,()=>choose(title,['Play','Delete Download'],0,i=>{
      if(!i)return dispatch('local:play:'+key);
      choose('Delete Download?',['Cancel','Delete'],0,n=>{if(n)dispatch('local:delete:'+key);});
    })]);
    if(busy&&status)rows.unshift(['Cancel Download',()=>dispatch('local:cancel')]);
    if(!rows.length) return information('Downloads',[status||'No Downloads'],{anchor:'profile',back:()=>run('account')});
    choose('Downloads',rows.map(r=>r[0]),0,i=>rows[i][1](),{anchor:'profile',transferPending:busy,back:()=>run('account')});
  }
  useLayoutEffect(()=>{
    if(mobile&&picker?.transferPending&&source.localCopies?.busy===false)localCopies();
  },[mobile,picker?.transferPending,source.localCopies?.busy]);
  const trackLabels={Audio:sounds[audio-1]||sounds[0],Subtitles:(subtitleChoice<0&&record?.serverSidecar)||captions[subs-1]||'Off'};
  const detailStart=actions.length;
  if(record&&(mobile||!narrow)) {
    actions.push(['Info',()=>{
      const meta=[record.kind==='episode'&&record.caption,record.year,record.certificate,
        record.runtime>0&&elapsedTime(record.runtime),record.edition,...(record.genres||[])].filter(Boolean).join(' · ');
      const fields=[['Video',videoLabel(record)],['Audio',!sounds.length&&audioLabel(record)],
        ['File size',record.bytes>0&&(record.bytes/1073741824).toFixed(2)+' GiB'],
        ['Remaining',record.runtime>0&&record.progress>0&&record.progress<100&&remaining(record).replace(' left','')]]
        .filter(([,v])=>v);
      information('Media Information',[],{media:{title:record.title,meta:meta||record.detail,fields,sounds,captions}});
    }]);
  }
  if(source.localCopies&&['movie','episode'].includes(subject?.kind)&&(mobile||!narrow))
    actions.push(['Download',()=>source.localCopies.busy?localCopies():
      choose('Download Original to This Device?',['Cancel','Download'],0,i=>{
        if(i)dispatch('local:save:'+subject.action.slice(5));
      })]);
  if(subject?.kind==='show'&&(source.localCopies||(web&&source.nativePlayer)))actions.push(['Download',()=>
    choose('Download all episodes'+(preferences.includeSpecials?' including specials':' without specials')+'?',['Cancel','Download Show'],0,i=>{
      if(!i)return;
      if(source.localCopies)return source.localCopies.busy?localCopies():dispatch('local:save:'+subject.action.slice(5));
      download(subject.art,true);
    })]);
  if(subject&&!folder&&source.nativePlayer) actions.push(['Download',()=>download(subject.art)]);
  if(subject&&(mobile||!narrow)&&subject.action?.startsWith('item:')&&subject.kind!=='collection') {
    const watched=changes[mediaKey(subject)]?.watched??subject.watched;
    const change=op=>directory('media:'+op+':'+subject.action.slice(5));
    const mark=seen=>choose(seen?'Mark as Watched?':'Mark as Unwatched?',
      ['Confirm','Cancel'],0,i=>{if(i===0)change(seen?'seen':'unseen');});
    if(!folder)actions.push([watched?'Unwatched':'Watched',()=>mark(!watched)]);
    actions.push([listed('watchlist')?'Remove':'Watchlist',()=>toggleList('watchlist')]);
    actions.push(['Options',()=>{
      const cast=[...new Set([...values(record,'directors'),...values(record,'actors'),...values(subject,'directors'),...values(subject,'actors')])];
      const menu=[[listed('stars')?'Remove from Favorites':'Add to Favorites',()=>toggleList('stars')]];
      if(source.name==='Plex'&&['episode','movie'].includes(subject.kind)&&/^item:[0-9]+$/.test(subject.action)){
        const lang=searchLanguage(preferences.subtitleSearch);
        menu.push(['Search Subtitles · '+preferences.subtitleSearch,()=>directory('subfind:'+lang+':'+subject.action.slice(5))]);
      }
      if(subject.kind==='episode'&&/^item:[a-zA-Z0-9_-]+$/.test(subject.action)) {
        const parent=kind=>dispatch(subject.action.replace('item:',kind+':'));
        menu.push(['Go to Show',()=>parent('goShow')],['Go to Season',()=>parent('goSeason')]);
      }
      if(!quick&&source.name==='Plex') menu.push(['Rate Title',()=>choose('Your Rating',Array.from({length:10},(_,n)=>(n+1)+' / 10'),
        Math.max(0,(changes[mediaKey(subject)]?.rating||record.facets?.userRating||1)-1),i=>change(i+1))]);
      if(source.providerTools) {
        if(source.name==='Plex') {
          if(['movie','show'].includes(subject.kind)) menu.push(['Plex Watchlist',()=>choose('Plex Watchlist',['Cancel','Add to Watchlist','Remove from Watchlist'],0,i=>{if(i)change(i===1?'watch':'unwatch');})]);
        } else {
          menu.push([source.name+' Favorites',()=>choose('Favorites',['Cancel','Add to Favorites','Remove from Favorites'],0,i=>{if(i)change(i===1?'star':'unstar');})]);
          if(!quick) menu.push(['Rate Title',()=>choose('Your Rating',['Cancel','Like','Dislike','Clear Rating'],0,i=>{if(i) change(['','like','dislike','clear'][i]);})]);
        }
        if(episodeRow) {
          const episodes=source.rows.find(g=>g.items.some(v=>v.action===subject.action))?.items.filter(v=>v.kind==='episode')||[];
          const at=episodes.findIndex(v=>v.action===subject.action);
          if(at>0) menu.push(['Previous Episode',()=>showDetails(episodes[at-1])]);
          if(at>=0&&episodes[at+1]) menu.push(['Next Episode',()=>showDetails(episodes[at+1])]);
        }
      }
      if(source.canCast&&['movie','episode'].includes(subject.kind))menu.push(['Cast to Device',()=>dispatch(subject.action.replace('item:','cast:'))]);
      if(!folder&&(!web||source.nativePlayer)) menu.push(['Watch Together',()=>run('room')]);
      if(!folder&&partial(subject)){
        if(!restart)menu.unshift(['Play from Beginning',()=>play('play')]);
        menu.unshift(['Mark as Watched',()=>mark(true)],['Mark as Unwatched',()=>mark(false)]);
      }
      if(cast.length) menu.push(['Cast & Crew',()=>choose('Cast & Crew',cast,0,i=>dispatch('term:'+cast[i]))]);
      if(quick){
        const shortcut=(key,label)=>{const action=actions.find(([name])=>name===key);return action&&[label||key,action[1]];};
        menu.unshift(...[shortcut('Resume'),shortcut('Play'),shortcut('Seasons'),shortcut('Episodes'),
          ...(!partial(subject)?[shortcut('Watched','Mark as Watched'),shortcut('Unwatched','Mark as Unwatched')]:[]),
          shortcut('Download'),shortcut('Info')].filter(Boolean));
      }
      choose('Options',menu.map(([label])=>label),0,i=>menu[i][1]());
    }]);
  }
  if(!mobile&&panel&&!['episode','movie'].includes(panel.kind)) actions.push(['Back',()=>setPanel(null)]);
  useLayoutEffect(()=>{
    if(quick&&contextItem.current===quick) {
      contextItem.current=null;
      actions.find(([title])=>title==='Options')?.[1]();
    }else if(quick&&!picker)setQuick(null);
  },[quick,picker]);
  const clock=t=>new Date(t*1000).toLocaleTimeString([], {hour:'numeric',minute:'2-digit',hour12:preferences.clockMode==='System'?undefined:preferences.clockMode==='12-hour'});
  const favorites=JSON.parse(preferences.favorites);
  useLayoutEffect(()=>{
    if(source.homeVisit&&source.homeGuide&&memory.current.get('openedGuide')!==source.homeGuide){
      memory.current.set('openedGuide',source.homeGuide);
      loadGuide();
    }
  },[source.homeVisit,source.homeGuide]);
  function leaveGuide(){
    setEpg(null);
    // A server-menu guide has no underlying library to return to.
    if(source.homeVisit&&source.homeGuide)dispatch('back');
  }
  function loadGuide(slot=0,channel=0,edit=null,only=epg?.only??preferences.favoritesOnly,showNow=false,selection=null) {
    setGuide({previous:source.guide,slot,channel,edit,only,showNow,selection,requested:Date.now()});
    information('Live TV',['Loading TV guide…']);
    dispatch('guide:'+slot);
  }
  useLayoutEffect(()=>{
    if(!guide||!source.guide||source.guide===guide.previous) return;
    setGuide(null);
    const channels=new Map();
    source.guide.forEach((item,index)=>{
      if(!item.start||!item.end) return;
      const channel=item.title.split(' · ')[0];
      if(!channels.has(channel)) channels.set(channel,[]);
      channels.get(channel).push({...item,index});
    });
    if(!channels.size) {
      // A new guide response replaces the provider's index-to-program mapping.
      setEpg(null);
      if(guide.selection)return information('Guide Results',['Unable to verify this airing.'],{back:guide.selection.back});
      if(!guide.edit)return choose('No listings available',['Refresh Guide','Scheduled'],0,i=>i?directory('recordings'):loadGuide(),source.homeGuide?{back:leaveGuide}:{});
      return information('Live TV',['No listings available'],{back:()=>guide.edit(preferences)});
    }
    if(guide.edit) {
      const names=[...channels.keys()];
      function editor(values,index) {
        const selected=JSON.parse(values.favorites);
        choose('Favorite channels',names.map(name=>(selected.includes(name)?'★  ':'☆  ')+name),index,i=>{
          const name=names[i];
          const next={...values,favorites:JSON.stringify(selected.includes(name)?selected.filter(v=>v!==name):[...selected,name])};
          if(next.favorites.length>1024) return choose('Favorites full',['Remove a channel first'],0,()=>editor(values,i));
          savePreferences(next);
          editor(next,i);
        },{anchor:'profile',back:()=>guide.edit(values)});
      }
      return editor(preferences,0);
    }
    const filtered=[...channels].filter(([name])=>favorites.includes(name));
    const only=guide.only&&filtered.length>0;
    const listings=only?filtered:[...channels];
    setPicker(null);
    const next={channels:listings,only,start:guide.slot,slot:guide.slot,requested:guide.requested,
      channel:Math.min(guide.channel,listings.length-1)};
    setEpg(next);
    if(guide.selection){
      const {item,back}=guide.selection;
      const matches=listings.flatMap(([,shows])=>shows).filter(v=>sameAiring(v,item));
      if(matches.length!==1||matches[0].end<=Date.now()/1000)return information('Guide Results',['This airing has changed. Search again.'],{back});
      return programOptions(matches[0],back,next);
    }
    if(guide.showNow)guideResults(null,next);
  },[guide,source.guide]);
  const now=Math.floor(Date.now()/1000);
  const time=Math.floor(now/1800)*1800+(epg?.slot||0)*1800;
  const currentProgram=epg?.channels[epg.channel][1].find(v=>v.start<=Math.max(time,now)&&v.end>Math.max(time,now));
  function moveGuide(delta) {
    const slot=Math.min(336,Math.max(0,epg.slot+delta));
    if(slot<epg.start||slot>epg.start+4) return loadGuide(slot,epg.channel);
    setEpg({...epg,slot});
  }
  function programOptions(program,back,grid=epg) {
    if(!program) return;
    const now=Date.now()/1000;
    const channel=grid.channels.findIndex(([,shows])=>shows.includes(program));
    const options=[];
    if(program.end>now) {
      if(program.recordSeries ?? (program.record&&program.episodic))options.unshift('Record Series');
      if(program.record)options.unshift('Record once');
    }
    if(program.watch&&program.start<=now&&program.end>now) options.unshift('Watch live');
    setOption(0);
    setPicker({back,title:[program.number,grid.channels[channel]?.[0]].filter(Boolean).join('  ')||'Live TV',
      items:options,readOnly:!options.length,program:{title:program.title.split(' · ').slice(1).join(' · ')||program.title,episode:episodeInfo(program),summary:program.summary,
        time:clock(program.start)+' – '+clock(program.end),live:program.start<=now&&program.end>now,
        progress:100*(now-program.start)/(program.end-program.start)},apply:n=>{
      if(program.end<=Date.now()/1000) return loadGuide();
      if(options[n]==='Watch live') {
        if(preferences.onlyDirect) return information('Live TV Requires Streaming',['Turn Off Only Direct Play in Quality & Codecs']);
        memory.current.set('guideReturn',{slot:0,channel:channel<0?grid.channel:channel});
        return dispatch('live:'+program.index);
      }
      const series=options[n]==='Record Series';
      if(series||options[n]==='Record once') choose(series?'Record this series using server defaults?':'Record this airing?',['Cancel','Confirm recording'],0,yes=>{
        if(yes&&program.end>Date.now()/1000) dispatch((series?'recordseries:':'record:')+program.index);
      });
    }});
  }
  useLayoutEffect(()=>{
    const saved=memory.current.get('guideReturn');
    if(saved) {
      memory.current.delete('guideReturn');
      loadGuide(saved.slot,saved.channel);
    }
  },[]);
  const guideTabs=['Guide',"What’s On",'Scheduled','Search Guide','Favorite Channels','Refresh Guide'];
  const guideIndices=[0,1,2,3,4,5];
  const guideSearch=useRef(null);
  const sameAiring=(a,b)=>a.start===b.start&&a.end===b.end&&a.title===b.title&&(!b.number||String(a.number)===String(b.number))&&
    (a.episode||'')===(b.episode||'');
  function guideResults(term,grid=epg) {
    const live=term==null,at=Date.now()/1000;
    const normalize=value=>value.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'');
    const words=normalize(term||'').split(/\s+/).filter(Boolean);
    if(!live&&!words.length)return information('Search Guide',['Enter a program or channel.']);
    const found=new Map();
    const add=v=>{
      if(!v.title||!Number.isFinite(v.start)||!(v.end>at&&v.end>v.start)||v.start>at+7*86400)return;
      if(live&&v.start>at)return;
      if(grid.only&&!favorites.includes(v.title.split(' · ')[0]))return;
      const text=normalize([v.number,v.title,episodeInfo(v),v.summary].join(' '));
      if(words.every(word=>text.includes(word)))found.set(JSON.stringify([v.title,v.number,v.start,v.end,v.episode]),v);
    };
    const finish=partial=>{
      guideSearch.current=null;
      const items=[...found.values()].sort((a,b)=>a.start-b.start);
      const heading=live?guideTabs[1]:partial?'Guide Results · Incomplete':'Guide Results';
      if(!items.length)return information(heading,[partial?'Some listings could not be loaded. Try again.':'No matching programs']);
      const labels=items.map(v=>[live?'':new Date(v.start*1000).toLocaleDateString([],{weekday:'short',day:'numeric',month:'short'}),
        clock(v.start),v.number,v.title,episodeInfo(v)].filter(Boolean).join('  '));
      const results=index=>choose(heading,labels,index,i=>{
        const item=items[i],back=()=>results(i);
        if(!item)return;
        if(live)return programOptions(item,back,grid);
        // The provider indexes only the displayed window. Resolve the exact airing again before acting.
        const slot=Math.min(336,Math.max(0,Math.floor(item.start/1800)-Math.floor(Date.now()/1800000)));
        loadGuide(slot,0,null,grid.only,false,{item,back});
      });
      results(0);
    };
    if(live){
      grid.channels.forEach(([,shows])=>shows.forEach(add));
      return finish(false);
    }
    const id=Date.now();
    let slot=0,partial=false;
    const next=()=>{
      if(slot>336)return finish(partial);
      const kind='guidefind:'+id+':'+slot;
      guideSearch.current={kind,receive:labels=>{
        if(labels[0]!=='guide'){
          if(partial)return finish(true);
          partial=true;
        }
        for(const raw of labels.slice(1)){
          try {add(JSON.parse(raw));}catch {partial=true;}
        }
        slot+=24;
        next();
      }};
      memory.current.set('pendingDirectory',kind);
      information('Search Guide',['Searching listings… '+(slot/24+1)+' / 15'],{back:()=>{guideSearch.current=null;setPicker(null);}});
      dispatch(kind);
    };
    next();
  }
  function guideAction(i) {
    setEpg(prev=>({...prev,tab:null}));
    if(i===0) return guideOptions();
    if(i===1) {
      if(epg.start!==0||Date.now()-epg.requested>=1800000)return loadGuide(0,epg.channel,null,epg.only,true);
      return guideResults(null);
    }
    if(i===2) return directory('recordings');
    if(i===3) {
      const draft={search:true,value:'',back:()=>editConfig(null)};
      draft.change=v=>{draft.value=v;};
      draft.save=()=>{editConfig(null);guideResults(draft.value);};
      return editConfig(draft);
    }
    if(i===4) return loadGuide(epg.slot,epg.channel,()=>loadGuide(epg.slot,epg.channel));
    loadGuide(epg.slot,epg.channel);
  }
  function guideOptions() {
    choose('TV guide',['Jump to now','Choose day','Refresh guide',mobile?'Close guide':'Back to sidebar',...(favorites.length?[epg.only?'All channels':'Favorites only']:[])],0,i=>{
      if(i===0) loadGuide();
      if(i===1) choose('Choose day',Array.from({length:8},(_,d)=>new Date((now+d*86400)*1000).toLocaleDateString([], {weekday:'long',month:'short',day:'numeric'})),0,d=>loadGuide(d*48,epg.channel));
      if(i===2) loadGuide(epg.slot,epg.channel);
      if(i===3) leaveGuide();
      if(i===4) loadGuide(epg.slot,0,null,!epg.only);
    });
  }
  function episodeInfo(v){
    const code=v.episodeNumber!=null&&v.episodic!==false&&v.episode?
        (v.seasonNumber!=null?'S'+v.seasonNumber:'')+'E'+v.episodeNumber:'';
    return [code,v.episode].filter(Boolean).join(' · ');
  }
  function guideScreen() {
    const rowHeight=54,compactGuide=mobile&&H<560,top=compactGuide?124:244;
    const visible=Math.max(2,Math.floor((H-top)/rowHeight));
    const start=windowStart(epg.channel,epg.channels.length,visible);
    const stackIcon=mobile&&W<560;
    const left=mobile?(stackIcon?105:190):narrow?(web?163:105):264,unit=(W-left-10)/(narrow?4:3.35);
    const right=mobile?12:narrow?(web?70:12):88;
    const name=epg.channels[epg.channel][0];
    const duration=v=>{
      const minutes=Math.ceil((v.end-v.start)/60);
      return minutes>=60?[Math.floor(minutes/60)+'h',minutes%60?minutes%60+'m':''].filter(Boolean).join(' '):minutes+'m';
    };
    const channelRow=([name,shows],index)=><View key={name} style={mobile?{height:rowHeight*scale}:frame(0,top+(index-start)*rowHeight,W,rowHeight-2)}>
        {press('Channel '+name,{...frame(right,0,left-right-8,rowHeight-3),borderRadius:8*scale,backgroundColor:index===epg.channel?white:"#000"},
          ()=>setEpg({...epg,channel:index}),<>
            {(mobile||!narrow)&&shows[0].station&&
              <View testID="guide-station-background" style={{...(stackIcon?frame((left-right-42)/2,2,34,29):frame(5,5,48,41)),backgroundColor:'#161618',borderRadius:5*scale}}>
                <Art station item={{art:shows[0].station,version:source.version,guideRevision:source.guideRevision}} style={stackIcon?frame(2,2,30,25):frame(2,2,44,37)}/>
              </View>}
            {mobile&&shows[0].station?
              <Text numberOfLines={1} style={{...(stackIcon?frame(3,32,left-right-14,17):frame(59,15,left-right-74,21)),
                textAlign:stackIcon?'center':'left',fontSize:(stackIcon?11:13)*scale,fontWeight:'600',color:index===epg.channel?ink:white}}>
                {[preferences.guideNumbers&&shows[0].number,name].filter(Boolean).join('  ')}
              </Text>
            :label([preferences.guideNumbers&&shows[0].number,name].filter(Boolean).join('  '),!narrow&&shows[0].station?57:10,15,left-right-(!narrow&&shows[0].station?67:20),13,index===epg.channel?ink:white)}
          </>,name)}
        {shows.filter(v=>v.start<time+7200&&v.end>time).map(v=>{
          const x=Math.max(0,(v.start-time)/1800),end=Math.min(4,(v.end-time)/1800);
          const w=Math.max(1,(end-x)*unit-3),on=v===currentProgram;
          const badge=v.premiere&&w>105;
          const info=episodeInfo(v);
          return press(v.title,{...frame(left+x*unit,0,w,rowHeight-3),overflow:'hidden',borderRadius:6*scale,backgroundColor:on?'#414144':'#1f1f20'},
            ()=>{setEpg({...epg,channel:index});programOptions(v);},<>{label(v.title.split(' · ').slice(1).join(' · ')||v.title,badge?43:8,info?2:6,Math.max(1,w-(badge?49:15)),12)}
              {badge&&<View style={{...frame(6,info?3:7,33,14),backgroundColor:'#55565b',borderRadius:4*scale}}>{label('NEW',4,0,29,10,white)}</View>}
              {info&&label(info,8,18,Math.max(1,w-15),11,muted)}
              {label(clock(v.start)+' · '+duration(v),8,info?33:27,Math.max(1,w-15),11,muted)}</>,v.index);
        })}
      </View>;
    return <View testID="guide" style={{...frame(0,0,W,H),backgroundColor:'#000',overflow:'hidden'}}>

      {guideIndices.map((i,tab)=>{
        const v=guideTabs[i];
        const gap=Math.min(116,(W-right-12)/4.5),on=epg.tab===tab;
        const size=Math.min(42,gap*.46),small=i>=3;
        const x=small?W-12-(6-i)*size:right+i*gap;
        return press(i?v:'Guide options',{...frame(x,8,(small?size:gap)-5,37),backgroundColor:on?white:'#242426',borderRadius:21*scale,justifyContent:'center',alignItems:'center'},
          ()=>guideAction(i),i===3?<View style={{width:14*scale,height:14*scale,borderRadius:8*scale,borderWidth:2*scale,borderColor:on?ink:white}}><View style={{...frame(9,11,7,2),backgroundColor:on?ink:white,transform:[{rotate:'45deg'}]}}/></View>:<Text numberOfLines={1} style={{fontSize:(small?20:narrow?11:14)*scale,color:on?ink:white,fontWeight:'600'}}>{small?(i===4?'☆':'↻'):i===0?'Guide  ▾':v}</Text>,'guide'+i);
      })}
      {!narrow&&label(new Date(time*1000).toLocaleDateString([], {weekday:'short',month:'short',day:'numeric'}),right+172,62,165,15,muted)}
      {['‹','Now','›'].map((v,i)=>press(['Previous half hour','Jump to now','Next half hour'][i],
        {...frame(right+i*54,54,49,34),backgroundColor:tile,borderRadius:17*scale},()=>i===1?loadGuide():moveGuide(i-1),
        label(v,i===1?8:21,5,42,15),v))}
      {!compactGuide&&<>
      {!narrow&&<View style={{...frame(right+12,107,139,93),alignItems:'center',justifyContent:'center',backgroundColor:'#000',borderRadius:14*scale}}>
        {epg.channels[epg.channel][1][0].station?
          <Art station item={{art:epg.channels[epg.channel][1][0].station,version:source.version,guideRevision:source.guideRevision}} style={frame(10,7,119,79)}/>:
          <Text style={{color:white,fontSize:20*scale,fontWeight:'700'}}>{name}</Text>}</View>}
      {currentProgram&&label([clock(currentProgram.start),duration(currentProgram),name,currentProgram.start<=now?Math.ceil((currentProgram.end-now)/60)+' min left':null].filter(Boolean).join('  ·  '),narrow?right:left,99,W-left-10,13,muted)}
      {label(currentProgram?.title.split(' · ').slice(1).join(' · ')||currentProgram?.title||'TV guide',narrow?right:left,119,W-left,19)}
      {currentProgram&&currentProgram.episode&&label(episodeInfo(currentProgram),narrow?right:left,146,W-left-10,13,muted)}
      {preferences.guideSummary&&label(currentProgram?.summary||'No program information',narrow?right:left,currentProgram?.episode?167:149,W-left-10,13,muted,'400',currentProgram?.episode?2:3)}
      </>}
      {[0,1,2,3].map(i=><View key={i} style={frame(left+unit*i,top-28,unit,25)}>{label(clock(time+i*1800),5,0,unit,12,muted)}</View>)}
      {mobile?<FlatList testID="guide-channels" style={{position:'absolute',left:0,right:0,top:top*scale,bottom:86}}
        data={epg.channels} keyExtractor={item=>item[0]} initialScrollIndex={epg.channel}
        getItemLayout={(_,index)=>({length:rowHeight*scale,offset:index*rowHeight*scale,index})}
        renderItem={({item,index})=>channelRow(item,index)}/>:
        epg.channels.slice(start,start+visible).map((item,j)=>channelRow(item,start+j))}
      {time<=now&&<View pointerEvents="none" style={{...frame(left+(now-time)/1800*unit,top-5,2,mobile?Math.max(0,H-top-86/scale):visible*rowHeight+5),backgroundColor:'#ff9624'}}/>}
      {!mobile&&press('Back to sidebar',frame(7,H-28,75,27),leaveGuide,label('‹  Back',9,6,110,14),'return')}
    </View>;
  }
  function dismiss() {
    memory.current.delete('pendingDirectory');
    setGuide(null);
    if(picker?.back) picker.back();
    else setPicker(null);
  }
  function rank(title) {
    const i=order.indexOf(title);
    return i<0?order.length:i;
  }
  function saveLayout(order,hidden) {
    patchLayout({order,hidden});
  }
  function patchLayout(fields) {
    const next={order:[],hidden:[],...(memory.current.get(layoutKey)||layout),...fields};
    memory.current.set(layoutKey,next);
    dispatch('layout:'+JSON.stringify(next));
  }
  const recent=layout.recent||[];
  useLayoutEffect(()=>{
    const term=source.searchTerm?.trim().slice(0,120);
    if(term&&recent[0]!==term) patchLayout({recent:[term,...recent.filter(t=>t.toLowerCase()!==term.toLowerCase())].slice(0,10)});
  },[source.searchTerm,layoutKey]);
  function saved(key) {
    return (layout[key]||[]).flatMap(value=>{
      try {const v=JSON.parse(value);return typeof v?.title==='string'?[v]:[];} catch {return [];}
    });
  }
  function listed(key) {return saved(key).some(v=>v.id===mediaKey(subject));}
  const [,refreshLists]=React.useReducer(n=>n+1,0);
  function toggleList(key) {
    const items=saved(key),id=mediaKey(subject),remove=listed(key);
    if(!remove&&items.length>=80) return information('List Full',['Remove a title first']);
    const next=remove?items.filter(v=>v.id!==id):[{id,title:subject.title.slice(0,100)},...items];
    patchLayout({[key]:next.map(v=>JSON.stringify(v))});
    refreshLists();
    setPicker(null);
  }
  function lists() {
    const itemsForProfile=['Watchlist · This Device','Favorites · This Device',...(source.providerTools?['Watch History',source.name==='Plex'?'Plex Watchlist':source.name+' Favorites']:source.name==='Plex'?['Watch History']:[]),'Music'];
    choose(tr('My Lists'),itemsForProfile.map(tr),0,i=>{
      if(itemsForProfile[i]==='Music'){
        const sections=source.musicSections||[];
        if(!sections.length)return directory('music',lists);
        if(sections.length===1)return musicLibrary(sections[0],lists);
        return choose('Music',sections.map(id=>libraries[source.sectionKeys.indexOf(id)]),0,n=>musicLibrary(sections[n],lists),{back:lists});
      }
      if(i===3) {
        if(source.name!=='Plex') return dispatch('favorites');
        return directory('watchlist');
      }
      if(i===2) return dispatch('history');
      const items=saved(i?'stars':'watchlist');
      if(!items.length)return information(i?'Favorites':'Watchlist',['No saved titles'],{back:lists});
      choose(i?'Favorites':'Watchlist',items.map(v=>v.title),0,n=>{
        if(items[n]) dispatch('lookup:'+items[n].id);
      },{back:lists});
    },{back:()=>run('account')});
  }
  function editRows(title,rows,hidden,index,column,back,save,props={}) {
    const available=(i,c)=>c===0?props.libraryEditor||hidden.includes(rows[i].id)||rows.some((r,n)=>n!==i&&!hidden.includes(r.id)):
      c===1?i>0:i<rows.length-1;
    setOption(index);
    setButton(column);
    setPicker({title:tr(title),items:rows.map(r=>r.name),editor:true,isHidden:i=>hidden.includes(rows[i].id),available,back,...props,apply:(i,c)=>{
      if(!available(i,c))return;
      const next=rows.slice(),id=rows[i].id;
      let list=hidden,j=i;
      if(c===0)list=hidden.includes(id)?hidden.filter(t=>t!==id):[...hidden,id];
      else {
        j+=c===1?-1:1;
        [next[i],next[j]]=[next[j],next[i]];
      }
      save(next.map(r=>r.name),list,c);
      editRows(title,next,list,j,c,back,save,{...props,peek:false});
    }});
  }
  function homeSources() {
    const selected=new Set(source.layout?.homeSources||[]);
    if(![...selected].some(value=>value.startsWith('include:'))){
      for(const s of source.homeServers)selected.add('include:'+s.key);
    }
    const back=()=>run('account');
    const apply=()=>{
      if(selected.has('all')&&!source.homeServers.some(s=>selected.has('include:'+s.key))){
        return choose('Select at least one server',['Back'],0,()=>open(),{back:()=>open()});
      }
      memory.current.delete(model.scope);
      patchLayout({homeSources:[...selected]});
      dispatch('refreshHomeSources');
    };
    const toggle=key=>selected.has(key)?selected.delete(key):selected.add(key);
    const open=(index=0)=>{
      const enabled=selected.has('all');
      const servers=enabled?source.homeServers:[];
      choose('Home sources',['Combine servers · '+(enabled?'On':'Off'),
        ...servers.map(s=>s.label+' · '+(!selected.has('include:'+s.key)?'Off':s.unavailable?'Unavailable':'On')),
        'Apply'],index,i=>{
          if(!i){toggle('all');return open();}
          const server=servers[i-1];
          if(!server)return apply();
          const {key,label,sectionKeys=[],libraries=[]}=server;
          const ids=sectionKeys;
          const show=(n=0)=>choose(label,['Include server · '+(selected.has('include:'+key)?'On':'Off'),
            ...ids.map(id=>libraries[sectionKeys.indexOf(id)]+' · '+(selected.has(key+':'+id)?'Off':'On')),
            'Done'],n,j=>{
              if(j>ids.length)return open(i);
              toggle(j?key+':'+ids[j-1]:'include:'+key);
              show(j);
            },{back:()=>open(i)});
          show();
        },{back});
    };
    open();
  }
  function editHome(list,index,titles=[...(memory.current.get('homeTitles:'+layoutKey)||[])].sort((a,b)=>rank(a)-rank(b)),column=0,back) {
    if(!titles.length)return information(tr('Edit Home Sections'),[tr('Open Home to load sections')],{back});
    editRows('Edit Home Sections',titles.map(name=>({name,id:name})),list,index,column,back,(next,hidden)=>{
      saveLayout(next,hidden);
      setOrder(next);
      setSections(hidden);
    });
  }
  useLayoutEffect(()=>{if(source.view==='home') memory.current.set('homeTitles:'+layoutKey,[...new Set(homeRows.map(r=>r.title))]);},[homeRows,source.view,layoutKey]);
  function editLibraries(list,index,back,peek=false) {
    if(!libraries.length)return information(tr('Edit Libraries'),[tr('No libraries available')],{back});
    const rows=libraries.map((name,id)=>({name,id})).sort((a,b)=>libraryRank(a.name)-libraryRank(b.name));
    editRows('Edit Libraries',rows,list,index,0,back,(next,hidden,column)=>{
      if(column!==0)return patchLayout({libraryOrder:next});
      memory.current.set(hiddenKey,hidden);
      setHidden(hidden);
      dispatch('sidebar:'+hidden.join(','));
    },{libraryEditor:true,anchor:back?'profile':'edit',peek});
  }
  function accountPage(data) {
    const fields=accountFields(source.name==='Plex',data.labels||[]);
    const back=()=>settingsPage('Settings',pages.Settings.filter(Boolean).findIndex(v=>v.go==='Account preferences'));
    if(!fields.length) return choose(data.kind.includes(':')?'Save Not Confirmed':'Could Not Load Preferences',['Reload Preferences'],0,
      ()=>directory('accountprefs',back),{back,anchor:'profile'});
    const at=Math.max(0,fields.findIndex(v=>v.key===data.kind.split(':')[1]));
    choose('Account Preferences',fields.map(v=>v.title),at,i=>{
      const f=fields[i];
      const again=()=>accountPage(data);
      const open=/language/i.test(f.key)?languagePicker:choose;
      open(f.title,f.choices,Math.max(f.index,0),n=>{
        if(n===f.index) return again();
        const note=f.key==='autoSelectAudio'&&!n?'Turn off automatic audio and subtitles?':'Save to '+source.name+' account?';
        choose(note,['Cancel','Save '+f.choices[n]],0,ok=>{
          if(ok) directory('accountprefs:'+f.key+':'+f.values[n],back);
          else again();
        },{back:again,anchor:'profile'});
      },{checked:f.index,back:again,anchor:'profile'});
    },{page:'Account Preferences',entries:fields,back,anchor:'profile'});
  }
  const musicKey='musicReturn:'+JSON.stringify([layoutKey,source.layoutScope,source.name]);
  const musicRequest=useRef(null);
  const [musicPage,setMusicPage]=useState(null);
  const [opening,setOpening]=useState(null);
  // Native navigation replaces this scope on success. Release the loader if
  // a provider fails without sending a replacement page.
  const waiting=opening?.scope===source.scope&&!!opening;
  function waitFor(destination){setOpening({destination,scope:source.scope});}
  useLayoutEffect(()=>{
    if(!opening)return;
    if(!waiting){setOpening(null);return;}
    const timer=setTimeout(()=>{
      if(opening.destination==='title')memory.current.delete('seerrTarget');
      setOpening(null);
    },30000);
    return ()=>clearTimeout(timer);
  },[opening,waiting]);
  const musicColumns=musicPage?.trackList?1:W<600?3:W<900?5:7;
  const musicTabs=['Browse','Recommended','Collections','Playlists'];
  const musicGroups=['Artists','Albums','Albums by Artist','Tracks','Folders'];
  const musicKinds=['artists','albums','byArtist','tracks','folders'];
  function musicNavigate(index){
    setMusicTab(null);
    if(index===currentTab)return;
    musicRequest.current=null;
    memory.current.delete('pendingDirectory');
    setMusicPage(null);
    setPicker(null);
    run(nav[index].action);
  }
  function musicLibrary(section,back){
    const queue=existingQueue();
    const open=()=>openMusicLibrary(section,back);
    if(queue?.tracks.length){
      const page={section,title:'Queue',kind:'queue',id:'queue',rows:queue.tracks,focus:queue.current};
      return choose('Music',['Browse Music','Play Queue · '+queue.tracks.length,'Clear Queue'],0,n=>{
        if(n===1)return playQueue(queue,page);
        if(n===2)rememberQueue(musicQueue());
        open();
      },{back});
    }
    open();
  }
  function openMusicLibrary(section,back){
    setMusicTab(null);
    const name=libraries[source.sectionKeys.indexOf(section)]||'Music';
    musicLoad({section,title:name,group:0,tab:0,kind:'artists',id:'0',rows:[],focus:4},back);
  }
  function musicLoad(page,exit,append=false){
    const offset=page.nextOffset??page.rows.length;
    const kind=['Jellyfin','Emby'].includes(source.name)?musicQuery(page,source.name):page.kind;
    const request='music:'+page.section+':'+kind+':'+page.id+':'+offset;
    musicRequest.current={request,page,exit,append};
    memory.current.set('pendingDirectory',request);
    if(page.autoPlay!=null)waitFor('music');
    else if(!append)musicShow(page,exit,true);
    dispatch(request);
  }
  const queueKey='musicQueue:'+musicKey;
  function existingQueue(){
    if(!memory.current.has(queueKey)&&preferences.resumeMusic&&source.layoutScope){
      try{
        const saved=JSON.parse(preferences.musicQueue);
        if(saved.scope===musicKey){
          const queue=restoreQueue(saved.data);
          if(queue)memory.current.set(queueKey,queue);
        }
      }catch{}
    }
    return memory.current.get(queueKey);
  }
  function rememberQueue(queue){
    memory.current.set(queueKey,queue);
    const track=queue.tracks[queue.current];
    const persist=track&&preferences.resumeMusic&&source.layoutScope;
    const snapshot=persist?JSON.stringify({scope:musicKey,data:queue.snapshot()}):'';
    savePreferences({...preferences,musicSession:persist?JSON.stringify([source.layoutScope,track.id]):'',
      musicQueue:snapshot.length<=8000?snapshot:''});
  }
  function playQueue(queue,page){
    const row=queue.tracks[queue.current];
    if(!row)return;
    waitFor('music');
    delete queue.next;
    queue.key=musicKey;
    queue.album=row.album;
    queue.artist=row.artist;
    queue.cover=style=><Art item={{art:row.cover??musicArt(row),version:source.version}} style={style}/>;
    memory.current.set('nowPlaying',queue);
    memory.current.set(musicKey,page);
    rememberQueue(queue);
    dispatch('songStart:'+row.id);
  }
  function trackForQueue(row,page){
    const album=page.entity?.type==='album'?page.entity:null;
    return {...row,artist:row.artist||album?.artist,album:album?.title,cover:musicArt(album||row)};
  }
  function startMusic(page,index,exit){
    const row=page.rows[index];
    if(!row||row.type!=='track'){setOpening(null);return musicShow(page,exit);}
    const complete=page.entity?.type==='album'||page.entity?.type==='playlist';
    if(complete&&page.more)return musicLoad({...page,autoPlay:index},exit,true);
    const {autoPlay,...saved}=page;
    const rows=page.rows.filter(t=>t.type==='track');
    playQueue(musicQueue(rows.map(t=>trackForQueue(t,page)),rows.indexOf(row)),saved);
  }
  function trackAction(row,page,exit){
    const queue=existingQueue()||musicQueue();
    const actions=['Play','Play Next','Add to Queue',...(queue.tracks.length?['Open Queue']:[])];
    const back=()=>musicShow(page,exit);
    choose(row.title,actions,0,i=>{
      if(!i)return startMusic(page,page.rows.indexOf(row),exit);
      if(i===3)return playQueue(queue,page);
      queue.add(trackForQueue(row,page),i===1);
      rememberQueue(queue);
      choose('Queue · '+queue.tracks.length,['Keep Browsing','Play Queue'],0,n=>n?playQueue(queue,page):back(),{back});
    },{back});
  }
  function albumAction(n,menu){
    const {header,exit,loading,...page}=musicPage;
    const album=page.rows[n-header];
    if(menu&&!loading&&album?.type==='track'){
      trackAction(album,{...page,focus:n},exit);
      return true;
    }
    if(loading||album?.type!=='album')return false;
    const parent={...page,focus:n};
    const play=()=>musicLoad({section:page.section,title:album.title,kind:'children',id:album.id,rows:[],focus:0,
      tab:page.tab,group:page.group,entity:album,parent,autoPlay:0},exit);
    if(menu)choose(album.title,['Play'],0,play,{back:()=>musicShow(parent,exit)});
    else play();
    return true;
  }
  function musicShow(page,exit,loading=false){
    const {section,tab,group,kind,id,entity,rows,parent}=page;
    const root=id==='0',trackList=rows[0]?.type==='track';
    const controls=root?[...musicTabs,...(tab===0?[musicGroups[group]]:[])]:[];
    const header=controls.length;
    const items=rows.map(row=>[row.artist,row.title].filter(Boolean).join(' · ')||'Unknown Artist');
    if(!items.length)items.push(loading?'Loading…':'No items · Retry');
    const back=()=>{
      musicRequest.current=null;
      memory.current.delete('pendingDirectory');
      if(parent)return musicShow(parent,exit);
      setMusicPage(null);
      setPicker(null);
      exit();
    };
    const current={...page,header,trackList,loading,exit};
    setMusicPage(current);
    choose(page.title,[...controls,...items],Math.min(page.focus,header+items.length-1),n=>{
      if(n<header){
        const open=(tab,group)=>musicLoad({section,title:page.title,tab,group,kind:[musicKinds[group],'recent','collections','playlists'][tab],
          id:'0',rows:[],focus:tab===0?4:tab},exit);
        if(n===4)return choose('Grouping',musicGroups,group,i=>open(0,i),{back:()=>musicShow(page,exit),checked:group});
        return open(n,group);
      }
      if(loading)return musicShow(page,exit,true);
      const row=rows[n-header];
      if(!row)return musicLoad(page,exit);
      const saved={...page,focus:n};
      if(row.type==='track')return startMusic(saved,n-header,exit);
      const next=({artist:'children',album:'children',directory:'folders',folder:'folders',collection:'collection',playlist:'playlist'})[row.type];
      if(!next)return musicShow(saved,exit);
      musicLoad({section,title:row.title,tab,group,kind:next,id:row.id,rows:[],focus:0,entity:row,parent:saved},exit);
    },{back,checked:root?tab:-1,music:current});
  }
  function moreMusic(){
    if(!picker?.music||!musicPage?.more||musicRequest.current)return;
    const {exit,header,trackList,loading,...page}=musicPage;
    musicLoad({...page,focus:option},exit,true);
  }
  React.useEffect(()=>{
    if(!mobile&&musicPage&&option>=musicPage.header+musicPage.rows.length-2*musicColumns)moreMusic();
  },[option,musicPage]);
  const directoryBack=useRef(null);
  const serverFilter=useRef(null);
  function manageServers(labels,back,initial,keys=source.serverKeys||[],active=keys.indexOf(source.currentServerKey)) {
    if(serverFilter.current){
      const show=serverFilter.current;
      serverFilter.current=null;
      return show(labels,keys);
    }
    const order=labels.map((_,i)=>i).sort((a,b)=>Number(b===active)-Number(a===active));
    const open=()=>choose('Manage Servers',[...order.map(i=>labels[i]),'Add Server'],initial??0,i=>{
      if(i===order.length)return choose('Add Server',['Plex','Jellyfin','Emby'],0,j=>dispatch('addserver:'+j),{back:open,anchor:'profile'});
      initial=i;
      const index=order[i],current=index===active;
      const plex=current&&keys[index]?.startsWith('Plex-');
      const actions=[...current?[]:['Switch to Server'],'Refresh',
        ...plex?['Manage Libraries','Scheduled Tasks']:current&&/^(Jellyfin|Emby)(-|$)/.test(keys[index])?['Scheduled Tasks']:[],
        'Log out of Server'];
      const options=()=>choose(labels[index],actions,0,n=>{
        if(actions[n]==='Switch to Server')return dispatch('server:'+index);
        if(actions[n]==='Manage Libraries')return directory('tasks:'+keys[index],options);
        if(actions[n]==='Scheduled Tasks')return directory('tasks:'+(plex?keys[index].replace(/^Plex-/,'Butler-'):keys[index]),options);
        if(actions[n]==='Refresh'){
          if(current)return dispatch('server:'+index);
          return directory('servers',back,true);
        }
        const target=/^Plex( ·|$)/.test(labels[index])?'Plex (All Linked Servers)':labels[index];
        choose('Log out of '+target+'?',['Cancel','Log Out'],0,
          ok=>ok?dispatch('forgetserver:'+index):options(),{back:options,anchor:'profile'});
      },{back:open,anchor:'profile'});
      options();
    },{back,anchor:'profile',server:true,checked:active>=0?0:-1});
    open();
  }
  function directory(kind,back,refresh=false) {
    if(kind==='servers'&&!refresh&&source.serverLabels) return manageServers(source.serverLabels,back);
    directoryBack.current=back;
    memory.current.set('pendingDirectory',kind);
    information(kind.startsWith('tasks:Plex-')?'Manage Libraries':kind.startsWith('tasks:')?'Scheduled Tasks':kind.startsWith('music')?tr('Music'):kind.startsWith('sub')?'Subtitles':kind==='recordings'||kind.startsWith('cancelrule:')?'Scheduled':kind==='playlists'?'Playlists':kind.startsWith('media:')?'Saving':kind==='servers'?'Manage Servers':kind.startsWith('accountprefs')?'Account Preferences':kind==='profiles'?'Switch Profile':'Plex Watchlist',['Loading…'],{back});
    dispatch(kind);
  }
  useLayoutEffect(()=>{
    const data=source.directory;
    if(!data||memory.current.get('pendingDirectory')!==data.kind||memory.current.get('previousDirectory')===data.serial) return;
    memory.current.delete('pendingDirectory');
    memory.current.set('previousDirectory',data.serial);
    const labels=data.labels||[];
    if(data.kind.startsWith('guidefind:')){
      if(guideSearch.current?.kind===data.kind)guideSearch.current.receive(labels);
      return;
    }
    if(data.kind==='recordings'||data.kind.startsWith('cancelrule:')) {
      if(labels[0]==='removed') return directory('recordings');
      if(data.kind.startsWith('cancelrule:')&&labels[0]!=='denied')
        return choose('Cancellation not confirmed',['Refresh Schedule'],0,()=>directory('recordings'));
      if(labels[0]==='denied')return information('Scheduled',['Recording management is unavailable for this account.']);
      const refresh=()=>directory('recordings');
      if(labels[0]!=='rules')return choose('Schedule unavailable',['Refresh Schedule'],0,refresh);
      let rules;
      try {
        rules=labels.slice(1).map(raw=>JSON.parse(raw));
        if(rules.some(r=>!r?.ticket||!r.name||!['air','series','rule'].includes(r.type)))throw Error();
      } catch {return choose('Schedule unavailable',['Refresh Schedule'],0,refresh);}
      rules.sort((a,b)=>(a.start||Infinity)-(b.start||Infinity));
      const names=rules.map(r=>[r.type==='air'?r.status:r.type==='series'?'Series':'Rule',
        r.start?new Date(r.start*1000).toLocaleDateString([],{month:'short',day:'numeric'})+' '+clock(r.start):'',r.name].filter(Boolean).join(' · '));
      const open=index=>choose(rules.length?'Scheduled':'No scheduled recordings',[...names,'Refresh Schedule'],index,i=>{
        const rule=rules[i];
        if(!rule)return refresh();
        const air=rule.type==='air',back=()=>open(i);
        choose(air?'Cancel this airing? '+names[i]:'Remove recording rule? '+rule.name,
          ['Keep Recording',air?'Cancel This Airing':'Remove Rule and Future Airings'],0,
          j=>j?directory('cancelrule:'+rule.ticket):back(),{back});
      });
      return open(0);
    }
    if(data.kind==='playlists'&&!labels.length)return information('Playlists',['No video playlists']);
    if(data.kind==='playlists') return choose('Playlists',labels,0,i=>{
      if(labels[i]) dispatch('playlist:'+i);
    });
    if(musicRequest.current?.request===data.kind){
      const request=musicRequest.current;
      musicRequest.current=null;
      const {page,exit,append}=request;
      const batch=labels.map(raw=>{try{return musicRow(raw);}catch{return null;}}).filter(Boolean);
      if(append&&page.autoPlay==null&&(!picker?.music||musicPage?.section!==page.section||musicPage?.kind!==page.kind||musicPage?.id!==page.id))return;
      if(page.kind==='collections'&&['Jellyfin','Emby'].includes(source.name)){
        // Offsets count server rows, including ungrouped albums. Stop if a
        // server ignores StartIndex and repeats a full page.
        const first=batch[0]?.id;
        const repeated=first&&first===page.previousFirst;
        const rows=repeated?page.rows:[...page.rows,...batch.slice(0,50).filter(row=>row.type==='collection')];
        const updated={...page,rows,previousFirst:first,nextOffset:(page.nextOffset??0)+50,more:!repeated&&batch.length>50};
        if(updated.more&&!rows.length)return musicLoad(updated,exit,true);
        return musicShow({...updated,focus:append?option:page.focus},exit);
      }
      const repeated=append&&batch.length>=50&&batch.slice(0,50).every((row,i)=>row.id===page.rows.at(i-50)?.id);
      const rows=repeated?page.rows:[...page.rows,...batch.slice(0,50)];
      const updated={...page,rows,more:!repeated&&batch.length>50,focus:append?option:page.focus};
      if(page.autoPlay!=null)return startMusic(updated,page.autoPlay,exit);
      return musicShow(updated,exit);
    }
    if(data.kind==='music'||data.kind.startsWith('music:')){
      const section=source.sectionKeys?.indexOf(data.kind.slice(6));
      const back=directoryBack.current||(()=>setPicker(null));
      if(!labels.length)return information('Music',['No recent tracks available.'],{back});
      const tracks=labels.map(raw=>{const split=raw.indexOf('|');return {id:raw.slice(0,split),name:raw.slice(split+1)};});
      const last=tracks.findIndex(t=>preferences.musicSession===JSON.stringify([source.layoutScope,t.id]));
      const playSong=i=>{
        const id=tracks[i].id;
        if(!/^[a-zA-Z0-9_-]+$/.test(id))return;
        savePreferences({...preferences,musicSession:preferences.resumeMusic&&source.layoutScope?JSON.stringify([source.layoutScope,id]):''});
        dispatch('song:'+id);
      };
      return choose(libraries[section]||tr('Recently Added Music'),tracks.map(t=>t.name),Math.max(0,last),playSong,{back});
    }
    if(data.kind.startsWith('subfind:')||data.kind.startsWith('subsave:')){
      const [op,lang,...parts]=data.kind.split(':'),id=parts.at(-1);
      if(!subject||subject.action!=='item:'+id)return setPicker(null);
      if(!labels.length)return information('Subtitles',['Could not reach the subtitle provider.']);
      if(op==='subsave')return information('Subtitles',['Download requested. Reopen this title when Plex has added the track.']);
      if(labels[0]!=='results'||labels.length===1)return information('Subtitles',['No matching subtitles found.']);
      const results=labels.slice(1);
      const show=()=>choose('Subtitles · '+preferences.subtitleSearch,results,0,i=>{
        choose('Add subtitle to Plex?',['Cancel','Add Subtitle'],0,n=>n?directory('subsave:'+lang+':'+i+':'+id):show(),{back:show,rule:results[i]});
      });
      return show();
    }
    if(data.kind.startsWith('media:')) {
      if(!labels.length||!subject) return information('Change Failed',['Check the server connection and try again']);
      const op=data.kind.split(':')[1],id=mediaKey(subject);
      if(subject.action.slice(5)!==data.kind.split(':')[2]) {setPicker(null);return;}
      if(['star','unstar','watch','unwatch','like','dislike','clear'].includes(op))
        return setPicker(null);
      if(op==='seen'||op==='unseen') {
        const patch={watched:op==='seen',resume:0,resumable:false,progress:0,
          until:Date.now()+30000};
        const recent=Object.fromEntries(Object.entries(memory.current.get(watchKey)||{}).filter(([,v])=>v.until>Date.now()));
        memory.current.set(watchKey,{...recent,[id]:patch});
        memory.current.set(dirtyHome,true);
        if(!quick)setPanel({...subject,...patch});
        if(source.view==='home'&&pos.current.homeFocus&&String(pos.current.homeFocus.id)===id) {
          const next={...pos.current,homeFocus:null};
          pos.current=next;
          memory.current.set(model.scope,next);
          setCursor(next);
        }
        setChoice(0);
        setChanges(prev=>({...prev,[id]:{...prev[id],...patch}}));
      }
      if(/^\d+$/.test(op))setChanges(prev=>({...prev,[id]:{...prev[id],rating:Number(op),userRating:Number(op)}}));
      return setPicker(null);
    }
    if(data.kind.startsWith('accountprefs')) return accountPage(data);
    const back=directoryBack.current;
    if(data.kind.startsWith('tasks:')){
      const root=data.kind.split(':').slice(0,2).join(':');
      const reload=()=>directory(root,back);
      const plex=root.startsWith('tasks:Plex-'),butler=root.startsWith('tasks:Butler-');
      const title=plex?'Manage Libraries':'Scheduled Tasks';
      if(data.denied)return information(title,[plex||butler?'Server owner access required.':'Server administrator access required.'],{back});
      if(data.failed||data.refreshFailed)return choose(data.refreshFailed?'Request sent. Refresh failed.':
        'Unable to verify server status.',['Refresh','Back'],0,i=>i?back():reload(),{back});
      const tasks=data.tasks||[];
      const entries=tasks.map(t=>plex||butler?t.name:t.name+' · '+(t.state||'Unknown')+
        (t.state==='Running'&&t.progress!=null?' '+t.progress+'%':''));
      const open=()=>choose(data.submitted?'Request sent':tasks.length?title:plex?'No libraries':'No scheduled tasks',
        [...entries,'Refresh'],0,i=>{
          const task=tasks[i];
          if((plex||butler)&&task){
            const controls=butler?[['Start','start'],['Stop or Remove from Queue','stop']]:[['Scan Library Files','scan'],['Analyze Library','analyze'],['Refresh All Metadata','metadata']];
            const options=()=>choose(task.name,controls.map(c=>c[0]),0,n=>{
              const [label,verb]=controls[n];
              choose(label+(butler?' ':' in ')+task.name+' on '+data.server+'?',['Cancel',label],0,j=>j?
                directory(root+':'+verb+':'+task.ticket,back):options(),{back:options});
            },{back:open});
            return options();
          }
          if(!task||!['Idle','Running'].includes(task.state))return reload();
          const verb=task.state==='Idle'?'Start':'Stop';
          choose(verb+' '+task.name+' on '+data.server+'?',['Cancel',verb],0,j=>j?
            directory(root+':'+verb.toLowerCase()+':'+task.ticket,back):open(),{back:open});
        },{back});
      return open();
    }
    if(data.kind==='servers') return manageServers(labels,back,0,data.keys,data.active);
    if(data.kind==='profiles') {
      if(!labels.length&&source.name!=='Emby')return information('Switch Profile',['No profiles available'],{back});
      const items=labels.length?labels:['Manage Servers'];
      const activeProfile=labels.findIndex(v=>(mobile?v.replace(/ · PIN$/,''):v).trim().toLowerCase()===profile.trim().toLowerCase());
      choose('Switch Profile',items,Math.max(0,activeProfile),i=>{
        if(!labels.length) return directory('servers',back);
        dispatch('member:'+i);
      },{back,anchor:'profile',checked:activeProfile,portraits:labels.length?(data.icons||[]):null});
    } else if(data.kind==='watchlist') {
      return labels.length?choose('Plex Watchlist',labels,0,i=>dispatch('find:'+i)):information('Plex Watchlist',['No saved titles']);
    }
  },[source.directory]);
  const configInput=useRef(null);
  const [configEditor,editConfig]=useState(null);
  const pages=settingsPages(Platform.OS,source.name==='Plex',libraries,source.playbackDisplays,mobile,source.servicesAvailable,source.canSwitchIcon,source.platformName,source.fireCube3,source.vc1Hardware);
  const serviceRequest=useRef(null);
  function languagePicker(title,choices,index,select,props) {
    function show(query=''){
      const matches=languageMatches(choices,query);
      const search=()=>promptText('Search languages','Enter a language or language code',()=>show(),show);
      const active=matches.findIndex(v=>v.index===index);
      choose(title,[matches.length?'Search languages':'No matches · Search again',...matches.map(v=>v.label)],
        Math.max(0,active+1),i=>i?select(matches[i-1].index):search(),
        {...props,checked:active<0?-1:active+1,back:query?()=>show():props.back});
    }
    show();
  }
  function promptText(title,hint,back,submit,secure=false) {
    const draft={title,hint,secure,search:true,value:'',back:()=>{editConfig(null);back();}};
    draft.change=v=>{draft.value=v;};
    draft.save=()=>{
      const value=draft.value;
      draft.value='';
      editConfig(null);
      submit(value);
    };
    editConfig(draft);
  }
  const addressInput=useRef(null);
  function connectSeerr(back,settingsBack,initial='') {
    const methods=server=>{
      const edit=()=>connectSeerr(back,settingsBack,server);
      const select=()=>choose('Sign in to Seerr',['Local account','Jellyfin','Emby','Jellyfin Quick Connect','Plex'],0,i=>{
        const method=['local','jellyfin','emby','quick','plex'][i];
        const connect=(user,password)=>requestService('connect:seerr:'+JSON.stringify({server,method,user,password,
          confirmHttp:server.startsWith('http://')}),settingsBack,undefined,back);
        if(method==='plex'||method==='quick')return connect();
        promptText(method==='local'?'Seerr email':'Seerr username',server,select,user=>
          promptText('Seerr password',server,select,password=>connect(user.trim(),password),true));
      },{back:edit});
      select();
    };
    information('Connect Seerr',[],{back,seerr:{initial,methods}});
  }
  const feeds={browse:'Trending',movies:'Popular Movies',series:'Popular Series',upcomingMovies:'Upcoming Movies',upcomingSeries:'Upcoming Series'};
  function exploreSeerr(back,edit=false){
    const current=memory.current.get(layoutKey)||layout;
    const ids=[...new Set([...(current.seerrOrder||[]),...Object.keys(feeds)])].filter(k=>Object.hasOwn(feeds,k));
    const hidden=current.seerrHidden||[];
    if(edit)return editRows('Manage Seerr Explore Sections',ids.map(id=>({id,name:feeds[id]})),hidden,0,0,back,
      (names,list)=>patchLayout({seerrOrder:names.map(name=>ids.find(k=>feeds[k]===name)),seerrHidden:list}));
    const visible=ids.filter(k=>!hidden.includes(k));
    if(showExplore&&!edit){
      const rows=[];
      const load=i=>{
        if(i===visible.length){
          if(rows.length){setPicker(null);return showExplore(rows);}
          if(source.name==='Plex'){setPicker(null);return dispatch('explore');}
          return information('Explore',['No Seerr titles available.'],{back});
        }
        const feed=visible[i];
        requestService('seerr:'+feed+':1:',back,view=>{
          if(!view.titles&&!rows.length)return load(visible.length);
          if(view.titles?.length)rows.push({title:feeds[feed],items:view.titles.map(t=>({
            title:t.title,kind:t.type==='tv'?'show':'movie',year:t.year,summary:t.summary,poster:t.poster,
            art:'seerr-'+t.type+'-'+t.id,action:'seerrTitle:'+t.type+':'+t.id,seerr:t
          }))});
          load(i+1);
        });
      };
      return load(0);
    }
    const open=()=>choose('Explore',[...visible.map(k=>feeds[k]),'Search Seerr'],0,i=>{
      if(i===visible.length)return promptText('Search Seerr','Movie or TV title',open,value=>browseSeerr(open,value.trim().slice(0,256)));
      browseSeerr(open,'',1,visible[i]);
    },{back});
    open();
  }
  function requestTitle(title,reload,search){
    const label=[title.title,title.year,title.type==='tv'?'TV':'Movie'].filter(Boolean).join(' · ');
    const show=title.type==='tv',kind=show?'Show':'Movie';
    if(['available','partially_available'].includes(title.status)){
      return choose(label,['Go to '+kind],0,()=>{
        waitFor('title');
        memory.current.delete('seerrReturn');
        const origin={rows:source.rows,cursor:pos.current,search,layoutKey};
        memory.current.set('seerrTarget',{title,layoutKey,origin,expires:Date.now()+30000});
        dispatch('term:'+title.title);
      },{back:reload});
    }
    if(!['unknown','deleted'].includes(title.status))
      return information(label,['The '+kind+' has already been requested but is not currently available.'],{back:reload});
    choose(label,[show?'Request All Seasons':'Request Movie'],0,()=>{
      requestService('seerr:request:'+title.id+':'+title.type,reload,result=>
        information('Seerr',[result.requested?'Request status · '+result.requested:
          'Could not confirm the request. Check Seerr before trying again.'],{back:reload}));
    },{back:reload});
  }
  // Resolve only inside the active server/profile. Ambiguous editions stay in search.
  useLayoutEffect(()=>{
    const target=memory.current.get('seerrTarget');
    if(!target||!source.searchTerm||source.scope==='seerr')return;
    memory.current.delete('seerrTarget');
    const {title}=target;
    if(target.layoutKey!==layoutKey||target.expires<Date.now()||source.searchTerm!==title.title)return;
    const kind=title.type==='tv'?'show':'movie';
    const candidates=source.rows.flatMap(r=>r.items).filter(t=>t.kind===kind&&t.action?.startsWith('item:'));
    const tmdb=t=>Object.entries(providerIds(t.ratingIds)||{}).find(([k])=>k.toLowerCase()==='tmdb')?.[1];
    const exact=candidates.filter(t=>String(tmdb(t))===String(title.id));
    const matches=exact.length?exact:candidates.filter(t=>!tmdb(t)&&t.title.trim().toLowerCase()===title.title.trim().toLowerCase()&&
      title.year&&String(t.year)===String(title.year));
    if(target.origin)memory.current.set('seerrReturn',{...target.origin,kind,scope:source.scope});
    if(matches.length===1){
      if(kind==='show'){waitFor('title');dispatch(matches[0].action.replace('item:','play:'));}
      else showDetails(matches[0]);
    }else if(!matches.length)information(title.title,['No matching '+(kind==='show'?'show':'movie')+' found on the current server.'],{back:()=>setPicker(null)});
  },[source.scope,source.searchTerm]);
  const [searchFocus,setSearchFocus]=useState(false);
  function searchSeerr(){
    const back=()=>setPicker(null);
    promptText('Search Seerr','Movie or TV title',back,value=>{
      const term=value.trim().slice(0,256);
      if(term)browseSeerr(back,term);else back();
    });
  }
  function returnToSeerr(){
    const saved=memory.current.get('seerrReturn');
    if(!restoreExplore||!saved||saved.layoutKey!==layoutKey)return false;
    if(panel&&(saved.kind!=='movie'||source.scope!==saved.scope))return false;
    memory.current.delete('seerrReturn');
    restoreExplore(saved);
    return true;
  }
  function closePanel(){if(!returnToSeerr())setPanel(null);}
  useLayoutEffect(()=>{
    if(!restoreState?.search)return;
    const {query,page,feed,view,index}=restoreState.search;
    setSearchFocus(true);
    seerrResults(()=>setPicker(null),query,page,feed,view,index);
  },[restoreState]);
  function browseSeerr(back,query='',page=1,feed='browse') {
    requestService('seerr:'+feed+':'+page+':'+query,back,view=>seerrResults(back,query,page,feed,view,0));
  }
  function seerrResults(back,query,page,feed,view,index){

    const reload=()=>browseSeerr(back,query,page,feed);
      if(!view.titles)return information('Seerr',['Could not load titles.'],{back});
      if(!view.titles.length)return information('Search Seerr',['No matching titles.'],{back:searchSeerr});
      const labels=view.titles.map(t=>[t.title,t.year,t.type==='tv'?'TV':'Movie',
        ['unknown','deleted'].includes(t.status)?'':['pending','processing'].includes(t.status)?'Already requested':t.status.replace(/_/g,' ')].filter(Boolean).join(' · '));
      const items=['Search',...labels];
      if(page>1)items.push('Previous Page');
      if(view.more)items.push('Next Page');
      choose(query||feeds[feed],items,index,i=>{
        if(!i)return promptText('Search Seerr','Movie or TV title',reload,
          value=>browseSeerr(back,value.trim().slice(0,256)));
        const title=view.titles[i-1];
        if(!title)return browseSeerr(back,query,page+(items[i]==='Next Page'?1:-1),feed);
        requestTitle(title,reload,{query,page,feed,view,index:i});
      },{back});
  }
  function requestService(command,back,complete,returnTo=back) {
    const ticket=String(Date.now())+Math.random().toString(36).slice(2);
    const cancel=()=>{
      serviceRequest.current=null;
      dispatch('service:'+ticket+':cancel');
      returnTo();
    };
    serviceRequest.current={ticket,back,cancel,complete,returnTo,connecting:command.startsWith('connect:')};
    information('Services',['Connecting…'],{back:cancel});
    dispatch('service:'+ticket+':'+command);
  }
  useLayoutEffect(()=>{
    const view=source.serviceView,request=serviceRequest.current;
    if(!request||view?.ticket!==request.ticket)return;
    const {back,cancel}=request;
    const names={plex:'Plex',trakt:'Trakt',mal:'MyAnimeList',anilist:'AniList',simkl:'Simkl',mdblist:'MDBList',seerr:'Seerr'};
    const again=()=>requestService('list',back);
    if(view.id==='seerr'&&view.code)return information('Jellyfin Quick Connect',['Approve this code in Jellyfin',view.code],{back:cancel});
    if(view.qr)return information('Connect '+names[view.id],[],{
      connection:{name:names[view.id],qr:view.qr,code:view.code,url:view.url},back:cancel});
    serviceRequest.current=null;
    if(request.complete)return request.complete(view);
    if(view.seerrStep){
      const failure={
        startup:'Could not open saved Seerr settings.',
        address:'Check the protocol, server address and port.',
        probe:'Could not reach a configured Seerr instance. Check the protocol, address and port.',
        plexCode:'Seerr responded, but Plex did not issue a sign-in code.',
        plexApproval:'Plex approval did not complete. Start again for a new code.',
        plexExchange:'Plex approved access, but Seerr could not sign in with that account.',
        auth:'Seerr sign-in failed. Check your account and the selected sign-in method.',
        save:'Could not save the Seerr connection on this device.'
      }[view.seerrStep];
      const status=Number.isInteger(view.status)?' (HTTP '+view.status+')':'';
      if(failure)trace('Seerr · '+failure+status);
      return information('Seerr sign-in incomplete',[(failure||'Try signing in again.')+status],{back:request.returnTo});
    }
    if(!view.states&&request.connecting)return information('Sign-in incomplete',
      ['Felzy could not confirm the connection. Return to Services to check the account or start a fresh sign-in.'],{back:request.returnTo});
    if(!view.states)return choose('Service unavailable',['Try Again','Back'],0,i=>i?back():again(),{back});
    renderServices(view,back);
  },[source.serviceView]);
  function renderServices(view,back,selected,focus=0){
    const names={trakt:'Trakt',mal:'MyAnimeList',anilist:'AniList',simkl:'Simkl',mdblist:'MDBList',seerr:'Seerr'};
    const rows=Object.entries(view.states).filter(([id])=>names[id]);
    const labels={connected:'Connected',disconnected:'Disconnected',expired:'Authorization expired'};
    const account=id=>view.displayNames?.[id]?'Connected as @'+view.displayNames[id]:'Connected';
    const list=at=>choose('Services',rows.map(([id,status])=>names[id]+' · '+(view.unavailable?.includes(id)?'Offline':labels[status])),at,open,{
      back,service:{description:'Sync watch progress and request new titles.',rows:rows.map(([id,status])=>({
        title:names[id],icon:({trakt:'T',simkl:'S',mdblist:'M',mal:'MAL',anilist:'A',seerr:'S'})[id],
        detail:status==='connected'?account(id):labels[status],arrow:status==='connected',
        color:({trakt:'#b3324b',simkl:'#444951',mdblist:'#318574',mal:'#2955ae',anilist:'#236caa',seerr:'#7352b6'})[id]
      }))}});
    function open(i){
      const again=()=>list(i);
      const [id,status]=rows[i];
      if(id==='seerr'&&status==='connected'){
        const settings=()=>choose('Seerr',['Manage Seerr Explore Sections','Sign Out'],0,
          n=>n?requestService('disconnect:seerr',back):exploreSeerr(settings,true),
          {back:again,service:{description:account(id),rows:[
            {icon:'☷',detail:'Show, hide or reorder the rows in Explore.',arrow:true},
            {icon:'×',danger:true}
          ]}});
        return settings();
      }
      if(status==='connected'){
        const update=(command,n)=>requestService(command,back,next=>{
          if(!next.states)return information(names[id],['Could not save this setting.'],{back:settings});
          renderServices(next,back,id,n);
        },settings);
        const enabled=(view.live||view.syncing)?.includes(id);
        const filter=view.libraries?.[id];
        function libraryFilter(mode=filter?.mode||'except',ids=filter?.ids||[],at=0){
          const entries=(source.sectionKeys||[]).map((key,i)=>({key:String(key),label:source.libraries?.[i]}))
            .filter(v=>v.label&&/^[A-Za-z0-9_-]+$/.test(v.key));
          const modes=['except','only'];
          const labels=['Blacklist','Whitelist'];
          const items=mode==='all'?[]:entries.map(({key,label})=>label+' · '+(ids.includes(key)?'On':'Off'));
          choose(names[id]+' · Library Filter',['Mode · '+labels[modes.indexOf(mode)],...items,'Save'],at,n=>{
            if(!n)return libraryFilter(mode==='only'?'except':'only',ids);
            if(n===items.length+1)return update('libraries:'+id+':'+(mode==='except'&&!ids.length?'all':mode)+':'+ids.join(','),options.indexOf('Library Filter'));
            const key=entries[n-1].key;
            libraryFilter(mode,ids.includes(key)?ids.filter(v=>v!==key):[...ids,key],n);
          },{back:settings,service:{description:mode==='only'?'Sync only the selected libraries.':'Sync every library except those selected below.',
            rows:[{title:'Filter mode',modes:labels,mode:modes.indexOf(mode)},...entries.map(e=>({title:e.label,toggle:ids.includes(e.key),icon:'▤'})),{icon:'✓'}]}});
        }
        const trakt=id==='trakt';
        const state=on=>on?'On':'Off';
        const legacy=!enabled&&view.syncing?.includes(id);
        const options=[(trakt?'Real-time scrobbling':'Track progress automatically')+' · '+state(enabled),
          ...trakt?['Sync watched status · '+state(view.traktManual)]:[],...legacy?['Stop Sharing Completed Plays']:[],'Library Filter','Server Filter','Sign Out'];
        const details=options.map((option,n)=>{
          if(n===0)return {title:option.split(' · ')[0],icon:'▶',toggle:!!enabled,
            detail:trakt?'Send play, pause and stop events to Trakt during playback.':'Update '+names[id]+' as you watch.'};
          if(trakt&&n===1)return {title:'Sync watched status',icon:'✓',toggle:!!view.traktManual,
            detail:'Sync items you mark watched or unwatched with Trakt.'};
          if(option==='Library Filter')return {icon:'≡',arrow:true,detail:filter?filter.ids.length+(filter.mode==='only'?' allowed':' blocked'):'All libraries'};
          if(option==='Server Filter')return {icon:'◫',arrow:true,detail:view.blocked?.[id]?.length?view.blocked[id].length+' blocked':'All servers'};
          return {icon:'×',danger:true};
        });
        const settings=()=>choose(names[id],options,Math.min(focus,options.length-1),n=>{
          if(n===0)return update((enabled?'disable:':'progressOn:')+id,n);
          if(trakt&&n===1)return update(view.traktManual?'manualOff:trakt':'manualOn:trakt',n);
          if(options[n]==='Stop Sharing Completed Plays')return requestService('disable:'+id,back);
          if(options[n]==='Library Filter')return libraryFilter();
          if(options[n]==='Server Filter'){
            serverFilter.current=(labels,keys)=>{
              if(!keys.length||keys.length!==labels.length)return information('Server Filter',['No servers available'],{back:settings});
              const show=(blocked,at=0)=>choose('Server Filter',[...labels.map((label,i)=>label+' · '+state(!blocked.includes(keys[i]))),'Save'],at,i=>{
                if(i===labels.length)return update('servers:'+id+':'+blocked.join(','),n);
                show(blocked.includes(keys[i])?blocked.filter(k=>k!==keys[i]):[...blocked,keys[i]],i);
              },{back:settings,service:{description:'Allow tracking on these servers when progress sharing is on.',
                rows:[...labels.map((title,i)=>({title,icon:'◫',toggle:!blocked.includes(keys[i])})),{icon:'✓'}]}});
              show(view.blocked?.[id]||[]);
            };
            return directory('servers',()=>{serverFilter.current=null;settings();});
          }
          return requestService('disconnect:'+id,back);
        },{back:again,service:{description:account(id),rows:details}});
        return settings();
      }
      if(id==='seerr')return connectSeerr(again,back);
      requestService('connect:'+id,back,undefined,again);
    }
    const at=rows.findIndex(([id,status])=>id===selected&&status==='connected');
    if(at>=0)open(at);else list(0);
  }
  const updateRequest=useRef(null);
  useLayoutEffect(()=>()=>updateRequest.current?.abort(),[]);
  function aboutPage(index,back){
    const platform=source.platformName||(Platform.OS==='ios'?(mobile?'iOS':'Apple TV'):(mobile?'Android':'Android TV'));
    const installed=[source.appVersion,platform].filter(Boolean).join(' · ');
    const again=i=>aboutPage(i,back);
    const title=source.appVersion?.includes('-beta.')?'About Felzy Beta':'About Felzy';
    const items=aboutItems(installed,Platform.OS);
    choose(title,items,index,async i=>{
      const returnToAbout=()=>again(i);
      if(i===0)return information(title,[installed,'Your movies, shows and live TV from Plex, Jellyfin and Emby, together in one place.'],{back:returnToAbout});
      if(i===items.length-1){
        const records=require('./third-party.json');
        const sorted=[...records].sort((a,b)=>a[0].localeCompare(b[0]));
        const list=at=>choose('Third-Party Licenses',sorted.map(([name,paths])=>name+' · '+paths.split('\n')[0].split('/').pop()),at,n=>{
          const [name,paths,text]=sorted[n];
          information(name,[paths,text],{back:()=>list(n)});
        },{back:returnToAbout});
        return list(0);
      }
      if(!web)return;
      const controller=new AbortController();
      updateRequest.current=controller;
      const timer=setTimeout(()=>controller.abort(),12000);
      information('Checking for Updates',['Contacting GitHub…'],{back:()=>{
        updateRequest.current=null;
        controller.abort();
        returnToAbout();
      }});
      try{
        const response=await fetch('/releases',{signal:controller.signal});
        if(!response.ok)throw Error();
        const {available,newer}=releaseInfo(await response.json(),source.appVersion);
        if(updateRequest.current!==controller)return;
        if(i===1)return information(newer?'Update Available':'Up to Date',
          [installed,'Latest release · '+available[0].version,available[0].notes||'No release notes.'],{back:returnToAbout});
        const list=at=>choose('Release Notes',available.map(v=>v.version),at,n=>
          information(available[n].version,[available[n].notes||'No release notes.'],{back:()=>list(n)}),{back:returnToAbout});
        list(0);
      }catch{
        if(updateRequest.current===controller)information('Could Not Check Releases',
          [installed,'Check your connection and try again later.'],{back:returnToAbout});
      }finally{
        clearTimeout(timer);
        if(updateRequest.current===controller)updateRequest.current=null;
      }
    },{anchor:'profile',back});
  }
  function settingsPage(page='Settings',index=0,current=preferences) {
    trace(page);
    if(page==='About')return aboutPage(0,()=>settingsPage('Settings',pages.Settings.filter(Boolean).findIndex(v=>v.go==='About'),current));
    const entries=pages[page].filter(v=>v&&!(v.key==='episodePoster'&&current.homeArtwork==='Thumbnails')&&!(Platform.OS==='android'&&['cache','cacheBack'].includes(v.key)&&current.androidCacheMode==='Automatic')&&!(v.key==='trackScope'&&!current.remember)&&!(v.manualFormat&&current.autoFormats)&&!(current.onlyDirect&&['quality','videoDelivery','encode','directAudio'].includes(v.key)));
    const parent=Object.keys(pages).find(name=>pages[name].some(v=>v&&v.go===page))||'Settings';
    const back=()=>page==='Settings'?run('account'):settingsPage(parent,Math.max(0,pages[parent].filter(Boolean).findIndex(v=>v.go===page)),current);
    const localize=translator(current.appLocale);
    choose(localize(titleCase(page)),entries.map(v=>localize(v.title)),index,i=>{
      const {go,key,choices,title}=entries[i];
      const again=(values=current)=>settingsPage(page,i,values);
      const save=value=>{
        const next={...current,[key]:value};
        if(key==='skipIntroMode'||key==='skipCreditsMode')next[key.slice(0,-4)]=value==='Automatic';
        if(key==='resumeMusic'&&!value){next.musicSession='';next.musicQueue='';}
        if(key==='maxVolume')next.volume=Math.min(next.volume,value);
        if(Platform.OS==='android'&&['debBand','interpolation','dither','toneMap','targetPeak'].includes(key)&&value!==defaults[key])next.directSurface=false;
        if(key==='hdr'&&!value&&Platform.OS==='android') next.directSurface=false;
        if(key==='directSurface'&&value&&Platform.OS==='android') next.hdr=true;
        savePreferences(next);
        again(next);
      };
      if(key==='text'){
        const custom=isHexColor(current.text);
        const selected=custom?choices.length:Math.max(0,choices.indexOf(current.text));
        const labels=[...choices.map(localize),localize('Custom color')+(custom?' · '+current.text:'')];
        const open=()=>choose(localize(title),labels,selected,n=>{
          if(n<choices.length)return save(choices[n]);
          promptText(localize(title),'#RRGGBB',open,raw=>{
            const color='#'+raw.trim().replace(/^#/,'').toUpperCase();
            if(!isHexColor(color))return information(localize('Invalid color'),['#RRGGBB'],{back:open});
            save(color);
          });
        },{anchor:'profile',back:()=>again(),checked:selected,swatches:[...choices.map(subtitleColor),custom?current.text:null]});
        return open();
      }
      if(key==='audio'||key==='subtitle'||key==='subtitleSearch')return languagePicker(title,choices,choices.indexOf(current[key]),
        n=>save(choices[n]),{anchor:'profile',back:()=>again()});
      if(key==='volume')return choose(title,choices.filter(v=>v<=current.maxVolume).map(v=>v+'%'),Math.max(0,choices.indexOf(current.volume)),n=>save(choices[n]),{anchor:'profile',back:()=>again(),checked:choices.indexOf(current.volume)});
      if(choices) return choose(localize(title),choices.map(v=>entries[i].labels?entries[i].labels[v]:v==='Profile 8.1'?'Convert Profile 7 to 8.1':key==='targetPeak'&&v===0?'Auto':key==='startup'?String(v):localize(titleCase(String(v)))+(entries[i].unit||'')),Math.max(0,choices.indexOf(current[key])),
        n=>save(choices[n]),{anchor:'profile',back:()=>again(),checked:Math.max(0,choices.indexOf(current[key]))});
      if(key==='reportCrashes'&&!current[key])return choose('Send app error reports to Felzy?',['Cancel','Enable Reports'],0,
        n=>n?save(true):again(),{back:()=>again(),rule:'Includes error category, platform and app version. No media or account details.'});
      if(key) return save(!current[key]);
      if(go==='Account preferences') return directory('accountprefs',()=>again());
      if(pages[go]) return settingsPage(go,0,current);
      const info=(heading,lines)=>information(titleCase(heading),lines,{anchor:'profile',back:()=>again()});
      if(go==='introTitles'||go==='creditTitles') {
        const draft={title,value:current[go],back:()=>{editConfig(null);again();}};
        draft.change=v=>{draft.value=v;};
        draft.save=()=>{
          if(!chapterRule(draft.value))return editConfig({...draft,error:true});
          editConfig(null);
          const next={...current,[go]:draft.value.trim()};
          savePreferences(next);again(next);
        };
        return choose(title,['Edit'],0,()=>editConfig(draft),{rule:current[go],anchor:'profile',back:()=>again()});
      }
      if(go==='audioDevice')return choose('Audio Output Device',['System Default','Custom mpv Device'],current.audioDevice?1:0,i=>{
        const apply=audioDevice=>{const next={...current,audioDevice};savePreferences(next);again(next);};
        if(!i)return apply('');
        return promptText('Audio output device','Enter the device ID from mpv --audio-device=help',()=>again(),raw=>{
          const id=raw.trim();
          if(!validAudioDevice(id))return information('Invalid device ID',['Use the driver and device ID shown by mpv.'],{back:()=>again()});
          apply(id);
        });
      },{back:()=>again(),rule:current.audioDevice||'System default'});
      if(go==='relayUrl')return choose(localize('Watch Together Relay'),[localize('Public Relays'),localize('Custom HTTPS Relay')],current.relayUrl?1:0,i=>{
        const apply=relayUrl=>{const next={...current,relayUrl};savePreferences(next);again(next);};
        if(!i)return apply('');
        return promptText('Custom relay','HTTPS base address without credentials or a query string',()=>again(),raw=>{
          const url=raw.trim().replace(/^https:/i,'https:');
          if(!validRelay(url))return information('Invalid relay address',['Enter an HTTPS base address.'],{back:()=>again()});
          apply(url);
        });
      },{back:()=>again(),checked:current.relayUrl?1:0});
      if(go==='shortcuts'){
        const keys=shortcutMap(current.shortcuts),actions=Object.keys(keys);
        const apply=shortcuts=>{const next={...current,shortcuts:JSON.stringify(shortcuts)};savePreferences(next);again(next);};
        return choose('Keyboard Shortcuts',[...actions.map(k=>({full:'Fullscreen',toggle:'Play / Pause',playbackInfo:'Advanced Playback Information',nextAudio:'Next Audio Track',nextSubtitle:'Next Subtitle'}[k]||titleCase(k))+' · '+(keys[k]||'Unassigned')),'Restore Defaults'],0,i=>{
          if(i===actions.length)return apply({});
          return promptText('Keyboard shortcut','Enter one letter or digit',()=>again(),raw=>{
            const key=raw.trim().toUpperCase();
            if(!/^[A-Z0-9]$/.test(key)||actions.some(k=>k!==actions[i]&&keys[k]===key))
              return information('Choose another key',['Use an unused letter or digit.'],{back:()=>again()});
            apply({...keys,[actions[i]]:key});
          });
        },{back:()=>again()});
      }
      if(page==='Custom palette'){
        const apply=color=>{
          const next={...current,[go]:color,theme:'Custom'};
          savePreferences(next);again(next);
        };
        const colors=[current[go],defaults[go],'#000000','#15171C','#272B35','#606A80','#FFFFFF','#D2D7E0','#FFA245','#F56E82','#9477FF','#4CB8FF','#49D69B'];
        const swatches=[...new Set(colors.map(c=>c.toUpperCase()))];
        const open=()=>choose(localize(title),[localize('Custom color'),...swatches],1,n=>{
          if(n)return apply(swatches[n-1]);
          promptText(localize(title),current[go]+' · #RRGGBB',open,raw=>{
            const color=raw.trim();
            if(!/^#[0-9a-f]{6}$/i.test(color))return information(localize('Invalid color'),['#RRGGBB'],{back:open});
            apply(color.toUpperCase());
          });
        },{back:()=>again(),checked:1,swatches:[null,...swatches]});
        return open();
      }
      if(go==='shaderPresets'){
        const list=shaderPresets(current.shaderPresets),back=()=>again();
        const store=rows=>{const next={...current,shaderPresets:JSON.stringify(rows)};savePreferences(next);again(next);};
        return choose('Custom Shader Presets',['Save Current Video Settings',...list.map(row=>row.name)],0,i=>{
          if(!i){
            if(list.length>=8)return information('Eight presets saved',['Delete a preset to make space.'],{back});
            return promptText('Save preset','Name this shader, scaler, debanding, dithering and lighting combination',back,raw=>{
              const name=raw.trim().slice(0,40);
              if(!name||list.some(row=>row.name===name))return information('Choose a unique preset name',[],{back});
              const {globalShader,scaler,debBand,dither,ambient}=current;
              store([...list,{name,globalShader,scaler,debBand,dither,ambient}]);
            });
          }
          const row=list[i-1];
          choose(row.name,['Cancel','Apply','Delete'],0,n=>{
            if(!n)return back();
            if(n===2)return store(list.filter(other=>other!==row));
            const {globalShader,scaler,debBand,dither,ambient}=row;
            const next={...current,globalShader,scaler,debBand,dither,ambient};
            if(Platform.OS==='android'&&(debBand||dither))next.directSurface=false;
            savePreferences(next);again(next);
          },{back,rule:[row.ambient?'Ambient Lighting':row.globalShader,row.scaler].join(' · ')});
        },{back});
      }
      if(go==='mpvPresets'){
        let list=[];
        try{
          list=JSON.parse(current.mpvPresets).filter(p=>typeof p?.name==='string'&&typeof p.value==='string'&&
            p.value.length<=768&&p.value.split('\n').every(validMpvLine)).slice(0,8);
        }catch{}
        const back=()=>again();
        const store=items=>{
          const next={...current,mpvPresets:JSON.stringify(items)};
          savePreferences(next);again(next);
        };
        return choose('mpv Presets',['Save Current Configuration',...list.map(p=>p.name)],0,i=>{
          if(!i){
            if(!current.mpvConfig)return information('No configuration',['Edit mpv.conf before saving a preset.'],{back});
            if(list.length>=8)return information('Eight presets saved',['Delete a preset to make space.'],{back});
            return promptText('Save preset','Enter a unique name',back,raw=>{
              const name=raw.trim().slice(0,40);
              if(!name||list.some(p=>p.name===name))return information('Choose a different name',['Enter a unique preset name.'],{back});
              store([...list,{name,value:current.mpvConfig}]);
            });
          }
          const preset=list[i-1];
          return choose(preset.name,['Cancel','Apply','Delete'],0,k=>{
            if(!k)return back();
            if(k===2)return store(list.filter(p=>p!==preset));
            const next={...current,mpvConfig:preset.value};
            savePreferences(next);again(next);
          },{back});
        },{back});
      }
      if(go==='mpvConfig') {
        const draft={value:current.mpvConfig||'',back:()=>{editConfig(null);again();}};
        draft.change=v=>{draft.value=v;};
        draft.save=()=>{
          const lines=draft.value.split(/\r?\n/).map(v=>v.trim()).filter(v=>v&&!v.startsWith('#'));
          if(lines.some(v=>!validMpvLine(v))) return editConfig({...draft,error:true});
          const next={...current,mpvConfig:lines.join('\n')};
          editConfig(null);savePreferences(next);again(next);
        };
        editConfig(draft);
        return;
      }
      if(go==='appIcon') return choose('App Icon',['Default',Platform.OS==='android'?'Felzy Framed':'Felzy Classic'],source.framedIcon?1:0,n=>{
        dispatch('appIcon:'+n);
        again();
      },{anchor:'profile',back:()=>again()});
      if(go==='favorites') return loadGuide(0,0,again);
      if(go==='frames'){
        if(Platform.OS==='android'){again();return dispatch('frameReport');}
        const [text]=frames.pages();
        if(!text)return information('Playback diagnostics',['Play a video first.'],{back:()=>again()});
        const codes=frames.pages(450);
        const show=n=>information('Scan report '+(n+1)+' of '+codes.length,[],{
          qr:codes[n],back:menu,step:delta=>show((n+codes.length+delta)%codes.length)
        });
        function menu(){
          choose('Playback Diagnostics',['View report',web?'Save CSV':mobile?'Save or share':'Share by QR code',
            ...(web?['Share by QR code']:[])],0,index=>{
            if(!index)return information('Playback report',text.split('\n'),{back:menu});
            if(index===2||(!web&&!mobile))return show(0);
            menu();
            if(web){
              const a=document.createElement('a');
              a.href=URL.createObjectURL(new Blob([text.slice(text.indexOf('\n')+1)],{type:'text/csv'}));
              a.download='felzy-frames.csv';
              a.click();
              setTimeout(()=>URL.revokeObjectURL(a.href),30000);
            }else Share.share({message:text}).catch(()=>information('Sharing unavailable',['Try again.'],{back:menu}));
          },{anchor:'profile',back:()=>again()});
        }
        return menu();
      }
      if(go==='logs') return info('Session log',memory.current.get('events')||['No events recorded']);
      if(go==='device') return info('Device information',['Display · '+Math.round(width)+' × '+Math.round(height),
        'Platform · '+(web?'Windows':Platform.OS==='ios'?(mobile?'iOS':'tvOS'):mobile?'Android':'Android TV'),
        'Server · '+source.name+' · '+libraries.length+' libraries',
        'View · '+titleCase(source.view||'Home')+' · '+rows.length+' rows']);
      if(go==='exportSettings'){
        const text=exportPreferences(current,Platform.OS,mobile);
        if(web){
          const a=document.createElement('a');
          a.href=URL.createObjectURL(new Blob([text],{type:'application/json'}));
          a.download='felzy-settings.json';
          a.click();
          setTimeout(()=>URL.revokeObjectURL(a.href),30000);
          return again();
        }
        if(mobile){
          again();
          return Share.share({message:text}).catch(()=>info('Export unavailable',['Try again.']));
        }
        const pages=text.match(/.{1,450}/g);
        const show=n=>information('Settings '+(n+1)+' of '+pages.length,[],{
          qr:pages[n],back:()=>again(),step:pages.length>1?delta=>show((n+pages.length+delta)%pages.length):undefined
        });
        return show(0);
      }
      if(web&&go==='previousDevice'){
        return fetch('/previous-device',{method:'POST'}).then(async res=>{
          if(!res.ok)throw Error();
          const incoming=await res.json();
          if(incoming===null)return again();
          const changed=Object.keys(incoming).filter(k=>current[k]!==incoming[k]);
          if(!changed.length)return info('Settings',['No compatible changes.']);
          choose('Import '+changed.length+' beta 5 settings?',['Cancel','Import'],0,n=>{
            const next=n?{...current,...incoming}:current;
            if(n)savePreferences(next);
            again(next);
          },{back:()=>again()});
        }).catch(()=>info('Import unavailable',['Choose the beta 5 plezy.db file.']));
      }
      if(go==='importSettings'){
        const load=text=>{
          try{
            const next=importPreferences(text,current,Platform.OS,mobile);
            const changes=Object.keys(next).filter(k=>next[k]!==current[k]).length;
            if(!changes)return info('Settings',['No compatible changes.']);
            choose('Apply '+changes+' settings changes?',['Cancel','Apply'],0,n=>{
              if(n)savePreferences(next);
              again(n?next:current);
            },{back:()=>again()});
          }catch{return info('Invalid settings',['Choose a Felzy settings export.']);}
        };
        if(web){
          again();
          const file=document.createElement('input');
          file.type='file';file.accept='.json';
          file.onchange=async()=>{
            const data=file.files[0];
            if(data&&data.size<=16384)load(await data.text().catch(()=>''));
            else load('');
          };
          return file.click();
        }
        return promptText('Import settings','Paste the full Felzy settings export. Join QR pages in order.',()=>again(),load);
      }
      if(['backup','restore','deleteBackup'].includes(go)) {
        if(go!=='backup'&&!current.backup) return info('Settings Backup',['No saved copy on this device']);
        const prompt=go==='backup'?(current.backup?'Replace saved copy?':'Save current settings?'):go==='restore'?'Restore saved settings?':'Delete saved copy?';
        return choose(prompt,['Cancel','Confirm'],0,yes=>{
          if(!yes) return again();
          const {backup,...values}=current;
          const next=go==='restore'?preferencesFor({...JSON.parse(backup),backup},Platform.OS,mobile):{...values,backup:go==='backup'?JSON.stringify(values):''};
          savePreferences(next);
          again(next);
        },{anchor:'profile',back:()=>again()});
      }
      if(go==='clearImages') {
        memory.current.delete('reopen');
        dispatch('clearImages');
        return;
      }
      if(go==='reset') return choose('Reset settings?',['Cancel','Restore Defaults'],0,n=>{
        const reset=preferencesFor({backup:current.backup},Platform.OS,mobile);
        if(n) savePreferences(reset);
        again(n?reset:current);
      },{anchor:'profile',back:()=>again()});
      if(go==='back') return back();
      if(go==='editHome') return editHome(excludedSections,0,undefined,0,()=>again());
      if(go==='edit') return editLibraries(hidden,0,()=>again());
      if(go==='offline') return dispatch('offline');
      if(go==='downloadFolder') return download();
      if(go==='Services') return requestService('list',()=>again());
      if(go==='profiles') return directory('profiles',()=>again());
      if(go==='refresh') {
        again();
        return dispatch('refreshLibraries');
      }
      run(go);
    },{page,entries,anchor:'profile',back});
  }
  useLayoutEffect(()=>{
    const savedMusic=memory.current.get(musicKey);
    if(savedMusic&&source.musicSections?.includes(savedMusic.section)){
      memory.current.delete(musicKey);
      const queue=memory.current.get('nowPlaying');
      if(queue?.key===musicKey){
        memory.current.delete('nowPlaying');
        if(queue.next!=null&&queue.tracks[queue.next]){
          queue.current=queue.next;
          return void playQueue(queue,savedMusic);
        }
        rememberQueue(queue);
      }
      return void musicShow(savedMusic,()=>setPicker(null));
    }
    if(memory.current.delete('returnToServers')&&source.serverLabels){
      return void manageServers(source.serverLabels,undefined,source.serverLabels.length);
    }
    if(source.linkedDetails&&source.homeLookup&&source.rows[0]?.items[0]&&
       memory.current.get('openedHomeLookup')!==source.homeLookup){
      memory.current.set('openedHomeLookup',source.homeLookup);
      setPicker(null);
      showDetails(source.rows[0].items[0]);
      return;
    }
    if(source.homeVisit&&(source.homeLookup||source.scope.startsWith('/lookup/'))&&source.rows[0]?.items[0]&&!panel&&
       memory.current.get('openedHomeLookup')!== (source.homeLookup||source.scope)){
      if(source.homeLookup)memory.current.set('openedHomeLookup',source.homeLookup);
      activate(source.rows[0].items[0]);
      return;
    }
    if(source.view!=='home'||memory.current.has('started')) return;
    memory.current.set('started',true);
    if(preferences.ask) return directory('profiles');
    const index=libraries.indexOf(preferences.startup);
    if(index>=0&&preferences.startup!=='Home') run('library:'+index);
  },[source.scope,source.homeLookup]);
  function trace(event) {
    if(!preferences.debug) return;
    const log=memory.current.get('events')||[];
    memory.current.set('events',[new Date().toLocaleTimeString()+'  '+event,...log.slice(0,49)]);
  }
  async function download(id,show) {
    const token={};
    memory.current.set('download',token);
    choose(id?'Downloading Original File':'Download Folder',['Dismiss'],0,()=>memory.current.delete('download'));
    try {
      const res=await fetch('/download',{method:'POST',body:JSON.stringify({id,show})});
      if(!res.ok) throw Error();
      const result=await res.json();
      if(memory.current.get('download')===token) information('Downloads',[result.message]);
    } catch {
      if(memory.current.get('download')===token) information('Downloads',['Could Not Complete Download']);
    }
  }
  function run(action,peek=false) {
    if(action==='back'&&!picker&&!panel&&returnToSeerr())return;
    if(!peek&&/^(home|account|library:|explore|guide|search|term:)/.test(action))memory.current.delete('seerrReturn');
    trace('Navigation · '+source.view);
    setTool(-1);
    if(!peek)setDetailTab(null);
    if(!peek&&panel&&action!=='room') {setPanel(null);setRelated(-1);}
    if(['account','downloads','room'].includes(action)) {
      const options=['Switch Profile','Watch Together','Downloads','Edit Home Sections','Manage Servers','Settings','My Lists'];
      if(source.localProfiles&&!source.homeVisit)options.push('Local profiles');
      if(source.homeServers)options.push('Home sources');
      if(source.homeVisit)options.splice(options.indexOf('Switch Profile'),1);
      const selectProfileOption=item=>{
      if(item==='Local profiles')return dispatch('localProfiles');
      if(item==='Home sources')return homeSources();
      if(item==='My Lists') return lists();
      if(item==='Edit Home Sections') return editHome(excludedSections,0,undefined,0,()=>run('account'));
      if(item==='Settings') return run('settings');
      if(item==='Watch Together'&&source.nativePlayer)return dispatch('watchRoom');
      if(item==='Watch Together'&&!web){
        const back=()=>panel?setPicker(null):run('account');
        const arm=code=>choose('Share Title and Playback State?',[
          'Cancel',code?'Join on Next Video':'Host on Next Video'
        ],0,j=>{
          if(!j)return back();
          memory.current.set('roomIntent',{code,scope:layoutKey,until:Date.now()+300000});
          choose('Watch Together',[subject?'Play This Video':'Choose a Video Within 5 Minutes','Cancel'],0,n=>{
            if(n)memory.current.delete('roomIntent');
            else if(subject)play(subject.resumable||subject.resume?'resume':'play');
          },{back:()=>memory.current.delete('roomIntent')});
        },{back,anchor:'profile'});
        return choose('Watch Together',['Host a Room','Join a Room',...(memory.current.has('roomIntent')?['Cancel Room']:[])],0,j=>{
          if(j===2){memory.current.delete('roomIntent');return back();}
          if(!j)return arm('');
          const draft={title:'Room Code',room:true,search:true,value:'',back:()=>{editConfig(null);back();}};
          draft.change=v=>{draft.value=v;};
          draft.save=()=>{
            const code=draft.value.replace(/[\s-]/g,'').toUpperCase();
            if(!/^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{6}$/.test(code)){
              draft.error=true;return editConfig({...draft});
            }
            editConfig(null);arm(code);
          };
          return editConfig(draft);
        },{anchor:'profile',back});
      }
      if(item==='Downloads'&&source.localCopies)return localCopies();
      if(item==='Downloads'&&source.nativePlayer) return dispatch('downloads');
      if(item==='Switch Profile'||item==='Manage Servers') return directory(item==='Switch Profile'?'profiles':'servers',()=>run('account'));
      information(item==='Downloads'?'Downloads':'Watch Together',[item==='Downloads'?'No downloads on this device':'Unavailable in this build'],{back:()=>run('account')});
      };
      if(action!=='account')return selectProfileOption(action==='downloads'?'Downloads':'Watch Together');
      return choose(profile,options.map(tr),0,i=>selectProfileOption(options[i]),{anchor:'profile',profile:true,peek});
    }
    if(action==='search'&&recent.length) return choose('Recent Searches',['New Search',...recent,'Clear Recent Searches'],0,i=>{
      if(!i) return dispatch('search');
      if(i<=recent.length) return dispatch('term:'+recent[i-1]);
      patchLayout({recent:[]});
    });
    const selectedLibrary=/^(library|section):([a-zA-Z0-9_-]+)$/.exec(action);
    if(selectedLibrary){
      const index=selectedLibrary[1]==='library'?Number(selectedLibrary[2]):source.sectionKeys?.indexOf(selectedLibrary[2]);
      if(musicSection(index))return musicLibrary(source.sectionKeys[index],()=>setPicker(null));
    }
    if(action==='libraryServer')return directory('servers');
    if(action.startsWith('serverGroup:')){
      const group=groups?.[Number(action.split(':')[1])];
      if(!group)return;
      return choose(group.label,group.items.map(v=>v.title),0,i=>run(group.items[i].action),
        {anchor:'profile',peek,libraryPicker:mobile,back:mobile?()=>run('libraryGroup'):undefined});
    }
    if(action==='libraryGroup'&&serverNav?.length)
      return choose('Servers',serverNav.map(g=>g.title),0,i=>run(serverNav[i].action),{libraryPicker:mobile});
    if(action==='libraryGroup') {
      const active=mobile&&!epg&&source.view==='collection'
        ?shortcuts.find(v=>v.action==='library:'+source.libraryIndex):null;
      const choices=active?[active,...shortcuts.filter(v=>v!==active)]:shortcuts;
      const start=mobile?(active?0:-1):Math.max(0,choices.findIndex(v=>v.action==='library:'+libraryIndex));
      return choose(source.name+' Libraries',choices.length?choices.map(v=>v.title):['Edit Libraries'],
        start,i=>run(choices[i]?.action||'edit'),{anchor:'profile',libraryPicker:mobile});
    }
    if(action==='edit') return editLibraries(hidden,0,undefined,peek);
    if(action==='guide') return loadGuide();
    if(action.startsWith('seerrTitle:')){
      const item=source.rows.flatMap(r=>r.items).find(t=>t.action===action);
      if(item?.seerr)return requestTitle(item.seerr,()=>setPicker(null));
      return;
    }
    if(action==='explore'&&source.scope==='seerr')return setPicker(null);
    if(action==='explore'&&hasSeerr)return exploreSeerr(()=>setPicker(null));
    if(action==='settings') return settingsPage();
    if(action.startsWith('item:')||action.startsWith('visit:')) {
      const item=rows.flatMap(group=>group.items).find(v=>v.action===action);
      if(item) return activate(item);
    }
    if(action!=='back' && pos.current.row<0 && rows.length)
      commit({row:0,indices:pos.current.indices,tab:0});
    dispatch(action);
  }
  const enriched=panel&&source.owner===panel.art;
  const extras=enriched&&source.extras?.length>0;
  const peers=extras?source.extras:panel?(source.rows.find(g=>g.items.some(v=>v.action===panel.action))?.items||[])
    .filter(v=>v.art!=null&&v.action!==panel.action):[];
  const openPeer=item=>extras?dispatch(item.action):activate(item);
  function update(changes) {
    const next={...prefs,...changes};
    memory.current.set(prefKey,next);
    setPrefs(next);
    setTool(-1);
    commit({...cursor,row:0,indices:rows.map(()=>0)});
  }
  function facet(name,key,genreView=false) {
    const all=source.rows.flatMap(r=>r.items);
    const options=[...new Set(all.flatMap(item=>values(item,key)))].sort((a,b)=>a.localeCompare(b));
    choose(name,['All',...options],0,i=>{
      const filters={...prefs.filters};
      if(i) filters[key]=options[i-1]; else delete filters[key];
      update({filters,...(genreView?{view:i?'Genres':'Browse'}:{})});
    });
  }
  function filters() {
    const all=source.rows.flatMap(r=>r.items);
    const available=Object.entries(categories).filter(([,key])=>all.some(v=>values(v,key).length));
    const labels=['Clear all','Unwatched','Watched','In progress',...available.map(([name,key])=>name+(prefs.filters[key]?' · '+prefs.filters[key]:''))];
    if(source.canLoadStreams) labels.push('Load Media Details');
    choose('Filters',labels,0,i=>{
      if(labels[i]==='Load Media Details') return dispatch('streams');
      if(!i) update({filters:{},...(prefs.view==='Genres'?{view:'Browse'}:{})});
      else if(i<4) update({filters:{...prefs.filters,status:labels[i]}});
      else facet(...available[i-4]);
    });
  }
  function sortMenu() {
    const all=source.rows.flatMap(r=>r.items);
    const names=['Server order',...Object.keys(sortKeys).filter(name=>name==='Title'||all.some(v=>values(v,sortKeys[name]).length)),'Random'];
    if(source.canLoadStreams) names.push('Load Media Details');
    choose('Sort',names,0,i=>{
      if(names[i]==='Load Media Details') return dispatch('streams');
      const sort=names[i];
      if(!i||sort==='Random') return update({sort});
      choose(sort,['Ascending','Descending'],0,d=>update({sort,descending:!!d}));
    });
  }
  useLayoutEffect(()=>{
    if(source.playlists?.length===0){information('Playlists',['No video playlists']);return;}
    if(source.playlists) choose('Playlists',source.playlists,0,i=>{
      if(source.playlists[i]) dispatch('playlist:'+i);
    });
  },[source.playlists]);
  function views() {
    if(serverView) return choose('Library content',[serverView,'Browse'],0,i=>{if(i===1)run('back');});
    const names=['Recommended','Browse','Collections',...(source.name==='Plex'?['Playlists']:[]),'Genres'];
    choose('Library content',names,Math.max(0,names.indexOf(prefs.view)),i=>{
      if(['Recommended','Collections'].includes(names[i])&&source.query&&source.providerTools) return dispatch(names[i].toLowerCase());
      if(names[i]==='Playlists') return web?dispatch('playlists'):directory('playlists');
      if(names[i]==='Genres') return facet('Genre','genres',true);
      const filters={...prefs.filters};
      if(prefs.view==='Genres') delete filters.genres;
      update({view:names[i],filters,sort:'Server order',descending:false});
    });
  }
  const tools=[
    source.searchTerm?[prefs.filters.mediaType?titleCase(prefs.filters.mediaType):'All Types',()=>{
      const types=[...new Set(updated.flatMap(g=>g.items.map(v=>v.kind)).filter(Boolean))];
      const selectedType=types.indexOf(prefs.filters.mediaType)+1;
      choose('Search '+source.name,['All Types',...types.map(t=>t[0].toUpperCase()+t.slice(1))],selectedType,i=>{
        const filters={...prefs.filters};if(i)filters.mediaType=types[i-1];else delete filters.mediaType;
        update({filters});
      },{checked:selectedType});
    }]:[serverView||prefs.view,views],
    [filter?'Filters · '+filter:'Filters',filters],
    [prefs.sort&&prefs.sort!=='Server order'?prefs.sort:'Sort',sortMenu],
    ['Shuffle',()=>update({sort:'Random'})],
    ['Refresh',()=>source.query?dispatch('query:0:0:0'):dispatch('refresh')]
  ];
  function applyTool(i) {
    if(i<3) setTool(i);
    tools[i][1]();
  }
  const pendingLetter=useRef(-1),beforeFill=useRef(null);
  useLayoutEffect(()=>{
    const art=rows[cursor.row]?.items[cursor.indices[cursor.row]]?.art;
    const previous=beforeFill.current;
    beforeFill.current=source.filling?{scope:model.scope,art}:null;
    if(source.filling||!grid||rail>=0||previous?.scope!==model.scope||previous?.art==null||previous.art===art) return;
    // Local sorting can move the selected title when the rest of the catalog arrives.
    const row=rows.findIndex(r=>r.items.some(item=>item.art===previous.art));
    if(row<0) return;
    const indices=cursor.indices.slice();
    indices[row]=rows[row].items.findIndex(item=>item.art===previous.art);
    commit({...cursor,row,indices});
  },[source.filling,rows,cursor.row,cursor.indices,rail,model.scope]);
  function jump(i) {
    if(source.filling&&!targets.some(t=>t.letter===letters[i])) return false;
    const target=targets.find(t=>t.letter===letters[i])||targets.find(t=>letters.indexOf(t.letter)>i)||targets[targets.length-1];
    if(!target) return;
    const indices=cursor.indices.slice();
    indices[target.row]=target.column;
    setTool(-1);
    commit({...cursor,row:target.row,indices});
  }
  useLayoutEffect(()=>{
    if(rail<0) {pendingLetter.current=-1;return;}
    if(!source.filling&&pendingLetter.current===rail) {
      pendingLetter.current=-1;
      jump(rail);
      setRail(-1);
      return;
    }
    if(preferences.letterDelay==='Select only') return;
    const timer=setTimeout(()=>jump(rail),parseFloat(preferences.letterDelay)*1000);
    return ()=>clearTimeout(timer);
  },[rail,targets,preferences.letterDelay,source.filling]);
  function toggleScreen() {
    if(document.fullscreenElement) document.exitFullscreen();
    else document.documentElement.requestFullscreen();
  }
  function selectSeason(i) {
    memory.current.delete(seasonKey);
    if(i===season&&!rows.length)return;
    focusSeason(-1);
    if(i!==season) dispatch('season:'+i);
  }
  function send(key) {
    if(waiting){
      if(key==='back'){
        if(opening.destination==='title')memory.current.delete('seerrTarget');
        if(musicRequest.current?.page.autoPlay!=null){
          musicRequest.current=null;
          memory.current.delete('pendingDirectory');
          if(musicPage)musicShow(musicPage,musicPage.exit);
        }
        setOpening(null);
      }
      return;
    }
    if(picker?.seerr)return addressInput.current?.(key);
    if(musicRail&&musicTab!=null){
      if(key==='back'||key==='right')return closeSidebar();
      if(key==='up'||key==='down')setMusicTab(Math.max(0,Math.min(nav.length-1,musicTab+(key==='up'?-1:1))));
      if(key==='select')musicNavigate(musicTab);
      return;
    }
    if(key==='albumPlay')key=picker?.music?'play':'select';
    if(picker?.music&&['context','play','toggle'].includes(key)){
      if(albumAction(option,key==='context'))return;
      key='select';
    }
    if(key==='back'&&!configEditor&&!picker&&!epg&&!panel&&!expandedShelf&&returnToSeerr())return;
    if(mobile&&key==='back'&&!configEditor&&!picker&&!epg)return panel?closePanel():expandedShelf?.scope===model.scope?setExpandedShelf(null):run('back');
    if(source.scope==='seerr'&&!configEditor&&!picker&&!panel){
      if(searchFocus){
        if(key==='select')searchSeerr();
        else if(key!=='up')setSearchFocus(false);
        return;
      }
      if(row===0&&key==='up')return setSearchFocus(true);
    }
    if(key==='context'){
      if(!configEditor&&!picker&&!epg&&!panel&&row>=0&&tool<0&&rail<0&&selected){
        contextEvents(selected)?.onLongPress?.();
        return;
      }
      key='select';
    }
    if(configEditor) {
      if(key==='back') return configEditor.back();
      if(key==='up') {
        editConfig({...configEditor,focus:-1});
        configInput.current?.focus();
      } else if(['down','left','right'].includes(key)) {
        configInput.current?.blur();
        editConfig({...configEditor,focus:key==='left'?0:1});
      } else if(key==='select') {
        if(configEditor.focus===0) configEditor.back();
        else if(configEditor.focus===1) configEditor.save();
        else configInput.current?.focus();
      }
      return;
    }
    if(picker?.peek){
      if(key==='right'||key==='select'){
        setPicker({...picker,peek:false});setOption(0);return;
      }
      if(key==='back'||key==='left'){setPicker(null);return;}
      if(key!=='up'&&key!=='down')return;
    }else if(picker) {
      if(picker.qr&&picker.step&&['up','down','right'].includes(key))return picker.step(key==='up'?-1:1);
      if(picker.readOnly){
        if(['back','left','select'].includes(key))dismiss();
        if(key==='up'||key==='down')infoScroll.current?.(key==='up'?-1:1);
        return;
      }
      if(picker.about) {if(['select','back','left'].includes(key))dismiss();return;}
      if(option===-1&&picker.back) {
        if(key==='select'||key==='left'||key==='back') dismiss();
        if(key==='down') setOption(0);
        return;
      }
      if(picker.service?.rows[option]?.modes&&['left','right'].includes(key)){
        if(picker.service.rows[option].mode!==(key==='left'?0:1))pick(option);
        return;
      }
      if(picker.music&&['left','right','up','down'].includes(key)){
        const {header,tab}=picker.music;
        if(musicRail){
          if(key==='left'&&(option<header?option===0||option===4:(option-header)%musicColumns===0))return setMusicTab(entryTab);
          if(key==='up'&&(header?option<4:option<musicColumns))return;
        }
        if(option<header){
          if(key==='up')setOption(option===4?tab:-1);
          if(key==='down')setOption(header===5&&option!==4?4:header);
          if(option!==4&&key==='left')setOption(Math.max(-1,option-1));
          if(option!==4&&key==='right')setOption(Math.min(3,option+1));
        }else{
          const pos=option-header;
          if(key==='up')setOption(pos>=musicColumns?option-musicColumns:header===5?4:header?tab:-1);
          if(key==='down')setOption(Math.min(picker.items.length-1,option+musicColumns));
          if(key==='left')setOption(pos%musicColumns?option-1:-1);
          if(key==='right'&&pos%musicColumns<musicColumns-1)setOption(Math.min(picker.items.length-1,option+1));
        }
        return;
      }
      if(picker.editor&&(key==='left'||key==='right')) {
        setButton(v=>Math.max(0,Math.min(2,v+(key==='left'?-1:1))));
        return;
      }
      if(picker.program&&(key==='up'||key==='down')) {
        infoScroll.current?.(key==='up'?-1:1);
        return;
      }
      if(picker.program&&(key==='right'||key==='left')){
        setOption(i=>Math.max(0,Math.min(picker.items.length-1,i+(key==='left'?-1:1))));
        return;
      }
      if(key==='back'||key==='left') dismiss();
      if(key==='select') pick(option);
      if(key==='up'||key==='down') setOption(i=>Math.max(picker.back?-1:0,Math.min(picker.items.length-1,i+(key==='up'?-1:1))));
      return;
    }
    if(epg) {
      if(epg.drawer) {
        if(key==='back'||key==='right')return closeSidebar();
        if(key==='select'){setEpg(null);return run(nav[tab].action);}
        if(key==='up'||key==='down')commit({...cursor,row:-1,tab:Math.max(0,Math.min(nav.length-1,tab+(key==='up'?-1:1)))});
        return;
      }
      if(key==='back') return leaveGuide();
      if(epg.tab!=null) {
        if(key==='select') return guideAction(guideIndices[epg.tab]);
        if(key==='down') setEpg({...epg,tab:null});
        if(key==='left'||key==='right') setEpg({...epg,tab:Math.max(0,Math.min(guideIndices.length-1,epg.tab+(key==='left'?-1:1)))});
        return;
      }
      if(key==='up'&&epg.channel===0) return setEpg({...epg,tab:0});
      if(key==='up'||key==='down') setEpg(prev=>({...prev,channel:Math.max(0,Math.min(prev.channels.length-1,prev.channel+(key==='up'?-1:1)))}));
      if(key==='left'||key==='right') moveGuide(key==='left'?-1:1);
      if(key==='select') programOptions(currentProgram);
      return;
    }
    if(rail>=0) {
      if(key==='up'||key==='down') setRail(Math.max(0,Math.min(26,rail+(key==='up'?-1:1))));
      pendingLetter.current=-1;
      if(key==='select'&&jump(rail)===false) {pendingLetter.current=rail;return;}
      if(key==='left'||key==='back'||key==='select') setRail(-1);
      return;
    }
    if(grid&&!panel&&tool<0&&cursor.row>=0&&key==='right'&&letters.length&&
      rows[cursor.row]&&cursor.indices[cursor.row]===rows[cursor.row].items.length-1) return setRail(Math.max(0,letters.indexOf(currentLetter)));
    if(grid&&!panel&&tool<0&&!rows.length&&(key==='up'||key==='select')) {setTool(1);return;}
    if(!panel&&grid&&tool>=0) {
      if(key==='select') applyTool(tool);
      if(key==='back'&&!rows.length) return run('back');
      if(key==='back'||(key==='down'&&(rows.length||!source.query))) {setTool(-1);if(!rows.length&&filter)update({filters:{}});}
      if(key==='left'||key==='right') setTool(Math.max(0,Math.min(tools.length-1,tool+(key==='left'?-1:1))));
      return;
    }
    if(!panel&&grid&&source.view!=='libraries'&&key==='up'&&pos.current.row===0) {setTool(0);return;}
    if(panel&&detailTab!=null) {
      if(key==='right'||key==='back') setDetailTab(null);
      if(key==='up'||key==='down') setDetailTab(Math.max(0,Math.min(nav.length-1,detailTab+(key==='up'?-1:1))));
      if(key==='select') run(nav[detailTab].action);
      return;
    }
    if(panel&&key==='left'&&(related===0||related<0&&choice===0)) {setDetailTab(entryTab);return;}
    if(related>=0&&related<peers.length&&panel) {
      if(key==='select'&&peers[related]) openPeer(peers[related]);
      if(key==='up'||key==='back') setRelated(-1);
      if(key==='left'||key==='right') setRelated(Math.max(0,Math.min(peers.length-1,related+(key==='left'?-1:1))));
      return;
    }
    const onTrack=choice>=primary&&choice<detailStart;
    if(panel&&!narrow&&detailStart>primary) {
      if(key==='down'&&!onTrack) {setChoice(primary);return;}
      if(key==='up'&&onTrack) {setChoice(0);return;}
      if(key==='left'||key==='right') {
        const delta=key==='left'?-1:1;
        if(onTrack)setChoice(Math.max(primary,Math.min(detailStart-1,choice+delta)));
        else if(choice===primary-1&&delta>0)setChoice(detailStart);
        else if(choice===detailStart&&delta<0)setChoice(primary-1);
        else setChoice(Math.max(0,Math.min(actions.length-1,choice+delta)));
        return;
      }
      if(key==='up')return;
    }
    if(panel&&key==='down'&&peers.length&&!narrow) {setRelated(0);return;}
    if(panel) {
      if(key==='back') closePanel();
      else if(key==='select') actions[Math.min(choice,actions.length-1)][1]();
      else if(['left','up','right','down'].includes(key))
        setChoice(n=>Math.max(0,Math.min(actions.length-1,n+(['left','up'].includes(key)?-1:1))));
      return;
    }
    if(integrated) {
      if(tabFocus>=0) {
        if(key==='left'||key==='right') focusSeason(Math.max(0,Math.min(seasons.length-1,tabFocus+(key==='left'?-1:1))));
        if(key==='select'||key==='down') selectSeason(tabFocus);
        if(key==='back') run('back');
        return;
      }
      if(key==='up'&&pos.current.row===0) {focusSeason(season);return;}
    }
    if(key==='back'&&pos.current.row<0&&source.view==='home') {
      if(web) return choose('Exit Felzy?',['Cancel','Exit'],0,i=>{if(i) dispatch('exit');});
      return dispatch('exit');
    }
    const result=navigate(model,pos.current,key);
    if(result.action) run(result.action);
    else commit(result.cursor);
  }
  useLayoutEffect(()=>{
    input.current=send;
    if(memory.current.delete('returnProfile'))run('account');
    function keyboard(e) {
      if(picker?.seerr)return;
      if(configEditor) {if(e.key==='Escape') configEditor.back();return;}
      if(document.querySelector('[data-server-form]')) return;
      if(e.altKey||e.metaKey||e.ctrlKey) return;
      const action=shortcutAction(e.key,preferences.shortcuts);
      if(['playbackInfo','nextAudio','nextSubtitle'].includes(action))return;
      if(action==='full'||(e.key==='Escape'&&document.fullscreenElement)) {
        e.preventDefault();e.stopPropagation();toggleScreen();return;
      }
      const key=action==='toggle'&&!picker?.music?'select':action;
      if(key) { e.preventDefault();e.stopPropagation();if(!e.repeat || key!=='select') send(key); }
    }
    function wheel(e) {
      if(document.querySelector("[data-server-form]")) return;
      if(e.ctrlKey || !(e.deltaX||e.deltaY)) return;
      if(picker?.readOnly||picker?.program){
        if(!e.target.closest?.('[data-testid="info-panel"]')){
          e.preventDefault();
          infoScroll.current?.(e.deltaY<0?-1:1);
        }
        return;
      }
      e.preventDefault();
      const horizontal=Math.abs(e.deltaX)>Math.abs(e.deltaY);
      const delta=horizontal?e.deltaX:e.deltaY;
      const dir=horizontal?(delta>0?'right':'left'):(delta>0?'down':'up');
      const now=Date.now(),last=lastWheel.current;
      const distance=Math.abs(delta)*(e.deltaMode===1?32:e.deltaMode===2?480:1);
      const total=distance+(last.dir===dir&&now-last.time<180?last.rest:0);
      const steps=Math.min(12,Math.floor(total/96));
      lastWheel.current={dir,time:now,rest:total%96};
      for(let i=0;i<steps;i++) {
        if(!panel&&!picker&&!epg&&source.view==='home'&&pos.current.row>=0&&
           ((dir==='up'&&pos.current.row===0)||(dir==='left'&&!pos.current.indices[pos.current.row]))) break;
        send(dir);
      }
    }
    if(web&&!mobile) {
      window.addEventListener('keydown',keyboard,true);
      window.addEventListener('wheel',wheel,{passive:false});
    }
    return ()=>{
      input.current=null;
      if(web) {
        window.removeEventListener('keydown',keyboard,true);
        window.removeEventListener('wheel',wheel);
      }
    };
  });
  const {row,indices}=cursor,tab=musicRail?musicTab:panel&&detailTab!=null?detailTab:cursor.tab;
  const active=Math.max(0,row);
  const selected=rows[active]?.items[indices[active]];
  const first=Math.max(0,active-visible+1);
  const [warmRow,setWarmRow]=useState(null);
  const warmKey=Platform.isTV&&Platform.OS==='ios'&&['home','explore'].includes(source.view)&&!panel?model.scope+':'+active+':'+indices[active]:null;
  React.useEffect(()=>{
    if(!warmKey)return;
    const timer=setTimeout(()=>setWarmRow(warmKey),500);
    return ()=>clearTimeout(timer);
  },[warmKey]);
  const fastGrid=!!gridImage&&grid&&!listMode;
  const buffer=grid&&!fastGrid?preferences.buffer:0;
  // Keep one spare row at either edge. A single scroll only repositions existing
  // tiles. Replenish the spare after the focus ring has reached the screen.
  const spare=fastGrid&&preferences.buffer>0;
  const [settledFirst,setSettledFirst]=useState(first);
  React.useEffect(()=>{
    if(!spare||first===settledFirst)return;
    const timer=setTimeout(()=>setSettledFirst(first),150);
    return ()=>clearTimeout(timer);
  },[spare,first,settledFirst]);
  const gridAnchor=spare&&Math.abs(first-settledFirst)<=1?settledFirst:first;
  const margin=spare?1:buffer;
  const from=Math.max(0,gridAnchor-margin),until=gridAnchor+visible+1+margin;
  // Keep decoded posters within the 24 MiB native cache. Never mount the
  // full offscreen buffer. Start with the nearest unmounted rows.
  React.useEffect(()=>{
    if(!fastGrid||!warmPoster||panel||!preferences.buffer)return;
    const queue=[];
    const budget=Math.max(0,72-columns*(visible+3));
    for(let d=2;d<=preferences.buffer&&queue.length<budget;d++){
      for(const r of [first+visible+d,first-d]){
        for(const item of rows[r]?.items||[]){
          if(item.art!=null&&item.kind!=='episode'&&queue.length<budget)queue.push(item);
        }
      }
    }
    let timer;
    function prime(){
      if(queue.length)warmPoster(queue.shift());
      if(queue.length)timer=setTimeout(prime,100);
    }
    if(queue.length)timer=setTimeout(prime,350);
    return ()=>clearTimeout(timer);
  },[fastGrid,warmPoster,first,visible,columns,rows,preferences.buffer,panel]);
  const frame=(x,y,w,h)=>({position:'absolute',left:x*scale,top:y*scale,width:w*scale,height:h*scale});
  const label=(text,x,y,w,size,color=white,weight='600',lines=1,blurred=false)=>
    blurred?<SpoilerText numberOfLines={lines} style={{...frame(x,y,w,Math.ceil(size*1.35*lines)),
      color,fontSize:size*scale}}>{text}</SpoilerText>:
    <Text numberOfLines={lines} style={{...frame(x,y,w,Math.ceil(size*1.35*lines)),
      color,fontWeight:weight,fontSize:size*scale,lineHeight:Math.round(size*1.28*scale),
      includeFontPadding:false}}>{text}</Text>;
  const repeat=useRef({});
  function stopRepeat() {
    clearTimeout(repeat.current.timer);
    repeat.current.timer=null;
  }
  useLayoutEffect(()=>{
    if(!web)return;
    window.addEventListener('blur',stopRepeat);
    return ()=>{stopRepeat();window.removeEventListener('blur',stopRepeat);};
  },[model.view,panel,picker]);
  function arrowEvents(step) {
    return {
      onPressIn:()=>{
        stopRepeat();
        repeat.current.moved=false;
        const tick=()=>{
          repeat.current.moved=true;
          step();
          repeat.current.timer=setTimeout(tick,110);
        };
        repeat.current.timer=setTimeout(tick,350);
      },
      onPressOut:stopRepeat
    };
  }
  function contextEvents(item,focus) {
    if(item.art==null||!item.action?.startsWith('item:')||item.kind==='collection')return;
    const open=()=>{
      if(picker)return;
      focus?.();
      contextItem.current=item;
      setAudio(null);setSubs(null);setQuick(item);
    };
    return web?{onLongPress:open,onContextMenu:e=>{e.preventDefault();open();}}:{onLongPress:open};
  }
  const press=(name,box,go,children,key,focus,events)=>
    <Pressable key={key} {...events} accessibilityRole="button" accessibilityLabel={name}
      testID={web&&integrated&&!panel&&(key==='fullscreen'||key==='seasonBack'||String(key).endsWith('arrow')||String(key).startsWith('seasonArrow'))?'season-control':undefined}
      focusable={web} onFocus={web&&focus?e=>{if(e.currentTarget.matches(':focus-visible')) focus();}:undefined} onPress={go} style={box}>{children}</Pressable>;
  // Settle focus before requesting full media streams, genres and provider IDs.
  const focus=!grid&&!panel&&!picker&&(row>=0||source.view==='home')?selected?.action:null;
  useLayoutEffect(()=>{
    if(!focus?.startsWith('item:')) return;
    const timer=setTimeout(()=>dispatch(focus.replace('item:','metadata:')),210);
    return ()=>clearTimeout(timer);
  },[focus,source.scope]);
  const base=panel?record:selected;
  const header=source.full&&source.full.art===base?.art?{...base,...source.full}:base;
  // Resolve connected scores on settled Home focus and on details. Late replies
  // cannot follow the user into a different library, profile or title.
  const ratingIds=providerIds(header?.ratingIds||base?.ratingIds||panel?.ratingIds);
  const ratingKind=header?.kind||panel?.kind;
  const ratingData=preferences.scores&&source.servicesAvailable&&['Plex','Jellyfin','Emby'].includes(source.name)&&
    ['movie','show'].includes(ratingKind)&&ratingIds?JSON.stringify({kind:ratingKind,providers:Object.fromEntries(
      Object.entries(ratingIds).filter(([k,v])=>/^(imdb|tmdb|tvdb|mal|myanimelist|anilist|simkl)$/i.test(k)&&/^(tt)?[0-9]{1,15}$/.test(String(v)))
    )}):null;
  const ratingScope=JSON.stringify([source.layoutScope,source.name,source.scope,base?.art,ratingData]);
  const ratingTicket=useRef(null);
  const [community,setCommunity]=useState(null);
  React.useEffect(()=>{
    if((!panel&&!(source.view==='home'&&focus))||!ratingData||ratingData.includes('"providers":{}'))return;
    const cached=memory.current.get('scores:'+ratingScope);
    if(cached&&Date.now()-cached.time<300000){setCommunity(cached);return;}
    const ticket='scores'+Date.now()+Math.random().toString(36).slice(2);
    const timer=setTimeout(()=>{
      if(serviceRequest.current)return;
      ratingTicket.current=ticket;
      dispatch('service:'+ticket+':ratings:'+ratingData);
    },panel?45:170);
    return ()=>{clearTimeout(timer);ratingTicket.current=null;};
  },[ratingScope,!!panel,focus]);
  React.useEffect(()=>{
    const view=source.serviceView;
    if(view?.ratings&&view.ticket===ratingTicket.current){
      const result={scope:ratingScope,ratings:view.ratings,time:Date.now()};
      if(Object.keys(view.ratings).length){
        const stored=[...memory.current.keys()].filter(k=>String(k).startsWith('scores:'));
        if(stored.length>=100)memory.current.delete(stored[0]);
        memory.current.set('scores:'+ratingScope,result);
      }
      setCommunity(result);
    }
    if(view?.states)for(const k of memory.current.keys())if(String(k).startsWith('scores:'))memory.current.delete(k);
  },[source.serviceView]);
  const expanded=musicRail?musicTab!=null:epg?!!epg.drawer:panel?detailTab!=null:tabFocus<0&&row<0&&tool<0&&!epg;
  const sidebarAction=expanded?nav[tab]?.action:null;
  useLayoutEffect(()=>{
    if(picker&&!picker.peek)return;
    if(sidebarAction==='account'||sidebarAction==='edit'||sidebarAction?.startsWith('serverGroup:'))run(sidebarAction,true);
    else if(picker?.peek)setPicker(null);
  },[sidebarAction,groups]);
  const systemBack=expanded&&source.view==='home'&&!picker&&!epg;
  useLayoutEffect(()=>{
    if(Platform.OS!=='ios'||!Platform.isTV||!TVEventControl) return;
    if(systemBack) TVEventControl.disableTVMenuKey();
    else TVEventControl.enableTVMenuKey();
    return ()=>TVEventControl.enableTVMenuKey();
  },[systemBack]);
  const details=!!panel;
  const detailY=101;
  const buttonsY=349;
  const moreY=442;
  const peerWidth=Math.min(310,Math.floor((span-32)/3)),peerHeight=Math.round(peerWidth*9/16);
  const shift=panel&&related>=0?Math.max(0,moreY+35+peerHeight+65-H):0;
  const modeFor=item=>cardArtwork(item.kind,preferences,source.view==='home'&&!panel,episodeRow);
  const wideCard=item=>modeFor(item)==='Thumbnail';
  const posterTitle=item=>episodeRow?(concealed(item)?'Episode':item.caption||item.title):item.kind==='episode'?item.title.split(' · ')[0]:item.title;
  const concealed=item=>hideSpoilersFor(item,preferences);
  const blurPoster=item=>wideCard(item)&&concealed(item);
  function caption(item) {
    if(item.sourceLabel)return item.copies?item.copies.length+' servers · '+item.sourceLabel:item.sourceLabel;
    if(concealed(item)||episodeRow) return '';
    if(item.kind==='episode') return !preferences.episode?'':item.caption||item.title.split(' · ').slice(1).join(' · ');
    return [details&&item.kind==='episode'&&item.caption,preferences.showYear&&item.year,item.edition].filter(Boolean).join(' · ');
  }
  function posterContent(item,w,h,focused=false,ImageArt=Art) {
    const unit=mobile?1:scale;
    const box=mobile?(left,top,width,height)=>({position:'absolute',left,top,width,height}):frame;
    const seriesBadge=item.kind==='show'&&preferences.watched;
    const count=seriesBadge&&preferences.unwatchedCounts&&!item.watched&&item.unwatchedCount>0?String(item.unwatchedCount):'';
    const badgeWidth=count?Math.max(26,12+count.length*8):18;
    const episodeCard=integrated&&item.kind==='episode';
    const inset=mobile?8:episodeCard?0:10;
    const bar=mobile||episodeCard?4:5;
    const track=w-2*inset;
    const progress=item.progress||0;
    const started=progress>0||(mobile&&item.resumable&&item.runtime>0);
    return <>
        {item.more&&<View style={{...box(0,0,w,h),backgroundColor:'#29292e',alignItems:'center',justifyContent:'center'}}><Text style={{color:white,fontSize:18*scale}}>More →</Text></View>}
        {item.art!=null&&<ImageArt blurred={blurPoster(item)} key={String(item.art)+modeFor(item)} preview={wideCard(item)} hero={wideCard(item)&&item.kind!=='episode'} posterMode={modeFor(item)} item={item} style={box(0,0,w,h)}/>}
        {preferences.progress&&started&&<>
          {mobile&&<View pointerEvents="none" style={{...box(0,h*.7,w,h*.3),experimental_backgroundImage:'linear-gradient(to bottom, transparent, rgba(0,0,0,0.6))'}}/>}
          <View testID={focused?'hero-progress':mobile?'poster-progress':undefined} style={{...box(inset,h-inset-bar,track,bar),borderRadius:3*unit,overflow:'hidden',backgroundColor:mobile?'rgba(255,255,255,0.3)':'#555'}}>
            <View style={{...box(0,0,Math.max(mobile?bar:0,track*Math.min(progress,100)/100),bar),borderRadius:mobile?bar/2:0,backgroundColor:white}}/>
          </View>
        </>}
        {(count||(preferences.watched&&item.watched&&(seriesBadge||grid||item.kind==='episode'||item.kind==='movie')))&&<View pointerEvents="none"
          testID="watched-badge" style={{...box(w-badgeWidth-6,6,badgeWidth,18),backgroundColor:white,borderRadius:(count?6:9)*unit,alignItems:'center',justifyContent:'center'}}>
          <Text style={{fontSize:13*unit,fontWeight:'600',color:ink,includeFontPadding:false}}>{count||'✓'}</Text>
        </View>}
    </>;
  }
  function poster(item,x,y,focused,go,focus,key,w=card,h=thumb) {
    const episodeCard=integrated&&item.kind==='episode';
    return press(web&&item.art!=null?'Open '+item.title:item.title,frame(x,y,w,h+41),go,<>
      <View style={{...frame(0,0,w,h),backgroundColor:tile,borderRadius:12*scale,overflow:'hidden'}}>
        <View style={{flex:1,alignItems:'center',justifyContent:'center',padding:5*scale}}>
          <Text numberOfLines={4} style={{fontSize:13*scale,color:white,textAlign:'center'}}>{posterTitle(item)}</Text>
        </View>
        {posterContent(item,w,h,focused,fastGrid?gridImage:Art)}
      </View>
      {focused&&React.createElement(preferences.effects?FocusRing:View,{pointerEvents:'none',style:{...frame(-1,-1,w+2,h+2),borderWidth:2.5*scale,borderColor:palette?.accent||colors[preferences.focus],borderRadius:12*scale}})}
      {episodeCard?preferences.episode&&<View pointerEvents="none" style={{...frame(0,h-29,w,29),borderBottomLeftRadius:10*scale,borderBottomRightRadius:10*scale,backgroundColor:'rgba(0,0,0,.43)'}}>
        {label(item.caption?.match(/E(\d+)/i)?.[1]||String(key+1),8,6,55,13)}
        {item.runtime>0&&!concealed(item)&&label(remaining(item),w-99,7,94,12,white,'500')}
      </View>:label(posterTitle(item),0,h+10,w,13,white,'500')}
      {label(caption(item),0,h+28,w,12,muted,'400')}
    </>,key,focus,contextEvents(item,focus));
  }
  function shelf(group,i) {
    const shows=integrated&&i>0;
    const count=shows?Math.max(3,Math.floor(span/110)):columns;
    const width=shows?Math.floor((span-60-(count-1)*gap)/count):card;
    const height=shows?Math.round(width*1.5):posterHeight;
    const list=group.items,idx=indices[i],start=grid?0:windowStart(idx,list.length,count);
    const wide=item=>!grid&&!episodeRow&&wideCard(item);
    const size=item=>wide(item)?Math.round(height*16/9):width;
    let firstCard=start;
    if(!grid&&list.some(wide)){
      firstCard=idx;
      let used=size(list[idx]);
      while(firstCard>0&&used+gap+size(list[firstCard-1])<=span){
        used+=gap+size(list[--firstCard]);
      }
    }
    let offset=0;
    const y=top+(i-first)*stride;
    function focus(n) {
      focusSeason(-1);
      const next=pos.current.indices.slice();
      next[i]=Math.max(0,Math.min(list.length-1,n));
      setTool(-1);
      commit({...pos.current,row:i,indices:next});
    }
    return <View pointerEvents="box-none" key={i} testID={'shelf-'+i} style={frame(m,y,W-m,shows?height+75:stride)}>
      {!grid&&(!integrated||shows)&&label(group.title+(!shows&&preferences.counts?'  ·  '+list.length:''),0,0,span-92,21,white,'500')}
      {list.slice(firstCard,firstCard+count+(grid?0:warmKey&&warmKey===warmRow?4:1)).map((item,k)=>{
        const n=firstCard+k,x=offset;
        offset+=size(item)+gap;
        if(listMode) {
          const active=row===i&&idx===n&&tool<0&&rail<0;
          return press('Open '+item.title,{...frame(0,0,card,80),backgroundColor:tile,borderRadius:10*scale,
            borderWidth:active?2*scale:0,borderColor:palette?.accent||colors[preferences.focus]},()=>{focus(n);activate(item);},<>
            {item.art!=null&&<Art blurred={blurPoster(item)} preview={wideCard(item)} item={item} posterMode={modeFor(item)} style={frame(6,4,49,69)}/>}
            {label(posterTitle(item),68,13,card-110,17)}
            {label(caption(item),68,42,card-110,14,muted)}
            {preferences.watched&&item.watched&&label('✓',card-34,24,26,18)}
            {preferences.progress&&item.progress>0&&<View style={{...frame(68,68,(card-104)*item.progress/100,3),backgroundColor:white}}/>}
          </>,n,()=>focus(n),contextEvents(item,()=>focus(n)));
        }
        const focused=row===i&&idx===n&&tool<0&&rail<0&&tabFocus<0;
        const paint=()=>poster(item,x,grid?0:34,focused,
          ()=>{focus(n);activate(item);},()=>focus(n),n,size(item),height);
        return fastGrid?<GridTile key={n} item={item} focused={focused} prefs={preferences}
          w={width} h={height} scale={scale} gap={gap} paint={paint}/>:paint();
      })}
      {web&&!grid&&list.length>count&&[-1,1].map((d,j)=>
        press((j?'Next in ':'Previous in ')+group.title,frame(span-76+j*38,-5,36,35),
          ()=>{if(!repeat.current.moved)focus(idx+d);repeat.current.moved=false;},label(j?'›':'‹',10,-4,25,27,(d<0?idx>0:idx+1<list.length)?white:'#555'),d+'arrow',undefined,arrowEvents(()=>focus(pos.current.indices[i]+d))))}
    </View>;
  }
  function glyph(name,size,dark=false) {
    return <Image source={{uri:glyphs[dark?name+'Dark':name]}} resizeMode="contain" style={{width:size*scale,height:size*scale}}/>;
  }
  function icon(action,color,title) {
    if(action.startsWith('serverGroup:')){
      const provider=serverNav[Number(action.split(':')[1])]?.provider;
      return <View pointerEvents="none" style={{...frame(0,0,48,34),alignItems:'center',justifyContent:'center'}}>
        {glyph(['Plex','Emby','Jellyfin'].includes(provider)?provider:'VideoLibrary',19,color===ink)}
      </View>;
    }
    const symbol={home:'Home',explore:'Explore',search:'Search',guide:'LiveTv',libraryServer:'VideoLibrary',edit:'Edit',libraryGroup:'VideoLibrary'}[action]||
      (/movie|film|cinema|video/i.test(title)?'Movie':'Tv');
    return <View style={{...frame(0,0,48,34),alignItems:'center',justifyContent:'center'}}>
      {action==='explore'&&seerrBadge?<View testID="seerr-icon">{glyph('Seerr',17,color===ink)}</View>:
        action.startsWith('library:')&&musicSection(Number(action.slice(8)))?<Text style={{color,fontSize:21*scale}}>♫</Text>:action!=='account'?glyph(symbol,17,color===ink):source.avatar?
        <Image source={{uri:source.avatar}} style={{width:22*scale,height:22*scale,borderRadius:11*scale}}/>:
        <View style={{width:22*scale,height:22*scale,backgroundColor:'#264865',borderRadius:11*scale,
          alignItems:'center',justifyContent:'center'}}><Text style={{color:'#ffd281',fontSize:12*scale,fontWeight:'800'}}>{profile[0]}</Text></View>}
    </View>;
  }
  function chevron(x,y,size,color,back=false) {
    const s=size*.29;
    return <View pointerEvents="none" style={{...frame(x+(size-s)/2+(back?1:-1),y+(size-s)/2,s,s),
      borderRightWidth:2*scale,borderTopWidth:2*scale,borderColor:color,transform:[{rotate:back?'-135deg':'45deg'}]}}/>;
  }
  function closeSidebar() {
    if(musicRail)return setMusicTab(null);
    if(epg)return setEpg({...epg,drawer:false});
    if(panel)return setDetailTab(null);
    if(expanded&&rows.length) commit({...cursor,row:Math.min(cursor.from||0,rows.length-1)});
  }
  function openGuideSidebar() {
    commit({...cursor,tab:entryTab});
    setEpg({...epg,drawer:true});
  }
  function sidebar() {
    const open=expanded||(!epg&&pinned);
    const labels=showLabels&&!epg;
    const width=open?190:labels?136:48;
    const count=Math.min(nav.length,Math.floor((H-120)/34));
    const offset=Math.max(0,Math.min(tab-count+1,nav.length-count));
    const compact=!open&&!labels&&!narrow;
    const visible=open?nav.slice(offset,offset+count):nav.slice(0,homeIndex+1);
    const navY=open?88:Math.round((H-34*visible.length)/2);
    const wordmark=require('./felzy-wordmark.png');
    const mark=open?(web?{uri:wordmark}:wordmark):web?{uri:'/felzy-mark.png'}:require('./generated/felzy-mark.png');
    return <View pointerEvents="box-none" style={frame(0,0,width+(open?4:12),H)}>
      <View style={{...frame(open?4:12,open?4:navY-4,width,open?H-8:visible.length*34+8),
        borderRadius:(open?18:24)*scale,backgroundColor:open?'#111111':'rgba(20,20,20,.92)'}}/>
      {press('Menu',frame(6,6,open?110:44,44),()=>musicRail?setMusicTab(expanded?null:entryTab):epg?(expanded?closeSidebar():openGuideSidebar()):panel?setDetailTab(expanded?null:entryTab):commit({...cursor,row:expanded&&rows.length?0:-1,tab:entryTab}),
        <Image source={mark} resizeMode="contain" style={open?frame(10,9,78,28):frame(8,12,22,22)}/>,'menu')}
      {open&&preferences.serverLabel&&label(source.name,24,58,160,13,muted)}
      {open&&offset===0&&<>{label(groups?'Servers':'Libraries',26,126+34*homeIndex,72,11,muted,'600')}
        <View style={{...frame(88,133+34*homeIndex,90,1),backgroundColor:'#353535'}}/></>}
      {visible.map(({title,action},i)=>{
        const index=i+(open?offset:0);
        const on=expanded&&index===tab,color=on?ink:white;
        const selected=index===currentTab;
        const y=navY+i*34+(index>homeIndex&&offset===0?22:0);
        const nameStart=open?55:42;
        const nameEnd=!open?130:(['account','edit'].includes(action)||action.startsWith('serverGroup:'))?139:164;
        const box=open?frame(16,y,168,34):frame(12,y,width,34);
        return press(title,{...box,borderRadius:18*scale,backgroundColor:on?white:selected?(compact?'#202020':'#383838'):'transparent'},
          ()=>{
            if(musicRail){
              if(!expanded&&action==='home')return setMusicTab(entryTab);
              return musicNavigate(index);
            }
            if(epg) {
              if(!expanded&&action==='home')return openGuideSidebar();
              setEpg(null);
            }
            if(panel&&!expanded&&action==='home') return setDetailTab(entryTab);
            if(web&&!expanded&&(action==='account'||action==='home')) {
              setTool(-1);
              commit({...cursor,row:-1,from:Math.max(row,0),tab:action==='home'?entryTab:index});
              if(action==='home') return;
            }
            run(action);
          },<>{icon(action,color,title)}
            {(open||labels)&&<View pointerEvents="none" style={{...frame(nameStart,0,nameEnd-nameStart,34),justifyContent:'center'}}>
              <Text numberOfLines={1} ellipsizeMode="tail" style={{color,fontSize:12*scale,fontWeight:'500',
                includeFontPadding:false,textAlign:'left'}}>{title}</Text>
            </View>}
            {open&&(action==='account'||action==='edit'||action.startsWith('serverGroup:'))&&chevron(141,5,24,color)}
</>,action,
          open?()=>musicRail?setMusicTab(index):panel?setDetailTab(index):commit({...cursor,row:-1,from:cursor.from||0,tab:index}):undefined,
          web?{'aria-current':selected?'page':undefined}:{accessibilityState:{selected}});
      })}
    </View>;
  }
  function videoLabel(item) {
    const res=String(item.resolution||'').trim();
    const pixels=/^\d+$/.test(res)?(+res>=2160?'4K':+res?res+'p':''):res.toUpperCase();
    const hdr=item.profile?'DV P'+item.profile:item.facets?.dovi?'DV':item.facets?.hdr?'HDR':'';
    return [pixels,item.codec?.toUpperCase(),hdr].filter(Boolean).join(' · ');
  }
  function audioLabel(item) {
    const codec=item.audio?.toLowerCase();
    return ({truehd:'TrueHD',eac3:'DD+',ac3:'DD'})[codec]||codec?.toUpperCase();
  }
  function remaining(item) {
    const partial=item.progress>0&&item.progress<100;
    return Math.ceil(item.runtime*(partial?1-item.progress/100:1)/60)+' min'+(partial?' left':'');
  }
  function facts(item) {
    const mins=item.runtime>0?Math.max(1,Math.floor(item.runtime/60)):0;
    const time=mins?[mins>=60&&Math.floor(mins/60)+' h',mins%60&&mins%60+' min'].filter(Boolean).join(' '):'';
    if(integrated&&!details&&item.kind==='episode') {
      const date=String(item.facets?.release||'').slice(0,10);
      const [year,month,day]=date.split('-').map(Number);
      const months='January February March April May June July August September October November December'.split(' ');
      const air=year&&months[month-1]&&day?months[month-1]+' '+day+', '+year:item.year;
      const res=String(item.resolution||'').toLowerCase();
      const pixels=/^[1-9]\d+$/.test(res)?res+'p':res==='0'?'':res.toUpperCase();
      const channels=({1:'Mono',2:'Stereo',6:'5.1',8:'7.1'})[item.channels];
      const audio=[item.audio?.toUpperCase(),channels].filter(Boolean).join(' ');
      const size=item.bytes>0?(item.bytes>=1073741824?(item.bytes/1073741824).toFixed(1)+' GB':Math.round(item.bytes/1048576)+' MB'):'';
      return [time,preferences.showYear&&air,...(preferences.showFormat?[pixels,audio,size]:[])].filter(Boolean).join('  ·  ');
    }
    return [details&&item.kind==='episode'&&item.caption,preferences.showYear&&item.year,item.certificate,time,details&&item.runtime>0&&item.progress>0&&item.progress<100&&remaining(item),item.edition,preferences.showFormat&&videoLabel(item),preferences.showFormat&&audioLabel(item),...(preferences.showGenres&&item.genres||[]).slice(0,details?3:2)]
      .filter(Boolean).join(' · ')||item.detail||'';
  }
  function scores(item,y) {
    const badges=new Map();
    const extra=community?.scope===ratingScope?community.ratings:{};
    for(const [raw,value] of Object.entries({...extra,...item.ratings})) {
      if(!Number.isFinite(value)||value<0||value>10||(source.name==='Plex'&&value===0))continue;
      const key=raw.toLowerCase();
      const provider=({trakt:'Trakt',simkl:'Simkl',mal:'MAL',anilist:'AniList',metacritic:'MC',letterboxd:'LB'})[key];
      if(!provider&&Object.prototype.hasOwnProperty.call(extra,raw)&&!/imdb|tmdb|themovie|rotten|audience|critic|fresh|popcorn/.test(key))continue;
      const name=provider?provider:source.name!=='Plex'&&['audience','rating','community','communityrating'].includes(key)?'★':key.includes('imdb')?'IMDb':key.includes('tmdb')||key.includes('themovie')?'TMDB':
        key.includes('spilled')?'Spilled':/audience|popcorn|upright/.test(key)?'Fans':/rotten|critic|fresh/.test(key)?'Critics':'★';
      // Both icons represent the same Rotten Tomatoes audience score.
      if(name==='Spilled')badges.delete('Fans');
      if(name==='Fans')badges.delete('Spilled');
      badges.set(name,Number(value));
    }
    const order=['Spilled','IMDb','Critics','Fans','TMDB','Trakt','Simkl','MAL','AniList','MC','LB','★'];
    return [...badges].sort(([a],[b])=>order.indexOf(a)-order.indexOf(b)).slice(0,5).map(([name,v],i)=>{
      const percent=['Critics','Fans','Spilled','TMDB'].includes(name);
      const logo=name==='Spilled'?'spilled':name==='Critics'?(v>=6?'fresh':'rotten'):name==='Fans'?(v>=6?'upright':'spilled'):name;
      const asset=logos[logo];
      const size=name==='IMDb'?31:name==='TMDB'?22:16;
      const x=[0,76,162,244,326][i]*(details?1:0.85);
      return <View key={name} style={{...frame(m+x,y,76,20),flexDirection:'row',alignItems:'center',gap:6*scale}}>
        {asset?<Image accessibilityLabel={name} source={web?{uri:asset}:asset} resizeMode="contain"
          style={{width:size*scale*(details?1.17:1),height:(details?20:16)*scale}}/>:<Text style={{color:white,fontSize:(name==='★'?16:12)*scale}}>{name}</Text>}
        <Text style={{color:white,fontSize:(details?15:14)*scale,fontWeight:'600'}}>{percent?Math.round(v*10)+'%':v.toFixed(1)}</Text>
      </View>;
    });
  }
  function seasonTabs() {
    const step=Math.max(88,Math.min(160,Math.max(...seasons.map(v=>v.length))*8+(preferences.watched&&Platform.OS==='android'?42:24)));
    const count=Math.max(1,Math.floor((span-108)/step));
    const start=Math.min(tabFocus<0?season:tabFocus,windowStart(tabFocus<0?season:tabFocus,seasons.length,count));

    return <>
      {label(source.seriesTitle||'Episodes',m,21,span-186,16)}
      {childRow?.length>0&&label(preferences.watched?
        childRow.filter(v=>v.watched).length+' / '+childRow.length+' Watched':
        childRow.length+(childRow.length===1?' Episode':' Episodes'),m+span-174,23,155,13,muted)}
      {seasons.slice(start,start+count).map((title,k)=>{
        const i=start+k,on=tabFocus===i;
        return press(title,{...frame(m-13+k*step,60,step-5,38),justifyContent:'center',alignItems:'center',
          backgroundColor:on?white:'transparent',borderRadius:18*scale},()=>selectSeason(i),
          <Text numberOfLines={1} style={{maxWidth:(step-12)*scale,fontSize:14*scale,fontWeight:i===season?'600':'400',
            color:on?ink:i===season?white:muted}}>{preferences.watched&&(i===season&&childRow?.length>0?childRow.every(v=>v.watched):source.seasonWatched?.[i])?'✓  ':''}{title}</Text>,'season'+i,()=>focusSeason(i));
      })}
      {web&&seasons.length>count&&[-1,1].map((dir,i)=>press(i?'Next seasons':'Previous seasons',
        frame(m+span-90+i*40,58,40,38),()=>focusSeason(Math.max(0,Math.min(seasons.length-1,(tabFocus<0?season:tabFocus)+dir*count))),
        label(i?'›':'‹',10,-3,24,28),'seasonArrow'+i))}
    </>;
  }
  function hero(item) {
    const box=details&&!narrow?frame(m,detailY+1,485,104):frame(m,13,narrow?250:270,60);
    const title=label(item.title,m,details&&!narrow?detailY+4:13,narrow?W-m-14:details?730:620,
      details&&!narrow?35:22,white,'800',2);
    const episodeTitle=(item.caption||item.title).replace(/^S\d+\s*E(\d+)\s*·\s*/i,'$1. ');
    const meta=details&&!narrow?detailY+117:integrated&&!details&&active===0?148:80;
    const limit=details?H:top+42;
    const width=details?W-m-32:Math.min(W-m-18,integrated&&active===0?738:580);
    return <>
      <View pointerEvents="none" style={{...frame(0,0,W,limit),overflow:'hidden'}}>
        {preferences.heroArt&&item.art!=null&&<Art key={'hero'+item.art} item={item} hero style={frame(0,0,W,details?H:Math.max(limit,W*9/16))}/>}
        <Image source={web?{uri:'/shade.png'}:require('./shade.png')} resizeMode="stretch" style={frame(0,0,W,limit)}/>
        <View style={{...frame(0,0,W,limit),backgroundColor:details?'rgba(0,0,0,.45)':'rgba(0,0,0,.63)'}}/>
      </View>
      <View pointerEvents="box-none" style={frame(0,-shift,W,H)}>
      {episodeRow&&active===0&&!details?label(concealed(item)?'Episode':integrated?episodeTitle:item.caption||item.title,m,integrated?116:24,span,integrated?22:23,white,'600',2):preferences.logos&&item.art!=null?<Art key={'logo'+item.art} item={item} logo fallback={title} style={box}/>:title}
      {label(facts(item),m,meta,width,14,integrated&&!details?'#bcbcbc':'#ededed','400')}
      {preferences.scores&&(!integrated||details)&&scores(item,meta+(details?34:26))}
      {preferences.summaries&&label((item.summary||'').replace(/<[^>]+>/g,' ').replace(/\s+/g,' '),m,meta+(details?69:integrated?24:56),Math.min(width,742),details||integrated&&active===0?14:16,'#c2c2c2','400',2,concealed(item))}

      {details&&!narrow&&!concealed(item)&&label([
        values(item,'directors').slice(0,2).join(', '),values(item,'actors').slice(0,4).join(', ')
      ].filter(Boolean).join('  ·  '),m,buttonsY-21,span,12,muted,'500')}
      </View>
      {!web&&!panel&&press('View details',frame(m,0,span,top-5),()=>activate(item),null,'hero')}
    </>;
  }
  const peerStart=windowStart(Math.max(related,0),peers.length,3);
  const libraryList=model.view==='libraries';
  const toolbarW=narrow?[126,84,72,36,36]:[158,124,158,40,40];
  const toolX=i=>i>=3&&!narrow?m+span-(web?70:30)-(5-i)*49:m+toolbarW.slice(0,i).reduce((a,b)=>a+b+6,0);
  const serviceMenu=picker?.service;
  const rowHeight=serviceMenu?(W<600?64:55):44;
  const menuTop=serviceMenu?(W<600?91:80):60;
  const capacity=Math.max(1,Math.min(10,Math.floor((H-(mobile?110:40)-menuTop)/rowHeight)));
  const MenuScroll=mobile?ScrollView:React.Fragment;
  function musicScreen(){
    const {header,kind,tab,entity,rows,trackList}=musicPage;
    const margin=mobile?(W<600?12:24):m,span=W-margin-(W<600?12:24),inset=mobile?40:0;
    const top=entity?Math.min(234,H*.45):header===5?102:kind==='recent'?Math.min(300,H*.54):72;
    const width=span/musicColumns,cover=Math.floor(width-14);
    const step=trackList?54:Math.min(cover+54,Math.max(cover+36,(H-top)/2.5));
    const available=H-top,count=Math.max(1,Math.floor(available/step));
    const items=picker?.music?picker.items.slice(header):rows.map(row=>row.title),length=Math.ceil(items.length/musicColumns);
    const first=mobile?0:Math.max(0,Math.min(Math.max(0,length-count),Math.floor(((picker?.music?option:musicPage.focus)-header)/musicColumns)-count+1));
    const tabWidth=Math.min(145,(span-inset-2)/4);
    const featured=entity||(kind==='recent'?rows[Math.max(0,option-header)]:null);
    const picture=(row,x,y,size,round,on)=>(
      <View style={{...frame(x,y,size,size),overflow:'hidden',borderRadius:(round?size/2:9)*scale,
        backgroundColor:'#24262d',borderColor:on?white:'transparent',borderWidth:(on?3:0)*scale,alignItems:'center',justifyContent:'center'}}>
        {label('♫',size/2-10,size/2-16,26,22,muted)}
        {row&&musicArt(row)&&<Art key={row.id} item={{art:musicArt(row),version:source.version}} style={frame(0,0,size-(on?6:0),size-(on?6:0))}/>}
      </View>);
    const cells=items.slice(first*musicColumns,mobile?undefined:(first+count+1)*musicColumns).map((name,k)=>{
      const index=first*musicColumns+k,i=header+index,on=i===option&&!mobile,row=rows[index];
      const artist=row?.type==='artist';
      return press(name,{...frame(k%musicColumns*width,Math.floor(k/musicColumns)*step,width-2,step-3),
        backgroundColor:trackList&&on?'#303036':'transparent',borderRadius:8*scale},()=>pick(i),trackList?<>
        {label(row?String(index+1):'',14,15,34,14,muted)}
        {label(row?.title||name,54,15,width-142,15)}
        {!!+row?.duration&&label(elapsedTime(Math.floor(row.duration/1000)),width-68,15,65,14,muted)}
      </>:<>
        {picture(row,5,3,cover,artist,on)}
        {label(row?.title?.trim()||name.trim()||'Unknown Artist',6,cover+8,width-12,13,on?white:'#e3e3e5','600',row?.artist?1:2)}
        {!!row?.artist&&label(row.artist,6,cover+26,width-12,12,muted,'400')}
      </>,i,()=>setOption(i),['album','track'].includes(row?.type)?{onLongPress:()=>albumAction(i,true),
        ...(web?{onContextMenu:e=>{e.preventDefault();albumAction(i,true);}}:{})}:undefined);
    });
    const size=Math.max(50,top-82);
    return <View style={{...frame(0,0,W,H),backgroundColor:'#07080a'}}>
      {kind==='recent'&&featured&&<>
        <Art key={featured.id} hero item={{art:musicArt(featured),version:source.version}} style={frame(0,0,W,top)}/>
        <View style={{...frame(0,0,W,top),backgroundColor:'rgba(0,0,0,.52)'}}/>
        {label(featured.title,margin+6,top-124,span,25)}
        {label([featured.artist,+featured.year||null].filter(Boolean).join(' · '),margin+6,top-84,span,15)}
        {label('Recently Added in Music',margin+6,top-30,span,15)}
      </>}
      {mobile&&press('Back',frame(margin,8,38,44),dismiss,chevron(0,0,36,option===-1?'#ffac52':white,true),'music-back',()=>setOption(-1))}
      {!header&&label(musicPage.title,margin+inset,16,span-inset-4,20)}
      {entity&&<>
        {picture(entity,margin,62,size,entity.type==='artist',false)}
        {label(entity.title,margin+size+18,68,span-size-20,21)}
        {label([entity.artist,+entity.year||null,trackList?rows.length+' tracks':null].filter(Boolean).join(' · '),margin+size+18,102,span-size-20,14,muted)}
        {label(entity.summary||'',margin+size+18,130,span-size-20,14,muted,'400',3)}
      </>}
      {[...musicTabs,musicGroups[musicPage.group]].slice(0,header).map((name,i)=>{
        const on=option===i,group=i===4;
        return press(name,{...frame(group?margin+4:margin+inset+i*tabWidth,group?58:9,group?180:tabWidth-4,36),
          borderRadius:18*scale,backgroundColor:on?white:group||i===tab?'#33343a':'#121318',justifyContent:'center',alignItems:'center'},()=>pick(i),
          <Text numberOfLines={1} style={{fontSize:(W<600?10:14)*scale,fontWeight:'600',color:on?ink:white}}>{group?name+'  ▾':name}</Text>,i,()=>setOption(i));
      })}
      {mobile?<ScrollView key={kind+musicPage.id} scrollEventThrottle={120} onScroll={({nativeEvent:e})=>{
        if(e.contentOffset.y+e.layoutMeasurement.height>=e.contentSize.height-step*scale*3)moreMusic();
      }} style={frame(margin,top,span,available)} contentContainerStyle={{height:length*step*scale}}>{cells}</ScrollView>:
        <View style={frame(margin,top,span,available)}>{cells}</View>}
      {musicRail&&expanded&&press('Close sidebar',frame(194,0,W-194,H),closeSidebar,null,'closeMusicSidebar')}
      {musicRail&&sidebar()}
    </View>;
  }
  const menuStart=picker&&!mobile?capacity===1?Math.max(0,option):windowStart(option,picker.items.length,capacity):0;
  const drawer=grid&&picker&&!panel&&!epg&&!narrow&&!expanded;
  const longest=picker?picker.items.reduce((n,s)=>Math.max(n,String(s).length),picker.title.length+6):0;
  const contentWidth=Math.min(456,Math.max(276,longest*8.6+74));
  const menuW=Math.min(W-32,serviceMenu?492:picker?.about||picker?.rule?432:picker?.editor?548:
    picker?.page==='Account Preferences'?414:picker?.page?438:picker?.portraits?328:contentWidth);
  const menuH=picker?.about?278:picker?.rule?222:picker?menuTop+14+Math.min(capacity,picker.items.length)*rowHeight:0;
  const anchor=picker?.anchor||(expanded||serviceMenu?'profile':null);
  const menuX=mobile||narrow?(W-menuW)/2:anchor?208:drawer?Math.min(W-menuW-12,toolX(Math.max(0,tool))):(W-menuW)/2;
  const editY=88+Math.min(nav.length-1,Math.floor((H-120)/34)-1)*34+22;
  const menuY=mobile?(H-menuH)/2:anchor==='edit'?Math.min(H-menuH-14,Math.max(14,editY+34-menuH)):
    anchor?Math.min(16,H-menuH-8):drawer?Math.min(54,H-menuH-12):(H-menuH)/2;
  function editorRow(title,i,k) {
    const y=(mobile?0:60)+k*44,active=i===option;
    return <View key={title+i} style={{...frame(12,y,menuW-24,40),backgroundColor:active?'#333337':'#212124',borderRadius:12*scale}}>
      <EditorTitle title={title} width={(menuW-220)*scale} scale={scale} color={picker.isHidden(i)?muted:white} active={active}/>
      {[picker.isHidden(i)?'Show':'Hide','Move up','Move down'].map((name,c)=>{
        const enabled=picker.available(i,c),on=active&&button===c;
        return press(tr(name)+' '+title,{...frame(menuW-192+[0,72,118][c],3,c?42:68,34),borderRadius:16*scale,
          alignItems:'center',justifyContent:'center',backgroundColor:on?white:'#111113',opacity:enabled?1:on?0.55:0.32},
          ()=>picker.apply(i,c),<Text style={{color:on?ink:white,fontWeight:'600',fontSize:(c?21:13)*scale}}>{c===1?'↑':c===2?'↓':tr(name)}</Text>,
          c,()=>{setOption(i);setButton(c);});
      })}
    </View>;
  }
  const letterStep=Math.min(21,(H-100)/Math.max(1,letters.length));
  const currentLetter=selected?initial(selected):'#';
  if(waiting)return <View testID="opening-destination" style={{flex:1,backgroundColor:backdrop}}><LibrarySpinner/></View>;
  return <View testID={panel?'stream-details':'home-'+model.view}
    onLayout={mobile?e=>{
      const {width,height}=e.nativeEvent.layout;
      if(width>0&&height>0)setBounds({width,height});
    }:undefined}
    style={{flex:1,backgroundColor:backdrop,...(web?{alignItems:'center',justifyContent:'center'}:{})}}>
    <View style={{width:W*scale,height:H*scale,overflow:'hidden'}}>
      {mobile?<MobileHome {...{palette,model,Art,run,activate,contextEvents,profile,posterContent,caption,expanded:expandedShelf,setExpanded:setExpandedShelf,tools,
        panel,record,actions,detailIcons,trackLabels,peers,openPeer,wideCard,concealed,facts,seasons,season,selectSeason,grid,posterTitle}}
        episodeIndex={episodeRow&&!overview ? cursor.indices[0]||0:0}
        guideView={epg&&guideScreen()} leaveGuide={leaveGuide}
        headingText={heading} back={()=>panel?closePanel():run('back')}/>:<>
      {header&&(!grid||panel)&&hero(header)}
      {integrated&&!panel&&active===0&&seasonTabs()}
      {web&&integrated&&!panel&&press('Back',frame(m-36,10,32,36),()=>run('back'),label('‹',6,-5,26,32),'seasonBack')}
      {panel?<View pointerEvents="box-none" style={frame(0,-shift,W,H)}>
        {actions.map(([name,go],i)=>{
          const focus=!expanded&&choice===i&&related<0,vertical=narrow;
          const track=name==='Audio'||name==='Subtitles';
          if(track) {
            const sound=name==='Audio';
            const value=trackLabels[name];
            const x=m+(sound||!sounds.length?0:200);
            return press(name,{...frame(x,buttonsY+41,194,29),backgroundColor:focus?white:'rgba(0,0,0,.36)',
              borderRadius:14*scale},go,<>{<View style={frame(9,6,19,19)}>{glyph(detailIcons[name],17,focus)}</View>}
              {label(value,35,5,141,14,focus?ink:white,'500')}{label('▾',175,5,16,13,focus?ink:white)}</>,name,()=>setChoice(i));
          }
          const symbol=detailIcons[name];
          const slot=i>=detailStart?primary+i-detailStart:i;
          const expandedSlot=choice>=detailStart?primary+choice-detailStart:choice<primary?choice:0;
          const box=vertical?frame(m,(H-210)+i*55,Math.min(span,300),44):frame(m+(slot===0?0:102+(slot-1)*49+(expandedSlot>0&&slot>expandedSlot?77:0)),buttonsY,slot===0?92:focus?116:39,37);
          return press(name,{...box,backgroundColor:focus?white:vertical?'#1c1c1e':'transparent',borderRadius:24*scale,
            alignItems:'center',justifyContent:'center',flexDirection:'row'},go,
            <>{symbol&&glyph(symbol,slot===0?18:19,focus)}
              {(vertical||slot===0||focus||!symbol)&&<Text numberOfLines={1} style={{marginLeft:symbol?5*scale:0,
                fontSize:(slot===0?14:13)*scale,fontWeight:'600',color:focus?ink:white}}>{tr(name)}</Text>}</>,i,()=>{setChoice(i);setRelated(-1);});
        })}
        {!narrow&&<>

          {sounds.length>0&&!captions.length&&<View style={{...frame(m+200,buttonsY+41,90,29),flexDirection:'row',alignItems:'center',gap:6*scale}}>
            {glyph('Subtitles',17)}<Text style={{color:white,fontSize:14*scale}}>Off</Text>
          </View>}
          {peers.length>0&&<>
            {label(extras?'Trailers & Extras':'More from '+(source.rows.find(g=>g.items.some(v=>v.action===panel.action))?.title||model.name),m,moreY,span,21,white,'500')}
            {peers.slice(peerStart,peerStart+4).map((item,k)=>{
              const n=k+peerStart;
              const focused=!expanded&&n===related;
              return press(item.title,frame(m+k*(peerWidth+16),moreY+35,peerWidth,peerHeight+50),()=>openPeer(item),<>
                <View style={{...frame(0,0,peerWidth,peerHeight),borderRadius:10*scale,overflow:'hidden',backgroundColor:tile}}>
                  <Art item={item} hero preview blurred={concealed(item)} style={frame(0,0,peerWidth,peerHeight)}/>
                  {focused&&<View style={{...frame(0,0,peerWidth,peerHeight),borderRadius:10*scale,borderColor:white,borderWidth:3*scale}}/>}
                </View>
                {label(item.title||'Extra '+(n+1),0,peerHeight+8,peerWidth,14,focused?white:muted,'600',2)}
              </>,item.action+n,()=>setRelated(n));
            })}
          </>}
        </>}
      </View>:<>
        {grid&&<>
          {source.searchTerm&&!narrow&&label(rows.reduce((sum,r)=>sum+r.items.length,0)+' results for “'+source.searchTerm+'”',toolX(2)+toolbarW[2]+12,20,Math.max(1,toolX(3)-toolX(2)-toolbarW[2]-20),13,muted)}
          {web&&press('Back',frame(m-33,9,32,38),()=>run('back'),label('‹',6,-5,26,32),'back')}
          {libraryList?label(source.combinedGrid?source.shelfTitle:'Libraries',m,16,span,23):tools.map(([name],i)=>press(name,
            {...frame(toolX(i),8,toolbarW[i],40),backgroundColor:i===tool?white:'#1d1d1e',borderRadius:21*scale,
              justifyContent:'center',alignItems:'center',flexDirection:'row'},()=>applyTool(i),
            <>{i>=3?glyph(i===3?'Shuffle':'Refresh',20,i===tool):<>
              {i===1&&!narrow&&glyph('FilterAlt',20,i===tool)}
              <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8} style={{maxWidth:(toolbarW[i]-(i===1&&!narrow?32:8))*scale,textAlign:'center',color:i===tool?ink:white,fontSize:(narrow?11:13)*scale,fontWeight:'500',includeFontPadding:false}}>{(!narrow&&i===2?prefs.descending?'↓  ':'↑  ':'')+(name==='Sort'?'Title':name)}{!narrow?'  ▾':''}</Text>
            </>}</>,i,()=>setTool(i)))}

          {!libraryList&&letters.length>0&&<View style={frame(W-70,76,40,H-76)}>
            {letters.map((letter,i)=>{
              const on=rail>=0?rail===i:letter===currentLetter;
              return press('Jump to '+letter,{...frame(5,i*letterStep,30,letterStep),alignItems:'center',justifyContent:'center',
                borderRadius:11*scale,backgroundColor:on?rail>=0?'#bc5a00':'#505050':'transparent'},()=>jump(i),
                <Text style={{fontSize:12*scale,fontWeight:'600',color:on?white:'#aaa'}}>{letter}</Text>,letter);
            })}
          </View>}
        </>}
        {source.fillFailed&&label('Some titles could not load. Refresh to retry.',m,75,span,15)}
        {source.filling&&(!rows.length||rail>=0)&&<ActivityIndicator accessibilityLabel="Loading remaining titles" size="small" color="#fff" style={{position:'absolute',top:115*scale,right:52*scale}}/>}
        {!rows.length&&!source.filling&&label(integrated?'No episodes in this season':source.query?(filter?'No matches. Try another view or clear filters.':'No titles in this library'):serverView&&!filter?(serverView==='Recommended'?'No recommendations available':'No collections available'):filter?'No matches on this page. Change Filters.':source.searchTerm?'No matches. Try another title.':model.empty||'No titles available',m,134,span,19)}
        <View pointerEvents="box-none" style={{...frame(0,grid?top-5:0,W,H-(grid?top-5:0)),overflow:'hidden'}}>
          <View pointerEvents="box-none" style={frame(0,grid?5-top:0,W,H)}>
            {rows.slice(from,until).map((group,i)=>shelf(group,from+i))}
          </View>
        </View>
      </>}
      {!mobile&&epg&&guideScreen()}
      {web&&expanded&&(epg||rows.length>0)&&press('Close sidebar',frame(194,0,W-194,H),closeSidebar,null,'closeSidebar')}
      {source.scope==='seerr'&&!panel&&press('Search Seerr',{...frame(W-167,16,144,40),borderRadius:20*scale,
        backgroundColor:searchFocus?white:'#26262e',justifyContent:'center',alignItems:'center'},searchSeerr,
        <Text style={{fontSize:15*scale,color:searchFocus?ink:white}}>Search Seerr</Text>,'searchSeerr',()=>setSearchFocus(true))}
      {!musicRail&&(!epg||(!mobile&&(!narrow||web)))&&sidebar()}
      {web&&!epg&&!panel&&press('Toggle fullscreen',{...frame(W-47,8,36,36),backgroundColor:'rgba(0,0,0,.42)',
        borderRadius:18*scale,alignItems:'center',justifyContent:'center'},toggleScreen,
        <View pointerEvents="none" style={{width:14*scale,height:14*scale}}>
          {[0,1,2,3].map(i=><View key={i} style={{...frame(i%2*9,i<2?0:9,5,5),borderColor:white,
            [i%2?'borderRightWidth':'borderLeftWidth']:2*scale,
            [i<2?'borderTopWidth':'borderBottomWidth']:2*scale}}/>)}
        </View>,'fullscreen')}
      </>}
      {musicPage&&!picker?.music&&<View pointerEvents="none" style={frame(0,0,W,H)}>{musicScreen()}</View>}
      {picker&&<View key={JSON.stringify([picker.title,!!picker.readOnly,picker.page])} collapsable={false} pointerEvents={picker.peek?'box-none':'auto'} style={{...frame(0,0,W,H),backgroundColor:picker.peek?'transparent':'rgba(0,0,0,.64)'}}>
        {!picker.peek&&!musicPage&&press('Dismiss',frame(0,0,W,H),()=>{memory.current.delete('pendingDirectory');setGuide(null);setPicker(null);if(web) closeSidebar();},null,'dismiss')}
        {picker.music?musicScreen():picker.seerr?<PlexAccess mobile={mobile} input={addressInput} cancel={dismiss} signIn={picker.seerr.methods}
          model={{kind:'credentials',service:'seerr',title:'Seerr',items:[picker.seerr.initial],
            detail:'Enter your Seerr IP address, hostname or full URL. Local HTTP usually uses port 5055.'}}/>:
        picker.connection?<ServiceLink {...picker.connection} cancel={dismiss} width={W*scale} height={H*scale}/>:
        (picker.readOnly||picker.program||(mobile&&picker.about))?<View pointerEvents="box-none" style={{flex:1,justifyContent:'center'}}>
          <InfoPanel key={picker.title} title={picker.title} back={dismiss} unit={mobile?1:scale}
            scrollBy={mobile?undefined:infoScroll} media={picker.media} program={picker.program}
            actions={picker.qr?<View style={{alignItems:'center',paddingBottom:12*scale}}>
              <LinkQR text={picker.qr} size={Math.min(height*.55,width*.36)}/>
              {picker.step&&<Pressable onPress={()=>picker.step(1)}><Text style={{color:white,fontSize:15*scale,padding:8*scale}}>Next page · ↑ ↓</Text></Pressable>}
            </View>:picker.program&&!picker.readOnly&&<View style={{flexDirection:'row',flexWrap:'wrap',gap:6*scale,
              padding:12*scale,borderTopWidth:1,borderTopColor:'#ffffff18'}}>
              {picker.items.map((name,i)=>{
                const active=mobile?i===0:option===i;
                return <Pressable key={name} accessibilityRole="button" accessibilityLabel={name}
                  onPress={()=>pick(i)} {...(web?{onHoverIn:()=>setOption(i)}:{})}
                  style={{paddingHorizontal:12*scale,minHeight:(mobile?44:36)*scale,justifyContent:'center',
                    borderRadius:22*scale,backgroundColor:active?white:'#303035'}}>
                  <Text style={{fontSize:14*scale,fontWeight:'600',color:active?ink:white}}>{name}</Text>
                </Pressable>;
              })}
            </View>} about={picker.about} items={picker.about?[
            'Your movies, shows and live TV from Plex, Jellyfin and Emby, together in one place.',
            [source.appVersion,Platform.OS==='ios'?'iOS':'Android'].filter(Boolean).join('  ·  ')
          ]:picker.items}/>
        </View>:<View style={{...frame(menuX,menuY,menuW,menuH),borderRadius:22*scale,backgroundColor:palette?.surface||(drawer?'#101011':preferences.theme==='Midnight'?'#172337':'#151516'),borderColor:palette?.outline||'#292929',borderWidth:scale}}>
          {picker.back&&press('Back to previous menu',{...frame(14,13,34,34),backgroundColor:option===-1?white:'#313134',borderRadius:18*scale},dismiss,chevron(0,0,34,option===-1?ink:white,true),'previous',()=>setOption(-1))}
          {picker.profile&&source.avatar&&<Image source={{uri:source.avatar}} style={{...frame(16,12,36,36),borderRadius:18*scale}}/>}
          {label(picker.title,picker.back||picker.profile&&source.avatar?62:20,17,menuW-(picker.back||picker.profile?118:90),18)}
          {picker.about&&<>
            <Image source={web?{uri:require('./felzy-wordmark.png')}:require('./felzy-wordmark.png')} resizeMode="contain" style={frame(24,75,156,52)}/>
            {label('Your movies, shows and live TV from Plex, Jellyfin and Emby, together in one place.',24,147,menuW-48,16,white,'400',3)}
            {label([source.appVersion,({web:'Windows',ios:'Apple TV',android:'Android TV'})[Platform.OS]].filter(Boolean).join('  ·  '),24,231,menuW-48,14,muted)}
          </>}
          {picker.rule&&label(picker.rule,24,124,menuW-48,15,muted,'400',4)}
          {!mobile&&picker.items.length>capacity&&label((Math.max(0,option)+1)+' / '+picker.items.length,menuW-70,21,64,13,muted)}
          {serviceMenu&&label(serviceMenu.description,21,51,menuW-42,13,muted,'400',2)}
          <MenuScroll key={picker.title} {...(mobile?{style:frame(0,menuTop,menuW,Math.max(0,menuH-menuTop-10)),
            contentContainerStyle:{height:picker.items.length*rowHeight*scale},keyboardShouldPersistTaps:'handled'}:{})}>
          {picker.items.slice(menuStart,mobile?undefined:menuStart+capacity).map((name,k)=>{
            const i=menuStart+k,on=!picker.peek&&option===i;
            if(picker.editor) return editorRow(name,i,k);
            const service=serviceMenu?.rows[i];
            const entry=picker.entries?.[i],value=service?service.toggle:entry?.labels?(entry.labels[preferences[entry.key]]||entry.labels.current):entry?.display??(entry?.key?preferences[entry.key]:undefined);
            const swatch=picker.swatches?.[i]||(picker.page==='Custom palette'?preferences[entry.go]:null);
            const toggle=typeof value==='boolean';
            const suffix=service?(service.arrow?'›':''):value==='Profile 8.1'?'Convert Profile 7 to 8.1':entry?.key==='targetPeak'&&value===0?'Auto':picker.server&&picker.checked===i?'✓':entry||picker.profile||picker.server?(toggle?'':value!=null?(entry.labels||entry.key==='startup'?String(value):tr(titleCase(String(value))))+(entry.unit||''):'›'):picker.checked===i?'✓':'';
            const right=toggle?67:Math.min(210,Math.max(22,suffix.length*8+10));
            return press(name,{...frame(12,(mobile?0:menuTop)+k*rowHeight,menuW-24,rowHeight-3),borderRadius:21*scale,
              backgroundColor:on?(palette?.accent||white):entry||service?(palette?.bg||'#232325'):'transparent'},()=>pick(i),<>
                {service?.modes&&service.modes.map((mode,n)=><View key={mode} style={{...frame(5+n*(menuW-34)/2,5,(menuW-34)/2,rowHeight-13),
                  backgroundColor:service.mode===n?'#d77728':tile,borderRadius:20*scale,alignItems:'center',justifyContent:'center'}}>
                  <Text style={{color:white,fontWeight:'600',fontSize:14*scale}}>{mode}</Text>
                </View>)}
                {service?.icon&&<View style={{...frame(10,(rowHeight-33)/2,30,30),backgroundColor:service.color||'#393a41',borderRadius:10*scale,alignItems:'center',justifyContent:'center'}}>
                  <Text style={{color:service.danger?'#ff9191':white,fontWeight:'700',fontSize:(service.icon.length>2?10:17)*scale}}>{service.icon}</Text>
                </View>}
                {service&&!service.modes&&label(service.title||name,50,service.detail?6:(rowHeight-23)/2,menuW-88-right,15,
                  service.danger?(on?'#8f1321':'#ff8585'):on?ink:white,'600')}
                {service?.detail&&label(service.detail,50,26,menuW-88-right,12,on?'#393939':muted,'400',W<600?2:1)}
                {picker.portraits&&<View style={{...frame(8,4,33,33),borderRadius:17*scale,overflow:'hidden',backgroundColor:['#524177','#245976','#236756','#8e4426'][i%4],alignItems:'center',justifyContent:'center'}}>
                  <Text style={{color:white,fontSize:15*scale,fontWeight:'700'}}>{Array.from(name)[0]?.toUpperCase()}</Text>
                  {!!picker.portraits[i]&&<Image resizeMode="cover" source={{uri:picker.portraits[i]}} style={frame(0,0,33,33)}/>}
                </View>}
                {swatch&&<View style={{...frame(12,8,25,25),backgroundColor:swatch,borderColor:on?ink:white,borderWidth:1,borderRadius:7*scale}}/>}
                {!service&&label(name,picker.portraits?52:swatch?47:15,11,menuW-(picker.portraits?87:swatch?83:51)-right,entry?14:15,on?ink:white,'500')}
                {toggle?<View style={{...frame(menuW-85,(rowHeight-26)/2,45,23),borderRadius:14*scale,backgroundColor:value?'#e48428':'#606066'}}>
                  <View style={{...frame(value?25:3,3,17,17),borderRadius:10*scale,backgroundColor:white}}/>
                </View>:suffix==='›'?chevron(menuW-62,(rowHeight-28)/2,25,on?ink:muted):<Text numberOfLines={1} style={{...frame(menuW-40-right,entry?.key?12:6,right,26),textAlign:'right',
                  fontSize:(entry?.key?13:21)*scale,color:on?ink:muted}}>{suffix}</Text>}
              </>,i,()=>setOption(i),picker.libraryPicker?{accessibilityState:{selected:on}}:undefined);
          })}
          </MenuScroll>
        </View>}
      </View>}
      {configEditor&&<View style={{...frame(0,0,W,H),backgroundColor:ink,alignItems:'center',justifyContent:'center'}}>
        <Text style={{color:white,fontSize:22*scale}}>{configEditor.title||(configEditor.search?'Search Guide':'Edit mpv.conf')}</Text>
        <Text style={{color:configEditor.error?'#ff9060':muted,fontSize:14*scale,margin:12}}>
          {configEditor.hint??(configEditor.room?(configEditor.error?'Invalid room code':'Enter the six characters shown by the host'):configEditor.title?(configEditor.error?'Invalid Rule · Use Names or a Simple Pattern Without Groups':'Comma-separated names or a pattern such as /^Intro$|^OP[0-9]*$/'):configEditor.search?'Search loaded channels, titles and descriptions':(configEditor.error?'Unsupported Option or Value':'One Option per Line')+' · deband=yes · sharpness=5 · demuxer-readahead-secs=20')}
        </Text>
        <TextInput key={configEditor.title} accessibilityLabel={configEditor.title} secureTextEntry={!!configEditor.secure} ref={configInput} multiline={!configEditor.search} onSubmitEditing={configEditor.search?configEditor.save:undefined} autoFocus autoCapitalize="none" autoCorrect={false} maxLength={configEditor.title==='Import settings'?16384:configEditor.title?240:768}
          defaultValue={configEditor.value} onChangeText={v=>configEditor.change(v)}
          style={{width:'75%',height:configEditor.search?52*scale:'45%',backgroundColor:tile,color:white,fontSize:17*scale,padding:12,textAlignVertical:'top'}}/>
        <View style={{flexDirection:'row'}}>{['Cancel',configEditor.room?'Join':configEditor.hint?'Continue':configEditor.search?'Search':'Save'].map((v,i)=>
          <Pressable key={v} accessibilityRole="button" accessibilityLabel={v}
            onFocus={()=>editConfig(old=>old&&({...old,focus:i}))}
            onPress={i?configEditor.save:configEditor.back} style={{padding:16,borderRadius:12,backgroundColor:configEditor.focus===i?'#333':'transparent'}}>
            <Text style={{fontSize:18*scale,color:i?'#ff9828':white}}>{v}</Text>
          </Pressable>)}</View>
      </View>}
    </View>
    {mobile&&(configEditor||picker)&&<SwipeBack go={()=>send('back')}/>}
    {libraryLoading&&<LibrarySpinner/>}
  </View>;
}
