import {createHash} from 'node:crypto';
import {existsSync,lstatSync,readFileSync,statSync} from 'node:fs';
import {mkdir,realpath,symlink} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {dirname,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {memoryRelevance} from '../chat/memory-retrieval.ts';
import {saveJson} from '../chat/state.ts';

type InstalledPlugin={kind:'package'|'preset';id:string;name:string;description:string;enabled:boolean|null;builtin:boolean;broken?:boolean;clientPlatform?:string;scope?:'desktop'|'work';desktopEntries?:string[];configured?:boolean;entries?:{id:string;enabled:boolean;toolPrefix?:string}[]};
type PluginBinding={manifest:string;patch?:{path:string;digest:string|null};bundles:{id:string;path:string;identity:string;activation:string;configured?:boolean;hosted?:boolean}[]};
const patchDigest=(path:string)=>existsSync(path)?createHash('sha256').update(readFileSync(path)).digest('hex'):null;
const bindingVersion=(binding:PluginBinding)=>createHash('sha256').update(JSON.stringify(binding)).digest('hex');

// These native operations already consult the DSH file policy or the companion
// operation gateway, or only observe the current work. Concurrency safety does
// not declare third-party side effects (a concurrent write is still a write).
const controlledReadTools=new Set(['read','read_image','glob','grep','pwsh','bash','write','edit','job_output','job_list','skill','web_search','web_fetch','companion_app']);
export function pluginReadDenial(tool:string,declared:ReadonlySet<string>,readOnlyHint?:boolean){
  if(!controlledReadTools.has(tool)&&!declared.has(tool)&&readOnlyHint!==true)return '本次工作仅限只读。该扩展操作没有声明只读，已在执行前拦下。';
}

function surface(p:InstalledPlugin){
  if(p.kind==='preset')return 'performance';
  if(p.scope==='desktop')return 'desktop';
  if(p.enabled===null)return p.clientPlatform?'desktop':p.configured!==undefined?'configured':'dependency';
  return 'bundle';
}

function installationIdentity(path:string){
  // pnpm may reuse its content store when a same-name package is reinstalled.
  // Include the profile link as well as the manifest it currently resolves to.
  const link=lstatSync(path,{bigint:true}),file=statSync(join(path,'package.json'),{bigint:true});
  return [link.dev,link.ino,link.birthtimeNs,file.dev,file.ino,file.birthtimeNs,file.mtimeNs,file.size].join('/');
}

export function pluginSessionDenial(binding:PluginBinding){
  try{
    const {dependencies,dsh}=JSON.parse(readFileSync(binding.manifest,'utf8'));
    if((!binding.patch||patchDigest(binding.patch.path)===binding.patch.digest)&&
      binding.bundles.every(p=>(p.hosted||Object.hasOwn(dependencies??{},p.id))&&(p.configured||dsh.profile.bundles.includes(p.id))&&
      (dsh.pluginActivations?.[p.id]??'')===p.activation&&installationIdentity(p.path)===p.identity))return;
  }catch{}
  return '所选插件的启用状态或安装已改变，当前工作不能继续使用旧会话的工具。';
}
const npmName=/^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/;
export function validPluginSelection(value:unknown):value is string[]{
  return Array.isArray(value)&&value.every(id=>typeof id==='string'&&npmName.test(id))&&new Set(value).size===value.length;
}

export class DshPlugins{
  readonly profileManifest:string;private harness:string;private view:InstalledPlugin[]=[];private observed=false;
  private boot?:any;
  private manager:{list:()=>Promise<InstalledPlugin[]>};
  constructor(harness:string,home=join(harness,'data')){
    this.harness=harness;this.profileManifest=join(home,'profiles/web/package.json');
    const {createPluginManager}=createRequire(import.meta.url)('../../app/dsh-work-view/plugin-manager.cjs');
    this.manager=createPluginManager({dshRoot:harness,dataDir:home});
  }
  async refresh(){
    if(!existsSync(this.profileManifest)){this.view=[];this.observed=false;return;}
    try{
      this.boot??=await import(pathToFileURL(createRequire(join(this.harness,'package.json')).resolve('@deepseek-ai/dsh-app-boot')).href);
      this.view=(await this.manager.list()).filter(p=>!p.builtin||p.configured!==undefined);this.observed=true;
    }
    catch(error){this.view=[];this.observed=false;throw error;}
  }
  list(query='',offset=0,limit=12){
    const ranked=this.view.map(p=>({p,score:memoryRelevance(query,[p.id,p.name,p.description,...(p.entries??[]).map(e=>e.id)].join(' '))}))
      .sort((a,b)=>b.score-a.score||Number(b.p.enabled)-Number(a.p.enabled)||a.p.id.localeCompare(b.p.id));
    const items=ranked.slice(offset,offset+limit).map(({p})=>({kind:p.kind,id:p.id,name:p.name,scope:surface(p),enabled:(p.enabled??p.configured??null)&&!p.broken,description:p.description.slice(0,160),...(p.entries?.length?{entries:p.entries}: {})}));
    return {observed:this.observed,total:ranked.length,items,nextOffset:offset+items.length<ranked.length?offset+items.length:null};
  }
  packageState(id:string){
    if(!this.observed)return 'unknown';
    const item=this.view.find(p=>p.kind==='package'&&p.id===id);
    return !item?'not_installed':item.broken?'broken':item.configured!==undefined?item.configured?'enabled':'disabled':item.enabled===null?surface(item):item.enabled?'enabled':'disabled';
  }
  context(){
    return '\nDSH 随时可以为你工作。要了解某个插件的用处、启停状态或上次实际用到的工具，调用 dsh.plugins 查询本机登记。';
  }
  enabledBundles(){return this.view.filter(p=>['bundle','configured'].includes(surface(p))&&(p.enabled??p.configured)&&!p.broken).map(p=>p.id);}
  private selected(ids:readonly string[]){
    const enabled=new Set(this.enabledBundles());
    const chosen=this.view.filter(p=>enabled.has(p.id)&&p.kind==='package'&&ids.includes(p.id));
    if(chosen.length!==ids.length)throw Error('dsh_requested_plugin_unavailable');
    return chosen;
  }
  checkSelection(ids:readonly string[]){if(this.observed)this.selected(ids);}
  operationSource(operation:string,mounted:readonly string[]){
    const providers=this.view.flatMap(p=>(p.entries??[]).filter(e=>e.toolPrefix&&operation.startsWith(e.toolPrefix)).map(e=>({package:p.id,entry:e.id,enabled:e.enabled&&!p.broken})));
    if(providers.length!==1)return {operation};
    const provider=providers[0]!;
    return {operation,currentRegisteredProvider:provider,otherMountsWithoutThisRegistration:mounted.filter(id=>id!==provider.package)};
  }
  private binding(chosen:InstalledPlugin[]):PluginBinding{
    const install=join(this.harness,'package.json'),manifest=JSON.parse(readFileSync(this.profileManifest,'utf8'));
    const bundles=chosen.map(({id,configured,builtin})=>{
      const path=this.boot.resolveBundleDir('dsh',id,install,dirname(this.profileManifest));
      return {id,path,identity:installationIdentity(path),activation:manifest.dsh.pluginActivations?.[id]??'',...(configured?{configured:true}:{}),...(builtin?{hosted:true}:{})};
    });
    const path=join(dirname(this.profileManifest),this.boot.PROFILE_PATCH_FILENAME);
    return {manifest:this.profileManifest,bundles,patch:{path,digest:patchDigest(path)}};
  }
  selectionVersion(ids:readonly string[]){
    return ids.length?bindingVersion(this.binding(this.selected(ids))):undefined;
  }

  // Both the desktop host and the SDK use DSH's installed bundle layers.
  // Only entries actually contributed by an enabled package may be shared.
  runtimeRegistration(ids:readonly string[]){
    const chosen=this.selected(ids),entryIds=new Set<string>(),readOnlyTools=new Set<string>();
    const binding=this.binding(chosen),boot=this.boot;
    const visit=(rows:any[])=>{for(const row of rows){if(row.id)entryIds.add(row.id);if(row.group&&Array.isArray(row.config))visit(row.config);}};
    for(const p of binding.bundles){
      const meta=boot.readProfileManifest('dsh',p.path).dsh;
      for(const name of Array.isArray(meta?.companion?.readOnlyTools)?meta.companion.readOnlyTools:[]){
        if(typeof name==='string'&&/^[a-zA-Z0-9_-]+$/.test(name))readOnlyTools.add(name);
      }
      if(p.configured){for(const entry of chosen.find(i=>i.id===p.id)?.entries??[])if(entry.enabled)entryIds.add(entry.id);}
      else for(const patch of boot.loadOverlayPatches('dsh',join(p.path,meta.bundle.patch)))if(patch.insert)visit(patch.insert);
    }
    return {binding,entryIds,readOnlyTools};
  }

  // Use the same installed package directories and DSH's own profile loader.
  // Sessions, home patches and credentials stay under the worker's existing home.
  async workerProfile(requested:readonly string[],workHome:string){
    return (await this.prepareWorker(requested,workHome)).profile;
  }
  async prepareWorker(requested:readonly string[],workHome:string,admitted?:string){
    if(!requested.length)return {profile:'sdk',binding:undefined};
    await this.refresh();
    const chosen=this.selected(requested);
    const boot=this.boot,{binding,entryIds,readOnlyTools}=this.runtimeRegistration(requested),{bundles}=binding;
    const profilePatch=join(dirname(this.profileManifest),boot.PROFILE_PATCH_FILENAME);
    const direct=new Set(bundles.filter(p=>p.configured).map(p=>p.id));
    if(admitted&&admitted!==bindingVersion(binding))throw Error('dsh_plugin_session_changed');
    if(pluginSessionDenial(binding))throw Error('dsh_requested_plugin_unavailable');
    const sources=await Promise.all(bundles.map(async p=>({id:p.id,dir:await realpath(p.path)})));
    // A web profile can configure a contributed entry (or disable a sub-entry)
    // after the bundle is installed. Carry those overrides into its SDK form.
    // Keep desktop-only rows, persona, transport and unrelated user data local.
    const {projectProfilePatches}=createRequire(import.meta.url)('../../app/dsh-work-view/plugin-manager.cjs');
    const overrides=projectProfilePatches(boot.loadOptionalPatches('dsh',profilePatch)??[],direct,entryIds);
    for(const id of chosen.flatMap(p=>p.desktopEntries??[]))overrides.push({id,disabled:true});
    const name='fish-tools-'+createHash('sha256').update(JSON.stringify([sources,overrides])).digest('hex').slice(0,20),dir=join(workHome,'profiles',name);
    for(const p of sources){
      const link=join(dir,'node_modules',p.id);
      await mkdir(dirname(link),{recursive:true});
      try{await symlink(p.dir,link,process.platform==='win32'?'junction':'dir');}
      catch(e){if((e as NodeJS.ErrnoException).code!=='EEXIST'||await realpath(link)!==p.dir)throw e;}
    }
    boot.initProfile(dir,[...boot.PROFILE_TEMPLATES.sdk.bundles,...chosen.filter(p=>!direct.has(p.id)).map(p=>p.id)],'startup');
    if(overrides.length)saveJson(join(dir,boot.PROFILE_PATCH_FILENAME),overrides);
    return {profile:name,binding,entryIds:[...entryIds],readOnlyTools:[...readOnlyTools]};
  }
}
