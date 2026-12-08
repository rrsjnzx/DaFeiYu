import type {PendingAppointment,PersonaMemory} from '../chat/memory-store.ts';
import type {Room} from './room.ts';
import {homeSites} from './home-sites.ts';

// A multi-room walk includes standing up, door transitions and taking a seat.
// A conversational rendezvous has no walking leg.
export function appointmentDeparture(a:Pick<PendingAppointment,'dueAt'|'destination'>){
  return Date.parse(a.dueAt)-(a.destination?60000:0);
}
export const appointmentReceiptId=(id:string,revision:number)=>`appointment-attendance-${id}-r${revision}`;
export const appointmentVisitId=(a:PendingAppointment)=>`appointment-visit-${a.id}-r${a.revision}`;
export function nextDeparture(appointments:Iterable<PendingAppointment>){
  let first:PendingAppointment|undefined;
  for(const a of appointments)if(!first||appointmentDeparture(a)<appointmentDeparture(first))first=a;
  return first;
}
export function appointmentArrival(room:Room|undefined,a:PendingAppointment,now:number){
  const scene=room?.scene;
  return a.destination&&scene&&!scene.pending&&!scene.error&&!scene.presence.moving&&
    now-scene.observedAt<12000&&scene.observedTarget===a.destination?(scene.atSiteSince??scene.observedAt):null;
}

// Runs on the resident's existing clock, including while an inference or a
// delegated job is in flight. Only a fresh house observation proves a visit.
export function attendAppointment(memory:PersonaMemory,now:number){
  const visits=[...memory.pendingAppointments()],room=memory.room(now),scene=room.scene;
  if(scene?.pending&&room.id.startsWith('appointment-visit-')&&!visits.some(a=>room.id===appointmentVisitId(a)||room.id.startsWith(appointmentVisitId(a)+'-'))){
    memory.stopAppointmentVisit(room.id,now);
  }
  const next=nextDeparture(visits);
  if(!next||now<appointmentDeparture(next)||memory.status().settings.paused)return;
  const online=scene&&now-scene.observedAt<12000;
  // One body travels once. Other agreements at the same place, or purely
  // conversational ones, can independently be fulfilled by this clock tick.
  for(const a of visits){
    const due=Date.parse(a.dueAt);
    if(due>now)break;
    const arrivedAt=appointmentArrival(room,a,now),arrival=arrivedAt??now;
    const missed=now-due>90000&&(arrivedAt===null||arrival>due+90000);
    if(!missed&&a.destination&&arrivedAt===null)continue;
    const receipt={outcome:missed?'missed':'attended',scheduledAt:a.dueAt,checkedAt:new Date(now).toISOString(),
      destination:a.destination?homeSites[a.destination].label:null,
      onTime:!missed&&arrival<=due,latenessMs:Math.max(0,arrival-due),
      ...(missed?{reason:!online?'约定期间没有在线的到场记录':'约定期间未确认到场'}:
        a.destination?{arrivalAt:new Date(arrival).toISOString(),observedAt:new Date(scene!.observedAt).toISOString()}:{} )};
    memory.recordActivity(appointmentReceiptId(a.id,a.revision),JSON.stringify(receipt),new Date(now).toISOString());
    return a.route;
  }
  const a=next;
  if(!a.destination||!online||!scene.worksite&&now<(room.guidedUntil??0))return 'holding';
  // If another job was using the same chair, release the body before waiting
  // there. Work keeps its running session, sockets, side effects and receipts.
  if(!scene.worksite&&(appointmentArrival(room,a,now)!==null||room.target===a.destination&&scene.pending))return 'holding';
  const base=appointmentVisitId(a);
  if(room.target===a.destination&&(room.id===base||room.id.startsWith(base+'-'))&&now-room.started<5000)return 'holding';
  memory.goRoom(a.destination,base,now,undefined,{basis:room.id,autonomous:true,appointment:a,sleepMinutes:0});
  return 'holding';
}
