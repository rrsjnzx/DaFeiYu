import {CharacterTurn} from './character-turn.ts';
import {join} from 'node:path';
import {PersonaMemory,type Wake,type MemorySnapshot,type MemoryOp,type DesktopTouch,type ArchiveRef} from './memory-store.ts';
import {type Feeling,type generateStructured} from './model.ts';
import {MemoryMaintenance} from './memory-maintenance.ts';
import {PERSONA_TEXT,VOICE_TEXT} from './persona.ts';
import {ModelBudget,readJson,saveJson} from './state.ts';
import {LocalLearning,type LearningSignal} from './local-learning.ts';

import type {WorkConnection} from '../work/work-client.ts';

type Notice={id:string;conversation:string;at:string;output:Feeling&{reply:string};observedAt?:string};
export type PreparedMemory={snapshot:MemorySnapshot;ops:MemoryOp[];learning?:LearningSignal|null;work?:{id:string;label:string;engine?:string}};
// Delivery stays local; production passes the shared character store.
export class LocalMemory {
  readonly store:PersonaMemory;
  readonly learning:LocalLearning;
  readonly core:CharacterTurn;
  work?:WorkConnection;
  #folder:string;#maintenance:MemoryMaintenance;
  #notices:Notice[];#controller?:AbortController;#running?:Promise<void>;#retryAt=0;
  #changed:()=>void;#conversation:()=>string;#closed=false;
  suspended=false;lastError:string|null=null;
  constructor(folder:string,key:string,budget:ModelBudget,changed:()=>void,conversation:()=>string,generate?:typeof generateStructured,store?:PersonaMemory){
    this.#folder=folder;this.#changed=changed;this.#conversation=conversation;
    this.store=store??new PersonaMemory(join(folder,'memory.sqlite'),{initialFeeling:{emotion:'relaxed'}});
    this.learning=new LocalLearning(folder,this.store,key,budget,generate);
    this.core=new CharacterTurn(this.store,this.learning,join(folder,'model'));
    this.#maintenance=new MemoryMaintenance({memory:this.store,channel:'local',folder:join(folder,'model'),key,budget,generate});
    this.#notices=readJson(join(folder,'notices.json'),[]);
    for(const notice of this.#notices)this.#commitNotice(notice);
  }
  get busy(){return !!this.#running;}
  view(){const learning=this.learning.view();return {...this.store.status(),fixedPersona:PERSONA_TEXT,currentPersona:VOICE_TEXT,entries:this.store.entries(),learning,backgroundError:this.lastError};}
  notices(conversation:string){return structuredClone(this.#notices.filter(n=>n.conversation===conversation||!n.observedAt));}
  interrupt(){this.#controller?.abort();}
  async idle(){await this.#running;}
  async close(){this.#closed=true;this.interrupt();await this.idle();this.learning.close();this.store.close();}
  startTopic(){this.learning.startTopic();}
  setting(patch:unknown){
    if(!patch||typeof patch!=='object'||Array.isArray(patch)||Object.entries(patch).some(([k,v])=>!['reminders','compression','learning'].includes(k)||typeof v!=='boolean'))throw Error('local_setting_invalid');
    const {learning,...memory}=patch as Record<string,boolean>;
    this.interrupt();if(Object.keys(memory).length)this.store.setting(memory);if(learning!==undefined)this.learning.setting(learning);this.#retryAt=0;this.lastError=null;this.#changed();
  }
  prepare(id:string,text:string,at:string,images?:string[],touch?:DesktopTouch,archiveRef?:ArchiveRef){
    this.store.record(id,'owner',text,at,undefined,undefined,this.store.channel,images,touch,archiveRef);
    return this.core.prepare(id,text,at,this.work,{conversation:this.#conversation()});
  }
  commit(id:string,output:Feeling&{reply:string},prepared:PreparedMemory,at:string){this.core.commit(id,output,prepared,at);}
  observe(ids:unknown){
    if(!Array.isArray(ids)||ids.length>100||ids.some(id=>typeof id!=='string'))throw Error('local_notice_invalid');
    let changed=false;
    for(const n of this.#notices)if(ids.includes(n.id)&&!n.observedAt){n.observedAt=new Date().toISOString();this.store.settleWake(n.id,'observed');changed=true;}
    if(changed){saveJson(join(this.#folder,'notices.json'),this.#notices);this.#changed();}
  }
  #commitNotice(n:Notice){
    const wake=this.store.wakes().find(w=>w.id===n.id);if(!wake)return;
    this.store.settleWake(n.id,n.observedAt?'observed':'accepted');
    this.store.record(n.id,'assistant',n.output.reply,n.at,{emotion:n.output.emotion,affect:n.output.affect,face:n.output.face});
  }
  tick(now=Date.now(),available=true){
    if(this.#closed||this.#running||this.suspended||!available||now<this.#retryAt)return Promise.resolve();
    this.#controller=new AbortController();
    this.#running=this.#work(now,this.#controller.signal).finally(()=>{this.#controller=undefined;this.#running=undefined;});
    return this.#running;
  }
  async #work(now:number,signal:AbortSignal){
    let wake:Wake|undefined,worked=false;
    try{
      wake=this.work?.view().agency?.resident?undefined:this.store.nextWake(now);
      if(wake){
        worked=true;
        const prepared=await this.#maintenance.prepareReminder(wake,now,signal);
        if(!prepared)return;
        wake=prepared;
        signal.throwIfAborted();if(this.suspended||this.store.quiet(now)||!this.store.validWake(wake))return;
        const notice:Notice={id:wake.id,conversation:this.#conversation(),at:new Date().toISOString(),output:wake.output!};
        if(!this.#notices.some(n=>n.id===notice.id)){
          // Persist before publishing. Restart recovers this receipt, never sends again.
          this.#notices.push(notice);saveJson(join(this.#folder,'notices.json'),this.#notices);
        }
        this.#commitNotice(notice);
      }else{
        if(this.work?.character)return;
        worked=!!await this.#maintenance.runIdle(now,signal,this.learning);
        if(!worked)return;
      }
      this.lastError=null;
    }catch(e){
      worked=true;
      this.lastError=signal.aborted?null:e instanceof Error&&/^[a-z0-9_]+$/.test(e.message)?e.message:'local_memory_background_failed';
      this.#retryAt=Date.now()+(signal.aborted?1000:60000);
      if(!signal.aborted){this.store.deferMaintenance();if(wake)this.store.settleWake(wake.id,'failed');}
    }finally{if(worked)this.#changed();}
  }
}
