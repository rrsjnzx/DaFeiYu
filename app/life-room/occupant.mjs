import {furnishings, isInterior, presentFurniture} from '../../build/character/room.js';

// Outlines are in the source painting's pixels. Sampling the original art leaves
// its highlights, perspective and pixel edges intact when an occupant passes behind.
const chairBack = new Path2D('M442 359 L442 318 Q442 296 465 296 L542 296 Q563 296 565 316 L565 358 Q565 377 544 378 L517 378 L517 415 Q517 423 508 423 L499 423 Q491 422 491 415 L491 378 L466 378 Q444 377 442 359 Z');
const chair = new Path2D(chairBack);
chair.addPath(new Path2D('M446 379 Q460 375 480 377 L541 377 Q573 377 573 391 L572 405 Q570 414 551 416 L521 417 L517 431 L508 434 L508 447 Q536 449 559 460 Q569 464 568 474 L572 475 Q579 483 573 489 Q564 494 559 487 L559 471 Q534 460 509 459 L509 479 Q518 482 512 494 Q505 501 498 496 Q494 489 499 480 L499 459 Q465 462 446 472 L446 480 Q453 490 441 492 Q431 491 432 481 Q432 477 439 474 L440 469 Q443 457 474 452 L499 447 L499 435 L486 431 L486 419 L449 416 Q434 415 434 405 L435 389 Q435 382 446 379 Z'));
const libraryArm = new Path2D('M123 342 Q123 325 140 321 Q154 317 165 323 L182 331 Q194 335 194 349 L192 398 L190 412 L175 419 L126 401 Z');
const duvet = new Path2D('M8 102 L59 74 Q73 62 94 66 Q136 75 166 91 Q180 99 188 123 L192 150 L215 137 L215 184 L101 210 L3 163 Z');
const sofaArm = new Path2D('M2 115 Q3 103 14 101 L24 103 L28 113 Q39 104 52 111 L68 123 L77 132 L76 179 L56 187 L14 166 Q2 162 2 151 Z');
const computerBack = new Path2D('M110 156 L112 141 Q113 134 122 132 L148 126 Q155 125 153 133 L149 156 Q148 163 141 166 L118 172 L111 168 Z');

const deskSize=146, seatSize=152;
// The market has a standing-height desk in its painting. Its chair is the same
// blue swivel chair as the office, set against that desk at its own floor height.
const marketChair={x:0,y:9};
const bodyFrame=(activity,dir,side,step)=>{
  if(activity==='sleeping')return ['poses',2,0];
  if(activity==='sitting'||activity==='resting')return ['poses',0,0];
  if(activity==='reading'||activity==='finished-reading')return ['poses',1,0];
  if(activity==='computer'||activity==='market'||activity==='at-desk')return ['character',0,3];
  if(activity==='painting'||activity==='finished-painting')return ['poses',1,1];
  return [side===null?'character':'side',step,side??dir];
};

function drawFragment(ctx,image,outline,x,y,w,h){
  if(!image.complete||!image.naturalWidth)return;
  ctx.save();
  ctx.translate(x,y);
  ctx.scale(w/image.naturalWidth,h/image.naturalHeight);
  ctx.clip(outline);
  ctx.drawImage(image,0,0);
  ctx.restore();
}

// Supports are surface points, independent from walkable foot points in room.ts.
// (u,v) is a fraction of the furniture image, so arranging it moves every contact.
function occupiedPlace(p,room){
  if(p.moving||p.activity==='idle'||p.activity==='checking')return null;
  if(p.floor==='library')return {x:185,y:329,size:seatSize,front:'library'};
  if(p.floor==='office'||p.floor==='market'){
    const dy=p.floor==='market'?marketChair.y:0;
    return {x:420,y:315+dy,size:seatSize,front:p.floor};
  }
  const id=room.target;
  if(!Object.hasOwn(furnishings,id))return null;
  const q=presentFurniture(room.layout,id),{w,h}=furnishings[id];
  const place=(u,v,front)=>({x:q.x+(u-.5)*w,y:q.y+(v-1)*h,size:72,front});
  if(p.activity==='sitting'){
    const s=place(.57,.62,'sofa');s.y+=13;return s; // feet below the seat
  }
  if(p.activity==='sleeping'){
    // This frame's cheek is (25,70) in the 96px cell, facing left in the atlas.
    // Turn toward the pillows, with her body along the bed's long diagonal.
    const s=place(.77,.28,'bed'),angle=-.36,k=s.size/96;
    const dx=(48-25)*k,dy=(70-90)*k;
    s.x-=dx*Math.cos(angle)-dy*Math.sin(angle);s.y-=dx*Math.sin(angle)+dy*Math.cos(angle);
    return {...s,angle,flip:true};
  }
  if(p.activity==='resting'){const s=place(.70,.59);s.y+=14;return s;}
  if(p.activity==='computer'){const s=place(.73,.78,'computer');s.y+=10;return s;}
  return null;
}

export function createOccupant(ctx,images,markHit){
  let dir=0,side=null,last=null,leaving=null;
  const annexFragment=(image,mask,x=0,y=0)=>drawFragment(ctx,images[image],mask,x,y,830,554);
  function foreground(front,layout){
    if(front==='office'||front==='market'){
      annexFragment('office',chairBack,0,front==='market'?marketChair.y:0);return;
    }
    if(front==='library'){annexFragment('library',libraryArm);return;}
    const outline={bed:duvet,sofa:sofaArm,computer:computerBack}[front];
    if(!outline)return;
    const q=presentFurniture(layout,front),{w,h}=furnishings[front];
    drawFragment(ctx,images[front],outline,q.x-w/2,q.y-h,w,h);
  }
  function draw(p,room){
    if(p.floor==='market')annexFragment('office',chair,marketChair.x,marketChair.y);
    const time=performance.now(),inside=isInterior(p.floor),support=occupiedPlace(p,room);
    if(p.moving&&Math.abs(p.dx)+Math.abs(p.dy)>.05){
      side=inside&&Math.abs(p.dx)>Math.abs(p.dy)*1.8?(p.dx<0?0:1):null;
      dir=p.dy>=0?(p.dx>0?1:0):(p.dx>0?3:2);
    }
    if(last?.id!==room.id){
      // A new route starts at its walkable approach. Dismount from the chair
      // first, even if the user changes their mind halfway through sitting down.
      leaving=last?.seated&&last.floor===p.floor?{...last,since:time}:null;
    }
    const near=support??leaving,elapsed=p.elapsed-room.route.at(-1).ms;
    let blend=support?Math.min(1,Math.max(0,elapsed/690)):leaving?1-Math.min(1,(time-leaving.since)/530):0;
    blend=blend*blend*(3-2*blend);
    const x=near?p.x+(near.x-p.x)*blend:p.x,y=near?p.y+(near.y-p.y)*blend:p.y;
    const size=inside?(near?deskSize+(near.size-deskSize)*blend:deskSize):72;
    const seated=blend>.53,act=seated?(support?p.activity:leaving.activity):support||leaving?'walking':p.activity;
    const walking=p.moving||act==='walking';
    const step=walking?[1,0,3,2][Math.floor((p.elapsed||time)/155)%4]:0;
    const [sheet,col,row]=bodyFrame(act,dir,side,step),im=images[sheet];
    if(!im.complete||!im.naturalWidth)return;
    const breath=walking?0:Math.sin(time/750)*.45;
    if(!seated){
      // A short contact shadow grounds feet and fades as they leave the floor.
      ctx.save();ctx.fillStyle='rgba(44,31,42,'+(.22*(1-blend))+')';
      ctx.beginPath();ctx.ellipse(x,y,size*.14,size*.034,0,0,Math.PI*2);ctx.fill();ctx.restore();
    }
    ctx.save();ctx.translate(Math.round(x),Math.round(y+breath));
    if(seated&&near.angle)ctx.rotate(near.angle);
    const k=size/96;ctx.scale(seated&&near.flip?-k:k,k);
    // The seated, rear-facing body folds below the desktop. Only its upper
    // body can be seen between the desk and the chair back (including on exit).
    const frameHeight=seated&&['computer','market','at-desk'].includes(act)?70:96;
    ctx.drawImage(im,col*96,row*96,96,frameHeight,-48,-90,96,frameHeight);ctx.restore();
    if(inside){
      if(p.floor==='library'&&y<367)foreground('library',room.layout);
      if(p.floor==='office'&&y<407||p.floor==='market'&&y<416)foreground(p.floor,room.layout);
    }else if(near?.front&&seated)foreground(near.front,room.layout);
    markHit('talk',x,y,size*.63,size*.82);
    last={id:room.id,floor:p.floor,x,y,size,seated,activity:act,front:near?.front,angle:near?.angle,flip:near?.flip};
    if(!support&&blend===0)leaving=null;
  }
  return draw;
}
