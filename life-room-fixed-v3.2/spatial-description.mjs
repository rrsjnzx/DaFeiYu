import {SCENE} from './scene-data.mjs';
import {dining} from './dining-motion.mjs';
import {WHITEBOX} from './whitebox.mjs';
import {OCCLUDERS} from './occlusion-data.mjs';
import {ROOM_DOORS} from './room-doors.mjs';
import {ROOM_INTERIORS,interiorSeats} from './subrooms.mjs';
import {PET_NODES,PET_PLACES,HUMAN_HALL} from './pet-room.mjs';
const children=new Map();
for(const n of WHITEBOX.nodes.filter(n=>n.visibleInPlate&&n.parentId)){
 if(!children.has(n.parentId))children.set(n.parentId,[]);
 children.get(n.parentId).push(n);
}
export function ownedParts(id){
 return (children.get(id)??[]).flatMap(n=>[n,...ownedParts(n.id)]);
}
export function spatialDescription(){
 return {version:SCENE.version,units:'metres',
   actions:[
     {type:'dine',target:dining.target,behavior:'Approach the rear dining chair, sit, eat rice and put down the bowl before standing. A stop lets her lower the bowl and leave the chair.'},
      {type:'call',behavior:'Call the pet from the hall floor. A healthy pet may approach and greet, then resume its own activity.'},
      {type:'sleep',behavior:'In the bedroom, approach the bed, get under the covers and remain asleep.'},
      {type:'wake',behavior:'In the bedroom, wake and get back onto the walkable floor.'},
     {type:'care',action:['feed','pet','revive'],behavior:'Walk to the pet and complete the contact. Feeding a full pet stocks one portion. Revive a fainted pet where it lies. Read GET /api/pet for hunger and the last care receipt.'},
   {type:'walk',target:'landmark id, a walkable world point, or a plate point in the current room',behavior:'Walking to a hall door landmark ends at the threshold. A seated actor stands before walking.'},
     {type:'enter',target:'roomId or hall door landmark id',behavior:'Follow the hall route to the registered door, then enter its room. Completion includes roomId and the interior actor position.'},
     {type:'leave',behavior:'Walk to the current room exit, then return to the same hall door and storey.'},
     {type:'inspect',target:'kitchen.fridge',behavior:'Walk to the handle, open, look inside, close and release.'},
     {type:'sit',target:'living.sofa in hall, or a seat id in the current room (rooms[].seats)',behavior:'Walk to the approach and sit facing the seat direction. Remains seated until the next movement.'},
     {type:'stand',behavior:'Rise from the occupied seat and return to its walkable approach.'},
     {type:'look',target:'optional occupied seat id',behavior:'On a seat with canLook, glance back toward the viewer and face the workstation again. The character stays seated throughout.'},
     {type:'smile',intensity:'number from 0 to 1',behavior:'Start a brief smile at the requested strength. It eases from the current expression and fades naturally while the current activity continues.'},
     {type:'recall',target:'attic.archive',query:'nonempty keyword string up to 200 characters',behavior:'Leave the current room and walk upstairs to the attic chest. Retrieve existing shared memory on arrival, read the folio, then replace it. A receipt separates found/not_found/error from animation completion. Cancel with stop.'},
     {type:'stop',behavior:'Stop walking immediately. Finish the active contact and safe exit before returning completed.'}
   ],
   rooms:ROOM_DOORS.map(({roomId,name,landmark,face})=>({
     roomId,name,door:landmark,face,entry:ROOM_INTERIORS[roomId].entry,landmarks:ROOM_INTERIORS[roomId].landmarks,seats:interiorSeats(roomId)
   })),
   nodes:[...WHITEBOX.nodes.map(node=>node.kind==='door'?{...node,walkPolicy:'enter through registered hall landmark',interaction:{...node.interaction,scene_status:'connected',command:{type:'enter',target:node.interaction.id}}}:node),...PET_NODES],
   petPlaces:PET_PLACES,bindings:OCCLUDERS.map(({id,floor,ownerId,partId,structural,backdrop,mount,surface,polygon})=>({id,floor,ownerId,partId,structural,backdrop,mount,surface,polygon})),floors:SCENE.floors,obstacles:HUMAN_HALL.obstacles,portals:SCENE.portals,landmarks:[...HUMAN_HALL.landmarks,dining.approach]};
}
