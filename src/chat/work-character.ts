import {feelingPosture,lastingAxes} from './lasting-feelings.ts';
import {houseActivity} from '../character/room.ts';
import {appointmentDeparture,nextDeparture} from '../character/appointment.ts';
import {affectContext} from './affect.ts';
import {PERSONA_SHA,PERSONA_VERSION} from './persona.ts';
import {memoryRelevance} from './memory-retrieval.ts';
import type {PersonaMemory} from './memory-store.ts';

// The same character, with a bounded work view of memory. Experiences contribute
// expression changes, not private incidents; methods carry no source transcripts.
export function workCharacter(memory:PersonaMemory,query:string){
  const state=memory.status(),mood=affectContext(state.feeling.affect!);
  const lasting=memory.lasting(),room=memory.roomsEnabled?memory.room():undefined,scene=room?.scene;
  const home=room&&scene?{place:scene.presence.label,activity:houseActivity(room,scene.presence.activity),atDesktop:scene.presence.atDesktop,observedAt:scene.observedAt}:undefined;
  // A worker needs her availability, not the owner's private invitation.
  const appointment=nextDeparture(memory.pendingAppointments());
  const personalTime=appointment?{leaveBy:new Date(appointmentDeparture(appointment)).toISOString(),reservedAt:appointment.dueAt}:undefined;
  const burdens=lasting.burdens.filter(b=>b.open&&(b.kind!=='grievance'||memoryRelevance(query,b.subject)>0)).sort((a,b)=>b.level-a.level).slice(0,8)
    .map(({id,kind,subject,level,open})=>({id,kind,subject,level,open}));
  return {home,personalTime,selfReserve:memory.reservePerception(),lasting:{axes:lastingAxes(lasting),posture:feelingPosture(lasting),burdens},version:PERSONA_VERSION,sha:PERSONA_SHA,focus:state.focus,feeling:{emotion:state.feeling.emotion,p:mood.p,a:mood.a,d:mood.d,expression:mood.expression},perspective:state.perspective,life:memory.life(),interests:memory.matchingInterests(query).map(e=>({id:e.id,text:e.text})),
    expression:memory.entries('experience').filter(e=>e.impact).slice(-6).map(e=>({id:e.id,revision:e.revision,impact:e.impact!.slice(0,240)})),
    methods:memory.selectedMethods(query).map(({id,revision,title,when,steps,exceptions})=>({id,revision,title,when,steps,exceptions})),
    provenance:'情绪与表达影响是当前角色状态，不是可对外叙述的个人经历证据；来源中的作者与角色分别归属。'};
}
export type WorkCharacter=ReturnType<typeof workCharacter>;

// Only these execution facts cross back into personal state. Worker prose,
// inferred opinions and relationship appraisals belong to the work ledger.
export type WorkOutcome={id:string;state:string;title:string;outputs:number};
export function recordWorkOutcome(memory:PersonaMemory,outcome:WorkOutcome,at=new Date().toISOString()){
  memory.recordActivity('activity-work-'+outcome.id,JSON.stringify({
    title:outcome.title,state:outcome.state,outputs:outcome.outputs
  }),at);
}

// Only effects sourced from this work's owner turns cross the boundary. Keep
// their current revisions, so a later cancellation supersedes an earlier dueAt.
export function workMemoryEffects(memory:PersonaMemory,origins:string[]){
  const sources=new Set(origins);
  return {handledBy:'character_memory' as const,entries:memory.entries()
    .filter(e=>e.kind!=='method'&&!e.id.startsWith('archive-')&&e.sources.some(id=>sources.has(id)))
    .map(({id,zone,text,status,dueAt,reminded,revision})=>({id,zone,text,status,dueAt,reminded,revision}))};
}
export type WorkMemoryEffects=ReturnType<typeof workMemoryEffects>;
