const fs = require('node:fs/promises');
const path = require('node:path');
const {createRequire} = require('node:module');
const {pathToFileURL} = require('node:url');
const {randomUUID} = require('node:crypto');
const {execFile} = require('node:child_process');
const {promisify} = require('node:util');
const runFile = promisify(execFile);

// IDs from this list are the only ones sent to DSH's pnpm launcher.
const packageName = /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/;
const presetName = /^[a-z0-9][a-z0-9-]*$/;

// Cordis can activate an ordinary npm dependency through a user-inserted entry
// without adding a bundle. Replay just those native patches, preserving group
// hierarchy, ordering and subsequent per-entry overrides.
function projectProfilePatches(patches,packages,entryIds=new Set()) {
  const groups=new Set(),needed=new Set();
  const wanted=entry=>entry.group&&Array.isArray(entry.config)?needed.has(entry.id)||entry.config.some(wanted):packages.has(entry.name)||entryIds.has(entry.id);
  for(const patch of [...patches].reverse())if(patch.id&&patch.insert?.some(wanted))needed.add(patch.id);
  const project=rows=>rows.flatMap(row=>{
    let kept=row;
    if(row.group&&Array.isArray(row.config)){
      const config=project(row.config);
      if(!config.length&&!needed.has(row.id))return [];
      kept={...row,config};
      if(row.id)groups.add(row.id);
    }else if(!wanted(row))return [];
    if(row.id)entryIds.add(row.id);
    return [kept];
  });
  return patches.flatMap(patch=>{
    if(!patch.insert){
      if(!entryIds.has(patch.id))return [];
      return [groups.has(patch.id)&&Array.isArray(patch.config)?{...patch,config:project(patch.config)}:patch];
    }
    const insert=project(patch.insert);
    return insert.length?[{...patch,insert}]:[];
  });
}

function createPluginManager({dshRoot, dataDir = path.join(dshRoot, 'data'), nodePath,env=process.env}) {
  const profile = path.join(dataDir, 'profiles', 'web');
  const manifestFile = path.join(profile, 'package.json');
  const active = path.join(dataDir, '.agent-presets');
  const parked = path.join(dataDir, '.agent-presets-disabled');
  const install = path.join(dshRoot, 'package.json');
  const nativeRequire = createRequire(install);
  const dshModule = name => import(pathToFileURL(nativeRequire.resolve('@deepseek-ai/' + name)).href);
  const readManifest = async () => JSON.parse(await fs.readFile(manifestFile, 'utf8'));
  let pending = Promise.resolve();
  let desktopTargets;

  function desktopTargetsFor(boot) {
    if (desktopTargets) return desktopTargets;
    const ids = template => {
      const layers = template.bundles.map(id => {
        const dir = boot.resolveBundleDir('dsh',id,install,profile);
        return boot.loadOverlayPatches('dsh',path.join(dir,boot.readProfileManifest('dsh',dir).dsh.bundle.patch));
      });
      const names = new Set();
      const add = rows => rows.forEach(row => {
        if(row.id)names.add(row.id);
        if(row.group && Array.isArray(row.config))add(row.config);
      });
      add(boot.composeEntries(layers));
      return names;
    };
    const sdk = ids(boot.PROFILE_TEMPLATES.sdk);
    desktopTargets = new Set([...ids(boot.PROFILE_TEMPLATES.web)].filter(id=>!sdk.has(id)));
    return desktopTargets;
  }

  function bundleSurface(boot,dir,pkg) {
    const patches=boot.loadOverlayPatches('dsh',path.join(dir,pkg.dsh.bundle.patch));
    const surfaces=[],desktopEntries=[];
    const entrySurface=entry=>{
      if(entry.group && Array.isArray(entry.config))return entry.config.forEach(entrySurface);
      try{
        const module=entry.name===pkg.name?pkg:boot.readProfileManifest('dsh',boot.resolveBundleDir('dsh',entry.name,install,profile));
        const role=module.dsh?.client?.platform==='web'?'desktop':'work';
        surfaces.push(role);
        if(role==='desktop'&&entry.id)desktopEntries.push(entry.id);
      }catch{surfaces.push('work');} // The native loader resolves file URLs and nested package exports.
    };
    for(const p of patches){
      if(p.id && desktopTargetsFor(boot).has(p.id))surfaces.push('desktop');
      else if(p.insert)p.insert.forEach(entrySurface);
      else surfaces.push('work');
    }
    return {scope:surfaces.length && surfaces.every(s=>s==='desktop')?'desktop':'work',desktopEntries};
  }

  async function saveManifest(value) {
    const tmp = manifestFile + '.' + randomUUID() + '.tmp';
    await fs.writeFile(tmp, JSON.stringify(value, null, 2) + '\n', {flag:'wx'});
    try { await fs.rename(tmp, manifestFile); }
    finally { await fs.rm(tmp, {force:true}); }
  }

  async function list() {
    const [presets, boot, manifest] = await Promise.all([dshModule('dsh-agent-presets'), dshModule('dsh-app-boot'), readManifest()]);
    const bundles = manifest.dsh.profile.bundles;
    const shipped = new Set(boot.PROFILE_TEMPLATES.web.bundles);
    const dependencies = manifest.dependencies || {};
    const patches=boot.loadOptionalPatches('dsh',path.join(profile,boot.PROFILE_PATCH_FILENAME))??[];
    const nativeConfig=new Map(),userNames=new Map(),registered=new Map();
    if(patches.some(p=>p.insert)){
      const fromUser=rows=>{for(const row of rows){
        if(row.group&&Array.isArray(row.config))fromUser(row.config);
        else if(typeof row.name==='string'&&packageName.test(row.name)){
          const ids=userNames.get(row.name)??new Set();ids.add(row.id);userNames.set(row.name,ids);
        }
      }};
      for(const p of patches)if(p.insert)fromUser(p.insert);
      const layers=bundles.map(id=>{
        try{const dir=boot.resolveBundleDir('dsh',id,install,profile);return boot.loadOverlayPatches('dsh',path.join(dir,boot.readProfileManifest('dsh',dir).dsh.bundle.patch));}catch{return [];}
      });
      const tree=boot.composeEntries([...layers,patches]);
      const collect=(rows,enabled)=>{for(const row of rows){
        const active=enabled&&!row.disabled;
        if(row.group&&Array.isArray(row.config))collect(row.config,active);
        else if(userNames.get(row.name)?.has(row.id)){
          nativeConfig.set(row.name,active||nativeConfig.get(row.name)===true);
          const entries=registered.get(row.name)??[];
          if(row.id){
            const server=row.name==='@deepseek-ai/dsh-mcp-client'&&row.config?.serverName;
            entries.push({id:row.id,enabled:active,...(typeof server==='string'&&/^[\w-]{1,32}$/.test(server)?{toolPrefix:'mcp__'+server+'__'}:{})});
          }
          registered.set(row.name,entries);
        }
      }};
      collect(tree,true);
    }
    const items = [];
    for (const id of new Set([...bundles, ...Object.keys(dependencies),...nativeConfig.keys()])) {
      const builtin = shipped.has(id) || !Object.hasOwn(dependencies, id);
      let isBundle = bundles.includes(id);
      let validLayer = false, resolvedPackage=false;
      let description;
      let clientPlatform;
      let surface;
      if (packageName.test(id)) {
        try {
          const dir = boot.resolveBundleDir('dsh', id, install, profile);
          const installed = boot.readProfileManifest('dsh', dir);
          resolvedPackage=true;
          validLayer = !!installed.dsh?.bundle?.patch;
          clientPlatform = installed.dsh?.client?.platform;
          isBundle ||= validLayer;
          if (typeof installed.description === 'string') description=installed.description.replace(/\s+/g,' ').trim().slice(0,240);
          if(validLayer&&!builtin)try{surface=bundleSurface(boot,dir,installed);}
          catch{validLayer=false;}
        } catch { /* A missing or plain dependency is still uninstallable. */ }
      }
      const configured=!isBundle?nativeConfig.get(id):undefined;
      const broken = !builtin && bundles.includes(id) && !validLayer || configured!==undefined&&!resolvedPackage;
      items.push({kind:'package', id, name:id, builtin, broken, clientPlatform, ...surface, configured, ...(configured!==undefined?{entries:registered.get(id)}:{}),enabled:isBundle ? bundles.includes(id) : null,
        description:description || (configured!==undefined?'通过用户 Cordis 配置接入的服务或工具':builtin ? '随 DSH 部署提供' : isBundle ? '桌面 DSH 宿主插件包' : '已安装依赖，未注册独立插件层')});
    }
    for (const [dir, builtin, enabled] of [[presets.SHIPPED_PRESET_ROOT,true,true],[active,false,true],[parked,false,false]]) {
      const root = {path:dir,trust:builtin ? 'system' : 'user'};
      for (const preset of await presets.scanRoot(root, pathToFileURL(install).href)) {
        items.push({kind:'preset', id:preset.id, name:preset.name || preset.id, builtin, enabled,
          description:preset.broken || preset.description || '', broken:!!preset.broken});
      }
    }
    return items;
  }

  async function editPreset(item, op) {
    if (!presetName.test(item.id)) throw Error('预设 ID 无效');
    if (item.enabled && op !== 'enable') {
      const settings = await fs.readFile(path.join(dataDir,'settings.yaml'),'utf8').catch(error => {
        if (error.code !== 'ENOENT') throw error;
        return '';
      });
      if (settings && nativeRequire('yaml').parse(settings)?.['agent-presets']?.default === item.id) {
        throw Error('此预设是 DSH 默认项。先在 DSH 设置中选择另一个默认预设，再更改它。');
      }
    }
    const root = item.enabled ? active : parked;
    const source = path.join(root, item.id);
    if ((await fs.realpath(source)) !== path.join(await fs.realpath(root), item.id)) throw Error('只能管理预设目录中的直接子目录');
    if (op === 'remove') {
      const presets = await dshModule('dsh-agent-presets');
      await presets.deleteComposition([{path:root,trust:'user'}], {id:item.id,trust:'user',path:path.join(source,presets.COMPOSITION_FILE)});
      return;
    }
    const dest = item.enabled ? parked : active;
    await fs.mkdir(dest, {recursive:true});
    const target = path.join(dest, item.id);
    try { await fs.lstat(target); throw Error('目的目录已有同名预设'); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    await fs.rename(source, target);
  }

  async function editPackage(item, op) {
    if (!packageName.test(item.id)) throw Error('包名无效');
    const manifest = await readManifest();
    const bundles = manifest.dsh.profile.bundles;
    const order = manifest.dsh.pluginManagerOrder || [...bundles];
    if (!Object.hasOwn(manifest.dependencies || {},item.id)) throw Error('该插件没有在当前用户配置中安装');
    if (op === 'remove') {
      // DSH reconciles all installed bundles after pnpm exits. Restore any other disabled layers.
      const disabled = order.filter(id => !bundles.includes(id) && id !== item.id);
      const entry = path.join(dshRoot, 'node_modules', '@deepseek-ai','dsh','lib','bin.js');
      await runFile(nodePath, [entry,'plugin','--profile','web','remove',item.id], {
        windowsHide:true, cwd:profile, env:{...env,DSH_HOME:dataDir,npm_config_ignore_scripts:'true',pnpm_config_ignore_scripts:'true',CI:'true'}, maxBuffer:1024*1024
      }).catch(error => { throw Error('DSH 卸载失败，请确认 pnpm 可用。' + (error.stderr || error.message).trim().slice(-400)); });
      const after = await readManifest();
      if (Object.hasOwn(after.dependencies || {},item.id)) throw Error('DSH 仍列有该依赖');
      after.dsh.profile.bundles = after.dsh.profile.bundles.filter(id => !disabled.includes(id));
      if (disabled.length) after.dsh.pluginManagerOrder = order.filter(id => id !== item.id);
      else delete after.dsh.pluginManagerOrder;
      (after.dsh.pluginActivations ??= {})[item.id] = randomUUID();
      await saveManifest(after);
      return;
    }
    if (item.enabled == null) throw Error('该包没有可启停的 DSH 插件层');
    for (const id of bundles) if (!order.includes(id)) order.push(id);
    if (op === 'disable') {
      manifest.dsh.pluginManagerOrder = order;
      manifest.dsh.profile.bundles = bundles.filter(id => id !== item.id);
      (manifest.dsh.pluginActivations ??= {})[item.id] = randomUUID();
    } else {
      const later = order.includes(item.id) ? order.slice(order.indexOf(item.id)+1).find(id => bundles.includes(id)) : undefined;
      bundles.splice(later ? bundles.indexOf(later) : bundles.length,0,item.id);
      if (order.every(id => bundles.includes(id))) delete manifest.dsh.pluginManagerOrder;
    }
    await saveManifest(manifest);
  }

  async function apply(kind,id,op) {
    if (!['enable','disable','remove'].includes(op)) throw Error('未知操作');
    const matches = (await list()).filter(row => row.kind === kind && row.id === id);
    if (matches.length !== 1 || matches[0].builtin) throw Error('只能更改当前用户安装且名称唯一的插件');
    const item = matches[0];
    if (op !== 'remove' && item.enabled === (op === 'enable')) return;
    if (kind === 'preset') await editPreset(item,op);
    else await editPackage(item,op);
  }
  function change(kind,id,op) {
    const next = pending.then(() => apply(kind,id,op));
    pending = next.catch(() => {});
    return next;
  }
  return {list,change};
}
module.exports = {createPluginManager,projectProfilePatches};
