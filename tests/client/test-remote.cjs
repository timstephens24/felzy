const assert=require('node:assert/strict');
const {remoteAction,createRemote,panMotion}=require('./remote');
const {initial,move,describe}=require('../model');
const journey=require('../journey.json');
assert.equal(panMotion({state:'Changed',x:30}),undefined);
assert.equal(panMotion({state:'Ended',x:8,velocityX:2400}),undefined);
for(const [velocityX,steps] of [[100,1],[750,1],[850,2],[1400,2],[1500,3],[2199,3],[2200,4]]){
  assert.deepEqual(panMotion({state:'Ended',x:-100,y:4,velocityX:-velocityX}),{key:'left',steps});
}
assert.deepEqual(panMotion({state:'Ended',y:45,velocityY:3100}),{key:'down',steps:2});
for(const swipes of [false,true]) {
  let state=initial;
  for(const [key,expected] of journey) {
    let eventType=key==='back'?'menu':key;
    if(swipes && ['up','down','left','right'].includes(key))
      eventType='swipe'+key[0].toUpperCase()+key.slice(1);
    if(swipes && key==='select' && state.layer) eventType='playPause';
    const event=swipes && eventType.startsWith('swipe')?{eventType}:{eventType,eventKeyAction:1};
    assert.equal(remoteAction({eventType,eventKeyAction:0},state.layer),undefined);
    const action=eventType==='select'?'select':remoteAction(event,state.layer);
    assert.equal(action,key);
    state=move(state,action);
    assert.equal(describe(state),expected);
  }
}
assert.equal(remoteAction({eventType:'playPause',eventKeyAction:1},0),undefined);
const select=createRemote();
assert.deepEqual([0,1,0,1].map((eventKeyAction,i)=>select({eventType:'select',eventKeyAction},1,i*20)).filter(Boolean),[]);
assert.deepEqual([0,1].map(eventKeyAction=>select({eventType:'longSelect',eventKeyAction},1)).filter(Boolean),[]);
const gesture=createRemote();
const tap=eventType=>({eventType,eventKeyAction:1});
assert.equal(gesture(tap('swipeRight'),1,0),'right');
assert.equal(gesture(tap('right'),1,25),undefined);
assert.equal(gesture(tap('right'),1,50),'right');
assert.equal(gesture(tap('right'),1,60),'right');
assert.equal(gesture(tap('swipeLeft'),1,62),'left');
assert.equal(gesture(tap('left'),1,200),'left');
assert.equal(gesture(tap('swipeLeft'),1,202),undefined);
console.log('PASS',journey.length,'steps each with tvOS tap and swipe/media events');

{
  const {receiverLabels}=require('./cast.cjs');
  const assert=require('node:assert/strict');
  const devices=[{name:'Cube',id:'first'},{name:'Cube',id:'second'},{name:'Desktop',id:'third'}];
  const labels=receiverLabels(devices);
  assert.notEqual(labels[0],labels[1]);
  assert.match(labels[0],/^Cube · [A-F0-9]{6}$/);
  assert.equal(labels[2],'Desktop');
  assert.deepEqual(receiverLabels([...devices].reverse()),[...labels].reverse());
}
