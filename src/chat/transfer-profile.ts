import {copyFileSync,existsSync,mkdirSync,readdirSync,renameSync} from 'node:fs';
import {dirname,join,toNamespacedPath} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {readJson,saveJson} from './state.ts';

export const qqReceiptStores=['qq-protocol','qq-protocol/after-preview'];

// Called only inside an unpublished, verified copy. Preserve the original bytes
// of each changed ledger alongside the stopped queues for inspection. A device
// transfer cannot know whether the sender continued working after the snapshot.
export function prepareTransferProfile(staging:string,finalRoot:string,snapshotId:string) {
  const base=join(staging,'private'),relativeHeld='private/transfer-history/'+snapshotId,held=join(staging,relativeHeld);
  const names=(dir:string)=>existsSync(join(base,dir))?readdirSync(join(base,dir)):[];
  function preserve(path:string,move=false){
    const dest=join(held,path);mkdirSync(dirname(dest),{recursive:true});
    if(move)renameSync(join(base,path),dest);else copyFileSync(join(base,path),dest);
  }
  function revise(path:string,change:(data:any)=>void){
    const file=join(base,path);if(!existsSync(file))return;
    const data=readJson<any>(file,null),before=JSON.stringify(data);
    change(data);
    if(JSON.stringify(data)!==before){preserve(path);saveJson(file,data);}
  }
  const jobs=new Map<string,string>();
  revise('dsh-work/index.json',index=>{
    for(const j of index.jobs){
      jobs.set(j.id,j.finishedAt??j.at);
      if(j.workspace&&/^[a-f0-9-]{36}$/i.test(j.id))j.workspace=join(finalRoot,'private','dsh-work','workspace','jobs',j.id);
      if(['queued','running','waiting','interrupted'].includes(j.state)){
        j.state='paused';j.phase='已迁移，等待主人接续';delete j.recoveryPending;
        if(j.continuous)j.continuous.state='paused';
        for(const r of j.revisions??[])if(['queued','running','waiting'].includes(r.state))r.state='paused';
      }
      // No new handoff or notification may be generated for an old revision.
      // An explicit continuation clears this flag when it creates a revision.
      j.importedHistory=true;
      for(const n of [...(j.reportHistory??[]),...(j.report?[j.report]:[])])if(!n.observedAt)n.private=true;
    }
  });
  revise('dsh-work/agency.json',a=>{
    a.reviewed={...a.reviewed,...Object.fromEntries(jobs)};
    for(const e of a.external??[])a.reviewed[e.id]=e.finishedAt??e.at;
    for(const f of a.followups??[])if(f.state==='running'||f.state==='waiting'){f.state='blocked';f.error='transferred_pending_owner';}
    a.notices=(a.notices??[]).filter((n:any)=>n.observedAt);
  });
  revise('dsh-work/attention.json',a=>{delete a.pending;a.notices=(a.notices??[]).filter((n:any)=>n.observedAt);});
  for(const path of ['qq-tools/delegated-request.json','qq-tools/recheck-request.json'])revise(path,request=>{
    if(['queued','claimed','running'].includes(request.state))request.state='transfer-held';
  });
  for(const f of names('codex-channel'))if(/^ask-[a-f0-9]{32}\.json$/.test(f)){
    const path='codex-channel/'+f;
    if(readJson<any>(join(base,path),null)?.state!=='consumed')preserve(path,true);
  }
  for(const path of ['character/body/observed.json','character/spire/table.json','character/speech.json'])if(existsSync(join(base,path)))preserve(path,true);
  for(const f of names('character/body/commands'))if(f.endsWith('.json'))revise('character/body/commands/'+f,c=>{
    if(c.state==='queued'||c.state==='running'){c.state='interrupted';c.detail='previous_device_session';}
  });
  for(const f of names('dsh-work/companion-dialog/queued'))preserve('dsh-work/companion-dialog/queued/'+f,true);
  const resumedAt=Date.now();
  for(const store of qqReceiptStores){
    if(store.endsWith('/after-preview')&&!existsSync(join(base,store)))continue;
    for(const dir of ['task-links','work-links','followup-links'])for(const f of names(store+'/'+dir)){
      if(f.endsWith('.json'))revise(store+'/'+dir+'/'+f,row=>{if(row.state==='queued')row.state='transfer-held';});
    }
    for(const f of names(store+'/outbox-v2'))if(f.endsWith('.json'))revise(store+'/outbox-v2/'+f,row=>{
      if(row.state==='prepared'){row.state='cancelled';row.error='transferred_pending_owner';}
      if(row.state==='accepted'||row.state==='sending'){row.state='unknown';row.error='transferred_without_final_receipt';}
      if(row.state==='observed')row.settled=true;
      delete row.separateSticker;
    });
    revise(store+'/inbox.json',rows=>{for(const r of rows)if(['pending','claimed','awaiting_images'].includes(r.state))r.state='stale';});
    const cursor=store+'/inbox-cursor.json';
    if(existsSync(join(base,cursor)))preserve(cursor);
    saveJson(join(base,cursor),{since:resumedAt});
    if(store.endsWith('/after-preview'))saveJson(join(base,store,'transfer-start.json'),{since:resumedAt});
  }
  for(const id of names('qq-tools/jobs'))if(/^[a-f0-9-]{36}$/i.test(id)){
    // Old accepted reports and requests stay readable. Only fresh requests on
    // the destination are candidates for automatic startup/reconciliation.
    saveJson(join(base,'qq-tools/jobs',id,'transfer-held.json'),{held:true});
  }
  const character='character/memory.sqlite';
  const memory=new DatabaseSync(toNamespacedPath(join(base,character)));
  try{
    const pending=memory.prepare("SELECT body FROM wakes WHERE json_extract(body,'$.stage') IN ('claimed','generated','accepted','failed')").all();
    if(pending.length){
      preserve(character);memory.exec('BEGIN IMMEDIATE');
      const park=memory.prepare("UPDATE wakes SET body=json_set(body,'$.stage','unknown') WHERE id=?");
      const mark=memory.prepare("UPDATE entries SET body=json_set(body,'$.reminded',?) WHERE id=? AND json_extract(body,'$.revision')=? AND json_extract(body,'$.status')='pending'");
      for(const row of pending){const wake=JSON.parse(String(row.body));park.run(wake.id);for(const item of wake.items)mark.run(wake.id,item.id,item.revision);}
      memory.exec('COMMIT');
    }
  }finally{memory.close();}
  const approvals='connections/comment-permissions.sqlite';
  if(existsSync(join(base,approvals))){
    preserve(approvals);
    const db=new DatabaseSync(toNamespacedPath(join(base,approvals)));
    try{
      db.exec("UPDATE preference SET mode='approval'; UPDATE approvals SET body=json_set(body,'$.state','cancelled') WHERE json_extract(body,'$.state') IN ('pending','approved')");
    }finally{db.close();}
  }
  return {jobs:jobs.size,heldDirectory:relativeHeld};
}
