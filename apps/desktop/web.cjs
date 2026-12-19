require('../prepare-branding.cjs');
const {buildSync}=require('esbuild');
const fs=require('node:fs');
for(const [input,output] of [['web','desktop'],['account','account']])buildSync({entryPoints:[input+'.js'],outfile:'build/web/'+output+'.js',bundle:true,minify:true,
  nodePaths:process.env.NODE_PATH?.split(require('node:path').delimiter)||[],
  loader:{'.js':'jsx','.mp4':'file','.webm':'file','.png':'dataurl'},
  alias:{'react-native':'react-native-web'},resolveExtensions:['.web.js','.js','.json'],
  define:{global:'globalThis','process.env.NODE_ENV':'"production"'}});
fs.copyFileSync('build/web/desktop.js','build/web/app.js');
fs.copyFileSync('generated/felzy-mark.png','build/web/felzy-mark.png');
fs.copyFileSync('shade.png','build/web/shade.png');
fs.writeFileSync('build/web/index.html',
  '<!doctype html><meta charset=utf-8><meta name="viewport" content="width=device-width,initial-scale=1">'+
  '<title>Felzy Beta</title><style>body{margin:0;background:#0b1120}#root{height:100vh;display:flex;flex-direction:column}'+
  '[data-testid="season-control"]{transition:opacity .16s}body:not([data-season-pointer]) [data-testid="season-control"]:not(:focus-visible):not(:hover){opacity:0}</style>'+
  '<div id="root"></div><script src="app.js"></script>');
