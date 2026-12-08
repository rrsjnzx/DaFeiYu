import {createNavigation} from './navigation.mjs';
import {plateToWorld,worldToPlate} from './whitebox.mjs';

const floor='ground',radius=.13,drag=1.9;
const mark=(x,y)=>({floor,world:plateToWorld([x,y],floor),point:[x,y]});
// The first contact is registered to the grounded character's palm. At the
// far contacts the pup's nose overlaps the top of the ball as it bows.
export const PLAY_MARKS={seat:mark(764.33,812.25),seatedFeet:mark(763,794),shoe:mark(705,825),hand:mark(734,812),
  ends:[mark(690,830),mark(677,837)]};
const ground=p=>[p[0],p[2]];
const gap=(a,b)=>Math.hypot(a[0]-b[0],a[2]-b[2]);
const validPoint=p=>Array.isArray(p)&&p.length===3&&p.every(Number.isFinite)&&p[1]===0;
const nonnegative=n=>Number.isFinite(n)?Math.max(0,n):0;

// Launches use constant rolling resistance. The swept circle stops short of
// the first edge, then its normal velocity rebounds with the loss of a soft ball.
export function createSoftBall(hall){
  const nav=createNavigation({...hall,calibration:{...hall.calibration,collisionRadius:radius}});
  const outlines=new Map(hall.obstacles.filter(o=>o.floor===floor).map(o=>[o.id,o.worldPolygon]));
  outlines.set('floor_edge',hall.floors.find(f=>f.id===floor).worldBoundary);
  let point=[...PLAY_MARKS.hand.world],vx=0,vz=0,angle=0,blockedBy=null;
  const open=p=>validPoint(p)&&!nav.worldCollision(floor,ground(p));
  const speed=()=>Math.hypot(vx,vz);
  function launch(to){
    const length=gap(point,to);if(length<.01)return;
    const factor=Math.sqrt(2*drag/length);
    vx=(to[0]-point[0])*factor;vz=(to[2]-point[2])*factor;blockedBy=null;
  }
  function normal(hit){
    let closest=Infinity,nx=0,nz=0;
    const edges=outlines.get(hit)??[];
    for(let i=0;i<edges.length;i++){
      const [x,z]=edges[i],[X,Z]=edges[(i+1)%edges.length],dx=X-x,dz=Z-z;
      const t=Math.max(0,Math.min(1,((point[0]-x)*dx+(point[2]-z)*dz)/(dx*dx+dz*dz||1)));
      const rx=point[0]-x-dx*t,rz=point[2]-z-dz*t,d=Math.hypot(rx,rz);
      if(d>1e-7&&d<closest){closest=d;nx=rx/d;nz=rz/d;}
    }
    return [nx,nz];
  }
  function advance(seconds){
    let left=seconds;
    while(left>1e-8&&speed()>0){
      const v=speed(),dt=Math.min(left,.025,v/drag),length=dt*(v-drag*dt/2);
      left-=dt;
      const dx=vx/v*length,dz=vz/v*length;
      const at=t=>[point[0]+dx*t,0,point[2]+dz*t];
      const next=at(1),clear=t=>nav.worldClear(floor,ground(point),ground(at(t)));
      if(clear(1)){
        const sign=worldToPlate(next,floor)[0]>=worldToPlate(point,floor)[0]?1:-1;
        point=next;angle=(angle+sign*length/radius)%(2*Math.PI);
        const ratio=Math.max(0,v-drag*dt)/v;vx*=ratio;vz*=ratio;
      }else{
        let lo=0,hi=1;
        for(let i=0;i<12;i++){const mid=(lo+hi)/2;if(clear(mid))lo=mid;else hi=mid;}
        const beyond=at(Math.min(1,hi+.005));
        const hit=nav.worldCollision(floor,ground(beyond),radius+.0001)??nav.worldCollision(floor,ground(next));
        point=at(lo);blockedBy=hit??'edge';
        const [nx,nz]=normal(hit),dot=vx*nx+vz*nz;
        if(dot>-.002){vx=0;vz=0;}
        else {vx=(vx-2*dot*nx)*.40;vz=(vz-2*dot*nz)*.40;}
      }
      if(speed()<.007){vx=0;vz=0;}
    }
  }
  function restore(s){
    if(!open(s?.worldPoint))return false;
    point=[...s.worldPoint];vx=Number.isFinite(s.vx)?s.vx:0;vz=Number.isFinite(s.vz)?s.vz:0;
    if(speed()>8){vx=0;vz=0;}
    angle=Number.isFinite(s.angle)?s.angle:0;blockedBy=typeof s.blockedBy==='string'?s.blockedBy:null;
    return true;
  }
  return {launch,advance,restore,get point(){return point;},get moving(){return speed()>0;},
    snapshot:()=>({worldPoint:[...point],point:worldToPlate(point,floor),vx,vz,angle,blockedBy})};
}

const phases=['approach','invite','accepted','playing','complete','skipped'];
const active=p=>p&&p.phase!=='complete'&&p.phase!=='skipped';
const recentLimit=24,historyChars=4096;
const readingKey=id=>typeof id==='string'&&id.length>0&&id.length<=200;
export function createPetPlay(hall,{go,stop,walk,pose,face,petPoint,now}){
  const ball=createSoftBall(hall),seen=new Set();
  let play=null,delay=0,candidate=null,owner=null,nextInviteAt=0;
  function remember(id){
    seen.delete(id);seen.add(id);
    // The 24,000-character checkpoint also contains both bodies' poses and
    // the book. Reserve space for those even with long, escaped visit IDs.
    while(seen.size>recentLimit||JSON.stringify([...seen]).length>historyChars){
      const [oldest,next]=seen;seen.delete(oldest===play?.id?next:oldest);
    }
  }
  const atHand=()=>!ball.moving&&gap(ball.point,PLAY_MARKS.hand.world)<.055;
  const hasOwner=()=>owner&&gap(owner,PLAY_MARKS.seat.world)<.25;
  const end=()=>PLAY_MARKS.ends[Math.min(play.ownerTouches,1)];
  function noseAt(ballWorld){
    const [x,y]=worldToPlate(ballWorld,floor);
    return mark(x-40,y+9);
  }
  const closeTo=p=>gap(petPoint(),p.world)<.025;
  function moveTo(place,dt,looking){
    if(closeTo(place)){stop();face(looking);return true;}
    if(!go(place)){skip();return false;}
    walk(dt);return false;
  }
  function skip(){
    if(candidate&&!seen.has(candidate)){remember(candidate);candidate=null;}
    if(!active(play))return;
    play.phase='skipped';play.time=0;stop();pose('idle');
  }
  function answer(id,accept){
    if(play?.id!==id||play.phase!=='invite'||!hasOwner()||typeof accept!=='boolean')return false;
    if(!accept){skip();return true;}
    play.phase='accepted';play.time=0;return true;
  }
  function canRoll(){
    return !!play&&['accepted','playing'].includes(play.phase)&&hasOwner()&&atHand()&&
      play.ownerTouches===play.petTouches&&play.ownerTouches<2&&closeTo(noseAt(end().world));
  }
  function roll(id){
    if(play?.id!==id||!canRoll())return false;
    ball.launch(end().world);
    play.phase='playing';play.ownerTouches++;play.time=0;play.bow=0;return true;
  }
  function step(dt,readingId,person,eligible,random){
    ball.advance(dt);owner=person;
    const key=readingKey(readingId)?readingId:null;
    if(active(play)&&(key!==play.id||!eligible||!hasOwner()))skip();
    if(!eligible||!key||!hasOwner()){candidate=null;return false;}
    if(!active(play)&&key!==play?.id&&!seen.has(key)&&now()>=nextInviteAt){
      if(candidate!==key){candidate=key;delay=4+random()*4;stop();}
      delay-=dt;
      // Watching the seated reader precedes the approach. Avoid issuing an
      // ordinary follow on the opposite side of her shoes in this interval.
      if(delay>0){face(owner);pose(delay<.85?'greet':'idle');return true;}
      play={id:key,phase:'approach',time:0,rub:0,bow:0,ownerTouches:0,petTouches:0};
      remember(key);nextInviteAt=now()+600000;stop();
    }
    if(!active(play))return false;
    play.time+=dt;
    if(play.time>90){skip();return false;}
    if(play.phase==='approach'){
      // A previous interrupted game may have left its ball out on the rug.
      if(!atHand()){
        if(ball.moving){pose('greet');return true;}
        if(moveTo(noseAt(ball.point),dt,ball.point)){pose('eat');ball.launch(PLAY_MARKS.hand.world);}
        return true;
      }
      if(moveTo(PLAY_MARKS.shoe,dt,owner)){
        play.rub+=dt;
        // Settle on the rug, brush once at the reader's side, then wait
        // looking up. Her seated shoes hang well above the rug.
        pose(play.rub>=.60&&play.rub<1.90?'nuzzle':'greet');
        if(play.rub>=3){play.phase='invite';play.time=0;}
      }
    }else if(play.phase==='invite'){
      face(owner);pose('greet');
    }else if(play.ownerTouches===play.petTouches){
      if(play.phase==='accepted'&&play.time<.25){face(owner);pose('greet');return true;}
      if(play.petTouches===2){
        if(atHand()){play.phase='complete';play.time=0;face(owner);pose('greet');stop();return true;}
      }else if(moveTo(noseAt(end().world),dt,ball.point)){pose('greet');}
    }else if(ball.moving){
      face(ball.point);pose('greet');
    }else if(moveTo(noseAt(ball.point),dt,ball.point)){
      pose('eat');play.bow+=dt;
      if(play.bow>=.48){ball.launch(PLAY_MARKS.hand.world);play.petTouches++;play.time=0;}
    }
    return active(play);
  }
  function restore(s){
    const old=s?.play;play=null;candidate=null;seen.clear();
    const history=Array.isArray(s?.seenReadings)?s.seenReadings.slice(-recentLimit):[];
    for(const id of history)if(readingKey(id))remember(id);
    nextInviteAt=nonnegative(s?.nextInviteAt);
    if(!ball.restore(s?.ball??old?.ball))ball.restore({worldPoint:PLAY_MARKS.hand.world});
    if(old&&readingKey(old.id)&&phases.includes(old.phase)){
      const tally=n=>Number.isInteger(n)&&n>=0&&n<=2?n:0;
      play={id:old.id,phase:old.phase,time:nonnegative(old.time),rub:nonnegative(old.rub),bow:nonnegative(old.bow),
        ownerTouches:tally(old.ownerTouches),petTouches:tally(old.petTouches)};
      // An older open invitation may be saved on the former shoe mark.
      // Walk the real feet back onto the rug before offering it again.
      if(['approach','invite'].includes(play.phase)&&!closeTo(PLAY_MARKS.shoe)){
        play.phase='approach';play.time=0;play.rub=0;
      }
      remember(old.id);
    }
  }
  function snapshot(){
    const b=ball.snapshot();
    return {seenReadings:[...seen],nextInviteAt,ball:b,play:play?{...play,ball:b,canRoll:canRoll()}:null};
  }
  function personBody(id,here){
    // The bench supports her weight. The sitting sprite's shoes project
    // to (763,769), about 0.32 m above this patch. Its standing approach
    // at y=812 is unoccupied until she actually gets off the sofa.
    if(id&&here&&gap(here,PLAY_MARKS.seat.world)<.25&&
      (play?.id!==id||['approach','invite'].includes(play.phase)||
       play.phase==='accepted'&&gap(petPoint(),here)<.75))return PLAY_MARKS.seatedFeet.world;
    return here;
  }
  return {step,skip,answer,roll,restore,snapshot,personBody};
}
