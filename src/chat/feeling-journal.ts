import type {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
import {containsPrivateCredential} from '../connections/private-credentials.ts';
import {applyLasting,groundedBond,groundedIssues,initialLasting,linkedIssue,settleLasting,lastingAxes,feelingPosture,type LastingChange,type LastingEvent,type LastingFeelings,type Regulation} from './lasting-feelings.ts';
import type {Appraisal} from './affect.ts';
import {memoryRelevance} from './memory-retrieval.ts';

type Baseline={at:string;inherited:boolean;state:LastingFeelings};
type Source={id:string;kind:'owner'|'assistant'|'tool';text:string;touch?:unknown;archiveRef?:{id:string};memory?:{sourceIds:string[]}[]};
type Receipt={version?:2;proposal:LastingEvent;changes:LastingChange[];dependencies:string[]};
const ownerValues=(state:LastingFeelings)=>{const {trust,affection}=lastingAxes(state);return {trust,affection};};
const iso=(ms:number)=>new Date(ms).toISOString();
const effectiveReceipts=' FROM lasting_events j LEFT JOIN lasting_corrections c ON c.id=j.id ';
const comparable=(s:string)=>s.normalize('NFKC').replace(/[\p{P}\p{Z}\s]/gu,'').toLowerCase();

// Old receipts already contain the numerical effect that was earned under
// their original rules. Project both old warmth components exactly once.
function legacyChanges(state:LastingFeelings,changes:LastingChange[]){
  const warmth=changes.filter(c=>c.kind==='closeness'||c.kind==='affection');
  const others=changes.filter(c=>c.kind!=='closeness'&&c.kind!=='affection').map(c=>c.kind==='trust'
    ?{...c,before:state.owner.trust,after:Math.max(0,Math.min(1,state.owner.trust+c.after-c.before))}:c);
  if(!warmth.length)return others;
  const before=ownerValues(state).affection;
  const after=Math.max(0,Math.min(1,before+warmth.reduce((sum,c)=>sum+(c.after-c.before)/2,0)));
  return [...others,
    ...(Math.abs(after-before)>1e-10?[{...warmth[0],kind:'affection' as const,before,after,change:after>before?'increases' as const:'decreases' as const}]:[])];
}
function replayLegacy(state:LastingFeelings,id:string,at:number,changes:LastingChange[]){
  const next=settleLasting(state,at);
  for(const c of changes){
    if(c.kind==='trust'||c.kind==='affection'){
      next.owner[c.kind]=Math.max(0,Math.min(1,next.owner[c.kind]+(c.after-c.before)));
      next.owner.latest=id;next.owner.at=at;
    }else if(c.id&&c.kind!=='closeness'){
      const b=next.burdens.find(b=>b.id===c.id);
      const fields={level:c.after,at,updatedAt:at,latest:id,open:c.change!=='resolved'};
      if(b)Object.assign(b,fields);
      else if(c.change==='arises')next.burdens.push({id:c.id,kind:c.kind,subject:c.subject??'',origin:id,...fields});
    }
  }
  return next;
}

// All writes share the enclosing memory transaction. The upgrade checkpoint is
// a measured starting value; only later source receipts can supply a timeline.
export class FeelingJournal {
  private db:DatabaseSync;
  constructor(db:DatabaseSync){
    this.db=db;
    db.exec('CREATE TABLE IF NOT EXISTS lasting_events(id TEXT PRIMARY KEY, at INTEGER NOT NULL, body TEXT NOT NULL)');
    db.exec('CREATE TABLE IF NOT EXISTS lasting_corrections(id TEXT PRIMARY KEY, fingerprint TEXT NOT NULL, body TEXT NOT NULL)');
    db.prepare("INSERT OR IGNORE INTO meta SELECT 'lasting.baseline.v1',json_object('at',?,'inherited',json('true'),'state',json(body)) FROM meta WHERE id='lasting.v1'").run(iso(Date.now()));
  }
  private read<T>(key:string):T|undefined{
    const row=this.db.prepare('SELECT body FROM meta WHERE id=?').get(key);
    return row?JSON.parse(String(row.body)):undefined;
  }
  private save(key:string,value:unknown){this.db.prepare('INSERT OR REPLACE INTO meta VALUES (?,?)').run(key,JSON.stringify(value));}
  // Operator-reviewed, profile-specific erratum. A missing quote alone never
  // triggers it. The original receipt and source stay intact for inspection.
  correctGrievanceLink(id:string,issueId:string,fingerprint:string){
    const row=this.db.prepare('SELECT j.body,e.body AS event FROM lasting_events j JOIN events e ON e.id=j.id AND e.redacted=0 WHERE j.id=?').get(id);
    if(!row)throw Error('lasting_correction_source_missing');
    const verified=createHash('sha256').update(JSON.stringify([id,issueId,row.body,row.event])).digest('hex');
    if(verified!==fingerprint)throw Error('lasting_correction_source_changed');
    const old=this.db.prepare('SELECT fingerprint,body FROM lasting_corrections WHERE id=?').get(id);
    const reviewed:string[]=old?JSON.parse(String(old.fingerprint)):[];
    if(reviewed.includes(verified))return false;
    const raw=JSON.parse(String(old?.body??row.body)) as Receipt;
    const remove=(f:{kind:string;source?:string;id?:string;change:string})=>f.kind==='grievance'&&f.change==='grows'&&(f.source??f.id)===issueId;
    if(raw.version!==2||raw.proposal.feelings?.filter(remove).length!==1||raw.changes.filter(remove).length!==1)throw Error('lasting_correction_not_an_increase');
    this.db.prepare('INSERT OR REPLACE INTO lasting_corrections VALUES (?,?,?)').run(id,JSON.stringify([...reviewed,verified]),JSON.stringify({...raw,
      proposal:{...raw.proposal,feelings:raw.proposal.feelings.filter(f=>!remove(f))},changes:raw.changes.filter(c=>!remove(c))}));
    let replay=this.read<Baseline>('lasting.baseline.v1')?.state??initialLasting();
    for(const record of this.db.prepare('SELECT j.id,j.at,coalesce(c.body,j.body) AS body'+effectiveReceipts+'ORDER BY j.rowid').iterate()){
      const r=JSON.parse(String(record.body)) as Receipt,at=Number(record.at);
      replay=r.version===2?applyLasting(replay,String(record.id),at,r.proposal).next:replayLegacy(replay,String(record.id),at,legacyChanges(replay,r.changes));
    }
    const state=this.read<LastingFeelings>('lasting.v1'),original=state?.burdens.find(b=>b.id===issueId);
    if(state&&original){
      const amended=settleLasting(replay,original.at).burdens.find(b=>b.id===issueId);
      state.burdens=state.burdens.flatMap(b=>b.id===issueId?amended??[]:b);
      this.save('lasting.v1',state);
    }
    this.changed();return true;
  }
  current(now:number){return settleLasting(this.read<LastingFeelings>('lasting.v1')??initialLasting(),now);}
  stamp(now:number){
    const state=this.current(now);
    return JSON.stringify([this.read<number>('lasting.revision')??0,Object.values(lastingAxes(state)).map(v=>Math.round(v*100)),
      state.burdens.map(b=>[b.open,Math.round(b.level*100)])]);
  }
  changed(sourceId?:string){
    if(sourceId&&!this.db.prepare('SELECT 1 FROM lasting_events WHERE id=?').get(sourceId))return;
    this.db.exec("INSERT INTO meta VALUES ('lasting.revision','1') ON CONFLICT(id) DO UPDATE SET body=CAST(meta.body AS INTEGER)+1");
  }
  context(now:number,query=''){
    const state=this.current(now);
    const sources=this.db.prepare(`SELECT j.id,j.at,json_extract(j.body,'$.proposal.bond.basis') AS basis
      FROM lasting_events j JOIN events e ON e.id=j.id AND e.redacted=0 LEFT JOIN work_events w ON w.id=j.id
      WHERE w.id IS NULL AND json_type(j.body,'$.proposal.bond.basis')='object' ORDER BY j.rowid DESC LIMIT 6`).all()
      .map(row=>{const b=JSON.parse(String(row.basis));return {id:String(row.id),at:iso(Number(row.at)),episode:b.episode,quote:b.quote};});
    const open=state.burdens.filter(b=>b.open&&b.kind==='grievance');
    const ranked=open.map(item=>({item,score:memoryRelevance(query,item.subject)}))
      .sort((a,b)=>b.score-a.score||(b.item.updatedAt??b.item.at)-(a.item.updatedAt??a.item.at));
    const relevant=new Set(ranked.filter(x=>x.score>0).slice(0,3).map(x=>x.item.id));
    const burdens=state.burdens.filter(b=>b.kind!=='grievance'||relevant.has(b.id));
    // Short titles let the narrator recognize paraphrases; details are for a
    // matching topic. The journal itself retains the full record either way.
    const otherIncidents=query.trim()?ranked.filter(x=>!relevant.has(x.item.id)).slice(0,6).map(({item})=>({id:item.id,subject:item.subject})):[];
    return {...state,burdens,otherIncidents,axes:lastingAxes(state),posture:feelingPosture(state),sources};
  }
  record(source:Source,event:Appraisal|null,now:number,regulation?:Regulation){
    if(this.db.prepare('SELECT 1 FROM lasting_events WHERE id=?').get(source.id))return;
    const {weight,turn,cause,bond}=event??{weight:1,turn:false,cause:'在自己选的爱好上有了实际进展，歇过一会儿。',bond:undefined};
    // A tick, an expression, and a character reflecting on her own reaction
    // cannot supply another external cause. Enjoyment has its own receipt.
    const external=source.kind==='owner'||source.kind==='tool'&&/^(work-state-|activity-explore-|model-reserve-)/.test(source.id);
    let feelings=event&&external&&!regulation?groundedIssues(event.feelings??(event.pressure?[{...event.pressure,kind:'pressure'}]:[]),source.text):[];
    feelings=feelings.filter(i=>{
      if(i.kind!=='pressure'||i.change!=='grows'||!i.source||!i.quote)return true;
      const previous=this.db.prepare(`SELECT json_extract(f.value,'$.quote') AS quote FROM lasting_events j,json_each(j.body,'$.proposal.feelings') f
        WHERE json_extract(f.value,'$.kind')='pressure' AND (json_extract(f.value,'$.source')=? OR json_extract(f.value,'$.createdId')=?)`).iterate(i.source,i.source);
      const quote=comparable(i.quote);
      for(const old of previous)if(old.quote&&comparable(String(old.quote))===quote)return false;
      return true;
    });
    let ownerBond=source.kind==='owner'&&!source.touch&&['acted','admitted','verified'].includes(bond?.basis?.evidence??'')?groundedBond(bond,source.text):undefined;
    if(ownerBond?.basis){
      const basis=ownerBond.basis,quote=comparable(basis.quote),episode=basis.episode&&comparable(basis.episode);
      const duplicate=this.db.prepare("SELECT json_extract(body,'$.proposal.bond.basis') AS basis FROM lasting_events WHERE json_type(body,'$.proposal.bond.basis')='object'").iterate();
      for(const row of duplicate){
        const old=JSON.parse(String(row.basis));
        if(episode&&old.episode&&episode===comparable(old.episode)||quote.length>=12&&quote===comparable(old.quote)){ownerBond=undefined;break;}
      }
    }
    if(!weight||!feelings.length&&!ownerBond&&!regulation||containsPrivateCredential(source.text)||containsPrivateCredential(JSON.stringify([cause,feelings,ownerBond])))return;
    const current=this.current(now);
    // Partial repair relieves a fraction of the outstanding hurt. Store the
    // effective weight in the receipt so existing journal replays stay exact.
    feelings=feelings.map(issue=>{
      if(issue.kind!=='grievance'||issue.change!=='eases')return issue;
      const incident=linkedIssue(current,issue);
      return incident?{...issue,strength:issue.strength*incident.level}:issue;
    });
    const proposal={weight,turn,cause,feelings,bond:ownerBond,regulation};
    const {next,changes,accepted}=applyLasting(current,source.id,now,proposal);
    if(!changes.length)return;
    if(!this.read<Baseline>('lasting.baseline.v1')){
      const old=this.read<LastingFeelings>('lasting.v1');
      this.save('lasting.baseline.v1',{at:iso(now),inherited:!!old,state:old??initialLasting()} satisfies Baseline);
    }
    const dependencies=[...new Set([...(source.archiveRef?[source.archiveRef.id]:[]),...(regulation?[regulation.interestId]:[]),...(source.memory??[]).flatMap(op=>op.sourceIds),...(source.id.startsWith('reply-')?[source.id.slice(6)]:[])])];
    const receipt:Receipt={version:2,proposal:accepted,changes,dependencies};
    this.db.prepare('INSERT INTO lasting_events VALUES (?,?,?)').run(source.id,now,JSON.stringify(receipt));
    this.save('lasting.v1',next);
    this.changed();
  }
  view(now:number,excerpt:(id:string)=>string|null){
    const base=this.read<Baseline>('lasting.baseline.v1');
    const current=this.current(now);
    let legacy=base?.state??initialLasting();
    const history=this.db.prepare(`SELECT j.id,j.at,coalesce(k.body,j.body) AS body,k.id AS corrected,json_extract(e.body,'$.kind') AS kind,coalesce(c.channel,'legacy') AS channel
      FROM lasting_events j JOIN events e ON e.id=j.id AND e.redacted=0 LEFT JOIN event_channels c ON c.id=e.id LEFT JOIN lasting_corrections k ON k.id=j.id
      ORDER BY j.rowid`).all().map(row=>{
      const id=String(row.id),receipt=JSON.parse(String(row.body)) as Receipt;
      const changes=receipt.version===2?receipt.changes:legacyChanges(legacy,receipt.changes);
      if(receipt.version!==2)legacy=replayLegacy(legacy,id,Number(row.at),changes);
      const kind=String(row.kind),text=excerpt(id)??(kind==='tool'?receipt.proposal.regulation?.quote??null:null);
      // Work instructions can be externalized after an appraisal. A verbatim
      // supporting quote follows the same visibility as the original message.
      const visible=kind==='owner'&&text===null?changes.map(c=>({...c,reason:'来源保存在独立工作记录。'})):changes;
      return {sourceId:id,at:iso(Number(row.at)),source:{kind,channel:String(row.channel),excerpt:text},changes:visible,...(row.corrected?{corrected:true}:{})};
    }).reverse();
    return {baseline:{at:base?.at??null,inherited:base?.inherited??false,owner:ownerValues(base?.state??initialLasting())},
      owner:ownerValues(current),items:current.burdens.map(b=>({id:b.id,kind:b.kind??'pressure',subject:b.subject,level:b.level,open:b.open,at:iso(b.updatedAt??b.at)})),history};
  }
  forget(ids:string[]){
    const base=this.read<Baseline>('lasting.baseline.v1');
    if(!base)return;
    const original=JSON.stringify(base.state);
    const removed=new Set(ids);
    base.state.burdens=base.state.burdens.filter(b=>!removed.has(b.id)&&!removed.has(b.latest));
    if(base.state.owner.latest&&removed.has(base.state.owner.latest))delete base.state.owner.latest;
    let changed=original!==JSON.stringify(base.state);
    if(changed)this.save('lasting.baseline.v1',base);
    let state=base.state;
    for(const row of this.db.prepare('SELECT j.id,j.at,j.body AS original,coalesce(c.body,j.body) AS body,c.id AS corrected'+effectiveReceipts+'ORDER BY j.rowid').all()){
      const id=String(row.id),receipt=JSON.parse(String(row.body)) as Receipt;
      if(row.corrected){
        const originalReceipt=JSON.parse(String(row.original)) as Receipt;
        if(originalReceipt.proposal.feelings?.some(issue=>issue.source&&removed.has(issue.source))){
          // Explicit forgetting applies to the superseded reference as well.
          this.db.prepare('UPDATE lasting_events SET body=? WHERE id=?').run(String(row.body),id);
          this.db.prepare('DELETE FROM lasting_corrections WHERE id=?').run(id);
          row.corrected=null;changed=true;
        }
      }
      const refersToRemoved=receipt.proposal.feelings?.some(issue=>issue.source&&removed.has(issue.source));
      if(!removed.has(id)&&!refersToRemoved&&!receipt.dependencies.some(d=>removed.has(d))){
        if(receipt.version!==2){
          state=replayLegacy(state,id,Number(row.at),legacyChanges(state,receipt.changes));
          continue;
        }
        const {next,changes,accepted}=applyLasting(state,id,Number(row.at),receipt.proposal);
        if(changes.length){
          state=next;
          if(changed)this.db.prepare('UPDATE '+(row.corrected?'lasting_corrections':'lasting_events')+' SET body=? WHERE id=?').run(JSON.stringify({...receipt,proposal:accepted,changes}),id);
          continue;
        }
        if(row.corrected&&!receipt.changes.length)continue;
      }
      removed.add(id);
      changed=true;
      for(const change of receipt.changes)if(change.change==='arises'&&change.id)removed.add(change.id);
      if(row.corrected)this.db.prepare('DELETE FROM lasting_corrections WHERE id=?').run(id);
      this.db.prepare('DELETE FROM lasting_events WHERE id=?').run(id);
    }
    if(changed){this.save('lasting.v1',state);this.changed();}
  }
}
