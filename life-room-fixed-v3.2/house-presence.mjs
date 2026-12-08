import {roomZone} from './room-location.mjs';
import {attic} from './attic-motion.mjs';
import {homeSites as places} from '../build/character/home-sites.js';
import {PET_PLACES,petInSight} from './pet-room.mjs';

export function perceivedPet(s){
  const p=s.pet,a=s.actor;
  if(s.roomId!=='hall'||a.floor!=='ground'||!p?.worldPoint||!a.worldPoint)return null;
  const event={place:p.place,actorWorld:a.worldPoint,petWorld:p.worldPoint};
  const phase=s.interaction?.phase;
  if(s.interaction?.kind==='check-pet'&&s.interaction.together&&s.interaction.elapsed>=.75){
    if(phase==='inspect-bowl')return {...event,kind:phase,place:'厨房食盆旁',bowlWorld:PET_PLACES.bowl.world};
    if(phase==='inspect-pet')return {...event,kind:phase};
  }
  const asking=p.pose==='beg-food'&&p.begging?.phase==='asking';
  if(!asking&&p.pose!=='weak'&&p.pose!=='faint')return null;
  if(Math.hypot(a.worldPoint[0]-p.worldPoint[0],a.worldPoint[2]-p.worldPoint[2])>(asking?1.65:2.8)||!petInSight(a.worldPoint,p.worldPoint))return null;
  if(asking)return {...event,kind:'begging',evidenceId:p.begging.id};
  const dx=p.point[0]-a.point[0],dy=p.point[1]-a.point[1];
  const facing=(a.row%2?dx:-dx)*.78+(a.row<2?dy:-dy)*.62;
  if(facing<-.05*Math.hypot(dx,dy))return null;
  return {...event,kind:p.pose==='weak'?'weak':'fainted'};
}

function atPlace(s,place){
  const {room:roomId,verb:type,object:target}=place;
  if(s.roomId!==roomId)return false;
  if(place===places.petCheck)return s.interaction?.kind==='check-pet'&&s.interaction.together;
  if(place===places.sofaRead)return !!s.sofaReading;
  if(place===places.sofa&&s.sofaReading)return false;
  if(place===places.bed&&s.interaction?.target==='bed')return true;
  if(type==='sit')return s.actor.supportId===target&&s.interaction?.seated===true;
  if(place===places.attic && s.actor.floor===attic.approach.floor &&
    Math.hypot(...attic.approach.world.map((v,i)=>v-s.actor.worldPoint[i]))<.22)return true;
  const landmark=s.landmarks?.find(p=>p.id===target);
  if(!landmark||(landmark.floor&&landmark.floor!==s.actor.floor))return false;
  return Math.hypot(...landmark.world.map((v,i)=>v-s.actor.worldPoint[i]))<.22;
}

export function nextLeg(s,destination,stroll=false){
  const place=places[destination];
  if(!place)throw Error('room_target_invalid');
  if(destination==='petCheck')return {type:'check-pet'};
  if(s.roomId!==place.room)return s.roomId==='hall'?{type:'enter',target:place.room}:{type:'leave'};
  if(destination==='dining')return {type:'dine',target:'dining.table'};
  if(destination==='sofaRead')return s.sofaReading?null:{type:'sit',target:place.object,activity:'reading'};
  if(destination==='upper'&&stroll)return {type:'walk',target:place.object,via:['upper-right-door','upper-left']};
  return atPlace(s,place)?null:{type:place.verb,target:place.object};
}

export function physicalState(s,intent,legacyComputer=false){
  const zone=roomZone(s.roomId,s.actor),seated=s.interaction?.seated===true;
  if(s.roomId==='hall'&&s.interaction?.kind==='check-pet'&&s.interaction.together)
    return {target:'petCheck',presence:{roomId:'hall',zone:zone.id,label:zone.label,supportId:null,atDesktop:false,moving:false,activity:'checking-pet'}};
  if(s.roomId==='hall'&&s.sofaReading){
    const {phase}=s.sofaReading;
    const activity=['read','turn-page'].includes(phase)?'reading':phase==='reopen-book'?'opening-book':'playing-with-pet';
    return {target:'sofaRead',presence:{roomId:'hall',zone:zone.id,label:zone.label,supportId:s.actor.supportId,atDesktop:false,moving:false,activity}};
  }
  const atCabinet=s.actor.mode==='recall'&&s.interaction?.target===attic.target&&atPlace(s,places.attic);
  // A seated glance or greeting is not a departure from a chair.
  const care=s.roomId==='hall'&&s.actor.floor==='ground'&&s.interaction?.kind==='care'&&s.interaction.together&&['petBed','petBowl'].includes(s.interaction.site)?s.interaction.site:null;
  const inBed=s.interaction?.target==='bed'&&s.roomId==='bedroom';
  const dining=s.roomId==='hall'&&s.interaction?.kind==='dine'&&s.interaction.target==='dining.table';
  if(s.roomId==='hall'&&['serve-rice','carry-rice','set-bowl'].includes(s.interaction?.kind)){
    const activity={'serve-rice':'preparing-rice','carry-rice':'carrying-rice','set-bowl':'setting-table'}[s.interaction.kind];
    return {target:null,presence:{roomId:'hall',zone:zone.id,label:zone.label,supportId:null,atDesktop:false,moving:activity==='carrying-rice',activity}};
  }
  if(dining&&s.interaction.seated)return {target:'dining',presence:{roomId:'hall',zone:zone.id,label:zone.label,supportId:'dining.chair.rear',atDesktop:false,moving:false,activity:s.interaction.phase==='eat'?'eating':'at-table'}};
  const looking=s.roomId==='hall'&&s.interaction?.kind==='inspect'&&s.interaction.target==='kitchen.fridge';
  if(looking)return {target:'fridge',presence:{roomId:'hall',zone:zone.id,label:zone.label,supportId:null,atDesktop:false,moving:false,activity:'inspecting-fridge'}};
  const moving=!!s.activeRequest&&!seated&&!atCabinet&&!care&&!inBed&&s.actor.mode!=='look';
  const oldDesk=legacyComputer&&intent==='computer'&&atPlace(s,places.office);
  const target=care||(!moving?(oldDesk?'computer':([intent,...Object.keys(places)].find(id=>places[id]&&atPlace(s,places[id]))??null)):null);
  const activity=atCabinet?(s.interaction.closing?'returning-archive':'searching-archive'):
    moving?'walking':target?places[target].activity:seated?'sitting':'idle';
  return {target,presence:{roomId:s.roomId,zone:zone.id,label:zone.label,supportId:s.actor.supportId??null,
    atDesktop:target==='desktop',moving,activity}};
}
