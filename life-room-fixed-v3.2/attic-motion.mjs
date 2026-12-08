import {plateToWorld} from './whitebox.mjs';
import {SCENE} from './scene-data.mjs';
import art from './assets/interactions/pixel-b-attic.json' with {type:'json'};

const clamp=t=>Math.max(0,Math.min(1,t));
const ease=t=>{t=clamp(t);return t*t*(3-2*t);};
const point=[610,168];
const hatchPortal=SCENE.portals.find(p=>p.id==='attic-ladder');
const hatchMouth=hatchPortal.transfer.plate;
const facingFrom=([dx,dy])=>dy>=0?(dx<0?0:1):(dx<0?2:3);
const exitDirection=hatchPortal.to.point.map((v,i)=>v-hatchMouth[i]);
export const attic={
 target:'attic.archive',owner:'attic.chest.middle',exitRow:2,
 approach:{floor:'attic',point:[...point],world:plateToWorld(point,'attic')},
 minimumReadSeconds:2,minimumCloseAt:5,closeDuration:2.05,
 duration:7.05,finitePoseAnimation:true
};

/**
 * Only the parent command owns retrieval, cancellation and closingAt. No
 * elapsed-time threshold turns a pending retrieval into a successful task.
 * sample(...).done means the visual safe exit is complete, not memory success.
 */
export async function createAtticMotion({walk,turn,surface,visualHeight=128}){
 const atlas=new Image();atlas.src=new URL('./assets/interactions/pixel-b-attic.png',import.meta.url).href;
 await atlas.decode();surface.preload([atlas,walk,turn]);
 const scale=visualHeight/234,cell=art.cell;
 const neutralRig={head:[132.99,110.01],anchor:[144,270],neckY:155,facing:2,
  tail:{center:[207,234],radius:[40,26]}};
 const rect=(p,frame,texture=atlas)=>({sx:0,sy:texture===walk?2*cell:frame*cell,sw:cell,sh:cell,
  dx:p[0]-144*scale,dy:p[1]-270*scale,dw:cell*scale,dh:cell*scale});
 const bounds=p=>({left:p[0]-90,top:p[1]-150,size:190});
 function breathe(now,strength=.65){
  const t=(now%4.15)/4.15,level=t<.35?ease(t/.35):1-ease((t-.35)/.65);
  return {lift:1.4*level*strength,expand:.006*level*strength,
   sway:.12*Math.sin(now*.31)*strength,hair:.32*Math.sin(now*.81)*strength,
   tail:.45*Math.sin(now*.56+.7)*strength,blink:0};
 }
 function rigFor(frame){
  const c=art.archive[frame-7];
  return {head:c.head,anchor:c.feet,neckY:c.head[1]+45,facing:2,
   tail:{center:c.tail,radius:[42,28]}};
 }
 function drawCel(ctx,frame,p,now,strength=.65){
  // Public frame ids 7–10 stay stable; the new atlas puts the folio after the four ladder cels.
  surface.draw(ctx,atlas,rect(p,frame-3),{rig:rigFor(frame),motion:breathe(now,strength)});
 }
 function drawNeutral(ctx,p,now,strength=0,row=2,breathing=null){
  const r=rect(p,0,walk);r.sy=row*cell;
  surface.draw(ctx,walk,r,{rig:{...neutralRig,facing:row,headFollow:breathing?.7:.42},motion:breathing??breathe(now,strength)});
 }
 function sample(elapsed,{entryRow=2,outcome=null,closing=false,closingAt=null}={}){
  const time=Math.max(0,Number.isFinite(elapsed)?elapsed:0);
  const closeStart=Number.isFinite(closingAt)?Math.max(0,closingAt):null;
  const exitAge=closeStart===null?-1:Math.max(0,time-closeStart);
  let phase='turn',frame='neutral',done=false;
  if(exitAge>=0&&time>=closeStart){
   if(exitAge<.32){phase='close-book';frame=9;}
   else if(exitAge<.9){phase='return-book';frame=8;}
   else if(exitAge<1.42){phase='release';frame=7;}
   else {phase='settle';frame='neutral';}
   done=exitAge>=attic.closeDuration;
  }else if(time<.36){phase='turn';}
  else if(time<.64){phase='plant';}
  else if(time<1.44){phase='reach';frame=7;}
  else if(time<2.10){phase='lift-book';frame=8;}
  else if(time<3.30){phase='open-book';frame=9;}
  else if(time<3.96){phase='turn-page';frame=10;}
  else {phase=outcome?'reading':'looking-up';frame=9;}
  return {phase,frame,done,elapsed:time,entryRow,closing:closing||closeStart!==null,closingAt:closeStart,
   exitAge,outcome,point:[...point],worldPoint:[...attic.approach.world],bounds:bounds(point),
   owner:attic.owner,target:attic.target,readStartedAt:2.1,finitePoseAnimation:true};
 }
 function orientationSequence(fromRow,toRow){
  const cycle=[0,1,3,2],start=cycle.indexOf(fromRow),end=cycle.indexOf(toRow);
  const clockwise=(end-start+4)%4,step=clockwise<=2?1:-1,count=Math.min(clockwise,4-clockwise);
  const sequence=[[walk,fromRow,0]];
  for(let i=0;i<count;i++){
   const from=(start+i*step+4)%4,to=(from+step+4)%4;
   sequence.push([turn,0,(from+(step<0?-1:0)+4)%4],[walk,cycle[to],0]);
  }
  return sequence;
 }
 function drawOrientation(ctx,p,fromRow,toRow,progress,breathing=null){
  const sequence=orientationSequence(fromRow,toRow);
  const [texture,row,column]=sequence[Math.min(sequence.length-1,Math.floor(clamp(progress)*sequence.length))];
  surface.draw(ctx,texture,{sx:column*cell,sy:row*cell,sw:cell,sh:cell,
   dx:p[0]-144*scale,dy:p[1]-270*scale,dw:cell*scale,dh:cell*scale},
   breathing?{rig:{...neutralRig,facing:row,headFollow:.7},motion:breathing}:{});
 }
 function pivot(ctx,s,now){
  drawOrientation(ctx,s.point,s.entryRow,2,s.elapsed/.36);
 }
 function drawActor(ctx,s,now=0){
  ctx.save();ctx.fillStyle='#142b5140';ctx.beginPath();ctx.ellipse(s.point[0],s.point[1]-1,20,4,0,0,Math.PI*2);ctx.fill();ctx.restore();
  if(s.phase==='turn'){pivot(ctx,s,now);return;}
  if(s.frame==='neutral'){
   // The final still is identical to the existing row-2 neutral endpoint.
   const strength=s.phase==='settle'?Math.max(0,1-(s.exitAge-1.42)/.4)*.2:0;
   drawNeutral(ctx,s.point,now,strength);return;
  }
  const touching=['reach','return-book','release'].includes(s.phase);
  drawCel(ctx,s.frame,s.point,now,touching?.12:.65);
 }
 /** progress follows travel from the current portal entrance (0) to exit (1).
  * vertical/atTop come from the authoritative route, not a guessed screen Y.
  * The contact/point is never moved here. A top transfer uses crouch/step only
  * at its short boundary; the remaining horizontal exit uses upright poses.
  */
 function drawClimb(ctx,{point:p,progress=0,upProgress,shaftDistance,horizontalDistance,
  descending=false,phase,vertical=true,atTop=false,moving=true,breathing=null},now=0){
  // These distances are on the ORIGINAL portal. They do not reset after a
  // pause, a resumed partial route, or a reversal. 'moving' never selects a
  // different cel: a stopped hand/foot keeps the exact same complete texture.
  const shaft=Math.max(0,Math.min(186,Number.isFinite(shaftDistance)?shaftDistance:370-p[1]));
  const along=Math.max(0,Number.isFinite(horizontalDistance)?horizontalDistance:Math.hypot(p[0]-hatchMouth[0],p[1]-hatchMouth[1]));
  const walkRow=facingFrom(exitDirection.map(v=>descending?-v:v));
  let frame,phaseName,turnProgress=0,facing=2,walkColumn=0;
  if(!vertical&&atTop){
   if(descending){
    if(along>44){frame='walk';phaseName='approach-hatch';}
    else if(along>22){frame='turn';turnProgress=(44-along)/22;phaseName='face-ladder';}
    else {frame='step';phaseName='enter-hatch';}
   }else{
    if(along<14){frame='step';phaseName='leave-hatch';}
    else if(along<36){frame='turn';turnProgress=(along-14)/22;phaseName='hatch-turn';}
    else {frame='walk';phaseName='exit-walk';}
   }
  }else if(shaft<4){frame='neutral';phaseName=descending?'land':'mount';}
  else if(shaft<8){frame='neutral';phaseName=descending?'release-ladder':'grip-ladder';}
  else {
   // Keep one body model for the complete climb. This is a visual cycle, not
   // per-rung inverse kinematics; head, hips and tail never change scale.
   frame=[0,1,2,3][Math.floor(Math.max(0,shaft-8)/9)%4];
   phaseName='climb';
  }
  if(frame==='turn'){
   const from=descending?walkRow:2,to=descending?2:walkRow;
   drawOrientation(ctx,p,from,to,turnProgress,breathing);facing=turnProgress>.66?to:from;
  }else if(frame==='step'){
   // Reuse the original short whole-body walking step at the rim. Mixing an
   // independently drawn crouch here changed the legs and tail silhouette.
   const r=rect(p,0,walk);r.sx=3*cell;r.sy=2*cell;
   surface.draw(ctx,walk,r,breathing?{rig:{...neutralRig,headFollow:.7},motion:breathing}:{});
  }else if(frame==='walk'){
   walkColumn=[0,3,2,1][Math.floor(along/14)%4];
   const r=rect(p,0,walk);r.sx=walkColumn*cell;r.sy=walkRow*cell;
   surface.draw(ctx,walk,r,breathing?{rig:{...neutralRig,facing:walkRow,headFollow:.7},motion:breathing}:{});facing=walkRow;
  }else if(frame==='neutral'){
   drawNeutral(ctx,p,now,0,2,breathing);
  }else{
   const c=art.cell,anchor=art.anchor,markers=art.climb[frame];
   // One registered body, at the same scale. A stopped pose only breathes
   // below its pinned hands/head; it keeps this cel and its contact phase.
   surface.draw(ctx,atlas,{sx:0,sy:frame*c,sw:c,sh:c,
    dx:p[0]-anchor[0]*scale,dy:p[1]-anchor[1]*scale,dw:c*scale,dh:c*scale},
    breathing?{rig:{...neutralRig,head:markers.head,tail:{center:markers.tail,radius:[40,26]},headFollow:0},motion:breathing}:{});
  }
  const c=art.cell,anchor=art.anchor;
  return {frame,assetFrame:typeof frame==='number'?frame:null,facing,walkRow,walkColumn,phase:phaseName,
   shaftDistance:shaft,horizontalDistance:along,shaftPhase:(shaft-8)/36,
   progress,upProgress,moving,rigidWholeBody:!breathing,
   bounds:{left:p[0]-anchor[0]*scale-3,top:p[1]-anchor[1]*scale-3,size:c*scale+6}};
 }
 return {sample,drawActor,drawClimb};
}
