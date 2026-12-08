import {createRequire} from 'node:module';
import {createHash} from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {DshPlugins} from './build/work/dsh-plugins.js';
import manager from './app/dsh-work-view/plugin-manager.cjs';

const exec=promisify(execFile);
const file=root=>path.join(root,'private','dsh-link.json');
const home=root=>path.join(root,'private','dsh-plugins');
export async function binding(root) {
  try{return JSON.parse(await fs.readFile(file(root),'utf8'));}
  catch(error){if(error.code==='ENOENT')return null;throw error;}
}
async function hostModules(dir) {
  const manifest=path.join(dir,'package.json'),host=createRequire(manifest);
  await fs.access(path.join(dir,'node_modules/@deepseek-ai/dsh/lib/bin.js'));
  for(const name of ['dsh-agent-presets','dsh-sdk-protocol','dsh-sdk-jsonrpc-server','dsh-llm','dsh-attachment','dsh-tools'])
    host.resolve('@deepseek-ai/'+name);
  return import(pathToFileURL(host.resolve('@deepseek-ai/dsh-app-boot')).href);
}
async function junction(source,target) {
  try{await fs.symlink(source,target,'junction');}
  catch(error){if(error.code!=='EEXIST'||(await fs.realpath(target)).toLowerCase()!==source.toLowerCase())throw error;}
}
async function link(root,input,mode) {
  if(!input)throw Error('用法：dsh link 已安装的DSH目录');
  if(mode!==undefined&&!['isolated','shared'].includes(mode))throw Error('插件清单可选 shared 或 isolated');
  const selected=await fs.realpath(path.resolve(input));
  let source,boot;
  for(const candidate of [selected,path.join(selected,'harness')]){
    try{boot=await hostModules(candidate);source=await fs.realpath(candidate);break;}catch{}
  }
  if(!source)throw Error('未找到完整 DSH 宿主与 SDK。请选择含 package.json、node_modules 的安装目录，或其桌面分发父目录。');
  const hash=createHash('sha256').update(source).digest('hex').slice(0,20);
  const links=path.join(root,'private','dsh-locations',hash),harness=path.join(links,'harness');
  await fs.mkdir(harness,{recursive:true});
  await fs.writeFile(path.join(harness,'package.json'),'{"name":"dafeiyu-dsh-link","private":true}\n');
  await junction(await fs.realpath(path.join(source,'node_modules')),path.join(harness,'node_modules'));
  await junction(await fs.realpath(path.dirname(process.execPath)),path.join(links,'runtime'));
  if(mode===undefined){
    const current=await binding(root),nativeManifest=path.join(source,'data/profiles/web/package.json');
    if(current?.source===source)mode=current.mode??'isolated';
    else{
      const existing=await fs.stat(nativeManifest).catch(e=>{if(e.code!=='ENOENT')throw e;});
      mode=existing?.isFile()?'shared':'isolated';
    }
  }
  const pluginHome=mode==='shared'?await fs.realpath(path.join(source,'data')):home(root);
  if(mode==='shared')await fs.access(path.join(pluginHome,'profiles','web','package.json'));
  else boot.initProfile(path.join(pluginHome,'profiles','web'),boot.PROFILE_TEMPLATES.web.bundles,boot.PROFILE_TEMPLATES.web.patchReload);
  const config={source,harness,pluginHome,mode};
  const next=file(root)+'.'+process.pid+'.tmp';
  await fs.writeFile(next,JSON.stringify(config),{flag:'wx'});
  await fs.rename(next,file(root));
  return {linked:true,source,pluginProfile:pluginHome,mode};
}
export async function workOptions(root,key) {
  const config=await binding(root);if(!config)return;
  await hostModules(config.harness);
  const plugins=new DshPlugins(config.harness,config.pluginHome??home(root));await plugins.refresh();
  const folder=path.join(root,'private','dsh-work');
  return {folder,home:path.join(folder,'home'),workspace:path.join(folder,'workspace'),
    patch:fileURLToPath(new URL('./src/work/dsh.patch.yml',import.meta.url)),harness:config.harness,key,plugins};
}
export async function manage(root,[action='status',arg,id]) {
  if(action==='link')return link(root,arg,id);
  const config=await binding(root);
  const pluginHome=config?.pluginHome??home(root);
  if(action==='status')return {linked:!!config,...(config?{source:config.source,pluginProfile:pluginHome,mode:config.mode??'isolated'}:{})};
  if(action==='unlink'){await fs.rm(file(root),{force:true});return {linked:false};}
  if(!config)throw Error('请先运行 dsh link 选择自己的 DSH 安装目录。');
  const managerDir=path.resolve(root,'../components/dsh-0.1.5-rc.1/harness/package-manager');
  const env={...process.env,DSH_HOME:pluginHome,DAFEIYU_NODE_EXE:process.execPath,CI:'true'};
  if(await fs.stat(path.join(managerDir,'pnpm.cmd')).catch(()=>null))env.PATH=managerDir+path.delimiter+(env.PATH??'');
  const module=manager.createPluginManager({dshRoot:config.harness,dataDir:pluginHome,nodePath:process.execPath,env});
  if(action==='list')return (await module.list()).map(({kind,id,name,enabled,builtin,broken,description})=>({kind,id,name,enabled,builtin,broken,description}));
  if(action==='add'&&arg){
    const profile=path.join(pluginHome,'profiles','web');
    const src=await fs.realpath(path.resolve(arg)).catch(error=>{if(error.code!=='ENOENT')throw error;return null;});
    const npmSpec=/^((?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*)(?:@([a-z0-9][a-z0-9._+-]*))?$/;
    const registry=src?null:npmSpec.exec(arg);
    if(!src&&!registry)throw Error('请选择本地插件目录或填写 npm 包名，可附版本号。');
    const name=src?JSON.parse(await fs.readFile(path.join(src,'package.json'),'utf8')).name:registry[1];
    if(typeof name!=='string'||npmSpec.exec(name)?.[1]!==name)throw Error('插件的 npm 包名无效。');
    if((await module.list()).some(row=>row.kind==='package'&&row.id===name))throw Error('同名插件已经存在。');
    let spec=arg;
    if(src){
      const relative='.local-packages/'+createHash('sha256').update(src).digest('hex').slice(0,24);
      await fs.mkdir(path.join(profile,'.local-packages'),{recursive:true});
      await junction(src,path.join(profile,relative));
      spec='file:'+relative;
    }
    const bin=path.join(config.harness,'node_modules/@deepseek-ai/dsh/lib/bin.js');
    const child=await exec(process.execPath,[bin,'plugin','--profile','web','add',spec],{
      cwd:profile,windowsHide:true,env,maxBuffer:1024*1024
    }).catch(error=>{throw Error('原生 DSH 安装失败。'+String(error.stderr??'').slice(-350));});
    const installed=(await module.list()).find(row=>row.kind==='package'&&row.id===name&&!row.broken);
    if(!installed)throw Error('DSH 未登记这个插件：'+child.stderr.slice(-200));
    return installed;
  }
  if(['enable','disable','remove'].includes(action)&&['package','preset'].includes(arg)&&id){
    await module.change(arg,id,action);
    return {action,kind:arg,id};
  }
  throw Error('可用命令：dsh status / link 目录 / unlink / list / add 本地目录或npm包名 / enable|disable|remove package|preset ID');
}
