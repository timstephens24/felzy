const assert=require('node:assert/strict');
const {settings,config}=require('./native.cjs');
for(const locale of 'es fr de it pt pt-PT nl sv da nb pl ru bg hu tr ja ko zh zh-Hant az kk uz'.split(' ')){
  const tr=require('./preferences').translator(locale);
  for(const label of ['Manage Servers','My Lists','Home Artwork','Edit Home Sections','Custom Palette','Video & Audio','Remember music position']){
    assert.notEqual(tr(label),label,locale+' '+label);
    assert.equal(tr(label.toLowerCase()),tr(label));
  }
}
const {settingsPages,defaults,preferencesFor}=require('./preferences');
const {subtitleColor,isHexColor}=require('./preferences');
assert.equal(subtitleColor('Medium Grey'),'#808080');
assert.equal(subtitleColor('bad'),'#ffffff');
for(const value of ['#abc','123456','#12345678','#12zz34',null])assert.equal(isHexColor(value),false);
for(const platform of ['android','ios','web']){
  const pref=require('./preferences');
  const custom={...defaults,text:'#85aBcD'};
  const saved=pref.exportPreferences(custom,platform,false);
  assert.equal(pref.importPreferences(saved,defaults,platform,false).text,custom.text);
  assert.equal(config(settings(custom,[]),{}).options['sub-color'],custom.text);
}
const fireFilters=(platform,cube)=>settingsPages(platform,true,[],[],false,false,false,'',cube)
  .Advanced.some(row=>row?.key==='fireTvChroma');
assert.equal(defaults.fireTvChroma,false);
assert.equal(fireFilters('android',true),true);
assert.equal(fireFilters('android',false),false);
assert.equal(fireFilters('ios',true),false);
assert.equal(fireFilters('web',true),false);
const peakRow=(platform,os)=>settingsPages(platform,true,[],[],false,false,false,os)
  ['Video output'].find(row=>row?.key==='linuxHdrPeak');
assert.deepEqual(peakRow('web','Linux').choices,['Auto','Off']);
for(const [platform,os] of [['web','Windows'],['web','macOS'],['android','Linux'],['ios','Linux']])
  assert.equal(peakRow(platform,os),undefined);
const linuxVideo=(saved,platform='linux',music=false)=>
  config(settings(saved,[],platform),{},false,false,music).options;
for(const linuxHdrPeak of [undefined,'Auto','off',true,'Off\nvo=null'])
  assert.equal(linuxVideo({linuxHdrPeak})['hdr-compute-peak'],undefined);
const lowPower={linuxHdrPeak:'Off',scaler:'Bilinear'};
assert.equal(linuxVideo(lowPower)['hdr-compute-peak'],'no');
assert.equal(linuxVideo(lowPower).scale,'bilinear');
assert.equal(linuxVideo({linuxHdrPeak:'Off'}).scale,undefined);
assert.equal(linuxVideo({...lowPower,mpvConfig:'scale=lanczos'}).scale,'lanczos');
assert.equal(linuxVideo({hdrMapping:'Player'})['target-trc'],'bt.1886');
assert.equal(linuxVideo(lowPower,'linux',true)['hdr-compute-peak'],undefined);
for(const os of ['win32','darwin']){
  const options=linuxVideo({...lowPower,hdrMapping:'Player'},os);
  assert.equal(options['hdr-compute-peak'],undefined);
  assert.equal(options['target-trc'],undefined);
}
const song=config({...defaults,matchRate:true,matchResolution:true,matchRange:true,hdr:true,switchDelay:5},{},false,false,true);
assert.deepEqual([song.rate,song.size,song.range,song.delay,song.options.vid],[false,false,false,0,'no']);
const displays=[{id:'external',label:'External'}];
assert.equal(preferencesFor({hdr_sdr_conversion:'device'},'android').hdrConversion,'Device');
assert.equal(preferencesFor({hdr_sdr_conversion:'device',hdrConversion:'Player'},'android').hdrConversion,'Player');
assert.equal(preferencesFor({hdr_tone_mapping:'player'},'web').hdrMapping,'Player');
assert.equal(preferencesFor({match_dynamic_range:true},'web').matchRange,true);
assert.equal(config({...defaults,matchRange:true,hdr:false},{},false,false).range,false);
assert.equal(config({...defaults,hdrMapping:'Player'},{},false,false).options['target-trc'],'bt.1886');
assert.deepEqual(require('./preferences').previousDevice({match_content_frame_rate:false,enable_hdr:true,
  music_quality_preset:'high',device_token:'never',enable_debug_logging:true},'ios'),{match:false,hdr:true,musicQuality:'320 kbps'});
for(const platform of ['web','android','ios']){
  const rows=settingsPages(platform,true,[]).General;
  assert.equal(rows.some(row=>row.key==='checkAtStartup'),platform==='web');
}
assert.equal(defaults.checkAtStartup,false);
assert.equal(require('./preferences').previousDevice({auto_check_updates_on_startup:true},'web').checkAtStartup,true);
const {translator}=require('./preferences');
assert.equal(translator('es')('Settings'),'Ajustes');
assert.equal(translator('fr')('Home'),'Accueil');
assert.equal(translator('de')('Unknown label'),'Unknown label');
assert.equal(preferencesFor({app_locale:'zhHant'},'ios').appLocale,'zh-Hant');
assert.equal(preferencesFor({subtitle_search_language:'fra'},'ios').subtitleSearch,'French');
assert.equal(require('./preferences').searchLanguage('French'),'fr');
assert.equal(preferencesFor({global_shader_preset:'anime4k_fast_modeCA'},'android').globalShader,'Anime4K Fast · C+A');
const preset={name:'Cinema',globalShader:'Sharpen',scaler:'Lanczos',ambient:false,dither:true,debBand:false};
assert.deepEqual(require('./preferences').shaderPresets(JSON.stringify([preset,{...preset,globalShader:'unknown'}])),[preset]);
{
  const {captureErrors,sendError}=require('./preferences');
  const sent=[];
  const request=(url,options)=>{sent.push(options.body);return Promise.resolve();};
  sendError('secret credential','unknown host','secret version',request);
  if(sent.length){
    assert(!sent[0].includes('secret'));
    let calls=0,handler=()=>calls++;
    const host={fetch:request,ErrorUtils:{getGlobalHandler:()=>handler,setGlobalHandler:h=>handler=h}};
    captureErrors(true,'Android','1.0.0-beta.6.2',host);
    handler(new TypeError('secret URL'),true);
    assert(!sent[1].includes('secret'));
    assert(sent[1].includes('TypeError'));
    captureErrors(false,'Android','',host);
    handler(new Error('ignored'),true);
    assert.equal(sent.length,2);assert.equal(calls,2);
  }
}
const music=preferencesFor({music_quality_preset:'medium',music_volume:55,resume_music_on_launch:false},'ios');
assert.equal(music.musicQuality,'192 kbps');assert.equal(music.musicVolume,55);assert.equal(music.resumeMusic,false);
const hasIcon=(os,allowed)=>settingsPages(os,true,[],[],false,false,allowed).General.some(v=>v?.go==='appIcon');
assert(hasIcon('android',true));
assert(!hasIcon('android',false));
assert(hasIcon('ios',false));
assert(!hasIcon('web',true));
const {exportPreferences,importPreferences,themePalette}=require('./preferences');
for(const [platform,mobile] of [['web',false],['ios',true],['ios',false],['android',true],['android',false]]){
  const base=preferencesFor({},platform,mobile);
  const saved={...base,skipIntroMode:'Off',skipCreditsMode:'Automatic',theme:'Custom',customText:'#EECCFF',
    reportCrashes:true,discord:true,loudness:true,allowCasting:false,removeWatched:true,relayUrl:'https://secret.example',backup:'secret',trackChanges:'secret'};
  const text=exportPreferences(saved,platform,mobile);
  assert(!/secret|reportCrashes|discord|removeWatched|allowCasting/.test(text));
  const loaded=importPreferences(text,base,platform,mobile);
  assert.equal(loaded.skipIntroMode,'Off');
  assert(loaded.skipCredits&&loaded.loudness);
  assert.equal(themePalette(loaded).text,'#EECCFF');
  assert.equal(loaded.removeWatched,false);
  assert.throws(()=>importPreferences('{"felzy":1,"values":{"loudness":"true"}}',base,platform,mobile));
  assert.throws(()=>importPreferences('{"felzy":9,"values":{}}',base,platform,mobile));
}
for(const platform of ['android','ios','web']){
  assert.equal(preferencesFor({},platform).audio,'Server Selected');
  assert.equal(preferencesFor({subtitle:'Off'},platform).subtitle,'Server Selected');
  assert.equal(preferencesFor({trackDefaults:1,subtitle:'Off'},platform).subtitle,'Off');
  assert.equal(preferencesFor({subtitle:'Spanish'},platform).subtitle,'Spanish');
}
for(const platform of ['android','ios']){
  assert.equal(preferencesFor({},platform).switchDelay,-1);
  assert.equal(preferencesFor({switchDelay:3},platform).switchDelay,3);
  assert.equal(settingsPages(platform,true,[])['Video output'].find(v=>v.key==='switchDelay').labels[-1],'Auto');
  assert.equal(preferencesFor({},platform).versionChoice,'Highest Bitrate');
  assert.equal(preferencesFor({},platform,true).versionChoice,'Server Default');
  assert.equal(preferencesFor({versionChoice:'Server Default'},platform).versionChoice,'Server Default');
  assert.equal(preferencesFor({},platform).showStart,'First Unwatched Episode');
}
assert.equal(preferencesFor({},'web').versionChoice,'Server Default');
assert.equal(preferencesFor({},'ios').buffer,2);
assert.equal(preferencesFor({buffer:8},'ios').buffer,8);
assert.equal(preferencesFor({},'android').buffer,6);
for(const platform of ['web','android','ios'])for(const plex of [true,false])for(const mobile of platform==='web'?[false]:[false,true])
for(const os of platform==='web'?['','Windows','Linux']:['']){
  let count=0;
  const pages=settingsPages(platform,plex,[],displays,mobile,false,false,os),seen=new Set(),keys=new Set();
  const order=name=>pages[name].filter(Boolean).map(v=>v.go||v.key);
  assert.deepEqual(order('Settings'),['General','Appearance','Video & Audio','Subtitles','Account preferences','Manage Libraries','Advanced','About']);
  assert.deepEqual(order('Video & Audio').slice(0,4),['Video output','Audio','Playback controls','Behavior']);
  assert.ok(order('Quality & codecs').includes('Music'));
  assert.ok(order('Appearance').includes('Home Artwork'));
  assert.deepEqual(order('Behavior').slice(0,2),['resumeBehavior','rewind']);
  assert.deepEqual(order('Audio').slice(0,3),['audio','volume','audioDelay']);
  assert.deepEqual(order('Subtitles').slice(0,4),['subtitle','subtitleDelay','Text style','Border and background']);
  assert.deepEqual(order('Advanced').slice(-2),['clearImages','reset']);
  function visit(name){
    if(seen.has(name))return;
    seen.add(name);
    for(const row of pages[name].filter(Boolean)){
      if(row.go&&pages[row.go])visit(row.go);
      if(!row.key)continue;
      assert(Object.hasOwn(defaults,row.key),row.key);
      keys.add(row.key);
      for(const value of row.choices||[false,true]){
        const saved=JSON.parse(JSON.stringify({displayDefaults:true,trackDefaults:1,maxVolume:300,[row.key]:value}));
        const label=[platform,os,name,row.key,value].join(' ');
        assert.equal(preferencesFor(saved,platform,mobile)[row.key],value,label);
        if(platform==='web'){
          const p=settings(saved,displays,os==='Windows'?'win32':'linux');
          assert.equal(p[row.key],value,label);
          const args=config(p,{art:'7',picks:[1,2]},false,false);
          assert.doesNotMatch(JSON.stringify(args),/NaN|undefined|Infinity/,label);
        }
        count++;
      }
    }
  }
  visit('Settings');
  // Only follow settings reachable from this platform's menu. Unlinked pages are shared.
  for(const key of ['downloadLocation','askDownload'])assert.equal(keys.has(key),platform==='web',key);
  for(const key of ['vp9','av1'])
    assert.equal(keys.has(key),platform!=='ios',key);
  for(const key of ['matchRate','matchResolution']) {
    if(keys.has(key))assert.equal(preferencesFor({},platform,mobile)[key],true,key);
  }
  for(const key of ['showEndTime','showChapterTitle','showPlaybackPercent','groupServers','unwatchedCounts','chapterFallback','skipIntroMode','skipCreditsMode','audioDelay','subtitleDelay','syncScope','hardware'])
    assert(keys.has(key),platform+' '+key);
  assert.equal(keys.has(os==='Windows'?'windowsSwitchDelay':'switchDelay'),!mobile||platform==='android');
  if(mobile){
    assert.equal(keys.has('matchResolution'),false);
    assert.equal(keys.has('matchRate'),platform==='android');
    assert.equal(keys.has('match'),false);
  }
  for(const key of ['autoFormats'])
    assert.equal(keys.has(key),platform!=='ios',platform+' '+key);
  for(const key of ['subtitleSpacing','subtitleShadow','subtitlePos','border','outline','ass','channels','normalize','centerBoost','loudness','maxVolume','deinterlaceMode'])assert(keys.has(key),key);
  assert.equal(keys.has('passthrough'),platform!=='ios'||!mobile);
  assert.equal(keys.has('disableDolbyVision'),platform==='ios'&&!mobile);
  assert.equal(seen.has('Downloads'),platform==='web');
  console.log(platform,mobile?'touch':os,plex?'Plex':'other',keys.size,'preferences,',count,'values round-tripped');
}
const legacy={match_content_frame_rate:false,match_content_resolution:false,disable_dolby_vision:true,
  subtitle_border_size:0,subtitle_position:75,skip_intro_mode:'auto',audio_passthrough:false};
const migrated=preferencesFor(legacy,'android');
assert(!migrated.matchRate&&!migrated.matchResolution&&!migrated.passthrough&&migrated.skipIntro);
assert.equal(migrated.dvProcessing,'HDR fallback');
assert.equal(migrated.border,0);
assert.equal(migrated.subtitlePos,75);
assert.equal(preferencesFor(legacy,'ios').disableDolbyVision,true);
assert.equal(preferencesFor({matchRate:false},'web').matchRate,false);
assert.equal(preferencesFor({...legacy,matchRate:true},'android').matchRate,true);
assert.deepEqual(preferencesFor(JSON.parse(JSON.stringify(migrated)),'android'),migrated);
assert(defaults.autoFormats&&defaults.passthrough&&defaults.matchResolution&&defaults.matchRate);
assert(!preferencesFor({displayDefaults:true,matchRate:false}).matchRate);
for(const kind of ['Intro','Credits']){
  const key='skip'+kind,mode=key+'Mode',old='skip_'+kind.toLowerCase()+'_mode';
  assert.equal(preferencesFor({[old]:'off'},'ios')[mode],'Off');
  assert.equal(preferencesFor({[key]:true},'android')[mode],'Automatic');
  for(const value of ['Automatic','Off','Button'])
    assert.equal(settings({[mode]:value,[key]:true},displays)[key],value==='Automatic');
}
assert.equal(preferencesFor({unwatchedCounts:false}).unwatchedCounts,false);

for(const [platform,mobile] of [['web',false],['android',false],['android',true],['ios',false],['ios',true]]){
  for(const plex of [true,false])for(const services of [true,false]){
    const rows=settingsPages(platform,plex,[],[],mobile,services).Settings.filter(Boolean);
    assert(!rows.some(r=>r.go==='servers'||r.title==='Manage Servers'));
    assert(rows.some(r=>r.go==='Account preferences'));
  }
  const old={allow_casting:false,auto_pip:false,subtitle_border_size:0,watch_party_relay_url:'https://relay.example/path'};
  const restore=values=>preferencesFor(JSON.parse(JSON.stringify(values)),platform,mobile);
  const migrated=restore(old);
  assert.equal(migrated.allowCasting,false);
  assert.equal(migrated.border,0);
  assert.equal(migrated.autoPip,false);
  assert.equal(migrated.relayUrl,old.watch_party_relay_url);
  const current=restore({...migrated,allowCasting:true,relayUrl:'',volume:0,versionChoice:'Server Default'});
  assert.equal(current.allowCasting,true);
  assert.equal(current.relayUrl,'');
  assert.equal(current.volume,0);
  assert.equal(current.versionChoice,'Server Default');
  assert.deepEqual(restore(current),current);
}
const {titleCase,shortcutAction,validRelay}=require('./preferences');
assert.equal(shortcutAction('z','{"toggle":"Z"}'),'toggle');
assert.equal(shortcutAction(' ','{}'),'toggle');
assert.equal(shortcutAction('i','{}'),'playbackInfo');
assert.equal(shortcutAction('I','{"toggle":"I"}'),'toggle');
assert.equal(shortcutAction('i','{"playbackInfo":"P"}'),undefined);
assert.equal(shortcutAction('p','{"playbackInfo":"P"}'),'playbackInfo');
assert.equal(shortcutAction('f','{}'),'full');
assert.equal(shortcutAction('F11','{}'),'full');
assert.equal(shortcutAction('f','{"toggle":"F"}'),'toggle');
assert.equal(shortcutAction('a','{}'),'nextAudio');
assert.equal(shortcutAction('s','{}'),'nextSubtitle');
assert.equal(shortcutAction('s','{"playbackInfo":"S"}'),'playbackInfo');
assert.equal(shortcutAction('Backspace','invalid'),'back');
assert(validRelay('https://relay.example/path'));
for(const url of ['https://user@host','http://host','https://host?a=key'])assert(!validRelay(url));
assert.equal(preferencesFor({allow_casting:false},'android').allowCasting,false);
assert.equal(preferencesFor({auto_pip:false},'ios',true).autoPip,false);
assert(!preferencesFor({},'android',true).removeWatched);
assert.equal(titleCase("don't save"),"Don't Save");
assert.equal(titleCase('Don’t Save'),'Don’t Save');
assert.equal(preferencesFor({cache:32},'android').androidCacheMode,'Automatic');
assert.equal(preferencesFor({cache:48},'android').androidCacheMode,'Manual');
assert.equal(preferencesFor({cache:32,androidCacheMode:'Manual'},'android').androidCacheMode,'Manual');
const {chapterRule}=require('./player-state');
for(const name of ['Opening Credits','OP 2','Introduction'])assert(chapterRule(defaults.introTitles)(name));
for(const name of ['End Credits','ED1','Outro'])assert(chapterRule(defaults.creditTitles)(name));
