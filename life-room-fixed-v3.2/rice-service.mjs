import {plateToWorld} from './whitebox.mjs';
import {turnFrame} from './facing.mjs';
import {drawRiceBowl} from './dining-motion.mjs';
import grips from './assets/interactions/fridge-pixel.json' with {type:'json'};

// The narrow *front* aisle between the stove plinth and the dining chairs.
const foot=[309,711],bowlRest=[286,635],rim=[280,598];
export const cooker={target:'kitchen.rice-cooker',approach:{floor:'ground',point:foot,world:plateToWorld(foot)}};
const cap=new Path2D('M251 598 Q253 589 271 586 L276 585 Q271 581 275 577 Q280 572 285 577 Q288 581 284 585 Q304 587 307 598 Q281 606 251 598 Z');
const clamp=t=>Math.max(0,Math.min(1,t));
const smooth=t=>{t=clamp(t);return t*t*(3-2*t);};
const mix=(a,b,t)=>a+(b-a)*t;
const between=(a,b,t)=>a.map((v,i)=>mix(v,b[i],t));
const end=6.6;

function ellipse(ctx,x,y,rx,ry,fill){
  ctx.fillStyle=fill;ctx.beginPath();ctx.ellipse(x,y,rx,ry,0,0,Math.PI*2);ctx.fill();
}
// Wrist positions on the four existing, whole-body walking drawings. The
// rim rides just outside the palm and below the thumb through each stride.
const walkWrist=[
  [[43,102],[46,96],[47,101],[41,92]],[[95,244],[95,244],[96,244],[97,234]],
  [[43,388],[43,388],[43,388],[42,379]],[[93,530],[96,532],[93,530],[93,530]]
];
const reachWrist=[[50,100],[46,84],[40,65],[47,66]];

export async function createRiceService({walk,turn,background,surface,visualHeight}){
  const art=new Image();art.src=new URL('./assets/interactions/fridge-reach.png',import.meta.url);await art.decode();
  surface.preload([art]);
  const scale=visualHeight/grips.standingPixels;
  const wrist=(p,marker,row=0)=>[p[0]+(marker[0]*2-144)*scale,p[1]+((marker[1]-144*row)*2-270)*scale];
  function sample(m){
    const t=m.elapsed;
    const angle=t<1.35?0:t<2.12?smooth((t-1.35)/.77):t<4.45?1:1-smooth((t-4.45)/.86);
    let phase=t<.36?'face-cooker':t<1.35?'reach-lid':t<2.12?'open-lid':t<4.45?'scoop-rice':t<5.31?'close-lid':'lift-bowl';
    let stage=t<1.35?2*smooth((t-.36)/.99):t<5.31?2+(phase==='scoop-rice'?.75*Math.sin((t-2.12)/2.33*Math.PI)**2:0):2*(1-smooth((t-5.31)/1.29));
    if(m.exit){
      const progress=smooth((t-m.exit.at)/.8);
      return {phase:'put-away',angle:m.exit.angle*(1-progress),stage:m.exit.stage*(1-progress),fill:m.exit.fill,
        scoop:0,held:0,done:progress>=1,point:foot,worldPoint:cooker.approach.world,entryRow:m.entryRow,elapsed:t,bounds:{left:222,top:547,size:180}};
    }
    return {phase,angle,stage,scoop:clamp((t-2.12)/2.33),fill:smooth((t-3.48)/.42),held:smooth((t-5.88)/.72),
      done:t>=end,point:foot,worldPoint:cooker.approach.world,entryRow:m.entryRow,elapsed:t,bounds:{left:222,top:547,size:180}};
  }
  function cancel(m){if(!m.exit){const s=sample(m);m.exit={at:m.elapsed,stage:s.stage,angle:s.angle,fill:s.fill};}}
  function appliance(ctx,s){
    if(s.angle<.002)return;
    ctx.save();ctx.clip(cap);ctx.drawImage(background,214,580,58,34,251,572,58,34);ctx.restore();
    const [x,y]=rim,a=s.angle;
    ellipse(ctx,x,y,25,6,'#8f705f');ellipse(ctx,x,y-.5,22,4.5,'#e4d6bf');
    ellipse(ctx,x,y-.4,19,3.3,'#fff8e4');
    for(const [dx,dy] of [[-13,0],[-8,-1],[1,-2],[9,0],[13,-1]]){
      ellipse(ctx,x+dx,y+dy,1.8,.6,'#e3d2b5');
    }
    const hingeY=y-4,center=hingeY-10*a;
    ctx.save();ctx.translate(x,y);ctx.transform(1,-.025*a,0,1-.42*a,0,-14*a);ctx.translate(-x,-y);
    ctx.clip(cap);ctx.drawImage(background,0,0);ctx.restore();
    if(a>.28){
      ctx.save();ctx.globalAlpha=(a-.28)/.72;
      const steel=ctx.createLinearGradient(0,center-10*a,0,hingeY);
      steel.addColorStop(0,'#897569');steel.addColorStop(.17,'#f1e6cb');steel.addColorStop(.55,'#d1c0a5');steel.addColorStop(1,'#f6e6c5');
      ellipse(ctx,x,center,24,10*a,'#8f715e');ellipse(ctx,x,center,22.8,9*a,steel);
      ctx.strokeStyle='#b49e84';ctx.lineWidth=.8;ctx.beginPath();ctx.ellipse(x,center,18,7*a,0,0,Math.PI*2);ctx.stroke();
      ctx.fillStyle='#7a685d';ctx.fillRect(x-5,hingeY-1,10,2.5);
      ctx.restore();
    }
  }
  function drawBody(ctx,s,now){
    let texture=art,col=Math.round(s.stage),row=0;
    if(s.phase==='face-cooker'){
      const facing=turnFrame(s.entryRow,2,s.elapsed/.36);
      texture=facing.sheet==='turn'?turn:walk;col=facing.column;row=facing.row;
    }
    const [x,y]=foot;
    ctx.save();ellipse(ctx,x,y-1,19,4,'#25486836');ctx.restore();
    surface.draw(ctx,texture,{sx:col*288,sy:row*288,sw:288,sh:288,dx:x-144*scale,dy:y-270*scale,dw:288*scale,dh:288*scale});
    const cel=Math.round(s.stage),hand=wrist(foot,reachWrist[cel]);
    if(['open-lid','scoop-rice','close-lid'].includes(s.phase)){
      const u=s.scoop;
      const latch=[279,624],edge=[283,599],overBowl=[286,627];
      const tip=s.phase==='open-lid'?between(latch,edge,s.angle):s.phase==='close-lid'?between(latch,edge,s.angle):
        u<.26?between(edge,[279,598],smooth(u/.26)):
        u<.70?between([279,598],overBowl,smooth((u-.26)/.44)):
        between(overBowl,edge,smooth((u-.70)/.30));
      ctx.save();ctx.lineCap='round';
      ctx.beginPath();ctx.moveTo(...hand);ctx.lineTo(...tip);ctx.lineWidth=2.8;ctx.strokeStyle='#8b5b39';ctx.stroke();
      ctx.lineWidth=1;ctx.strokeStyle='#e3b77a';ctx.stroke();
      ellipse(ctx,...tip,4.1,2.2,'#bb8b55');
      if(u>.23&&u<.68)ellipse(ctx,tip[0],tip[1]-1.2,3.8,2.3,'#fffae8');
      ctx.restore();
    }
    const holding=carriedPoint(foot,2,0);
    const pos=between(bowlRest,holding,s.held);
    drawRiceBowl(ctx,pos,s.fill);
  }
  function carriedPoint(p,row,column){
    const hand=wrist(p,walkWrist[row][column],row);
    return [hand[0]+([0,2].includes(row)?-4:4),hand[1]+1];
  }
  function carry(ctx,p,row,column){drawRiceBowl(ctx,carriedPoint(p,row,column),1);}
  return {sample,cancel,appliance,drawBody,carry,carriedPoint};
}
