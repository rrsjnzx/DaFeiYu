import {SCENE} from './scene-data.mjs';
import {createNavigation, distance} from './navigation.mjs';
import {floorElevation,plateToWorld,worldToPlate} from './whitebox.mjs';
import {createPetPlay} from './pet-play.mjs';

const floor='ground', bellyRadius=.38, bodyClearance=.64;
const floorPoint=world=>({floor,world:[...world],point:worldToPlate(world,floor)});
const place=(x,y)=>floorPoint(plateToWorld([x,y],floor));
const xz=p=>[p[0],p[2]];
const apart=(a,b)=>distance(xz(a),xz(b));
const clearFoot=(nav,world)=>world?.length===3&&world.every(Number.isFinite)&&world[1]===0&&!nav.worldCollision(floor,xz(world));
function aroundBody(plannerRadius,body,bodyRadius,clearanceScene){
  const polygon=Array.from({length:12},(_,i)=>{
    const a=i*Math.PI/6,r=bodyRadius/Math.cos(Math.PI/12);
    return [body[0]+r*Math.cos(a),body[2]+r*Math.sin(a)];
  });
  return createNavigation({...clearanceScene,calibration:{...SCENE.calibration,collisionRadius:plannerRadius},
    obstacles:[...clearanceScene.obstacles,{id:'other-body',floor,worldPolygon:polygon}]});
}

// Coordinates come from the approved painting. The bowl, nose, belly and
// caregiver's shoes have distinct contacts on the same registered floor.
export const PET_PLACES={
  bed:place(642,866), bowl:place(187,773), feeding:place(211,765),
  caregiverBowl:place(153,756), caregiverBed:place(702,854)
};
function footprint(id,label,anchor,rx,ry,down,height,asset,target){
  const [x,y]=anchor.point,polygon=Array.from({length:16},(_,i)=>{
    const angle=2*Math.PI*i/16;
    return [x+rx*Math.cos(angle),y+down+ry*Math.sin(angle)];
  });
  const worldPolygon=polygon.map(p=>xz(plateToWorld(p,floor))),xs=worldPolygon.map(p=>p[0]),zs=worldPolygon.map(p=>p[1]);
  const worldBounds=[Math.min(...xs),0,Math.min(...zs),Math.max(...xs),height,Math.max(...zs)];
  return {id,label,sourceIds:[id],floor,worldPolygon,polygon,worldBounds,blocksMovement:true,asset,target,anchor:anchor.point};
}
// Walls and embroidery of the tall back of the nest are above the floor.
// Only its base is solid to a person. The seal can climb into its own cushion.
export const PET_FURNITURE=[footprint('pet-nest','鲸尾窝',PET_PLACES.bed,52,14,2,.49,'pet-nest.png','pet-bed'),
  footprint('pet-dish','星纹食盆',PET_PLACES.bowl,15,5,3,.18,'pet-dish-empty.png','pet-bowl')];
export const PET_LANDMARKS=[
  {id:'pet-bowl',label:'厨房食碗旁',name:'厨房食碗旁',...PET_PLACES.caregiverBowl},
  {id:'pet-bed',label:'客厅宠物窝旁',name:'客厅宠物窝旁',...PET_PLACES.caregiverBed}
];
export const HUMAN_HALL={...SCENE,obstacles:[...SCENE.obstacles,...PET_FURNITURE],landmarks:[...SCENE.landmarks,...PET_LANDMARKS]};
const petHall={...SCENE,obstacles:[...SCENE.obstacles,PET_FURNITURE[1]],calibration:{...SCENE.calibration,collisionRadius:bellyRadius}};
const petNav=createNavigation(petHall),humanNav=createNavigation(HUMAN_HALL);
const sight=createNavigation({...petHall,calibration:{...petHall.calibration,collisionRadius:.035}});
export function petInSight(a,b){return sight.worldClear(floor,xz(a),xz(b));}
export const PET_NODES=PET_FURNITURE.map(p=>({id:p.id,name:p.label,kind:'furniture',floor:0,bounds:p.worldBounds,
  worldPolygon:p.worldPolygon,visibleInPlate:true,walkPolicy:'reserve-footprint',interaction:{target:p.target,type:'care',action:p.id==='pet-nest'?'pet':'feed'}}));
const restingSpots=[place(708,882),place(620,870),place(790,757),place(544,671)];
const bowlApproach=place(239,770);
// A seal flexes its neck over the rim in this short, signed approach.
// Its round walking clearance still applies to the rest of the room.
const overDish=world=>footToEdge(bowlApproach.world,PET_PLACES.feeding.world,world)<.035;
export function restoreHallFoot(saved,petWorld){
  if(!saved||!SCENE.floors.some(f=>f.id===saved.floor))return null;
  const p=saved.worldPoint??plateToWorld(saved.point,saved.floor),elevation=floorElevation(saved.floor);
  if(!p||p.length!==3||!p.every(Number.isFinite)||Math.abs(p[1]-elevation)>.001)return null;
  const blocked=humanNav.worldCollision(saved.floor,xz(p));
  const busy=petWorld&&saved.floor===floor&&apart(p,petWorld)<bodyClearance;
  if(!blocked&&!busy)return {worldPoint:[...p],point:worldToPlate(p,saved.floor)};
  if(blocked&&!PET_FURNITURE.some(prop=>prop.id===blocked))return null;
  const side=blocked==='pet-nest'?PET_PLACES.caregiverBed:blocked==='pet-dish'?PET_PLACES.caregiverBowl:null;
  const near=side&&(!petWorld||apart(side.world,petWorld)>=bodyClearance)?side:
    reachableSide(p,humanNav,headSide.flatMap(([dx,dy])=>[[dx,dy],[-dx,dy]]),bodyClearance,SCENE.landmarks.find(m=>m.id==='start').world);
  return near?{worldPoint:[...near.world],point:[...near.point]}:null;
}
const smooth=t=>(t=Math.max(0,Math.min(1,t)),t*t*(3-2*t));

// The reach and planted foreflipper are still. Most travel falls in the
// planted pull, then the hindbody catches up. This is the sprite's cycle.
function pull(phase){
  return .80*smooth((phase-.24)/.40)+.20*smooth((phase-.64)/.28);
}
const impulse=t=>Math.floor(t)+pull(t%1);
function personHere(actor,roomId){
  return (!roomId||roomId==='hall')&&actor?.floor===floor&&actor.worldPoint?.[1]<.1&&actor.mode!=='stairs'?actor.worldPoint:null;
}
function reachableSide(beside,nav,screenOffset,minGap,origin,needsContact=false){
  const [u,v]=worldToPlate(beside,floor);
  for(const [dx,dy] of screenOffset){
    const world=plateToWorld([u+dx,v+dy],floor);
    if(!clearFoot(nav,world)||apart(beside,world)<minGap||needsContact&&!petInSight(beside,world))continue;
    try{nav.plan(floorPoint(origin??beside),floorPoint(world));return floorPoint(world);}catch{/* Try the other open side. */}
  }
  return null;
}
function footToEdge(a,b,p){
  const dx=b[0]-a[0],dz=b[2]-a[2];
  const t=Math.max(0,Math.min(1,((p[0]-a[0])*dx+(p[2]-a[2])*dz)/(dx*dx+dz*dz||1)));
  return apart([a[0]+dx*t,0,a[2]+dz*t],p);
}
function entersBody(a,b,body){
  // A restored contact may start inside the clearance. Only motion away
  // from that contact is safe; an endpoint across the body is also farther.
  if(apart(a,body)<bodyClearance){
    return (a[0]-body[0])*(b[0]-a[0])+(a[2]-body[2])*(b[2]-a[2])<0;
  }
  return footToEdge(a,b,body)<bodyClearance;
}
function planPastBody(base,hall,radius,otherRadius,body,from,to,nav=aroundBody(radius,body,otherRadius,hall)){
  const origin=from.world??plateToWorld(from.point,from.floor);
  if(from.floor!==floor||nav.worldCollision(floor,xz(origin))!=='other-body')return nav.plan(from,to);
  // At contact the conservative navigation polygon contains our start.
  // Connect the real feet to its outside by a short, swept outward step.
  const bearing=Math.atan2(origin[2]-body[2],origin[0]-body[0]);
  const reach=radius+otherRadius/Math.cos(Math.PI/12)+.09;
  for(const turn of [0,30,-30,60,-60,90,-90]){
    const angle=bearing+turn*Math.PI/180;
    const side=floorPoint([body[0]+reach*Math.cos(angle),0,body[2]+reach*Math.sin(angle)]);
    if(entersBody(origin,side.world,body)||!base.worldClear(floor,xz(origin),xz(side.world))||!clearFoot(nav,side.world))continue;
    try{
      const rest=nav.plan(side,to),first=rest[0],lead=base.plan(from,side);
      if(first?.kind==='walk'&&first.floor===floor&&lead.length){
        first.worldPath.unshift(...lead[0].worldPath.slice(0,-1));
        first.path.unshift(...lead[0].path.slice(0,-1));
        return rest;
      }
      return [...lead,...rest];
    }catch{/* A different outward heading may connect to the destination. */}
  }
  throw Error('blocked:other-body');
}
const headSide=[[60,-12],[54,-13],[60,-7],[58,-16],[54,-5],[63,-16],[48,-13],[48,4],[43,-17],[45,9]];
const followSides=[[62,9],[-62,9],[57,17],[-57,17],[0,25],[0,-25]];

export function createRoomPet({random=Math.random,now=Date.now}={}){
  let world=[...PET_PLACES.bed.world],facing='left',pose='idle',seconds=0,stride=0;
  let route=[],destination=null,purpose='',rest=3.5,attention=0,replan=0,care=null,progress=0;
  let stage='full',previousHuman=null,owner=null,lastMeal=null,arrivalPose=null,arrivalTime=0;
  let corridor=[],mealTrip=false,blockingOwner=null;
  let begging=null;
  let playTurn=0,playPace=0;
  const play=createPetPlay(HUMAN_HALL,{go:to=>go(to,'play',owner),stop:stopRoute,walk,pose:setPose,face,petPoint:()=>world,now});

  function face(point){
    const dx=worldToPlate(point,floor)[0]-worldToPlate(world,floor)[0];
    if(Math.abs(dx)>.9)facing=dx>0?'right':'left';
  }
  function setPose(next){
    if(pose!==next){pose=next;seconds=0;}
  }
  function stopRoute(){route=[];destination=null;purpose='';playTurn=0;playPace=0;blockingOwner=null;}
  function go(to,reason,avoid=null,detourNav=undefined){
    if(!to)return false;
    if(destination&&purpose===reason&&apart(destination,to.world)<.08)return true;
    try{
      const feeding=apart(to.world,PET_PLACES.feeding.world)<.01;
      const retreat=overDish(world)&&!clearFoot(petNav,world);
      const stops=feeding?[bowlApproach]:[to];
      let from=retreat?bowlApproach:floorPoint(world);
      const path=[];
      if(retreat&&!feeding)path.push(bowlApproach.world);
      for(const stop of stops){
        const segments=avoid?planPastBody(petNav,petHall,bellyRadius,SCENE.calibration.collisionRadius,avoid,from,stop,detourNav):petNav.plan(from,stop);
        path.push(...segments.flatMap(s=>s.worldPath.slice(1)));from=stop;
      }
      if(feeding)path.push(to.world);
      if(reason==='play'&&purpose!==reason){
        const before=facing,u=worldToPlate(world,floor)[0];
        const lead=path.find(p=>Math.abs(worldToPlate(p,floor)[0]-u)>2);
        if(lead)face(lead);
        playTurn=before!==facing ? .32 : 0;playPace=0;
      }
      route=path;blockingOwner=null;
      destination=to.world;purpose=reason;return true;
    }catch{return false;}
  }
  function walk(dt){
    if(blockingOwner&&owner&&apart(blockingOwner,owner)<.12){
      face(owner);setPose(stage==='weak'?'weak':'greet');return;
    }
    blockingOwner=null;
    const playing=purpose==='play';
    if(playing&&playTurn>0){
      playTurn=Math.max(0,playTurn-dt);setPose('greet');return;
    }
    let pace=1;
    if(playing){
      playPace=Math.min(1,playPace+dt*2.6);
      const remaining=distance(worldToPlate(world,floor),worldToPlate(destination,floor));
      // Keep the foreflipper plant and pull; shorten the last strokes and
      // gather momentum again after the planted turn.
      pace=.24+.76*Math.min(playPace,Math.sqrt(Math.min(1,remaining/27)));
    }
    const weak=stage==='weak',next=stride+dt/(weak?.86:.53);
    let stroke=impulse(next)-impulse(stride);
    stride=next%1;
    setPose('move');
    while(route.length&&stroke>1e-7){
      const target=route[0],d=apart(world,target);
      if(d<1e-5){route.shift();continue;}
      const projected=distance(worldToPlate(world,floor),worldToPlate(target,floor));
      const strideMetres=pace*Math.min(weak?.34:.60,(weak?12:18)*d/Math.max(.01,projected));
      const amount=Math.min(d,stroke*strideMetres);
      const move=[world[0]+(target[0]-world[0])*amount/d,0,world[2]+(target[2]-world[2])*amount/d];
      if(owner&&entersBody(world,move,owner)){
        if(replan<=0){
          replan=.85;
          if(purpose==='yield'){
            stopRoute();giveWay();
          }else if(!goAround(owner))blockingOwner=[...owner];
        }
        setPose(stage==='weak'?'weak':'greet');return;
      }
      face(target);world=move;stroke-=amount/strideMetres;
      if(d<=amount+1e-7)route.shift();
    }
    if(!route.length){
      if(purpose==='bed'){arrivalPose='sleep';arrivalTime=12+random()*13;}
      if(purpose==='follow'){arrivalPose='greet';arrivalTime=2.2;}
      stopRoute();rest=3+random()*5;
    }
  }
  function goAround(person){
    if(!destination)return;
    const end=floorPoint(destination),reason=purpose;
    // Allow go() to replace this same destination with a detour.
    destination=null;
    if(go(end,reason,person))return true;
    destination=end.world;return false;
  }
  function carePoint(action){
    if(care?.action===action)return care.approach;
    if((action==='inspect'||action==='revive')&&apart(world,PET_PLACES.feeding.world)>.1){
      const from=owner??PET_PLACES.caregiverBowl.world;
      const nav=apart(from,world)>.75?aroundBody(SCENE.calibration.collisionRadius,world,bellyRadius,HUMAN_HALL):humanNav;
      const sign=facing==='left'?-1:1;
      const sides=[sign,-sign].flatMap(side=>headSide.map(([dx,dy])=>[side*dx,dy]));
      return reachableSide(world,nav,sides,.69,from,true);
    }
    if(action==='pet')return PET_PLACES.caregiverBed;
    return PET_PLACES.caregiverBowl;
  }
  function prepare(action){
    if(!['inspect','pet','feed','revive'].includes(action))return null;
    if(care?.action===action)return care.approach;
    const approach=carePoint(action);
    if(!approach)return null;
    play.skip();
    const target=action==='inspect'||action==='revive'?floorPoint(world):action==='pet'?PET_PLACES.bed:PET_PLACES.feeding;
    if(action==='inspect'&&begging?.phase==='asking')begging.phase='sniffing';
    else if(action!=='inspect')begging=null;
    care={action,approach,target,contact:false};progress=0;attention=0;arrivalPose=null;mealTrip=false;stopRoute();
    if(stage!=='fainted'&&apart(world,target.world)>.065&&!go(target,'care',owner))go(target,'care');
    return approach;
  }
  function ready(action,actor){
    const here=personHere(actor??(owner&&{worldPoint:owner,floor}),null);
    return !!here&&care?.action===action&&route.length===0&&pose!=='move'&&apart(world,care.target.world)<.07&&
      apart(here,care.approach.world)<.30&&(action!=='inspect'||petInSight(here,world)&&apart(here,world)<2.3);
  }
  function contact(action,t){
    if(action==='inspect'||care?.action!==action||!care.contact&&!ready(action))return false;
    if(!care.contact&&action==='revive')care.rescuing=stage==='fainted';
    care.contact=true;progress=Math.max(0,Math.min(1,t));
    if(action==='revive')setPose(care.rescuing?'recover':stage==='weak'?'weak':'greet');
    else if(stage==='fainted')setPose('faint');
    else if(action==='feed'){facing='left';setPose(progress<.23||stage==='full'?'greet':'eat');}
    else {face(care.approach.world);setPose(progress<.19?'greet':'nuzzle');}
    return true;
  }
  function cancelCare(){care=null;progress=0;stopRoute();setPose(stage==='fainted'?'faint':stage==='weak'?'weak':'idle');rest=2.2;}
  function finishCare(){
    const action=care?.action;cancelCare();
    if(action){arrivalPose='greet';arrivalTime=1.7;}
  }
  function call(){if(stage==='fainted'||stage==='weak'||care)return false;play.skip();attention=6;replan=0;arrivalPose=null;rest=0;return true;}
  function follow(person){
    const preference=worldToPlate(world,floor)[0]<worldToPlate(person,floor)[0]?-1:1;
    const choices=followSides.map(([dx,dy])=>[dx*preference,dy]);
    const side=reachableSide(person,petNav,choices,.82,world);
    return side&&go(side,'follow');
  }
  function besideFeet(point,person){
    if(!clearFoot(humanNav,point)||!petInSight(point,person))return false;
    const [u,v]=worldToPlate(point,floor),[px,py]=worldToPlate(person,floor),dx=Math.abs(u-px),dy=v-py;
    // Keep the upturned muzzle visible beside her shoes. A world-space
    // radius alone also admitted the pad behind her dress.
    return dx>=52&&dy>=-12&&dy<=18||dx>=34&&dy>8&&dy<=24;
  }
  function askSide(person){
    const heading=Math.atan2(world[2]-person[2],world[0]-person[0]);
    const detourNav=aroundBody(bellyRadius,person,SCENE.calibration.collisionRadius,petHall);
    const [px,py]=worldToPlate(person,floor),side=worldToPlate(world,floor)[0]<px?-1:1;
    // At the low point of its nod the muzzle extends almost 30 picture
    // pixels towards her. Leave the swinging front tail outside its eyes.
    for(const dy of [0,-5,5,-10,10])for(const sign of [side,-side]){
      const point=plateToWorld([px+84*sign,py+dy],floor);
      if(clearFoot(petNav,point)&&apart(point,person)<1.22&&besideFeet(point,person)&&go(floorPoint(point),'beg',person,detourNav))return true;
    }
    // A chair can leave only a sliver of reachable floor facing her shoes.
    // Fan out from this side first so the pup does not go around her body.
    for(const reach of [.98,.84,1.12])for(let i=0;i<24;i++){
      const turn=Math.ceil(i/2)*(i%2?1:-1),angle=heading+turn*Math.PI/12;
      const point=[person[0]+reach*Math.cos(angle),0,person[2]+reach*Math.sin(angle)];
      if(clearFoot(petNav,point)&&besideFeet(point,person)&&go(floorPoint(point),'beg',person,detourNav))return true;
    }
    return false;
  }
  function leavePerson(){
    stopRoute();begging.phase='sniffing';begging.waited=0;begging.id=null;
  }
  function seekFood(dt,person,walking){
    begging??={phase:'sniffing',waited:0,nextAskAt:0,id:null};
    if(begging.phase==='sniffing'){
      if(apart(world,PET_PLACES.feeding.world)>.07)return false;
      stopRoute();facing='left';setPose('sniff-bowl');
      begging.waited=Math.min(10,begging.waited+dt);
      if(begging.waited<10||!person||now()<begging.nextAskAt)return true;
      begging.phase='seeking';replan=0;
    }
    if(!person){leavePerson();return false;}
    const d=apart(world,person),close=d>=bodyClearance-.01&&d<1.22&&besideFeet(world,person);
    if(begging.phase==='asking'){
      if(!close||seconds>=6.5){leavePerson();return false;}
      face(person);setPose('beg-food');return true;
    }
    const stillApproaching=purpose==='beg'&&destination&&apart(world,destination)>.045;
    if(close&&!walking&&!stillApproaching){
      stopRoute();face(person);setPose('beg-food');begging.phase='asking';
      const at=now();begging.id='food-ask-'+at;begging.nextAskAt=at+180000;return true;
    }
    if(replan<=0&&(!route.length||!destination||apart(destination,person)>1.65)){
      if(!askSide(person)){leavePerson();begging.nextAskAt=now()+12000;return false;}
      replan=1;
    }
    if(route.length)walk(dt);else {face(person);setPose('greet');}
    return true;
  }
  function reserveWalk(route){
    corridor=route.filter(s=>s.kind==='walk'&&s.floor===floor).flatMap(s=>
      s.worldPath.slice(1).map((p,i)=>[s.worldPath[i],p]));
  }
  function planWalk(from,to){
    const route=humanNav.plan(from,to);
    const cross=route.some(s=>s.kind==='walk'&&s.floor===floor&&s.worldPath.slice(1).some((b,i)=>footToEdge(s.worldPath[i],b,world)<bodyClearance));
    if(!cross)return route;
    try{
      return planPastBody(humanNav,HUMAN_HALL,SCENE.calibration.collisionRadius,bellyRadius,world,from,to);
    }catch{
      if(stage==='fainted'||care?.contact)throw Error('blocked:pet');
      // An awake pet can give way when the character approaches a narrow aisle.
      return route;
    }
  }
  function giveWay(){
    if(!owner||!corridor.length||apart(owner,world)>2.3||purpose==='yield')return false;
    const close=p=>corridor.some(([a,b])=>footToEdge(a,b,p)<bodyClearance+.08);
    if(!close(world))return false;
    for(const radius of [1.05,1.7,2.1])for(let i=0;i<12;i++){
      const a=i*Math.PI/6,to=[world[0]+Math.cos(a)*radius,0,world[2]+Math.sin(a)*radius];
      if(!clearFoot(petNav,to)||close(to)||entersBody(world,to,owner)||!petNav.worldClear(floor,xz(world),xz(to)))continue;
      arrivalPose=null;attention=0;return go(floorPoint(to),'yield');
    }
    return false;
  }
  function step(delta,{actor,roomId,life,readingId}={}){
    const dt=Math.max(0,Math.min(Number.isFinite(delta)?delta:0,.30));
    const before=owner,here=personHere(actor,roomId);owner=play.personBody(readingId,here);
    stage=life?.stage??stage;
    const meal=life?.lastFedAt;
    if(Number.isFinite(meal)){
      if(lastMeal!==null&&meal>lastMeal&&!care){
        // Storage may settle a previously filled bowl as the hunger threshold
        // passes. The open room still shows the journey and the nose at the bowl.
        const handled=life.lastCare?.action!=='pet'&&Math.abs(meal-life.lastCare?.at)<5000;
        if(!handled){mealTrip=true;arrivalPose=null;attention=0;stopRoute();}
      }
      lastMeal=meal;
    }
    seconds+=dt;replan-=dt;attention=Math.max(0,attention-dt);rest-=dt;
    if(begging&&(stage!=='hungry'||life?.bowl>0||mealTrip)){
      if(purpose==='beg')stopRoute();
      begging=null;
    }
    if(play.step(dt,readingId,here,!care&&!mealTrip&&stage==='full',random)){
      arrivalPose=null;attention=0;rest=2.2;previousHuman=true;return;
    }
    const near=owner&&apart(owner,world)<3.2;
    if(!care&&!mealTrip&&purpose!=='yield'&&near&&!previousHuman&&stage==='full'&&!attention){
      attention=4.2;arrivalPose='greet';arrivalTime=.85;stopRoute();face(owner);
    }
    previousHuman=!!(near||(previousHuman&&owner&&apart(owner,world)<4.5));
    if(care?.contact)return;
    if(stage==='fainted'){
      stopRoute();arrivalPose=null;setPose('faint');return;
    }
    if(care?.action==='inspect'){
      if(stage==='weak')setPose('weak');
      else if(stage==='hungry'&&apart(world,PET_PLACES.feeding.world)<.07){facing='left';setPose('sniff-bowl');}
      else {if(owner)face(owner);setPose('greet');}
      return;
    }
    if(((!care||actor?.mode==='walk')&&giveWay())||(purpose==='yield'&&route.length)){walk(dt);return;}
    if(care){
      if(apart(world,care.target.world)>.065){
        if(!route.length&&replan<=0){go(care.target,'care');replan=.8;}
      }else {
        stopRoute();face(care.action==='feed'?PET_PLACES.bowl.world:care.approach.world);
        setPose(stage==='weak'?'weak':'greet');return;
      }
    }else if(mealTrip||stage==='hungry'||stage==='weak'){
      arrivalPose=null;
      if(!mealTrip&&stage==='hungry'&&!life?.bowl&&seekFood(dt,owner,actor?.mode==='walk'))return;
      if(apart(world,PET_PLACES.feeding.world)<.07){
        stopRoute();facing='left';
        if(mealTrip){mealTrip=false;arrivalPose='eat';arrivalTime=2.6;setPose('eat');}
        else setPose(stage==='weak'?'weak':life?.bowl?'eat':'sniff-bowl');
        return;
      }
      if(purpose!=='bowl'&&replan<=0){go(PET_PLACES.feeding,'bowl');replan=.9;}
    }else if(arrivalPose&&arrivalTime>0){
      arrivalTime-=dt;
      if(owner&&arrivalPose==='greet')face(owner);
      setPose(arrivalPose);return;
    }else if(attention>0&&owner&&owner[0]<12.1&&owner[2]>3.1){
      const separation=apart(world,owner),moved=before&&apart(before,owner)>.001;
      if(separation<1.12&&!moved){
        stopRoute();face(owner);
        const [u,v]=worldToPlate(world,floor),[hu,hv]=worldToPlate(owner,floor);
        const canNuzzle=separation>=bodyClearance&&Math.abs(u-hu)<46&&Math.abs(v-hv)<15;
        setPose(canNuzzle&&attention<2.1?'nuzzle':'greet');return;
      }
      if(replan<=0&&(!route.length||purpose!=='follow'||destination&&apart(destination,owner)>1.9)){
        follow(owner);replan=.85;
      }
    }else if(!route.length&&rest<=0){
      const to=random()<.36?PET_PLACES.bed:restingSpots[Math.min(restingSpots.length-1,Math.floor(random()*restingSpots.length))];
      if(apart(world,to.world)>.1)go(to,to===PET_PLACES.bed?'bed':'roam');
      else if(to===PET_PLACES.bed){arrivalPose='sleep';arrivalTime=15+random()*15;}
      rest=4+random()*8;
    }
    if(route.length)walk(dt);
    else {if(owner&&attention)face(owner);setPose(stage==='weak'?'weak':'idle');}
  }
  function snapshot(){
    const place=apart(world,PET_PLACES.feeding.world)<.95?'厨房食碗旁':
      apart(world,PET_PLACES.bed.world)<1?'客厅宠物窝旁':'在一楼大厅地面';
    return {floor,worldPoint:[...world],point:worldToPlate(world,floor),place,pose,mode:pose,facing,seconds,phase:stride,progress,stage,
      action:care?.action??null,destination:destination?[...destination]:null,purpose,mealTrip,begging:begging?{...begging}:null,...play.snapshot()};
  }
  function restore(saved){
    if(!clearFoot(petNav,saved?.worldPoint)&&!(saved?.worldPoint?.length===3&&saved.worldPoint[1]===0&&overDish(saved.worldPoint)))return false;
    world=[...saved.worldPoint];facing=saved.facing==='right'?'right':'left';
    stage=['full','hungry','weak','fainted'].includes(saved.stage)?saved.stage:'full';
    care=null;stopRoute();corridor=[];mealTrip=!!saved.mealTrip;setPose(['faint','sleep','weak'].includes(saved.pose)?saved.pose:'idle');
    begging=null;
    const old=saved.begging;
    if(stage==='hungry'&&old&&['sniffing','seeking','asking'].includes(old.phase)){
      // An in-person cue needs a new proximity check after reopening. Preserve
      // the waiting time and cool-down without replaying a witnessed request.
      begging={phase:old.phase==='seeking'?'seeking':'sniffing',waited:Math.min(10,Math.max(0,Number(old.waited)||0)),
        nextAskAt:Number.isFinite(old.nextAskAt)?old.nextAskAt:0,id:null};
    }
    play.restore(saved);
    arrivalPose=null;attention=0;rest=2;
    if(saved.pose==='sleep'){arrivalPose='sleep';arrivalTime=8;}
    stride=Number.isFinite(saved.phase)?((saved.phase%1)+1)%1:0;
    seconds=Math.max(0,Number.isFinite(saved.seconds)?saved.seconds:0);
    if(['roam','bed','bowl'].includes(saved.purpose)&&(clearFoot(petNav,saved.destination)||saved.purpose==='bowl'&&saved.destination&&overDish(saved.destination)))go(floorPoint(saved.destination),saved.purpose);
    return true;
  }
  const blocksStep=(a,b)=>entersBody(a,b,world);
  return {step,snapshot,restore,call,answerPlay:play.answer,rollBall:play.roll,prepare,carePoint,ready,contact,finishCare,cancelCare,planWalk,reserveWalk,blocksStep};
}
