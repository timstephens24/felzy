const assert=require('node:assert/strict');
const {remoteAction,createRemote,createMotion}=require('./remote');
const {initial,move,describe}=require('../model');
const journey=require('../journey.json');
const pan=(state,x=0,velocityX=0)=>({eventType:'pan',body:{state,x,velocityX}});
for(const [distance,speed,ms,expected] of [
  [8,2500,60,0],[60,2500,70,1],[250,2600,420,1],[110,800,90,1],
  [109,3000,90,1],[110,1549,90,1],[110,1550,261,1],[110,1550,260,2],
  [155,1850,90,2],[195,2250,90,3],[250,2600,90,3],[280,3000,90,4]
]){
  const motion=createMotion();
  motion(pan('Began'),0);
  assert.equal(motion(pan('Ended',distance,speed),ms)?.steps||0,expected);
}
for(const ms of [65,470]){
  const motion=createMotion();
  motion(pan('Began'),0);
  assert.equal(motion({eventType:'swipeRight'},25).steps,1);
  assert.equal(motion(pan('Ended',100,750),ms),undefined);
  assert.equal(motion({eventType:'swipeRight'},ms+10),undefined);
}
// Resting a thumb on the pad can leave a pan open across several ring clicks.
for(const key of ['down','up']){
  const motion=createMotion();
  motion(pan('Began'),0);
  for(const at of [50,200,350,500,650])
    assert.deepEqual(motion({eventType:key,eventKeyAction:1},at),{key,steps:1});
  const y=key==='up'?-140:140;
  assert.equal(motion({eventType:'pan',body:{state:'Ended',y,velocityY:0}},700),undefined);
  assert.deepEqual(motion({eventType:key,eventKeyAction:1},790),{key,steps:1});
}
const early=createMotion();
assert.equal(early({eventType:'swipeLeft'},0).steps,1);
early(pan('Began'),10);
assert.equal(early(pan('Ended',-100,-600),400),undefined);
const flick=createMotion();
flick(pan('Began'),0);
flick({eventType:'swipeRight'},20);
assert.deepEqual(flick(pan('Ended',205,2300),120),{key:'right',steps:2,delayed:true});
assert.equal(createMotion()({eventType:'pan',body:{state:'Ended',y:250,velocityY:3000}}).steps,3);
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
