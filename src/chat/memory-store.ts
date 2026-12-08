import {initialAffect,settleAffect,lifeBaseline,fulfilmentWithCompany,appraise,feelingFrom,type Affect,type Appraisal} from './affect.ts';
import {issueLevel,lastingAxes,type Regulation} from './lasting-feelings.ts';
import {FeelingJournal} from './feeling-journal.ts';
import type {ModelReserve} from './model-availability.ts';
import {advanceExpression,baseFace,stickerForChange,validAxes,type Cue,type ExpressionState} from './expression.ts';
import {newRoom,readingBook,nextPastime,guidedVisit,settleRoom,travel,walkTo,roomPose,roomContext,relocate,bedtimeUntil,houseActivity,atDrawingDesk,firstSiteObservation,roomSleepClock,type RoomCallback,type RoomMilestone,type Room,type Destination,type Furniture,type Point,type HousePresence,type CabinetSearch,type SiteVisit} from '../character/room.ts';
import {careIssue,careTimes,type CareIntent} from './care-intent.ts';
import {ModelValidationError} from './model-validation.ts';
import {appointmentReceiptId,appointmentDeparture,nextDeparture} from '../character/appointment.ts';
import {homeSites} from '../character/home-sites.ts';
import type {SketchPass,SketchSheet,InkStroke} from '../character/sketch.ts';
import {newPet,settlePet,petView,petSite,petCare,careForPet,type PetState,type PetAction,type PetReceipt} from '../character/room-pet.ts';
import {describeSign,nearPetObservation,type PetKnowledge,type PetObservation,type PetPerceptionInput} from '../character/pet-observation.ts';
import type {ConversationChannel} from './conversation-channel.ts';
import {DatabaseSync} from 'node:sqlite';
import {containsPrivateCredential} from '../connections/private-credentials.ts';
import {temporalFacts,topicRecency,validDatedInstant} from './time-context.ts';
import {mkdirSync} from 'node:fs';
import {dirname,toNamespacedPath} from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {MODEL_CONTEXT_TOKENS,PREVIOUS_PERSONA_HASHES,PERSONA_TEXT,PERSONA_SHA,PERSONA_VERSION,tokenBound,validEmotion} from './persona.ts';
import {validMethod,methodText,methodScore,type MethodContent,type MethodProposal,type LearnedMethod} from './memory-methods.ts';
import type {ChatLine,Feeling} from './model.ts';
import {identityBindings,assertIdentityText,type IdentityBindings} from './identity.ts';
import {validatePerspective,type Perspective,type CurrentPerspective,type ContactWish} from './character-perspective.ts';
import {initialLife,advanceLife,desktopSleep,lifeContext,followupMotive,energyUseFor,settleEnergy,observedEnergy,observedActivity,type CharacterLife,type LifeActivity,type LifeJob,type EnergyUse} from './character-life.ts';
import {memoryStrength,memoryRelevance,recallTerms,archiveExcerpt,recallScore,strengthen,type RecallStrength} from './memory-retrieval.ts';

export type Zone='experience'|'important'|'ordinary';
type WindowSignal={actor:'owner'|'companion';at:string;meaning:string;place:string;activity:string};
type AppointmentTerms={destination:Destination|null;acceptance:string};
export type MemoryOp={zone:Zone;action:'remember'|'update'|'forget'|'complete'|'cancel';id?:string;text?:string;impact?:string;dueAt?:string|null;method?:MethodContent;care?:CareIntent;appointment?:AppointmentTerms;kind?:'interest';sourceIds:string[]};
export type Entry={id:string;zone:Zone;text:string;impact?:string;dueAt?:string|null;status?:'pending'|'completed'|'cancelled';sources:string[];revision:number;at:string;reminded?:string;kind?:'method'|'care'|'interest'|'appointment';care?:CareIntent;appointment?:AppointmentTerms;attendance?:'attended'|'missed';method?:MethodContent;jobId?:string;replaceId?:string|null};
export type PendingAppointment={id:string;revision:number;dueAt:string;destination:Destination|null;route:ConversationChannel;text:string};
export type DeferredGrowth={id:string;ownerIds:string[];targets:(string|null)[];versions:Record<string,number>;methodFeedback:boolean;attempt:number};
export type DesktopTouch={surface:'kaomoji'|'live2d'|'both';kind?:'rub'|'tap'|'hold'|'mixed';strokes:number;durationMs:number;at:string};
// A current entry carries its revision. An original utterance has an immutable ID.
export type ArchiveRef={id:string;revision?:number};
type ArchiveCursor={asOf:number;score:number;seq:number};
type Event={seq:number;id:string;kind:'owner'|'assistant'|'tool';text:string;at:string;feeling?:Feeling;memory?:MemoryOp[];images?:string[];touch?:DesktopTouch;archiveRef?:ArchiveRef};
type EventOrder=Pick<Event,'seq'|'at'>;
// These IDs are issued by the work and delivery ledgers. Message content is
// never used to decide its authorship, including when an owner quotes a report.
export function workNoticeReference(id:string){
  const match=/^(?:sent-)?(work|report|followup|codex|approval)-([a-f\d]{8}-[a-f\d-]{27})(?:-|$)/i.exec(id);
  if(!match)return;
  return '[工作记录 '+match[2]+'] '+({work:'已告知工作结果',report:'已告知工作结果',followup:'已说明后续安排',approval:'已向主人询问许可',codex:'已收到技术协作答复'}[match[1]!]??'已有回信');
}
const compareOwnerTime=(a:EventOrder,b:EventOrder)=>Math.floor(Date.parse(a.at)/1000)-Math.floor(Date.parse(b.at)/1000)||a.seq-b.seq;
type InterestReceipt={interestId?:string;revision?:number;receiptId:string;quote:string;visit?:string;fingerprint?:string;absorbed?:boolean};
export type DeliveryFact={inputId:string;delivery:string;replyDelivered?:false;at:string;error?:string;faultNotice?:string;processing?:'not_completed';noticeAvailableAt?:'local_conversation'|'qq_sender_readback'};
type Settings={reminders:boolean;compression:boolean;paused:boolean;quietStart:string|null;quietEnd:string|null};
type Meta={cycle:number;cycleTokens:number;writes:number;revision:number;focus:number;feeling:Feeling;perspective?:CurrentPerspective;ownerContact?:ContactWish&{sourceId:string;at:string};contactThrough?:number;lastOwnerAt:string|null;
  summary:string;summarySources:string[];summaryCursor:number;settings:Settings;maintenanceAfter:number;maintenanceFailedRevision?:number};
export type MemorySnapshot={cycle:number;focus:number;revision:number;feeling:Feeling;lastOwnerAt:string|null;ownerContact?:Meta['ownerContact'];text:string;methodIds?:string[];precedingInitiative?:string;
  sourceIds:string[];inputIds:string[];versions:Record<string,number>;history:ChatLine[];identity?:IdentityBindings};
export type CompressionPlan={mode:'history'|'experience'|'ordinary'|'methods'|'window';revision:number;cycle:number;cutoff:number;events:Event[];entries:Entry[];previousSummary:string;actualMemory?:Entry[];participants?:IdentityBindings};
export type CompressionOutput=Feeling&{summary:string;groups:{ids:string[];text:string;impact?:string;method?:MethodContent}[]};
export type Wake={id:string;items:{id:string;revision:number}[];stage:'claimed'|'generated'|'accepted'|'observed'|'unknown'|'cancelled'|'failed';createdAt:number;output?:Feeling&{reply:string};focus:number};
const digest=(s:string)=>createHash('sha256').update(s).digest('hex').slice(0,24);
const textOK=(s:unknown,max:number)=>typeof s==='string'&&s.trim().length>0&&s.length<=max&&!/[\x00-\x08\x0b-\x1f]/.test(s);
const parse=<T>(row:any):T=>JSON.parse(row.body);
// Arrival in local storage can follow the event by hours after QQ reconnects.
const newestEventFirst="julianday(json_extract(body,'$.at')) DESC,seq DESC";
function quietAt(s:Settings,now:number){
  if(s.paused||!s.reminders)return true;
  if(!s.quietStart||!s.quietEnd)return false;
  const time=new Date(now).toLocaleTimeString('sv-SE',{timeZone:'Asia/Shanghai',hour:'2-digit',minute:'2-digit'});
  return s.quietStart<s.quietEnd?time>=s.quietStart&&time<s.quietEnd:time>=s.quietStart||time<s.quietEnd;
}

// Only owner introductions and tool results can supply participant names.
// Keep identityBindings as the authority for quotations, authors and aliases.
const identityCandidate = `redacted=0 AND (json_extract(body,'$.kind')='tool' OR (
  json_extract(body,'$.kind')='owner' AND (
    instr(json_extract(body,'$.text'),'叫')>0 OR instr(json_extract(body,'$.text'),'称呼')>0 OR instr(json_extract(body,'$.text'),'名字')>0)))`;
export class PersonaMemory {
  // Local operator only, never exposed as a model tool. Explicit old hash is required.
  static upgradeFixedPersona(file:string,expectedSha:string){
    if(!/^[a-f0-9]{64}$/.test(expectedSha))throw Error('memory_persona_upgrade_expected_sha');
    const db=new DatabaseSync(file===':memory:'?file:toNamespacedPath(file));db.exec('PRAGMA busy_timeout=3000; BEGIN IMMEDIATE');
    try{
      const row=db.prepare("SELECT body FROM meta WHERE id='persona'").get();
      const previous=row?JSON.parse(String(row.body)):null;
      if(previous?.sha===PERSONA_SHA){db.exec('ROLLBACK');return false;}
      if(previous?.sha!==expectedSha||typeof previous.text!=='string'||createHash('sha256').update(previous.text).digest('hex')!==expectedSha)throw Error('memory_fixed_persona_changed');
      const next={version:PERSONA_VERSION,sha:PERSONA_SHA,text:PERSONA_TEXT};
      db.prepare('INSERT INTO revisions(body) VALUES (?)').run(JSON.stringify({reason:'owner_authorized_fixed_persona_upgrade',at:new Date().toISOString(),value:{previous,next}}));
      db.prepare("UPDATE meta SET body=? WHERE id='persona'").run(JSON.stringify(next));
      db.exec('COMMIT');return true;
    }catch(e){db.exec('ROLLBACK');throw e;}finally{db.close();}
  }
  #db:DatabaseSync;#journal:FeelingJournal;#priorPetStock?:string|null;readonly file:string;readonly windowTokens:number;readonly channel:string;readonly roomsEnabled:boolean;
  constructor(file:string,options:{contextTokens?:number;initialFeeling?:Feeling;channel?:'local'|'qq';roomsEnabled?:boolean}={}) {
    this.roomsEnabled=options.roomsEnabled??true;
    this.file=file;this.channel=options.channel??'legacy';
    mkdirSync(dirname(file),{recursive:true});this.#db=new DatabaseSync(file===':memory:'?file:toNamespacedPath(file));
    this.#db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=3000;
      CREATE TABLE IF NOT EXISTS meta(id TEXT PRIMARY KEY,body TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS events(seq INTEGER PRIMARY KEY AUTOINCREMENT,id TEXT UNIQUE NOT NULL,body TEXT NOT NULL,tokens INTEGER NOT NULL,redacted INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS entries(id TEXT PRIMARY KEY,zone TEXT NOT NULL,body TEXT NOT NULL,active INTEGER NOT NULL DEFAULT 1);
      CREATE TABLE IF NOT EXISTS applied(id TEXT PRIMARY KEY);
      CREATE TABLE IF NOT EXISTS wakes(id TEXT PRIMARY KEY,body TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS revisions(id INTEGER PRIMARY KEY AUTOINCREMENT,body TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS work_events(id TEXT PRIMARY KEY,body TEXT NOT NULL,tokens INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS event_channels(id TEXT PRIMARY KEY,channel TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS entry_routes(id TEXT PRIMARY KEY,channel TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS wake_routes(id TEXT PRIMARY KEY,channel TEXT NOT NULL);`);
    this.#db.exec('CREATE TABLE IF NOT EXISTS recall_strength(id TEXT PRIMARY KEY,body TEXT NOT NULL)');
    this.#db.exec('CREATE TABLE IF NOT EXISTS affect_events(id TEXT PRIMARY KEY,body TEXT NOT NULL)');
    this.#db.exec('CREATE TABLE IF NOT EXISTS growth_reviews(id TEXT PRIMARY KEY, channel TEXT NOT NULL, ready INTEGER NOT NULL, attempt INTEGER NOT NULL, body TEXT NOT NULL)');
    this.#db.exec('CREATE TABLE IF NOT EXISTS interest_aliases(old TEXT PRIMARY KEY, revision INTEGER NOT NULL, successor TEXT NOT NULL, successorRevision INTEGER NOT NULL)');
    this.#db.exec('CREATE INDEX IF NOT EXISTS events_identity_candidates ON events(seq) WHERE '+identityCandidate);
    this.#db.exec('CREATE INDEX IF NOT EXISTS events_by_time ON events('+newestEventFirst+') WHERE redacted=0');
    this.#journal=new FeelingJournal(this.#db);
    this.windowTokens=(options.contextTokens??MODEL_CONTEXT_TOKENS)-tokenBound(PERSONA_TEXT)-32000;
    if(this.windowTokens<1000)throw Error('memory_context_too_small');
    const fixed=this.#db.prepare("SELECT body FROM meta WHERE id='persona'").get();
    if(fixed&&parse<any>(fixed).sha!==PERSONA_SHA){
      const storedSha=parse<any>(fixed).sha;
      if(!PREVIOUS_PERSONA_HASHES.includes(storedSha))throw Error('memory_fixed_persona_changed');
      PersonaMemory.upgradeFixedPersona(file,storedSha);
    }
    if(!fixed)this.#db.prepare('INSERT INTO meta VALUES (?,?)').run('persona',JSON.stringify({version:PERSONA_VERSION,sha:PERSONA_SHA,text:PERSONA_TEXT}));
    if(!this.#db.prepare("SELECT id FROM meta WHERE id='state'").get())this.#save({cycle:1,cycleTokens:0,writes:0,revision:0,focus:0,
      feeling:options.initialFeeling??{emotion:'relaxed'},lastOwnerAt:null,summary:'',summarySources:[],summaryCursor:0,
      settings:{reminders:true,compression:true,paused:false,quietStart:null,quietEnd:null},maintenanceAfter:0});
    if(!this.#stateValue<Affect>('affect.v1'))this.#db.prepare('INSERT OR IGNORE INTO meta VALUES (?,?)').run('affect.v1',JSON.stringify(initialAffect(Date.now(),this.#meta().feeling.emotion)));
    if(!this.#stateValue<boolean>('interest-aliases.v1'))this.#transaction(()=>{
      // Older compressors assigned even a one-item group a new ID. Recover
      // only the exact archived group and its recorded successor, never names.
      const rows=this.#db.prepare("SELECT body FROM revisions WHERE json_extract(body,'$.reason')='compression' AND json_extract(body,'$.value.plan.mode')='ordinary' ORDER BY id").iterate();
      for(const row of rows){
        const {plan,output}=parse<{value:{plan:CompressionPlan;output:CompressionOutput}}>(row).value;
        for(const [index,group] of output.groups.entries()){
          const members=plan.entries.filter(e=>group.ids.includes(e.id));
          if(!members.length||!members.every(e=>e.kind==='interest'))continue;
          const successor='c-'+digest(JSON.stringify(plan)+index);
          if(this.#db.prepare("SELECT 1 FROM entries WHERE id=? AND json_extract(body,'$.kind')='interest'").get(successor))
            this.#linkInterests(members,successor,1);
        }
      }
      this.#setState('interest-aliases.v1',true);
    });
  }
  close(){this.#db.close();}
  deferGrowth(ownerIds:string[],targets:(string|null)[],methodFeedback:boolean,snapshot:MemorySnapshot,now=Date.now()){
    if(!ownerIds.length)return;
    const id='growth-review-'+digest(JSON.stringify(ownerIds));
    const versions=Object.fromEntries(targets.flatMap(key=>key&&snapshot.versions[key]!==undefined?[[key,snapshot.versions[key]]]:[]));
    this.#db.prepare('INSERT OR IGNORE INTO growth_reviews SELECT ?,?,?,0,? WHERE NOT EXISTS(SELECT 1 FROM applied WHERE id=?)')
      .run(id,this.channel,now+60000,JSON.stringify({ownerIds,targets,versions,methodFeedback}),id);
  }
  claimGrowth(now:number):DeferredGrowth|undefined{
    const row=this.#db.prepare('SELECT id,attempt,body FROM growth_reviews WHERE channel=? AND ready<=? ORDER BY ready,id LIMIT 1').get(this.channel,now);
    if(!row)return;
    const state=this.#meta();if(state.settings.paused||state.writes>=2)return;
    const attempt=Number(row.attempt)+1;
    const lease=this.#db.prepare('UPDATE growth_reviews SET attempt=?,ready=? WHERE id=? AND attempt=? AND ready<=?')
      .run(attempt,now+Math.min(6*3600000,120000*2**Math.min(attempt-1,8)),row.id!,attempt-1,now);
    if(!lease.changes)return;
    return {...parse<DeferredGrowth>(row),id:String(row.id),attempt};
  }
  growthInputs(job:DeferredGrowth){
    const external=this.#db.prepare('SELECT 1 FROM work_events WHERE id=?');
    return job.ownerIds.flatMap(id=>{
      const e=this.event(id);
      return e?.kind==='owner'&&!e.touch&&!external.get(id)&&!containsPrivateCredential(e.text)?[e]:[];
    });
  }
  finishGrowth(job:DeferredGrowth,op?:MemoryOp){return this.#transaction(()=>{
    if(!this.#db.prepare('SELECT 1 FROM growth_reviews WHERE id=? AND attempt=?').get(job.id,job.attempt))return false;
    const sources=this.growthInputs(job),live=sources.map(e=>e.id);
    let accepted=op;
    if(op&&(!op.sourceIds.every(id=>live.includes(id))||op.id&&this.entry(op.id)?.revision!==job.versions[op.id]||
      this.entries('experience').some(e=>e.impact===op.impact||!op.id&&e.text===op.text)))accepted=undefined;
    if(accepted&&this.#meta().writes>=2)return false;
    if(accepted){
      const snapshot=this.snapshot('',live);
      // The original conversation may already have been compressed. Only
      // the re-read, non-redacted owner inputs can extend this review's scope.
      snapshot.sourceIds=[...new Set([...snapshot.sourceIds,...live])];
      this.apply(job.id,[accepted],snapshot);
    }else this.#db.prepare('INSERT OR IGNORE INTO applied VALUES (?)').run(job.id);
    this.#db.prepare('DELETE FROM growth_reviews WHERE id=?').run(job.id);
    return true;
  });}
  #meta(channelId=this.channel):Meta{
    const shared=parse<Meta>(this.#db.prepare("SELECT body FROM meta WHERE id='state'").get());
    const channel=this.#db.prepare('SELECT body FROM meta WHERE id=?').get('channel:'+channelId);
    const value=channel?{...shared,...parse<Partial<Meta>>(channel)}:shared;
    return value;
  }
  #save(meta:Meta){
    if(this.channel!=='legacy'){
      const {summary,summarySources,summaryCursor,settings,maintenanceAfter,maintenanceFailedRevision}=meta;
      this.#db.prepare('INSERT OR REPLACE INTO meta VALUES (?,?)').run('channel:'+this.channel,JSON.stringify({summary,summarySources,summaryCursor,settings,maintenanceAfter,maintenanceFailedRevision}));
      const previous=this.#db.prepare("SELECT body FROM meta WHERE id='state'").get();
      const prior=previous?parse<Meta>(previous):meta;
      meta={...meta,summary:prior.summary,summarySources:prior.summarySources,summaryCursor:prior.summaryCursor,settings:prior.settings,maintenanceAfter:prior.maintenanceAfter,maintenanceFailedRevision:prior.maintenanceFailedRevision};
    }
    this.#db.prepare("INSERT OR REPLACE INTO meta VALUES ('state',?)").run(JSON.stringify(meta));
  }
  #transaction<T>(fn:()=>T):T{
    if(this.#db.isTransaction)return fn();
    this.#db.exec('BEGIN IMMEDIATE');try{const result=fn();this.#db.exec('COMMIT');return result;}catch(e){this.#db.exec('ROLLBACK');throw e;}
  }
  #put(entry:Entry,channel=this.channel){this.#db.prepare('INSERT OR REPLACE INTO entries VALUES (?,?,?,1)').run(entry.id,entry.zone,JSON.stringify(entry));
    this.#db.prepare('INSERT OR IGNORE INTO entry_routes VALUES (?,?)').run(entry.id,channel);}
  #archive(reason:string,value:unknown){this.#db.prepare('INSERT INTO revisions(body) VALUES (?)').run(JSON.stringify({reason,value,at:new Date().toISOString()}));}
  entries(zone?:Zone):Entry[]{return this.#db.prepare('SELECT body FROM entries WHERE active=1'+(zone?' AND zone=?':'')).all(...(zone?[zone]:[])).map(r=>parse<Entry>(r));}
  entry(id:string):Entry|undefined{const r=this.#db.prepare('SELECT body FROM entries WHERE active=1 AND id=?').get(id);return r?parse<Entry>(r):undefined;}
  #linkInterests(originals:Entry[],successor:string,revision:number){
    const insert=this.#db.prepare('INSERT OR IGNORE INTO interest_aliases VALUES (?,?,?,?)');
    for(const e of originals)if(e.id!==successor)insert.run(e.id,e.revision,successor,revision);
  }
  interestHistory(id:string):string[]{
    return this.#db.prepare('WITH RECURSIVE history(id) AS (VALUES (?) UNION SELECT old FROM interest_aliases JOIN history ON successor=history.id) SELECT id FROM history').all(id).map(r=>String(r.id));
  }
  resolveInterest(id:string,revision?:number):Entry|undefined{
    const seen=new Set<string>();
    while(!seen.has(id)){
      seen.add(id);
      const e=this.entry(id);
      if(e)return e.kind==='interest'&&(revision===undefined||e.revision===revision)?e:undefined;
      const link=this.#db.prepare('SELECT * FROM interest_aliases WHERE old=?').get(id);
      if(!link||revision!==undefined&&link.revision!==revision)return;
      id=String(link.successor);if(revision!==undefined)revision=Number(link.successorRevision);
    }
  }
  *pendingAppointments():Generator<PendingAppointment>{
    const rows=this.#db.prepare(`SELECT e.body,r.channel FROM entries e LEFT JOIN entry_routes r ON r.id=e.id
      WHERE e.zone='important' AND e.active=1 AND json_extract(e.body,'$.kind')='appointment' AND json_extract(e.body,'$.status')='pending'
      ORDER BY julianday(json_extract(e.body,'$.dueAt')),e.id`).iterate();
    for(const row of rows){
      const e=parse<Entry>(row);
      if(e.dueAt&&e.appointment&&!this.#attendance(e))
        yield {id:e.id,revision:e.revision,dueAt:e.dueAt,destination:e.appointment.destination,route:row.channel==='qq'?'qq':'local',text:e.text};
    }
  }
  nextAppointment():PendingAppointment|undefined{
    for(const appointment of this.pendingAppointments())return appointment;
  }
  #attendance(e:Entry):'attended'|'missed'|undefined{
    const receipt=this.event(appointmentReceiptId(e.id,e.revision));
    if(receipt?.kind!=='tool')return;
    const {outcome}=JSON.parse(receipt.text);
    return outcome==='attended'||outcome==='missed'?outcome:undefined;
  }
  #entrySources(entry:Entry){return entry.sources.flatMap(id=>{const e=this.event(id);return e?[e]:[];});}
  #archivePointer(entry:Entry){const sources=this.#entrySources(entry);return {availableSources:sources.length,first:sources[0]?{id:sources[0].id,at:sources[0].at}:null,last:sources.at(-1)?{id:sources.at(-1)!.id,at:sources.at(-1)!.at}:null,lookup:'memory.recall'};}
  recallStrength(entry:Entry){const row=this.#db.prepare('SELECT body FROM recall_strength WHERE id=?').get(entry.id);return memoryStrength(entry,row?parse<RecallStrength>(row):undefined);}
  #saveStrength(value:RecallStrength){this.#db.prepare('INSERT OR REPLACE INTO recall_strength VALUES (?,?)').run(value.id,JSON.stringify(value));}
  reinforceMemory(ids:string[],origin:string,focus?:number){return this.#transaction(()=>{
    const source=this.event(origin);if(source?.kind!=='owner'||focus!==undefined&&this.#meta().focus!==focus)return;
    for(const id of [...new Set(ids)]){const entry=this.entry(id),key='recall:'+origin+':'+id;
      if(!entry||entry.kind==='method'||this.#db.prepare('SELECT 1 FROM applied WHERE id=?').get(key))continue;
      this.#saveStrength(strengthen(this.recallStrength(entry),source.at));this.#db.prepare('INSERT INTO applied VALUES (?)').run(key);
    }
  });}
  archiveSource(ref:ArchiveRef){
    if(!ref||typeof ref.id!=='string')return;
    if(ref.revision!==undefined){
      const e=this.entry(ref.id);
      if(e&&e.revision===ref.revision&&this.#ownerEntry(e))return {id:e.id,at:e.at,kind:'entry' as const,zone:e.zone,text:e.text,revision:e.revision,status:e.status};
      return;
    }
    const row=this.#db.prepare("SELECT e.body,coalesce(c.channel,'legacy') AS channel FROM events e LEFT JOIN event_channels c ON c.id=e.id WHERE e.id=? AND e.redacted=0 AND coalesce(c.channel,'legacy') IN ('local','qq','legacy') AND NOT EXISTS(SELECT 1 FROM work_events w WHERE w.id=e.id)").get(ref.id);
    if(!row)return;
    const e=parse<Event>(row);
    if(e.kind==='tool'||containsPrivateCredential(e.text)||(e.id.startsWith('reply-')&&!this.event(e.id.slice(6)))||(e.memory??[]).some(op=>op.sourceIds.some(id=>!this.event(id))))return;
    return {id:e.id,at:e.at,kind:e.kind,channel:String(row.channel),text:e.text};
  }
  #ownerEntry(e:Entry){
    const channel=this.#db.prepare('SELECT channel FROM event_channels WHERE id=?');
    return !containsPrivateCredential(JSON.stringify(e))&&e.sources.every(id=>['local','qq','legacy','activity'].includes(String(channel.get(id)?.channel??'legacy')));
  }
  archiveHistory(query:string,cursor?:ArchiveCursor,beforeSeq?:number){
    if(typeof query!=='string'||!query.trim()||query.length>200)throw Error('memory_recall_query_invalid');
    const terms=recallTerms(query).slice(0,24),asOf=cursor?.asOf??(beforeSeq!==undefined?beforeSeq-1:this.lastSequence);
    const match="(instr(lower(json_extract(e.body,'$.text')),lower(?))>0)";
    const rows=terms.length?this.#db.prepare("SELECT e.id,e.seq,"+terms.map(()=>match).join('+')+" AS score FROM events e LEFT JOIN event_channels c ON c.id=e.id WHERE e.redacted=0 AND e.seq<=? AND coalesce(c.channel,'legacy') IN ('local','qq','legacy') AND json_extract(e.body,'$.kind') IN ('owner','assistant') AND NOT EXISTS(SELECT 1 FROM work_events w WHERE w.id=e.id) AND score>0"+(cursor?' AND (score,e.seq)<(?,?)':'')+" ORDER BY score DESC,e.seq DESC").iterate(...terms,asOf,...(cursor?[cursor.score,cursor.seq]:[])):[];
    const history=[];
    let last:ArchiveCursor|undefined;
    for(const row of rows){
      const source=this.archiveSource({id:String(row.id)});if(!source)continue;
      if(history.length===6)return {history,nextHistory:last};
      last={asOf,score:Number(row.score),seq:Number(row.seq)};
      history.push({...source,text:source.text.slice(0,1200),truncated:source.text.length>1200});
    }
    return {history};
  }
  recall(query:string,origin?:string,beforeSeq=origin?this.event(origin)?.seq:undefined){
    const page=this.archiveHistory(query,undefined,beforeSeq);
    const relevance=(e:Entry)=>memoryRelevance(query,e.kind==='interest'?'兴趣 爱好 '+e.text:e.text);
    const entries=this.entries().filter(e=>relevance(e)>0&&this.#ownerEntry(e)).sort((a,b)=>relevance(b)-relevance(a)||b.at.localeCompare(a.at)).slice(0,8);
    return {...this.#recallResult(entries,page.history),nextHistory:page.nextHistory};
  }
  #recallResult(entries:Entry[],history:ReturnType<PersonaMemory['archiveHistory']>['history']){
    // Retrieval exposes candidates. Only actual references count as rehearsal.
    return {state:entries.length||history.length?'found':'not_found',entries:entries.map(e=>{const sources=e.sources.flatMap(id=>this.archiveSource({id})??[]),selected=[...new Map([...sources.slice(0,1),...sources.slice(-2)].map(s=>[s.id,s])).values()];return {...e,sourceHistory:selected.map(s=>({...s,text:s.text.slice(0,900),truncated:s.text.length>900}))};}),history,
      interpretation:'entries是当前有效记忆，sourceHistory/history是当时说过的话；旧值、未执行承诺和模型旧答复不覆盖当前记录。自然淡化未删除原始记录。'};
  }
  recordCabinetResult(intent:string,query:string,result:ReturnType<PersonaMemory['recall']>){
    return this.#transaction(()=>{
      const room=this.room(),cabinet=room.scene?.cabinet;
      if(room.id!==intent||!cabinet||cabinet.query!==query||cabinet.result)return;
      cabinet.result={entries:result.entries.map(({id,revision})=>({id,revision})),history:result.history.map(({id})=>id)};
      this.#setState('room.v1',room);
    });
  }
  #recalledPassages(result:Pick<ReturnType<PersonaMemory['recall']>,'state'|'entries'|'history'|'interpretation'>,question:string){
    const ids=[...new Set([...result.history.map(s=>s.id),...result.entries.flatMap(e=>e.sourceHistory.map(s=>s.id))])];
    const budget=Math.min(4000,Math.floor(10000/Math.max(1,ids.length)));
    const history=ids.flatMap(id=>{const s=this.archiveSource({id});return s?[{...s,...archiveExcerpt(s.text,question,budget)}]:[];});
    return {...result,entries:result.entries.map(({sourceHistory,...entry})=>({...entry,sourceHistory:sourceHistory.map(s=>s.id)})),history};
  }
  async recallForTurn(query:string,origin:string,question=query,signal?:AbortSignal,beforeSeq?:number){
    signal?.throwIfAborted();
    const cabinet=this.room().scene?.cabinet;
    if(cabinet?.origin!==origin||cabinet.query!==query)return {...this.#recalledPassages(this.recall(query,origin,beforeSeq),question),lookup:'direct'};
    // A physical cabinet visit shares one receipt with the visible room. Other
    // recalls are immediate; a closed or superseded room cannot report arrival.
    const deadline=Date.now()+38000;
    do{
      const room=this.room(),scene=room.scene,search=scene?.cabinet;
      if(search?.origin!==origin||scene?.error)break;
      if(search.result){
        const entries=search.result.entries.flatMap(ref=>this.archiveSource(ref)?this.entry(ref.id)??[]:[]);
        const history=search.result.history.flatMap(id=>{const s=this.archiveSource({id});return s?[{...s,text:s.text.slice(0,1200),truncated:s.text.length>1200}]:[];});
        return {...this.#recalledPassages(this.#recallResult(entries,history),question),lookup:'attic_cabinet'};
      }
      if(!scene?.pending||Date.now()-scene.observedAt>12000)break;
      await new Promise(resolve=>setTimeout(resolve,200));
      signal?.throwIfAborted();
    }while(Date.now()<deadline);
    return {state:'unconfirmed',interpretation:'这次阁楼取阅尚无完成回执，不能据此引用或断定档案中没有记录。'};
  }
  #life(now=Date.now()):CharacterLife{const row=this.#db.prepare("SELECT body FROM meta WHERE id='life'").get();return row?parse<CharacterLife>(row):initialLife(now,this.#meta().lastOwnerAt);}
  #saveLife(value:CharacterLife){this.#db.prepare("INSERT OR REPLACE INTO meta VALUES ('life',?)").run(JSON.stringify(value));}
  life(now=Date.now()){return lifeContext(this.#life(now),now,this.lasting(now).owner.affection,roomSleepClock(this.#stateValue<Room>('room.v1'),now));}
  sleepDeadline(now:number,since=now){
    const next=nextDeparture(this.pendingAppointments());
    let deadline=next?appointmentDeparture(next):Infinity;
    const {ownerContact,settings}=this.#meta();
    if(ownerContact?.mode==='space')return deadline;
    for(const {care,route} of this.careIntents()){
      if(care?.mode!=='later'||!care.notBefore||care.contactId||Date.parse(care.expiresAt)<=now)continue;
      const at=Date.parse(care.notBefore);
      if(at>=since&&!quietAt(route===this.channel?settings:this.#meta(route).settings,at))deadline=Math.min(deadline,at);
    }
    return deadline;
  }
  restAlone(origin:string,focus:number,now=Date.now(),minutes?:number){return this.#transaction(()=>{
    const previous=this.#life(now),key='rest:'+origin;
    if(this.#meta().focus!==focus||now<previous.at||this.#db.prepare('SELECT 1 FROM applied WHERE id=?').get(key))return;
    if(previous.sleep&&!previous.sleep.ended&&previous.sleep.until>now)return;
    const affect=this.#currentAffect(now,previous),sleep=desktopSleep({...previous,sleep:undefined},true,now,minutes,this.sleepDeadline(now));
    this.#saveLife({...advanceLife(previous,now,'rest'),sleep});
    this.#setState('affect.v1',affect);
    this.#commitExpression(affect,now,undefined,true);
    this.#db.prepare('INSERT INTO applied VALUES (?)').run(key);
  });}
  syncLife(activity:LifeActivity,now=Date.now(),sleepPose?:boolean,minutes?:number,observedUse?:EnergyUse){return this.#transaction(()=>{
    const previous=this.#life(now);
    if(now<previous.at)return;
    const working=(activity==='work'||activity==='explore')&&['studying','playing','working'].includes(observedUse??energyUseFor(activity));
    const wakeBy=working?now:sleepPose||previous.sleep&&!previous.sleep.ended?this.sleepDeadline(now,previous.sleep?.started):Infinity;
    const sleep=desktopSleep(previous,sleepPose,now,minutes,wakeBy);
    if(sleep&&!sleep.ended)activity='rest';
    else if(sleep?.ended&&activity==='rest'&&sleepPose)activity='quiet';
    const use=activity==='rest'?'sleeping':observedUse==='sleeping'?'idle':observedUse??energyUseFor(activity);
    const wake=sleep?.ended&&sleepPose?sleep.started:undefined;
    if(previous.activity===activity&&previous.energyUse===use&&previous.sleep===sleep&&now-previous.at<30000&&this.#db.prepare("SELECT 1 FROM meta WHERE id='life'").get())return wake;
    const affect=this.#currentAffect(now,previous);
    this.#setState('affect.v1',affect);
    this.#commitExpression(affect,now,undefined,activity==='rest');
    // Retain the wake instant when a later awake pose clears the desktop sleep.
    const ended=previous.sleep&&(!sleep||sleep.ended)?(previous.sleep.ended??sleep?.ended??Math.min(previous.sleep.until,now)):undefined;
    this.#saveLife({...advanceLife(previous,now,activity,use),sleep,lastWokeAt:ended??previous.lastWokeAt});
    return wake;
  });}
  syncObservedLife(jobs:LifeJob[],desktop?:{selection?:string;pose:string;contact:string;mode?:string}|null,minutes?:number,now=Date.now()){
    const room=this.room(now),scene=room.scene,away=scene?.presence.atDesktop===false;
    const observed=away?null:desktop,fresh=scene&&now-scene.observedAt<12000;
    const inRoom=away&&fresh;
    const roomPose=fresh?(scene.presence.moving?'walking':houseActivity(room,scene.presence.activity,now)):undefined;
    const asleep=observed?observed.selection==='sleep'&&observed.pose==='sleep'&&observed.contact==='none':
      inRoom&&roomPose!=='sleeping'?false:undefined;
    const pose=observed?.selection==='sleep'&&!asleep?undefined:observed?.selection;
    const jobActivity=observedActivity(jobs);
    const activity=jobActivity==='quiet'?this.roomActivity(now,room)??observedActivity([],pose):jobActivity;
    const seat=roomPose==='chat'&&scene?.observedTarget==='desktop'&&scene.presence.supportId===homeSites.desktop.object;
    const restingPose=seat?'sitting':roomPose;
    const energyPose=observed?.mode==='outside'?pose??observed.pose:
      observed&&pose&&!['auto','idle','home'].includes(pose)?pose:restingPose??pose;
    return this.syncLife(activity,now,asleep,asleep?minutes:undefined,observedEnergy(jobs,activity,energyPose));
  }
  contactLife(ownerId:string,now=Date.now(),company?:'seeking_company'|'seeking_comfort'|null){return this.#transaction(()=>{
    const life=advanceLife(this.#life(now),now);
    if(life.contactedFor===ownerId)return;
    this.#saveLife({...life,contactedFor:ownerId});
    if(company)this.#commitExpression(this.#currentAffect(now),now,{id:'contact:'+ownerId,at:now,confidence:1,tags:[company],chosenContact:true});
  });}
  methods():LearnedMethod[]{return this.entries('ordinary').filter(e=>e.kind==='method'&&e.method).map(e=>({...e.method!,id:e.id,zone:'ordinary',kind:'method',sourceIds:e.sources,replaceId:e.replaceId??null,revision:e.revision,at:e.at,jobId:e.jobId!,status:'available'}));}
  // The compressed method pool is small. Supply its conditions to the same
  // character model for semantic selection; lexical score orders, never hides.
  matchingInterests(query:string,entries=this.entries('ordinary')){
    const topic=query.trim();
    const score=(entry:Entry)=>memoryRelevance(topic,'兴趣 爱好 '+entry.text);
    return entries.filter(entry=>entry.kind==='interest'&&(!topic||score(entry)>=0.5))
      .sort((a,b)=>score(b)-score(a)||b.at.localeCompare(a.at)).slice(0,topic?2:5);
  }
  selectedMethods(query:string){return this.methods().sort((a,b)=>methodScore(query,b)-methodScore(query,a)||b.at.localeCompare(a.at));}
  // Legacy tables remain an audit archive. The marker and imported entries are
  // atomic: a forgotten method is never reimported on the next startup.
  importMethods(methods:LearnedMethod[]){return this.#transaction(()=>{
    if(this.#db.prepare("SELECT 1 FROM meta WHERE id='methods-import-v1'").get())return;
    let count=0;
    for(const x of methods){
      if(x.status!=='available'||x.sourceIds.some(id=>!this.event(id)))continue;
      if(!validMethod(x)||this.#db.prepare('SELECT 1 FROM entries WHERE id=?').get(x.id))throw Error('memory_method_import_conflict');
      const {title,when,steps,exceptions}=x,method={title,when,steps,exceptions};
      this.#put({id:x.id,zone:'ordinary',kind:'method',method,text:methodText(method),sources:x.sourceIds,revision:x.revision,at:x.at,jobId:x.jobId,replaceId:x.replaceId});count++;
    }
    this.#archive('legacy_methods_import',{count,methods});
    this.#db.prepare("INSERT INTO meta VALUES ('methods-import-v1',?)").run(JSON.stringify({at:new Date().toISOString(),count}));
    if(count){const m=this.#meta();m.revision++;this.#save(m);}
  });}
  learnedJobApplied(jobId:string){return !!this.#db.prepare('SELECT 1 FROM applied WHERE id=?').get('learning:'+jobId);}
  commitMethod(jobId:string,proposal:MethodProposal,base?:number){return this.#transaction(()=>{
    if(this.learnedJobApplied(jobId))return;
    const old=proposal.replaceId?this.entry(proposal.replaceId):undefined;
    if(!validMethod(proposal)||!proposal.sourceIds.length||proposal.sourceIds.some(id=>!this.event(id)))throw Error('memory_source_invalid');
    if(proposal.replaceId&&(!old||old.kind!=='method'||old.revision!==base))throw Error('memory_revision_conflict');
    const {title,when,steps,exceptions}=proposal,method={title,when,steps,exceptions};
    const next:Entry={id:old?.id??'method-'+digest(jobId),zone:'ordinary',kind:'method',method,text:methodText(method),sources:[...new Set([...(old?.sources??[]),...proposal.sourceIds])],revision:(old?.revision??0)+1,at:new Date().toISOString(),jobId,replaceId:proposal.replaceId};
    this.#archive('method_learning',{previous:old,next});this.#put(next);
    this.#db.prepare('INSERT INTO applied VALUES (?)').run('learning:'+jobId);
    const m=this.#meta();m.revision++;this.#save(m);
  });}
  #events(after=0,limit?:number,through=Number.MAX_SAFE_INTEGER):Event[]{
    const query="SELECT e.seq,e.body FROM events e LEFT JOIN event_channels c ON c.id=e.id WHERE e.redacted=0 AND e.seq>? AND e.seq<=? AND coalesce(c.channel,'legacy')=? ORDER BY e.seq";
    const rows=limit===undefined?this.#db.prepare(query).all(after,through,this.channel):
      this.#db.prepare(query+' DESC LIMIT ?').all(after,through,this.channel,limit).reverse();
    return rows.map(r=>({...parse<Event>(r),seq:Number(r.seq)}));
  }
  #identityBindings(){
    const rows=this.#db.prepare(`SELECT e.seq,e.body FROM events e LEFT JOIN event_channels c ON c.id=e.id
      WHERE ${identityCandidate} AND coalesce(c.channel,'legacy')=? ORDER BY e.seq`).all(this.channel);
    return identityBindings(rows.map(r=>this.#contextEvent({...parse<Event>(r),seq:Number(r.seq)})));
  }
  event(id:string):Event|undefined{const r=this.#db.prepare('SELECT seq,body FROM events WHERE id=? AND redacted=0').get(id);return r?{...parse<Event>(r),seq:Number(r.seq)}:undefined;}
  record(id:string,kind:Event['kind'],text:string,at:string,feeling?:Feeling,memory?:MemoryOp[],route=this.channel,images?:string[],touch?:DesktopTouch,archiveRef?:ArchiveRef){
    return this.#transaction(()=>{
      const reference=kind==='assistant'?workNoticeReference(id):undefined;
      if(reference){text=reference;feeling=undefined;memory=undefined;}
      const prior=this.#db.prepare('SELECT body FROM events WHERE id=?').get(id);
      if(prior){const e=parse<Event>(prior);if((!reference&&e.text!==text)||e.kind!==kind||JSON.stringify(e.images??[])!==JSON.stringify(images??[])||JSON.stringify(e.touch)!==JSON.stringify(touch)||JSON.stringify(e.archiveRef)!==JSON.stringify(archiveRef))throw Error('memory_source_changed');return false;}
      if(!textOK(text,100000)||!Number.isFinite(Date.parse(at)))throw Error('memory_source_invalid');
      if(archiveRef&&(route!=='local'||kind!=='owner'||!this.archiveSource(archiveRef)))throw Error('archive_source_unavailable');
      const body={id,kind,text,at,...(feeling?{feeling}:{}),...(memory?{memory}:{}),...(images?.length?{images}:{}),...(touch?{touch}:{}),...(archiveRef?{archiveRef}:{})},tokens=tokenBound(JSON.stringify(body));
      this.#db.prepare('INSERT INTO events(id,body,tokens) VALUES (?,?,?)').run(id,JSON.stringify(body),tokens);
      this.#db.prepare('INSERT INTO event_channels VALUES (?,?)').run(id,route);
      const m=this.#meta();m.revision++;m.cycleTokens+=tokens;if(kind==='owner'){
        const arrival=Date.parse(at);
        // Recovered messages belong in history, but cannot rewind a more recent interaction.
        if(m.lastOwnerAt&&arrival<Date.parse(m.lastOwnerAt)){this.#save(m);return true;}
        m.focus++;m.lastOwnerAt=at;
        const prior=this.#life(arrival);
        if(arrival<prior.at-120000){this.#save(m);return true;}
        const room=this.#stateValue<Room>('room.v1');
        if(room&&(roomSleepClock(room,arrival)?.sleepUntil??0)>arrival){
          this.#setState('room.v1',{...room,sleepUntil:0,awoke:arrival});
          this.#roomFact(room.id,'finish','我醒啦。',arrival);
        }
        const mood=this.#currentAffect(arrival,prior);
        const life=advanceLife(prior,arrival);
        // QQ timestamps have second precision. A delayed history import is not a fresh visit.
        const liveContact=arrival>=Math.max(Date.now(),prior.at)-120000;
        const reunion=liveContact&&mood.missingCompany&&mood.missingCompany.p>=.5?mood.missingCompany:undefined;
        if(reunion){
          mood.p=Math.min(100,mood.p+reunion.p);
          mood.d=Math.min(100,mood.d+reunion.d);
          delete mood.missingCompany;
        }
        this.#setState('affect.v1',mood);
        const social=touch?life.social:Math.max(.06,life.social-.3);
        this.#saveLife({...life,...(life.bedUntil?{bedUntil:undefined,lastWokeAt:Math.min(arrival,life.bedUntil),activity:'quiet' as const,energyUse:'idle' as const,since:arrival}:{}),lastOwnerAt:arrival,social:reunion?Math.min(social,touch ? .40 : .20):social,contactedFor:null,
          ...(reunion?{lastReunionAt:arrival,fulfilment:fulfilmentWithCompany(life.activity,life.fulfilment,life.social)}:{}),
          ...(life.sleep&&!life.sleep.ended&&arrival>=life.sleep.started?{sleep:{...life.sleep,ended:Math.min(arrival,life.sleep.until)},activity:'quiet',energyUse:'idle',since:arrival}:{})});
      }this.#save(m);return true;
    });
  }
  recordActivity(id:string,summary:string,at:string){
    if(summary.length>500)throw Error('memory_activity_too_long');
    return this.record(id,'tool',summary,at,undefined,undefined,'activity');
  }
  activityExcerpt(sourceId:string){
    const event=this.event(sourceId);
    if(event?.kind!=='tool'||!sourceId.startsWith('activity-house-'))return;
    try{const source=JSON.parse(event.text);return typeof source.material==='string'?source.material.slice(0,220):undefined;}
    catch{return;}
  }
  personalEvent(id:string){const event=this.event(id);return event&&this.#contextEvent(event);}
  #personalPerspective(m:Meta,now=Date.now()){
    const stance=m.perspective;
    if(!stance||stance.sourceIds.some(id=>id.startsWith('work-state-')))return null;
    const recency=topicRecency(stance.at,now);
    // This is a projection. Her original stance, lasting feelings, promises
    // and the owner's contact preference stay in their respective records.
    if(recency==='past')return null;
    return recency==='background'?{...stance,attention:'',topicRecency:recency}:stance;
  }
  #personalSummary(m:Meta){
    if(!m.summary||this.#stateValue<number>('personal-summary-through.'+this.channel)===m.summaryCursor)return m.summary;
    const projectedInput=this.#db.prepare('SELECT 1 FROM work_events WHERE id=?');
    if(!m.summarySources.some(id=>workNoticeReference(id)||id.startsWith('activity-codex-')||id.startsWith('work-state-')||projectedInput.get(id)))return m.summary;

    // An older summarizer saw the original report. Preserve the archive, and
    // rebuild its conversational excerpt from attributed, projected utterances.
    return m.summarySources.slice(-16).flatMap(id=>{
      const e=this.personalEvent(id);return e&&e.kind!=='tool'?[JSON.stringify({speaker:e.kind,text:e.text.slice(0,96)})]:[];
    }).join('\n').slice(-2100);
  }
  bootstrap(history:ChatLine[]){
    if(this.#events(0,1).length)return;
    history.forEach((h,i)=>this.record('seed-'+digest(i+JSON.stringify(h)),h.role==='user'?'owner':'assistant',h.content,h.at,h.feeling));
  }
  // Source events are immutable. Work detail is omitted from the conversational
  // view, independently of any personal facts saved from the same owner turn.
  #contextEvent(event:Event):Event{
    if(event.kind==='tool'&&event.id.startsWith('activity-codex-'))return {id:event.id,seq:event.seq,at:event.at,kind:event.kind,text:'已收到技术协作答复 '+event.id.slice('activity-codex-'.length)};
    if(event.kind==='tool'&&event.id.startsWith('work-state-')){
      // Earlier releases stored the worker's account of the outcome as prose.
      try{const fact=JSON.parse(event.text);if(typeof fact.title==='string'&&typeof fact.state==='string'&&Number.isInteger(fact.outputs))return {id:event.id,seq:event.seq,at:event.at,kind:event.kind,text:JSON.stringify({title:fact.title.slice(0,80),state:fact.state.slice(0,16),outputs:fact.outputs})};}catch{}
      return {id:event.id,seq:event.seq,at:event.at,kind:event.kind,text:'已收到这项工作的结果'};
    }
    if(event.kind==='assistant'){
      const text=workNoticeReference(event.id);
      if(text)return {id:event.id,seq:event.seq,at:event.at,kind:event.kind,text};
    }
    const projection=this.#db.prepare('SELECT body FROM work_events WHERE id=?').get(event.id);
    return projection?{...event,text:parse<{text:string}>(projection).text}:event;
  }
  externalizeWorkInput(id:string,workId:string,label:string,engine='dsh'){return this.#transaction(()=>{
    const row=this.#db.prepare('SELECT body,tokens FROM events WHERE id=?').get(id);if(!row)return;
    const event=parse<Event>(row),text='['+(engine==='applications'?'应用':'DSH')+'工作 '+workId+'] '+label;
    if(event.kind!=='owner'||label.length>80||!/^[a-f0-9-]{36}$/.test(workId))throw Error('memory_work_reference_invalid');
    const previous=this.#db.prepare('SELECT body,tokens FROM work_events WHERE id=?').get(id);
    if(previous){if(parse<{text:string}>(previous).text!==text)throw Error('memory_work_reference_changed');return;}
    const tokens=tokenBound(JSON.stringify({...event,text})),m=this.#meta();
    this.#db.prepare('INSERT INTO work_events VALUES (?,?,?)').run(id,JSON.stringify({workId,label,engine,text}),tokens);
    this.#journal.changed(id);
    m.cycleTokens=Math.max(0,m.cycleTokens+tokens-Number(row.tokens));m.revision++;this.#save(m);
  });}
  #stateValue<T>(id:string):T|undefined{
    const row=this.#db.prepare('SELECT body FROM meta WHERE id=?').get(id);
    return row?parse<T>(row):undefined;
  }
  #setState(id:string,value:unknown){this.#db.prepare('INSERT OR REPLACE INTO meta VALUES (?,?)').run(id,JSON.stringify(value));}
  lasting(now=Date.now()){return this.#journal.current(now);}
  correctGrievanceLink(eventId:string,itemId:string,fingerprint:string){
    return this.#transaction(()=>this.#journal.correctGrievanceLink(eventId,itemId,fingerprint));
  }
  feelingJournal(now=Date.now(),life=this.life(now)){
    const {emotion,affect}=this.feeling(now);
    const {p,a,d}=affect!;
    const journal=this.#journal.view(now,id=>this.archiveSource({id})?.text.slice(0,160)??null);
    return {...journal,affect:{p,a,d,emotion},axes:{energy:life.energy,...journal.owner},energyUse:life.energyUse};
  }
  feelingJournalUpdate(previous?:string,now=Date.now()){
    const life=this.life(now);
    const stamp=JSON.stringify([this.#journal.stamp(now),life.energy,life.energyUse]);
    return stamp===previous?null:{stamp,...this.feelingJournal(now,life)};
  }
  #currentAffect(now:number,life=this.#life(now)):Affect{
    const saved=this.#stateValue<Affect>('affect.v1')??initialAffect(now,this.#meta().feeling.emotion);
    if(!validAxes(saved))return saved;
    const knownSleepEnd=life.activity==='rest'&&life.sleep?(life.sleep.ended??life.sleep.until):saved.at;
    const observedUntil=now-life.at>120000?Math.max(saved.at,Math.min(now,knownSleepEnd)):Math.max(saved.at,now);
    const needs=advanceLife(life,observedUntil);
    const base=lifeBaseline(life.activity,Math.max(0,observedUntil-life.since)/60000,needs.energy,needs);
    const lasting=this.lasting(now);
    const {pressure}=lastingAxes(lasting),anticipation=issueLevel(lasting,'anticipation');
    // The original hurt already moved PAD. Remembering an unsettled incident
    // is not a second, permanent penalty on unrelated moments.
    const burdened=(p:number,a:number,d:number)=>({p:p-12*pressure+6*anticipation,a:a+7*pressure+4*anticipation,d:d-9*pressure});
    return settleAffect(settleAffect(saved,observedUntil,burdened(base.p,base.a,base.d),base.missingCompany),now,burdened(12,25,10));
  }
  #expression(){return this.#stateValue<ExpressionState>('expression.h2');}
  #commitExpression(s:Affect,now:number,cue?:Cue,sleeping=this.#life(now).activity==='rest',initial?:Affect){
    const previous=this.#expression()??(initial?advanceExpression(undefined,initial,now):undefined);
    const next=advanceExpression(previous,s,now,cue,sleeping);
    if(next && next!==previous)this.#setState('expression.h2',next);
    return feelingFrom(s,next);
  }
  feeling(now=Date.now()):Feeling{return feelingFrom(this.#currentAffect(now),this.#expression());}
  reservePerception(now=Date.now()){
    const state=this.#stateValue<{reserve:ModelReserve;at:number;changedAt?:number}>('model-reserve.v1');
    if(!state)return null;
    return {reserve:state.reserve,subject:'我维持思考和说话的口粮',source:'模型账户钱包',inspectAt:'fridge' as const,observedAt:new Date(state.at).toISOString(),
      changedAt:new Date(state.changedAt??state.at).toISOString(),stale:now-state.at>10*60_000};
  }
  observeModelReserve(reserve:ModelReserve,at:number,answering=false){
    return this.#transaction(()=>{
      const key='model-reserve.v1';
      const previous=this.#stateValue<{reserve:ModelReserve;at:number;changedAt?:number;announced:boolean}>(key);
      if(!Number.isFinite(at)||previous&&at<previous.at)return false;
      const firstNotice=answering&&reserve==='empty'&&!(previous?.reserve==='empty'&&previous.announced);
      if(previous?.reserve===reserve){
        if(firstNotice||at>previous.at)this.#setState(key,{reserve,at,changedAt:previous.changedAt??previous.at,announced:firstNotice||previous.announced});
        return firstNotice;
      }
      this.#setState(key,{reserve,at,changedAt:at,announced:firstNotice});
      if(!previous&&reserve==='ready')return false;
      const partial=reserve==='low'&&previous?.reserve==='empty';
      const subject='维持说话和做事的模型余量';
      const burden=this.lasting(at).burdens.find(b=>b.open&&b.origin?.startsWith('model-reserve-'));
      const fact=reserve==='empty'?'模型额度不足，现在无法生成回答':reserve==='ready'?'模型账户有充足可用余额':
        partial?'模型账户恢复可用，余额仍低':'模型账户仍可用，但余额已经很少';
      const id='model-reserve-'+reserve+'-'+at;
      const when=new Date(at).toISOString(),quote=fact+'（'+when+'）';
      this.recordActivity(id,quote,when);
      const relieved=reserve==='ready'||partial;
      this.applyAppraisal(id,relieved?'relieved':reserve==='empty'?'afraid':'worried',{
        p:relieved?.58:reserve==='empty'?-.84:-.58,a:relieved?-.50:reserve==='empty'?.65:.45,d:relieved?.51:reserve==='empty'?-.76:-.41,
        weight:partial?.34:reserve==='low'?.60:.74,turn:reserve==='empty'||previous?.reserve==='empty',
        cause:reserve==='empty'?'额度见底了，像饿得接不上话；怕想开口时开不了口。':reserve==='ready'?'现在有余力接着说话、做事了。':
          partial?'总算有力气接话了，余量还不多。':'余量快到底了，有点担心聊到一半没力气。',
        tags:relieved?['uncertainty_resolved']:reserve==='empty'?['fear','worry']:['worry'],confidence:1,
        feelings:[{kind:'pressure',subject,source:burden?.id,change:relieved?(partial?'eases':'resolved'):burden?'grows':'arises',
          bearing:'self',quote,strength:reserve==='low'?.48:.90}]
      },this.#meta().focus,at);
      return firstNotice;
    });
  }
  dismissVisibleExpression(now=Date.now()){
    const active=this.#expression()?.active;
    if(!active||active.expires<=now)return;
    this.#transaction(()=>{
      const state=this.#expression();
      if(!state?.active || state.active.evidence!==active.evidence)return;
      delete state.active;
      const current=this.#currentAffect(now);
      if(validAxes(current)){
        state.base=state.candidate=baseFace(current);
        state.since=state.candidateSince=now;
      }
      state.version++;
      this.#setState('expression.h2',state);
    });
  }
  previewAppraisal(label:string,event:Appraisal|null,focus:number,now=Date.now()):Feeling{
    const current=this.#currentAffect(now);
    return feelingFrom(this.#meta().focus===focus?appraise(current,label,event):current);
  }
  applyAppraisal(id:string,label:string,event:Appraisal|null,focus:number,now=Date.now(),hobby?:InterestReceipt,breakReceipt?:InterestReceipt,turnIds?:string[],stickerRequest?:boolean):Feeling&{stickerId?:string}{
    return this.#transaction(()=>{
      const previous=this.#db.prepare('SELECT body FROM affect_events WHERE id=?').get(id);
      const prior=previous&&JSON.parse(String(previous.body));
      const finishingBreak=prior?.awaitingReaction&&event&&(hobby||event.p<0);
      if(prior&&!finishingBreak){
        const saved=turnIds?prior.replySticker:undefined;
        const stickerId=saved&&saved.turn===turnIds?.at(-1)?saved.face:undefined;
        return {...this.feeling(now),...(stickerId?{stickerId}:{})};
      }
      const current=this.#currentAffect(now);
      if(this.#meta().focus!==focus)return this.feeling(now);
      const activity=hobby??(event&&event.p<0?undefined:breakReceipt);
      let regulation:Regulation|undefined;
      if(activity){
        const interest=activity.interestId?this.resolveInterest(activity.interestId,activity.revision):undefined;
        if((activity.interestId&&!interest)||(!interest&&!hobby)||this.event(id)?.kind!=='tool')return feelingFrom(current);
        if(hobby&&(!event||event.p<=0||event.weight<=0))return feelingFrom(current);
        const quote=activity.quote.normalize('NFKC').replace(/\s+/g,'').trim();
        if(!activity.receiptId||quote.length<3||quote.length>140||containsPrivateCredential(activity.quote))return feelingFrom(current);
        const used=this.#db.prepare(`SELECT json_extract(body,'$.value.interest') AS interest,json_extract(body,'$.value.source') AS source,json_extract(body,'$.reason') AS reason FROM revisions
          WHERE json_extract(body,'$.reason') IN ('enjoyed_interest','restorative_interest')`).iterate();
        for(const row of used){
          const old=JSON.parse(String(row.interest));
          if(finishingBreak&&row.source===id&&row.reason==='restorative_interest')continue;
          if(old.receiptId===activity.receiptId||activity.visit&&old.visit===activity.visit||
            activity.fingerprint&&old.fingerprint===activity.fingerprint||
            old.interestId&&interest&&this.resolveInterest(old.interestId)?.id===interest.id&&old.quote.normalize('NFKC').replace(/\s+/g,'')===quote){
            this.#db.prepare('INSERT OR REPLACE INTO affect_events VALUES (?,?)').run(id,JSON.stringify(current));
            return feelingFrom(current);
          }
        }
        if(hobby&&event){
          const life=advanceLife(this.#life(now),now);
          const gain=activity.absorbed?.32:.19;
          this.#saveLife({...life,fulfilment:life.fulfilment+(1-life.fulfilment)*gain*event.weight,lastExploredAt:now});
        }else event=null;
        if(!finishingBreak&&interest)regulation={interestId:interest.id,receiptId:activity.receiptId,quote:activity.quote,strength:event?event.weight*event.p:.16};
        this.#archive(hobby?'enjoyed_interest':'restorative_interest',{source:id,interest:activity,appraisal:event});
      }
      const source=regulation||event?.feelings?.length||event?.pressure||event?.bond?this.event(id):undefined;
      if(source&&event&&turnIds&&turnIds.length>1&&!regulation){
        const owners=[...new Set(turnIds)].map(key=>this.event(key)).filter((e):e is Event=>e?.kind==='owner'&&!e.touch);
        const origin=(quote?:string)=>quote?owners.findLast(e=>e.text.includes(quote))?.id:undefined;
        for(const e of owners){
          const feelings=event.feelings?.filter(issue=>origin(issue.quote)===e.id);
          const pressure=origin(event.pressure?.quote)===e.id?event.pressure:undefined;
          const bond=origin(event.bond?.basis?.quote)===e.id?event.bond:undefined;
          if(feelings?.length||pressure||bond)this.#journal.record(e,{...event,feelings,pressure,bond},now);
        }
      }else if(source)this.#journal.record(source,event,now,regulation);
      const next=appraise(current,label,event,hobby?(hobby.absorbed?'absorbed':'pleased'):undefined);
      // Settle the preceding interval against its old pressure. Any easing
      // starts now, so opening the gauge cannot retroactively award pleasure.
      const before=turnIds?feelingFrom(current,this.#expression()).presentation:undefined;
      if(event||regulation)this.#setState('affect.v1',next);
      // Semantic cues are tied to an existing interaction/receipt, never to a
      // model's label alone. A new event retires the prior active context.
      const cue:Cue|undefined=event?{id,at:now,major:event.turn&&event.weight>0,confidence:event.confidence??0,
        tags:this.event(id)?event.tags??[]:[]}:undefined;
      const feeling=cue?this.#commitExpression(next,now,cue,undefined,current):this.feeling(now);
      const stickerId=before&&feeling.presentation?stickerForChange(before,feeling.presentation,next,id,!!event?.weight,stickerRequest):undefined;
      this.#db.prepare('INSERT OR REPLACE INTO affect_events VALUES (?,?)').run(id,JSON.stringify({...next,
        ...(breakReceipt&&!event?{awaitingReaction:true}:{}),...(stickerId?{replySticker:{turn:turnIds!.at(-1),face:stickerId}}:{})}));
      return stickerId?{...feeling,stickerId}:feeling;
    });
  }
  roomCallbacks(){return this.#stateValue<RoomCallback[]>('room.callbacks.v1')??[];}
  releaseRoomCallback(visit:string){
    this.#transaction(()=>this.#setState('room.callbacks.v1',this.roomCallbacks().filter(item=>
      item.visit!==visit||!item.fact&&(!item.request||item.request.eventIds.some(id=>this.event(id)?.kind==='owner')))));
  }
  #roomFact(visit:string,phase:RoomMilestone|'interrupted',fact:string,now:number,image?:RoomCallback['image']){
    const callbacks=this.roomCallbacks(),item=callbacks.find(row=>row.visit===visit&&!row.fact);
    if(!item||phase!==item.when&&phase!=='interrupted'&&phase!=='finish')return;
    item.fact=fact;item.at=new Date(now).toISOString();if(image)item.image=image;this.#setState('room.callbacks.v1',callbacks);
  }
  room(now=Date.now()):Room{return this.#stateValue<Room>('room.v1')??newRoom(now);}
  drawAtDesk(id:string,visit:string,focus:number,pass:SketchPass,keep:(strokes:InkStroke[],title:string)=>string,now=Date.now()){
    return this.#transaction(()=>{
      const room=this.room(now),old=room.sketch;
      if(this.#db.prepare('SELECT 1 FROM applied WHERE id=?').get('drawing:'+id))return old?.lastPassId===id?old:undefined;
      if(this.#meta().focus!==focus||room.id!==visit||!atDrawingDesk(room,now)||old?.finished)return;
      const title=old?.title??pass.title,strokes=[...(old?.strokes??[]),...pass.strokes];
      // A full sheet is put away. Starting another requires choosing the desk again.
      const finished=pass.finish||strokes.length>=72;
      const imageId=keep(strokes,title);
      if(old?.imageId===imageId&&!finished)return;
      const sheet:SketchSheet={title,strokes,imageId,finished,revision:(old?.revision??0)+1,lastPassId:id};
      this.#setState('room.v1',{...room,sketch:sheet,paint:finished?100:0});
      this.#roomFact(visit,finished?'finish':'progress','《'+title+'》'+(finished?'画完啦。':'落了新的一笔，草稿存好了。'),now,{id:imageId,label:title});
      this.#db.prepare('INSERT INTO applied VALUES (?)').run('drawing:'+id);
      return sheet;
    });
  }
  pet(now=Date.now()){
    const read=()=>this.#stateValue<PetState>('room.pet.v1');
    const saved=read();
    if(saved&&settlePet(saved,now)===saved)return petView(saved,now);
    return this.#transaction(()=>{
      const prior=read(),updated=prior?settlePet(prior,now):newPet(now);
      if(updated!==prior)this.#setState('room.pet.v1',updated);
      return petView(updated,now);
    });
  }
  petReceipt(id:string):PetReceipt|null{
    if(!textOK(id,160))return null;
    const event=this.event('activity-house-pet-'+digest(id));
    if(!event)return null;
    const receipt=JSON.parse(event.text) as PetReceipt;
    return receipt.id===id?receipt:null;
  }
  recordPetObservation(input:PetPerceptionInput,now=Date.now()):PetObservation|null{
    return this.#transaction(()=>{
      const room=this.room(now),scene=room.scene;
      if(!scene||scene.presence.roomId!=='hall'||!['hall.kitchen','hall.dining','hall.foyer','hall.living'].includes(scene.presence.zone)
        ||now<scene.observedAt||now-scene.observedAt>=12000||!textOK(input.place,60)||!nearPetObservation(input))return null;
      const inspecting=input.kind==='inspect-bowl'||input.kind==='inspect-pet';
      if(inspecting&&(room.target!=='petCheck'||room.id!==input.visitId||scene.observedTarget!=='petCheck'||scene.error||scene.presence.moving))return null;
      if(input.kind==='begging'&&!textOK(input.evidenceId,200))return null;
      const pet=this.pet(now);
      if(!inspecting&&(input.kind==='begging'?pet.stage!=='hungry'||pet.bowl!==0:input.kind!==pet.stage))return null;
      const id=inspecting?input.visitId:input.kind==='begging'?input.evidenceId:String(pet.lastFedAt);
      const sourceId='activity-pet-observed-'+digest(input.kind+'/'+id);
      const prior=this.event(sourceId);
      if(prior)return JSON.parse(prior.text) as PetObservation;
      const seen={sourceId,at:new Date(now).toISOString(),place:input.place};
      const knowledge=this.#stateValue<PetKnowledge>('room.pet-observations.v1')??{};
      let observation:PetObservation;
      if(input.kind==='inspect-bowl'){
        observation=knowledge.lastBowlCheck={...seen,kind:input.kind,bowl:pet.bowl,capacity:pet.capacity};
      }else if(input.kind==='inspect-pet'){
        observation=knowledge.lastBodyCheck={...seen,kind:input.kind,stage:pet.stage,fullness:pet.fullness,hunger:pet.hunger};
      }else{
        observation=knowledge.lastSign={...seen,kind:input.kind,detail:describeSign(input.kind)};
      }
      this.recordActivity(sourceId,JSON.stringify(observation),seen.at);
      this.#setState('room.pet-observations.v1',knowledge);
      if(inspecting&&knowledge.lastBowlCheck?.sourceId==='activity-pet-observed-'+digest('inspect-bowl/'+input.visitId)
        &&knowledge.lastBodyCheck?.sourceId==='activity-pet-observed-'+digest('inspect-pet/'+input.visitId)){
        const stages={full:'吃饱了',hungry:'正饿着',weak:'有些虚弱',fainted:'饿晕了'};
        this.#roomFact(room.id,'finish','我去看过啦，碗里有 '+knowledge.lastBowlCheck.bowl+' 餐，小家伙'+stages[knowledge.lastBodyCheck.stage]+'。',now);
      }
      return observation;
    });
  }
  finishPetCare(id:string,action:PetAction,now=Date.now(),readingVisit?:string){
    return this.#transaction(()=>{
      if(!textOK(id,160)||!['feed','revive','pet','play'].includes(action))throw Error('pet_action_invalid');
      const source='activity-house-pet-'+digest(id),prior=this.petReceipt(id);
      if(prior){
        if(prior.action!==action)throw Error('pet_receipt_conflict');
        return {pet:this.pet(now),receipt:prior};
      }
      const room=this.room(now),scene=room.scene,site=petSite(action);
      if(!scene||room.target!==site||scene.observedTarget!==site||scene.error||scene.presence.roomId!=='hall'||
        scene.presence.moving||now-scene.observedAt>=12000)throw Error('pet_not_at_site');
      if(action==='play'){
        if(room.id!==readingVisit||id!=='game-'+readingVisit||scene.pending||scene.presence.activity!=='playing-with-pet')throw Error('pet_not_at_site');
      }else if(room.id!==id||!scene.pending||scene.petContact!==id)throw Error('pet_not_at_site');
      const updated=careForPet(this.pet(now),id,action,now),receipt=updated.lastCare!;
      const place=this.#petPlace();
      if(place){
        receipt.place=place;
        if(receipt.result==='revived')receipt.summary+='它当时'+(place.startsWith('在')?place:'在'+place)+'。';
      }
      this.#setState('room.pet.v1',updated);
      this.recordActivity(source,JSON.stringify(receipt),new Date(now).toISOString());
      if(action!=='play')this.#roomFact(id,'finish',receipt.summary,now);
      if(receipt.result==='stocked'||receipt.result==='full-bowl'||receipt.result==='ate'||receipt.result==='revived'){
        const k=this.#stateValue<PetKnowledge>('room.pet-observations.v1')??{};
        const field=receipt.result==='stocked'||receipt.result==='full-bowl'?'lastStockedAt':'lastSeenEatingAt';
        this.#setState('room.pet-observations.v1',{...k,[field]:new Date(now).toISOString()});
      }
      if(action==='play')return {pet:petView(updated,now),receipt};
      scene.pending=false;delete scene.petContact;
      this.#setState('room.v1',room);
      const back=scene.petReturn,next=nextDeparture(this.pendingAppointments());
      if(back&&!scene.worksite&&(!next||appointmentDeparture(next)>now))this.goRoom(back,'pet-return-'+digest(id),now,undefined,{basis:id,resumePet:true});
      return {pet:petView(updated,now),receipt};
    });
  }
  pendingPetExperience(now:number){
    const row=this.#db.prepare(`SELECT e.body FROM events e LEFT JOIN affect_events a ON a.id=e.id
      WHERE e.id GLOB 'activity-house-pet-*' AND e.redacted=0 AND a.id IS NULL
      AND json_extract(e.body,'$.at') BETWEEN ? AND ? AND json_extract(json_extract(e.body,'$.text'),'$.mayAppraise')=1
      ORDER BY e.seq LIMIT 1`).get(new Date(now-4*3600000).toISOString(),new Date(now).toISOString());
    if(!row)return;
    const e=parse<Event>(row),receipt=JSON.parse(e.text) as PetReceipt;
    return {sourceId:e.id,at:e.at,receipt};
  }
  houseCheckpoint(){return this.#stateValue<unknown>('room.fixed-pose.v1');}
  saveHouseCheckpoint(pose:unknown){this.#setState('room.fixed-pose.v1',pose);}
  #petPlace(){
    const place=this.#stateValue<{pet?:{place?:string}}>('room.fixed-pose.v1')?.pet?.place;
    return typeof place==='string'&&place.length>0&&place.length<=40?place:undefined;
  }
  #wakeAtBed(room:Room,now:number){
    room.awoke=Math.min(now,room.sleepUntil);
    const life=this.#life(now);
    if(life.bedUntil)this.#saveLife({...advanceLife({...life,bedUntil:Math.min(life.bedUntil,room.awoke)},now,life.sleep&&!life.sleep.ended?'rest':'quiet'),bedUntil:undefined,lastWokeAt:room.awoke});
  }
  observeHouse(presence:HousePresence,observedTarget:Destination|null,receipt?:{id:string;error?:string;petContact?:boolean;meal?:boolean},manualId?:string,now=Date.now()){
    return this.#transaction(()=>{
      let r=this.room(now);
      if(r.scene&&now<r.scene.observedAt)return r;
      const previousScene=r.scene;
      const priorSite=previousScene?.observedTarget;
      const priorPresence=previousScene?.presence;
      const priorAt=previousScene?.observedAt??now;
      const continuous=now-priorAt<12000;
      const priorSiteTime=firstSiteObservation(r);
      if(previousScene&&!continuous&&!r.sleepUntil)r.lastTick=now;
      if(r.sleepUntil>0&&!r.scene?.pending&&r.scene?.observedTarget==='bed'&&
        (presence.moving||observedTarget&&observedTarget!=='bed')){
        this.#wakeAtBed(r,now);r.sleepUntil=0;
        this.#roomFact(r.id,'finish','我醒啦。',r.awoke);
      }
      if(!r.scene){
        // Preserve prior reading and painting progress. Do not replay a completed V1 move.
        r={...r,route:newRoom(now).route,id:'house-home',target:observedTarget??'desktop',started:now,
          lastTick:now,engaged:0,sleepUntil:0,scene:{presence,observedAt:now,pending:false}};
      }
      const scene=r.scene!;
      if(manualId&&r.id!==manualId){
        this.#roomFact(r.id,'interrupted','我刚才换了地方，那趟没做完。',now);
        r={...r,id:manualId,target:observedTarget??'home',lastTick:now,started:now,engaged:0,
          guidedUntil:now+30000,sleepUntil:0};
        scene.pending=false;delete scene.error;delete scene.cabinet;delete scene.worksite;delete scene.stroll;delete scene.sleepMinutes;delete scene.petReturn;delete scene.petContact;delete scene.petReturnVisit;delete scene.fridgeScan;
      }
      if(receipt?.id===r.id&&scene.pending&&receipt.petContact){
        // Keep the trip pending until the actual meal/contact is committed.
        // A restart between arrival and feeding must still reissue the visit.
        if(!receipt.error&&!presence.moving&&observedTarget===r.target&&(r.target==='petBed'||r.target==='petBowl'))scene.petContact=r.id;
      }else if(receipt?.id===r.id&&scene.pending){
        scene.pending=false;scene.error=receipt.error;delete scene.stroll;r.lastTick=now;r.started=now;
        if(receipt.meal&&!receipt.error&&r.target==='dining'&&observedTarget==='dining'&&!presence.moving){
          const fact='我刚在一楼餐桌上吃了一碗白米饭，吃完放下碗起身了。';
          this.recordActivity('activity-house-dining-'+digest(r.id),fact,new Date(now).toISOString());
          this.#roomFact(r.id,'finish',fact,now);
        }
        delete scene.petContact;
        if(!receipt.error&&scene.worksite?.site===observedTarget&&!presence.moving)scene.worksite.phase='arrived';
        if(!receipt.error&&r.target==='bed'&&observedTarget==='bed'&&!presence.moving){
          const life=this.#life(now);
          r.sleepUntil=Math.min(bedtimeUntil(now,advanceLife(life,now).energy,scene.sleepMinutes),this.sleepDeadline(now));
          const sleeping=r.sleepUntil>now;
          this.#saveLife({...advanceLife(life,now,sleeping?'rest':'quiet',sleeping?'sleeping':'seated'),bedUntil:sleeping?r.sleepUntil:undefined});
        }
        delete scene.sleepMinutes;
      }
      if(!scene.pending&&!receipt?.error&&observedTarget&&!presence.moving&&r.target!==observedTarget){
        r.target=observedTarget;r.engaged=0;r.started=now;r.lastTick=now;
      }
      if(receipt?.id===r.id){
        if(receipt.error)this.#roomFact(r.id,'interrupted','去'+homeSites[r.target].label+'那趟没走成。',now);
        else if(!presence.moving&&observedTarget===r.target)this.#roomFact(r.id,'arrival','我到'+homeSites[r.target].label+'啦。',now);
      }
      const stationary=presence.moving?null:observedTarget;
      if(priorSite&&priorSite!==stationary)
        scene.recentStays=[...(scene.recentStays??[]),{site:priorSite,first:priorSiteTime??priorAt,continuousSince:scene.atSiteSince??priorAt,lastSeen:priorAt}].slice(-4);
      if(r.target==='sofaRead'&&presence.activity!==scene.presence.activity){
        if(scene.presence.activity==='reading'&&!scene.pending&&now-scene.observedAt<12000)r=settleRoom(r,now);
        r.lastTick=now;
      }
      if(!stationary){delete scene.atSiteSince;delete scene.firstAtSite;}
      else{
        const same=priorSite===stationary;
        scene.firstAtSite=same?(priorSiteTime??priorAt):now;
        if(!same||!scene.atSiteSince||!continuous)scene.atSiteSince=now;
      }
      scene.observedTarget=stationary;scene.presence=presence;scene.observedAt=now;
      const activity=houseActivity(r,presence.activity,now);
      if(!continuous||scene.doing?.activity!==activity||priorSite!==stationary||priorPresence?.supportId!==presence.supportId||priorPresence?.moving!==presence.moving)
        scene.doing={activity,since:now};
      this.#setState('room.v1',r);return r;
    });
  }
  surroundings(now=Date.now()){
    const r=this.room(now),recentWindowSignals=this.#windowSignals(now).map(({at,...signal})=>({
      ...signal,localTime:new Date(at).toLocaleTimeString('sv-SE',{timeZone:'Asia/Shanghai',hour:'2-digit',minute:'2-digit'})
    }));
    const context={...roomContext(r,now),recentWindowSignals};
    if(r.scene){
      const s=r.scene,p=s.presence,reading=p.activity==='reading';
      const observed=this.#stateValue<PetKnowledge>('room.pet-observations.v1')??{},lastCare=this.#stateValue<PetState>('room.pet.v1')?.lastCare;
      if(!observed.lastStockedAt){
        // Older houses kept the completed supply in the activity archive only.
        // Read it once per connection, even if the latest visit was a cuddle.
        if(this.#priorPetStock===undefined){
          const old=this.#db.prepare(`SELECT json_extract(body,'$.at') AS at FROM events WHERE id GLOB 'activity-house-pet-*'
            AND redacted=0 AND json_extract(json_extract(body,'$.text'),'$.result') IN ('stocked','full-bowl') ORDER BY seq DESC LIMIT 1`).get();
          this.#priorPetStock=old?String(old.at):null;
        }
        if(this.#priorPetStock)observed.lastStockedAt=this.#priorPetStock;
      }
      const activity=houseActivity(r,p.activity,now);
      return {...context,location:p.label,zone:p.zone,atDesktop:p.atDesktop,activity,pending:s.pending,
        movementError:s.error,observedAt:s.observedAt,sceneOnline:now-s.observedAt<12000,
        currentPage:reading?context.currentPage:null,petCare,pet:{...observed,
          lastCare:lastCare?{at:new Date(lastCare.at).toISOString(),summary:lastCare.summary,place:lastCare.place}:null}};
    }
    return {...context,petCare,currentPage:context.activity==='reading'?context.currentPage:null};
  }
  openedFridge(id:string,now=Date.now()){
    this.#transaction(()=>{
      const r=this.room(now),scan=r.scene?.fridgeScan;
      if(r.id===id&&r.target==='fridge'&&r.scene?.pending&&scan&&!scan.openedAt){
        scan.openedAt=now;this.#setState('room.v1',r);
      }
    });
  }
  goRoom(target:Destination,id:string,now=Date.now(),focus?:number,source?:{basis:string;autonomous?:boolean;resumePet?:boolean;inspectFridge?:boolean;report?:Pick<RoomCallback,'when'|'conversation'|'request'>;appointment?:PendingAppointment;stroll?:boolean;sleepMinutes?:number;cabinet?:Omit<CabinetSearch,'result'>;worksite?:SiteVisit}){
    return this.#transaction(()=>{
      let r=this.room(now);
      if(focus!==undefined&&this.#meta().focus!==focus)return r;
      const next=source?.autonomous||source?.worksite?nextDeparture(this.pendingAppointments()):undefined;
      const reserved=next&&appointmentDeparture(next)<=now;
      if(source?.appointment){
        if(!reserved||next.id!==source.appointment.id||next.revision!==source.appointment.revision||target!==next.destination)return r;
        // A real manual trip can supersede an accepted visit in progress.
        if(this.#db.prepare('SELECT 1 FROM applied WHERE id=?').get('room:'+id))id+='-'+digest(r.id);
      }else if(reserved&&(source?.autonomous||source?.worksite))return r;
      // An idle idea may replace another idle idea. A promised visit still has
      // an owner waiting for the actual outcome, even after its animation's
      // ordinary guidance interval expires. Explicit redirects still work.
      if(source?.autonomous&&!source.appointment&&this.roomCallbacks().some(c=>c.visit===r.id&&!c.fact))return r;
      const key='room:'+id;
      if(this.#db.prepare('SELECT 1 FROM applied WHERE id=?').get(key))return r;
      if(source&&(source.basis!==r.id||(source.autonomous&&
        (r.scene?.worksite?!source.appointment:now<(r.guidedUntil??0)))))return r;
      if(source?.worksite&&r.scene?.worksite&&r.scene.worksite.id!==source.worksite.id)return r;
      if(r.sleepUntil>0&&r.scene?.observedTarget==='bed'&&!r.scene.pending){
        this.#wakeAtBed(r,now);
      }
      this.#roomFact(r.id,'interrupted','我后来换了去处，先前那趟没做完。',now);
      if(source?.report){
        const callbacks=this.roomCallbacks();callbacks.push({visit:id,...source.report});this.#setState('room.callbacks.v1',callbacks);
      }
      if(!source?.worksite&&!source?.appointment){
        const clippings=(target==='library'||target==='sofaRead')&&r.pages>=readingBook(r).pages.length?this.#db.prepare(
          "SELECT body FROM events WHERE redacted=0 AND id GLOB 'activity-explore-*' ORDER BY seq DESC LIMIT 24"
        ).all().flatMap(row=>{const e=parse<Event>(row);try{
          const v=JSON.parse(e.text);
          return v.state==='completed'&&typeof v.material==='string'&&v.material.trim()?[{id:e.id,title:'阅读摘记 · '+v.title,pages:[v.material]}]:[];
        }catch{return [];}}):[];
        r=nextPastime(r,target,clippings);
      }
      if(r.scene){
        const petTrip=target==='petBowl'||target==='petBed';
        const reading=(r.target==='library'||r.target==='sofaRead')&&r.pages<readingBook(r).pages.length;
        const drawing=r.target==='studio'&&r.paint<100;
        const petReturn=petTrip&&!r.scene.worksite?(r.scene.petReturn??(r.scene.observedTarget===r.target&&(reading||drawing)?r.target:undefined)):undefined;
        const petReturnVisit=petReturn?(r.scene.petReturn?r.scene.petReturnVisit:r.id):source?.resumePet?r.scene.petReturnVisit:undefined;
        r={...r,id,target,lastTick:now,started:now,engaged:0,sleepUntil:0,scene:{...r.scene,fridgeScan:source?.inspectFridge?{}:undefined,petReturnVisit,pending:true,petContact:undefined,error:undefined,cabinet:target==='attic'?source?.cabinet:undefined,worksite:source?.worksite,stroll:source?.stroll||undefined,sleepMinutes:target==='bed'?source?.sleepMinutes:undefined,petReturn}};
      }else {
        r=travel(settleRoom(r,now),target,id,now,this.life(now).energy,source?.sleepMinutes);
        if(r.sleepUntil)r.sleepUntil=Math.min(r.sleepUntil,this.sleepDeadline(now));
      }
      if(!source?.autonomous&&!source?.resumePet)r=guidedVisit(r,now);
      this.#setState('room.v1',r);this.#db.prepare('INSERT INTO applied VALUES (?)').run(key);return r;
    });
  }
  #windowSignals(now:number):WindowSignal[]{
    const prefix='window-bell-';
    const rows=this.#db.prepare('SELECT body FROM events WHERE id>=? AND id<? AND redacted=0 ORDER BY seq DESC LIMIT 4')
      .all(prefix+new Date(now-10*60000).toISOString(),prefix+new Date(now).toISOString()+'~');
    return rows.reverse().map(row=>JSON.parse(parse<Event>(row).text) as WindowSignal);
  }
  #recordWindowSignal(actor:WindowSignal['actor'],presence:HousePresence,now:number){
    const at=new Date(now).toISOString();
    const signal:WindowSignal={actor,at,meaning:actor==='owner'?'主人按了桌面呼唤铃，来找大肥鱼。':'大肥鱼在桌面窗口发出呼唤，想找主人。',
      place:presence.label,activity:presence.activity};
    return this.recordActivity('window-bell-'+at+'-'+randomUUID(),JSON.stringify(signal),at);
  }
  hearOwnerBell(visit:string,now=Date.now()){
    return this.#transaction(()=>{
      const r=this.room(now),s=r.scene;
      if(r.id!==visit||r.target!=='desktop'||!s||s.error||now-s.observedAt>12000)return false;
      if(s.pending){
        if(!this.#db.prepare('INSERT OR IGNORE INTO applied VALUES (?)').run('owner-window-return:'+visit).changes)return false;
      }else{
        const p=s.presence;
        if(!p.atDesktop||p.supportId!=='desktop-chair'||p.moving)return false;
        const last=this.#windowSignals(now).at(-1);
        if(last?.actor==='owner'&&now-Date.parse(last.at)<5000)return false;
      }
      return this.#recordWindowSignal('owner',s.presence,now);
    });
  }
  claimHouseKnock(id:string,focus:number,now=Date.now()){
    return this.#transaction(()=>{
      const room=this.room(now),scene=room.scene;
      if(room.id!==id||room.target!=='desktop'||!scene?.presence.atDesktop||scene.presence.supportId!=='desktop-chair'||
        scene.pending||scene.presence.moving||scene.error||now-scene.observedAt>12000||this.initiativeStatus({focus},now)!=='ready')return false;
      if(!this.#db.prepare('INSERT OR IGNORE INTO applied VALUES (?)').run('house-knock:'+id).changes)return false;
      this.#recordWindowSignal('companion',scene.presence,now);
      return true;
    });
  }
  stopAppointmentVisit(id:string,now:number){
    return this.#transaction(()=>{
      const room=this.room(now);
      if(room.id!==id||!id.startsWith('appointment-visit-')||!room.scene?.pending)return;
      this.#setState('room.v1',{...room,id:'closed-'+id,lastTick:now,scene:{...room.scene,pending:false}});
    });
  }
  startWorksite(id:string,visit:string){
    return this.#transaction(()=>{
      const r=this.room(),site=r.scene?.worksite;
      if(!site||site.id!==id||r.id!==visit||site.phase!=='arrived'||r.scene!.presence.moving)return false;
      site.phase='working';this.#setState('room.v1',r);return true;
    });
  }
  finishWorksite(id:string){
    this.#transaction(()=>{
      const r=this.room(),scene=r.scene;
      if(scene?.worksite?.id!==id)return;
      delete scene.worksite;scene.pending=false;r.id='closed-'+r.id;
      this.#setState('room.v1',r);
    });
  }
  walkRoom(p:Point,id:string,now=Date.now()){
    return this.#transaction(()=>{const r=guidedVisit(walkTo(this.room(now),p,id,now),now);this.#setState('room.v1',r);return r;});
  }
  placeFurniture(id:Furniture,p:Point,now=Date.now()){
    return this.#transaction(()=>{const r=guidedVisit(relocate(this.room(now),id,p,now),now);this.#setState('room.v1',r);return r;});
  }
  tickRoom(now=Date.now()){
    const r=this.room(now);
    if(r.id==='home'||now-r.lastTick<3000)return;
    if(r.scene&&!r.scene.pending&&!r.sleepUntil){
      const activity=houseActivity(r,r.scene.presence.activity,now);
      if(activity!=='reading'&&activity!=='painting')return;
    }
    this.#transaction(()=>{
      const before=this.room(now);if(now-before.lastTick<3000)return;
      if(before.sleepUntil)before.sleepUntil=Math.min(before.sleepUntil,this.sleepDeadline(now,before.started));
      const sleepingAtBed=before.sleepUntil>0&&before.scene?.observedTarget==='bed'&&!before.scene.pending&&!before.scene.error&&!before.scene.presence.moving;
      if(before.scene&&!sleepingAtBed&&(before.scene.pending||before.scene.error||before.scene.presence.moving||now-before.scene.observedAt>12000)){
        // A renderer shutdown, paused trip or open browser tab does not earn pages.
        if(before.scene.observedAt>=before.lastTick-12000)this.#setState('room.v1',{...before,lastTick:now});
        return;
      }
      const next=settleRoom(before,now);this.#setState('room.v1',next);
      if(next.scene&&!next.scene.pending&&!next.scene.error&&next.scene.observedTarget===next.target){
        if(next.pages>before.pages){
          const book=readingBook(next),finished=next.pages>=book.pages.length;
          this.#roomFact(next.id,finished?'finish':'progress','《'+book.title+'》'+(finished?'我读到最后一页了。':'我读到第 '+next.pages+' 页啦。')+' '+book.pages[next.pages-1],now);
        }
        if(before.sleepUntil&&next.awoke!==before.awoke)this.#roomFact(next.id,'finish','我醒啦。',next.awoke);
      }
      // Sleep already reached before shutdown can restore energy in real elapsed time.
      // Unobserved browsing, walking and work never receive that credit.
      if(before.sleepUntil&&(sleepingAtBed||!before.scene&&before.lastTick>=before.started+before.route.at(-1)!.ms)&&now-before.lastTick>120000){
        const life=this.#life(now),until=Math.min(before.sleepUntil,now),hours=Math.max(0,until-Math.max(life.at,before.lastTick))/3600000;
        // Older saves can have an arrived bed visit without a matching body sleep.
        if(hours>0&&!life.sleep&&!life.bedUntil)this.#saveLife({...advanceLife(life,now),energy:settleEnergy(life.energy,'sleeping',hours)});
      }
      if(before.sleepUntil&&next.awoke!==before.awoke)this.#wakeAtBed(before,now);
    });
  }
  roomActivity(now=Date.now(),r=this.room(now)):LifeActivity|undefined{
    if(r.id==='home')return;
    if(r.scene){
      if(now-r.scene.observedAt>12000)return r.scene.observedTarget==='bed'&&r.sleepUntil>now?'rest':undefined;
      const {moving}=r.scene.presence,activity=houseActivity(r,r.scene.presence.activity,now);
      if(moving)return 'leisure';
      if(activity==='working')return 'work';
      if(activity==='reading'||activity==='painting'||activity==='searching-archive'||activity==='returning-archive')return 'explore';
      if(activity==='sleeping')return 'rest';
      if(activity==='resting')return 'quiet';
      if(activity==='sitting'||activity==='leisure')return 'leisure';
      return;
    }
    const pose=roomPose(r,now);
    if(pose.moving)return 'leisure';
    if(pose.activity==='sleeping')return 'rest';
    if(pose.activity==='reading'||pose.activity==='painting')return 'explore';
    if(pose.activity==='sitting'||pose.activity==='resting')return 'leisure';
    if(pose.activity.startsWith('finished-'))return 'quiet';
  }
  allowsInitiative(focus?:number){
    return this.initiativeStatus({focus})!=='stale';
  }
  initiativeStatus(source:{id?:string;kind?:string;at?:string;opening?:boolean;invitationOf?:string;invitationUntil?:number;company?:string|null;share?:unknown;focus?:number;careId?:string;careRevision?:number},now=Date.now(),channel=this.channel){
    const m=this.#meta(channel);
    // An agreed return still belongs to its conversation after quiet time.
    // Spontaneous invitations from before the boundary are superseded.
    if(m.ownerContact?.mode==='space')return source.id?.startsWith('house-return-')?'quiet':'stale';
    if(source.focus!==undefined&&source.focus!==m.focus)return 'stale';
    if(source.invitationOf&&((source.invitationUntil??0)<=now||!source.company||
      source.company!==followupMotive(this.#currentAffect(now),this.life(now))))return 'stale';
    // A disconnected channel can still have the same focus tomorrow. A casual
    // invitation belongs to the moment it was written, even if based on a find.
    // Legacy standalone shares, due care, and requested returns keep their own timing.
    if(source.kind==='initiative'&&!source.careId&&(source.opening||!source.share)&&!source.id?.startsWith('house-return-')&&
      topicRecency(source.at,now)==='past')return 'stale';
    if(source.careId){
      const care=this.entry(source.careId);
      if(care?.status!=='pending'||!care.care||Date.parse(care.care.expiresAt)<=now||
        source.careRevision!==undefined&&care.revision!==source.careRevision)return 'stale';
      if(care.care.mode==='later'&&care.care.notBefore&&Date.parse(care.care.notBefore)>now)return 'quiet';
    }
    return quietAt(m.settings,now)?'quiet':'ready';
  }
  #contactCursor(m:Meta){
    if(m.contactThrough===undefined&&!m.ownerContact)return;
    // Redaction keeps event order. Older accounts identify the same event by ID.
    return this.#db.prepare("SELECT seq,json_extract(body,'$.at') AS at FROM events WHERE seq=? OR id=?")
      .get(m.contactThrough??null,m.ownerContact?.sourceId??null) as EventOrder|undefined;
  }
  #advanceContact(m:Meta,wish:ContactWish,sources:(Event|undefined)[]){
    if(containsPrivateCredential(wish.quote))return false;
    const owners=sources.filter((e):e is Event=>e?.kind==='owner'&&!e.touch&&e.text.includes(wish.quote));
    const source=owners.sort(compareOwnerTime).at(-1),prior=this.#contactCursor(m);
    if(!source||prior&&compareOwnerTime(source,prior)<=0)return false;
    m.ownerContact={...wish,sourceId:source.id,at:source.at};m.contactThrough=source.seq;
    return true;
  }
  commitOwnerContact(wish:ContactWish,inputIds:string[]){
    // QQ history can arrive late. Compare when the owner spoke, using receipt order within QQ's second precision.
    this.#transaction(()=>{const m=this.#meta();
      if(this.#advanceContact(m,wish,inputIds.map(id=>this.event(id)))){m.revision++;this.#save(m);}
    });
  }
  commitPerspective(value:Perspective|null|undefined,sources:string[],focus:number,at:string){
    if(sources.some(id=>id.startsWith('work-state-')||!!workNoticeReference(id)))return;
    const next=validatePerspective(value);if(!next)return;
    return this.#transaction(()=>{const m=this.#meta();if(m.focus!==focus)return;
      const events=sources.map(id=>this.event(id));
      if(!sources.length||events.some(e=>!e)||!Number.isFinite(Date.parse(at)))throw Error('memory_source_invalid');
      const ownerSources=events.filter(e=>e?.kind==='owner');
      // Older accepted stances also carried contact. A background/legacy stance can only
      // attribute the latest owner's turn. A new accepted owner verdict uses commitOwnerContact.
      const latest=next.contact?this.#db.prepare("SELECT id FROM events WHERE redacted=0 AND json_extract(body,'$.kind')='owner' ORDER BY seq DESC LIMIT 1").get():undefined;
      const changed=next.contact&&latest?.id===ownerSources.at(-1)?.id&&this.#advanceContact(m,next.contact,ownerSources);
      const update={cause:next.cause,attention:next.attention,stance:next.stance,...(next.topic?{topic:next.topic}:{}),sourceIds:[...new Set(sources)].slice(-4),at};
      if(!changed&&JSON.stringify(m.perspective)===JSON.stringify(update))return;
      m.perspective=update;
      if(next.topic&&ownerSources.length)this.#setState('dialog.topic.'+this.channel,{state:next.topic,seq:ownerSources.at(-1)!.seq});
      m.revision++;this.#save(m);
    });
  }
  status(){const m=this.#meta();return {personaVersion:PERSONA_VERSION,personaSha:PERSONA_SHA,perspective:this.#personalPerspective(m),ownerContact:m.ownerContact??null,life:this.life(),cycle:m.cycle,experienceWrites:m.writes,lastOwnerAt:m.lastOwnerAt,
    cycleTokenUpperBound:m.cycleTokens,windowTokenUpperBound:this.windowTokens,tokenMeasure:'utf8_bytes_upper_bound',focus:m.focus,feeling:this.feeling(),
    counts:{experience:this.entries('experience').length,important:this.entries('important').filter(e=>e.status==='pending').length,ordinary:this.entries('ordinary').length},settings:m.settings};}
  setting(patch:Partial<Settings>){return this.#transaction(()=>{
    for(const k of ['quietStart','quietEnd'] as const)if(patch[k]!==undefined&&patch[k]!==null&&!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(patch[k]!))throw Error('memory_time_invalid');
    const m=this.#meta();m.settings={...m.settings,...patch};m.revision++;this.#save(m);
  });}
  recentEvents(after=0,limit=12,through=Number.MAX_SAFE_INTEGER){return this.#events(after,limit,through).map(e=>this.#contextEvent(e));}
  deliveryFacts():DeliveryFact[]{
    return this.#db.prepare("SELECT body FROM events WHERE redacted=0 AND id LIKE 'activity-delivery-%' ORDER BY seq DESC LIMIT 4").all().reverse().flatMap<DeliveryFact>(row=>{
      const event=parse<Event>(row);
      try{
        const d=JSON.parse(event.text);if(typeof d.inputId!=='string')return [];
        const fact:DeliveryFact={inputId:d.inputId,delivery:String(d.delivery),at:event.at,...(typeof d.error==='string'?{error:d.error}:{})};
        if(d.delivery==='limited'&&typeof d.faultNotice==='string')return [{...fact,processing:'not_completed',faultNotice:d.faultNotice,noticeAvailableAt:d.channel==='qq'?'qq_sender_readback':'local_conversation'}];
        return d.replyDelivered===false?[{...fact,replyDelivered:false}]:[];
      }catch{return [];}
    });
  }
  effectFacts(inputIds:string[]){
    const sources=new Set(inputIds);
    return this.entries().filter(e=>e.kind!=='method'&&!e.id.startsWith('archive-')&&e.sources.some(id=>sources.has(id)))
      .map(({id,zone,text,status,dueAt,reminded,revision,sources})=>({id,zone,text,status,dueAt,reminded,revision,sources}));
  }
  recentConversation(channel:'local'|'qq'){
    return this.#db.prepare("SELECT e.seq,e.body FROM events e JOIN event_channels c ON c.id=e.id WHERE c.channel=? AND e.redacted=0 AND json_extract(e.body,'$.kind') IN ('owner','assistant') ORDER BY "+newestEventFirst+" LIMIT 8").all(channel).reverse()
      .map(r=>this.#contextEvent({...parse<Event>(r),seq:Number(r.seq)}))
      .map(e=>({id:e.id,role:e.kind==='owner'?'user' as const:'assistant' as const,content:e.text.slice(0,640),at:e.at}));
  }
  awareness(now=Date.now()){
    const events=this.#db.prepare("SELECT e.seq,e.body,coalesce(c.channel,'legacy') AS channel FROM events e LEFT JOIN event_channels c ON c.id=e.id WHERE e.redacted=0 ORDER BY "+newestEventFirst+" LIMIT 40").all().reverse().map(r=>({...this.#contextEvent({...parse<Event>(r),seq:Number(r.seq)}),channel:String(r.channel)}));
    const row=this.#db.prepare("SELECT e.seq,e.body,coalesce(c.channel,'legacy') AS channel FROM events e LEFT JOIN event_channels c ON c.id=e.id WHERE e.redacted=0 AND json_extract(e.body,'$.kind')='owner' ORDER BY "+newestEventFirst+" LIMIT 1").get();
    const owner=row?{...this.#contextEvent({...parse<Event>(row),seq:Number(row.seq)}),channel:String(row.channel)}:undefined;
    const m=this.#meta();
    return {perspective:this.#personalPerspective(m,now),ownerContact:m.ownerContact?.mode??null,focus:m.focus,owner,events:events.filter(e=>e.kind!=='tool'||e.id.startsWith('activity-')).slice(-12).map(e=>({...e,text:e.text.slice(0,320)})),temporal:temporalFacts(owner&&!events.some(e=>e.id===owner.id)?[owner,...events]:events,this.entries('important'),now)};
  }
  get lastSequence(){return Number(this.#db.prepare('SELECT coalesce(max(seq),0) AS n FROM events').get()!.n);}
  snapshot(query='',inputIds:string[]=[],historyAfter?:number,methodsEnabled=true):MemorySnapshot{
    const m=this.#meta(),all=this.entries(),summaryAllowed=historyAfter===undefined||m.summarySources.every(id=>(this.event(id)?.seq??0)>historyAfter),recent=this.#events(Math.max(m.summaryCursor,historyAfter??0)).map(e=>e.kind==='owner'&&inputIds.includes(e.id)?e:this.#contextEvent(e));
    const shared=this.#db.prepare("SELECT e.seq,e.body FROM events e JOIN event_channels c ON c.id=e.id WHERE e.redacted=0 AND c.channel IN ('local','qq','activity') ORDER BY "+newestEventFirst+" LIMIT 40").all().reverse().map(r=>this.#contextEvent({...parse<Event>(r),seq:Number(r.seq)}));
    const identity=this.channel==='legacy'?this.#identityBindings():identityBindings(shared);
    // Thoughts, routing decisions and delivery diagnostics are archived, but
    // none of them prove she went somewhere or acted there.
    const lastReply=shared.findLast(e=>e.kind==='assistant')?.seq??0;
    const activities=shared.filter(e=>e.kind==='tool'&&e.id.startsWith('activity-')&&
      !/^activity-(?:attention-|work-review-|delivery-)/.test(e.id)&&
      (!inputIds.length||m.ownerContact?.mode==='space'||e.seq>lastReply||memoryRelevance(query,e.text)>0.4)).slice(-4);
    const score=(e:Entry)=>recallScore(query,e,this.recallStrength(e));
    const methods=methodsEnabled?this.selectedMethods(query):[];
    const ordinary=[...all.filter(e=>e.zone==='ordinary'&&e.kind!=='method'&&e.kind!=='interest').sort((a,b)=>score(b)-score(a)||b.at.localeCompare(a.at)).slice(0,8),...methods.map(m=>this.entry(m.id)!)];
    const important=all.filter(e=>e.zone==='important'&&e.status==='pending').sort((a,b)=>(a.dueAt??'z').localeCompare(b.dueAt??'z'));
    // In solitude she can browse her interests. During conversation an interest
    // gets attention when the owner's words bring it up; all remain searchable.
    const interests=this.matchingInterests(query,all);
    const selected=[...all.filter(e=>e.zone==='experience'),...important.slice(0,30),...ordinary,...interests];
    // Resolve the owner's selected card in the live archive again. Store the
    // pointer on the turn so a correction or deletion can never replay stale text.
    const selectedTurn=recent.filter(e=>e.kind==='owner').slice(-3).findLast(e=>!!e.archiveRef);
    const selectedSource=selectedTurn?.archiveRef&&this.archiveSource(selectedTurn.archiveRef);
    const archiveSelection=selectedSource&&{...selectedSource,attachedTo:selectedTurn!.id,...archiveExcerpt(selectedSource.text,query)};
    const sourceIds=[...new Set([...recent.map(e=>e.id),...activities.map(e=>e.id),...selected.flatMap(e=>e.sources),...(selectedSource&&selectedSource.kind!=='entry'?[selectedSource.id]:[]),...(summaryAllowed?m.summarySources.slice(-20):[])])].filter(id=>!!this.event(id));
    const feeling=this.feeling();
    const topic=this.#stateValue<{state:'parked'|'open';seq:number}>('dialog.topic.'+this.channel);
    const touchedWhileParked=topic?.state==='parked'&&inputIds.some(id=>this.event(id)?.touch);
    const dialogue=touchedWhileParked?recent.filter(e=>e.seq>=topic!.seq):recent;
    const firstInput=dialogue.find(e=>inputIds.includes(e.id));
    let previous=firstInput&&dialogue.findLast(e=>e.seq<firstInput.seq&&e.kind!=='tool');
    if(firstInput&&!previous&&m.summaryCursor>(historyAfter??0)&&!touchedWhileParked){
      // Compaction is not a topic change. The last delivered share can be
      // the final event just outside the current conversation window.
      const row=this.#db.prepare("SELECT e.seq,e.body FROM events e JOIN event_channels c ON c.id=e.id WHERE c.channel=? AND e.redacted=0 AND e.seq>? AND e.seq<? AND json_extract(e.body,'$.kind')!='tool' ORDER BY e.seq DESC LIMIT 1").get(this.channel,historyAfter??0,firstInput.seq);
      if(row)previous={...parse<Event>(row),seq:Number(row.seq)};
    }
    const precedingInitiative=previous?.kind==='assistant'&&previous.id.startsWith('attention-')?previous.id:undefined;
    const data={cycle:m.cycle,...(archiveSelection?{archiveSelection}:{}),lasting:this.#journal.context(Date.now(),query),conversationTopic:topic?.state,experienceSlotsRemaining:2-m.writes,settings:m.settings,experiences:selected.filter(e=>e.zone==='experience'),
      matters:selected.filter(e=>e.zone==='important'),additionalMatterCount:Math.max(0,important.length-30),ordinary:ordinary.map(e=>{if(e.kind!=='method')return {...e,archive:this.#archivePointer(e)};const {text,...method}=e;return method;}),conversationSummary:summaryAllowed?this.#personalSummary(m):'',
      recentWakeReceipts:this.wakes().slice(-6).map(({id,items,stage,createdAt})=>({id,items,stage,createdAt})),
      currentInputSources:inputIds,sourceCatalog:recent.slice(-20).map(e=>({id:e.id,kind:e.kind,at:e.at,...(e.kind==='assistant'?{excerpt:e.text.slice(0,100)}:{})})),
      recentActivities:activities.map(({id,text,at})=>({id,text,at})),interests,selfReserve:this.reservePerception(),life:this.life(),temporal:temporalFacts(shared.length?shared:recent,important,Date.now(),m.lastOwnerAt),lastUserAt:m.lastOwnerAt,feeling,perspective:this.#personalPerspective(m),ownerContact:m.ownerContact?.mode??null,participants:identity};
      return {cycle:m.cycle,focus:m.focus,revision:m.revision,feeling,lastOwnerAt:m.lastOwnerAt,ownerContact:m.ownerContact,sourceIds,inputIds,identity,methodIds:methods.map(m=>m.id),...(precedingInitiative?{precedingInitiative}:{}),
      versions:Object.fromEntries([...selected.map(e=>[e.id,e.revision]),...(selectedSource?.kind==='entry'?[[selectedSource.id,selectedSource.revision]]:[])]),text:JSON.stringify(data),
      history:dialogue.filter(e=>e.kind!=='tool').map(e=>({role:e.kind==='owner'?'user':'assistant',content:e.touch?'[桌面触觉记录 '+e.touch.at+'] '+e.text:e.text,at:e.at,feeling:e.feeling,memory:e.memory,images:e.images,...(e.touch?{touch:e.touch}:{})}))};
  }
  validate(ops:MemoryOp[],snapshot:MemorySnapshot){
    if(!Array.isArray(ops)||ops.length>6)throw Error('memory_operations_invalid');
    if(ops.some(op=>op.action==='forget')&&ops.length!==1)throw Error('memory_operations_invalid');
    const m=this.#meta();let writes=0;const changed=new Set<string>();
    for(const op of ops){
      if(!op||!['experience','important','ordinary'].includes(op.zone)||!['remember','update','forget','complete','cancel'].includes(op.action)||
        Object.keys(op).some(k=>!['zone','action','id','text','impact','dueAt','sourceIds','method','care','appointment','kind'].includes(k)))throw Error('memory_operations_invalid');
      if(op.kind!==undefined&&(op.kind!=='interest'||op.zone!=='ordinary'||!['remember','update'].includes(op.action)))throw Error('memory_interest_invalid');
      if(!Array.isArray(op.sourceIds)||!op.sourceIds.length||op.sourceIds.length>12||op.sourceIds.some(s=>typeof s!=='string'||!snapshot.sourceIds.includes(s)||!this.event(s))||
        !op.sourceIds.some(id=>{
          if(!snapshot.inputIds.includes(id))return false;
          const source=this.event(id);
          if(source?.kind==='owner')return true;
          // Interest formation is also invoked by the host after she personally reads, visits or plays.
          return op.kind==='interest'&&source?.kind==='tool'&&id.startsWith('activity-')&&!/^(?:activity-work-|activity-codex-|activity-delivery-)/.test(id);
        }))throw Error('memory_source_invalid');
      const old=op.id?this.entry(op.id):undefined;
      if(op.kind==='interest'&&old&&old.kind!=='interest')throw Error('memory_interest_invalid');
      if(op.action==='remember'){if(op.id)throw Error('memory_new_id_forbidden');}
      else if(!old||old.zone!==op.zone||snapshot.versions[old.id]!==old.revision||changed.has(old.id))throw Error('memory_revision_conflict');
      if(old)changed.add(old.id);
      if((op.care!==undefined||old?.kind==='care')&&op.dueAt!=null)throw new ModelValidationError('memory_care_invalid',[{field:'memory[].dueAt / care',reason:'关怀的时间窗口由 care 保存，同一项的 dueAt 应为 null。主人明确要求定时提醒时，使用独立的 important 提醒，只填 dueAt，不填 care。'}]);
      if(op.care!==undefined){
        const issue=op.zone!=='important'||!['remember','update'].includes(op.action)||old&&old.kind!=='care'
          ?{field:'memory[].zone / action / care',reason:'只在新建或修改 important 关怀事项时填写 care。请沿用对应的关怀记录，已有其他用途的事项保持原状。'}
          :careIssue(op.care);
        if(issue)throw new ModelValidationError('memory_care_invalid',[issue]);
      }
      if(op.appointment!==undefined){
        const a=op.appointment;
        if(!a||op.zone!=='important'||!['remember','update'].includes(op.action)||!op.dueAt||op.care||op.kind||old&&old.kind!=='appointment'||
          !Object.hasOwn(a,'destination')||a.destination!==null&&(typeof a.destination!=='string'||!Object.hasOwn(homeSites,a.destination))||!textOK(a.acceptance,400)||
          Object.keys(a).some(k=>k!=='destination'&&k!=='acceptance'))throw Error('memory_appointment_invalid');
        if(!op.sourceIds.some(id=>snapshot.inputIds.includes(id)&&this.event(id)?.kind==='owner'))throw Error('memory_source_invalid');
      }
      if(old?.kind==='appointment'&&op.action==='update'&&(!op.appointment||old.status!=='pending'))throw Error('memory_appointment_invalid');
      if(old?.kind==='appointment'&&op.action==='complete')throw Error('memory_appointment_settled_by_receipt');
      if(op.method!==undefined&&(!(op.action==='update'&&old?.kind==='method')||!validMethod(op.method)))throw Error('memory_method_invalid');
      if(op.action==='update'&&old?.kind==='method'&&!validMethod(op.method))throw Error('memory_method_invalid');
      if(!['remember','update'].includes(op.action)&&(op.text!==undefined||op.impact!==undefined||op.dueAt!==undefined))throw Error('memory_operations_invalid');
      if(['remember','update'].includes(op.action)){
        if(!textOK(op.method?methodText(op.method):op.text,old?.kind==='method'?2400:op.zone==='experience'?120:400))throw Error('memory_text_invalid');
        assertIdentityText(op.method?methodText(op.method):op.text!,snapshot.identity,snapshot.inputIds.map(id=>this.event(id)?.text??'').join('\n'));
        if(op.zone==='experience'){
          if(!textOK(op.impact,160)||snapshot.cycle!==m.cycle)throw Error('memory_experience_invalid');writes++;
        }else if(op.impact!==undefined)throw Error('memory_impact_invalid');
      }
      if(['complete','cancel'].includes(op.action)&&(op.zone!=='important'||old?.status!=='pending'))throw Error('memory_completion_invalid');
      if(op.dueAt!==undefined&&op.dueAt!==null){
        if(op.zone!=='important'||!validDatedInstant(op.dueAt))throw Error('memory_time_invalid');
        if(['remember','update'].includes(op.action)&&Date.parse(op.dueAt)<Date.now()-60000)throw Error('memory_time_in_past');
      }
    }
    if(m.writes+writes>2)throw Error('memory_experience_quota');
  }
  validateRequest(ops:MemoryOp[]|undefined,snapshot:MemorySnapshot,_ownerText:string,reply=''){
    if(!ops)throw Error('memory_array_required');
    this.validate(ops,snapshot);
    if(ops.some(op=>op.appointment&&!reply.includes(op.appointment.acceptance)))throw Error('memory_appointment_acceptance_missing');
    // Timestamp syntax and revision/source safety belong here. Temporal meaning
    // belongs to the shared operation review: a second clause-regex clock cannot
    // distinguish parallel times from an explicit "after the first reminder".
  }
  apply(id:string,ops:MemoryOp[],snapshot:MemorySnapshot){return this.#transaction(()=>{
    if(this.#db.prepare('SELECT 1 FROM applied WHERE id=?').get(id))return;
    this.validate(ops,snapshot);let m=this.#meta();
    ops.forEach((op,i)=>{
      const old=op.id?this.entry(op.id):undefined;this.#archive('mutation',old??op);
      if(op.action==='forget'){
        // The entry and its completion history refer to the same matter. Two
        // separate facts can have the same utterance as their source.
        const archiveParent=(id:string)=>id.match(/^archive-(.+)-\d+$/)?.[1];
        const origin=archiveParent(old!.id)??old!.id;
        for(const e of this.entries())if(e.id===origin||archiveParent(e.id)===origin)this.#db.prepare('UPDATE entries SET active=0 WHERE id=?').run(e.id);
        for(const s of old!.sources)this.#db.prepare(`UPDATE events SET redacted=1 WHERE id IN (?,?) OR
          (json_extract(body,'$.kind')='assistant' AND EXISTS (SELECT 1 FROM json_each(body,'$.memory') op,json_each(op.value,'$.sourceIds') source WHERE source.value=?))`).run(s,'reply-'+s,s);
        m.summary='';m.summarySources=[];m.summaryCursor=0;
        if(m.perspective?.sourceIds.some(s=>old!.sources.includes(s)))delete m.perspective;
        if(m.ownerContact&&old!.sources.includes(m.ownerContact.sourceId)&&!this.entries().some(e=>e.sources.includes(m.ownerContact!.sourceId))){
          const fence=[this.#contactCursor(m),...snapshot.inputIds.map(id=>this.event(id))].filter((e):e is EventOrder=>!!e).sort(compareOwnerTime).at(-1);
          m.contactThrough=fence?.seq;
          delete m.ownerContact;
        }
        this.#journal.forget([old!.id,...old!.sources]);
        for(const row of this.#db.prepare("SELECT id,body FROM meta WHERE id LIKE 'channel:%'").all()){
          const state=parse<any>(row);state.summary='';state.summarySources=[];state.summaryCursor=0;
          this.#db.prepare('UPDATE meta SET body=? WHERE id=?').run(JSON.stringify(state),row.id);
        }
      }else{
        const e:Entry={...((op.kind==='interest'||old?.kind==='interest')?{kind:'interest' as const}:{}),...(old?.kind==='method'?{kind:old.kind,method:op.method??old.method,jobId:old.jobId,replaceId:old.replaceId}:{}),id:old?.id??'m-'+digest(id+'-'+i),zone:op.zone,text:op.method?methodText(op.method):op.text??old!.text,impact:op.impact??old?.impact,
          sources:[...new Set([...(old?.sources??[]),...op.sourceIds])],revision:(old?.revision??0)+1,at:new Date().toISOString(),
          ...(op.zone==='important'?{status:op.action==='complete'?'completed':op.action==='cancel'?'cancelled':'pending',dueAt:op.dueAt===undefined?old?.dueAt??null:op.dueAt}: {})};
        const care=op.care?careTimes(op.care):old?.care;
        if(care){
          e.kind='care';
          // Editing what she remembers cannot undo the channel's delivery receipt.
          e.care=old?.care?.contactId?{...care,contactId:old.care.contactId,notBefore:null}:care;
          if(op.action==='update'&&old?.status)e.status=old.status;
        }
        if(op.appointment||old?.appointment){
          e.kind='appointment';e.appointment=op.appointment??old!.appointment;
          if(e.dueAt)e.dueAt=new Date(e.dueAt).toISOString();
        }
        const careSource=op.care&&!old?op.sourceIds.find(id=>snapshot.inputIds.includes(id)&&this.event(id)?.kind==='owner'):undefined;
        const origin=careSource?this.#db.prepare('SELECT channel FROM event_channels WHERE id=?').get(careSource)?.channel:undefined;
        this.#put(e,origin==='qq'||origin==='local'?origin:this.channel);if(e.zone==='experience')m.writes++;
        if(e.kind!=='method')this.#saveStrength({...this.recallStrength(old??e),id:e.id,lastUsedAt:e.at});
        if(op.action==='complete'||op.action==='cancel')this.#put({...e,id:'archive-'+e.id+'-'+e.revision,zone:'ordinary',text:`${op.action==='complete'?'已完成':'已取消'}：${e.text}`,dueAt:undefined});
      }
    });m.revision++;this.#save(m);this.#db.prepare('INSERT INTO applied VALUES (?)').run(id);
  });}
  forget(id:string){const old=this.entry(id);if(!old)throw Error('memory_entry_missing');
    const source='forget-'+digest(id+Date.now());this.record(source,'owner','明确删除记忆 '+id,new Date().toISOString());
    const snap=this.snapshot(old.text,[source]);snap.versions[id]=old.revision;
    this.apply(source,[{zone:old.zone,action:'forget',id,sourceIds:[source]}],snap);
  }
  careIntents(){
    const rows=this.#db.prepare("SELECT e.body,r.channel FROM entries e LEFT JOIN entry_routes r ON r.id=e.id WHERE e.active=1 AND e.zone='important' AND json_extract(e.body,'$.kind')='care' AND json_extract(e.body,'$.status')='pending'").all();
    return rows.map(row=>({...parse<Entry>(row),route:row.channel==='qq'?'qq':'local'})).filter(e=>e.care);
  }
  // Background reviews may only settle/defer an existing sourced intention.
  // They cannot create a new memory, edit personality or authorize work.
  reviewCare(id:string,revision:number,action:'complete'|'cancel'|'defer'|'contact'|'release',reason:string,notBefore?:string|null,contactId?:string){return this.#transaction(()=>{
    const old=this.entry(id);if(old?.kind!=='care'||old.status!=='pending'||old.revision!==revision)return false;
    if(!textOK(reason,200))throw Error('care_review_invalid');
    if(action==='defer'&&notBefore!==null&&(!notBefore||!Number.isFinite(Date.parse(notBefore))||Date.parse(notBefore)>=Date.parse(old.care!.expiresAt)))throw Error('care_review_invalid');
    if(action==='contact'&&(!contactId||old.care!.contactId))return false;
    if(action==='release'&&(!contactId||old.care!.contactId!==contactId||this.event(contactId)))return false;
    const care={...old.care!};
    if(action==='defer'){care.notBefore=notBefore??null;care.mode=notBefore?'later':'next-meeting';}
    if(action==='contact'){care.contactId=contactId;care.notBefore=null;}
    if(action==='release'){delete care.contactId;care.notBefore=null;care.mode='next-meeting';}
    const next:Entry={...old,care,status:action==='complete'?'completed':action==='cancel'?'cancelled':'pending',revision:old.revision+1};
    this.#archive('care_review',{previous:old,action,reason,contactId});this.#put(next);
    const m=this.#meta();m.revision++;this.#save(m);return true;
  });}
  compressionPlan(now=Date.now(),historyAfter?:number):CompressionPlan|undefined{
    const m=this.#meta();if(!m.settings.compression||m.settings.paused||now<m.maintenanceAfter||m.maintenanceFailedRevision===m.revision)return;
    const events=this.#events(Math.max(m.summaryCursor,historyAfter??0)).map(e=>this.#contextEvent(e)),window=m.cycleTokens>=this.windowTokens;
    if(window||tokenBound(JSON.stringify(events))>16000){
      const chosen=window?events:events.slice(0,Math.max(0,events.length-8));if(!chosen.length)return;
      return {mode:window?'window':'history',revision:m.revision,cycle:m.cycle,cutoff:chosen.at(-1)!.seq,events:chosen,entries:[],previousSummary:historyAfter===undefined||m.summarySources.every(id=>(this.event(id)?.seq??0)>historyAfter)?this.#personalSummary(m):'',actualMemory:this.entries().slice(-40),participants:this.#identityBindings()};
    }
    for(const zone of ['experience','ordinary','methods'] as const){const entries=this.entries(zone==='methods'?'ordinary':zone).filter(e=>zone==='methods'?e.kind==='method':e.kind!=='method');
      if(entries.length>1&&tokenBound(JSON.stringify(entries))>(zone==='experience'?5000:12000))return {mode:zone,revision:m.revision,cycle:m.cycle,cutoff:0,events:[],entries:entries.slice(0,24),previousSummary:'',participants:this.#identityBindings()};
    }
  }
  // Recheck the current summary against the original batch, never against a
  // developer-written replacement. Old summaries/revisions remain untouched.
  summaryReviewPlan():CompressionPlan|undefined{
    const m=this.#meta();if(!m.summary||this.#personalSummary(m)!==m.summary)return;
    for(const row of this.#db.prepare('SELECT body FROM revisions ORDER BY id DESC').all()){
      const r=parse<any>(row);if(r.reason!=='compression'||r.value?.output?.summary!==m.summary||r.value?.plan?.cutoff!==m.summaryCursor)continue;
      const plan=r.value.plan as CompressionPlan;
      if(plan.events.some(e=>this.event(e.id)?.text!==e.text))return;
      return {...plan,revision:m.revision,cycle:m.cycle,mode:'history',actualMemory:this.entries().slice(-40)};
    }
  }
  compressionEvidence(plan:CompressionPlan){
    return plan.events.map(e=>{
      const delivery=this.event('activity-delivery-'+e.id);let failure:unknown;
      try{if(delivery)failure=JSON.parse(delivery.text);}catch{}
      const workId=e.text.match(/^\[(?:DSH|应用)工作 ([a-f0-9-]{36})\]/)?.[1]??e.id.match(/^work-([a-f0-9-]{36})-/)?.[1];
      return {id:e.id,kind:e.kind,...(workId?{workId}:{}),...(e.id.startsWith('reply-')?{replyTo:e.id.slice(6)}:{}),...(failure?{delivery:failure}:{})};
    });
  }
  validateCompression(output:unknown,plan:CompressionPlan):CompressionOutput{
    const v=output as CompressionOutput;
    if(!v||!validEmotion(v.emotion)||typeof v.summary!=='string'||v.summary.length>2200||!Array.isArray(v.groups))throw Error('model_output_invalid');
    const participants=plan.participants??this.#identityBindings();
    assertIdentityText(v.summary,participants);
    for(const group of v.groups){
      if(plan.mode==='methods'&&validMethod(group?.method))group.text=methodText(group.method);
      if(group&&typeof group.text==='string')assertIdentityText(group.text+' '+(group.impact??''),participants);
    }
    if(plan.entries.length){
      const ids:string[]=[];for(const g of v.groups){if(!g||!Array.isArray(g.ids)||!g.ids.length||!textOK(g.text,plan.mode==='methods'?2400:400)||(plan.mode==='experience'&&!textOK(g.impact,400))||(plan.mode==='methods'&&(g.ids.length!==1||!validMethod(g.method)||g.text!==methodText(g.method))))throw Error('model_output_invalid');ids.push(...g.ids);}
      if(plan.mode==='methods'&&tokenBound(JSON.stringify(v.groups.map(g=>g.method)))>=tokenBound(JSON.stringify(plan.entries.map(e=>e.method))))throw Error('model_output_invalid');
      if(JSON.stringify(ids.sort())!==JSON.stringify(plan.entries.map(e=>e.id).sort())||new Set(ids).size!==ids.length||tokenBound(JSON.stringify(v.groups))>=tokenBound(JSON.stringify(plan.entries)))throw Error('model_output_invalid');
      if(v.groups.some(g=>new Set(plan.entries.filter(e=>g.ids.includes(e.id)).map(e=>e.kind??'fact')).size>1))throw Error('memory_compression_mixed_kinds');
    }else if(!v.summary.trim()||v.groups.length)throw Error('model_output_invalid');
    return v;
  }
  compact(plan:CompressionPlan,output:CompressionOutput){return this.#transaction(()=>{
    this.validateCompression(output,plan);const m=this.#meta();if(m.revision!==plan.revision||m.cycle!==plan.cycle)return false;
    this.#archive('compression',{plan,output});
    if(plan.entries.length){for(const e of plan.entries)this.#db.prepare('UPDATE entries SET active=0 WHERE id=?').run(e.id);
      output.groups.forEach((g,i)=>{
        const old=plan.entries.find(e=>e.id===g.ids[0])!;
        const originals=plan.entries.filter(e=>g.ids.includes(e.id));
        const entry:Entry=plan.mode==='methods'?{...old,method:g.method,text:g.text,revision:old.revision+1}:
          old.kind==='interest'?{...old,text:g.text,sources:[...new Set(originals.flatMap(e=>e.sources))]}:
          {id:'c-'+digest(JSON.stringify(plan)+i),zone:plan.mode as Zone,kind:old.kind,text:g.text,impact:g.impact,sources:[...new Set(originals.flatMap(e=>e.sources))],revision:1,at:originals.map(e=>e.at).sort().at(-1)!};
        this.#put(entry);
        if(entry.kind==='interest')this.#linkInterests(originals,entry.id,entry.revision);
        if(plan.mode!=='methods'){
          const strengths=originals.map(e=>this.recallStrength(e));
          this.#saveStrength({id:entry.id,importance:Math.max(...strengths.map(s=>s.importance)),stabilityDays:Math.max(...strengths.map(s=>s.stabilityDays)),lastUsedAt:strengths.map(s=>s.lastUsedAt).sort().at(-1)!,uses:Math.max(...strengths.map(s=>s.uses))});
        }
      });
    }else{m.summary=output.summary;m.summaryCursor=plan.cutoff;this.#setState('personal-summary-through.'+this.channel,plan.cutoff);m.summarySources=[...new Set([...(plan.previousSummary?m.summarySources:[]),...plan.events.map(e=>e.id)])];}
    if(plan.mode==='window'){m.cycle++;m.writes=0;m.cycleTokens=Number(this.#db.prepare('SELECT coalesce(sum(tokens),0) AS n FROM events WHERE seq>?').get(plan.cutoff)!.n);}
    m.revision++;m.maintenanceAfter=Date.now()+10000;this.#save(m);return true;
  });}
  deferMaintenance(now=Date.now()){this.#transaction(()=>{const m=this.#meta();m.maintenanceAfter=now+60000;m.maintenanceFailedRevision=m.revision;this.#save(m);});}
  quiet(now=Date.now()){return quietAt(this.#meta().settings,now);}
  wakes():Wake[]{return this.#db.prepare("SELECT w.body FROM wakes w LEFT JOIN wake_routes r ON r.id=w.id WHERE coalesce(r.channel,'legacy')=?").all(this.channel).map(r=>parse<Wake>(r));}
  saveWake(wake:Wake){this.#db.prepare('INSERT OR REPLACE INTO wakes VALUES (?,?)').run(wake.id,JSON.stringify(wake));this.#db.prepare('INSERT OR IGNORE INTO wake_routes VALUES (?,?)').run(wake.id,this.channel);}
  validWake(wake:Wake){return wake.items.every(i=>{const e=this.entry(i.id);return e?.revision===i.revision&&e.status==='pending'&&(!e.reminded||e.reminded===wake.id);});}
  nextWake(now=Date.now(),inArchivedOutbox?:(id:string)=>boolean):Wake|undefined{
    if(this.quiet(now))return;
    const wakes=this.wakes(),held=new Set<string>();
    for(const wake of wakes){
      if(inArchivedOutbox?.(wake.id)){
        for(const item of wake.items)held.add(item.id+'@'+item.revision);
      }else if(['claimed','generated','failed'].includes(wake.stage)&&this.validWake(wake))return wake;
    }
    const items=this.entries('important').filter(e=>!held.has(e.id+'@'+e.revision)&&(this.#db.prepare('SELECT channel FROM entry_routes WHERE id=?').get(e.id)?.channel??'legacy')===this.channel&&e.kind!=='care'&&e.status==='pending'&&e.dueAt&&Date.parse(e.dueAt)<=now&&!e.reminded&&
      (e.kind!=='appointment'||this.#attendance(e))).slice(0,5);
    if(!items.length)return;
    const refs=items.map(e=>({id:e.id,revision:e.revision})),id='wake-'+digest(JSON.stringify(refs));
    if(wakes.some(w=>w.id===id))return; // Existing deliverable wakes were selected above.
    const wake:Wake={id,items:refs,stage:'claimed',createdAt:now,focus:this.#meta().focus};this.saveWake(wake);return wake;
  }
  settleWake(id:string,stage:Wake['stage']){this.#transaction(()=>{const w=this.wakes().find(w=>w.id===id);if(!w)return;
    this.saveWake({...w,stage});
    if(!['accepted','observed','unknown'].includes(stage))return;
    for(const i of w.items){
      const e=this.entry(i.id);if(e?.revision!==i.revision)continue;
      if(e.kind==='appointment'&&stage==='observed'){
        const receipt=appointmentReceiptId(e.id,e.revision),attendance=this.#attendance(e);if(!attendance)continue;
        const done:Entry={...e,status:'completed',attendance,reminded:id,revision:e.revision+1,at:new Date().toISOString(),sources:[...e.sources,receipt]};
        this.#archive('appointment_closed',{previous:e,receipt,wake:id});this.#put(done);
        this.#put({id:'archive-'+e.id+'-'+done.revision,zone:'ordinary',text:(attendance==='attended'?'已赴约：':'错过约定：')+e.text,at:done.at,sources:done.sources,revision:1});
        const m=this.#meta();m.revision++;this.#save(m);
      }else this.#put({...e,reminded:id});
    }
  });}
}
