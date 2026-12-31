import React,{useEffect,useLayoutEffect,useRef,useState} from 'react';
import {AppState,KeyboardAvoidingView,Platform,Pressable,ScrollView,Text,TextInput,View,useWindowDimensions} from 'react-native';
import {localStore,scopeOf,replacementFor} from './local-profiles';

// The host memory survives Home, detail and native-player transitions.
// A fresh process has no unlocked profile, even if it crashed during play.
const sessions=new WeakMap();
export default function LocalProfiles({screen:Screen,...props}){
  const {model,memory,dispatch,profileRequest}=props;
  let session=sessions.get(memory);
  if(!session){
    const store=localStore(profileRequest);
    session={store,ready:store.load()};
    sessions.set(memory,session);
  }
  const {store}=session;
  const [,refresh]=useState(0);
  const [ready,setReady]=useState(false),[open,setOpen]=useState(false),[error,setError]=useState(false);
  useLayoutEffect(()=>{
    let live=true;
    session.ready.then(()=>{if(live){session.loaded=true;setReady(true);}},()=>{if(live)setError(true);});
    return ()=>{live=false;};
  },[session]);
  // Home remounts after playback. Keep the player background until the profile check completes.
  if(!ready&&!error&&session.loaded)return <View style={{flex:1,backgroundColor:'#000'}}/>;
  if(!ready)return <View style={center}><Text style={label}>{error?'Local profiles could not be opened. Restart Felzy.':'Opening…'}</Text></View>;
  const status=store.view();
  if(open||status.locked)return <Manager key={status.locked?"locked":"manager"} store={store} input={props.input} model={model}
    tv={!props.mobile&&Platform.OS!=='web'} sync={profileRequest}
    finish={changed=>{
      if(changed){
        memory.current.clear();
        memory.current.set('started',true);
        if(!store.view().locked){
          const preferences=store.model(model).preferences||{};
          memory.current.set('preferences',preferences);
          dispatch('preferences:'+JSON.stringify(preferences));
          if(model.view!=='home')dispatch('home');
        }
      }
      setOpen(false);
      // Unlocking on startup also needs a render when the menu was closed.
      refresh(v=>v+1);
    }}/>;
  const current=store.model(model);
  function send(action,...args){
    if(action==='localProfiles'){
      store.initialize(model).then(()=>setOpen(true),()=>setError(true));
      return;
    }
    if(status.active&&(action.startsWith('layout:')||action.startsWith('preferences:'))){
      const split=action.indexOf(':'),key=action.slice(0,split);
      store.update(status.active,scopeOf(model),key,JSON.parse(action.slice(split+1))).catch(()=>setError(true));
      if(key==='layout')return;
    }
    return dispatch(action,...args);
  }
  return <View style={{flex:1}}>
    <Screen {...props} key={status.active||'base'} model={{...current,localProfiles:true}} dispatch={send}/>
    {error&&<Text style={{...label,backgroundColor:'#8d2727',padding:8}}>Could not save profile changes. Reopen Felzy.</Text>}
  </View>;
}
const center={flex:1,alignItems:'center',justifyContent:'center',backgroundColor:'#0b0b0f'};
const label={color:'#fafafa',fontSize:17};
const screenTitle={bind:'Set up imported profile',create:'Create profile',edit:'Edit profile',delete:'Delete profile',switch:'Unlock profile'};

const ios=Platform.OS==='ios'&&!Platform.isTV;
const ProfileContainer=ios?KeyboardAvoidingView:View;

const syncPort=transport=>transport==='desktop'?48642:48641;
function syncEndpoint(value,transport){
  const address=value?.trim()||'';
  return /^\d{1,3}(?:\.\d{1,3}){3}$/.test(address)?address+':'+syncPort(transport):address;
}

function Manager({store,model,input,finish,sync,tv}){
  const {width,height}=useWindowDimensions();
  // Use the same reference canvas as TV Home.
  const scale=tv?Math.min(width/960,height/520):1;
  const label={color:'#fafafa',fontSize:17*scale};
  const lastAddress=useRef('');
  const [editing,setEditing]=useState(false);
  const [view,show]=useState({}),[focus,select]=useState(0),[error,warn]=useState(''),[busy,wait]=useState(false);
  const [link,setLink]=useState(null);
  const session=useRef(0);
  const selections=useRef({}),transport=useRef('portable');
  const sendLink=async data=>{
    const reply=await sync({op:'sync',transport:transport.current,...data});
    return typeof reply==='string'?JSON.parse(reply):reply;
  };
  const request=async(action,args={},cancelled=()=>false)=>{
    const current=session.current;
    const polling=action==='status';
    let applying=false;
    if(!polling){wait(true);warn('');}
    try{
      const response=await sendLink({action,...args});
      if(current!==session.current||cancelled())return;
      if(response.closed)throw Error('Connection closed.');
      if(response.packet){
        applying=true;wait(true);
        const conflicts=await store.receive(response.packet);
        if(!conflicts.length)return finish(true);
        selections.current={};
        setLink({packet:response.packet,conflicts});
      }else setLink(response);
      if(!polling||response.packet||response.code&&!response.approved)select(0);
    }catch(e){
      if(current!==session.current||(!applying&&cancelled()))return;
      setLink(null);warn(e.message||'Unable to connect.');
    }finally{if(current===session.current&&(!polling||applying))wait(false);}
  };
  useEffect(()=>{
    if(!link||link.addresses||link.packet||busy||link.code&&!link.approved)return;
    // A background poll must not toggle the form's saving UI or reopen a cancelled screen.
    let cancelled=false;
    const timer=setTimeout(()=>request('status',{},()=>cancelled),750);
    return ()=>{cancelled=true;clearTimeout(timer);};
  },[link,busy]);
  useLayoutEffect(()=>{
    if(!sync||!link)return;
    const current=session.current;
    const cancel=()=>{
      if(session.current!==current)return;
      session.current++;
      sendLink({action:'cancel'}).catch(()=>{});
    };
    const sub=AppState.addEventListener('change',state=>{
      // Local Network permission prompts briefly make iOS inactive.
      if(state!=='background')return;
      cancel();
      wait(false);setLink(null);navigate();
    });
    return ()=>{sub?.remove();cancel();};
  },[!!link]);
  const status=store.view(),fields=useRef({}),inputs=useRef([]),scroll=useRef(null);
  const {op,user}=view;
  const replacement=user&&replacementFor(status.profiles,user.id);
  const keyboardField=useRef(null);
  const headerAction=editing?'Done':link||op||user?'Back':'Done';
  function navigate(next={}){
    setEditing(false);keyboardField.current=null;
    fields.current={name:next.user?.name||''};select(0);warn('');show(next);
    scroll.current?.scrollTo({y:0,animated:false});
  }
  function back(){
    if(busy)return;
    if(link){
      setLink(null);navigate();
      return;
    }
    if(op||user)return navigate();
    if(!status.locked)finish(false);
  }
  async function submit(action=op,target=user){
    if(busy)return;
    const data=fields.current;
    if((action==='create'||action==='edit'||action==='bind')&&data.newPin!==data.confirm)return warn('The new PINs do not match.');
    wait(true);
    try{
      await store.change({op:action,id:target?.id,name:data.name,pin:data.pin,
        newPin:view.removePin?'':data.newPin||undefined},model);
      finish(true);
    }catch(e){warn(e.message||'Could not save changes.');wait(false);}
  }
  const actions=[],entries=[];
  function button(title,fn,danger=false){
    const i=actions.length;actions.push(fn);
    entries.push(<Pressable accessibilityRole="button" accessibilityLabel={title} key={i} disabled={busy}
      onFocus={()=>select(i)} onPress={fn} style={{backgroundColor:i===focus?'#fcaf42':'#24242e',padding:13*scale,
      minHeight:46*scale,borderRadius:10*scale,marginVertical:3*scale}}>
      <Text style={{...label,color:i===focus?'#121212':danger?'#ff8986':'white'}}>{title}</Text>
    </Pressable>);
  }
  function field(key,title,secret=false){
    const i=actions.length;
    actions.push(()=>inputs.current[i]?.focus());
    entries.push(<View key={key} style={{marginBottom:10*scale}}>
      <Text style={{...label,fontSize:14*scale,color:'#b9bac7',marginBottom:4*scale}}>{title}</Text>
      <TextInput ref={el=>{inputs.current[i]=el;}} accessibilityLabel={title} defaultValue={fields.current[key]||''}
        secureTextEntry={secret} autoCorrect={false} autoCapitalize="none" keyboardType={secret?'number-pad':'default'}
        editable={!busy} maxLength={secret?8:40} onChangeText={v=>{fields.current[key]=v;}}
        onFocus={()=>{select(i);if(ios){keyboardField.current=inputs.current[i];setEditing(true);}}} onBlur={()=>{if(ios)setEditing(false);}}
        onSubmitEditing={()=>{select(i+1);inputs.current[i+1]?.focus();}}
        style={{...label,backgroundColor:'#1c1d27',borderRadius:9*scale,padding:10*scale,borderWidth:2*scale,
          borderColor:i===focus?'#fcaf42':'#393947'}}/>
    </View>);
  }
  let title='Local profiles',description='Profiles share signed-in servers. Viewing history stays with the server account.';
  if(link){
    title='Sync profiles';
    description='Only share with trusted devices on your local network. Both screens must show the same code.';
    if(link.addresses){
      description=link.temporary?'Default stays local. Choose Sync profiles on both devices. Host on one and enter its address on the other. Check both codes every time.':
        'Choose Desktop pairing on both desktops. Host on one and enter its address on the other.';
      async function start(action,address,receiveOnly=false){
        const current=session.current;
        try{
          if(action==='connect'){
            lastAddress.current=address||'';
            address=syncEndpoint(address,transport.current);
          }
          const payload=await store.prepare(model,{receiveOnly});
          if(current!==session.current)return;
          await request(action,{payload,address});
        }catch(e){warn(e.message);}
      }
      for(const address of link.addresses)button('Host on '+address,()=>start('listen',address));
      if(fields.current.address===undefined)fields.current.address=lastAddress.current;
      field('address','IP address (port '+syncPort(transport.current)+' unless specified)');
      button('Connect',()=>start('connect',fields.current.address?.trim()));
      if(link.temporary)button('Connect and receive only',()=>start('connect',fields.current.address?.trim(),true));
      if(tv&&link.temporary)for(const address of link.addresses)
        button('Host and receive only on '+address,()=>start('listen',address,true));
      for(const token of store.mappings(model)){
        button('Use '+model.name+' Home layout '+token.slice(0,8)+' here',async()=>{
          try{await store.bindMapping(token,model);finish(true);}catch(e){warn(e.message);}
        });
      }
      for(const peer of link.peers)button('Forget paired desktop '+peer.slice(0,8),async()=>{
        await sync({op:'sync',action:'forget',peer});await request('list');
      },true);
    }else if(link.conflicts){
      const [key,...remaining]=link.conflicts;
      const name=status.profiles.find(p=>p.id===key.split('/')[0])?.name;
      description=(name||'Profile')+' · '+key.split('/').slice(1).join(' · ')+' changed on both devices.';
      for(const choice of ['local','remote'])button(choice==='local'?'Keep this device':'Use the other device',async()=>{
        selections.current[key]=choice;
        if(remaining.length)return setLink({...link,conflicts:remaining});
        try{await store.receive(link.packet,selections.current);finish(true);}catch(e){warn(e.message);}
      });
    }else if(link.code){
      title=link.code.slice(0,5)+' '+link.code.slice(5);
      if(link.approved)description='Waiting for the other device to approve…';
      else button(link.temporary||link.known?'Codes match · Sync':'Codes match · Pair and sync',()=>request('approve',{peer:link.peer}));
    }else description=link.address?'Enter '+link.address+' on the other device. Waiting for a connection…':'Connecting…';
    button('Cancel',back);
  }else if(op){
    title=screenTitle[op];
    description=op==='delete'?'Remove '+user.name+' and its local settings? Your server account and downloads will stay on this device.':
      op==='switch'?user.name:'Use a PIN to lock this profile when Felzy starts or you switch away.';
    if(op==='delete'&&user.id===status.active&&replacement){
      description+=' '+(replacement.protected?'Unlock '+replacement.name+' with its PIN to continue.':'Switch to '+replacement.name+' after deletion.');
    }
    if(user?.protected)field('pin','Current PIN',true);
    if(op==='create'||op==='edit'||op==='bind'){
      if(!user?.original)field('name','Profile name');
      if(!view.removePin){
        field('newPin',user?.protected?'New PIN (blank keeps current PIN)':user?.pending?'New local PIN (required for protected imports)':'Optional PIN (4–8 digits)',true);
        field('confirm','Confirm new PIN',true);
      }
      if(user?.protected)button(view.removePin?'Keep PIN':'Remove PIN',()=>show({...view,removePin:!view.removePin}));
    }
    button(op==='delete'?'Confirm deletion':op==='switch'?'Unlock':'Save',()=>submit(),op==='delete');
    button('Cancel',back);
  }else if(user){
    title=user.name;
    if(user.original)description='Default stays on this device. You can protect it with a PIN.';
    if(user.id!==status.active)button('Switch to profile',()=>user.protected?navigate({op:'switch',user}):submit('switch',user));
    button(user.original?'Edit PIN':'Edit name or PIN',()=>navigate({op:'edit',user}));
    if(user.id===status.active&&user.protected)button('Lock now',()=>submit('lock'));
    if(!user.original&&replacement)button('Delete profile',()=>navigate({op:'delete',user}),true);
    button('Back',back);
  }else{
    if(status.locked)description='Choose a profile to continue.';
    for(const row of status.profiles){
      if(row.pending){
        if(!status.locked)button('Set up '+row.name,()=>navigate({op:'bind',user:row}));
        continue;
      }
      button(row.name+(row.protected?' · PIN':'')+(row.id===status.active?' · Current':''),
        ()=>status.locked?row.protected?navigate({op:'switch',user:row}):submit('switch',row):navigate({user:row}));
    }
    if(!status.locked){
      button('Create profile',()=>navigate({op:'create'}));
      if(sync&&status.active){
        button('Sync profiles',()=>{transport.current='portable';request('list');});
        if(Platform.OS==='web')button('Desktop pairing',()=>{transport.current='desktop';request('list');});
      }
      button('Back',back);
    }
  }
  useLayoutEffect(()=>{
    function key(k){
      if(busy)return;
      if(k==='back')return back();
      if(k==='select')return actions[focus]?.();
      if(k==='up'||k==='down'){
        const i=Math.max(0,Math.min(actions.length-1,focus+(k==='up'?-1:1)));
        select(i);scroll.current?.scrollTo({y:Math.max(0,(i-3)*53*scale),animated:false});
      }
    }
    const keyboard=e=>{
      if(e.target?.tagName==='INPUT'&&e.key!=='Escape')return;
      const k={Escape:'back',ArrowDown:'down',ArrowUp:'up',Enter:'select'}[e.key];
      if(k){e.preventDefault();key(k);}
    };
    input.current=key;
    if(Platform.OS==='web')window.addEventListener('keydown',keyboard);
    return ()=>{
      if(input.current===key)input.current=null;
      if(Platform.OS==='web')window.removeEventListener('keydown',keyboard);
    };
  });
  return <ProfileContainer behavior={ios?'padding':undefined} style={center}><View style={{width:'92%',maxWidth:500*scale,maxHeight:'94%',padding:18*scale}}>
    <View style={{flexDirection:'row',alignItems:'center'}}>
      <Text style={{...label,fontWeight:'700',fontSize:26*scale,flex:1}}>{title}</Text>
      {ios&&(editing||!status.locked||op)&&<Pressable accessibilityRole="button" disabled={busy}
        accessibilityLabel={editing?'Hide keyboard':headerAction}
        onPress={editing?()=>{keyboardField.current?.blur();setEditing(false);}:back}
        style={{paddingHorizontal:12,minWidth:54,minHeight:44,justifyContent:'center',alignItems:'center'}}>
        <Text style={{...label,color:'#fcaf42'}}>{headerAction}</Text>
      </Pressable>}
    </View>
    <Text style={{...label,color:'#babac5',fontSize:15*scale,marginVertical:14*scale}}>{description}</Text>
    {!!error&&<Text style={{...label,color:'#ff9292',marginBottom:10*scale}}>{error}</Text>}
    <ScrollView ref={scroll} keyboardDismissMode={ios?'on-drag':undefined} keyboardShouldPersistTaps="handled" style={{flexShrink:1}}>{entries}</ScrollView>
    {busy&&<Text style={label}>Saving…</Text>}
  </View></ProfileContainer>;
}
