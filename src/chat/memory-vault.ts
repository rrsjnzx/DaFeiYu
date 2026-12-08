import {backup,DatabaseSync} from 'node:sqlite';
import {createHash,randomUUID} from 'node:crypto';
import {existsSync,mkdirSync,readFileSync,readdirSync,renameSync,rmSync,statSync,unlinkSync,writeFileSync,realpathSync,lstatSync} from 'node:fs';
import {dirname,join,resolve,relative,isAbsolute,toNamespacedPath} from 'node:path';
import {readJson,saveJson} from './state.ts';
import {acquireProcessLock} from '../runtime/process-owner.ts';
import {prepareTransferProfile,qqReceiptStores} from './transfer-profile.ts';
import {paperWindowArchivePath} from '../connections/paper-timing.ts';

type Asset={path:string;sha256:string;bytes:number;tables?:Record<string,number>;chunks?:string[]};
type Manifest={version:1|2|3;id:string;reason:string;startedAt:string;completedAt:string;files:Asset[];missing:string[];fingerprint:string};
const blockSize=32*1024;
const sessions='private/emotion-dialog/sessions';
const sessionFile=/^(?:active|[a-f0-9-]{36}(?:\.room-draft)?)\.json$/;
const databases=['private/character/memory.sqlite','private/emotion-dialog/learning.sqlite','private/emotion-dialog/memory.sqlite','private/persona/memory.sqlite'];
const qqPaths=(...names:string[])=>qqReceiptStores.flatMap(store=>names.map(n=>'private/'+store+'/'+n));
const files=['private/emotion-dialog/notices.json','private/emotion-dialog/window.json','private/qq-chat/conversation.json',...qqPaths('inbox.json','inbox-cursor.json'),'private/qq-protocol/after-preview/transfer-start.json','private/dsh-work/index.json','private/dsh-work/agency.json','private/dsh-work/attention.json','private/dsh-work/goals.json'];
const trees=[...qqPaths('outbox-v2','inbox-archive'),'private/character/workspace'];
// Enumerate owned stores, never the whole profile: the DSH home and browser
// profiles also contain plugin credentials and login sessions for this device.
const transferTrees=[
  'private/dsh-work/jobs','private/dsh-work/workspace','private/dsh-work/reports','private/dsh-work/responses',
  'private/dsh-work/reminders','private/dsh-work/companion-dialog','private/dsh-work/home/sessions','private/dsh-work/home/attachments',
  'private/qq-tools/jobs','private/qq-tools/drafts','private/qq-tools/rechecks','private/qq-tools/delegations',
  'private/qq-send-ledger','private/paper-ledger',...qqPaths('turns','work-links','task-links','followup-links'),
  'private/character/body/commands','private/transfer-history'
];
const transferFiles=['private/qq-tools/delegated-request.json','private/qq-tools/recheck-request.json',
  'private/dsh-work/usage.json','private/dsh-work/contract-usage.json','private/dsh-work/agency-usage.json','private/qq-tools/usage-local.json','private/qq-tools/usage.json',
  'private/character/inference-usage.json','private/character/maintenance-usage.json','private/character/speech.json','private/character/body/observed.json','private/character/spire/table.json'];
const transferDatabases=['private/connections/comment-permissions.sqlite',paperWindowArchivePath];
const transientOrCredential=/^(?:node_modules|\.git|\.ssh|\.aws|\.npmrc|\.netrc|\.env(?:\..*)?|cookies(?:\.sqlite)?|login data|credentials?(?:\..+)?|auth\.json|model-key\.dpapi|.*\.(?:pem|pfx|p12|dpapi|encrypted|lock|tmp))$/i;
// These are the authorities that can start or settle external work. Compare
// them across the capture interval before publishing a portable snapshot.
function transferCheckpoint(root:string){
  const dirs=[...qqPaths('outbox-v2','turns','work-links','task-links','followup-links','inbox-archive'),'private/dsh-work/companion-dialog/queued','private/qq-tools/drafts','private/paper-ledger','private/qq-send-ledger'];
  const paths=['private/dsh-work/index.json','private/dsh-work/agency.json',...qqPaths('inbox.json','inbox-cursor.json'),...transferDatabases.flatMap(path=>[path,path+'-wal'])];
  for(const dir of dirs){
    const names=readdirIfPresent(join(root,dir));
    for(const name of names)if(name.endsWith('.json'))paths.push(dir+'/'+name);
  }
  return JSON.stringify(paths.sort().map(path=>{
    const stat=statSync(join(root,path),{bigint:true,throwIfNoEntry:false});
    return stat?[path,String(stat.ino),String(stat.size),String(stat.mtimeNs)]:[path];
  }));
}
const readdirIfPresent=(path:string)=>existsSync(path)?readdirSync(path):[];
const hash=(data:Buffer|string)=>createHash('sha256').update(data).digest('hex');
const contained=(root:string,path:string)=>{const rel=relative(root,path);return !!rel&&!rel.startsWith('..')&&!isAbsolute(rel);};
function walk(root:string,path:string,transfer=false):string[]{
  const full=join(root,path);if(!existsSync(full))return [];
  if(lstatSync(full).isSymbolicLink()||!contained(realpathSync(root),realpathSync(full)))throw Error('memory_backup_path_invalid');
  if(statSync(full).isFile())return [path.replaceAll('\\','/')];
  return readdirSync(full).filter(name=>!transfer||!transientOrCredential.test(name)).flatMap(name=>walk(root,join(path,name),transfer));
}
function inspectDatabase(file:string){
  const db=new DatabaseSync(toNamespacedPath(file),{readOnly:true});
  try{
    if(db.prepare('PRAGMA integrity_check').all().some(r=>r.integrity_check!=='ok'))throw Error('memory_backup_integrity_failed');
    return Object.fromEntries(db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map(r=>{
      const name=String(r.name);return [name,Number(db.prepare('SELECT count(*) AS n FROM "'+name.replaceAll('"','""')+'"').get()!.n)];
    }));
  }finally{db.close();}
}

// A cold archive of the same character, never a second memory authority.
// SQLite's online backup includes committed WAL data. Separate files are captured
// over a recorded interval, not falsely advertised as a cross-process transaction.
export class MemoryVault{
  readonly root:string;readonly folder:string;
  #nextCheck=0;#running?:Promise<Manifest|undefined>;
  constructor(root:string,folder?:string){this.root=resolve(root);this.folder=folder?resolve(folder):join(this.root,'private/memory-vault');}
  static open(folder:string){const source=resolve(folder);return new MemoryVault(dirname(dirname(source)),source);}
  status(){return readJson<any>(join(this.folder,'status.json'),{lastSnapshot:null,lastError:null});}
  private object(id:string){return join(this.folder,'objects',id.slice(0,2),id);}
  private put(bytes:Buffer,id:string,temporary:string[]){
    const file=this.object(id);
    if(existsSync(file)){if(hash(readFileSync(file))!==id)throw Error('memory_backup_object_corrupt');return;}
    mkdirSync(dirname(file),{recursive:true});
    const temp=file+'.'+randomUUID()+'.tmp';temporary.push(temp);writeFileSync(temp,bytes,{flag:'wx',mode:0o600});renameSync(temp,file);
  }
  private bytes(f:Asset){
    const ids=f.chunks??[f.sha256];
    if(!Number.isSafeInteger(f.bytes)||f.bytes<0||!Array.isArray(ids)||!ids.length||f.chunks&&ids.length!==Math.ceil(f.bytes/blockSize)||ids.some(id=>typeof id!=='string'||!/^[0-9a-f]{64}$/.test(id)))throw Error('memory_backup_manifest_invalid');
    const pieces=ids.map(id=>{const value=readFileSync(this.object(id));if(hash(value)!==id)throw Error('memory_backup_object_corrupt');return value;});
    const bytes=pieces.length===1?pieces[0]!:Buffer.concat(pieces);
    if(bytes.length!==f.bytes||hash(bytes)!==f.sha256)throw Error('memory_backup_object_corrupt');
    return bytes;
  }
  snapshotFiles(){return readdirIfPresent(join(this.folder,'snapshots')).filter(n=>/^[\w-]+\.json$/.test(n));}
  list(){const folder=join(this.folder,'snapshots');return this.snapshotFiles().sort().reverse().map(n=>{
    const m=readJson<Manifest>(join(folder,n),null as any);return {id:m.id,reason:m.reason,scope:m.version===3?'transfer':'memory',at:m.completedAt,files:m.files.length,bytes:m.files.reduce((n,f)=>n+f.bytes,0)};
  });}
  poll(now=Date.now()){
    if(now<this.#nextCheck||this.#running)return;this.#nextCheck=now+300_000;
    void this.capture('automatic',true).catch(()=>{});
  }
  async idle(){await this.#running;}
  capture(reason='manual',onlyChanged=false,transfer=['manual','owner-manual','migration'].includes(reason)):Promise<Manifest|undefined>{
    if(this.#running&&transfer)return this.#running.catch(()=>undefined).then(()=>this.capture(reason,onlyChanged,transfer));
    return this.#running??=this.#capture(reason,onlyChanged,transfer).finally(()=>{this.#running=undefined;});
  }
  async #capture(reason:string,onlyChanged:boolean,transfer:boolean){
    mkdirSync(this.folder,{recursive:true});
    const lease=await acquireProcessLock(join(this.folder,'capture.lock'));if(!lease)throw Error('memory_backup_busy');
    const temporary:string[]=[];
    try{
      const startedAt=new Date().toISOString(),id=startedAt.replace(/[:.]/g,'-')+'-'+randomUUID().slice(0,8),captured=new Map<string,Asset>(),markers=new Map<string,string>();
      let checkpoint=transfer?transferCheckpoint(this.root):undefined;
      const dbFiles=transfer?[...databases,...transferDatabases]:databases;
      const dbSidecars=new Set(dbFiles.flatMap(db=>[db+'-shm',db+'-wal',db+'-journal']));
      const enumerate=()=>{
        const personas=existsSync(join(this.root,'assets'))?readdirSync(join(this.root,'assets')).filter(n=>/^benyu-persona.*\.md$/.test(n)).map(n=>'assets/'+n):[];
        const conversations=readdirIfPresent(join(this.root,sessions)).filter(n=>sessionFile.test(n)).map(n=>sessions+'/'+n);
        const peerFolder=join(this.root,'private/codex-channel');
        const peers=transfer&&existsSync(peerFolder)?readdirSync(peerFolder).filter(n=>/^ask-[a-f0-9]{32}\.json$/.test(n)).map(n=>'private/codex-channel/'+n):[];
        return [...new Set([...dbFiles,...files,...personas,...conversations,...trees.flatMap(tree=>walk(this.root,tree,transfer)),
          ...(transfer?[...transferFiles,...peers,...transferTrees.flatMap(tree=>walk(this.root,tree,true)).filter(p=>!dbSidecars.has(p))]:[])])].sort();
      };
      const stamp=(path:string)=>{
        const paths=dbFiles.includes(path)?[path,path+'-wal']:[path];
        return paths.map(p=>{const s=statSync(join(this.root,p),{bigint:true,throwIfNoEntry:false});return s?[s.ino,s.size,s.mtimeNs].join(':'):'-';}).join(',');
      };
      // Exclude model diagnostics, browser cookies, API keys, executables and media
      // production assets. Images referenced by memories live in the personal space.
      let paths=enumerate();
      let yieldAt=performance.now()+25;
      for(let pass=0;;pass++){
        for(const path of paths){
          if(performance.now()>=yieldAt){
            await new Promise<void>(resume=>setImmediate(resume));
            yieldAt=performance.now()+25;
          }
          if(transfer){
            const marker=stamp(path);if(markers.get(path)===marker)continue;
            markers.set(path,marker);
          }
          const source=join(this.root,path);if(!existsSync(source)){captured.delete(path);continue;}
          if(lstatSync(source).isSymbolicLink()||!contained(realpathSync(this.root),realpathSync(source)))throw Error('memory_backup_path_invalid');
          let bytes:Buffer,tables:Record<string,number>|undefined;
          if(dbFiles.includes(path)){
            const temp=join(this.folder,randomUUID()+'.sqlite.tmp');temporary.push(temp,temp+'-wal',temp+'-shm',temp+'-journal');
            const db=new DatabaseSync(toNamespacedPath(source),{readOnly:true});try{await backup(db,toNamespacedPath(temp));}finally{db.close();}
            tables=inspectDatabase(temp);bytes=readFileSync(temp);
          }else bytes=readFileSync(source);
          // A work product may be an intentionally malformed JSON example or
          // binary fixture; only validate the application's structured records.
          if(path.endsWith('.json')&&!/^private\/(?:character\/workspace|dsh-work\/(?:workspace|home\/attachments|companion-dialog\/submissions\/[^/]+\/files)|transfer-history)\//.test(path))JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/,''));
          const sha256=hash(bytes),asset:Asset={path,sha256,bytes:bytes.length,...(tables?{tables}:{})};
          // Session transcripts and journals grow by appending. Store only new
          // blocks while continuing to reuse whole objects from older snapshots.
          const structured=/\.jsonl?$/i.test(path);
          if(bytes.length>blockSize&&(tables||structured&&!existsSync(this.object(sha256)))){
            asset.chunks=[];
            for(let i=0;i<bytes.length;i+=blockSize){
              const piece=bytes.subarray(i,i+blockSize),key=hash(piece);
              this.put(piece,key,temporary);asset.chunks.push(key);
            }
          }else this.put(bytes,sha256,temporary);
          captured.set(path,asset);
        }
        if(!transfer)break;
        const next=transferCheckpoint(this.root);if(next===checkpoint)break;
        if(pass>=2)throw Error('memory_migration_source_changed');
        // A new reply can settle while large, immutable work artifacts are being
        // copied. Refresh the inventory and recapture only new/changed files.
        // The next boundary still checks the full set of write authorities.
        checkpoint=next;paths=enumerate();
      }
      const assets=paths.flatMap(p=>captured.has(p)?[captured.get(p)!]:[]),missing=paths.filter(p=>!captured.has(p));
      if(!assets.some(f=>f.path===databases[0]))throw Error('memory_backup_source_missing');
      const fingerprint=hash(JSON.stringify(assets.map(f=>[f.path,f.sha256]))),prior=this.status();
      if(onlyChanged&&prior.fingerprint===fingerprint){saveJson(join(this.folder,'status.json'),{...prior,lastCheckedAt:new Date().toISOString(),lastError:null});return;}
      const manifest:Manifest={version:transfer?3:2,id,reason,startedAt,completedAt:new Date().toISOString(),files:assets,missing,fingerprint};
      saveJson(join(this.folder,'snapshots',id+'.json'),manifest);
      saveJson(join(this.folder,'status.json'),{...prior,lastSnapshot:id,lastBackupAt:manifest.completedAt,fingerprint,files:assets.length,lastError:null,...(transfer?{lastTransferSnapshot:id,lastTransferAt:manifest.completedAt}:{})});
      return manifest;
    }catch(e){saveJson(join(this.folder,'status.json'),{...this.status(),lastError:e instanceof Error?e.message:'memory_backup_failed',failedAt:new Date().toISOString()});throw e;}
    finally{for(const file of temporary)if(existsSync(file))unlinkSync(file);lease.release();}
  }
  verify(id:string){
    if(!/^[\w-]+$/.test(id))throw Error('memory_backup_id_invalid');
    const m=readJson<Manifest>(join(this.folder,'snapshots',id+'.json'),null as any);
    if(!m||![1,2,3].includes(m.version)||m.id!==id||!Array.isArray(m.files)||!m.files.length)throw Error('memory_backup_manifest_invalid');
    const seen=new Set<string>();
    for(const f of m.files){
      if(typeof f.path!=='string'||isAbsolute(f.path)||/[\\<>:"|?*\x00-\x1f]/.test(f.path)||f.path.split('/').some(p=>!p||/[. ]$/.test(p)||/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(p))||!contained(this.root,resolve(this.root,f.path))||seen.has(f.path.toLowerCase())||!/^([a-f0-9]{64})$/.test(f.sha256))throw Error('memory_backup_manifest_invalid');
      seen.add(f.path.toLowerCase());
      const bytes=this.bytes(f);
      if(f.tables){
        // SQLite may create WAL sidecars even on a read-only open. Inspect
        // an owned scratch file rather than a reusable historical object.
        const temp=join(this.folder,randomUUID()+'.verify.tmp');
        try{writeFileSync(temp,bytes,{flag:'wx',mode:0o600});if(JSON.stringify(inspectDatabase(temp))!==JSON.stringify(f.tables))throw Error('memory_backup_database_mismatch');}
        finally{for(const suffix of ['','-shm','-wal','-journal'])if(existsSync(temp+suffix))unlinkSync(temp+suffix);}
      }
    }
    if(hash(JSON.stringify(m.files.map(f=>[f.path,f.sha256])))!==m.fingerprint)throw Error('memory_backup_manifest_invalid');
    return m;
  }
  restore(id:string,destination:string,mode:'archive'|'migration'='archive'){
    const target=resolve(destination),m=this.verify(id);
    if(mode==='migration'){
      if(m.version!==3)throw Error('memory_migration_requires_full_snapshot');
      const fixed=new Set([...databases,...files,...transferFiles,...transferDatabases]);
      if(!m.files.some(f=>f.path===databases[0])||m.files.some(f=>f.path.split('/').some(p=>transientOrCredential.test(p))||!(
        fixed.has(f.path)||[...trees,...transferTrees].some(dir=>f.path.startsWith(dir+'/'))||
        /^assets\/benyu-persona[^/]*\.md$/.test(f.path)||(f.path.startsWith(sessions+'/')&&sessionFile.test(f.path.slice(sessions.length+1)))||/^private\/codex-channel\/ask-[a-f0-9]{32}\.json$/.test(f.path)
      )))throw Error('memory_migration_path_invalid');
    }
    // Publish the fully verified export in one rename. No app is started.
    // A failed copy leaves no half-restored profile for another process to use.
    if(existsSync(target)||target===this.root||contained(target,this.root)||target===this.folder||contained(this.folder,target))throw Error('memory_restore_target_exists');
    mkdirSync(dirname(target),{recursive:true});
    const staging=join(dirname(target),'.fish-restore-'+randomUUID());
    mkdirSync(staging,{mode:0o700});
    try{
      for(const f of m.files){
        const file=resolve(staging,f.path);
        if(!contained(staging,file))throw Error('memory_backup_path_invalid');
        mkdirSync(dirname(file),{recursive:true});writeFileSync(file,this.bytes(f),{flag:'wx',mode:0o600});
        if(hash(readFileSync(file))!==f.sha256)throw Error('memory_restore_verify_failed');
      }
      if(mode==='migration'){
        const transfer=prepareTransferProfile(staging,target,id);
        writeFileSync(join(staging,'恢复说明.txt'),'这是换机资料，历史工作和账号投递已停在原回执上。原始状态文件：'+transfer.heldDirectory+'。请保留旧设备的备份，在新设备设置自己的账号和密钥。\n来源快照：'+id+'\n','utf8');
      }else{
        saveJson(join(staging,'private','restored-archive.json'),{id,scope:m.version===3?'transfer':'memory',at:m.completedAt});
        writeFileSync(join(staging,'恢复说明.txt'),'这是已校验的离线资料档，可以查看原始文件。后台会拒绝把它作为运行资料目录。\n需要在新电脑使用时，请使用 migrate 将完整快照恢复到新安装的空资料目录。\n来源快照：'+id+'\n','utf8');
      }
      renameSync(staging,target);
    }finally{if(existsSync(staging))rmSync(staging,{recursive:true,force:true});}
    return {id,destination:target,files:m.files.length,verified:true,activated:false,mode,scope:m.version===3?'transfer':'memory'};
  }
}
