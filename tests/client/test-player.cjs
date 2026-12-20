const assert=require('node:assert/strict');
const {save,remembered,clock,countdown,scopes}=require('./player-state');
const {settingsPages,defaults}=require('./preferences');
for(const platform of ['web','android','ios']) for(const plex of [true,false]) {
  const pages=settingsPages(platform,plex,[]);
  assert.ok(pages['Video & Audio'].some(v=>v.go==='Auto-Play & Skip'));
  const fields=pages['Auto-Play & Skip'].filter(Boolean).map(v=>v.key);
  assert.ok(fields.includes('autoplay')&&fields.includes('countdown'));
  assert.ok(fields.includes('skipIntroMode')&&fields.includes('chapterFallback'));
  for(const key of ['seek','largeSeek','chapterMarkers'])
    assert.ok(pages['Playback controls'].some(v=>v.key===key));
}
assert.equal(defaults.chapterMarkers,true);
const {chapterRule}=require('./player-state');
assert(chapterRule('/^intro$|^op\\s?\\d+$/')('OP 12'));
assert(!chapterRule('/^intro$/')('Intro music'));
assert(chapterRule('A+B, Intro')('a+b'));
for(const invalid of ['','/[/','/a*/','/(a+)+$/','/a+b+c+/','/bad'])assert.equal(chapterRule(invalid),null);
const {chapterMarker}=require('./player-state');
const named={...defaults,chapterFallback:true,introTitles:'Intro,Opening'};
const chapters=[{time:0,title:'OPENING'},{time:45,title:'Scene'},{time:900,title:'Credits'}];
assert.deepEqual(chapterMarker(named,chapters,[],15,950),{type:'intro',start:0,end:45});
assert.equal(chapterMarker(named,chapters,[{type:'intro'}],15,950),undefined);
assert.equal(chapterMarker(defaults,chapters,[],15,950),undefined);
assert.equal(chapterMarker(named,[chapters[0]],[],15,950),undefined);
assert.equal(chapterMarker(named,chapters,[],910,950).end,950);
const episode={title:'Pilot',series:'Series',library:'Shows',provider:'Plex'};
const other={...episode,title:'Second'};
const p={speedScope:scopes[0],fitScope:scopes[1],zoomScope:scopes[2],syncScope:scopes[3]};
assert.equal(save(p,episode,'speed',2),undefined);
for(const [name,value] of [['zoom',10],['fit','Cover'],['audioDelay',0.25],['zoom',20]])
  p.playerChanges=save(p,episode,name,value);
assert.deepEqual(remembered(p,other),{zoom:20,fit:'Cover',audioDelay:0.25});
assert.deepEqual(remembered(p,{...other,series:'Another'}),{zoom:20,fit:'Cover'});
assert.deepEqual(remembered(p,{...other,provider:'Emby'}),{fit:'Cover'});
assert.deepEqual(remembered(p,{...other,series:null,library:'Movies'}),{fit:'Cover'});
assert.deepEqual(remembered({...p,playerChanges:'invalid'},episode),{});
assert.equal(clock(719),'11:59');
assert.equal(clock(3601),'1:00:01');
assert.equal(countdown(1,true),1);
assert.equal(countdown(1,false),0);
assert.equal(countdown(0,false),0);
const effects={shaderScope:scopes[3]};
effects.playerChanges=save(effects,episode,'shader','Ambient Lighting');
assert.deepEqual(remembered(effects,other),{shader:'Ambient Lighting'});
assert.deepEqual(remembered(effects,{...other,series:'Different'}),{});
console.log('Player preference and timing checks passed');
