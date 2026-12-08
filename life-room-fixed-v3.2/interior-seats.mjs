import art from './assets/interactions/sofa-actor.json' with {type:'json'};
import {seatExpression} from './seat-expression.mjs';
import {seatedOccupation} from './seat-activity.mjs';

const smooth=t=>{t=Math.max(0,Math.min(1,t));return t*t*(3-2*t);};
const mix=(a,b,t)=>a.map((v,i)=>v+(b[i]-v)*t);
const stepEnd=.30;
// The final step is played with the gait cels. Only then do the knees bend.
const poses=[0,.11,.29,.47,.64,.81,1];
export const glanceDuration=2.1;
export const glanceTurnTime=.48;
export function glanceFrame(seconds){
  const turn=Math.min(seconds,glanceDuration-seconds);
  return turn<.10?0:turn<.29?1:turn<glanceTurnTime?2:3;
}
const lowerTime=t=>Math.max(0,(t-stepEnd)/(1-stepEnd));
export const seatTransfer=t=>smooth((lowerTime(t)-.39)/.45);
// Align the last standing footfall with the shoes in the actual sitting cel.
// A ground-plane camera distance alone does not account for the long and
// short projections of a pair of legs facing towards or away from the lens.
export function seatFootMark(g,projection,displayHeight){
  const view=art.walk.rows.indexOf(g.face),rest=art.sitMotion.contacts[view].at(-1);
  const forward=[g.forwardWorld[0],g.forwardWorld[2]];
  const projected=forward[0]*projection.x[0]+forward[1]*projection.z[0];
  const soleOffset=rest.feet[0]-rest.hip[0]-(art.walk.standFeet[view][0]-48);
  const run=Math.max(0,soleOffset*displayHeight/(art.standingPixels*projected));
  return forward.map((v,i)=>g.hipWorld[i*2]+run*v);
}
export function seatPosition(seat,t){
  if(t<stepEnd)return mix(seat.approach,seat.footMark,smooth(t/stepEnd));
  return mix(seat.footMark,seat.center,seatTransfer(t));
}

// One painted cel at its native proportions. While the feet carry the weight
// they stay on the floor; after contact the pelvis stays on the cushion.
// The only transformation between these supports is a whole-cel translation.
export function drawSeat(body,{surface,walk,atlas,glance,roomId,presence,programme,lookFrame=0,scale,seat,t,localGround,seatHeightPx,idle,footGround,ground,currentGround,phase,seconds}){
  const view=art.walk.rows.indexOf(seat.face),s=288*scale,size=3*scale;
  const foot=art.walk.standFeet[view],head=art.walk.standHead[view];
  const u=lowerTime(t), weight=seatTransfer(t);
  const row=poses.findLastIndex((v,i)=>u>=(i?(v+poses[i-1])/2:0));
  const track=art.sitMotion.contacts[view];
  const c=row?track[row-1]:{head,feet:foot,hip:[48,72],knee:[48,80]};
  const local=p=>p.map((v,i)=>v+localGround[i]-currentGround[i]);
  const standingAt=t<stepEnd?localGround:local(footGround);
  const planted=[standingAt[0]+size*(foot[0]-48-c.feet[0]),standingAt[1]-size*c.feet[1]];
  const support=local(ground);
  const onSeat=[support[0]-size*c.hip[0],support[1]-seatHeightPx-size*c.hip[1]];
  const dest=mix(planted,onSeat,weight);
  // On a tall stool the shoes must leave the ground. Push off from the
  // crouched pose, clear the cushion, then land. A slow upward slide during
  // the whole sit would look like an invisible hand lifting the actor.
  const crouch=track[2],launchY=standingAt[1]+size*(crouch.hip[1]-crouch.feet[1]);
  const seatY=support[1]-seatHeightPx,rise=launchY-seatY;
  if(u>=.39&&rise>16*scale){
    const v=Math.min(1,(u-.39)/.34),arch=rise*.25+Math.min(rise*.45,14*scale);
    dest[1]=launchY-rise*v-4*arch*v*(1-v)-size*c.hip[1];
  }
  const occupation=seatedOccupation(body,{roomId,seat,phase,t,seconds,presence,programme});
  const texture=occupation?.texture??(lookFrame?glance:row?atlas:walk);
  const step=t<stepEnd?[0,1,2,3,0][Math.min(4,Math.floor(t/stepEnd*5))]:0;
  const sx=occupation?.sx??(lookFrame?lookFrame-1:row?view:step)*288;
  const sy=occupation?.sy??(lookFrame?0:row?row-1:seat.face)*288;
  const expression=row&&seatExpression({clip:lookFrame?'glance':'seat',view,frame:lookFrame?lookFrame-1:row-1,
    phase,progress:u,seconds,blink:idle?.blink??0});
  if(expression&&occupation?.gaze)expression.gaze=occupation.gaze;
  surface.draw(body,texture,{sx,sy,sw:288,sh:288,dx:dest[0],dy:dest[1],dw:s,dh:s},
    {rig:{facing:seat.face,head:c.head.map(v=>v*3),anchor:(weight===1?c.hip:c.feet).map(v=>v*3),seated:weight===1,seatExpression:expression},motion:idle??{}});
  const point=k=>c[k].map((v,i)=>dest[i]+size*v);
  return {dest,scale,row,view,lookFrame,weight,hip:point('hip'),knee:point('knee'),
    occupation:occupation?{state:occupation.state,...(occupation.programme?{programme:occupation.programme}:{})}:null};
}
