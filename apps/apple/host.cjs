// Stage the live tvOS client. Windows uses web.cjs and desktop.cjs.
const fs=require('node:fs');
const path=require('node:path');
const pkg=require('./package.json');
const target=process.argv[2];
if(target!=='tvos') throw Error('Use host.cjs tvos. Offline prototype hosts are retired.');
const name='FelzyPortable';
const dir=path.resolve(process.argv[3]||'build/hosts/'+target);
const dependencies={'qrcode-generator':pkg.dependencies['qrcode-generator'],react:pkg.dependencies.react,
  'react-native':pkg.dependencies['react-native']};
dependencies['react-native-video']=pkg.dependencies['react-native-video'];
const devDependencies=Object.fromEntries(Object.entries(pkg.devDependencies)
  .filter(([k])=>k.startsWith('@') && !k.includes('template')));
function write(file,contents) {
  const dest=path.join(dir,file);
  fs.mkdirSync(path.dirname(dest),{recursive:true});
  fs.writeFileSync(dest,contents);
}
if(fs.existsSync(dir)) throw Error('Choose an unused output directory for the generated host');
write('package.json',JSON.stringify({name,private:true,version:pkg.version,dependencies,devDependencies},null,2));
write('app.json',JSON.stringify({name,displayName:'Felzy Beta'}));
write('remote.js',fs.readFileSync('remote.js'));
{
  write('babel.config.js',fs.readFileSync('babel.config.js'));
  write('index.js',fs.readFileSync('index.js'));
  require('../prepare-branding.cjs');
  require('./build-watch.cjs');
  for(const file of ['Home.js','Mobile.js','PlexAccess.js','PlayerOverlay.js','PlayerIcons.js','player-state.js','music-queue.js','profile-sync.js','local-profiles.js','LocalProfiles.js','frame-report.js','preferences.js','releases.js','third-party.json','home-state.js','felzy-wordmark.png','shade.png','imdb.png','tmdb.png','rt_upright.png','rt_spilled.png','rt_fresh.png','rt_rotten.png','generated/room.js','generated/openwatchparty-license.txt','react-license.txt','generated/felzy-mark.png']) write(file,fs.readFileSync(file));
  write('PlexApp.js',fs.readFileSync('tvos/PlexApp.js'));
  for(const file of ['Plex.swift','Library.swift','Plex.h','PlexModule.m','MpvSurface.swift'])
    write('ios/'+name+'/'+file,fs.readFileSync('tvos/'+file));
  write('mpv.yml',fs.readFileSync('mpv.yml'));
  write('prepare-mpv.py',fs.readFileSync('tvos/prepare-mpv.py'));
  write('plex-project.rb',fs.readFileSync('tvos/plex-project.rb'));
}
write('metro.config.js',fs.readFileSync('metro.config.js'));
const folder='ios';
const template=path.join('node_modules','@react-native-tvos/template-tv/template',folder);
for(const file of fs.readdirSync(template,{recursive:true})) {
  const src=path.join(template,file);
  if(!fs.statSync(src).isFile()) continue;
  const dest=path.join(folder,file.replaceAll('HelloWorld',name).replace(/^_/,'.'));
  if(file.endsWith('.png')) write(dest,fs.readFileSync(src));
  else if(file.endsWith('AppDelegate.swift')) write(dest,fs.readFileSync('tvos/AppDelegate.swift'));
  else {
    let text=fs.readFileSync(src,'utf8');
    if(file.endsWith('Info.plist')) {
      const discovery=fs.readFileSync(path.join(__dirname,'../../../shared/src/commonMain/kotlin/com/timstephens24/felzy/cast/CastDiscovery.kt'),'utf8');
      // Protocol v2 uses the original type as its pairing domain. Preserve
      // that entry first regardless of declaration order in Kotlin.
      const services=['SERVICE_TYPE','FELZY_SERVICE_TYPE'].map(key=>
        discovery.match(new RegExp('const val '+key+': String = "(_[a-z0-9-]+[.]_tcp)"'))[1]);
      text=text.replace('<dict>',`<dict>
    <key>NSBonjourServices</key><array>${services.map(type=>`<string>${type}</string>`).join('')}</array>
    <key>NSLocalNetworkUsageDescription</key><string>Connect to media servers and exchange profiles with devices you approve.</string>
    <key>UIApplicationSceneManifest</key>
    <dict>
      <key>UIApplicationSupportsMultipleScenes</key><false/>
      <key>UISceneConfigurations</key>
      <dict>
        <key>UIWindowSceneSessionRoleApplication</key>
        <array><dict>
          <key>UISceneConfigurationName</key><string>Felzy</string>
          <key>UISceneDelegateClassName</key><string>$(PRODUCT_MODULE_NAME).SceneDelegate</string>
        </dict></array>
      </dict>
    </dict>`);
    }
    if(file.endsWith('project.pbxproj')) {
      text=text.replaceAll('ASSETCATALOG_COMPILER_APPICON_NAME = AppIcon;', 'TARGETED_DEVICE_FAMILY = 3; ASSETCATALOG_COMPILER_APPICON_NAME = "App Icon & Top Shelf Image";')
        .replaceAll('MARKETING_VERSION = 1.0;', 'MARKETING_VERSION = 0.9.16;')
        .replaceAll('CURRENT_PROJECT_VERSION = 1;', 'CURRENT_PROJECT_VERSION = 34;');
    }
    write(dest,text.replaceAll('HelloWorld',name)
      .replaceAll('Hello App Display Name','Felzy Beta')
      .replace(/PRODUCT_BUNDLE_IDENTIFIER = "[^"]+";/g,
      'PRODUCT_BUNDLE_IDENTIFIER = "com.timstephens24.felzy.'+target+'lab";')
      .replace(/(<key>NSAllowsArbitraryLoads<\/key>\s*)<true\/>/g,'$1<false/>'));
  }
}
console.log(target,'staged in',dir);

{
  const catalog=path.join(dir,'ios',name,'Images.xcassets');
  fs.cpSync(path.resolve(process.env.FELZY_TV_BRAND || '../../../assets/branding/Brand.xcassets'),catalog,{recursive:true});
  // Use a distinct primary asset name for the lab alongside the installed beta.
  const brand=path.join(catalog,'App Icon & Top Shelf Image.brandassets');
  const manifest=path.join(brand,'Contents.json');
  const contents=JSON.parse(fs.readFileSync(manifest,'utf8'));
  // The launcher icon and static Top Shelf are independent catalog entries.
  // Verify staged asset files even when reusing a build directory.
  const approved=new Map([
    ['top-shelf-image/1x','ae2d7a7820434709fe8a67138667891cd1cf3c7264dd1d2ee66730d3b2d4efbb'],
    ['top-shelf-image-wide/1x','677e2c34b79388fdb64bbcb4113b67dedc8ebbb536cd6c52ef12a5b892eabe46'],
    ['top-shelf-image-wide/2x','1e459fa449140516caab494fed59ad1151d947b35b1b1e93c1ec650d977a9d5e']
  ]);
  for(const asset of contents.assets.filter(a=>a.role.startsWith('top-shelf-image'))) {
    const folder=path.join(brand,asset.filename);
    for(const image of JSON.parse(fs.readFileSync(path.join(folder,'Contents.json'))).images) {
      const key=asset.role+'/'+(image.scale||'1x');
      const bytes=fs.readFileSync(path.join(folder,image.filename));
      if(require('node:crypto').createHash('sha256').update(bytes).digest('hex')!==approved.get(key))
        throw Error('Unapproved Felzy Top Shelf artwork: '+key);
      approved.delete(key);
    }
  }
  if(approved.size) throw Error('Missing Felzy Top Shelf artwork');
  const icon=contents.assets.find(v=>v.role==='primary-app-icon'&&v.size==='400x240');
  fs.renameSync(path.join(brand,icon.filename),path.join(brand,'FelzyHome.imagestack'));
  icon.filename='FelzyHome.imagestack';
  fs.writeFileSync(manifest,JSON.stringify(contents));
  fs.cpSync(path.join(brand,icon.filename),path.join(catalog,'FelzyClassic.imagestack'),{recursive:true});
  const plist=path.join(dir,'ios',name,'Info.plist');
  fs.writeFileSync(plist,fs.readFileSync(plist,'utf8').replace('<dict>','<dict><key>CFBundleIcons</key><dict><key>CFBundleAlternateIcons</key><array><string>FelzyClassic</string></array></dict>'));
}
