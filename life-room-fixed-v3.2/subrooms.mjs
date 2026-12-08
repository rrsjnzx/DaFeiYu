import {drawSeat,seatTransfer,seatPosition,seatFootMark,glanceDuration,glanceTurnTime,glanceFrame} from './interior-seats.mjs';
import seatGeometry from './assets/interiors/seat-geometry.json' with {type:'json'};
import {registerFurniture,seatedDepthAt} from './seat-depth.mjs';
import {INTERIOR_LAYOUT} from './interior-layout.mjs';
import {drawStanding} from './idle-player.mjs';
import {turnFrame,turnDuration} from './facing.mjs';
import {BED_APPROACH,SLEEP_TRANSFER,bedCue,restoreBedTime,loadBedArt,createBedPainter} from './room-sleep.mjs';
import {loadSeatActivityArt,drawDeskSketch} from './seat-activity.mjs';
import {createLoungeTV} from './lounge-activities.mjs';

const {width,height,roomSize,actor,projection}=INTERIOR_LAYOUT.basis;
const [depthX,depthY,depthZ]=INTERIOR_LAYOUT.depthAxis;
export const INTERIOR_SIZE=[width,height];
const X=projection.x,Z=projection.z,O=projection.origin,Y=-projection.y[1];
const project=([x,z])=>[O[0]+X[0]*x+Z[0]*z,O[1]+X[1]*x+Z[1]*z];
// Stand just outside the open edge, facing away from the cushion. Use the
// same clear floor mark for routing, the public landmark and dismounting.
export const ROOM_INTERIORS=Object.fromEntries(Object.entries(INTERIOR_LAYOUT.rooms).map(([id,room])=>{
  const landmarks=room.landmarks.map(mark=>{
    if(id==='bedroom'&&mark.id==='bed')return {...mark,world:[BED_APPROACH[0],0,BED_APPROACH[1]],point:project(BED_APPROACH)};
    const g=seatGeometry.rooms[id].seats[mark.id];
    if(!g)return mark;
    const axis=g.forwardWorld[0]?0:1,sign=g.forwardWorld[axis*2];
    const floor=[g.hipWorld[0],g.hipWorld[2]],box=room.blockers[mark.id];
    floor[axis]=box[axis+(sign>0?2:0)]+sign*(actor.radius+.013);
    return {...mark,world:[floor[0],0,floor[1]],point:project(floor)};
  });
  return [id,{...room,landmarks}];
}));
const unproject=([u,v])=>{
  const x=u-O[0],y=v-O[1],det=X[0]*Z[1]-X[1]*Z[0];
  return [(x*Z[1]-y*Z[0])/det,(y*X[0]-x*X[1])/det];
};
const dist=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
const flat=p=>Array.isArray(p)&&p.length===2&&p.every(Number.isFinite);
const roomOf=id=>Object.hasOwn(ROOM_INTERIORS,id)?ROOM_INTERIORS[id]:null;
const seats=new Map();
export function interiorSeats(id){
  const room=roomOf(id);if(!room)return [];
  if(!seats.has(id))seats.set(id,Object.entries(seatGeometry.rooms[id].seats).map(([key,g])=>{
    const landmark=room.landmarks.find(l=>l.id===key),[x,seatHeight,z]=g.hipWorld;
    const footMark=seatFootMark(g,projection,Y*actor.height);
    return {id:key,label:landmark.label??landmark.name,point:g.hipPx,center:[x,z],footMark,face:g.face,seatHeight,
      canLook:g.face===3,approach:[landmark.world[0],landmark.world[2]]};
  }));
  return seats.get(id);
}
const within=([x,z])=>x>=actor.radius&&z>=actor.radius&&x<=roomSize[0]-actor.radius&&z<=roomSize[1]-actor.radius;

// Exact clearance for a swept circular body against an axis-aligned furniture footprint.
function clearBox(p,q,[x,z,X,Z]){
  const dx=q[0]-p[0],dz=q[1]-p[1],r=actor.radius-1e-7;
  if(Math.max(p[0],q[0])<x-r||Math.min(p[0],q[0])>X+r||Math.max(p[1],q[1])<z-r||Math.min(p[1],q[1])>Z+r)return true;
  const d2=dx*dx+dz*dz;
  const toBox=([a,b])=>Math.max(x-a,0,a-X)**2+Math.max(z-b,0,b-Z)**2;
  if(Math.min(toBox(p),toBox(q))<r*r)return false;
  if(!d2)return true;
  let lo=0,hi=1;
  for(const [a,d,min,max] of [[p[0],dx,x,X],[p[1],dz,z,Z]]){
    if(!d){if(a<min||a>max){lo=2;break;}continue;}
    const l=(min-a)/d,h=(max-a)/d;
    lo=Math.max(lo,Math.min(l,h));hi=Math.min(hi,Math.max(l,h));
  }
  if(lo<=hi)return false;
  for(const a of [x,X])for(const b of [z,Z]){
    const t=Math.max(0,Math.min(1,((a-p[0])*dx+(b-p[1])*dz)/d2));
    if((p[0]+t*dx-a)**2+(p[1]+t*dz-b)**2<r*r)return false;
  }
  return true;
}
const clear=(room,p,q)=>flat(p)&&flat(q)&&within(p)&&within(q)&&Object.values(room.blockers).every(b=>clearBox(p,q,b));
export function interiorCollision(id,p){
  const room=roomOf(id);
  if(!room||!flat(p)||!within(p))return 'boundary';
  return Object.entries(room.blockers).find(([,r])=>!clearBox(p,p,r))?.[0]??null;
}
export function validateInterior(id,{point,world}){
  const p=Array.isArray(world)&&world.length===3&&world.every(Number.isFinite)&&Math.abs(world[1])<1e-5
    ?[world[0],world[2]]:flat(point)?unproject(point):null;
  const collision=interiorCollision(id,p);return {ok:!collision,collision};
}
const graphs=new Map();
function graph(room){
  if(graphs.has(room.id))return graphs.get(room.id);
  // The chords between these clearance points stay outside the rounded body radius.
  const offset=(actor.radius+.004)/Math.cos(Math.PI/12),points=[];
  for(const [x,z,X,Z] of Object.values(room.blockers)){
    for(const [a,b,sx,sz] of [[x,z,-1,-1],[X,z,1,-1],[x,Z,-1,1],[X,Z,1,1]]){
      for(let i=0;i<=3;i++){
        const t=i*Math.PI/6,p=[a+sx*offset*Math.cos(t),b+sz*offset*Math.sin(t)];
        if(clear(room,p,p))points.push(p);
      }
    }
  }
  const edges=points.map(()=>[]);
  for(let i=0;i<points.length;i++)for(let j=0;j<i;j++){
    if(clear(room,points[i],points[j])){
      const d=dist(points[i],points[j]);edges[i].push([j,d]);edges[j].push([i,d]);
    }
  }
  const value={points,edges};graphs.set(room.id,value);return value;
}
export function planInterior(id,from,to){
  const room=roomOf(id);if(!room)throw Error('unknown_room');
  for(const p of [from,to]){
    const blocked=interiorCollision(id,p);if(blocked)throw Error('blocked:'+blocked);
  }
  if(clear(room,from,to))return [[...from],[...to]];
  const {points,edges}=graph(room),n=points.length,src=n,dest=n+1;
  const pts=[...points,from,to],cost=new Float64Array(n+2).fill(Infinity),parents=new Int32Array(n+2).fill(-1);
  const visited=new Uint8Array(n+2),finishEdges=new Uint8Array(n);
  const starts=[];
  for(let i=0;i<n;i++){
    if(clear(room,from,points[i]))starts.push([i,dist(from,points[i])]);
    finishEdges[i]=clear(room,points[i],to)?1:0;
  }
  cost[src]=0;
  for(;;){
    let best=Infinity,index=-1;
    for(let i=0;i<pts.length;i++)if(!visited[i]&&cost[i]<best){best=cost[i];index=i;}
    if(index<0)throw Error('unreachable');
    if(index===dest)break;
    visited[index]=1;
    const near=index===src?starts:edges[index];
    function relax(j,d){if(best+d<cost[j]){cost[j]=best+d;parents[j]=index;}}
    for(const [j,d] of near)relax(j,d);
    if(index<n&&finishEdges[index])relax(dest,dist(points[index],to));
  }
  const path=[];for(let index=dest;index>=0;index=parents[index])path.push([...pts[index]]);
  return path.reverse();
}

function loadImage(id,file){
  const img=new Image();img.src=new URL('./assets/interiors/'+id+'/'+file,import.meta.url).href;
  return img.decode().then(()=>img);
}
async function readLegLabels(file){
  const image=new Image();image.src=new URL('./assets/interactions/'+file,import.meta.url).href;
  await image.decode();
  const [canvas,ctx]=layers();
  canvas.width=image.width;canvas.height=image.height;ctx.drawImage(image,0,0);
  const rgba=ctx.getImageData(0,0,image.width,image.height).data,bytes=new Uint8Array(rgba.length/4);
  for(let i=0;i<bytes.length;i++)bytes[i]=rgba[i*4];
  return {bytes,width:image.width};
}
const layers=()=>{
  const c=document.createElement('canvas');return [c,c.getContext('2d')];
};
export function createSubrooms({art,surface,idle,getRig,getPresence}){
  const {walk,turn}=art;
  let room=null,plate=null,depth=null,position=null,heading=2,path=[],step=1,distance=0,speed=0;
  let chair=null,pendingSeat=null,phase=null,amount=0,atlas=null,pivot=0,entryFace=0,walkingTurn=null;
  let legLabels=null,components=null,shadows=new Map();
  let glance=null,lookTime=0,drawnOrigin=null;
  let pendingBed=false,bedPhase=null,bedTime=0,bedHeading=1,bedPoses=null,bedGesture='yawn';
  const bedPainter=createBedPainter();
  const television=createLoungeTV();
  let occupation=null,stowTime=0;
  let serial=0,lastMaskKey='',targetId=null;
  const [sprite,body]=layers(),[stencil,stencilCtx]=layers();
  // Same pixel-to-metre camera as the furniture; the main hall has its own calibration.
  const displayHeight=Y*actor.height,scale=displayHeight/234,cell=288*scale;
  sprite.width=stencil.width=Math.ceil(cell)+24;
  sprite.height=stencil.height=Math.ceil(cell)+24;
  const mask=stencilCtx.createImageData(stencil.width,stencil.height);
  function contactShadow(geometry){
    const [canvas,g]=layers(),w=64,h=20;canvas.width=w;canvas.height=h;
    const left=Math.round(geometry.hipPx[0]-w/2),top=Math.round(geometry.hipPx[1]-h/2);
    const pixels=g.createImageData(w,h);
    for(let j=0;j<h;j++)for(let i=0;i<w;i++){
      const index=(top+j)*width+left+i,mat=components[index];
      if((mat>>4)!==geometry.owner||(mat&15)!==1)continue;
      const d=((i+.5-w/2)/(displayHeight*.13))**2+((j+.5-h/2)/(displayHeight*.030))**2;
      const a=Math.max(0,1-d)*.25*depth[index*4+2];
      pixels.data.set([51,32,42,a],(j*w+i)*4);
    }
    g.putImageData(pixels,0,0);return {canvas,left,top};
  }
  function clearPath(){path=[];step=1;speed=0;targetId=null;walkingTurn=null;}
  function rise(){
    if(phase==='seated'){
      // Give her time to lower what she is holding while her pelvis is
      // still on the registered cushion, before the standing cels take over.
      stowTime=({read:.65,'turn-page':.65,open:.45,type:.47,'read-screen':.35,draw:.47,
        inspect:.35,'answer-wave':.45,'react-splash':.45})[occupation?.state]??0;
    }
    phase='stand';
  }
  function stop(){
    clearPath();pendingSeat=null;pendingBed=false;
    if(bedPhase==='wake'||bedPhase==='sleep-enter'){bedPhase='wake';return true;}
    if(phase==='look'){lookTime=Math.max(lookTime,glanceDuration-Math.min(lookTime,glanceTurnTime));return true;}
    if(phase==='turn'){phase=null;chair=null;return false;}
    if(phase==='sit'||phase==='stand'){phase='stand';return true}
    return false;
  }
  function startWaking(){
    if(bedPhase==='asleep')bedGesture='stretch';
    bedPhase='wake';
  }
  function leave(){serial++;clearPath();chair=pendingSeat=phase=bedPhase=null;pendingBed=false;room=null;plate=null;depth=null;position=null;idle.reset();}
  async function enter(id,saved){
    const next=roomOf(id);if(!next)throw Error('unknown_room');
    const token=++serial;
    if(!atlas){atlas=new Image();atlas.src=new URL('./assets/interactions/sofa-sit.png',import.meta.url).href;}
    if(!glance){glance=new Image();glance.src=new URL('./assets/interactions/seated-glance.png',import.meta.url).href;}
    const [background,z,owner,parts,coverage]=await Promise.all([
      ...['plate.png','depth.png','owners.png','seat-parts.png','seat-coverage.png'].map(f=>loadImage(id,f)),atlas.decode(),glance.decode(),
      id==='bedroom'?loadBedArt().then(im=>{bedPoses=im;}):null,loadSeatActivityArt()
    ]);
    if(!legLabels){
      const [leg,look]=await Promise.all(['seat-body-regions.png','glance-back-right-depth.png'].map(readLegLabels));
      legLabels={leg,glance:look};
    }
    surface.preload([atlas,glance]);
    if([background,z,owner,parts,coverage].some(im=>im.naturalWidth!==width||im.naturalHeight!==height))throw Error('room_size_mismatch');
    const [carrier,read]=layers();carrier.width=width;carrier.height=height;
    const pixels=image=>{read.clearRect(0,0,width,height);read.drawImage(image,0,0);return read.getImageData(0,0,width,height).data;};
    const raw=pixels(z);
    if(token!==serial)throw Error('room_load_cancelled');
    const w=saved?.worldPoint,p=Array.isArray(w)&&w.length===3&&w[1]===0?[w[0],w[2]]:null;
    const geometry=seatGeometry.rooms[id].seats;
    components=registerFurniture(raw,pixels(owner),pixels(parts),pixels(coverage),next,seatGeometry.rooms[id]);
    room=next;plate=background;depth=raw;position=p&&!interiorCollision(id,p)?p:[...room.entry];
    shadows=new Map(Object.entries(geometry).map(([key,g])=>[key,contactShadow(g)]));
    heading=Number.isInteger(saved?.row)&&saved.row>=0&&saved.row<=3?saved.row:2;
    distance=0;clearPath();chair=pendingSeat=phase=bedPhase=null;pendingBed=false;bedTime=0;idle.reset();
    if(id==='bedroom'&&saved?.interaction?.target==='bed'){
      const s=saved.interaction;
      if(['sleep-enter','asleep','wake'].includes(s.phase)){
        bedPhase=s.phase;bedTime=restoreBedTime(s);bedGesture=s.gesture??(s.phase==='wake'?'stretch':'yawn');
        bedHeading=heading;position=[...BED_APPROACH];
      }else if(s.phase==='approach'){move({target:'bed'});pendingBed=true;}
    }
    const prior=interiorSeats(id).find(q=>q.id===saved?.interaction?.target);
    if(prior){
      if(saved.interaction.seated){chair=prior;phase='seated';amount=1;position=[...chair.center];heading=chair.face;}
      else if(['sit','stand'].includes(saved.interaction.phase)){position=[...prior.approach];heading=prior.face;}
    }
    lastMaskKey='';occupation=null;stowTime=0;
    return snapshot();
  }
  function move({target,point,world}){
    if(!room)throw Error('not_inside_room');
    let dest;
    if(target){
      const landmark=room.landmarks.find(l=>l.id===target);
      if(!landmark)throw Error('unknown_interior_landmark');
      dest=[landmark.world[0],landmark.world[2]];
    }else if(Array.isArray(world)&&world.length===3&&world.every(Number.isFinite)&&Math.abs(world[1])<1e-5)dest=[world[0],world[2]];
    else if(flat(point))dest=unproject(point);
    else throw Error('invalid_target');
    const planned=planInterior(room.id,chair?chair.approach:position,dest);
    pendingBed=false;pendingSeat=null;
    if(bedPhase)startWaking();
    if(chair){if(phase==='turn'){chair=null;phase=null;}else rise();}
    path=planned;step=1;distance=0;speed=0;walkingTurn=null;targetId=target??null;
    idle.requestExit(performance.now()/1000);
    return planned;
  }
  function sit(id){
    const next=interiorSeats(room?.id).find(s=>s.id===id);
    if(!next)throw Error('unsupported_seat');
    if(chair===next&&phase==='seated')return [];
    const planned=move({target:id});pendingSeat=next;return planned;
  }
  function stand(){
    if(bedPhase||pendingBed)return wake();
    pendingSeat=null;if(chair&&phase==='seated'){idle.requestExit(performance.now()/1000);rise();}
    return [];
  }
  function sleep(){
    if(room?.id!=='bedroom')throw Error('sleep_requires_bedroom');
    if(bedPhase){clearPath();bedPhase=bedTime===SLEEP_TRANSFER?'asleep':'sleep-enter';return [];}
    const planned=move({target:'bed'});pendingBed=true;return planned;
  }
  function wake(){
    if(room?.id!=='bedroom')throw Error('wake_requires_bedroom');
    if(pendingBed)clearPath();
    pendingBed=false;if(bedPhase)startWaking();return [];
  }
  const canLook=()=>phase==='seated'&&chair?.canLook===true;
  function look(target){
    if(!canLook()||(target&&target!==chair.id))throw Error('glance_requires_supported_seat');
    phase='look';lookTime=0;
  }
  function hitActor(point){
    if(bedPhase)return bedPainter.hit(point);
    if(!room||!drawnOrigin)return false;
    const x=Math.floor(point[0]-drawnOrigin[0]),y=Math.floor(point[1]-drawnOrigin[1]);
    if(x<0||y<0||x>=sprite.width||y>=sprite.height)return false;
    return body.getImageData(x,y,1,1).data[3]>192;
  }
  function update(dt){
    if(!room)return true;
    if(bedPhase){
      if(bedPhase==='asleep')return true;
      bedTime=Math.max(0,Math.min(SLEEP_TRANSFER,bedTime+dt*(bedPhase==='wake'?-1:1)));
      if(bedTime===SLEEP_TRANSFER){bedPhase='asleep';return true;}
      if(bedTime===0){bedPhase=null;heading=bedHeading;idle.reset();return !path.length;}
      return false;
    }
    if(phase==='look'){
      lookTime+=dt;if(lookTime<glanceDuration)return false;
      phase='seated';return true;
    }
    if(phase==='turn'){pivot=Math.min(1,pivot+dt/.32);if(pivot===1){phase='sit';heading=chair.face;}return false;}
    if(phase==='sit'||phase==='stand'){
      const entering=phase==='sit';
      if(!entering&&stowTime>0){const pause=Math.min(dt,stowTime);stowTime-=pause;dt-=pause;if(!dt)return false;}
      amount=Math.max(0,Math.min(1,amount+dt*(entering?1:-1)/(entering?1.42:1.25)));
      position=seatPosition(chair,amount);
      if(amount===1&&entering){phase='seated';idle.reset();return true;}
      if(amount===0&&!entering){phase=null;chair=null;idle.reset();return !path.length;}
      return false;
    }
    const now=performance.now()/1000;
    if(!path.length){
      if(!chair)heading=idle.stand(heading,now);
      return true;
    }
    if(!idle.isReady(now))return false;
    idle.reset();
    if(walkingTurn){
      walkingTurn.elapsed+=dt;
      if(walkingTurn.elapsed<walkingTurn.duration)return false;
      walkingTurn=null;
    }
    let remaining=dist(position,path[step]);
    for(let i=step+1;i<path.length;i++)remaining+=dist(path[i-1],path[i]);
    const goal=Math.min(1.85,Math.sqrt(2*4.5*remaining));
    speed+=Math.max(-5*dt,Math.min(6*dt,goal-speed));
    let budget=dt*Math.max(.1,speed);
    while(step<path.length){
      const dest=path[step],d=dist(position,dest);
      if(d>.0001){
        const dx=dest[0]-position[0],dz=dest[1]-position[1];
        // Use the segment axes: tiny residuals near the destination must not
        // make the actor turn back and forth on a straight diagonal.
        const sx=dest[0]-path[step-1][0],sz=dest[1]-path[step-1][1];
        const up=sx+sz<0,right=sx-sz>=0,next=up?(right?3:2):(right?1:0);
        if(heading!==next){
          walkingTurn={from:heading,elapsed:0,duration:turnDuration(heading,next)};
          heading=next;speed=0;return false;
        }
        const travel=Math.min(budget,d);
        position=[position[0]+dx*travel/d,position[1]+dz*travel/d];
        distance+=travel;budget-=travel;
        if(travel<d-1e-7)return false;
      }
      position=[...dest];step++;
      if(budget<=1e-7&&step<path.length)return false;
    }
    if(!pendingSeat&&(targetId==='desktop-chair'||targetId==='service-counter'))heading=3;
    clearPath();
    if(pendingBed){pendingBed=false;bedHeading=heading;bedTime=0;bedGesture='yawn';bedPhase='sleep-enter';idle.reset();return false;}
    if(pendingSeat){chair=pendingSeat;pendingSeat=null;entryFace=heading;pivot=0;phase=entryFace===chair.face?'sit':'turn';amount=0;idle.reset();return false;}
    return true;
  }
  function snapshot(){
    if(!room)return null;
    return {roomId:room.id,floor:room.id,point:project(position),worldPoint:[position[0],0,position[1]],row:heading,occupation,
      mode:bedPhase??phase??(path.length?'walk':'idle'),supportId:bedPhase?'bed':chair?.id??null,
      interaction:bedPhase||pendingBed?{kind:'sleep',phase:bedPhase??'approach',target:'bed',progress:bedTime/SLEEP_TRANSFER,gesture:bedGesture,cue:bedPhase?bedCue(bedTime,bedGesture):null,seated:false}:chair?{kind:phase,phase,target:chair.id,progress:phase==='look'?lookTime/glanceDuration:amount,seated:phase==='seated'||phase==='look',...(phase==='look'?{frame:glanceFrame(lookTime)}:{})}:pendingSeat?{kind:'sit',phase:'approach',target:pendingSeat.id,seated:false}:null,landmarks:room.landmarks,route:path.map(p=>[p[0],0,p[1]]),routeIndex:step};
  }
  function makeStencil(left,top,footY,contact){
    const key=[left,top,...position,chair?.id,contact&&amount,contact?.lookFrame].join('|');
    if(key===lastMaskKey)return;lastMaskKey=key;
    const w=stencil.width,h=stencil.height,footDepth=depthX*position[0]+depthZ*position[1];
    // The seated trajectory starts and ends on the open side. Throughout the
    // transfer the whole painted near backrest stays between camera and sitter.
    const backrest=chair&&chair.face>=2?(seatGeometry.rooms[room.id].seats[chair.id].owner<<4)|3:-1;
    for(let y=0;y<h;y++){
      const py=y+top,standing=footDepth+Math.max(0,footY-py-.5)*depthY/Y+.018;
      const seated=contact&&seatedDepthAt(contact,chair,seatGeometry.rooms[room.id].seats[chair.id],legLabels,y+.5,footDepth,footY,py+.5);
      for(let x=0;x<w;x++){
        const px=x+left,k=(py*width+px)*4;
        const piece=components[k>>2];
        mask.data[(y*w+x)*4+3]=py>=0&&py<height&&px>=0&&px<width&&depth[k+2]&&
          (piece===backrest||((depth[k]<<8)|depth[k+1])>4096*(seated?seated(x+.5,piece):standing))?depth[k+2]:0;
      }
    }
    stencilCtx.putImageData(mask,0,0);
  }
  function draw(ctx,debug=false){
    if(!room)return;
    ctx.drawImage(plate,0,0);
    const presence=getPresence?.();
    drawDeskSketch(ctx,room.id,presence);
    const now=performance.now()/1000,[x,y]=project(position),moving=path.length>0;
    const programme=television(ctx,room.id,chair,phase,presence,now);
    occupation=null;
    if(bedPhase){
      bedPainter.draw(ctx,{time:bedTime,gesture:bedGesture,now,heading:bedHeading,walk,turn,atlas,poses:bedPoses,surface,scale,foot:project(BED_APPROACH)});
      return;
    }
    if(phase==='seated'||phase==='look')idle.setPose('seat',now);
    const pose=idle.sample(now),col=moving&&!pose?[0,3,2,1][Math.floor(distance*52/14)%4]:0;
    const left=Math.floor(x-144*scale)-12,top=Math.floor(y-270*scale)-12;
    drawnOrigin=[left,top];
    const dx=x-left,dy=y-top;
    body.clearRect(0,0,sprite.width,sprite.height);
    body.save();body.globalAlpha=chair?1-seatTransfer(amount):1;body.beginPath();body.ellipse(dx,dy-1,displayHeight*.17,displayHeight*.041,0,0,2*Math.PI);
    body.fillStyle='#30223e38';body.fill();body.restore();
    const supportWeight=chair?seatTransfer(amount):0;
    if(supportWeight>0){
      const shadow=shadows.get(chair.id);
      ctx.save();ctx.globalAlpha=supportWeight;
      ctx.drawImage(shadow.canvas,shadow.left,shadow.top);ctx.restore();
    }
    let contact=null;
    if(phase==='turn'||walkingTurn){
      const {sheet,row,column}=walkingTurn?turnFrame(walkingTurn.from,heading,walkingTurn.elapsed/walkingTurn.duration):turnFrame(entryFace,chair.face,pivot);
      surface.draw(body,sheet==='turn'?turn:walk,{sx:column*288,sy:row*288,sw:288,sh:288,
        dx:dx-144*scale,dy:dy-270*scale,dw:cell,dh:cell});
    }else if(chair){
      contact=drawSeat(body,{surface,walk,atlas,glance,roomId:room.id,presence,programme,lookFrame:phase==='look'?glanceFrame(lookTime):0,scale,seat:chair,t:amount,localGround:[dx,dy],seatHeightPx:Y*chair.seatHeight,
        phase,seconds:now,idle:phase==='seated'||phase==='look'?pose?.motion:null,footGround:project(chair.footMark),ground:project(chair.center),currentGround:[x,y]});
      occupation=contact.occupation;
    }else if(pose?.key.startsWith('stand-')){
      drawStanding(surface,body,art,{dx:dx-144*scale,dy:dy-270*scale,dw:cell,dh:cell},
        heading,getRig(heading),pose);
    }else surface.draw(body,walk,{sx:col*288,sy:heading*288,sw:288,sh:288,
      dx:dx-144*scale,dy:dy-270*scale,dw:cell,dh:cell},
      {rig:getRig?.(heading)??{facing:heading},motion:pose?.motion??idle.movingMotion(now)});
    makeStencil(left,top,y,contact);
    body.save();body.globalCompositeOperation='destination-out';body.drawImage(stencil,0,0);body.restore();
    ctx.drawImage(sprite,left,top);
    if(debug){
      const poly=points=>{ctx.beginPath();points.map(project).forEach(([u,v],i)=>i?ctx.lineTo(u,v):ctx.moveTo(u,v));};
      ctx.save();ctx.lineWidth=2;ctx.strokeStyle='#cf4267';
      for(const [a,b,c,d] of Object.values(room.blockers)){poly([[a,b],[c,b],[c,d],[a,d],[a,b]]);ctx.stroke();}
      if(path.length){ctx.strokeStyle='#ffe26e';poly(path);ctx.stroke();}
      ctx.restore();
    }
  }
  return {enter,leave,move,sit,stand,sleep,wake,look,canLook,hitActor,stop,update,draw,snapshot};
}
