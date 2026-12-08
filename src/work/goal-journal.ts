import {join} from 'node:path';
import {OWNER_QQ} from '../connections/qq-bindings.ts';
import {createHash} from 'node:crypto';
import {readJson,saveJson} from '../chat/state.ts';
import type {DshWork} from './dsh-work.ts';
import type {PersonaMemory} from '../chat/memory-store.ts';

type Goal={id:string;kind:'work'|'followup'|'care';sourceRefs:string[];goal:string;completionCriteria:string[];state:string;nextCheckAt:string|null;stopWhen:string|null;executor:string;evidenceRefs:string[];deliveryState:'none'|'pending'|'observed'};
type Event={id:string;kind:'changed'|'due'|'owner';subject:string;at:string;observedAt?:string};
type State={version:1;goals:Goal[];events:Event[];owner:string|null};
type Followup={id:string;origin:string;goal:string;state:string;nextAt:string;stopWhen:string;engine:string;parent?:string;child?:string;lastJob?:string};
const hash=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)??'null').digest('hex').slice(0,24);

// Agency is the only writer. This journal indexes existing execution IDs and
// notices; it never copies jobs or owns a second execution/recovery loop.
export class GoalJournal {
  private file:string;private state:State;
  constructor(folder:string){this.file=join(folder,'goals.json');this.state=readJson(this.file,{version:1,goals:[],events:[],owner:null});}
  sync(work:DshWork,followups:Followup[],memory:PersonaMemory,attentionAt:string|null,now:number){
    const goals:Goal[]=[...work.exportState().jobs.map(j=>{
      const task=j.engine==='applications'?readJson<any>(join(work.folder,'../qq-tools/jobs',j.id,'task-state.json'),null):readJson<any>(join(work.folder,'jobs',j.id,'revisions',j.revisions?.at(-1)?.origin??'initial','contract.json'),null);
      return {id:j.id,kind:'work' as const,sourceRefs:[j.origin],goal:j.goal??j.title,completionCriteria:task?.criteria??task?.requirements?.map((r:any)=>r.description)??[],state:j.state,nextCheckAt:null,stopWhen:null,executor:j.engine??'dsh',evidenceRefs:task?.evidenceRefs?.map((e:any)=>`${j.id}/step-${e.step}`)??task?.receipts?.map((r:any)=>r.id)??[j.id],deliveryState:j.report?.observedAt?'observed' as const:j.report?'pending' as const:'none' as const};
    }),...followups.map(f=>({id:f.id,kind:'followup' as const,sourceRefs:[f.origin,...(f.parent?[f.parent]:[])],goal:f.goal,completionCriteria:[f.stopWhen],state:f.state,nextCheckAt:f.state==='waiting'?f.nextAt:null,stopWhen:f.stopWhen,executor:f.engine,evidenceRefs:[f.child,f.lastJob].filter((x):x is string=>!!x),deliveryState:'none' as const})),
      ...memory.entries('important').filter(e=>e.kind==='care').map(e=>({id:e.id,kind:'care' as const,sourceRefs:e.sources,goal:e.text,completionCriteria:[e.care!.stopWhen],state:e.status==='pending'?(e.care?.contactId?'awaiting_feedback':'waiting'):e.status!,nextCheckAt:e.status==='pending'&&!e.care!.contactId?e.care!.notBefore:null,stopWhen:e.care!.stopWhen,executor:'character',evidenceRefs:[e.id],deliveryState:e.care?.contactId?(work.notices('local').concat((OWNER_QQ ? work.notices('qq:'+OWNER_QQ) : [])).some(n=>n.id===e.care!.contactId&&n.observedAt)?'observed' as const:'pending' as const):'none' as const}))];
    let changed=false;
    const emit=(kind:Event['kind'],subject:string,version:unknown)=>{const id=kind+'-'+hash([subject,version]);if(this.state.events.some(e=>e.id===id))return;this.state.events.push({id,kind,subject,at:new Date(now).toISOString()});changed=true;};
    for(const g of goals){const prior=this.state.goals.find(p=>p.id===g.id);if(hash(prior)!==hash(g))emit('changed',g.id,g);if(g.nextCheckAt&&Date.parse(g.nextCheckAt)<=now)emit('due',g.id,g.nextCheckAt);}
    const owner=memory.awareness(now).owner?.id??null;
    if(owner!==this.state.owner){if(owner)emit('owner',owner,owner);this.state.owner=owner;changed=true;}
    if(attentionAt&&Date.parse(attentionAt)<=now)emit('due','attention',attentionAt);
    if(hash(goals)!==hash(this.state.goals)){this.state.goals=goals;changed=true;}
    if(changed)this.save();
  }
  pending(){return this.state.events.filter(e=>!e.observedAt).map(e=>e.id);}
  acknowledge(ids:string[]){for(const e of this.state.events)if(ids.includes(e.id))e.observedAt??=new Date().toISOString();if(ids.length)this.save();}
  save(){saveJson(this.file,this.state);}
  view(){return this.state.goals.filter(g=>!['completed','cancelled'].includes(g.state)).map(({id,kind,state,nextCheckAt,deliveryState})=>({id,kind,state,nextCheckAt,deliveryState}));}
}
