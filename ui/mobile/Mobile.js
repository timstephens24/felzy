import React,{useState} from 'react';
import icons from './PlayerIcons';
import {FlatList,Image,Linking,Platform,Pressable,SafeAreaView,
  ScrollView,Text,TextInput,View,useWindowDimensions} from 'react-native';


// Fire OS multiplies text shadows by the glyph alpha. Keep the original
// above the clipped area so only its blurred shadow is visible.
export function SpoilerText({style,children,numberOfLines=2}){
  const {fontSize,color,lineHeight=Math.round(fontSize*1.3),...box}=style;
  const height=box.height||lineHeight*numberOfLines;
  const [wrapped,setWrapped]=useState('');
  if(Platform.OS==='web')return <Text accessibilityLabel="Episode description hidden" numberOfLines={numberOfLines}
    style={{...style,filter:'blur(7px)'}}>{children}</Text>;
  const pad=Math.ceil(fontSize);
  const offset=height+3*pad;
  // Let the shadow fall outside the text bounds without moving the text.
  const bleed=box.position==='absolute'
    ?{left:box.left-pad,top:box.top-pad,width:box.width+2*pad}
    :{marginHorizontal:-pad,marginTop:(box.marginTop||0)-pad,marginBottom:-pad};
  return <View accessible accessibilityLabel="Episode description hidden" style={{...box,...bleed,height:height+2*pad,overflow:'hidden'}}>
    {/* Measure at the original width, then draw inside the wider shadow area. */}
    <Text accessible={false} importantForAccessibility="no-hide-descendants" numberOfLines={numberOfLines}
      style={{fontSize,lineHeight,opacity:0,marginHorizontal:pad,includeFontPadding:false}}
      onTextLayout={event=>setWrapped(event.nativeEvent.lines.slice(0,numberOfLines)
        .map(line=>line.text.trimEnd()).join('\n'))}>{children}</Text>
    <Text accessible={false} importantForAccessibility="no-hide-descendants" numberOfLines={numberOfLines}
      style={{fontSize,lineHeight,color,includeFontPadding:false,position:'absolute',left:0,right:0,
        top:-offset,height:height+offset+2*pad,textShadowColor:color,
        textShadowOffset:{width:pad,height:offset+pad},textShadowRadius:fontSize*0.55}}>{wrapped}</Text>
  </View>;
}

const amber='#ffa124',ink='#0b0b0d',soft='#b6b6c1';
const line={flexDirection:'row',alignItems:'center'};
const heading={color:'white',fontSize:21,fontWeight:'700'};
const field={color:'white',padding:15,borderRadius:14,backgroundColor:'#222227',fontSize:16,marginVertical:5};
function Button({title,go,active,wide,children}){
  return <Pressable accessibilityRole="button" accessibilityLabel={title} accessibilityState={{selected:!!active}}
    onPress={go} style={({pressed})=>({minHeight:46,borderRadius:16,justifyContent:'center',paddingHorizontal:14,
      margin:3,backgroundColor:active?amber:pressed?'#39393f':'#202025',...(wide?{flex:1}:{})})}>
    {children||<Text style={{fontSize:15,fontWeight:'600',textAlign:'center',color:active?ink:'white'}}>{title}</Text>}
  </Pressable>;
}

// Keep edge gestures separate from shelf scrolling and timeline taps.
export function SwipeBack({go}){
  const start=React.useRef(null);
  return <View testID="edge-back" style={{position:'absolute',left:0,top:0,bottom:0,width:18}}
    onStartShouldSetResponder={()=>true}
    onResponderGrant={e=>{const {pageX,pageY}=e.nativeEvent;start.current={pageX,pageY};}}
    onResponderTerminate={()=>{start.current=null;}}
    onResponderRelease={e=>{
      const from=start.current,to=e.nativeEvent.changedTouches?.[0]||e.nativeEvent;
      start.current=null;
      if(!from||!to)return;
      const dx=to.pageX-from.pageX;
      if(dx>=54&&dx>Math.abs(to.pageY-from.pageY)*2)go();
    }}/>;
}
export function BackArrow({go}){
  return <Pressable accessibilityRole="button" accessibilityLabel="Back" onPress={go}
    style={{width:46,height:46,alignItems:'center',justifyContent:'center'}}><Glyph name="ArrowBack"/></Pressable>;
}

// Static facts share one scroll surface. Only Back and program actions take focus.
export function InfoPanel({title,items,back,about=false,media,program,unit=1,scrollBy,actions}) {
  const {height,width}=useWindowDimensions();
  const scroll=React.useRef(null),offset=React.useRef(0);
  React.useLayoutEffect(()=>{
    if(!scrollBy)return;
    scrollBy.current=direction=>scroll.current?.scrollTo({y:Math.max(0,offset.current+direction*84*unit),animated:false});
    return ()=>{scrollBy.current=null;};
  },[scrollBy,unit]);
  const u=unit,pad=(width/u<480?16:22)*u;
  const body={fontSize:15*u,lineHeight:21*u,color:'#f3f3f6'};
  const muted={...body,color:soft,fontSize:14*u};
  const hero={...body,fontWeight:'700',fontSize:20*u,lineHeight:25*u};
  const section=(name,icon)=><View style={{...line,gap:7*u,marginTop:14*u,marginBottom:5*u}}>
    <Image source={{uri:icons[icon]}} style={{width:15*u,height:15*u}}/>
    <Text style={{color:amber,fontSize:13*u,fontWeight:'700'}}>{name}</Text>
    <View style={{height:u,flex:1,backgroundColor:'#ffffff20'}}/>
  </View>;
  function fact(name,value,key){
    return <View key={key} accessible accessibilityLabel={name+' · '+value}
      style={{flexDirection:'row',gap:10*u,paddingVertical:2*u}}>
      <Text style={{...muted,width:'30%'}}>{name}</Text>
      <Text style={{...body,flex:1,fontWeight:'500'}}>{value}</Text>
    </View>;
  }
  function tracks(name,icon,values){
    if(!values.length)return null;
    const counts=new Map();
    for(const track of values)counts.set(track,(counts.get(track)||0)+1);
    return <>{section(name,icon)}
      {Array.from(counts,([track,n])=>{
        const parts=track.split(' - '),primary=parts.shift();
        const isDefault=parts.includes('Default');
        return <View key={track} style={{...line,gap:8*u,paddingVertical:4*u}}>
          <View style={{flex:1}}>
            <Text style={body}>{primary}</Text>
            {parts.some(t=>t!=='Default')&&<Text style={muted}>{parts.filter(t=>t!=='Default').join(' · ')}</Text>}
          </View>
          {isDefault&&<Text style={{...muted,color:amber}}>Default</Text>}
          {n>1&&<Text style={muted}>{n} tracks</Text>}
        </View>;
      })}</>;
  }
  return <View testID="info-panel" style={{width:'94%',maxWidth:(scrollBy?520:448)*u,
    maxHeight:height*(scrollBy ? .9 : .82),alignSelf:'center',
    borderRadius:20*u,borderWidth:1,borderColor:'#ffffff22',backgroundColor:'#161619',overflow:'hidden'}}>
    <View style={{...line,paddingHorizontal:pad,minHeight:50*u,borderBottomWidth:1,borderBottomColor:'#ffffff16'}}>
      <Pressable accessibilityRole="button" accessibilityLabel="Back" onPress={back}
        style={{width:40*u,height:44*u,marginLeft:-10*u,justifyContent:'center',alignItems:'center'}}>
        <Image source={{uri:icons.ArrowBack}} style={{width:19*u,height:19*u}}/>
      </Pressable>
      <Text style={{...heading,fontSize:17*u,flex:1}}>{title}</Text>
    </View>
    <ScrollView ref={scroll} style={{flexShrink:1,flexGrow:0}} onScroll={e=>{offset.current=e.nativeEvent.contentOffset.y;}}
      scrollEventThrottle={16} contentContainerStyle={{paddingHorizontal:pad,paddingVertical:14*u}}>
      {about&&<Image source={Platform.OS==='web'?{uri:require('./felzy-wordmark.png')}:require('./felzy-wordmark.png')}
        resizeMode="contain" style={{width:112*u,height:47*u,marginBottom:6*u}}/>}
      {media?<><Text style={hero}>{media.title}</Text>
        {!!media.meta&&<Text style={{...muted,marginTop:4*u}}>{media.meta}</Text>}
        {!!media.fields.length&&section('File Details','VideoLibrary')}
        {media.fields.map(([k,v])=>fact(k,v,k))}
        {tracks('Audio','VolumeUp',media.sounds)}
        {tracks('Subtitles','Subtitles',media.captions)}</>:program?<><Text style={hero}>{program.title}</Text>
        {!!program.episode&&<Text style={body}>{program.episode}</Text>}
        <Text style={{...muted,color:amber,marginVertical:7*u}}>{program.time}</Text>
        {program.live&&<View style={{height:3*u,backgroundColor:'#ffffff26',marginBottom:12*u}}>
          <View style={{height:3*u,backgroundColor:amber,width:program.progress+'%'}}/></View>}
        <Text style={body}>{program.summary||'No description available'}</Text></>:
        items.map((name,i)=>{
          const split=name.indexOf(' · ');
          if(split>0&&split<=22&&!about&&title!=='Session Log'&&!(title==='File Info'&&!i))
            return fact(name.slice(0,split),name.slice(split+3),i);
          return <Text key={i} style={{...body,paddingVertical:3*u,...(title==='File Info'&&!i?{fontWeight:'700',marginBottom:5*u}:{}),
            ...(title==='Session Log'?{fontSize:13*u,borderBottomWidth:1,borderBottomColor:'#ffffff12'}:{})}}>{name}</Text>;
        })}
    </ScrollView>
    {actions}
  </View>;
}

export function Access({brand,model,pick,cancel,signIn,qr}){
  const {kind,items=[],title,detail,code}=model;
  const {serverAddress,addressFields,splitAddress,defaultPort,warning}=require('./serverAddress');
  const [server,change]=useState(()=>addressFields(kind==='credentials'?items[0]||'':'','https','',model.service));
  const username=kind==='credentials'?items[1]||'':'';
  const [fields,update]=useState([username,'']);
  const [issue,notice]=useState('');
  const [manual,setManual]=useState(!!username&&!!title?.includes('Jellyfin'));
  const [cloud,setCloud]=useState(kind==='credentials'&&!!title?.includes('Emby')&&(!items[0]||items[0]==='https://'));
  const form=kind==='credentials',link=kind==='link',seerr=model.service==='seerr';
  return <SafeAreaView style={{flex:1,backgroundColor:ink}}>
      <BackArrow go={cancel}/>
      <ScrollView automaticallyAdjustKeyboardInsets keyboardShouldPersistTaps="handled" contentContainerStyle={{flexGrow:1,justifyContent:form?'flex-start':'center',padding:24}}>
        <View style={{width:'100%',maxWidth:456,alignSelf:'center'}}>
          <Image source={brand} resizeMode="contain" style={{width:110,height:48,marginBottom:28}}/>
          <Text style={{...heading,fontSize:30,marginBottom:12}}>{cloud?'Emby Connect':title||(link?'Link Plex':form?'Sign In':kind==='servers'?'Select Server':'Connect a Server')}</Text>
          {!!detail&&<Text style={{color:soft,marginBottom:12}}>{detail}</Text>}
          {form?<>
            {title?.includes('Emby')&&<Button title={cloud?'Use Server':'Emby Connect'} go={()=>{update(['','']);notice('');setCloud(!cloud);}}/>}
            {cloud?<Text style={{color:soft}}>Sign in with your Emby Connect email and password at connect.emby.media.</Text>:<>
            <View style={{flexDirection:'row',gap:10,marginBottom:10}}>
              {['https','http'].map(s=><Button key={s} title={s.toUpperCase()} active={server.scheme===s}
                go={()=>{notice('');change({...server,scheme:s});}}/>)}
            </View>
            {(splitAddress(server.address,server.scheme)?.scheme||server.scheme)==='http'&&
              <Text style={{color:soft,marginBottom:10}}>{warning}</Text>}
            <TextInput accessibilityLabel="Server address" placeholder="IP address or hostname" placeholderTextColor={soft}
              autoCapitalize="none" autoCorrect={false} keyboardType="url" value={server.address}
              onChangeText={address=>change(old=>({...old,address}))} onBlur={()=>change(old=>addressFields(old.address,old.scheme,old.port,model.service))} style={field}/>
            <TextInput accessibilityLabel="Port" placeholder={'Port · '+(defaultPort(splitAddress(server.address,server.scheme),model.service))}
              placeholderTextColor={soft} keyboardType="number-pad" value={server.port} onChangeText={port=>change(old=>({...old,port}))} style={field}/>
            {!seerr&&!title?.includes('Emby')&&<Button title="Quick Connect" go={()=>{
              const result=serverAddress(server.address,server.scheme,server.port);
              if(result.error)return notice(result.error);
              signIn(result.url,'','');
            }}/>}</>}
            {!!issue&&<Text style={{color:soft}}>{issue}</Text>}
            {(manual||title?.includes('Emby'))&&[cloud?'Email or Username':'Username','Password'].map((name,i)=><TextInput key={name}
              accessibilityLabel={name} placeholder={name} placeholderTextColor={soft} autoCapitalize="none"
              autoCorrect={false} value={fields[i]} keyboardType='default' secureTextEntry={i===1}
              onChangeText={value=>update(old=>old.map((v,j)=>i===j?value:v))} style={field}/>)}
            <View style={{height:14}}/>
            <Button title={seerr?'Continue':'Sign In'} active go={()=>{
              const result=serverAddress(server.address,server.scheme,server.port,model.service);
              if(seerr)return result.error?notice(result.error):signIn(result.url);
              if(!manual&&!title?.includes('Emby')){
                if(result.error)return notice(result.error);
                notice('');setManual(true);return;
              }
              if((!cloud&&result.error)||!fields[0].trim())return notice(cloud?'Enter your email or username.':result.error||'Enter your username.');
              signIn(cloud?"":result.url,fields[0].trim(),fields[1]);update([fields[0],'']);
            }}/>
          </>:link?<View style={{alignItems:'center'}}>
            {qr}<Text selectable style={{...heading,fontSize:36,letterSpacing:6,margin:18}}>{code}</Text>
            <Button title="Open Plex Link" active go={()=>Linking.openURL('https://www.plex.tv/link/?pin='+encodeURIComponent(code))}/>
            <Button title="Get a New Code" go={()=>pick(0)}/>
          </View>:kind==='loginError'?null:(items.length?items:['Try Again']).map((v,i)=><Button key={i} title={v} active={i===(model.selection||0)} go={()=>pick(i)}/>)}

        </View>
      </ScrollView>
      <SwipeBack go={cancel}/>
  </SafeAreaView>;
}

function Glyph({name,size=22,dark=false}) {
  return <Image source={{uri:icons[dark?name+'Dark':name]}} resizeMode="contain" style={{width:size,height:size}}/>;
}
function DetailActions({actions,detailIcons,trackLabels}) {
  const controls=[],tracks=[];
  for(const [name,go] of actions) {
    const icon=detailIcons[name],track=name in trackLabels;
    const primary=name==='Play'||name==='Resume';
    const label=track?trackLabels[name]:primary||!icon?name:null;
    (track?tracks:controls).push(
      <Pressable key={name} accessibilityRole="button" accessibilityLabel={name} onPress={go}
        accessibilityValue={track?{text:label}:undefined}
        style={({pressed})=>({...line,minHeight:46,minWidth:46,justifyContent:'center',borderRadius:23,
          paddingHorizontal:label?14:0,backgroundColor:pressed?'#606064':primary?'white':'#202025',
          ...(track?{flex:1,minWidth:0,maxWidth:240}:{})})}>
        {icon&&<Glyph name={icon} size={track?18:23} dark={primary}/>}
        {!!label&&<Text numberOfLines={1} style={{flexShrink:1,marginLeft:icon?6:0,fontSize:15,
          fontWeight:'600',color:primary?ink:'white'}}>{label}</Text>}
        {track&&<Text style={{marginLeft:6,color:soft}}>▾</Text>}
      </Pressable>);
  }
  return <View style={{gap:8,marginVertical:4}}>
    <View style={{...line,flexWrap:'wrap',gap:6}}>{controls}</View>
    {!!tracks.length&&<View style={{...line,gap:6}}>{tracks}</View>}
  </View>;
}

const chrome={backgroundColor:'rgba(28,28,30,.96)',borderRadius:40,borderWidth:1,borderColor:'#ffffff24'};
export function MobileHome({palette,model,Art,run,activate,contextEvents,profile,posterContent,caption,expanded,setExpanded,tools,guideView,leaveGuide,
  panel,record,actions,detailIcons,trackLabels,peers,openPeer,back,episodeIndex,posterTitle,wideCard,concealed,facts,seasons,season,selectSeason,grid,headingText}){
  const {width,height}=useWindowDimensions();
  const {accent:amber='#ffa124',textMuted:soft='#b6b6c1',text:foreground='white'}=palette||{};
  const inset=width>=600?24:16;
  const wideLandscape=height>=500&&width>=700&&width>height;
  const shelfRow=expanded?.scope===model.scope&&!panel?model.rows[expanded.index]:null;
  const closeShelf=()=>setExpanded(null);
  const [inner,setInner]=useState(null);
  const area=inner?.width===width?inner.available:width-inset*2;
  const explore=model.view==='explore';
  const home=(model.view==='home'||explore)&&!panel&&!shelfRow;
  const [search,setSearch]=useState(false),[term,setTerm]=useState('');
  const tabs=[['Home','Home','home'],[model.serverGroups?.length?'Servers':'Libraries','VideoLibrary','libraryGroup'],
    ...(model.nav.some(n=>n.action==='guide')?[['Live TV','Tv','guide']]:[]),
    ...(model.nav.some(n=>n.action==='explore')?[['Explore','Explore','explore']]:[])];
  const columns=Math.max(2,Math.floor(area/112)),size=Math.floor((area-12*(columns-1))/columns);
  function navigate(action) {
    if(guideView){
      if(action==='guide')return;
      leaveGuide();
    }
    closeShelf();
    if(action==='explore'&&home&&explore&&!search&&!guideView)return;
    if(action==='search')return setSearch(!search);
    setSearch(false);
    run(action);
  }
  const avatar=model.avatar?<Image source={{uri:model.avatar}} style={{width:30,height:30,borderRadius:15}}/>:
    <View style={{width:30,height:30,borderRadius:15,backgroundColor:'#5b447b',alignItems:'center',justifyContent:'center'}}>
      <Text style={{color:foreground,fontWeight:'700'}}>{Array.from(profile||'?')[0]}</Text>
    </View>;
  const card=(v,w,go)=>{
    const wide=wideCard(v),h=Math.round(w*(wide ? .5625 : 1.5));
    const subtitle=caption(v);
    const title=wide&&v.kind==='episode'?(concealed(v)?'Episode':v.caption||posterTitle(v)):v.title;
    return <Pressable accessibilityRole="button" accessibilityLabel={title} onPress={()=>go(v)}
      {...contextEvents(v)} style={({pressed})=>({width:w,marginRight:12,marginBottom:18,opacity:pressed ? .65 : 1})}>
      <View style={{width:w,height:h,backgroundColor:palette?.surface||'#242429',borderRadius:12,overflow:'hidden'}}>
        {posterContent(v,w,h)}
      </View>
      <Text numberOfLines={1} style={{color:foreground,fontSize:14,fontWeight:'600',marginTop:7}}>{title}</Text>
      {!!subtitle&&<Text numberOfLines={1} style={{color:soft,fontSize:12,marginTop:2}}>{subtitle}</Text>}
    </Pressable>;
  };
  const poster=108,episodeWidth=Math.round(poster*1.85);
  const shelf=(title,items,go,index)=><View style={{marginBottom:home?0:5}}>
    {!!title&&<View style={{...line,justifyContent:'space-between',minHeight:32}}>
      <Text numberOfLines={1} style={{...heading,fontSize:18,flex:1}}>{title}</Text>
      {home&&items.length>0&&<Pressable accessibilityRole="button" accessibilityLabel="View All" hitSlop={6}
        onPress={()=>setExpanded({scope:model.scope,index})} style={{paddingHorizontal:10,paddingVertical:6}}>
        <Text style={{color:soft,fontSize:14,fontWeight:'600'}}>View All  ›</Text>
      </Pressable>}
    </View>}
    <FlatList horizontal
      {...(Platform.OS==='android'?{windowSize:3,initialNumToRender:Math.ceil(width/poster),maxToRenderPerBatch:4}:{})}
      key={index===0?'episodes-'+season:'shelf'}
      {...(index===0&&episodeIndex>0&&episodeIndex<items.length&&items.every(v=>v.kind==='episode')?{
        initialScrollIndex:episodeIndex,
        getItemLayout:(_,i)=>({length:episodeWidth+12,offset:(episodeWidth+12)*i,index:i})
      }:{})} style={{marginRight:-inset,marginLeft:-inset}} contentContainerStyle={{paddingLeft:inset}} data={items} keyExtractor={(v,i)=>String(i)} showsHorizontalScrollIndicator={false}
      renderItem={({item})=>card(item,wideCard(item)?episodeWidth:poster,go)}/>
  </View>;
  const cast=()=>run('castPicker');
  const selected=guideView?'guide':search||model.searchTerm?'search':explore?'explore':home?'home':'libraryGroup';
  const tab=([title,icon,action])=><Pressable key={action} onPress={()=>navigate(action)}
    accessibilityRole="button" accessibilityLabel={title} accessibilityState={{selected:action===selected}}
    style={({pressed})=>({height:52,alignItems:'center',borderRadius:28,gap:3,
      backgroundColor:pressed||selected===action?'#ffffff29':'transparent',
      flex:1,justifyContent:'center'})}>
    <Glyph name={action==='explore'&&model.seerrBadge?'Seerr':icon}/>
    <Text numberOfLines={1} style={{fontSize:width>=600?13:11,fontWeight:'600',color:foreground}}>{title}</Text>
  </Pressable>;
  const nav=<View pointerEvents="box-none" style={{...line,position:'absolute',bottom:wideLandscape?12:20,height:62,left:12,right:12,justifyContent:'center',gap:10}}>
    <View style={{...line,...chrome,padding:4,flex:width>=600?undefined:1,maxWidth:112*tabs.length,...(width>=600?{width:Math.min(width-144,112*tabs.length)}:{})}}>{tabs.map(tab)}</View>
    <Pressable accessibilityLabel="Search" accessibilityRole="button" onPress={()=>navigate('search')}
      style={{...chrome,...(width>=600?{position:'absolute',right:0}:{}),width:52,height:52,alignItems:'center',justifyContent:'center',backgroundColor:search?'#454548':'#202022'}}>
      <Glyph name="Search" size={26}/>
    </Pressable>
  </View>;
  const hero=panel?{...panel,...record}:null;
  const heroW=Math.floor(area),heroH=Math.round(Math.min(heroW*.56,height*.42));
  const asGrid=grid||!!shelfRow;
  const gridItems=shelfRow?shelfRow.items:grid?model.rows.flatMap(v=>v.items):[];
  return <SafeAreaView style={{flex:1,backgroundColor:palette?.bg||'#0e0f11'}}>
    <View style={{flex:1}}>
      <View accessibilityElementsHidden={!!guideView} importantForAccessibility={guideView?'no-hide-descendants':'auto'} style={{flex:1,paddingHorizontal:inset}} onLayout={e=>{const available=e.nativeEvent.layout.width-inset*2;
        if(available>0&&available!==area)setInner({width,available});}}>
        <View style={{...line,minHeight:home&&wideLandscape?72:80,gap:home&&wideLandscape?16:12,marginLeft:home?-8:0,marginRight:home&&!wideLandscape?-8:0}}>
          {home?<Image accessibilityLabel="Felzy" source={Platform.OS==='web'?{uri:require('./generated/felzy-mark.png')}:require('./generated/felzy-mark.png')}
            resizeMode="contain" style={{width:32,height:32}}/>:<BackArrow go={shelfRow?closeShelf:back}/>}
          <View style={{flex:1}}/>
          {home&&model.canCast&&<Pressable accessibilityLabel="Cast to Device" accessibilityRole="button" onPress={cast}
            style={{width:40,height:40,borderRadius:20,backgroundColor:'#28292b',alignItems:'center',justifyContent:'center'}}>
            <View style={{width:19,height:14,borderWidth:1.5,borderRadius:2,borderColor:'#eee'}}>
              {[11,7,3].map(n=><View key={n} style={{position:'absolute',bottom:-2,left:-2,width:n,height:n,borderTopRightRadius:n,
                backgroundColor:'#28292b',borderRightWidth:1.5,borderTopWidth:1.5,borderColor:'#eee'}}/>)}
            </View>
          </Pressable>}
          <Pressable accessibilityRole="button" accessibilityLabel={profile} onPress={()=>navigate('account')} hitSlop={6}>{avatar}</Pressable>
        </View>
        {search&&<View style={line}><TextInput style={{...field,flex:1}} autoFocus value={term} onChangeText={setTerm}
          accessibilityLabel="Search" placeholder="Search your library" placeholderTextColor={soft} returnKeyType="search"
          onSubmitEditing={()=>{if(term.trim()){setSearch(false);run('term:'+term.trim());}}}/>
          <Button title="Cancel" go={()=>setSearch(false)}/></View>}
        <FlatList {...(Platform.OS==='android'&&home&&!asGrid?{initialNumToRender:4,maxToRenderPerBatch:2}:{})}
          key={panel?'details':asGrid?'grid'+columns:model.scope} data={panel?[]:asGrid?gridItems:model.rows}
          contentContainerStyle={{paddingTop:home?7:0,paddingBottom:94}} showsVerticalScrollIndicator={false} numColumns={asGrid&&!panel?columns:1} keyExtractor={(v,i)=>String(i)} windowSize={Platform.OS==='android'&&home&&!asGrid?3:7}
          ListHeaderComponent={<>
            {hero&&<View style={{marginBottom:16}}>
              {hero.art!=null&&<Pressable disabled={!!panel} onPress={()=>activate(hero)}
                style={{borderRadius:18,overflow:'hidden',backgroundColor:'#202025'}}>
                <Art hero item={hero} style={{width:heroW,height:heroH}}/></Pressable>}
              <Text style={{...heading,fontSize:27,marginTop:12}}>{hero.title}</Text>
              <Text style={{color:amber,marginVertical:7}}>{facts(hero)}</Text>
              {panel&&<DetailActions {...{actions,detailIcons,trackLabels}}/>}
              {!!hero.summary&&(concealed(hero)?
                <SpoilerText numberOfLines={3} style={{fontSize:16,color:soft,marginTop:10}}>{hero.summary}</SpoilerText>:
                <Text numberOfLines={panel?undefined:3} style={{fontSize:16,lineHeight:23,color:soft,marginTop:10}}>{hero.summary}</Text>)}
            </View>}
            {!panel&&!home&&<Text style={heading}>{shelfRow?.title||model.seriesTitle||headingText||model.searchTerm}</Text>}
            {!panel&&!!seasons.length&&<ScrollView horizontal>{seasons.map((v,i)=><Button key={i} title={v} active={i===season} go={()=>selectSeason(i)}/>)}</ScrollView>}
            {!panel&&grid&&<ScrollView horizontal style={{marginVertical:12}}>{tools.map(([v,go],i)=><Button title={v} key={i} go={go}/>)}</ScrollView>}
          </>}
          ListEmptyComponent={panel?peers.length?shelf(model.extras===peers?'Trailers & Extras':'Related',peers,openPeer):null:
            <Text style={{color:soft,paddingVertical:24}}>{model.empty||'No titles available'}</Text>}
          renderItem={({item,index})=>asGrid?card(item,size,activate):shelf(item.title,item.items,activate,index)}/>
      </View>
      {guideView}
      {nav}
      {(search||!home||explore||guideView)&&<SwipeBack go={search?()=>setSearch(false):shelfRow?closeShelf:guideView?leaveGuide:back}/>}
    </View>
  </SafeAreaView>;
}

export function TouchPlayer({s,logo,dashboard,episode,menuTitle,open,controls,icon,chapter,status,ratio,enter,rows,pick,page,hide,wake,columns,clock,duration,pos,
  command,hint,quickSeek,pip,listen,roomLabel,skip,onSkip,closeMenu,back,next,left,summary,artwork,markers}){
  const {width,height}=useWindowDimensions();
  const [expanded,expand]=useState(false);
  React.useEffect(()=>{if(!open||page)expand(false);},[open,page]);
  const tap=React.useRef(null);
  React.useEffect(()=>()=>clearTimeout(tap.current),[]);
  function doubleTap(direction){
    if(s.live)enter('toggle');
    else if(duration>0)quickSeek(direction);
  }
  function touch(e){
    const x=e.nativeEvent.pageX??e.nativeEvent.locationX;
    if(tap.current){
      clearTimeout(tap.current);tap.current=null;
      doubleTap(x<width/2?-1:1);
    }else tap.current=setTimeout(()=>{tap.current=null;open?hide():wake();},240);
  }
  const shade={backgroundColor:'rgba(0,0,0,.72)',padding:10};
  const trackWidth=React.useRef(0);
  const pad=width>=700?32:12;
  const group=(keys)=>controls.filter(([key,,disabled])=>keys.includes(key)&&!disabled);
  const transport=group(['previous','prevChapter','rewind','back','toggle','forward','nextChapter','next']);
  const settings=group(['chapters','options','audio','subs','fit','info']);
  const stacked=width-pad*2<(transport.length+settings.length)*48;
  const action=([key,title],go)=>{
    const primary=key==='toggle';
    return <Pressable key={key} accessibilityLabel={title} accessibilityRole="button"
      onPress={go||(()=>enter(key))} style={{width:48,height:48,alignItems:'center',justifyContent:'center'}}>
      {({pressed})=><View style={{width:38,height:38,borderRadius:19,justifyContent:'center',alignItems:'center',
        backgroundColor:primary||pressed?'white':key==='info'&&columns.length?amber:'#34343be6'}}>
        {icon(key==='back'?'stop':key,primary||pressed,primary?27:22)}
      </View>}
    </Pressable>;
  };
  const groupRow=items=><ScrollView horizontal showsHorizontalScrollIndicator={false}
    style={{flexGrow:0}} contentContainerStyle={{flexGrow:1,justifyContent:'center'}}>{items.map(item=>action(item))}</ScrollView>;
  const subtitle=[...new Set([s.series&&episode,chapter,roomLabel].filter(Boolean))].join('  ·  ');
  const message=s.failed?'Playback Failed':s.buffering?'Buffering…':s.effectError||hint;
  return <SafeAreaView style={{position:'absolute',top:0,left:0,right:0,bottom:0,overflow:'hidden',justifyContent:'space-between'}}>
    {s.TapSurface?<s.TapSurface style={{position:'absolute',top:0,left:0,right:0,bottom:0}}
      onSurfaceTap={({nativeEvent:{direction}})=>direction?doubleTap(direction):open?hide():wake()}/>:
      <Pressable style={{position:'absolute',top:0,left:0,right:0,bottom:0}} onPress={touch} accessibilityRole="button" accessibilityLabel="Playback Controls"/>}
    {open&&!s.ended&&!page&&<View style={{...line,...shade,paddingHorizontal:pad}}>
      {logo({width:Math.min(134,width*.2),height:48,marginRight:10})}
      <Pressable disabled={!summary} accessibilityRole={summary?'button':undefined} accessibilityLabel={summary?'Show Summary':undefined} onPress={()=>{wake();expand(v=>!v);}} style={{flex:1,marginRight:10}}>
        <Text style={{...heading,fontSize:19}} numberOfLines={2}>{s.series||s.title||'Live TV'}</Text>
        {!!subtitle&&<Text style={{color:soft,fontSize:14}} numberOfLines={1}>{subtitle}</Text>}
      </Pressable>
      {listen&&action(['listen',s.listening?'Return to Video':'Audio Only'],()=>{hide();listen();})}
      {pip&&action(['pip','PiP'],()=>{hide();pip();})}
    </View>}
    {open&&expanded&&!page&&!!summary&&<ScrollView style={{...shade,maxHeight:height*.24,flexGrow:0}}>
      <Text style={{color:'white',fontSize:16}}>{summary}</Text>
    </ScrollView>}
    {!!dashboard&&!expanded&&<ScrollView testID="playback-dashboard" style={{marginTop:'auto',marginHorizontal:12,
      marginBottom:open?4:12,flexGrow:0,flexShrink:1,maxHeight:height*(open ? .38 : .78),
      backgroundColor:'#09090dce',borderRadius:14}} contentContainerStyle={{paddingVertical:10,
      flexDirection:width<720?'column':'row'}}>{dashboard}</ScrollView>}
    {!open&&!!message&&<Text pointerEvents="none" style={{...shade,color:'white',alignSelf:'center',position:'absolute',top:'46%'}}>{message}</Text>}
    {open&&!page&&!s.ended&&<View testID="touch-transport" style={{paddingHorizontal:pad,paddingBottom:4,marginTop:dashboard&&!expanded?0:'auto'}}>
      {/* Paint through the safe area without moving touch targets under the home indicator. */}
      <View testID="transport-shade" pointerEvents="none" style={{position:'absolute',top:0,left:-width,right:-width,
        bottom:-height,backgroundColor:shade.backgroundColor}}/>
      {!!message&&<Text pointerEvents="none" style={{...shade,position:'absolute',bottom:'100%',alignSelf:'center',
        color:'white',borderRadius:8}}>{message}</Text>}
      {width<600&&!!status&&!s.live&&<Text style={{color:soft,fontSize:12,textAlign:'right'}}>{status}</Text>}
      {!s.live&&duration>0&&<View style={{...line,gap:14,paddingHorizontal:5}}>
        <Text style={{color:'white'}}>{clock(pos)}</Text>
        <Pressable accessibilityLabel="Seek" accessibilityRole="button" style={{flex:1,height:44,justifyContent:'center'}}
          onLayout={e=>{trackWidth.current=e.nativeEvent.layout.width;}}
          onPress={e=>{
            if(!trackWidth.current)return;
            command('jump',Math.floor(duration*Math.min(1,Math.max(0,e.nativeEvent.locationX/trackWidth.current))));
            wake();
          }}>
          <View pointerEvents="none" style={{height:5,borderRadius:3,backgroundColor:'#ffffff66'}}>
            <View style={{height:5,borderRadius:3,width:ratio*100+'%',backgroundColor:amber}}/>
            {markers&&(s.markers||[]).filter(m=>['intro','credits'].includes(m.type)&&m.start>=0&&m.end>m.start&&m.end<=duration).map((m,i)=>
              <View key={'range'+i} style={{position:'absolute',left:m.start/duration*100+'%',width:(m.end-m.start)/duration*100+'%',height:5,backgroundColor:'#ffce80'}}/>)}
            {markers&&(s.chapters||[]).filter(c=>c.time>0&&c.time<duration).map((c,i)=>
              <View testID="chapter-marker" key={i} style={{position:'absolute',left:c.time/duration*100+'%',height:5,width:2,backgroundColor:'#151515'}}/>)}
            <View style={{position:'absolute',left:ratio*100+'%',marginLeft:-7,top:-4,width:14,height:14,borderRadius:7,backgroundColor:'white'}}/>
          </View>
        </Pressable>
        <Text style={{color:'white'}}>{'−'+clock(Math.max(0,duration-pos))+(width>=600&&status?'  ·  '+status:'')}</Text>
      </View>}
      {stacked?<>{groupRow(transport)}{groupRow(settings)}</>:
        <View style={{...line,justifyContent:'space-between'}}>
          <View style={line}>{transport.map(item=>action(item))}</View>
          <View style={line}>{settings.map(item=>action(item))}</View>
        </View>}
    </View>}
    {!page&&!!skip&&<View style={{position:'absolute',right:pad,bottom:open?(stacked?178:122):18}}>
      <Button active title={skip.type==='intro'?'Skip Intro':'Skip Credits'} go={onSkip}/>
    </View>}
    {s.ended&&!!next&&<View style={{...shade,alignSelf:'flex-end',marginTop:'auto',maxWidth:390}}>
      <Text style={{color:amber}}>Up Next · {left} s</Text>
      <Text style={heading} numberOfLines={2}>{next}</Text>
      <View style={line}><Button active title="Play Now" go={()=>command('next')}/><Button title="Cancel" go={()=>command('back')}/></View>
    </View>}
    {!!page&&rows.some(r=>r.readOnly)&&<View pointerEvents="box-none" style={{flex:1,justifyContent:'center'}}>
      <InfoPanel title={menuTitle} items={rows.map(r=>r.name)} back={closeMenu}/>
    </View>}
    {!!page&&!rows.some(r=>r.readOnly)&&<View style={{backgroundColor:'#151518fa',borderRadius:20,padding:10,
      marginBottom:10,alignSelf:'center',width:'96%',maxWidth:page==='chapters'?1100:456,maxHeight:height*.78,marginTop:'auto',flexShrink:1}}>
      <View style={line}>
        <BackArrow go={closeMenu}/>
        <Text style={{...heading,flex:1,marginHorizontal:10}}>{menuTitle}</Text>
      </View>
      <ScrollView key={page} horizontal={page==='chapters'} style={{flexShrink:1}}>
        {!rows.length&&<Text style={{color:soft,padding:12}}>None Available</Text>}
        {rows.map((row,i)=>page==='chapters'?
          <Pressable key={i} accessibilityRole="button" accessibilityLabel={row.name+'  '+row.detail}
            onPress={()=>pick(i)} style={{width:164,marginRight:10}}>
            <View style={{height:92,justifyContent:'center',alignItems:'center',backgroundColor:'#242428',
              borderRadius:8,overflow:'hidden',borderWidth:row.checked?2:0,borderColor:amber}}>
              <Text style={{color:soft}}>{i+1}</Text>
              {artwork({position:'absolute',width:164,height:92},'chapters:'+i)}
              <Text style={{position:'absolute',bottom:4,right:6,color:'white',backgroundColor:'#000a'}}>{row.detail}</Text>
            </View>
            <Text numberOfLines={1} style={{color:'white',marginVertical:6}}>{row.name}</Text>
          </Pressable>:
          <Pressable key={i} accessibilityRole="button" accessibilityLabel={row.name} accessibilityState={{selected:!!row.checked}}
            onPress={()=>pick(i)} style={({pressed})=>({...line,minHeight:44,paddingHorizontal:12,paddingVertical:6,
              borderRadius:12,gap:10,backgroundColor:pressed?'#38383d':row.checked?'#272729':'transparent'})}>
            <Text style={{color:'white',fontSize:16,flex:1}}>{row.name}</Text>
            {row.checked?<Text style={{color:amber,fontSize:18}}>✓</Text>:!!row.detail&&<Text style={{color:soft,fontSize:15,maxWidth:'45%'}}>{row.detail}</Text>}
          </Pressable>)}
      </ScrollView>
    </View>}
    <SwipeBack go={expanded?()=>expand(false):back}/>
  </SafeAreaView>;
}
