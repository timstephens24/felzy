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
// The TV fork supplies translation and points/second only on pan events.
function panMotion(body) {
  if(body?.state!=='Ended')return;
  const {x=0,y=0,velocityX=0,velocityY=0}=body;
  const horizontal=Math.abs(x)>=Math.abs(y);
  const distance=horizontal?x:y;
  if(Math.abs(distance)<12)return;
  const velocity=(horizontal?velocityX:velocityY)*Math.sign(distance);
  const key=horizontal?(distance>0?'right':'left'):(distance>0?'down':'up');
  const steps=velocity>=1900?5:velocity>=1200?3:velocity>=650?2:1;
  return {key,steps:horizontal?steps:Math.min(3,steps)};
}
module.exports={remoteAction,createRemote,panMotion};
