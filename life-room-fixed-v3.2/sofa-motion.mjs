import {worldToPlate,registeredNode} from './whitebox.mjs';
import art from './assets/interactions/sofa-actor.json' with {type:'json'};
import poses from './assets/interactions/sofa-supported.json' with {type:'json'};
import {seatExpression} from './seat-expression.mjs';
import {turnFrame} from './facing.mjs';
import {createSofaStory} from './sofa-story.mjs';
export {sofaBallContact,sofaBallTiming} from './sofa-story.mjs';

const {facing,seats}=registeredNode('living.sofa').interaction;
const view=Math.abs(facing[0])>Math.abs(facing[2])?(facing[0]>0?1:3):(facing[2]>0?0:2);
const walkRow=art.walk.rows[view];
export const sofa={target:'living.sofa',approach:{floor:'ground',world:[9.3,0,9.7]},
  support:[754,748],duration:{sit:2.28,stand:1.98},exitRow:walkRow,facing:[...facing]};
sofa.approach.point=worldToPlate(sofa.approach.world,sofa.approach.floor);
const clamp=t=>Math.max(0,Math.min(1,t));
function cushionWeight(kind,time){
 return kind==='sit'?clamp((time-.86)/.26):kind==='stand'?1-clamp((time-.56)/.32):1;
}
export function sofaActorDepth(sample){
 const landing=sofa.approach.world[0]+sofa.approach.world[2],cushion=seats[0].position[0]+seats[0].position[2];
 return landing+(cushion-landing)*cushionWeight(sample.kind,sample.time);
}

export async function createSofaMotion({walk,turn,background,surface,visualHeight=128}){
 const atlas=new Image();atlas.src=new URL('./assets/interactions/sofa-supported.png',import.meta.url).href;await atlas.decode();surface.preload([atlas]);
 const scale=visualHeight/(art.standingPixels*3),base=sofa.approach.point;
 const neutral={head:art.walk.standHead[view].map(v=>v*3),feet:art.walk.standFeet[view].map(v=>v*3),hip:[157.65,218.8],knee:[157.65,239]};
 const contact=frame=>frame==='neutral'?neutral:poses.contacts[frame];
 const feet=[base[0]+(neutral.feet[0]-144)*scale,base[1]];
 const palm=[734,752];
 const seat=poses.contacts[5];
 const rig={...poses.idleRig,head:seat.head,headFollow:.7,anchor:seat.hip,seated:true,facing:walkRow};
 const storyArt=await createSofaStory({surface,walk,turn,scale,rig,walkRow,restTexture:atlas});
 const arms=new Path2D();
 for(const p of [[[599,750],[601,738],[609,732],[623,734],[647,746],[655,760],[653,802],[642,814],[611,803],[600,790]],[[818,706],[828,701],[835,706],[838,717],[838,754],[829,773],[819,772]]]){p.forEach(([x,y],i)=>i?arms.lineTo(x,y):arms.moveTo(x,y));arms.closePath();}

 // Seat height exceeds this small character's standing hips. Enter with a
 // supported sit-up and leave with a forward scoot and soft step down.
 const pose=(time,frame,anchor,target,phase)=>({time,frame,anchor,target,phase});
 const tracks={
  sit:[pose(0,'neutral','feet',feet,'plant'),pose(.18,0,'feet',feet,'plant'),
   pose(.42,1,'feet',feet,'reach'),pose(.66,2,'feet',[feet[0],feet[1]-2],'spring'),
   pose(.89,3,'palm',palm,'lift'),pose(1.12,4,'hip',sofa.support,'contact'),
   pose(1.54,5,'hip',sofa.support,'settle'),pose(1.92,5,'hip',sofa.support,'seated')],
  stand:[pose(0,5,'hip',sofa.support,'seated'),pose(.28,6,'hip',sofa.support,'lean'),
   pose(.58,7,'hip',[767,765],'scoot'),pose(.84,8,'feet',feet,'lower'),
   pose(1.08,9,'feet',feet,'land'),pose(1.42,10,'feet',feet,'rise'),
   pose(1.72,11,'feet',feet,'stand'),pose(1.98,'neutral','feet',feet,'settle')]
 };
 function sample(kind,elapsedSeconds,entryRow=walkRow){
  const time=kind==='sit'?Math.max(0,elapsedSeconds-.36):elapsedSeconds;
  const track=tracks[kind==='seated'?'sit':kind],end=track.at(-1).time,t=kind==='seated'?end:Math.min(end,time);
  const index=Math.min(track.length-2,track.findLastIndex(k=>t>=k.time));
  const a=track[index],b=track[index+1],u=clamp((t-a.time)/(b.time-a.time));
  const phase=kind==='seated'?'seated':kind==='sit'&&elapsedSeconds<.36?'turn':a.phase;
  return {kind,phase,time,elapsed:elapsedSeconds,progress:kind==='seated'?1:clamp(elapsedSeconds/sofa.duration[kind]),entryRow,
   a:index,u,done:kind!=='seated'&&elapsedSeconds>=sofa.duration[kind],point:[...base],
   bounds:{left:base[0]-125,top:base[1]-200,size:260},owner:sofa.target};
 }
 function pivot(ctx,state){
  const {sheet,row,column}=turnFrame(state.entryRow,walkRow,state.elapsed/.36);
  surface.draw(ctx,sheet==='turn'?turn:walk,{sx:column*288,sy:row*288,sw:288,sh:288,dx:base[0]-144*scale,dy:base[1]-270*scale,dw:288*scale,dh:288*scale});
 }
 function draw(ctx,state,nowSeconds=0,idleFrame=null,story=null){
  if(state.phase==='turn'){pivot(ctx,state);return;}
  const track=tracks[state.kind==='seated'?'sit':state.kind],a=track[state.a],b=track[state.a+1];
  const selected=state.u<.5?a:b,c=contact(selected.frame);
  const s=state.u*state.u*(3-2*state.u);
  const offset=a.target.map((v,j)=>(1-s)*(v-c[a.anchor][j]*scale)+s*(b.target[j]-c[b.anchor][j]*scale));
  const hipX=offset[0]+c.hip[0]*scale;
  const isNeutral=selected.frame==='neutral',texture=isNeutral?walk:atlas,sy=isNeutral?walkRow*288:selected.frame*288;
  const contactWeight=cushionWeight(state.kind,state.time);
  if(contactWeight>0){
   ctx.save();ctx.fillStyle='rgba(67,77,105,'+(contactWeight*.16)+')';ctx.beginPath();
   ctx.ellipse(hipX,sofa.support[1]-1,19,3.2,-.22,0,Math.PI*2);ctx.fill();ctx.restore();
  }
  const expression=frame=>seatExpression({clip:'hall',view,frame,phase:state.kind,
    progress:state.kind==='stand'?1-state.progress:state.progress,seconds:nowSeconds,blink:idleFrame?.motion?.blink??0});
  const dest={dx:offset[0],dy:offset[1],dw:288*scale,dh:288*scale};
  const reading=story&&state.kind==='seated'&&storyArt.drawSeated(ctx,story,nowSeconds,expression,dest,idleFrame?.motion);
  if(!reading)surface.draw(ctx,texture,{sx:0,sy,sw:288,sh:288,...dest},
   {rig:{...(state.kind==='seated'?rig:{head:c.head,anchor:c.feet,facing:walkRow}),seatExpression:!isNeutral&&expression(selected.frame)},
    motion:state.kind==='seated'?idleFrame?.motion:{}});
  ctx.save();ctx.clip(arms);ctx.drawImage(background,0,0);ctx.restore();
 }
 return {sample,draw,drawStowedBook:storyArt.drawStowedBook,drawBallAction:storyArt.drawBallAction};
}
