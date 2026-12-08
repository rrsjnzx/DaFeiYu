import {SCENE} from './scene-data.mjs';
import {OCCLUDERS} from './occlusion-data.mjs';
import {RAILS} from './rail-data.mjs';
import {createPainter,shape} from './spatial-renderer.mjs';
import {worldToPlate,registeredNode,splitAtRegistrationEdges,floorElevation} from './whitebox.mjs';
import {spatialDescription,ownedParts} from './spatial-description.mjs';
import {createNavigation,distance,inside} from './navigation.mjs';
import {turnFrame,turnDuration} from './facing.mjs';
import {sofa,createSofaMotion,sofaActorDepth} from './sofa-motion.mjs';
import {fridge,createFridgeMotion} from './fridge-motion.mjs';
import {createIdlePlayer,drawStanding} from './idle-player.mjs';
import {createBodySurface} from './body-surface.mjs';
import {attic,createAtticMotion} from './attic-motion.mjs';
import {createArchiveView} from './archive-view.mjs';
import {ladderPosition,ladderTravel} from './ladder-path.mjs';
import {findDoor,doorAt} from './room-doors.mjs';
import {createSubrooms,INTERIOR_SIZE,ROOM_INTERIORS,validateInterior,interiorSeats} from './subrooms.mjs';
import {createRoomDialog} from './room-dialog.mjs';
import {gameCaption} from './lounge-activities.mjs';
import {roomZone} from './room-location.mjs';
import {createMoodAccent} from './mood-accent.mjs';
import {createRoomPet,PET_NODES,PET_PLACES,HUMAN_HALL,restoreHallFoot} from './pet-room.mjs';
import {createPetDrawing} from './pet-scene.mjs';
import {createPetPanel} from './pet-panel.mjs';
import {dining,createDiningMotion,bowlOnTable,drawRiceBowl} from './dining-motion.mjs';
import {cooker,createRiceService} from './rice-service.mjs';
import {createSofaReading,readingAtSeat,bookOnSeat} from './sofa-reading.mjs';
const canvas=document.querySelector('#scene'),ctx=canvas.getContext('2d',{alpha:false});
const lookButton=document.getElementById('look');
const openGame=document.getElementById('spire-open');
openGame.onclick=async()=>{
  openGame.disabled=true;
  try{await window.fishHome.openSpire();openGame.textContent='已请求 Steam';}
  catch{openGame.textContent='重试打开 Steam';}
  finally{openGame.disabled=false;}
};
const nav=createNavigation(HUMAN_HALL),receipts=new Map(),events=[];
const images=await Promise.all(['room','walk','turn','b-front-idle'].map(async name=>{const image=new Image();image.src=`assets/${name}.png`;await image.decode();return image;}));
const [background,walk,turn,front]=images,stanceArt={walk,turn,front};
const actorLayer=document.createElement('canvas');actorLayer.width=SCENE.width;actorLayer.height=SCENE.height;
const body=actorLayer.getContext('2d');
const actor={floor:'ground',point:[790,895],row:0,distance:0,mode:'idle',portalId:null};
const initial=SCENE.landmarks.find(p=>p.id==='start')??SCENE.landmarks.find(p=>p.floor==='ground');
if(initial){actor.floor=initial.floor;actor.point=[...initial.point];actor.worldPoint=[...initial.world];}
let job=null,segments=[],segmentIndex=0,pathIndex=1,pausedConnector=null,debug=false,tourRunning=false,last=performance.now(),walkingTurn=null;
const routeLog=[];
const visualHeight=SCENE.calibration.visibleCharacterHeight,scale=visualHeight/234,cellSize=288*scale;
const idle=createIdlePlayer();
const dialog=createRoomDialog(()=>({roomId:currentDoor?.roomId??'hall',actor}),()=>archiveView.open());
const surface=createBodySurface(stanceArt,()=>idle.smileAt(performance.now()/1000),()=>dialog.display?.parameters);
const drawMoodAccent=createMoodAccent();
surface.preload([walk,turn,front]);
const sofaMotion=await createSofaMotion({walk,turn,background,surface,visualHeight});
const reading=createSofaReading();
const fridgeMotion=await createFridgeMotion({walk,turn,background,surface,visualHeight});
const diningMotion=await createDiningMotion({walk,turn,surface,visualHeight});
const riceService=await createRiceService({walk,turn,background,surface,visualHeight});
const atticMotion=await createAtticMotion({walk,turn,surface,visualHeight});
await surface.ready;
const archiveView=createArchiveView(dialog.openArchive);
const archiveParts=OCCLUDERS.filter(part=>part.ownerId===attic.owner);
const hitsArchive=point=>!currentDoor&&archiveParts.some(part=>inside(point,part.polygon));
const interiors=createSubrooms({art:stanceArt,surface,idle,getRig:row=>standingRigs[row],getPresence:()=>dialog.presence});
let currentDoor=null;
let motion=null,seated=false,stopRequests=[],idleHold=false,idleConnector=null,gaitDistance=0,walkSpeed=0,gaitRate=52;
let climbTelemetry=null;
let drawnActorDepth=Infinity;
const standingRigs=[
 {head:[129.99,108.99],eyes:[{center:[104,129],radius:[12,13],maskRadius:[12,13]},{center:[137,132],radius:[15,14],maskRadius:[15,14]}]},
 {head:[150,110.01],eyes:[{center:[142,132],radius:[14,14],maskRadius:[14,14]},{center:[174,129],radius:[13,14],maskRadius:[13,14]}]},
 {head:[132.99,110.01],eyes:[]},
 {head:[149.01,110.01],eyes:[]}
].map((rig,facing)=>({...rig,anchor:[144,270],neckY:155,headFollow:.7,facing,
 tail:{center:[facing===0||facing===2?207:78,234],radius:[40,26]}}));
const floorNames={ground:'一楼',upper:'二楼',attic:'阁楼'};
const path2D=shape,painter=createPainter(SCENE);
const pet=createRoomPet(),petDrawing=await createPetDrawing(SCENE,painter);
const hallLandmarks=[...HUMAN_HALL.landmarks,dining.approach];
let ateAtTable=true;
const roomNode=id=>registeredNode(id)??PET_NODES.find(n=>n.id===id);
async function petRequest(path,post){
 const response=await fetch('/api/'+path,post?{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(post)}:{});
 const value=await response.json();if(!response.ok)throw Error(value.error??'pet_unavailable');return value;
}
let petLife=await petRequest('pet'),petRead=0;
const petState=()=>({...pet.snapshot(),life:petLife});
const petSite=action=>action==='pet'?'petBed':'petBowl';
function askForCare(action){return petRequest('command',{type:'care',request_id:crypto.randomUUID(),action}).catch(e=>showLocation('照料未开始 · '+e.message));}
const dishPanel=createPetPanel({
 read:()=>petRequest('pet'),
 feed:(stage,id)=>petRequest('command',{type:'care',action:stage==='fainted'?'revive':'feed',request_id:id}),
 visit:id=>petRequest('command',{type:'check-pet',request_id:id})
});
dishPanel.update(petLife);
const worldLength=(a,b)=>Math.hypot(...a.map((v,i)=>v-b[i]));
function actorPosition(){
 const position=currentDoor?interiors.snapshot():actor;
 return {floor:position.floor,point:[...position.point],worldPoint:[...position.worldPoint]};
}
function interactionSample(){
 if(motion?.kind==='check-pet')return {phase:motion.phase,together:motion.phase==='inspect-bowl'||pet.ready('inspect',actor),point:actor.point,worldPoint:actor.worldPoint};
 if(motion?.kind==='serve-rice')return riceService.sample(motion);
 if(motion?.kind==='set-bowl')return {phase:'set-bowl',point:actor.point,worldPoint:actor.worldPoint,bounds:{left:actor.point[0]-88,top:actor.point[1]-145,size:175}};
 if(motion?.kind==='dine')return diningMotion.sample(motion);
 if(motion?.kind==='care')return {phase:motion.phase,action:job.action,site:petSite(job.action),together:pet.ready(job.action,actor),point:actor.point,worldPoint:actor.worldPoint};
 if(motion?.kind==='recall')return atticMotion.sample(motion.elapsed,{...motion,outcome:job?.archive?.state??null});
 if(motion?.kind==='inspect')return fridgeMotion.sample(motion.elapsed,motion.entryRow);
 if(motion)return sofaMotion.sample(motion.kind,motion.elapsed,motion.entryRow);
 if(reading.current&&['sit','stand'].includes(reading.current.phase))
   return sofaMotion.sample(reading.current.phase,reading.current.elapsed,reading.current.phase==='sit'?0:sofa.exitRow);
 return seated?sofaMotion.sample('seated',0,1):null;
}
function state(){
 const smile=idle.smileAt(performance.now()/1000);
 if(currentDoor){
   const {route,routeIndex,landmarks,interaction,...indoorActor}=interiors.snapshot();
   return {ready:true,smile,pet:petState(),roomId:currentDoor.roomId,zone:roomZone(currentDoor.roomId,indoorActor),returnDoor:currentDoor.landmark.id,actor:indoorActor,
     activeRequest:job?.id??null,interaction,archive:null,route,routeIndex,landmarks,
     events:events.slice(-20),receipts:[...receipts.values()].slice(-20),sceneVersion:SCENE.version};
 }
 const sample=interactionSample();
 const idleFrame=idle.sample(performance.now()/1000);
 const mealSeat=motion?.kind==='dine'&&sample?.seated?dining.chair:null;
 const feet=motion?.kind==='dine'?sample:actor;
 const book=reading.current,atSeat=book?readingAtSeat(book.phase):seated;
 const bookMode=book&&(atSeat?'seated':['sit','stand'].includes(book.phase)?book.phase:'idle');
 return {ready:true,smile,pet:petState(),sofaReading:book?{...book}:null,roomId:'hall',zone:roomZone('hall',actor),returnDoor:null,actor:{...actor,mode:bookMode??actor.mode,point:[...feet.point],worldPoint:feet.worldPoint,supportId:mealSeat??(atSeat||motion?.kind==='sit'||motion?.kind==='stand'?sofa.target:null)},
 activeRequest:job?.id??null,interaction:book?{kind:'sofa-read',phase:book.phase,elapsed:book.elapsed,target:sofa.target,seated:atSeat}:sample?{...sample,kind:motion?.kind??'seated',elapsed:motion?.elapsed??0,target:motion?.kind==='check-pet'?(job.checkBody?'pet':'pet-bowl'):motion?.kind==='serve-rice'?cooker.target:['dine','set-bowl'].includes(motion?.kind)?dining.target:motion?.kind==='care'?(job.action==='pet'?'pet-bed':'pet-bowl'):motion?.kind==='recall'?attic.target:motion?.kind==='inspect'?fridge.target:sofa.target,seated:!!mealSeat||atSeat}:job?.carryRice?{kind:'carry-rice',phase:'carry-rice',target:dining.target,seated:false}:null,
 archive:job?.type==='recall'?archiveView.summary(job.id):null,
 route:segments,routeIndex:segmentIndex,landmarks:hallLandmarks,events:events.slice(-20),receipts:[...receipts.values()].slice(-20),
 sceneVersion:SCENE.version,climbTelemetry,occlusionMasks:OCCLUDERS.length+RAILS.length,animation:{height:visualHeight,climbFrames:true,breathing:!!idleFrame?.active||!!job&&actor.mode==='walk',
   idle:idleFrame?{key:idleFrame.key,motion:idleFrame.motion,phase:idleFrame.phase,exiting:idleHold}:null}};
}
function log(type,data={}){events.push({time:new Date().toISOString(),type,...data});if(events.length>200)events.shift();}
async function sendSceneState(snapshot){
 const response=await fetch('/api/state',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(snapshot)});
 if(snapshot.sofaReading&&window.fishHome&&response.ok){
   const {visit,book}=await response.json();reading.updateBook(visit,book);
 }
 return response;
}
function record(receipt){receipts.set(receipt.request_id,receipt);dishPanel.settled(receipt);log('receipt',receipt);fetch('/api/receipt',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(receipt)}).catch(()=>{});return receipt;}
function finish(status='completed',error){
 if(!job)return;const id=job.id,current=currentDoor?null:segments[segmentIndex];
 pet.reserveWalk([]);
 if(job.type==='care'){if(status==='completed')pet.finishCare();else pet.cancelCare();}
 if(job.type==='check-pet'&&job.checkBody)pet.cancelCare();
 if(job.type==='recall')archiveView.complete(id,status,error);
 const archive=job.type==='recall'?archiveView.summary(id):null;
 const meal=job.type==='dine'?{prepared:!!job.prepared,placed:!!job.placed,eaten:status==='completed'&&!!job.placed}:null;
 pausedConnector=status!=='completed'&&current&&current.kind!=='walk'?{segment:current,pathIndex}:null;
 job=null;segments=[];motion=null;idleHold=false;idleConnector=null;walkSpeed=0;walkingTurn=null;idle.reset();if(!pausedConnector){actor.mode=seated?'seated':'idle';actor.portalId=null;}
 const roomId=currentDoor?.roomId??'hall';
 record({request_id:id,status,error,roomId,actor:actorPosition(),supportId:currentDoor?interiors.snapshot().supportId:seated?sofa.target:null,...(archive?{archive}:{}),...(meal?{meal}:{}),finishedAt:new Date().toISOString()});
 for(const request_id of stopRequests)record({request_id,status:'completed',roomId,actor:actorPosition(),finishedAt:new Date().toISOString()});
 stopRequests=[];persist();
}
let lastSpatialSave;
function persist(){
 const current=job&&segments[segmentIndex];
 const connector=current&&current.kind!=='walk'?{segment:current,pathIndex}:pausedConnector;
 const savedActor=connector?actor:{...actor,mode:'idle',portalId:null};
 let interior=null;
 if(currentDoor){
   const {roomId,worldPoint,row,interaction}=interiors.snapshot();
   interior={roomId,worldPoint,row,interaction};
 }
 const checkpoint={actor:savedActor,pausedConnector:connector,seated,interior,pet:pet.snapshot(),sofaReading:reading.current};
 const bed=interior?.interaction?.target==='bed'?interior.interaction:null;
 const signature=JSON.stringify([savedActor.worldPoint,savedActor.floor,savedActor.row,connector?.pathIndex,seated,interior?.roomId,interior?.worldPoint,interior?.row,interior?.interaction?.phase,interior?.interaction?.target,bed?.gesture,bed?.progress,checkpoint.pet.worldPoint,checkpoint.pet.facing,checkpoint.pet.pose]);
 const {play,begging}=checkpoint.pet;
 const saveKey=signature+JSON.stringify([checkpoint.sofaReading,play?.phase,play?.ownerTouches,play?.petTouches,play?.ball,
   begging?.phase,begging&&Math.floor(begging.waited),begging?.id,begging?.nextAskAt]);
 if(saveKey===lastSpatialSave)return;
 lastSpatialSave=saveKey;
 if(window.fishHome)void window.fishHome.save(checkpoint).catch(error=>{if(lastSpatialSave===saveKey)lastSpatialSave=null;log('save_failed',{message:error.message});});
 else localStorage.setItem('tidal-room-fixed-v3.2',JSON.stringify(checkpoint));
}
function planFromCurrent(to){
 if(!pausedConnector)return pet.planWalk({floor:actor.floor,world:actor.worldPoint},to);
 const {segment:s,pathIndex:i}=pausedConnector;
 const choices=[];
 for(const forward of [true,false]){
   const portion=path=>forward?path.slice(i):path.slice(0,i).reverse();
   const floor=forward?s.toFloor:s.floor;
   const worldPath=[actor.worldPoint,...portion(s.worldPath)],path=[actor.point,...portion(s.path)];
   try{
     const rest=pet.planWalk({floor,world:worldPath.at(-1)},to);
     const route=[{...s,floor:actor.floor,toFloor:floor,path,worldPath},...rest];
     const length=route.reduce((total,seg)=>total+seg.worldPath.slice(1).reduce((n,p,j)=>n+worldLength(seg.worldPath[j],p),0),0);
     choices.push({route,length});
   }catch{/* This end of the connector may have no path to the requested point. */}
 }
 if(!choices.length)throw Error('unreachable_from_connector');
 return choices.sort((a,b)=>a.length-b.length)[0].route;
}
function prepareIdleExit(){
 const now=performance.now()/1000;
 idle.requestExit(now);idleHold=!idle.isReady(now);
 // Hold the old connector facing as well as its contact while breathing eases
 // out. A newly planned reverse route must not turn the body before it moves.
 idleConnector=idleHold?pausedConnector:null;
 gaitDistance=0;walkSpeed=0;
 const length=segments.reduce((total,s)=>total+s.worldPath.slice(1).reduce((n,p,i)=>n+worldLength(s.worldPath[i],p),0),0);
 // Keep the authored step cadence proportional to distance and finish the
 // final stride in its planted neutral pose instead of freezing mid-step.
 gaitRate=length>.1?Math.max(1,Math.round(length*52/56))*56/length:52;
}
function execute(command){
 const id=command.request_id;
 if(typeof id!=='string'||!id.length||id.length>200)return {status:'rejected',error:'request_id_required'};
 if(receipts.has(id))return receipts.get(id);
 if(command.type==='call'){
   const heard=!currentDoor&&actor.floor==='ground'&&pet.call();
   return record({request_id:id,status:'completed',response:heard?'heard':'unavailable'});
 }
 if(command.type==='smile'){
   const level=command.intensity;
   if(!Number.isFinite(level)||level<0||level>1)return record({request_id:id,status:'rejected',error:'invalid_intensity'});
   idle.smile(performance.now()/1000,level);
   return record({request_id:id,status:'completed',intensity:level});
 }
 if(command.type==='stop'){
   tourRunning=false;
   if(job?.loading){job.cancelled=true;stopRequests.push(id);return record({request_id:id,status:'running',phase:'cancelling_entry'});}
   if(job?.type==='recall')archiveView.cancel(job.id);
   if(currentDoor&&interiors.stop()&&job){
     job.cancelled=true;stopRequests.push(id);
     return record({request_id:id,status:'running',phase:'finishing_safe_exit'});
   }
   if(motion||job?.carryRice){
     job.cancelled=true;stopRequests.push(id);
     return record({request_id:id,status:'running',phase:'finishing_safe_exit'});
   }
   if(job)finish('cancelled');
   if(seated)return execute({...command,type:'stand'});
   return record({request_id:id,status:'completed',actor:actorPosition()});
 }
 if(job)return record({request_id:id,status:'rejected',error:'busy'});
 if(currentDoor&&!['recall','care','dine','check-pet'].includes(command.type)){
   if(!['walk','leave','sit','stand','look','sleep','wake'].includes(command.type))return record({request_id:id,status:'rejected',error:'inside_room',roomId:currentDoor.roomId});
   if(command.floor&&command.floor!==currentDoor.roomId)return record({request_id:id,status:'rejected',error:'wrong_room'});
   try{
     if(command.type==='sit')interiors.sit(command.target);
     else if(command.type==='sleep'||command.type==='wake')interiors[command.type]();
     else if(command.type==='stand')interiors.stand();
     else if(command.type==='look'){
       interiors.look(command.target);
       idle.smile(performance.now()/1000,.9);
     }
     else interiors.move(command.type==='leave'?{target:'exit'}:command);
     job={id,type:command.type};
     return record({request_id:id,status:'running',roomId:currentDoor.roomId,startedAt:new Date().toISOString()});
   }catch(error){return record({request_id:id,status:'rejected',error:error.message});}
 }
 if(command.type==='leave')return record({request_id:id,status:'rejected',error:'already_in_hall'});
 if(command.type==='look')return record({request_id:id,status:'rejected',error:'glance_requires_supported_seat'});
 if(!['walk','enter','sit','stand','inspect','recall','care','dine','check-pet'].includes(command.type))return record({request_id:id,status:'rejected',error:'unsupported_command'});
 if(command.type==='dine'&&command.target!==dining.target)return record({request_id:id,status:'rejected',error:'unknown_dining_table'});
 if(command.type==='care'&&!['pet','feed','revive'].includes(command.action))return record({request_id:id,status:'rejected',error:'invalid_pet_action'});
 const door=command.type==='enter'?findDoor(command.target):null;
 if(command.type==='enter'&&!door)return record({request_id:id,status:'rejected',error:'unknown_door'});
 if(command.type==='recall'&&(command.target!==attic.target||typeof command.query!=='string'||!command.query.trim()||command.query.length>200))return record({request_id:id,status:'rejected',error:'archive_invalid_request'});
 if(command.type==='sit'&&command.target!==sofa.target||command.type==='inspect'&&command.target!==fridge.target)return record({request_id:id,status:'rejected',error:'unsupported_interaction_target'});
 if(command.type==='stand'){
   if(reading.current){seated=readingAtSeat(reading.current.phase);reading.clear();actor.mode=seated?'seated':'idle';persist();}
   if(!seated)return record({request_id:id,status:'completed',actor:actorPosition()});
   prepareIdleExit();job={id,type:'stand'};startMotion('stand');
   return record({request_id:id,status:'running',startedAt:new Date().toISOString()});
 }
 if(command.type==='sit'&&seated){
   if(command.activity==='reading')reading.start(command.readingVisit??id,command.book);
   else if(reading.current&&!readingAtSeat(reading.current.phase)){
     reading.clear();seated=false;
   }else reading.clear();
   if(seated)return record({request_id:id,status:'completed',supportId:sofa.target,actor:actorPosition()});
 }
 const landmark=command.type==='walk'&&command.target?hallLandmarks.find(p=>p.id===command.target):null;
 const to=door?.landmark??(command.type==='check-pet'?PET_PLACES.caregiverBowl:command.type==='dine'?cooker.approach:command.type==='care'?pet.carePoint(command.action):command.type==='recall'?attic.approach:command.type==='sit'?sofa.approach:command.type==='inspect'?fridge.approach:landmark??{floor:command.floor,world:command.world,point:command.point});
 if(!to?.floor||!(Array.isArray(to.point)&&to.point.length===2&&to.point.every(Number.isFinite)||Array.isArray(to.world)&&to.world.length===3&&to.world.every(Number.isFinite)))return record({request_id:id,status:'rejected',error:'invalid_target'});
 try{
   const via=command.via??[];
   if(!Array.isArray(via)||via.length>6||via.length&&command.type!=='walk')throw Error('invalid_waypoints');
   const stops=via.map(id=>{
     const p=hallLandmarks.find(point=>point.id===id);
     if(!p)throw Error('unknown_waypoint');
     return p;
   });
   const [first,...rest]=[...stops,to],planned=planFromCurrent(first);
   let prior=first;
   for(const waypoint of rest){planned.push(...pet.planWalk(prior,waypoint));prior=waypoint;}
   if(currentDoor)interiors.move({target:'exit'});
   segments=planned;pet.reserveWalk(segments);
 }catch(error){return record({request_id:id,status:'rejected',error:error.message});}
 prepareIdleExit();
 if(reading.current){seated=readingAtSeat(reading.current.phase);reading.clear();}
 pausedConnector=null;
 job={id,type:command.type,target:to,door,action:command.action};segmentIndex=0;pathIndex=1;
 if(command.type==='sit'&&command.activity==='reading')job.book={visit:command.readingVisit??id,book:command.book};
 if(command.type==='care')pet.prepare(command.action);
 record({request_id:id,status:'running',target:to,startedAt:new Date().toISOString()});
 if(command.type==='recall')archiveView.prepare(id,command.query);
 if(!currentDoor){
   if(seated)startMotion('stand');
   else if(!segments.length)arrive();
 }
 return receipts.get(id);
}
function startMotion(kind){
 motion={kind,elapsed:0,entryRow:actor.row};
 actor.mode=kind;walkingTurn=null;
 log('interaction_started',{kind,request_id:job.id});
}
function arrive(){
 if(job.type==='enter')void enterInterior(job);
 else if(job.type==='check-pet'){
   startMotion('check-pet');motion.phase=job.checkBody?'inspect-pet':'inspect-bowl';
 }
 else if(job.type==='dine')startMotion(job.carryRice?'set-bowl':'serve-rice');
 else if(job.type==='care'){
   startMotion('care');motion.phase='wait';motion.rise=0;
 }
 else if(job.type==='recall'){
   const id=job.id;
   startMotion('recall');
   void archiveView.start(id,()=>sendSceneState(state())).then(value=>{
     if(job?.id!==id||job.cancelled)return;
     job.archive=value;
     log('archive_result',{request_id:id,...archiveView.summary(id)});
   });
 }
 else if(job.type==='sit')startMotion('sit');
 else if(job.type==='inspect')startMotion('inspect');
 else finish();
}
async function enterInterior(entry){
 entry.loading=true;actor.mode='idle';actor.portalId=null;
 try{
   await interiors.enter(entry.door.roomId);
   if(entry.cancelled){interiors.leave();finish('cancelled');return;}
   changeRoom(entry.door);
   finish();
 }catch(error){interiors.leave();finish(entry.cancelled?'cancelled':'failed',error.message);}
}
function changeRoom(door){
 currentDoor=door;
 [canvas.width,canvas.height]=door?INTERIOR_SIZE:[SCENE.width,SCENE.height];
 canvas.setAttribute('aria-label',door?door.name:'大肥鱼小屋行走场景');
 canvas.title='';canvas.style.cursor='';
 document.body.classList.toggle('inside-room',!!door);
 document.getElementById('spire-mode').hidden=door?.roomId!=='entertainment'||!window.fishHome?.setGameMode;
 openGame.hidden=door?.roomId!=='entertainment'||!window.fishHome?.openSpire;
 openGame.textContent='在 Steam 打开';
 if(job?.type!=='recall')document.querySelector('#archive-panel').hidden=true;
 rebuildPlaces();
}
function advanceMotion(dt){
 motion.elapsed+=dt;
 if(motion.kind==='check-pet'){
   const m=motion;
   if(job.cancelled){finish('cancelled');return;}
   if(m.saving||m.elapsed<1.5)return;
   if(job.checkBody&&!pet.ready('inspect',actor)){
     if(m.elapsed>5)finish('failed','pet_out_of_reach');
     return;
   }
   m.saving=true;
   void (async()=>{
     try{
       const response=await sendSceneState(state());
       if(!response.ok||!(await response.json()).petChecked)throw Error('pet_observation_unconfirmed');
       if(motion!==m)return;
       if(job.cancelled||job.checkBody){finish(job.cancelled?'cancelled':'completed');return;}
       const to=pet.prepare('inspect');
       if(!to)throw Error('pet_unreachable');
       job.checkBody=true;segments=planFromCurrent(to);pet.reserveWalk(segments);
       segmentIndex=0;pathIndex=1;motion=null;actor.mode='idle';prepareIdleExit();
       if(!segments.length)arrive();
     }catch(error){if(motion===m)finish('failed',error.message);}
   })();
   return;
 }
 if(motion.kind==='serve-rice'){
   if(job.cancelled)riceService.cancel(motion);
   if(!riceService.sample(motion).done)return;
   actor.row=2;
   if(job.cancelled){finish('cancelled');return;}
   job.prepared=true;
   try{segments=planFromCurrent(dining.approach);}
   catch(error){finish('failed',error.message);return;}
   pet.reserveWalk(segments);job.carryRice=true;
   segmentIndex=0;pathIndex=1;motion=null;actor.mode='idle';prepareIdleExit();
   if(!segments.length)arrive();return;
 }
 if(motion.kind==='set-bowl'){
   if(motion.elapsed<.9)return;
   job.carryRice=false;job.placed=true;ateAtTable=false;actor.row=0;
   if(job.cancelled)finish('cancelled');else startMotion('dine');return;
 }
 if(motion.kind==='dine'){
   if(job.cancelled)diningMotion.cancel(motion);
   if(!diningMotion.sample(motion).done)return;
   ateAtTable=!job.cancelled;actor.row=0;
   finish(job.cancelled?'cancelled':'completed');return;
 }
 if(motion.kind==='care'){
   const m=motion,id=job.id,action=job.action;
   function phase(value){m.phase=value;m.elapsed=0;}
   if(job.cancelled&&!m.saving&&m.phase!=='rise')phase('rise');
   if(m.phase==='wait'){
     if(pet.ready(action,actor))phase('lower');
     else if(m.elapsed>42){finish('failed','pet_could_not_reach');}
   }else if(m.phase==='lower'){
     if(m.elapsed>.85&&pet.contact(action,0))phase('contact');
   }else if(m.phase==='contact'){
     const duration=action==='revive'?4.3:action==='pet'?2.2:2.8;
     const progress=Math.min(1,m.elapsed/duration);
     pet.contact(action,progress);
     if(progress>=1&&!m.saving){
       m.saving=true;
       void (async()=>{
         try{
           const sent=await sendSceneState(state());if(!sent.ok)throw Error('pet_observation_failed');
           const result=await petRequest('pet/complete',{request_id:id});
           if(job?.id!==id)return;
           petLife=result.pet;dishPanel.update(petLife);job.careReceipt=result.receipt;
           if(result.receipt.mayAppraise)idle.smile(performance.now()/1000,.68);
           phase('rise');
         }catch(error){if(job?.id===id){m.error=error.message;phase('rise');}}
       })();
     }
   }else if(m.phase==='rise'){
     m.rise=Math.min(1,m.elapsed/.95);
     if(m.rise===1)finish(m.error?'failed':job.careReceipt?'completed':'cancelled',m.error);
   }
   return;
 }
 if(motion.kind==='recall'&&motion.closingAt===undefined&&(job.cancelled||job.archive&&motion.elapsed>=5))motion.closingAt=motion.elapsed;
 if(!interactionSample().done)return;
 const kind=motion.kind;motion=null;
 if(kind==='sit'){seated=true;if(job.book&&!job.cancelled)reading.start(job.book.visit,job.book.book);}
 if(kind==='stand'){seated=false;actor.row=sofa.exitRow;}
 if(kind==='inspect')actor.row=fridge.exitRow??2;
 if(kind==='recall')actor.row=2;
 if(job.cancelled){
   if(seated)startMotion('stand');
   else finish('cancelled');
 }else if(kind==='stand'&&job.type!=='stand'){
   actor.mode='idle';
   if(!segments.length)arrive();
 }else if(kind==='recall'&&job.archive?.state==='error')finish('failed',job.archive.result?.error??'archive_unavailable');
 else finish();
}
function chooseFacing(dx,dy,now){
 const next=dy>=0?(dx<0?0:1):(dx<0?2:3);
 if(next===actor.row)return false;
 walkingTurn={from:actor.row,start:now,duration:1000*turnDuration(actor.row,next)};
 actor.row=next;walkSpeed=0;return true;
}
function advance(dt,now){
 if(currentDoor){
   if(interiors.update(dt)&&job){
     if(job.cancelled){finish('cancelled');return;}
     if(['leave','recall','care','dine','check-pet'].includes(job.type)){
       // The hall actor stayed at the doorway while the interior actor moved.
       interiors.leave();changeRoom(null);actor.row=1;
       if(job.type!=='leave'){
         if(!segments.length)arrive();
         return;
       }
     }
     finish();
   }
   return;
 }
 if(job?.loading)return;
 if(!job)return;
 if(motion){advanceMotion(dt);return;}
 if(walkingTurn&&now<walkingTurn.start+walkingTurn.duration)return;
 walkingTurn=null;
 const segment=segments[segmentIndex];
 actor.mode=segment.kind;actor.portalId=segment.portalId??null;
 const target=segment.worldPath[pathIndex],start=actor.worldPoint;
 const remaining=worldLength(start,target),cruise=segment.kind==='ladder'?1.1:segment.kind==='stairs'?1.65:1.85;
 const direction=segment.path[pathIndex].map((v,i)=>v-actor.point[i]);
 if(segment.kind!=='ladder'&&Math.hypot(...direction)>.01&&chooseFacing(...direction,now))return;
 let ahead=remaining;
 for(let i=pathIndex+1;i<segment.worldPath.length;i++)ahead+=worldLength(segment.worldPath[i-1],segment.worldPath[i]);
 const desired=Math.min(cruise,Math.sqrt(2*4.5*ahead));
 walkSpeed+=Math.max(-5*dt,Math.min(6*dt,desired-walkSpeed));
 const speed=Math.max(.12,walkSpeed);
 const changeChart=segment.kind==='ladder'&&distance(segment.path[pathIndex-1],segment.path[pathIndex])<1e-7&&remaining>.01;
 const travel=changeChart?0:segment.kind==='ladder'?ladderTravel(actor.point,segment.path[pathIndex],remaining,dt):Math.min(remaining,speed*dt),part=changeChart||remaining===0?1:travel/remaining;
 const next=start.map((v,i)=>v+(target[i]-v)*part);
 const previous=actor.point;
 if(segment.kind==='walk'){
   const hit=nav.worldCollision(segment.floor,[next[0],next[2]]);
   if(hit){log('unexpected_collision',{hit,world:next});finish('failed','collision:'+hit);return;}
   if(segment.floor==='ground'&&pet.blocksStep(start,next)){
     walkSpeed=0;
     if(now>=(job.petReplanAt??0)){
       job.petReplanAt=now+650;
       try{
         const detour=pet.planWalk({floor:'ground',world:start},{floor:'ground',world:segment.worldPath.at(-1)});
         segments.splice(segmentIndex,1,...detour);pathIndex=1;pet.reserveWalk(segments.slice(segmentIndex));
       }catch(error){finish('failed',error.message);}
     }
     return;
   }
   actor.point=worldToPlate(next,segment.floor);
 }else{actor.point=previous.map((v,i)=>v+(segment.path[pathIndex][i]-v)*part);}
 actor.worldPoint=next;
 const dx=actor.point[0]-previous[0],dy=actor.point[1]-previous[1];
 actor.distance+=travel*52;
 gaitDistance+=travel*gaitRate;
 if(routeLog.length<40000)routeLog.push({...actorPosition(),kind:segment.kind,portalId:segment.portalId});
 if(part===1){
   pathIndex++;
   if(pathIndex>=segment.worldPath.length){
     if(segment.kind==='ladder')actor.row=segment.toFloor==='attic'?3:2;
     actor.floor=segment.toFloor??segment.floor;
     segmentIndex++;pathIndex=1;
     if(segmentIndex>=segments.length)arrive();
   }
 }
}

const statusLabel=document.querySelector('#status');
function showLocation(text){
 if(statusLabel.textContent!==text)statusLabel.textContent=text;
}
function render(){
 lookButton.hidden=!currentDoor||(!interiors.canLook()&&job?.type!=='look');
 lookButton.disabled=job?.type==='look';
 if(currentDoor){
   interiors.draw(ctx,debug);
   const indoor=interiors.snapshot(),sitting=indoor.mode;
   drawMoodAccent(ctx,dialog.display?.parameters,indoor.point,217);
   const presence=dialog.presence;
   const sameSeat=sitting==='seated'&&indoor.supportId&&presence?.roomId===indoor.roomId&&presence.supportId===indoor.supportId&&!presence.moving;
   const seat=sitting==='seated'?interiorSeats(indoor.roomId).find(s=>s.id===indoor.supportId):null;
   const watching=['watch-whale','react-splash'].includes(indoor.occupation?.state);
   const game=indoor.occupation?.state==='at-card-table'&&presence?.gameTable;
   const label=(game&&'杀戮尖塔Ⅱ · '+gameCaption(game))||(watching&&'在看小鲸鱼短片')||(sameSeat&&presence.activityDetail)||(seat&&'坐在'+seat.label+'上')||
     {walk:'走动中',sit:'正在坐下',look:'回头看向你',stand:'正在起身'}[sitting];
   showLocation(currentDoor.name+(label?' · '+label:''));
   return;
 }
 ctx.drawImage(background,0,0);body.clearRect(0,0,SCENE.width,SCENE.height);
 climbTelemetry=null;
 const [x,y]=actor.point,moving=!!job&&!motion,now=performance.now()/1000;
 const idleFrame=idle.sample(now);
 const sample=idleHold?(idleFrame?.key==='seat'?sofaMotion.sample('seated',0,actor.row):null):interactionSample();
 if(job?.type!=='dine'||job.placed)diningMotion.drawBowl(ctx,motion?.kind==='dine'?sample:null,ateAtTable);
 const story=reading.current,petPose=story?pet.snapshot():null;
 if(story&&bookOnSeat(story.phase))sofaMotion.drawStowedBook(ctx,story.page);
 let bounds,servingPosition;
 if(sample){
   if(!idleHold&&motion?.kind==='serve-rice'){
     riceService.appliance(ctx,sample);riceService.drawBody(body,sample,now);
   }else if(!idleHold&&motion?.kind==='set-bowl'){
     const facing=turnFrame(motion.entryRow,0,motion.elapsed/.36);
     surface.draw(body,facing.sheet==='turn'?turn:walk,{sx:facing.column*288,sy:facing.row*288,sw:288,sh:288,dx:x-144*scale,dy:y-270*scale,dw:cellSize,dh:cellSize});
     const hand=riceService.carriedPoint(actor.point,facing.sheet==='turn'?0:facing.row,0);
     const u=Math.max(0,Math.min(1,(motion.elapsed-.36)/.44));
     servingPosition=hand.map((v,i)=>v+(bowlOnTable[i]-v)*u);
     drawRiceBowl(body,servingPosition,1);
   }else if(!idleHold&&motion?.kind==='dine'){
     diningMotion.draw(body,sample,now);
   }else if(motion?.kind==='check-pet'){
     const subject=job.checkBody?pet.snapshot():PET_PLACES.bowl;
     bounds=petDrawing.drawKeeper(body,actor,{action:'inspect',phase:'lower',elapsed:motion.elapsed},subject,now);
   }else if(!idleHold&&motion?.kind==='care'){
     bounds=petDrawing.drawKeeper(body,actor,{...motion,action:job.action},pet.snapshot(),now);
   }else if(!idleHold&&motion?.kind==='recall'){
     atticMotion.drawActor(body,sample,now);
   }else if(!idleHold&&motion?.kind==='inspect'){
     fridgeMotion.drawScene(ctx,sample,now);
     fridgeMotion.drawActor(body,sample,now);
   }else if(story&&['wait-ball','pick-ball','roll-ball'].includes(story.phase)){
     sofaMotion.drawBallAction(body,actor,{...story,ballPoint:petPose.play?.ball?.point},now);
   }else sofaMotion.draw(body,sample,now,idleFrame?.key==='seat'?idleFrame:null,
     story&&readingAtSeat(story.phase)?{...story,petPoint:petPose.point}:null);
   bounds??=sample.bounds;
 }else{
   body.save();body.fillStyle='#142b5150';body.beginPath();body.ellipse(x,y-2,visualHeight*.1875,visualHeight*.052,0,0,Math.PI*2);if(actor.mode!=='ladder')body.fill();body.restore();
   const col=moving&&!idleHold?[0,3,2,1][Math.floor(gaitDistance/14)%4]:0;
   const top=y-270*scale,left=x-144*scale;
   const pivot=moving&&walkingTurn&&actor.mode!=='ladder'
     ?turnFrame(walkingTurn.from,actor.row,(now*1000-walkingTurn.start)/walkingTurn.duration):null;
   const idlePose=idleFrame?.key.startsWith('stand-');
   const row=idlePose?Number(idleFrame.key.slice(-1)):actor.mode==='ladder'?2:actor.row;
   if(actor.mode==='ladder'){
    const held=idleHold?idleConnector:null;
    const seg=held?.segment??segments[segmentIndex]??pausedConnector?.segment;
    const path=seg?.path??[],index=held?.pathIndex??pausedConnector?.pathIndex??pathIndex;
    const a=path[Math.max(0,index-1)]??actor.point,b=path[index]??actor.point;
    const descending=seg?.toFloor==='upper',position=ladderPosition(actor.point,descending);
    climbTelemetry=atticMotion.drawClimb(body,{point:actor.point,...position,descending,vertical:Math.abs(a[0]-b[0])<.01,atTop:actor.worldPoint[1]>=7.99,moving:moving&&!idleHold,
      breathing:idleFrame?.key==='ladder'?idleFrame.motion:null},now);
    climbTelemetry={...climbTelemetry,...position,descending,point:[...actor.point]};
   }else if(idlePose){
     drawStanding(surface,body,stanceArt,{dx:left,dy:top,dw:cellSize,dh:cellSize},row,standingRigs[row],idleFrame);
   }else surface.draw(body,pivot?.sheet==='turn'?turn:walk,
     {sx:(pivot?.column??col)*288,sy:(pivot?.row??row)*288,
      sw:288,sh:288,dx:left,dy:top,dw:cellSize,dh:cellSize},
     moving&&!pivot?{rig:standingRigs[row],motion:idle.movingMotion(now)}:{});
   if(job?.carryRice)riceService.carry(body,actor.point,pivot?.sheet==='walk'?pivot.row:row,pivot?0:col);
   bounds=climbTelemetry?.bounds??{left:left-2,top:top-3,size:cellSize+6};
 }
 const onSofa=story?readingAtSeat(story.phase)||['stand','sit'].includes(story.phase):seated;
 const supportId=motion?.kind==='dine'&&sample?.seatAmount>.3?dining.chair:onSofa||motion?.kind==='sit'||motion?.kind==='stand'?sofa.target:null;
 painter(body,{...actor,supportId,point:sample?.point??actor.point,worldPoint:sample?.worldPoint??actor.worldPoint},bounds.left,bounds.top,bounds.size);
 if(sample?.kind==='dine')diningMotion.drawHandsOverTable(body,sample,now);
 if(servingPosition)diningMotion.drawServingOverTable(body,servingPosition);
 const pos=sample?.worldPoint??actor.worldPoint;
 const layers=petDrawing.elements(pet.snapshot(),{bed:PET_PLACES.bed.world,bowl:PET_PLACES.bowl.world},petLife,
   motion?.kind==='care'&&job.action==='feed'&&motion.phase==='contact'&&motion.elapsed>.45&&motion.elapsed<2.55);
 drawnActorDepth=actor.floor!=='ground'||actor.mode==='stairs'?Infinity:
   supportId===sofa.target&&sample?sofaActorDepth(sample):pos[0]+pos[2];
 layers.push({depth:drawnActorDepth,draw:c=>c.drawImage(actorLayer,0,0)});
 layers.sort((a,b)=>a.depth-b.depth).forEach(o=>o.draw(ctx));
 if(motion?.kind==='care'&&job.action==='pet')petDrawing.drawContactHand(ctx,actor,{...motion,action:job.action},pet.snapshot());
 if(motion?.kind==='care'&&motion.phase==='contact'&&job.action==='feed'&&petLife.bowl===0){
   const bowl=PET_PLACES.bowl.point,sign=Math.sign(bowl[0]-actor.point[0]);
   petDrawing.fallingFood(ctx,[actor.point[0]+sign*37,actor.point[1]-20],bowl,motion.elapsed);
 }
 drawMoodAccent(ctx,dialog.display?.parameters,sample?.point??actor.point,visualHeight);
 if(motion?.kind==='inspect')fridgeMotion.drawFront?.(ctx,sample,now);
 if(debug){
  ctx.save();ctx.lineWidth=1.5;
  for(const f of SCENE.floors){ctx.strokeStyle=f.id===actor.floor?'#42f8dc':'#59b5f780';ctx.stroke(path2D(f.boundary));}
  ctx.fillStyle='#ef4f7638';ctx.strokeStyle='#f5536c';for(const o of HUMAN_HALL.obstacles.filter(o=>o.floor===actor.floor)){const p=path2D(o.polygon);ctx.fill(p);ctx.stroke(p);}
  ctx.strokeStyle='#ffd94a';ctx.lineWidth=2;for(const s of segments){ctx.beginPath();s.path.forEach(([a,b],i)=>i?ctx.lineTo(a,b):ctx.moveTo(a,b));ctx.stroke();}
  const id=document.querySelector('#owner').value,node=roomNode(id);
  if(node){
    ctx.strokeStyle='#ffd640';for(const o of OCCLUDERS.filter(o=>o.ownerId===id))ctx.stroke(shape(o.polygon));
    const floor=SCENE.floors.find(f=>floorElevation(f.id)===node.floor)?.id;
    const pieces=new Map();
    for(const n of [node,...ownedParts(id)])for(const piece of n.collisionShapes?.length?n.collisionShapes:[n]){
      pieces.set(piece.id,{...piece,primary:n===node});
    }
    for(const obj of pieces.values()){
      const [a,b,c,A,B,C]=obj.bounds,corners=obj.worldPolygon??[[a,c],[A,c],[A,C],[a,C]];
      const bottom=corners.map(([x,z])=>worldToPlate([x,b,z],floor)),top=corners.map(([x,z])=>worldToPlate([x,B,z],floor));
      if([...bottom,...top].some(p=>!p))continue;
      ctx.strokeStyle=obj.primary?'#b8fff3':'#ffacd6';ctx.lineWidth=1;
      const edges=corners.flatMap((p,i)=>splitAtRegistrationEdges(floor,p,corners[(i+1)%corners.length]).slice(0,-1));
      for(const height of [b,B])ctx.stroke(shape(edges.map(([x,z])=>worldToPlate([x,height,z],floor))));
      ctx.beginPath();
      const stride=Math.max(1,Math.floor(corners.length/4));
      for(let i=0;i<corners.length;i+=stride){ctx.moveTo(...bottom[i]);ctx.lineTo(...top[i]);}
      ctx.stroke();
    }
  }
  ctx.fillStyle='#fff';ctx.beginPath();ctx.arc(x,y,2.5,0,Math.PI*2);ctx.fill();ctx.restore();
 }
 const interactionLabels={dine:({turn:'走到餐椅旁',sit:'正在坐下',eat:'正在吃白饭','pick-up':'正在端碗','put-down':'正在放碗',stand:'正在离开餐桌'})[sample?.phase],inspect:'正在查看冰箱',sit:'正在坐下',stand:'正在起身',care:job?.action==='pet'?'正在摸摸小鲸宠':job?.action==='revive'?'正在照顾饿晕的小鲸宠':'正在给小鲸宠添粮',recall:sample?.closing?'正在收好资料':'正在翻查旧档'};
 const bookStatus=story&&(story.phase==='read'||story.phase==='turn-page'? `在沙发读《${story.title}》 · 第 ${story.page} 页`:
   ['look','pin-page'].includes(story.phase)?'留住书页，看向脚边':story.phase==='reopen-book'?'翻回书页':'在沙发边陪小家伙');
 const mealLabel=motion?.kind==='serve-rice'?({ 'face-cooker':'来到饭煲旁','reach-lid':'伸手揭盖','open-lid':'打开饭煲','scoop-rice':'舀白饭','close-lid':'盖好饭煲','lift-bowl':'端起饭碗','put-away':'收好饭煲'})[sample?.phase]:motion?.kind==='set-bowl'?'把饭放到餐桌上':job?.carryRice?(job.cancelled?'先把手里的饭放好':'端饭去餐桌'):null;
 const checkLabel=job?.type==='check-pet'?(motion?.kind==='check-pet'?(job.checkBody?'蹲下查看小鲸宠':'蹲下查看食盆'):(job.checkBody?'去小鲸宠身边':'去厨房食盆旁')):null;
 showLocation(checkLabel??mealLabel??(bookStatus?bookStatus:motion?interactionLabels[motion.kind]:seated?'坐在沙发上':job?(actor.mode==='ladder'?'正在前往阁楼':actor.mode==='stairs'?'正在走楼梯':'正在走动'):pausedConnector?(actor.mode==='ladder'?'梯子上 · 已停下':'楼梯上 · 已停下'):`${floorNames[actor.floor]} · 待机`));
}
function stepSimulation(now){
 if(now<=last)return;
 let elapsed=Math.min(5,Math.max(0,(now-last)/1000)),at=now-elapsed*1000;last=now;
 // Rendering may be throttled while this room is covered. Preserve elapsed
 // simulation time with the same small collision steps; do not discard it.
 while(elapsed>1e-7){
  const dt=Math.min(.05,elapsed);elapsed-=dt;at+=dt*1000;
  if(idleHold&&idle.isReady(at/1000)){idleHold=false;idleConnector=null;idle.reset();}
  if(!idleHold)advance(dt,at);
  pet.step(dt,{actor,roomId:currentDoor?.roomId??'hall',life:petLife,readingId:reading.current?.visit});
  if(reading.current)reading.step(dt,pet);
 }
 if(currentDoor)return;
 if(!job&&!motion){
   if(pausedConnector?.segment.kind==='ladder')idle.setPose('ladder',now/1000);
   else if(seated)idle.setPose('seat',now/1000);
   else actor.row=idle.stand(actor.row,now/1000,!pausedConnector&&!reading.current);
 }else if(!idleHold)idle.reset();
}
let paintFrame=0, hostVisible=dialog.visible??!document.hidden;
const isVisible=()=>window.fishHome?hostVisible:!document.hidden;
function tick(now){paintFrame=0;if(!isVisible())return;stepSimulation(now);render();paintFrame=requestAnimationFrame(tick);}
function syncVisibility(visible){
 hostVisible=visible;
 if(isVisible()){if(!paintFrame)paintFrame=requestAnimationFrame(tick);}
 else {cancelAnimationFrame(paintFrame);paintFrame=0;}
}
window.roomScene={
 execute,snapshot:state,receipt:id=>receipts.get(id),characterAt:hitActor,
 validate(floor,point){
   if(Object.hasOwn(ROOM_INTERIORS,floor))return validateInterior(floor,{point});
   const collision=nav.collision(floor,point);return {ok:!collision,collision};
 },
 validateWorld(floor,world){
   if(Object.hasOwn(ROOM_INTERIORS,floor))return validateInterior(floor,{world});
   const collision=nav.worldCollision(floor,[world[0],world[2]]);return {ok:!collision,collision};
 },
 inspectSpace:()=>currentDoor?ROOM_INTERIORS[currentDoor.roomId]:HUMAN_HALL,inspectWhitebox:spatialDescription,
 getTrace:()=>routeLog.slice(),setDebug:value=>{debug=!!value;},setClean:value=>document.body.classList.toggle('clean',!!value)
};
function sendWalk(target){return execute({request_id:crypto.randomUUID(),type:'walk',target});}
async function tour(){
 if(tourRunning||job)return;tourRunning=true;
 for(const target of SCENE.tour??SCENE.landmarks.map(p=>p.id)){
  if(!tourRunning)break;const receipt=sendWalk(target);
  if(receipt.status==='rejected'){log('tour_blocked',{target,error:receipt.error});break;}
  while(tourRunning&&receipts.get(receipt.request_id)?.status==='running')await new Promise(r=>setTimeout(r,100));
  if(receipts.get(receipt.request_id)?.status!=='completed')break;
  await new Promise(r=>setTimeout(r,500));
 }
 tourRunning=false;
}
const ownerSelect=document.querySelector('#owner');
for(const id of new Set([...OCCLUDERS.filter(p=>p.ownerId).map(p=>p.ownerId),...PET_NODES.map(p=>p.id)])){
 const o=document.createElement('option');o.value=id;o.textContent=roomNode(id)?.name??id;ownerSelect.append(o);
}
function describeOwner(){
 const id=ownerSelect.value,owner=roomNode(id),children=ownedParts(id);
 const count=OCCLUDERS.filter(o=>o.ownerId===id).length;
 document.querySelector('#owner-info').textContent=owner?owner.name+(PET_NODES.some(p=>p.id===id)?' · 前沿和后沿独立遮挡，地面轮廓参与寻路':' · '+count+' 处原画轮廓')+(children.length?'。所属部件：'+children.map(n=>n.name??n.id).join('、'):''):'';
}
ownerSelect.onchange=()=>{debug=true;document.querySelector('#debug').checked=true;describeOwner();};
describeOwner();
document.querySelector('#tour').onclick=tour;
document.querySelector('#fridge').onclick=async()=>{
 if(!window.fishHome)return execute({request_id:crypto.randomUUID(),type:'inspect',target:fridge.target});
 const button=document.querySelector('#fridge');button.disabled=true;
 try{dialog.showReading(await window.fishHome.read('fridge'));}
 catch(error){dialog.showReading({title:'厨房冰箱',lines:[error.message||'这次没有读到额度。']});}
 finally{button.disabled=false;}
};
const sitOn=id=>execute({request_id:crypto.randomUUID(),type:'sit',target:id});
document.querySelector('#sit').onclick=()=>sitOn(currentDoor?interiorSeats(currentDoor.roomId)[0].id:sofa.target);
document.querySelector('#stand').onclick=()=>execute({request_id:crypto.randomUUID(),type:'stand'});
const lookBack=()=>execute({request_id:crypto.randomUUID(),type:'look'});
lookButton.onclick=lookBack;
document.querySelector('#leave').onclick=()=>execute({request_id:crypto.randomUUID(),type:'leave'});
document.querySelector('#stop').onclick=()=>execute({request_id:crypto.randomUUID(),type:'stop'});
document.querySelector('#inspect').onclick=()=>{const panel=document.querySelector('#panel');panel.hidden=!panel.hidden;};
document.querySelector('#debug').onchange=e=>debug=e.target.checked;
document.querySelector('#fullscreen').onclick=()=>document.fullscreenElement?document.exitFullscreen():document.querySelector('main').requestFullscreen();
function rebuildPlaces(){
 const container=document.querySelector('#places');
 container.replaceChildren();
 const seats=currentDoor?interiorSeats(currentDoor.roomId):[];
 document.querySelector('#sit').textContent=currentDoor?'坐到'+seats[0].label:'坐沙发';
 const places=currentDoor?ROOM_INTERIORS[currentDoor.roomId].landmarks:SCENE.landmarks;
 if(!currentDoor){
   const read=document.createElement('button');read.textContent='在沙发上接着读书';
   read.onclick=()=>window.fishHome?window.fishHome.readOnSofa():reading.current??execute({type:'sit',target:sofa.target,activity:'reading',request_id:crypto.randomUUID()});
   container.append(read);
   for(const [label,run] of [['在餐桌吃饭',()=>execute({request_id:crypto.randomUUID(),type:'dine',target:dining.target})],['叫它过来',()=>pet.call()],['摸摸小鲸宠',()=>askForCare('pet')],['查看宠物食盆',()=>dishPanel.open()]]){
     const button=document.createElement('button');button.textContent=label;button.onclick=run;container.append(button);
   }
 }
 for(const place of places){
   const button=document.createElement('button');
   const door=currentDoor?null:findDoor(place.id);
   const seat=seats.find(s=>s.id===place.id);
   button.textContent=door?'进入'+door.name:seat?'坐到'+seat.label:place.label??place.name??place.id;
   button.onclick=()=>{
     if(door)return execute({request_id:crypto.randomUUID(),type:'enter',target:door.roomId});
     if(seat)return sitOn(seat.id);
     if(currentDoor&&place.id==='exit')return execute({request_id:crypto.randomUUID(),type:'leave'});
     return sendWalk(place.id);
   };
   container.append(button);
 }
}
rebuildPlaces();
function pointerPoint(e){
 const bounds=canvas.getBoundingClientRect();
 return [(e.clientX-bounds.left)*canvas.width/bounds.width,(e.clientY-bounds.top)*canvas.height/bounds.height];
}
function seatAt(point){
 if(!currentDoor)return null;
 return interiorSeats(currentDoor.roomId).find(({point:[x,y]})=>((x-point[0])/34)**2+((y-point[1])/21)**2<=1);
}
function hitActor(point){
 if(currentDoor)return interiors.hitActor(point);
 const [x,y]=point.map(Math.floor);
 if(x<0||y<0||x>=actorLayer.width||y>=actorLayer.height)return false;
 if(Math.abs(x-actor.point[0])>cellSize||Math.abs(y-actor.point[1])>cellSize+45)return false;
 if(body.getImageData(x,y,1,1).data[3]<=192)return false;
 return !petDrawing.pick(point,drawnActorDepth);
}
function petHit(point){
 if(currentDoor)return null;
 return petDrawing.pick(point);
}
canvas.onpointermove=e=>{
 const point=pointerPoint(e),door=currentDoor?null:doorAt(point),seat=seatAt(point);
 if(hitActor(point)){canvas.title=(currentDoor&&interiors.canLook()?'单击回头':'单击招呼')+' · 双击聊天';canvas.style.cursor='pointer';return;}
 const hit=petHit(point);
 if(hit){canvas.title=hit==='bowl'?'查看宠物食盆':petLife.stage==='fainted'?'扶起喂食':hit==='nest'?'去鲸尾窝陪它':'摸摸小鲸宠';canvas.style.cursor='pointer';return;}
 const archive=hitsArchive(point);
 canvas.title=archive?'翻查阁楼旧档':door?'进入'+door.name:seat?'坐到'+seat.label:'';
 canvas.style.cursor=archive||door||seat?'pointer':'';
};
let greetingTimer, firstTap;
canvas.onclick=e=>{
 const point=pointerPoint(e),door=currentDoor?null:doorAt(point);
 const onActor=hitActor(point),room=currentDoor?.roomId??'hall';
 if(e.detail>=2&&firstTap?.room===room&&(onActor||Math.hypot(point[0]-firstTap.point[0],point[1]-firstTap.point[1])<8)){
   clearTimeout(greetingTimer);firstTap=null;dialog.open();return;
 }
 clearTimeout(greetingTimer);firstTap=null;
 if(onActor){
   firstTap={room,point};
   greetingTimer=setTimeout(()=>{
     if(room!==(currentDoor?.roomId??'hall'))return;
     if(currentDoor&&interiors.canLook())lookBack();
     else execute({request_id:crypto.randomUUID(),type:'smile',intensity:.85});
   },520);
   return;
 }
 if(hitsArchive(point)){archiveView.open();return;}
 const hit=petHit(point);
 if(hit==='bowl'){void dishPanel.open();return;}
 if(hit){void askForCare(petLife.stage==='fainted'?'revive':'pet');return;}
 const seat=seatAt(point);if(seat){sitOn(seat.id);return;}
 const command=door?{type:'enter',target:door.roomId}:{type:'walk',floor:currentDoor?.roomId??actor.floor,point};
 const result=execute({request_id:crypto.randomUUID(),...command});
 if(result.status==='rejected')document.querySelector('#readout').textContent=`不可到达：${result.error}`;
};
canvas.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();dialog.open();}};
if(!new URLSearchParams(location.search).has('fresh'))try{
 const saved=window.fishHome?(await window.fishHome.restore()??{interior:{roomId:'bedroom',interaction:{target:'desktop-chair',seated:true}}})
   :JSON.parse(localStorage.getItem('tidal-room-fixed-v3.2'));
 if(saved?.pet)pet.restore(saved.pet);
 if(saved?.pausedConnector&&SCENE.portals.some(p=>p.id===saved.pausedConnector.segment.portalId)){Object.assign(actor,saved.actor);pausedConnector=saved.pausedConnector;}
 else if(saved?.actor){
   // A seal may pass the empty landing in front of the cushion before the
   // seated reader gets up. Reserve that landing only when her feet are on it.
   const stillOnCushion=saved.seated&&saved.sofaReading&&readingAtSeat(saved.sofaReading.phase);
   const feet=restoreHallFoot(saved.actor,stillOnCushion?null:pet.snapshot().worldPoint);
   if(feet)Object.assign(actor,saved.actor,feet);
   seated=saved.seated===true&&actor.floor===sofa.approach.floor&&worldLength(actor.worldPoint,sofa.approach.world)<.01;
   if(seated)reading.restore(saved.sofaReading);
   actor.mode=seated?'seated':'idle';
 }
 const door=findDoor(saved?.interior?.roomId);
 if(door){
   // Restore the registered hall-side return position even after reloading
   // halfway through an interior walk. New commands start from the saved feet.
   actor.floor=door.landmark.floor;actor.point=[...door.landmark.point];actor.worldPoint=[...door.landmark.world];
   actor.mode='idle';actor.portalId=null;pausedConnector=null;seated=false;
   await interiors.enter(door.roomId,saved.interior);
   changeRoom(door);
 }
}catch(error){log('restore_failed',{message:error.message});}
const stream=new EventSource('/api/events');stream.onmessage=e=>{
 const {command}=JSON.parse(e.data);if(!command)return;
 const result=execute(command);
 if(command.type==='recall'&&result.status==='rejected')archiveView.complete(command.request_id,'rejected',result.error);
};
let lastHeartbeat=0, lastCheckpoint=0;
setInterval(()=>{
 const now=performance.now();
 if(now-last>450)stepSimulation(now);
 if(now-lastCheckpoint>=5000){persist();lastCheckpoint=now;}
 if(now-petRead>=7000){petRead=now;void petRequest('pet').then(value=>{if(!motion?.saving){petLife=value;dishPanel.update(value);}}).catch(()=>{});}
 const visible=isVisible();
 if(!visible&&!job&&now-lastHeartbeat<1900)return;
 lastHeartbeat=now;
 const snapshot=state();
 if(visible){
   dialog.followPlace();
   document.querySelector('#readout').textContent=JSON.stringify({actor:snapshot.actor,request:snapshot.activeRequest,last:snapshot.receipts.at(-1)},null,2);
 }
 sendSceneState(snapshot).catch(()=>{});
},500);
const stopVisibility=window.fishHome?.onVisibility?.(syncVisibility);
dialog.onVisibility(syncVisibility);
document.addEventListener('visibilitychange',()=>{if(!window.fishHome)syncVisibility(!document.hidden);});
window.addEventListener('pagehide',()=>{
 persist();
 if(job&&(currentDoor||['enter','recall','care','dine','check-pet'].includes(job.type))){
   const position=actorPosition(),finishedAt=new Date().toISOString();
   for(const request_id of [job.id,...stopRequests]){
     navigator.sendBeacon('/api/receipt',JSON.stringify({request_id,status:'interrupted',error:'scene_closed',
       roomId:currentDoor?.roomId??'hall',actor:position,finishedAt}));
   }
 }
 stopVisibility?.();stream.close();
});
window.addEventListener('pageshow',event=>{if(event.persisted)location.reload();});
log('ready',{baseImage:'assets/room.png'});syncVisibility(dialog.visible??!document.hidden);
