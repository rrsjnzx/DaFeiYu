import {plateToWorld} from './whitebox.mjs';
import {drawSeat,seatPosition} from './interior-seats.mjs';
import {turnFrame} from './facing.mjs';
import {OCCLUDERS} from './occlusion-data.mjs';
import {shape} from './spatial-renderer.mjs';

const point=[456,731],seatFloor=[426,740],foot=[444,730],height=35;
export const dining={target:'dining.table',chair:'dining.chair.rear',
  approach:{id:'dining-approach',label:'餐桌后侧椅旁',floor:'ground',point,world:plateToWorld(point)}};
const seat={id:dining.chair,face:0,approach:point,footMark:foot,center:seatFloor};
const turn=.32,transfer=1.6,pick=.9,period=2.12,finishEat=turn+transfer+pick+period*3,put=.9;
const clamp=x=>Math.max(0,Math.min(1,x));
const timing=t=>t<turn?'turn':t<turn+transfer?'sit':t<turn+transfer+pick?'pick-up':t<finishEat?'eat':t<finishEat+put?'put-down':'stand';

export const bowlOnTable=[424,696];
export function drawRiceBowl(ctx,[x,y],fill){
  ctx.save();ctx.translate(x,y);
  ctx.fillStyle='#3f5887';ctx.beginPath();ctx.moveTo(-9,-5);ctx.lineTo(-7,0);ctx.quadraticCurveTo(0,7,7,0);ctx.lineTo(9,-5);ctx.closePath();ctx.fill();
  ctx.fillStyle='#e7e5da';ctx.beginPath();ctx.ellipse(0,-4,9,3,0,0,Math.PI*2);ctx.fill();
  ctx.fillStyle='#aab5cb';ctx.beginPath();ctx.ellipse(0,-4,7,1.6,0,0,Math.PI*2);ctx.fill();
  if(fill>0){ctx.fillStyle='#fff8e1';ctx.beginPath();ctx.ellipse(0,-4.5,7,1+3*fill,0,0,Math.PI*2);ctx.fill();}
  ctx.fillStyle='#e4eaff';ctx.fillRect(-3,0,6,1);ctx.restore();
}

export async function createDiningMotion({walk,turn:turnArt,surface,visualHeight}){
  const [seating,rice]=await Promise.all(['sofa-sit','dining-rice'].map(async name=>{
    const image=new Image();image.src=new URL('./assets/interactions/'+name+'.png',import.meta.url);await image.decode();return image;
  }));
  surface.preload([seating]);
  const scale=visualHeight/234;
  const tableTop=shape(OCCLUDERS.find(part=>part.id==='dining-table').polygon);
  const tabletopProps=OCCLUDERS.filter(p=>p.ownerId===dining.target&&['dining.tea','dining.flower','dining.fruit'].includes(p.partId)).map(p=>{
    const clearOfProp=shape(p.polygon);clearOfProp.rect(260,620,225,125);return clearOfProp;
  });
  function sample(m){
    const age=m.elapsed,phase=timing(age),amount=clamp((age-turn)/transfer);
    let seatAmount=phase==='stand'?1-clamp((age-finishEat-put)/transfer):amount;
    let visiblePhase=phase,done=age>=finishEat+put+transfer;
    if(m.exit){
      const elapsed=age-m.exit.at;
      visiblePhase=elapsed<m.exit.lower?'put-down':'stand';
      seatAmount=clamp(m.exit.seated-Math.max(0,elapsed-m.exit.lower)/transfer);
      done=seatAmount===0&&elapsed>=m.exit.lower;
    }
    const pos=seatPosition(seat,seatAmount);
    return {kind:'dine',target:dining.target,phase:visiblePhase,seated:seatAmount>.97,seatAmount,entryRow:m.entryRow,
      point:pos,worldPoint:plateToWorld(pos),elapsed:age,done,bounds:{left:358,top:555,size:195}};
  }
  function cancel(m){
    if(m.exit)return;
    const s=sample(m);
    m.exit={at:m.elapsed,seated:s.seatAmount,lower:['pick-up','eat'].includes(s.phase) ? 0.64 : 0};
  }
  function draw(ctx,s,now,overTable=false){
    if(s.phase==='turn'){
      const p=turnFrame(s.entryRow,0,s.elapsed/turn);
      surface.draw(ctx,p.sheet==='turn'?turnArt:walk,{sx:p.column*288,sy:p.row*288,sw:288,sh:288,
        dx:point[0]-144*scale,dy:point[1]-270*scale,dw:288*scale,dh:288*scale});return;
    }
    if(s.phase==='sit'||s.phase==='stand'){
      drawSeat(ctx,{surface,walk,atlas:seating,roomId:'hall',seat,t:s.seatAmount,scale,localGround:s.point,
        currentGround:s.point,ground:seatFloor,footGround:foot,seatHeightPx:height,phase:s.phase,seconds:now});return;
    }
    let cel;
    if(s.phase==='pick-up')cel=s.elapsed<turn+transfer+.36?0:1;
    else if(s.phase==='put-down')cel=5;
    else {
      const beat=(s.elapsed-turn-transfer-pick)%period;
      cel=beat<.36?1:beat<.64?2:beat<.91?3:beat<1.15?2:4;
    }
    const lift=Math.sin(now*2.25)*.56;
    ctx.save();
    if(overTable){
      ctx.clip(tableTop);
      for(const clearance of tabletopProps)ctx.clip(clearance,'evenodd');
    }
    ctx.translate(seatFloor[0]-146*scale,seatFloor[1]-height-226*scale+lift);
    ctx.scale(scale,scale);
    if(overTable){
      // The held bowl and fingertips extend over the rear edge of the table.
      // Clip the same painted cel so the character keeps one pose and one clock.
      ctx.beginPath();ctx.ellipse(cel===5?116:135,cel===5?213:204,cel===5?33:34,cel===5?20:17,-.12,0,Math.PI*2);
      ctx.clip();
    }
    ctx.drawImage(rice,cel*288,0,288,304,0,0,288,304);ctx.restore();
  }
  function drawHandsOverTable(ctx,s,now){
    if(['pick-up','eat','put-down'].includes(s.phase))draw(ctx,s,now,true);
  }
  function drawServingOverTable(ctx,position){
    ctx.save();ctx.clip(tableTop);
    for(const clearance of tabletopProps)ctx.clip(clearance,'evenodd');
    drawRiceBowl(ctx,position,1);ctx.restore();
  }
  function drawBowl(ctx,s,empty){
    if(s&&(['eat','put-down'].includes(s.phase)||s.phase==='pick-up'&&s.elapsed>turn+transfer+.36))return;
    ctx.save();ctx.translate(...bowlOnTable);
    ctx.fillStyle='#78523c55';ctx.beginPath();ctx.ellipse(1,2,9,2,-.1,0,Math.PI*2);ctx.fill();
    ctx.restore();drawRiceBowl(ctx,bowlOnTable,empty?0:1);
  }
  return {sample,draw,drawHandsOverTable,drawServingOverTable,drawBowl,cancel};
}
