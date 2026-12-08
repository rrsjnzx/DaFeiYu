import type {LocalLearning} from './local-learning.ts';
import {join} from 'node:path';
import {PersonaMemory,type Wake} from './memory-store.ts';
import {QqOutbox,type Delivery} from './qq-outbox.ts';
import {ModelBudget} from './state.ts';
import type {generateStructured} from './model.ts';
import {MemoryMaintenance} from './memory-maintenance.ts';

export class MemoryWorker {
  readonly budget:ModelBudget;lastError:string|null=null;
  suspended=false;
  residentMaintenance=false;
  #memory:PersonaMemory;#outbox:QqOutbox;#signal:AbortSignal;#maintenance:MemoryMaintenance;
  #controller?:AbortController;#busy=false;#retryAt=0;
  private learning?:LocalLearning;
  #priorWake?:(id:string)=>boolean;
  constructor(root:string,key:string,memory:PersonaMemory,outbox:QqOutbox,signal:AbortSignal,generate?:typeof generateStructured,learning?:LocalLearning,priorWake?:(id:string)=>boolean){
    this.#priorWake=priorWake;
    this.learning=learning;
    this.#memory=memory;this.#outbox=outbox;this.#signal=signal;
    this.budget=new ModelBudget(join(root,'private/persona/usage.json'));
    this.#maintenance=new MemoryMaintenance({memory,channel:'qq',folder:join(root,'private/persona/model'),key,budget:this.budget,generate});
  }
  get busy(){return this.#busy;}
  interrupt(){this.#controller?.abort();}
  async idle(){while(this.#busy)await new Promise(r=>setTimeout(r,10));}
  sync(){
    for(const w of this.#memory.wakes()){
      const row=this.#outbox.get(w.id);
      if(row&&['accepted','observed','unknown'].includes(row.state)&&w.stage!==row.state)this.#memory.settleWake(w.id,row.state as Wake['stage']);
      if(!this.#memory.validWake(w)&&row?.state==='prepared'){this.#outbox.cancelPrepared(w.id);this.#memory.settleWake(w.id,'cancelled');}
    }
  }
  canSend=(row:Delivery)=>{
    if(row.context.kind!=='reminder')return true;
    const w=this.#memory.wakes().find(w=>w.id===row.id);
    if(!w||!this.#memory.validWake(w)){this.#outbox.cancelPrepared(row.id);if(w)this.#memory.settleWake(w.id,'cancelled');return false;}
    return !this.suspended&&!this.#memory.quiet();
  };
  async tick(now=Date.now(),available=true){
    this.sync();if(!available||this.suspended||this.#busy||this.#signal.aborted||now<this.#retryAt)return;
    this.#busy=true;this.#controller=new AbortController();const signal=AbortSignal.any([this.#signal,this.#controller.signal]);
    let wake:Wake|undefined;
    try{
      wake=this.#memory.nextWake(now,this.#priorWake);
      if(wake){
        if(this.#outbox.get(wake.id))return;
        const current=await this.#maintenance.prepareReminder(wake,now,signal);
        if(!current)return;
        this.#outbox.enqueue(current.id,current.output!.reply,'chat',{kind:'reminder',wakeId:current.id});
      }else{
        if(this.residentMaintenance)return;
        if(!await this.#maintenance.runIdle(now,signal,this.learning))return;
      }
      this.lastError=null;
    }catch(e){
      this.lastError=signal.aborted?null:e instanceof Error&&/^[a-z0-9_]+$/.test(e.message)?e.message:'memory_background_failed';
      this.#retryAt=Date.now()+(signal.aborted?2000:60000);
      if(!signal.aborted){this.#memory.deferMaintenance();if(wake)this.#memory.settleWake(wake.id,'failed');}
    }finally{this.#controller=undefined;this.#busy=false;}
  }
}
