import {DatabaseSync} from 'node:sqlite';
import {existsSync} from 'node:fs';
import {join,toNamespacedPath} from 'node:path';
import {PersonaMemory} from './memory-store.ts';
import {PERSONA_SHA,PREVIOUS_PERSONA_HASHES,tokenBound} from './persona.ts';
import {verifiedRoleHistory} from './role-continuity.ts';
import {assertLiveProfile} from '../runtime/layout.ts';

const scoped=(s:any)=>Object.fromEntries(['summary','summarySources','summaryCursor','settings','maintenanceAfter','maintenanceFailedRevision'].filter(k=>s[k]!==undefined).map(k=>[k,s[k]]));

// One character database, two delivery channels. Legacy databases stay intact as
// provenance archives; the atomic marker prevents reimport after edits/forgetting.
export function characterMemory(root:string,channel:'local'|'qq'){
  assertLiveProfile(root);
  const file=join(root,'private/character/memory.sqlite');
  new PersonaMemory(file).close();
  const db=new DatabaseSync(toNamespacedPath(file));db.exec('PRAGMA busy_timeout=5000; BEGIN IMMEDIATE');
  try{
    if(!db.prepare("SELECT 1 FROM meta WHERE id='character-import-v1'").get()){
      const states:any[]=[],imports:any[]=[];
      const empty=JSON.parse(String(db.prepare("SELECT body FROM meta WHERE id='state'").get()!.body));
      for(const name of ['local','qq'])db.prepare('INSERT OR IGNORE INTO meta VALUES (?,?)').run('channel:'+name,JSON.stringify(scoped(empty)));
      for(const [entryChannel,relative] of [['local','emotion-dialog'],['qq','persona']] as const){
        const source=join(root,'private',relative,'memory.sqlite');if(!existsSync(source))continue;
        const old=new DatabaseSync(toNamespacedPath(source),{readOnly:true});old.exec('BEGIN');
        try{
          const read=(table:string)=>old.prepare('SELECT * FROM '+table).all() as any[];
          const meta=read('meta'),fixed=meta.find(r=>r.id==='persona');
          if(!fixed||![PERSONA_SHA,...PREVIOUS_PERSONA_HASHES].includes(JSON.parse(fixed.body).sha))throw Error('character_persona_conflict');
          const state=JSON.parse(meta.find(r=>r.id==='state').body),sequences=new Map<number,number>();states.push(state);
          for(const row of read('events')){
            const prior=db.prepare('SELECT seq,body FROM events WHERE id=?').get(row.id);
            if(prior&&prior.body!==row.body)throw Error('character_source_conflict');
            if(!prior){
              // Local sequence numbers remain stable for the existing learning topic.
              if(entryChannel==='local')db.prepare('INSERT INTO events VALUES (?,?,?,?,?)').run(row.seq,row.id,row.body,row.tokens,row.redacted);
              else db.prepare('INSERT INTO events(id,body,tokens,redacted) VALUES (?,?,?,?)').run(row.id,row.body,row.tokens,row.redacted);
              db.prepare('INSERT INTO event_channels VALUES (?,?)').run(row.id,entryChannel);
            }
            sequences.set(Number(row.seq),Number(db.prepare('SELECT seq FROM events WHERE id=?').get(row.id)!.seq));
          }
          for(const row of read('entries')){
            const prior=db.prepare('SELECT body FROM entries WHERE id=?').get(row.id);
            if(prior&&prior.body!==row.body)throw Error('character_entry_conflict');
            db.prepare('INSERT OR IGNORE INTO entries VALUES (?,?,?,?)').run(row.id,row.zone,row.body,row.active);
            db.prepare('INSERT OR IGNORE INTO entry_routes VALUES (?,?)').run(row.id,entryChannel);
          }
          for(const row of read('applied'))db.prepare('INSERT OR IGNORE INTO applied VALUES (?)').run(row.id);
          for(const row of read('wakes')){
            const prior=db.prepare('SELECT body FROM wakes WHERE id=?').get(row.id);
            if(prior&&prior.body!==row.body)throw Error('character_wake_conflict');
            db.prepare('INSERT OR IGNORE INTO wakes VALUES (?,?)').run(row.id,row.body);
            db.prepare('INSERT OR IGNORE INTO wake_routes VALUES (?,?)').run(row.id,entryChannel);
          }
          for(const row of read('revisions'))db.prepare('INSERT INTO revisions(body) VALUES (?)').run(row.body);
          const channelState=scoped(state);channelState.summaryCursor=sequences.get(state.summaryCursor)??0;
          db.prepare('INSERT OR REPLACE INTO meta VALUES (?,?)').run('channel:'+entryChannel,JSON.stringify(channelState));
          for(const row of meta.filter(r=>!['state','persona'].includes(r.id)))db.prepare('INSERT OR IGNORE INTO meta VALUES (?,?)').run(row.id,row.body);
          imports.push({channel:entryChannel,source,meta});
        }finally{old.exec('ROLLBACK');old.close();}
      }
      if(states.length){
        const base=states[0],latest=[...states].sort((a,b)=>(b.lastOwnerAt??'').localeCompare(a.lastOwnerAt??''))[0];
        const state={...base,feeling:latest.feeling,lastOwnerAt:latest.lastOwnerAt,cycle:Math.max(...states.map(s=>s.cycle)),
          writes:Math.min(2,states.reduce((n,s)=>n+s.writes,0)),cycleTokens:states.reduce((n,s)=>n+s.cycleTokens,0),
          focus:Math.max(...states.map(s=>s.focus)),revision:Math.max(...states.map(s=>s.revision))+1};
        db.prepare("UPDATE meta SET body=? WHERE id='state'").run(JSON.stringify(state));
      }
      const at=new Date().toISOString();
      db.prepare('INSERT INTO revisions(body) VALUES (?)').run(JSON.stringify({reason:'character_memory_merge',at,imports}));
      db.prepare("INSERT INTO meta VALUES ('character-import-v1',?)").run(JSON.stringify({at,channels:imports.map(i=>i.channel)}));
    }
    // Audited past events are ordinary memories with durable source evidence,
    // not fabricated growth experiences or a second prompt-only memory system.
    for(const fact of verifiedRoleHistory(root)){
      const marker='history-import:'+fact.id;if(db.prepare('SELECT 1 FROM meta WHERE id=?').get(marker))continue;
      const id='history:'+fact.id,at=fact.at+'T00:00:00+08:00',body={id,kind:'tool',text:JSON.stringify(fact),at};
      db.prepare('INSERT INTO events(id,body,tokens) VALUES (?,?,?)').run(id,JSON.stringify(body),tokenBound(JSON.stringify(body)));
      db.prepare('INSERT INTO event_channels VALUES (?,?)').run(id,'archive');
      const entry={id:'known-'+fact.id,zone:'ordinary',text:fact.summary,sources:[id],revision:1,at};
      db.prepare('INSERT INTO entries VALUES (?,?,?,1)').run(entry.id,entry.zone,JSON.stringify(entry));
      db.prepare('INSERT INTO meta VALUES (?,?)').run(marker,JSON.stringify({at:new Date().toISOString()}));
    }
    db.exec('COMMIT');
  }catch(e){db.exec('ROLLBACK');throw e;}finally{db.close();}
  return new PersonaMemory(file,{channel});
}
