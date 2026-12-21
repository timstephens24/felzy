// Compare the complete beta revision (6.10 follows 6.2). Stable builds ignore previews.
function versionParts(value){
  const match=/^v?(\d+)\.(\d+)\.(\d+)(?:-beta\.(\d+)(?:\.(\d+))?)?$/.exec(value);
  if(!match)return null;
  return [Number(match[1]),Number(match[2]),Number(match[3]),match[4]?0:1,Number(match[4]||0),Number(match[5]||0)];
}
function compare(a,b){
  for(let i=0;i<a.length;i++)if(a[i]!==b[i])return a[i]-b[i];
  return 0;
}
function releaseInfo(releases,version){
  const current=versionParts(version);
  if(!current||!Array.isArray(releases))throw Error('Unavailable version');
  const available=releases.filter(v=>v&&!v.draft&&(!current[3]||!v.prerelease))
    .map(v=>({parts:versionParts(v.tag_name),version:v.tag_name,notes:typeof v.body==='string'?v.body.trim():''}))
    .filter(v=>v.parts&&(!current[3]||v.parts[3])).sort((a,b)=>compare(b.parts,a.parts));
  if(!available.length)throw Error('No releases');
  return {available,newer:compare(available[0].parts,current)>0};
}
function aboutItems(installed,platform){
  return [installed,...(platform==='web'?['Check for Updates','Release Notes']:[]),'Third-Party Licenses'];
}
module.exports={releaseInfo,aboutItems};
