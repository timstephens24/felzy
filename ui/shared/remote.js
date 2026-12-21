// tvOS tap recognizers report the completed press (key action 1).
// RemoteWindow owns both Select gestures. Ignore React Native duplicates.
const directions={up:'up',down:'down',left:'left',right:'right',
  swipeUp:'up',swipeDown:'down',swipeLeft:'left',swipeRight:'right'};
function remoteAction(event,layer) {
  if (event.eventKeyAction===0) return;
  const key=event.eventType;
  if (key==='menu') return 'back';
  if (key==='playPause' && layer) return 'select';
  return directions[key];
}
// Some Siri Remote gestures arrive both as a swipe and a direction.
// Preserve rapid repeats from the same recognizer and immediate reversals.
function createRemote() {
  let previous;
  return (event,layer,now=Date.now())=>{
    const key=remoteAction(event,layer);
    if (!key) return;
    const swipe=event.eventType.startsWith('swipe');
    if (previous && previous.key===key && previous.swipe!==swipe &&
        now>=previous.at && now-previous.at<80) {
      previous=undefined;
      return;
    }
    previous={key,swipe,at:now};
    return key;
  };
}
// The Siri Remote can emit both a swipe and a pan for one stroke. Count
// the first step once, even when a slow pan finishes well after the swipe.
function createMotion(){
  let start,first,lastPan,earlySwipe;
  return (event,now=Date.now())=>{
    if(event.eventType!=='pan'){
      const key=directions[event.eventType];
      if(!key)return;
      // A click is a complete press even if the thumb is still touching
      // the pad. Only swipe events can be duplicates of the ongoing pan.
      if(!event.eventType.startsWith('swipe')){
        if(start!==undefined)first=key;
        return {key,steps:1};
      }
      if(lastPan?.key===key&&now-lastPan.at<120&&lastPan.swipe!==event.eventType){
        lastPan.swipe=event.eventType;
        return;
      }
      if(start!==undefined&&first===key)return;
      if(start!==undefined)first=key;
      else earlySwipe={key,at:now};
      return {key,steps:1};
    }
    const {state,x=0,y=0,velocityX=0,velocityY=0}=event.body||{};
    if(state==='Began'){
      start=now;
      first=earlySwipe&&now-earlySwipe.at<80?earlySwipe.key:undefined;
      earlySwipe=lastPan=undefined;
      return;
    }
    if(state==='Cancelled'||state==='Failed'){start=first=undefined;return;}
    if(state!=='Ended')return;
    const elapsed=start===undefined?0:now-start;
    const prior=first??(earlySwipe&&now-earlySwipe.at<120?earlySwipe.key:undefined);
    start=first=earlySwipe=undefined;
    const horizontal=Math.abs(x)>=Math.abs(y);
    const distance=horizontal?x:y;
    const length=Math.abs(distance);
    if(length<12)return;
    const key=horizontal?(distance>0?'right':'left'):(distance>0?'down':'up');
    const speed=(horizontal?velocityX:velocityY)*Math.sign(distance);
    // A short stroke or a slow drag stays precise even with a spike at lift.
    const flick=elapsed<=260&&length>=110;
    const steps=!flick?1:speed>=3000&&length>=280?4:speed>=2250&&length>=195?3:speed>=1550?2:1;
    lastPan={key,at:now};
    const count=(horizontal?steps:Math.min(steps,3))-(prior===key?1:0);
    if(count)return {key,steps:count,delayed:prior===key};
  };
}
module.exports={remoteAction,createRemote,createMotion};
