import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import type {PersonaMemory} from '../chat/memory-store.ts';
import type {WorkSite} from '../character/home-sites.ts';
import {appointmentDeparture,nextDeparture} from '../character/appointment.ts';

// A normal balance query away from the kitchen can read the account directly.
// When using the fridge, the host observes its actual open door before reading.
export async function reachOpenFridge(store:PersonaMemory,id:string,fromHouse=false,signal?:AbortSignal){
  signal?.throwIfAborted();
  let room=store.room();
  // A chat read belongs to its own visit. Settings and background reads never
  // start a trip or claim a door another turn happened to open.
  if(!fromHouse){
    if(room.id!==id||room.target!=='fridge'||!room.scene?.fridgeScan)return false;
    if(room.scene.fridgeScan.openedAt)return true;
  }
  if(!room.scene||Date.now()-room.scene.observedAt>12000||room.scene.worksite)return false;
  if(fromHouse&&(!room.scene.pending||!room.scene.fridgeScan)){
    room=store.goRoom('fridge','fridge-'+id,Date.now(),undefined,{basis:room.id,inspectFridge:true});
  }
  const visit=room.id,began=Date.now();
  while(room.id===visit&&room.scene?.fridgeScan){
    if(room.scene.fridgeScan.openedAt)return true;
    if(room.scene.error||!room.scene.pending||Date.now()-room.scene.observedAt>12000||Date.now()-began>70000)return false;
    await delay(100,undefined,{signal});room=store.room();
  }
  return false;
}

// The scene owns arrival. A delegated job can run without the foreground body,
// but cannot present its background execution as a visit to this furniture.
export async function reachWorksite(store:PersonaMemory,id:string,site:WorkSite,signal:AbortSignal){
  signal.throwIfAborted();
  let room=store.room();
  if(!room.scene||Date.now()-room.scene.observedAt>12000)return 'background' as const;
  const appointment=nextDeparture(store.pendingAppointments());
  if(appointment&&Date.now()>=appointmentDeparture(appointment))return 'background' as const;
  const owned=room.scene.worksite;
  if(owned&&owned.id!==id)return 'background' as const;
  if(owned?.site!==site){
    room=store.goRoom(site,'worksite-'+randomUUID(),Date.now(),undefined,{basis:room.id,worksite:{id,site,phase:'going'}});
  }
  const began=Date.now();
  while(room.scene?.worksite?.id===id&&room.scene.worksite.site===site){
    if(room.scene.worksite.phase==='working')return 'arrived' as const;
    if(room.scene.worksite.phase==='arrived'&&store.startWorksite(id,room.id))return 'arrived' as const;
    if(Date.now()-room.scene.observedAt>12000){store.finishWorksite(id);break;}
    if(room.scene.error||!room.scene.pending||Date.now()-began>90000)throw Error('house_worksite_unreached');
    await delay(200,undefined,{signal});
    room=store.room();
  }
  return 'background' as const;
}
