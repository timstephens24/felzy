import {Relays,WatchParty,formatCode} from 'openwatchparty';

// Use an opaque reference. Never include server IDs, stream URLs or profile names.
export function roomFor(title,duration,send,report,Party=WatchParty,fixedRate=false,relay='') {
  const ref={},durationMs=Math.round(duration*1000);
  let state={},closed=false;
  // Delayed SDK callbacks must not change playback after Leave or during reconnect.
  const deliver=(op,value)=>{
    if(!closed&&party.state.connection==='connected')send(op,value);
  };
  const player={
    get positionMs(){return Math.round((state.roomPosition??state.position??0)*1000);},
    // Keep TV bitstream audio at its native rate. Allow for sample latency and whole-second seeks.
    durationMs,seekAccuracyMs:fixedRate?2000:1000,
    get paused(){return !!state.paused;},
    get buffering(){return !!state.buffering;},
    get firstFrameShown(){return state.status==='playing';},
    play:()=>deliver('pause',0),pause:()=>deliver('pause',1),
    seek:ms=>deliver('jump',Math.max(0,Math.min(Math.floor(duration),Math.round(ms/1000)))),
    ...(fixedRate?{}:{setRate:rate=>deliver('speed',Math.round(rate*1000))})
  };
  const party=new Party({relays:relay?Relays.at(relay):Relays.public(),client:'Felzy/1.0',name:'Viewer',
    resolver:{resolve:media=>media.title===title?[{id:'local',ref,durationMs}]:[]}});
  function changed(){
    if(closed)return;
    const {connection,room,match}=party.state;
    report(connection==='ended'?'Room ended':connection==='reconnecting'?'Reconnecting…':
      party.state.mismatch||['unavailable','mismatched'].includes(match?.state)?'Choose the same title and edition':
      room?formatCode(room.code)+' · '+room.participants.length+' watching':'Connecting…');
  }
  party.on('state',changed);
  return {
    async open(code,sample){
      state=sample;
      if(code)await party.join(code);
      else {
        await party.create();
        if(!closed)party.setMedia({kind:'video',title,durationMs},ref,player.positionMs);
      }
      if(!closed){party.attachPlayer(player,ref);changed();}
    },
    update(sample){state=sample;if(!closed)party.playerChanged();},
    control(key,value){
      if(closed||!['pause','jump','speed'].includes(key))return false;
      if(party.state.connection==='ended')return false;
      if(party.state.connection!=='connected'){changed();return true;}
      try {
        if(key==='pause')value?party.pause():party.play();
        if(key==='jump')party.seek(Math.round(value*1000));
        if(key==='speed')party.setRate(value);
      } catch {report('Room controls unavailable');}
      return true;
    },
    close(){
      if(closed)return;
      closed=true;
      if(party.state.room)party.leave();
      void party.close().catch(()=>{});
    }
  };
}
