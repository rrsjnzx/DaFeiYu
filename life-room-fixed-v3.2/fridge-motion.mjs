import {plateToWorld} from './whitebox.mjs';
import {breathingAt} from './idle-breath.mjs';
import {paintFridgeShelves} from './fridge-shelves.mjs';
import layout from './assets/interactions/fridge-pixel.json' with {type:'json'};

const foot = [161, 749];
const hinge = [175, 634];
const doorBottom = [176, 729];
const handle = [121, 666];
const clamp = value => Math.max(0, Math.min(1, value));
const ease = value => { const t=clamp(value); return t*t*(3-2*t); };
const mix = (a,b,t) => a+(b-a)*t;
const blendPoint = (a,b,t) => a.map((v,i)=>mix(v,b[i],t));

export const fridge = {
  target:'kitchen.fridge',
  approach:{floor:'ground',world:plateToWorld(foot,'ground')},
  duration:7.4,
  exitRow:2
};

// The right-hand hinge and closed front come directly from the current plate.
// A small swing keeps the operating body on the registered, unobstructed floor.
function doorVector(angle) {
  return [-63*Math.cos(angle)+43*Math.sin(angle),15*Math.cos(angle)+27*Math.sin(angle)];
}
function handleAt(angle) {
  const u=(handle[0]-hinge[0])/(-63),v=(handle[1]-hinge[1]-15*u)/95;
  const d=doorVector(angle);
  return [hinge[0]+d[0]*u+v,hinge[1]+d[1]*u+95*v];
}

export async function createFridgeMotion({walk,turn,background,surface,visualHeight=128}) {
  const artScale=visualHeight/layout.standingPixels;
  const sprites=new Image();
  sprites.src=new URL('./assets/interactions/fridge-reach.png',import.meta.url).href;
  await sprites.decode();
  surface.preload([sprites]);
  const doorPath=new Path2D('M112 649 L175 634 L176 729 Q146 739 115 742 Q112 741 112 737 Z');
  const shelves=paintFridgeShelves();
  const at=(elapsed,entryRow=2)=>{
    const t=Math.max(0,elapsed);
    let phase,stage,angle=0;
    if(t<.45){phase='turn';stage=0;}
    else if(t<1.25){phase='reach';stage=2*ease((t-.45)/.8);}
    else if(t<2.45){phase='open';angle=.66*ease((t-1.25)/1.2);stage=2+ease((t-1.25)/1.2);}
    else if(t<4.8){phase='inspect';angle=.66;stage=3;}
    else if(t<6){phase='close';angle=.66*(1-ease((t-4.8)/1.2));stage=3-ease((t-4.8)/1.2);}
    else if(t<6.8){phase='release';stage=2*(1-ease((t-6)/.8));}
    else {phase='settle';stage=0;}
    const grip=handleAt(angle),pull=ease(angle/.66);
    // Both whole-body grip drawings keep their feet planted in the source.
    // The short stance adjustment tracks the actual moving handle.
    const handOffset=blendPoint(layout.grips[0],layout.grips[1],pull).map(v=>v*artScale);
    const handFoot=[grip[0]-handOffset[0],grip[1]-handOffset[1]];
    const operating=t>=1.25&&t<=6;
    const handWeight=t<1.25?ease((t-.45)/.8):1-ease((t-6)/.8);
    const point=blendPoint(foot,handFoot,handWeight);
    return {phase,stage,angle,doorAngle:angle,point,entryRow,elapsed:t,done:t>=fridge.duration,
      worldPoint:plateToWorld(point,'ground'),
      hand:operating?grip:null,
      bounds:{left:point[0]-75,top:point[1]-135,size:156}};
  };
  function drawScene(ctx,s) {
    if(s.angle<.0001)return;
    ctx.save();ctx.clip(doorPath);
    ctx.drawImage(shelves,110,632);
    ctx.restore();
    const d=doorVector(s.angle),v=[1,95];
    // Solve the 2D affine projection from the two closed-door basis vectors.
    const determinant=-63*95-15;
    const a=(d[0]*95-v[0]*15)/determinant;
    const c=(-d[0]-63*v[0])/determinant;
    const b=(d[1]*95-v[1]*15)/determinant;
    const e=(-d[1]-63*v[1])/determinant;
    ctx.save();
    ctx.transform(a,b,c,e,hinge[0]-a*hinge[0]-c*hinge[1],hinge[1]-b*hinge[0]-e*hinge[1]);
    ctx.clip(doorPath);ctx.drawImage(background,0,0);ctx.restore();
    ctx.save();ctx.strokeStyle='#8b7e77';ctx.lineWidth=1.1;
    ctx.beginPath();ctx.moveTo(hinge[0]+d[0],hinge[1]+d[1]);ctx.lineTo(doorBottom[0]+d[0],doorBottom[1]+d[1]);ctx.stroke();ctx.restore();
  }
  function drawActor(ctx,s,nowSeconds) {
    const [x,y]=s.point;
    ctx.save();ctx.fillStyle='#142b5140';ctx.beginPath();ctx.ellipse(x,y-1,21,5,0,0,Math.PI*2);ctx.fill();ctx.restore();
    const size=layout.cell;
    let texture=sprites,column=Math.min(3,Math.round(s.stage)),row=0;
    if(s.elapsed>=7.1){texture=walk;column=0;row=fridge.exitRow;}
    else if(s.phase==='turn'&&s.elapsed<.34){
      const cycle=[0,1,3,2],start=cycle.indexOf(s.entryRow),end=cycle.indexOf(fridge.exitRow);
      const clockwise=(end-start+4)%4,step=clockwise<=2?1:-1,count=Math.min(clockwise,4-clockwise);
      const slot=Math.min(count*2,Math.floor(s.elapsed/.34*(count*2+1)));
      const from=(start+Math.floor(slot/2)*step+4)%4;
      texture=slot%2?turn:walk;column=slot%2?(from+(step<0?-1:0)+4)%4:0;row=slot%2?0:cycle[from];
    }
    const breath=breathingAt(nowSeconds),strength=s.stage>.1?.28:1;
    surface.draw(ctx,texture,{sx:column*size,sy:row*size,sw:size,sh:size,
      dx:x-layout.feet[0]*artScale,dy:y-layout.feet[1]*artScale,dw:size*artScale,dh:size*artScale},
      {rig:{head:[144,104],anchor:layout.feet,facing:fridge.exitRow,headFollow:.7},
       motion:{lift:breath.lift*strength/artScale,expand:breath.spread*strength}});
  }
  return {sample:at,drawScene,drawActor};
}
