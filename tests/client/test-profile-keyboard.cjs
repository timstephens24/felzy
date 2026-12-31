// Run from the generated Apple host with LocalProfiles.js and Metro dependencies.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const fromHost=require('node:module').createRequire(process.cwd()+'/package.json');
const source=fs.readFileSync('LocalProfiles.js','utf8');
const {code}=fromHost('@babel/core').transformSync(source+'\nexport {Manager,syncEndpoint,sessions};',{
  configFile:false,babelrc:false,plugins:['transform-react-jsx','transform-modules-commonjs'].map(p=>fromHost.resolve('@babel/plugin-'+p))
});
const state=[];
let cursor,tree,saved,blurred;
const react={
  createElement:(type,props,...children)=>({type,props,children:children.flat()}),
  useState(value){
    const i=cursor++;
    if(!(i in state))state[i]=value;
    return [state[i],next=>{state[i]=next;}];
  },
  useRef(value){return this.useState({current:value})[0];},
  useLayoutEffect(){},useEffect(){}
};
react.useRef=react.useRef.bind(react);
const native={useWindowDimensions:()=>({width:1920,height:1080}),Platform:{OS:'ios'},KeyboardAvoidingView:'avoider',TextInput:'input',ScrollView:'scroll'};
const mod={};
new Function('exports','require',code)(mod,id=>id==='react'?react:id==='react-native'?native:id==='./local-profiles'?fromHost('./local-profiles'):{});
let finished=false;
const profiles=[{id:'a',name:'Default',original:true},{id:'b',name:'QA'}];
function render(tv=false){
  cursor=0;
  tree=mod.Manager({tv,store:{view:()=>({active:'b',profiles}),mappings:()=>[],change:data=>{saved=data;}},finish(){finished=true;},sync:async()=>({addresses:[],peers:[],temporary:true}),model:{},});
  assert.equal(tree.type,'avoider');
  assert.equal(tree.props.behavior,'padding');
}
function find(predicate,node=tree){
  if(!node||typeof node!=='object')return;
  if(predicate(node))return node.props;
  for(const child of node.children){const hit=find(predicate,child);if(hit)return hit;}
}
const button=name=>find(n=>n.props?.accessibilityLabel===name);
(async()=>{
  // A returning Home screen must not flash the initial profile loading label.
  const memory={current:new Map()},session={store:{}};
  mod.sessions.set(memory,session);
  cursor=0;
  assert.equal(mod.default({memory}).children[0].children[0],'Opening…');
  session.loaded=true;
  cursor=0;
  const returning=mod.default({memory});
  assert.equal(returning.props.style.backgroundColor,'#000');
  assert.equal(returning.children.length,0);
  state.length=0;
  assert.equal(mod.syncEndpoint(' 192.168.1.5 '),'192.168.1.5:48641');
  assert.equal(mod.syncEndpoint(' 192.168.1.5 ','desktop'),'192.168.1.5:48642');
  assert.equal(mod.syncEndpoint('192.168.1.5:51234','desktop'),'192.168.1.5:51234');
  assert.equal(mod.syncEndpoint('192.168.1.5:51234'),'192.168.1.5:51234');
  assert.equal(mod.syncEndpoint(''),'');
  render(true);
  assert.equal(button('Create profile').style.minHeight,92);
  render();
  assert.equal(button('Create profile').style.minHeight,46);
  button('Done').onPress();
  assert(finished);
  button('Default').onPress();
  render();
  assert(!button('Delete profile'));
  assert(button('Edit PIN'));
  button('Back').onPress();
  render();
  button('Sync profiles').onPress();
  await new Promise(resolve=>setImmediate(resolve));
  render();
  assert(button('Connect'));
  assert(button('Connect and receive only'));
  render();
  button('Back').onPress();
  render();
  button('QA · Current').onPress();
  render();
  button('Delete profile').onPress();
  render();
  assert(button('Confirm deletion'));
  button('Back').onPress();
  render();
  button('Create profile').onPress();
  render();
  assert.equal(find(n=>n.type==='scroll').keyboardDismissMode,'on-drag');
  const name=button('Profile name'),pin=find(n=>n.props?.keyboardType==='number-pad');
  name.onChangeText('QA');
  pin.ref({focus:pin.onFocus,blur(){blurred=true;pin.onBlur();}});
  name.onSubmitEditing();
  render();
  button('Hide keyboard').onPress();
  assert(blurred);
  assert.equal(saved,undefined);
  render();
  assert(!button('Hide keyboard'));
  await button('Save').onPress();
  assert.equal(saved.name,'QA');
  assert.equal(saved.newPin,undefined);
  console.log('PASS dismiss optional numeric PIN and save without a PIN');
})().catch(e=>{console.error(e);process.exitCode=1;});
