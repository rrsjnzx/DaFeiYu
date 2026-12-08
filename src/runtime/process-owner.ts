import {execFile,spawn} from 'node:child_process';
import {promisify} from 'node:util';
import {openSync,closeSync,writeFileSync,unlinkSync,mkdirSync,realpathSync,existsSync,statSync} from 'node:fs';
import {basename,dirname,join} from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {createServer} from 'node:net';
import {setTimeout as delay} from 'node:timers/promises';
import {readJson,saveJson} from '../chat/state.ts';

export type ProcessIdentity={pid:number;createdAt:string;executable:string;command:string};
export async function processIdentities(pids:number[]):Promise<ProcessIdentity[]>{
  const ids=[...new Set(pids.filter(n=>Number.isSafeInteger(n)&&n>0))];if(!ids.length)return [];
  if(process.platform!=='win32')return ids.flatMap(pid=>{try{process.kill(pid,0);return [{pid,createdAt:'',executable:process.execPath,command:''}];}catch{return [];}});
  const script=`$ErrorActionPreference='Stop'; [Console]::OutputEncoding=New-Object System.Text.UTF8Encoding($false); @(Get-CimInstance Win32_Process -Filter '${ids.map(n=>'ProcessId='+n).join(' OR ')}' | ForEach-Object { @{pid=[int]$_.ProcessId;createdAt=$_.CreationDate.ToUniversalTime().ToString('o');executable=$_.ExecutablePath;command=$_.CommandLine} }) | ConvertTo-Json -Compress`;
  const {stdout}=await promisify(execFile)('powershell.exe',['-NoProfile','-NonInteractive','-WindowStyle','Hidden','-Command',script],{windowsHide:true,timeout:10000});
  const rows=JSON.parse(stdout.trim()||'[]');return Array.isArray(rows)?rows:[rows];
}
export function matchesProcess(actual:ProcessIdentity|undefined,executable:string,argument:string,createdAt?:string){
  const normalize=(s:string)=>s.replaceAll('\\','/').toLowerCase();
  return !!actual&&normalize(actual.executable??'')===normalize(executable)&&normalize(actual.command??'').includes(normalize(argument))&&(!createdAt||actual.createdAt===createdAt);
}
export function findOwnedProcess(processes:ProcessIdentity[],owners:{pid?:number;createdAt?:string}[],executable:string,argument:string,allowOtherNode=false){
  for(const owner of owners){
    const p=processes.find(p=>p.pid===owner.pid);if(!p)continue;
    if(matchesProcess(p,executable,argument,owner.createdAt))return p;
    if(allowOtherNode&&/node\.exe$/i.test(p.executable)&&(!owner.createdAt||p.createdAt===owner.createdAt)&&p.command.replaceAll('\\','/').toLowerCase().includes(argument.replaceAll('\\','/').toLowerCase()))return p;
  }
}
export function reloadRequest(file:string,pid=process.pid,now=Date.now()){
  const request=readJson<{id:string;pid:number;expiresAt:number}|null>(file,null);
  return request&&typeof request.id==='string'&&request.pid===pid&&Number.isFinite(request.expiresAt)&&request.expiresAt>now?request:null;
}
export function consumeReload(file:string,id:string){
  if(readJson<{id?:string}>(file,{}).id===id)unlinkSync(file);
}
type ProcessRecord={pid?:number;instanceId?:string;createdAt?:string};
export function readProcessRecord(file:string):ProcessRecord{
  try{
    const row=readJson<ProcessRecord|null>(file,null);
    return row?.pid&&Number.isSafeInteger(row.pid)&&row.pid>0?row:{};
  }
  catch(error){if(error instanceof SyntaxError||(error as NodeJS.ErrnoException).code==='ENOENT')return {};throw error;}
}

// The kernel releases this local pipe on process death, even between creating
// the legacy PID file and publishing its first complete record.
export async function tryProcessGate(file:string){
  if(process.platform!=='win32'&&process.platform!=='linux')return {release(){}};
  mkdirSync(dirname(file),{recursive:true});
  const path=join(realpathSync.native(dirname(file)),basename(file));
  const name='dafeiyu-'+createHash('sha256').update(process.platform==='win32'?path.toLowerCase():path).digest('hex');
  const address=process.platform==='win32'?'\\\\.\\pipe\\'+name:'\0'+name;
  const server=createServer(socket=>socket.destroy());
  try{await new Promise<void>((ok,fail)=>server.once('error',fail).listen(address,ok));}
  catch(error){if((error as NodeJS.ErrnoException).code==='EADDRINUSE')return null;throw error;}
  server.unref();
  return {release(){server.close();}};
}

export async function acquireServiceLock(file:string){
  const gate=await tryProcessGate(file);
  if(!gate)return null;
  let keep=false;
  try{
    if(existsSync(file)&&!readProcessRecord(file).pid){
      // Older releases could leave an empty or half-written record. Give a
      // legacy starter time to finish and retain any still-live service.
      await delay(750);
      if(!readProcessRecord(file).pid){
        for(const name of ['service.json','status.json']){
          const record=join(dirname(file),name),{pid,createdAt}=readProcessRecord(record);
          if(pid){
            try{process.kill(pid,0);}catch(error){if((error as NodeJS.ErrnoException).code==='ESRCH')continue;return null;}
            if(process.platform!=='win32')return null;
            const [owner]=await processIdentities([pid]);
            if(!owner)continue;
            if(!owner.command||!owner.executable||!Number.isFinite(Date.parse(owner.createdAt)))return null;
            const entry=join(basename(dirname(process.argv[1])),basename(process.argv[1]));
            if(matchesProcess(owner,owner.executable,entry,createdAt)&&Date.parse(owner.createdAt)<=statSync(record).mtimeMs+1)return null;
          }
        }
        try{unlinkSync(file);}catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;}
      }
    }
    const lease=await acquireProcessLock(file);
    if(!lease)return null;
    keep=true;
    return {instanceId:lease.instanceId,release(){try{lease.release();}finally{gate.release();}}};
  }finally{if(!keep)gate.release();}
}
// Exclusive file creation serializes competing starters. A live, unidentified
// process is never killed or treated as a stale owner.
export async function acquireProcessLock(file:string){
  mkdirSync(dirname(file),{recursive:true});
  for(let attempt=0;attempt<2;attempt++){
    const instanceId=randomUUID();let fd:number;
    try{fd=openSync(file,'wx');}catch(e){
      if((e as NodeJS.ErrnoException).code!=='EEXIST')throw e;
      const old=readJson<any>(file,null);if(!Number.isSafeInteger(old?.pid)||old.pid<1)return null;
      let actual:ProcessIdentity|undefined;
      try{actual=(await processIdentities([old.pid]))[0];}
      catch{
        // Restricted Windows sessions may deny CIM. A live or inaccessible PID
        // keeps its lease; never guess that it is stale or kill it.
        try{process.kill(old.pid,0);return null;}catch(e){if((e as NodeJS.ErrnoException).code!=='ESRCH')return null;}
      }
      if(actual&&(!old.createdAt||old.createdAt===actual.createdAt))return null;
      if(readJson<any>(file,{}).instanceId!==old.instanceId||readJson<any>(file,{}).pid!==old.pid)return null;
      try{unlinkSync(file);}catch{}continue;
    }
    // Write an owner immediately, before the asynchronous identity lookup.
    writeFileSync(fd,JSON.stringify({pid:process.pid,instanceId}));closeSync(fd);
    // The lease is already ours. Failure to query our optional birth time must
    // not strand it or prevent a local archive/startup in a restricted session.
    const identity=await processIdentities([process.pid]).then(rows=>rows[0]).catch(()=>undefined);
    saveJson(file,{pid:process.pid,instanceId,createdAt:identity?.createdAt});
    return {instanceId,release(){if(readJson<any>(file,{}).instanceId===instanceId)unlinkSync(file);}};
  }
  return null;
}
export function launch(executable:string,args:string[],cwd:string,log:string,env=process.env){
  mkdirSync(dirname(log),{recursive:true});const out=openSync(log,'a');
  // libuv puts non-detached Windows children in a kill-on-parent-exit job.
  // These services own persistent sessions and must survive their supervisor.
  // DETACHED_PROCESS + hidden startup + redirected stdio keeps them independent
  // without allocating a console; the resident adopts their recorded identity.
  try{const child=spawn(executable,args,{cwd,env,windowsHide:true,detached:true,stdio:['ignore',out,out]});child.on('error',()=>{});child.unref();return child.pid;}
  finally{closeSync(out);}
}
