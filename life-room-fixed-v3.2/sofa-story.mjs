// The story clock is owned by sofa-reading. Poses follow a returned ball, a
// noticed invitation and the saved page even when a visit is restored mid-cue.
import {turnFrame} from './facing.mjs';

const size=288,columns=5;
const clamp=n=>Math.max(0,Math.min(1,n));
const ease=n=>{n=clamp(n);return n*n*(3-2*n);};
const mix=(a,b,t)=>a+(b-a)*t;
const floorMark=[764.3300876594865,812.2466542682511];
const bookRest=[726,744];
export const sofaBallTiming={pick:.80,release:.48,rollEnd:1.40};
export function sofaBallContact(footPoint=floorMark,side=-1){
  return [footPoint[0]+side*30,footPoint[1]];
}
function rect(cel){
  return {sx:cel%columns*size,sy:Math.floor(cel/columns)*size,sw:size,sh:size};
}
function polygon(ctx,color,points){
  ctx.fillStyle=color;ctx.beginPath();ctx.moveTo(...points[0]);
  for(const p of points.slice(1))ctx.lineTo(...p);
  ctx.closePath();ctx.fill();
}
// Front cover of the little navy book, tipped towards the cushion. Cover
// boards overhang the warm paper block; the blue ribbon stays in the fold.
function closedBook(ctx,x,y,flat,page){
  ctx.save();ctx.translate(x,y);
  ctx.transform(1,mix(.006,-.20,flat),mix(.03,.50,flat),mix(1,.50,flat),0,0);
  polygon(ctx,'#22283e',[[-9,-6],[8,-6],[10,-4],[10,7],[-9,7],[-10,5]]);
  polygon(ctx,'#e1c898',[[-8,-4],[8,-4],[9,-3],[9,5],[-8,5]]);
  ctx.fillStyle='#a48e70';ctx.fillRect(-7,4,15,.8);
  polygon(ctx,'#333650',[[-10,-7],[8,-7],[9,-5],[9,3],[-9,4],[-10,3]]);
  polygon(ctx,'#4d526f',[[-9,-6],[7,-6],[8,-5],[-8,-4],[-8,3],[-9,3]]);
  polygon(ctx,'#dbb16b',[[-4,-2],[-2,-3],[0,-2],[2,-2],[4,-3],[3,-1],[2,0],[0,1],[-2,1],[-4,0],[-5,-1],[-6,-2]]);
  ctx.fillStyle='#ffdd90';ctx.fillRect(-2,-2,1,1);
  const ribbon=-5+(Math.max(1,page||1)-1)%4;
  polygon(ctx,'#76a4b7',[[ribbon,4],[ribbon+2,4],[ribbon+2,8],[ribbon+1,7],[ribbon,8]]);
  ctx.restore();
}
function ribbon(ctx,point,page,amount){
  if(amount<=0)return;
  ctx.save();ctx.translate(...point);ctx.globalAlpha*=amount;
  const offset=(Math.max(1,page||1)-1)%4;
  polygon(ctx,'#5287a1',[[7+offset,-1],[8.5+offset,-1],[9+offset,3],[8+offset,2.5],[7.5+offset,3.5]]);
  ctx.restore();
}
function setAside(t){
  if(t<.08)return {cel:0};
  const u=ease((t-.08)/.81);
  const cel=u<.24?null:5+Math.min(4,Math.floor((u-.24)/.76*5));
  return {cel,place:[mix(760,bookRest[0],u),mix(735,bookRest[1],u)-1.1*Math.sin(Math.PI*u)],flat:u};
}
function bookPose(story){
  const t=Math.max(0,story.elapsed),phase=story.phase,petSide=Math.sign((story.petPoint?.[0]??800)-754)||1;
  const scan=Math.sin(t*1.17-.7);
  const reading={cel:1,gaze:[1.8*scan,2.6],lean:0};
  const attention={cel:1,gaze:[3.7*petSide,4.1],lean:petSide};
  switch(phase){
    case 'read': return reading;
    case 'turn-page':
      return {...reading,cel:t<.1||t>.70?1:t<.23||t>.54?2:3,gaze:[1.6*Math.cos(t*4),3.3]};
    case 'look':{
      const u=ease(t/.55);return {...attention,gaze:[mix(0,attention.gaze[0],u),mix(2.7,4.1,u)],lean:u*petSide};
    }
    case 'pin-page':
      return {...attention,cel:t<.12?1:t<.26?2:4,ribbon:ease((t-.22)/.22)};
    case 'close-book':{
      return {...reading,cel:t<.2?4:t<.41?2:0,ribbon:1,lean:(1-ease(t/.65))*petSide};
    }
    case 'stow-book':
      return {...reading,...setAside(t/.85),gaze:[-2.8,3.2]};
    case 'reopen-book':{
      if(story.fromPin||story.fromPhase==='pin-page'){
        return {...reading,cel:t<.18?4:1,lean:(1-ease(t/.44))*petSide};
      }
      if(t<.61)return {...reading,...setAside(1-t/.61),gaze:[-2.8,3.2]};
      return {...reading,cel:t<.76?0:t<.91?2:1};
    }
    default: return null;
  }
}
export async function createSofaStory({surface,walk,turn,scale,rig,walkRow,restTexture}){
  const atlas=new Image();atlas.src=new URL('./assets/interactions/sofa-story.png',import.meta.url).href;
  await atlas.decode();surface.preload([atlas]);
  function drawSeated(ctx,story,now,expression,dest,idleMotion){
    const pose=bookPose(story);
    if(!pose)return false;
    const leaning=pose.lean||0,stowing=pose.cel>=5&&pose.cel<=9;
    const breath=(1-Math.cos(now*1.70))*.4;
    const motion={...idleMotion,lift:(idleMotion?.lift??breath)-Math.abs(leaning)*5.8,
      sway:(idleMotion?.sway??0)+leaning*6.5};
    const original=pose.cel==null;
    const texture=original?restTexture:atlas,src=original?{sx:0,sy:5*size,sw:size,sh:size}:rect(pose.cel);
    surface.draw(ctx,texture,{...src,...dest},{rig:{...rig,headFollow:1,seatExpression:{...expression(stowing?6:5),gaze:pose.gaze}},motion});
    if(pose.place){
      closedBook(ctx,...pose.place,pose.flat,story.page);
      // The near palm passes just in front of the top corner until release.
      if(stowing&&pose.flat<.96){
        const slide=[16,12,8,4,0][pose.cel-5];
        const handX=100+slide,x=dest.dx+(handX-6)*scale,y=dest.dy+186*scale;
        ctx.save();ctx.beginPath();ctx.ellipse(x+3*scale,y+3*scale,7*scale,4*scale,0,0,Math.PI*2);ctx.clip();
        ctx.drawImage(atlas,src.sx,src.sy,size,size,dest.dx,dest.dy,dest.dw,dest.dh);ctx.restore();
      }
    }else if(pose.ribbon)ribbon(ctx,[755,742],story.page,pose.ribbon);
    return true;
  }
  function drawStowedBook(ctx,page){closedBook(ctx,...bookRest,1,page);}
  function drawBallAction(ctx,actor,story){
    const [x,y]=actor.point,t=Math.max(0,story.elapsed),side=story.side===1?1:-1;
    let cel=-1;
    if(story.phase==='pick-ball')cel=t<.07?-1:t<.18?10:t<.36?11:t<.57?12:14;
    if(story.phase==='roll-ball'){
      cel=t<.16?14:t<.32?15:t<.48?16:t<.62?17:t<.76?18:t<.86?17:t<1.02?12:t<1.18?11:t<1.32?10:-1;
    }
    ctx.save();ctx.fillStyle='#34324c35';ctx.beginPath();ctx.ellipse(x,y-1,cel>=12?23:18,4,0,0,Math.PI*2);ctx.fill();
    if(cel<0){
      const row=side<0?0:walkRow;
      const pivot=story.phase==='wait-ball'&&!story.throws?turnFrame(walkRow,row,t/.14):{sheet:'walk',column:0,row};
      surface.draw(ctx,pivot.sheet==='turn'?turn:walk,{sx:pivot.column*size,sy:pivot.row*size,sw:size,sh:size,
        dx:x-144*scale,dy:y-270*scale,dw:size*scale,dh:size*scale});
    }else{
      const src=rect(cel);
      ctx.translate(x,y);ctx.scale(-side,1);ctx.imageSmoothingEnabled=false;
      ctx.drawImage(atlas,src.sx,src.sy,size,size,-144*scale,-270*scale,size*scale,size*scale);
    }
    ctx.restore();
    return {left:x-88,top:y-156,size:177,hand:cel>=14?[
      x+side*([56,60,67,76,81][cel-14])*scale,y-(cel<17?20:24)*scale]:null};
  }
  return {drawSeated,drawStowedBook,drawBallAction};
}
