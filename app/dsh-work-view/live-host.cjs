const fs=require('node:fs');
const path=require('node:path');
const {createRequire}=require('node:module');
const {pathToFileURL}=require('node:url');

// A launch overlay. Never edit the user's Cordis profile or collect plugin credentials.
exports.prepare=async function prepare(harness,home,work,otherPatch){
  const anchor=path.join(harness,'package.json'),req=createRequire(anchor);
  const boot=await import(pathToFileURL(req.resolve('@deepseek-ai/dsh-app-boot')).href);
  const web=path.join(home,'profiles/web');
  if(!fs.existsSync(path.join(web,'package.json')))boot.initProfile(web,boot.PROFILE_TEMPLATES.web.bundles,'live');
  const profile=boot.loadProfile('dsh','web',anchor,home);
  const layers=[...profile.layers.map(layer=>layer.patches),profile.patches];
  if(otherPatch)layers.push(boot.loadOverlayPatches('dsh',otherPatch));
  const entries=boot.composeEntries(layers);
  const find=rows=>{for(const row of rows){if(row.id==='tools')return row;if(row.group&&Array.isArray(row.config)){const child=find(row.config);if(child)return child;}}};
  const tools=find(entries);
  if(!tools||tools.name!=='@deepseek-ai/dsh-tools'||tools.disabled)return;
  const inject=Array.isArray(tools.inject)?Object.fromEntries(tools.inject.map(key=>[key,true])):{...tools.inject};
  const patch=path.join(work,'desktop-host.patch.json');
  const content=JSON.stringify([{insert:[{id:'fish-live-host',name:path.join(__dirname,'live-plugin.cjs'),config:{harness,home,work}},
    {id:'fish-selected-session',name:path.join(__dirname,'selected-session/index.cjs')}]},
    {id:'tools',name:tools.name,inject:{...inject,fishLiveRegistry:true}}]);
  fs.mkdirSync(work,{recursive:true});
  fs.writeFileSync(patch,content);
  return patch;
};
