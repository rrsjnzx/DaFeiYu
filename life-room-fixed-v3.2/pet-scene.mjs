import {loadPetArt,drawPet} from './pet-sprite.mjs';
import {plateToWorld,worldToPlate} from './whitebox.mjs';

// The linen panels turn with distance travelled. Highlights remain on the
// light-facing hemisphere. Paint native pixels like the other hall props.
function drawSoftBall(ctx,ball){
  ctx.fillStyle='#493f4d45';ctx.beginPath();ctx.ellipse(1,0,8,2.5,0,0,2*Math.PI);ctx.fill();
  const coral=['#a15d58','#d77e69','#eea789','#ffca9a'],aqua=['#397f86','#52a3a4','#83c6bc','#b6e4ca'];
  for(let y=-7;y<=7;y++)for(let x=-7;x<=7;x++){
    const u=x/7.6,v=y/7.6,r2=u*u+v*v;if(r2>1)continue;
    const z=Math.sqrt(1-r2),longitude=Math.atan2(u,z)-ball.angle;
    const seam=Math.sin(2*longitude+.65*v),light=-.4*u-.61*v+.55*z;
    const panel=seam>0?coral:aqua;
    ctx.fillStyle=r2>.84?'#695e65':Math.abs(seam)<.16?'#e6d2ae':panel[light<.03?0:light<.4?1:light<.78?2:3];
    ctx.fillRect(x,y-7,1,1);
  }
}

function fallingFood(ctx,hand,bowl,seconds){
  for(let i=0;i<5;i++){
    const progress=(seconds-.28-i*.17)/.34;
    if(progress<0||progress>1)continue;
    const x=Math.round(hand[0]+(bowl[0]-hand[0])*progress+(i%3-1)*2);
    const y=Math.round(hand[1]+(bowl[1]-7-hand[1])*progress*progress);
    ctx.fillStyle='#9a6746';ctx.fillRect(x,y,3,3);
    ctx.fillStyle='#ffe1a1';ctx.fillRect(x,y,2,2);
  }
}

function drawPetShadow(ctx,p){
  const side=p.facing==='right'?1:-1;
  ctx.fillStyle='#51446435';ctx.beginPath();ctx.ellipse(-3*side,-1,31,4.4,0,0,Math.PI*2);ctx.fill();
  ctx.fillStyle='#3a354853';ctx.beginPath();ctx.ellipse(-7*side,-2.6,17,2.3,0,0,Math.PI*2);ctx.fill();
  if(p.pose==='greet'||p.pose==='nuzzle'){
    // Contact bands measured on the two grounded foreflippers. The far
    // flipper lands on a higher image row of the same isometric floor.
    ctx.fillStyle='#3a354855';ctx.beginPath();ctx.ellipse(8*side,-.7,6,1.6,0,0,Math.PI*2);ctx.fill();
    ctx.fillStyle='#3a354842';ctx.beginPath();ctx.ellipse(30*side,-3.2,5,1.35,0,0,Math.PI*2);ctx.fill();
  }
}

export async function createPetDrawing(scene,painter){
  const atlas=await loadPetArt();
  const [keeper,pat,nest,empty,full]=await Promise.all(['pet-caretaker','pet-head-pat','pet-nest','pet-dish-empty','pet-dish-full'].map(async name=>{
    const art=new Image();art.src=new URL('./assets/interactions/'+name+'.png',import.meta.url).href;await art.decode();return art;
  }));
  const layer=document.createElement('canvas');layer.width=scene.width;layer.height=scene.height;
  const pen=layer.getContext('2d'),bounds=120,parts=new Map();
  let painted=[];
  function composite(ctx,w,paint,id,part,z){
    const point=worldToPlate(w,'ground'),x=Math.round(point[0]),y=Math.round(point[1]);
    pen.clearRect(x-60,y-82,bounds,bounds);pen.save();pen.translate(x,y);paint(pen);pen.restore();
    painter(pen,{worldPoint:w,point,floor:'ground',mode:'idle'},x-60,y-82,bounds);
    ctx.drawImage(layer,x-60,y-82,bounds,bounds,x-60,y-82,bounds,bounds);
    if(!id)return;
    let mask=parts.get(part);
    if(!mask){const c=document.createElement('canvas');c.width=c.height=bounds;mask=c.getContext('2d',{willReadFrequently:true});parts.set(part,mask);}
    mask.globalCompositeOperation='copy';mask.drawImage(layer,x-60,y-82,bounds,bounds,0,0,bounds,bounds);
    painted.push({id,z,x:x-60,y:y-82,mask});
  }
  function pick(point,inFrontOf=-Infinity){
    for(let i=painted.length-1;i>=0;i--){
      const hit=painted[i],x=Math.floor(point[0]-hit.x),y=Math.floor(point[1]-hit.y);
      if(hit.z<inFrontOf||x<0||y<0||x>=bounds||y>=bounds)continue;
      if(hit.mask.getImageData(x,y,1,1).data[3]>=126)return hit.id;
    }
    return null;
  }
  // Inner seam of the painted front rim in native sprite pixels. The rim and
  // the back padding have separate, fixed floor depths during entry and exit.
  const rim=new Path2D('M0 30 Q3 37 17 39 L31 40 Q34 40 36 45 Q38 50 51 50 L77 50 Q91 50 94 46 L97 41 Q99 39 105 38 Q112 36 116 30 L116 65 L0 65 Z');
  const dishRim=new Path2D('M0 8 Q3 14 17 14 Q32 14 38 8 L38 25 L0 25 Z');
  const depth=w=>w[0]+w[2];
  const depthAt=(p,dy)=>depth(plateToWorld([p[0],p[1]+dy],'ground'));
  function front(ctx,art,dx,dy,line){
    ctx.save();ctx.translate(dx,dy);ctx.clip(line);ctx.drawImage(art,0,0);ctx.restore();
  }
  function elements(p,props,life,filled=false){
    painted=[];
    const bedPoint=worldToPlate(props.bed,'ground'),bowlPoint=worldToPlate(props.bowl,'ground');
    const portions=Math.min(life.capacity,Math.max(filled?1:0,life.bowl));
    function drawDish(ctx){
      if(portions===life.capacity){ctx.drawImage(full,-18,-16);return;}
      ctx.drawImage(empty,-18,-16);
      if(!portions)return;
      // The gold rim stays fixed; only the mound inside the inner oval grows.
      const w=10+5*portions,h=3+portions;
      ctx.drawImage(full,8,3,21,7,-Math.round(w/2),-7-h,w,h);
    }
    const entries=[
      [props.bed,ctx=>ctx.drawImage(nest,-58,-45),depthAt(bedPoint,-13),'nest','bed-back'],
      [props.bed,ctx=>front(ctx,nest,-58,-45,rim),depthAt(bedPoint,13),'nest','bed-rim'],
      [props.bowl,drawDish,depthAt(bowlPoint,-5),'bowl','dish-back'],
      [props.bowl,ctx=>front(ctx,empty,-18,-16,dishRim),depthAt(bowlPoint,7),'bowl','dish-rim'],
      [p.worldPoint,ctx=>{
        drawPetShadow(ctx,p);
        drawPet(ctx,atlas,{...p,x:0,y:0});
      },depth(p.worldPoint),'pet','body']
    ];
    if(p.ball)entries.push([p.ball.worldPoint,ctx=>drawSoftBall(ctx,p.ball),depth(p.ball.worldPoint),null,'ball']);
    return entries.map(([w,paint,z,id,part])=>({depth:z,draw:ctx=>composite(ctx,w,paint,id,part,z)}));
  }
  function keeperCel(m){
    if(m.action==='pet'){
      if(m.phase==='lower'&&m.elapsed>.48)return [pat,0];
      if(m.phase==='contact'){
        const time=m.elapsed%1.35;
        return [pat,m.elapsed<.17||time>1.12?0:time<.62?1:3];
      }
      if(m.phase==='rise'&&m.elapsed<.42)return [pat,0];
    }
    if(m.phase==='rise')return [keeper,Math.max(0,(m.action==='pet'?2:3)-Math.floor(m.rise*4))];
    if(m.phase==='contact')return [keeper,2+Number(m.elapsed>1.4)];
    return [keeper,m.phase==='lower'?Math.min(2,Math.floor(m.elapsed*3.2)):0];
  }
  function drawKeeper(ctx,actor,m,pet,now){
    const [x,y]=actor.point,side=pet.point[0]>=x?-1:1,[art,k]=keeperCel(m);
    const scale=scene.calibration.visibleCharacterHeight/234;
    ctx.save();ctx.translate(x,y);ctx.scale(side,1);
    ctx.fillStyle='#37335148';ctx.beginPath();ctx.ellipse(0,-1,21,4.5,0,0,Math.PI*2);ctx.fill();
    ctx.drawImage(art,k*288,0,288,288,-144*scale,-270*scale,288*scale,288*scale);
    ctx.restore();return {left:x-82,top:y-148,size:168};
  }
  function drawContactHand(ctx,actor,m,p){
    const [art,k]=keeperCel(m);
    if(art!==pat||m.phase!=='contact')return;
    const scale=scene.calibration.visibleCharacterHeight/234;
    const side=p.point[0]>=actor.point[0]?-1:1;
    // Occlusion mask over the original whole cel. Only the near hand passes
    // in front of the crown; head, far arm and sleeve stay on their own plane.
    ctx.save();ctx.translate(...actor.point);ctx.scale(side*scale,scale);ctx.translate(-144,-270);
    const y=k===0?183:191;
    ctx.drawImage(art,288*k+55,y,41,22,55,y,41,22);ctx.restore();
  }
  return {elements,pick,drawKeeper,drawContactHand,fallingFood};
}
