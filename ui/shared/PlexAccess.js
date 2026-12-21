import {Access,BackArrow,SwipeBack} from './Mobile';
import React,{useLayoutEffect,useMemo,useState} from 'react';
import {ActivityIndicator,Image,Keyboard,Platform,Pressable,Text,TextInput,View,useWindowDimensions} from 'react-native';
import qrcode from 'qrcode-generator';

const web=Platform.OS==='web',brand=require('./felzy-wordmark.png');
const plexLink=code=>'https://www.plex.tv/link/?pin='+encodeURIComponent(code);
const amber='#ffa124',soft='#b7b7bf';
export function LinkQR({code,size,text,label}){
  const matrix=useMemo(()=>{
    const qr=qrcode(0,'M');
    qr.addData(text||plexLink(code));
    qr.make();
    const n=qr.getModuleCount(),bars=[];
    for(let y=0;y<n;y++)for(let x=0;x<n;){
      if(!qr.isDark(y,x)){x++;continue;}
      const start=x++;
      while(x<n&&qr.isDark(y,x))x++;
      bars.push([start+4,y+4,x-start]);
    }
    return {n:n+8,bars};
  },[code,text]);
  const unit=Math.max(1,Math.floor(size/matrix.n)),edge=unit*matrix.n;
  return <View accessible accessibilityLabel={label||(text?'Scan playback report':'Scan to link Plex')} style={{width:edge,height:edge,backgroundColor:'white',borderRadius:unit*1.6}}>
    {matrix.bars.map(([x,y,w],i)=><View key={i} style={{position:'absolute',left:x*unit,top:y*unit,width:w*unit,height:unit,backgroundColor:'#000'}}/>)}
  </View>;
}

// Only device grants have a public fallback address. Never print a session URL.
export function ServiceLink({name,qr,code,url,cancel,width,height}){
  const compact=width<height;
  const u=compact?Math.min(width/380,height/710):Math.min(width/960,height/540);
  const address=code&&url?url.replace(/^https?:\/\//i,''):'';
  const text=(value,n,color='white',weight='400',style={})=>
    <Text style={{fontSize:n*u,color,fontWeight:weight,textAlign:compact?'center':'left',...style}}>{value}</Text>;
  return <View style={{flex:1,backgroundColor:'#0b0b0d',alignItems:'center',justifyContent:'center'}}>
    <View style={{width:(compact?336:820)*u}}>
      <Image source={web?{uri:brand}:brand} resizeMode="contain" style={{width:102*u,height:38*u,alignSelf:compact?'center':'flex-start'}}/>
      <View style={{flexDirection:compact?'column':'row',alignItems:'center',justifyContent:'space-between',marginVertical:20*u}}>
        <View style={{width:(compact?336:450)*u}}>
          {text('SIGN IN',12,amber,'700',{letterSpacing:2*u})}
          {text('Connect '+name,compact?26:34,'white','700',{marginVertical:10*u})}
          {text('Scan the QR code with your phone and approve access for Felzy.',17,soft,'400',{lineHeight:24*u})}
          {!!address&&text('Or visit '+address+' and enter this code.',16,soft,'400',{marginTop:12*u})}
          {!!code&&<View style={{alignSelf:compact?'center':'flex-start',backgroundColor:'#252528',borderRadius:12*u,paddingHorizontal:17*u,paddingVertical:10*u,marginTop:12*u}}>
            {text(code,code.length>10?19:28,'white','700',{letterSpacing:3*u})}
          </View>}
          {web&&/^https:\/\//i.test(qr)&&<a href={qr} target="_blank" rel="noopener noreferrer" style={{color:amber,fontSize:17*u,marginTop:14*u}}>Open {name} in browser</a>}
          <View style={{flexDirection:'row',alignItems:'center',justifyContent:compact?'center':'flex-start',marginVertical:16*u}}>
            <ActivityIndicator size="small" color={amber}/>{text('Waiting for approval',15,soft,'500',{marginLeft:10*u})}
          </View>
        </View>
        <View style={{width:330*u,alignItems:'center'}}><LinkQR text={qr} size={(compact?230:302)*u} label={'Scan to connect '+name}/></View>
      </View>
      <Pressable accessibilityRole="button" accessibilityLabel="Back to Services" onPress={cancel} focusable={false}
        style={{alignSelf:compact?'center':'flex-start',paddingHorizontal:21*u,paddingVertical:11*u,borderRadius:24*u,backgroundColor:'white'}}>
        {text('‹  Back to Services',16,'#101012','600')}
      </Pressable>
    </View>
  </View>;
}

export function QuickConnect({code,cancel}){
  const {width,height}=useWindowDimensions();
  const u=Math.min(width/420,height/440,web?1.4:1.3);
  const digits=Array.from(String(code));
  const cell=Math.min(48,320/digits.length);
  return <View style={{position:'absolute',left:0,top:0,width,height,backgroundColor:'#0b0b0d',alignItems:'center',justifyContent:'center',zIndex:1000}}>
    <Image source={web?{uri:brand}:brand} resizeMode="contain" style={{width:104*u,height:40*u,marginBottom:26*u}}/>
    <Text style={{color:amber,fontSize:12*u,fontWeight:'700',letterSpacing:2*u}}>JELLYFIN</Text>
    <Text style={{color:'white',fontSize:30*u,fontWeight:'700',marginVertical:8*u}}>Quick Connect</Text>
    <Text style={{color:soft,fontSize:16*u,lineHeight:23*u,width:360*u,textAlign:'center'}}>On a device signed in to Jellyfin, open your profile, choose Quick Connect and enter this code.</Text>
    <View accessible accessibilityLabel={digits.join(' ')} style={{flexDirection:'row',marginVertical:22*u}}>
      {digits.map((digit,i)=><View key={i} style={{width:cell*u,height:62*u,marginHorizontal:3*u,marginLeft:(i===3&&digits.length===6?13:3)*u,
        backgroundColor:'#232327',borderRadius:10*u,alignItems:'center',justifyContent:'center'}}>
        <Text style={{color:'white',fontSize:32*u,fontWeight:'700'}}>{digit}</Text>
      </View>)}
    </View>
    <View style={{flexDirection:'row',alignItems:'center',marginBottom:24*u}}>
      <ActivityIndicator size="small" color={amber}/><Text style={{marginLeft:9*u,color:soft,fontSize:14*u}}>Waiting for approval</Text>
    </View>
    <Pressable accessibilityRole="button" onPress={cancel} style={{borderRadius:24*u,paddingVertical:11*u,paddingHorizontal:36*u,backgroundColor:'white'}}>
      <Text style={{fontSize:16*u,color:'#101014',fontWeight:'600'}}>Cancel</Text>
    </Pressable>
  </View>;
}

export default function PlexAccess({mobile=false,model,input,pick,cancel,signIn,onField}){
  const {width,height}=useWindowDimensions();
  const {kind,code,items=[],title,detail}=model;
  const link=kind==='link',servers=kind==='servers',list=servers||kind==='providers'||kind==='choices';
  const form=kind==='credentials',seerr=form&&model.service==='seerr';
  // Only a failed form submission can use Back to reopen the input screen.
  if(kind==='loginError')cancel=()=>pick(0);
  const username=form?items[1]||'':'';
  // Only the active editor can take native focus. Restoring focus to the
  // first EditText on keyboard dismissal would override D-pad navigation.
  const {serverAddress,addressFields,splitAddress,defaultPort,warning}=require('./serverAddress');
  const [server,change]=useState(()=>addressFields(form?items[0]||'':'','https','',model.service));
  const [issue,notice]=useState('');
  const values=React.useRef([username,'']);
  const [editing,edit]=useState(-1);
  const [cloud,setCloud]=useState(form&&!!title?.includes('Emby')&&(!items[0]||items[0]==='https://'));
  const alternate=title?.includes('Emby')?'Emby Connect':'Quick Connect';
  const [manual,setManual]=useState(!!username&&alternate==='Quick Connect');
  const methods=form&&alternate==='Quick Connect'&&!manual;
  const labels=seerr?['Protocol','Server address','Port','Continue','Cancel']:methods?['Protocol','Server address','Port','Quick Connect','Sign In']:form?['Protocol','Server address','Port','Username','Password','Sign In',alternate]:list?items:kind==='busy'||kind==='loginError'?[]:[link?'Get a New Code':'Try Again'];
  const portHint=defaultPort(splitAddress(server.address,server.scheme),model.service);
  const choose=i=>{
    notice('');
    if(seerr&&i===4)return cancel();
    if(methods&&i>=3){
      const result=serverAddress(server.address,server.scheme,server.port,model.service);
      if(result.error){notice(result.error);set(1);return;}
      if(i===3)return signIn(result.url,'','');
      setManual(true);set(3);return;
    }
    if(i===6&&alternate==='Emby Connect'){
      values.current=['',''];setCloud(!cloud);set(cloud?0:3);return;
    }
    if(i===0)change({...server,scheme:server.scheme==='https'?'http':'https'});
    else if(i<5)edit(i);
    else {
      const result=cloud?{url:""}:serverAddress(server.address,server.scheme,server.port,model.service);
      if(result.error){notice(result.error);set(1);return;}
      if(i===6){signIn(result.url,'','');return;}
      if(!values.current[0].trim()){set(3);return;}
      signIn(result.url,values.current[0].trim(),values.current[1]);
      values.current[1]='';
    }
  };
  const u=Math.min(width/960,height/540);
  const [index,set]=useState(cloud?3:form&&items[0]&&items[0]!=='https://'?2:Math.min(model.selection||0,Math.max(0,labels.length-1)));
  const returnField=React.useRef(0);
  const start=Math.max(0,Math.min(labels.length-5,index-2));
  useLayoutEffect(()=>{
    if(!form)return;
    if(editing<0)change(old=>addressFields(old.address,old.scheme,old.port,model.service));
    onField?.(index,editing);
    if(editing<0)return;
    const sub=Keyboard.addListener('keyboardDidHide',()=>edit(-1));
    return ()=>sub.remove();
  },[form,index,editing]);
  const key=k=>{
    if(form&&editing>=0) {
      if(k==='back'||k==='select') {edit(-1);}
      else if(k==='up'||k==='down') {edit(-1);set(Math.max(cloud?3:0,editing+(k==='up'?-1:1)));}
      return;
    }
    if(form&&k==='select'&&index===labels.length)k='back';
    if(form&&(k==='left'||k==='right')){
      if(index===labels.length){
        if(k==='right')set(returnField.current);
      }else if(k==='left'){
        if(index===labels.length-1)set(index-1);
        else {returnField.current=index;set(labels.length);}
      }else if(index===labels.length-2)set(index+1);
      return;
    }
    if(form&&k==='down'&&index===labels.length-1)return;
    if(k==='back'&&manual){values.current=['',''];setManual(false);set(4);notice('');return;}
    if(k==='back')return cancel();
    if(form&&k==='select'&&index<labels.length)return choose(index);
    if(k==='select')return index===labels.length?cancel():pick(index);
    if(k==='up'||k==='left')set(i=>Math.max(cloud?3:0,i-1));
    if(k==='down'||k==='right')set(i=>Math.min(labels.length,i+1));
  };
  useLayoutEffect(()=>{
    if(input)input.current=key;
    const handle=e=>{
      if(editing>=0&&e.key!=='Escape')return;
      const k={ArrowDown:'down',ArrowUp:'up',ArrowRight:'right',ArrowLeft:'left',Escape:'back',Backspace:'back',Enter:'select'}[e.key];
      if(!k)return;
      e.preventDefault();e.stopImmediatePropagation();
      if(!e.repeat||!['back','select'].includes(k))key(k);
    };
    if(web&&!mobile)window.addEventListener('keydown',handle,true);
    return ()=>{if(input?.current===key)input.current=null;if(web)window.removeEventListener('keydown',handle,true);};
  });
  if(kind==='choices'&&title==='Jellyfin Quick Connect'&&code)return <QuickConnect code={code} cancel={()=>pick(0)}/>;
  if(mobile&&kind==='busy'&&title)return <View style={{flex:1,justifyContent:'center',alignItems:'center',padding:16,backgroundColor:'#0b0b0d'}}>
    <ActivityIndicator size="large" color={amber}/>
    <Text accessibilityLiveRegion="polite" style={{color:'white',fontSize:22,fontWeight:'600',textAlign:'center',marginVertical:20}}>{title}</Text>
    <View style={{position:'absolute',top:Math.max(44,height*.08),left:18}}><BackArrow go={cancel}/></View>
    <SwipeBack go={cancel}/>
  </View>;
  if(mobile&&kind!=='busy')return <Access brand={web?{uri:brand}:brand} {...{model,pick,cancel,signIn}}
    qr={link?<LinkQR code={code} size={Math.min(width*.6,220)}/>:null}/>;
  const text=(s,size,color='white',weight='500',style={})=><Text allowFontScaling={false} style={{fontSize:size*u,color,fontWeight:weight,...style}}>{s}</Text>;
  const row=(label,i,small=false)=>{
    const active=i===index,fg=active?'#111114':'white';
    return <Pressable key={i} focusable={false} accessibilityRole="button" accessibilityLabel={label}
      accessibilityState={{selected:active}} onPress={()=>i===labels.length?key('back'):pick(i)}
      {...(web?{onHoverIn:()=>set(i)}:{})}
      style={{flexDirection:'row',alignItems:'center',height:(small?41:54)*u,paddingHorizontal:18*u,
        marginBottom:8*u,borderRadius:(small?22:13)*u,backgroundColor:active?'white':'#242427'}}>
      {servers&&!small&&<View style={{marginRight:14*u}}>{[0,1].map(n=><View key={n} style={{width:22*u,height:8*u,borderColor:fg,borderWidth:1.5*u,borderRadius:2*u,marginVertical:u,justifyContent:'center'}}>
        <View style={{marginLeft:3*u,width:3*u,height:3*u,borderRadius:2*u,backgroundColor:active?'#ba5300':amber}}/></View>)}</View>}
      <Text numberOfLines={1} style={{color:fg,fontSize:(small?15:18)*u,fontWeight:'600',...(small?{}:{flex:1})}}>{label}</Text>
      {!small&&text('›',23,fg)}
    </Pressable>;
  };
  if(kind==='busy'&&!web&&!mobile&&title)return <View style={{flex:1,backgroundColor:'#0b0b0d',alignItems:'center',justifyContent:'center'}}>
    <Image source={brand} accessibilityLabel="Felzy Beta" resizeMode="contain" style={{width:width*.28,height:height*.22}}/>
  </View>;
  if(kind==='busy'&&!title)return <View style={{flex:1,backgroundColor:'#000'}}/>;
  if(kind==='busy')return <View style={{position:'absolute',top:0,left:0,width,height,zIndex:1000,
      backgroundColor:'#0b0b0d',alignItems:'center',justifyContent:'center'}}>
    <View style={{position:'absolute',bottom:height/2+36*u}}>
      <ActivityIndicator size="large" color={amber}/>
    </View>
    <Text accessibilityLiveRegion="polite" allowFontScaling={false} style={{color:'white',fontSize:26*u,
      fontWeight:'600',textAlign:'center',maxWidth:width*.9,includeFontPadding:false}}>{title||'Loading…'}</Text>
    <View style={{position:'absolute',bottom:36*u,alignSelf:'center'}}>{row('Back',0,true)}</View>
  </View>;
  const heading=seerr?'Connect Seerr':cloud?'Emby Connect':form?'Sign In to '+title:link?'Link Plex':servers?'Select Server':title||'Connect a Server';
  return <View {...(web?{onWheel:e=>{e.stopPropagation();key(e.deltaY>0?'down':'up');}}:{})}
    style={{position:'absolute',top:0,left:0,width,height,zIndex:1000,backgroundColor:'#0b0b0d',alignItems:'center',justifyContent:'center'}}>
    <View style={{width:820*u,height:(form?490:450)*u}}>
      <Image source={web?{uri:brand}:brand} resizeMode="contain" style={{width:102*u,height:38*u}}/>
      <View style={{flex:1,flexDirection:'row',alignItems:'center',justifyContent:'space-between'}}>
        <View style={{width:(list||form?350:440)*u}}>
          {text(form?'ADD SERVER':servers?'PLEX':link?'SIGN IN':'FELZY',12,amber,'700',{letterSpacing:2*u,marginBottom:10*u})}
          {text(heading,36,'white','700',{letterSpacing:-u,marginBottom:14*u})}
          {link?<>{text('Scan the QR code with your phone or visit',17,soft)}
            {web?<a href={plexLink(code)} target="_blank" rel="noopener noreferrer"
              style={{color:amber,fontSize:22*u,fontWeight:600,marginBlock:5*u,textDecoration:'underline'}}>plex.tv/link</a>:
              text('plex.tv/link',22,'white','600',{marginVertical:5*u})}
            {text('and enter this code.',17,soft)}
            <View style={{flexDirection:'row',marginTop:21*u}}>{Array.from(code).map((c,i)=><View key={i} style={{width:53*u,height:63*u,marginRight:8*u,borderRadius:11*u,backgroundColor:'#252528',justifyContent:'center',alignItems:'center'}}>{text(c,34,'white','700')}</View>)}</View>
            <View style={{flexDirection:'row',alignItems:'center',marginTop:15*u}}>
              <View style={{width:7*u,height:7*u,borderRadius:4*u,backgroundColor:amber,marginRight:9*u}}/>{text('Waiting for approval',14,soft)}
            </View></>:text(form?issue||(cloud?'Sign in with your Emby Connect email and password at connect.emby.media.':server.scheme==='http'?warning:seerr?'Enter your Seerr IP address, hostname or full URL. For a local HTTP server, the usual port is 5055.':'Enter an IP address or hostname. Leave the port blank to use the default.'):detail||(kind==='choices'?'':servers?'Choose a Plex server to open its libraries.':list?'Choose the service you want to use.':''),17,soft,'400',{lineHeight:24*u})}
        </View>
        {link&&<View style={{width:338*u,alignItems:'center'}}><LinkQR size={268*u} code={code}/></View>}
        {form&&<View style={{width:405*u}}>
          {labels.slice(0,methods?3:5).map((label,i)=>cloud&&i<3?null:<View key={label} style={{marginBottom:5*u}}>
            {text(cloud&&i===3?'Email or Username':label,14,index===i?amber:soft,'600',{marginBottom:4*u})}
            {editing===i?<TextInput autoFocus accessibilityLabel={label}
              defaultValue={i===1?server.address:i===2?server.port:values.current[i-3]} secureTextEntry={i===4} autoCapitalize="none" autoCorrect={false}
              autoComplete="off" importantForAutofill="no" keyboardType={i===1?'url':i===2?'number-pad':'default'}
              onChangeText={value=>{
                if(i===1)change(old=>({...old,address:value}));
                else if(i===2)change(old=>({...old,port:value}));
                else values.current[i-3]=value;
              }} onBlur={()=>edit(old=>old===i?-1:old)}
              returnKeyType="done" onSubmitEditing={()=>{edit(-1);set(i+1);}}
              style={{height:38*u,paddingHorizontal:14*u,color:'white',backgroundColor:'#242427',fontSize:17*u,
                borderRadius:10*u,borderWidth:2*u,borderColor:amber}}/>:
              <Pressable accessibilityRole="button" accessibilityLabel={label} focusable={false}
                onPress={()=>{set(i);choose(i);}}
                style={{height:38*u,paddingHorizontal:14*u,justifyContent:'center',backgroundColor:'#242427',
                  borderRadius:10*u,borderWidth:2*u,borderColor:index===i?'white':'transparent'}}>
                <Text numberOfLines={1} style={{color:'white',fontSize:17*u}}>
                  {[server.scheme.toUpperCase()+'  ⇄',server.address||'IP address or hostname',server.port||portHint,values.current[0],values.current[1]?'••••••••':''][i]}
                </Text>
              </Pressable>}
          </View>)}
          <View style={{flexDirection:'row',gap:12*u,marginTop:16*u}}>
            {labels.slice(-2).map((label,n)=>{
              const i=labels.length-2+n,active=index===i;
              const name=cloud&&n===1?'Use Server':label;
              return <Pressable key={name} accessibilityRole="button" accessibilityLabel={name} focusable={false}
                onPress={()=>choose(i)} style={{flex:1,height:48*u,borderRadius:25*u,backgroundColor:active?'white':'#242427',alignItems:'center',justifyContent:'center'}}>
                {text(name,17,active?'black':'white','600')}
              </Pressable>;
            })}
          </View>
        </View>}
        {list&&<View style={{width:405*u}}>
          {labels.slice(start,start+5).map((label,i)=>row(label,start+i))}
          {labels.length>5&&text((Math.min(index,labels.length-1)+1)+' of '+labels.length,13,soft,'500',{textAlign:'center'})}
        </View>}
      </View>
      <View style={{flexDirection:'row',gap:10*u}}>
        {!list&&!form&&labels.map((v,i)=>row(v,i,true))}
        {row('Back',labels.length,true)}
      </View>
    </View>
  </View>;
}
