import {createHash} from 'node:crypto';
import {lstat,readdir,readFile,stat} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import type {PersonaMemory} from './memory-store.ts';

type RoleEvent = {seq:number;time:number;type:string;data:any};
const isPresetId=(id:unknown):id is string=>typeof id==='string'&&/^[a-z0-9][a-z0-9-]*$/.test(id);
type CompositionRow={name?:string;group?:boolean;disabled?:unknown;config?:unknown};

function roleSignatures(rows:unknown):string[][] {
  if(!Array.isArray(rows))return [];
  const result:string[][]=[];
  for(const row of rows as CompositionRow[]){
    // DSH interprets literal truthy values as disabled. Conditional rows still
    // require their complete persona text in the actual turn's system message.
    if(!row || (row.disabled&&!(typeof row.disabled==='object'&&'__jsExpr' in row.disabled)))continue;
    if(row.group===true){result.push(...roleSignatures(row.config));continue;}
    if(row.name!=='@deepseek-ai/dsh-persona')continue;
    const config=row.config as {prefix?:unknown;suffix?:unknown}|undefined;
    const parts=[config?.prefix,config?.suffix].filter((s):s is string=>typeof s==='string'&&!!s.trim()).map(s=>s.trim());
    if(parts.length)result.push(parts);
  }
  return result;
}

async function plain(path:string,kind:'file'|'directory'){
  const info=await lstat(path).catch((e:NodeJS.ErrnoException)=>{if(e.code!=='ENOENT'&&e.code!=='ENOTDIR')throw e;});
  return kind==='file'?info?.isFile():info?.isDirectory();
}

async function presetDirectory(home:string,preset:string){
  for(const name of ['.agent-presets','.agent-presets-disabled']){
    const base=join(home,name),dir=join(base,preset);
    if(await plain(base,'directory')&&await plain(dir,'directory')&&await plain(join(dir,'agent.cordis.yml'),'file'))return dir;
  }
}

// The outline is only a discovery hint. Verify the effective preset and a
// successful public answer in the native log. Forked/seeded history is excluded.
type Performance={preset:string;turn:number;seq:number;time:number;excerpt:string};
function performanceReader(initialPreset:unknown,expected:string,matches:(system:string)=>boolean,savedEnd?:number){
  let preset=initialPreset,activePreset:unknown,activeTurn:number|undefined,spoken='',verified=matches('');
  return ({type,data,seq,time}:RoleEvent):Performance|undefined=>{
    if(type==='agent-preset/selected'){if(preset!==data.agentPreset)verified=matches('');preset=data.agentPreset;return;}
    if(type==='turn/start'){activeTurn=data.turn;activePreset=preset;spoken='';return;}
    if(type==='system/message'){verified=matches(data.message.content.filter((b:{type:string})=>b.type==='text').map((b:{text:string})=>b.text).join('\n'));return;}
    if((type!=='assistant/message'&&type!=='turn/end')||activeTurn===undefined||data.turn!==activeTurn)return;
    if(type==='assistant/message'&&!data.interrupted){
      const line=data.message.content.filter((b:{type:string;text?:string})=>b.type==='text'&&b.text?.trim()).map((b:{text:string})=>b.text).join('').trim();
      if(line)spoken=[...line.slice(0,400)].slice(0,200).join('');
    }
    if(type==='turn/end'){
      const turn=activeTurn;
      activeTurn=undefined;
      if(spoken&&activePreset===expected&&data.reason.kind==='completed'&&(verified||seq===savedEnd))return {preset:expected,turn,seq,time,excerpt:spoken};
    }
  }
}
export function firstPerformance(initialPreset:unknown,events:readonly RoleEvent[],expectedPreset:string){
  const read=performanceReader(initialPreset,expectedPreset,()=>true);
  for(const row of events){const found=read(row);if(found)return found;}
}

export class DshRoleActivity{
  readonly harness:string;readonly home:string;
  private seen=new Map<string,string>();
  private performances=new Map<string,{role:string;excerpt:string;time:number;session:string;turn:number}>();
  constructor(harness:string,home=join(harness,'data')){this.harness=harness;this.home=home;}

  context(query:string,recentDialogue=''){
    if(!this.performances.size)return '';
    const performances=[...this.performances.values()].sort((a,b)=>b.time-a.time);
    const named=performances.find(p=>query.includes(p.role));
    const wantsLine=/(?:台词|原话|原句|[说讲唱]过什么|[听来念学背唱演]一句|怎么[说讲演唱]的|\b(?:quote|line from|what did .* say)\b)/iu.test(query);
    const asksAboutRole=/(?:角色扮演|那场戏|刚才演|刚[刚才]?忙什么|扮演|试演|戏[里中外])/u.test(query);
    if(!named&&!wantsLine&&!asksAboutRole)return '';
    const mentioned=named??performances.find(p=>recentDialogue.includes(p.role));
    const newest=performances[0]!;
    const selected=mentioned??(asksAboutRole&&Date.now()-newest.time<30*60000?newest:undefined);
    if(!selected)return '';
    // The persona remembers the performance. Its lines remain quotations and
    // are exposed for the current answer only when the owner asks for one.
    const {role,session,turn,time,excerpt}=selected;
    return JSON.stringify({role,session,turn,time,...(wantsLine?{excerpt}:{})});
  }

  private async openReader(){
    const require=createRequire(join(this.harness,'package.json'));
    const load=(name:string)=>import(pathToFileURL(require.resolve('@deepseek-ai/'+name)).href);
    const [{Context},{default:Persistence},{readPresetMetadata},{entryListSchema}]=await Promise.all([load('cordis'),load('dsh-session-persistence-jsonl'),load('dsh-agent-presets'),load('cordis-plugin-include')]);
    const yaml=require('js-yaml');
    const ctx=new Context();
    await ctx.plugin(Persistence,{root:join(this.home,'sessions')});
    function parse(text:string){
      try{return roleSignatures(yaml.load(text,{schema:entryListSchema}));}
      catch(error){if(error instanceof yaml.YAMLException)return [];throw error;}
    }
    return {storage:ctx.get('sessionPersistence'),readPresetMetadata,parse,close:()=>ctx.fiber.dispose()};
  }

  async sync(memory:PersonaMemory){
    const dir=join(this.home,'storages/session_projcache/sessions');
    let files;
    try{files=await readdir(dir,{withFileTypes:true});}
    catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT')return;throw e;}
    let reader:Awaited<ReturnType<DshRoleActivity['openReader']>>|undefined,error:unknown;
    const receipts:{id:string;text:string;at:string;name:string;revision:string}[]=[];
    try{
      for(const file of files){
        if(!file.isFile()||!file.name.endsWith('.json'))continue;
        try{
          const path=join(dir,file.name),info=await stat(path),revision=info.mtimeMs+'/'+info.size;
          if(this.seen.get(file.name)===revision)continue;
          const record=JSON.parse(await readFile(path,'utf8')).record;
          const preset=record?.rows?.agentPreset?.val,session=file.name.slice(0,-5);
          if(!isPresetId(preset)||record.identity.isSeeded||!record.rows.turnOutline?.val.turns.some((t:{response:string})=>t.response)){
            this.seen.set(file.name,revision);continue;
          }
          const id='activity-dsh-role-'+createHash('sha256').update(JSON.stringify([session,record.identity.createdAt])).digest('hex');
          const existing=memory.event(id),prior=existing&&JSON.parse(existing.text);
          const roleDir=await presetDirectory(this.home,preset);
          if(!roleDir&&prior?.preset!==preset){this.seen.set(file.name,revision);continue;}
          reader??=await this.openReader();
          const signatures=roleDir?reader.parse(await readFile(join(roleDir,'agent.cordis.yml'),'utf8')):[];
          if(!signatures.length&&prior?.preset!==preset){this.seen.set(file.name,revision);continue;}
          const handle=await reader.storage.open(session,'read');
          try{
            const header=handle.header;
            if(header.createdAt!==record.identity.createdAt||header.isSeeded||header.parentSession||header.origin==='subagent')continue;
            const read=performanceReader(header.agentPreset,preset,
              prompt=>signatures.some(parts=>parts.every(part=>prompt.includes(part))),prior?.preset===preset?prior.endSeq:undefined);
            let done:Performance|undefined,latest:Performance|undefined;
            for(let offset=0;;offset+=128){
              const {events}=await handle.read(offset,128);
              for(const event of events){const result=read(event);if(result){done??=result;latest=result;}}
              if(events.length<128)break;
            }
            // A checkpoint can beat the final log flush. Retry on the next turn.
            if(!done||!latest)continue;
            const metadata=roleDir&&await plain(join(roleDir,'preset.yml'),'file')?await reader.readPresetMetadata(roleDir):undefined;
            const role=String(prior?.role??metadata?.name??preset).slice(0,80);
            this.performances.set(id,{role,excerpt:latest.excerpt,time:latest.time,session,turn:latest.turn});
            if(existing){this.seen.set(file.name,revision);continue;}
            const fact={actor:'大肥鱼',activity:'在 DSH 会话中扮演角色',role,preset,session,turn:done.turn,endSeq:done.seq};
            receipts.push({id,text:JSON.stringify(fact),at:new Date(done.time).toISOString(),name:file.name,revision});
          }finally{await handle.close();}
        }catch(e){error=e;} // A stale record must not mask receipts from other sessions.
      }
      for(const r of receipts.sort((a,b)=>a.at.localeCompare(b.at))){
        memory.recordActivity(r.id,r.text,r.at);
        this.seen.set(r.name,r.revision);
      }
      if(error)throw error;
    }finally{if(reader)await reader.close();}
  }
}
