import {createPetExpression} from './pet-expression.mjs';

// Each cel is a registered whole animal; (52,67) is its ground point.
const width=104,height=76,frames=20;
const loops={idle:[0,3],move:[1,.95],alert:[2,.78],nuzzle:[3,1.2],eat:[4,.76],
  sleep:[5,3.5],weak:[6,2.6],faint:[7,3.8]};
const bridges={eat:9,sleep:10,weak:11,faint:12};
const lastDraw=new WeakMap();
const asset=name=>new URL('./assets/interactions/'+name,import.meta.url);
async function loadImage(name){
  const image=new Image();
  image.src=asset(name).href;
  await image.decode();
  return image;
}
export async function loadPetArt(){
  const [body,features,map]=await Promise.all([
    loadImage('whale-pup.png'),loadImage('whale-pup-face.png'),
    fetch(asset('whale-pup-face.json')).then(r=>r.json())
  ]);
  const variants=new Map(map.variants.map((name,index)=>[name,index]));
  const makeCanvas=(w,h)=>{
    const canvas=document.createElement('canvas');
    canvas.width=w;
    canvas.height=h;
    return canvas;
  };
  const w=width*map.density,h=height*map.density;
  const painted=makeCanvas(w,h),native=makeCanvas(width,height);
  const paint=painted.getContext('2d'),sample=native.getContext('2d');
  paint.imageSmoothingEnabled=false;
  sample.imageSmoothingEnabled=true;
  sample.imageSmoothingQuality='low';
  let lastIndex=-1,lastEye,lastMouth;
  function frame(row,col,face){
    const index=row*frames+col,offset=index*variants.size;
    const eye=face.eye&&map.tiles[offset+variants.get(face.eye)];
    const mouth=face.mouth&&map.tiles[offset+variants.get(face.mouth)];
    if(index===lastIndex&&eye===lastEye&&mouth===lastMouth)return native;
    paint.clearRect(0,0,w,h);
    paint.drawImage(body,col*w,row*h,w,h,0,0,w,h);
    // Tile origins belong to the original painting. Composite before sampling
    // so an eyelid replaces the eye and its highlight on the same pixel grid.
    for(const tile of [eye,mouth]){
      if(!tile)continue;
      const [sx,sy,tw,th,dx,dy]=tile;
      paint.drawImage(features,sx,sy,tw,th,dx,dy,tw,th);
    }
    sample.clearRect(0,0,width,height);
    sample.drawImage(painted,0,0,width,height);
    lastIndex=index;lastEye=eye;lastMouth=mouth;
    return native;
  }
  return {frame};
}
const clamp=t=>Math.max(0,Math.min(1,t));
// Signed poses share their neutral frame: positive leans the nose towards
// the dish, negative lifts it to listen. Leave a quiet interval between visits
// to the rim; feeding uses its own continuous jaw-and-head motion.
const sniffKeys=[[0,0],[.8,.95],[1.12,.95],[1.47,.76],[1.95,1],[2.18,1],[3.1,0],[3.52,-.72],[4.25,-.72],[5.05,0]];
function emptyDishFrame(seconds){
  const t=seconds%11.6;
  for(let i=1;i<sniffKeys.length;i++){
    const [end,b]=sniffKeys[i], [start,a]=sniffKeys[i-1];
    if(t>end)continue;
    const u=(t-start)/(end-start),weight=a+(b-a)*u*u*(3-2*u);
    return {row:weight<0?15:9,col:Math.round(Math.abs(weight)*(frames-1))};
  }
  return {row:0,col:Math.floor(((t-5.05)/3%1)*frames)};
}
function drawFrame(ctx,atlas,x,y,direction,row,col,face){
  ctx.save();
  ctx.imageSmoothingEnabled=false;
  ctx.translate(Math.round(x),Math.round(y));
  if(direction==='right')ctx.scale(-1,1);
  ctx.drawImage(atlas.frame(row,col,face),-52,-67);
  ctx.restore();
}
function transitionRows(previous,next,lastFrame){
  if(previous==='recover'||next==='recover')return [];
  const end=frames-1;
  if(previous==='weak'&&next==='faint')return [[12,0,end]];
  const rows=[];
  // A sniff or a request can be interrupted at any head height, including
  // when food arrives during a dip. Continue from the cel already on screen.
  if(lastFrame&&(lastFrame.row===9||lastFrame.row===15)){
    const {row,col}=lastFrame;
    if(row===9&&next==='eat')return col===end?[]:[[row,col,end]];
    if(col>0)rows.push([row,col,0]);
  }else if(previous==='faint')rows.push([12,end,0],[11,end,0]);
  else if(previous in bridges)rows.push([bridges[previous],end,0]);
  if(next==='faint')rows.push([11,0,end],[12,0,end]);
  else if(next in bridges)rows.push([bridges[next],0,end]);
  return rows;
}
export function drawPet(ctx,atlas,{x,y,facing='left',pose='idle',phase,seconds=0,progress,play,purpose}){
  if(!atlas)return;
  if(pose==='greet')pose='alert';
  if(!(pose in loops)&&pose!=='recover'&&pose!=='sniff-bowl'&&pose!=='beg-food')pose='idle';
  const now=performance.now()/1000;
  let state=lastDraw.get(ctx);
  if(!state||state.atlas!==atlas){
    state={atlas,pose,facing,changed:now,turn:null,rows:[],expression:createPetExpression(now)};lastDraw.set(ctx,state);
  }
  if(state.pose!==pose){
    state.rows=transitionRows(state.pose,pose,state.lastFrame);
    state.changed=now;
    state.pose=pose;
  }
  if(state.facing!==facing){
    if(['idle','move','alert','nuzzle'].includes(pose)){
      state.turn={from:state.facing,at:now};
    }
    state.facing=facing;
  }
  let row,col,direction=facing;
  const age=now-state.changed,turn=state.turn;
  let travel=0;
  for(const [bridge,from,to] of state.rows){
    const duration=(bridge===9?.7:.30)*Math.abs(to-from)/(frames-1);
    if(age<travel+duration){
      row=bridge;col=Math.round(from+(to-from)*(age-travel)/duration);
      break;
    }
    travel+=duration;
  }
  seconds=Math.max(0,seconds-travel);
  if(row===undefined){
    if(turn&&now-turn.at<.32&&['idle','move','alert','nuzzle'].includes(pose)){
      const p=clamp((now-turn.at)/.32);
      row=13;col=Math.round((p<.5?2*p:2-2*p)*(frames-1));
      // Both directions share one camera-facing painting. Keep its eyes
      // and window reflections on the same side throughout that exposure.
      direction=col>=frames/2?'left':p<.5?turn.from:facing;
    }else if(pose==='beg-food'){
      const t=seconds%6.6,lead=clamp(t/.64)*clamp((2.5-t)/.78);
      const second=.75*clamp((t-3.1)/.54)*clamp((5.3-t)/.8);
      const lift=Math.max(lead,second);
      row=15;col=Math.round((lift*lift*(3-2*lift))*(frames-1));
    }else if(pose==='sniff-bowl'){
      ({row,col}=emptyDishFrame(seconds));
    }else if(pose==='recover'){
      row=8;col=Math.round(clamp(progress??seconds/1.8)*(frames-1));
    }else if(pose==='alert'&&(play?.phase==='invite'||play?.phase==='approach'&&play.rub>=1.9)){
      row=15;col=Math.round(clamp(seconds/.52)*(frames-1));
    }else{
      const [strip,period]=loops[pose],p=pose==='move'&&Number.isFinite(phase)?phase:seconds/period;
      row=strip;col=Math.floor((p-Math.floor(p))*frames);
    }
  }
  const face=state.expression(now,{pose,seconds,play,purpose});
  state.lastFrame={row,col};
  drawFrame(ctx,atlas,x,y,direction,row,col,face);
}
