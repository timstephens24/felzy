"""Create an isolated iOS workspace from the prepared React Native Apple stage."""
import json, plistlib, subprocess, sys
from pathlib import Path

src, dst, icon = map(lambda s: Path(s).resolve(), sys.argv[1:])
dst.mkdir()
for item in src.iterdir():
    if item.name not in ('output','ios'):
        subprocess.run(['cp','-cR',item,dst],check=True)
ios = dst/'ios'
ios.mkdir()
for item in (src/'ios').iterdir():
    if item.name not in ('build','Pods','FelzyPortable.xcworkspace'):
        subprocess.run(['cp','-cR',item,ios],check=True)
pod = ios/'Podfile'
pod.write_text(pod.read_text().replace('platform :tvos','platform :ios'))
project = ios/'FelzyPortable.xcodeproj/project.pbxproj'
text = project.read_text()
for old,new in [('appletvos','iphoneos'),('TVOS_DEPLOYMENT_TARGET','IPHONEOS_DEPLOYMENT_TARGET'),
                ('TARGETED_DEVICE_FAMILY = 3','TARGETED_DEVICE_FAMILY = "1,2"'),
                ('App Icon & Top Shelf Image','AppIcon'),('felzy.tvoslab','felzy.mobile')]:
    text = text.replace(old,new)
project.write_text(''.join(line for line in text.splitlines(True) if 'LaunchScreen.storyboard' not in line))
app = ios/'FelzyPortable'
info = app/'Info.plist'
p = plistlib.loads(info.read_bytes())
p.pop('CFBundleIcons',None)
p.pop('UILaunchStoryboardName',None)
p.update(CFBundleDisplayName='Felzy Beta', UILaunchScreen=dict(UIImageName='LaunchWordmark',UIColorName='LaunchBackground'), UIBackgroundModes=['audio'])
p['UISupportedInterfaceOrientations~ipad']=p['UISupportedInterfaceOrientations']+['UIInterfaceOrientationPortraitUpsideDown']
info.write_bytes(plistlib.dumps(p))
assets = app/'Images.xcassets'
assets.rename(dst/'TVAssets')
icons = assets/'AppIcon.appiconset'
icons.mkdir(parents=True)
subprocess.run(['sips','-z','1024','1024','-s','format','jpeg',icon,'--out',dst/'opaque.jpg'], check=True)
subprocess.run(['sips','-s','format','png',dst/'opaque.jpg','--out',icons/'Felzy.png'], check=True)
(icons/'Contents.json').write_text(json.dumps(dict(images=[dict(idiom='universal',platform='ios',size='1024x1024',filename='Felzy.png')],info=dict(version=1,author='xcode'))))

# Match the first React frame while iOS starts the application.
mark = assets/'LaunchWordmark.imageset'
mark.mkdir()
subprocess.run(['sips','-Z','600',dst/'felzy-wordmark.png','--out',mark/'Felzy.png'],check=True)
(mark/'Contents.json').write_text(json.dumps(dict(images=[dict(idiom='universal',scale='3x',filename='Felzy.png')],info=dict(version=1,author='xcode'))))
background = assets/'LaunchBackground.colorset'
background.mkdir()
color = {'color-space':'srgb','components':dict(red='0.043',green='0.043',blue='0.051',alpha='1.0')}
(background/'Contents.json').write_text(json.dumps(dict(colors=[dict(idiom='universal',color=color)],info=dict(version=1,author='xcode'))))
