import {drawSeat} from './interior-seats.mjs';
import {turnFrame} from './facing.mjs';

// Floor mark along the open mattress edge. Hip and head positions below are
// registered to the pillow and white folded quilt on the painted bedroom plate.
export const BED_APPROACH=[1.65,5.31];
const edgeTime=1.52,gestureLength=2.60,oldDuration=3.5;
export const SLEEP_TRANSFER=oldDuration+gestureLength;
const boundary=[342,365,438,383];
const keys=[
  {t:1.52,hip:[504,624],anchor:[297,458],head:[278,270],scale:.395},
  {t:1.98,hip:[524,613],anchor:[319,465],head:[247,285],scale:.414},
  {t:2.55,hip:[552,602],anchor:[378,435],head:[226,287],scale:.425},
  {t:3.28,hip:[573,600],anchor:[374,470],head:[190,295],scale:.42}
];
const mix=(a,b,t)=>a+(b-a)*t;
const clamp=t=>Math.min(1,Math.max(0,t));
const ease=t=>clamp(t)**2*(3-2*clamp(t));
const headAngle=k=>Math.atan2(k.head[1]-k.anchor[1],k.head[0]-k.anchor[0]);
let art;
export function restoreBedTime(state){
  if(state.phase==='asleep')return SLEEP_TRANSFER;
  const p=clamp(Number(state.progress)||0);
  if(state.gesture)return p*SLEEP_TRANSFER;
  const original=p*oldDuration;
  return original>edgeTime?original+gestureLength:original;
}
// The lower body stays planted at the mattress edge throughout either cue.
// Entering and leaving midway uses the very same clock in reverse.
export function bedCue(time,gesture){
  const elapsed=time-edgeTime;
  if(elapsed<=0||elapsed>=gestureLength)return null;
  const position=(gesture==='stretch'?gestureLength-elapsed:elapsed)/gestureLength;
  return {gesture,position};
}
function gestureCel({gesture,position}){
  // Holds let the mouth open and the shoulders settle before the next motion.
  const steps=gesture==='stretch'?
    [[.23,3,0,6],[.48,4,0,6],[.64,4,6,6],[.84,4,6,0],[1,5,0,6]]:
    [[.28,0,0,6],[.54,0,6,6],[.82,1,0,6],[1,2,0,6]];
  let from=0;
  for(const [end,row,a,b] of steps){
    if(position<=end)return [Math.round(mix(a,b,ease((position-from)/(end-from)))),row];
    from=end;
  }
}
export function loadBedArt(){
  if(!art){
    const load=async name=>{const im=new Image();im.src=new URL('./assets/interactions/'+name+'.png',import.meta.url).href;await im.decode();return im;};
    art=Promise.all(['bed-poses','bed-gestures'].map(load)).then(([body,gestures])=>({body,gestures})).catch(error=>{art=null;throw error;});
  }
  return art;
}
export function createBedPainter(){
  const quilt=new Path2D();
  quilt.moveTo(405,621);
  quilt.bezierCurveTo(416,584,492,550,598,551);
  quilt.bezierCurveTo(642,553,709,576,731,604);
  quilt.lineTo(755,652);quilt.lineTo(736,673);quilt.lineTo(597,707);
  quilt.lineTo(417,677);quilt.closePath();
  const [left,top,width,height]=boundary;
  const layer=document.createElement('canvas');layer.width=width;layer.height=height;
  const pen=layer.getContext('2d',{willReadFrequently:true});
  return {
    hit([x,y]){
      const i=Math.floor(x-left),j=Math.floor(y-top);
      return i>=0&&j>=0&&i<width&&j<height&&pen.getImageData(i,j,1,1).data[3]>192;
    },
    draw(ctx,{time,gesture,now,heading,walk,turn,atlas,poses,surface,scale,foot}){
      const cue=bedCue(time,gesture);
      time=time<=edgeTime?time:Math.max(edgeTime,time-gestureLength);
      pen.clearRect(0,0,width,height);pen.save();pen.translate(-left,-top);
      if(time<.22){
        const frame=turnFrame(heading,1,time/.22);
        surface.draw(pen,frame.sheet==='turn'?turn:walk,{sx:frame.column*288,sy:frame.row*288,sw:288,sh:288,
          dx:foot[0]-144*scale,dy:foot[1]-270*scale,dw:288*scale,dh:288*scale});
      }else if(time<keys[0].t){
        drawSeat(pen,{surface,walk,atlas,scale,seat:{face:1},t:(time-.22)/(keys[0].t-.22),
          phase:'sit',seconds:now,localGround:foot,currentGround:foot,footGround:foot,ground:[504,688],seatHeightPx:64});
      }else{
        let n=0;while(n<keys.length-2&&time>keys[n+1].t)n++;
        const a=keys[n],b=keys[n+1],p=ease((time-a.t)/(b.t-a.t)),i=p<.5?n:n+1,k=keys[i];
        const breath=time>=keys.at(-1).t?Math.sin(now*1.49)*.01:0;
        pen.save();pen.translate(mix(a.hip[0],b.hip[0],p),mix(a.hip[1],b.hip[1],p));
        pen.rotate(mix(headAngle(a),headAngle(b),p)-headAngle(k)+breath);
        const [col,row]=cue?gestureCel(cue):[i,0];
        pen.drawImage(cue?poses.gestures:poses.body,col*264,row*264,264,264,-k.anchor[0]*k.scale,-k.anchor[1]*k.scale,627*k.scale,627*k.scale);
        pen.restore();
        // Pull the painted hem along the long axis of the bed, preserving its
        // width and fixing its foot-end to the mattress. This keeps the actual
        // curved edge and its trim in front of the feet while the duvet opens.
        const cover=ease((time-1.86)/1.38),fold=-.84*(1-cover),ax=.33/.71,ay=1/.71;
        if(cover>0){
          pen.save();pen.translate(634,663);
          pen.transform(1+fold*ax,.38*fold*ax,fold*ay,1+.38*fold*ay,0,0);
          pen.translate(-634,-663);pen.globalCompositeOperation='destination-out';pen.fill(quilt);pen.restore();
        }
      }
      pen.restore();ctx.drawImage(layer,left,top);
    }
  };
}
