import {INTERIOR_LAYOUT} from './interior-layout.mjs';

const {projection}=INTERIOR_LAYOUT.basis;
const [horizontal,vertical]=INTERIOR_LAYOUT.depthAxis;
const clamp=(n,min,max)=>Math.min(max,Math.max(min,n));

// Register the visible furniture surfaces once. Holes between stool legs must
// expose the room; partial desk annotations keep the unannotated original depth.
export function registerFurniture(depth,owners,parts,coverage,room,geometry){
  const completeOwners=new Set(Object.values(geometry.seats).filter(g=>g.complete).map(g=>g.owner));
  const deskBounds=room.ownerIds.map(id=>geometry.partialTables.includes(id)?room.blockers[id]:null);
  const components=new Uint8Array(depth.length/4);
  for(let k=0;k<depth.length;k+=4){
    components[k/4]=owners[k]<<4;
    if(parts[k]){
      depth[k]=parts[k+1];depth[k+1]=parts[k+2];depth[k+2]=coverage[k];
      components[k/4]=parts[k];
    }else if(completeOwners.has(owners[k])){
      depth[k+2]=0;
    }
    const desk=deskBounds[owners[k]-1];
    if(desk&&depth[k+2]){
      // For this ray x-z is fixed. Even the nearest desk bevel must lie
      // inside its footprint in BOTH axes, otherwise its painted highlight
      // can cut right through a sitter who is entirely in front of the desk.
      const pixel=k/4,width=INTERIOR_LAYOUT.basis.width;
      const difference=(pixel%width+.5-projection.origin[0])/projection.x[0];
      const nearest=Math.min(2*desk[2]-difference,2*desk[3]+difference);
      const y=(projection.origin[1]+projection.x[1]*nearest-Math.floor(pixel/width)-.5)/-projection.y[1];
      const limit=Math.max(0,Math.round(4096*(horizontal*nearest+vertical*Math.max(0,y))));
      const bounded=Math.min(limit,depth[k]*256+depth[k+1]);
      depth[k]=bounded>>8;depth[k+1]=bounded&255;
    }
  }
  return components;
}

// In this camera u = origin + 97*(x-z). With the lateral position of a leg
// known, u fixes its other ground-plane coordinate. This places the two legs
// on distinct depth planes even where their projections overlap the same rim.
export function seatedDepthAt(pose,seat,geometry,labels,localY,baseDepth,footY,sceneY){
  const {weight,hip,row,view,scale,dest,lookFrame}=pose;
  const lift=1/(-projection.y[1]);
  const standHeight=Math.max(0,(footY-sceneY)*lift);
  const neutral=baseDepth+standHeight*vertical;
  const alongZ=seat.face===0||seat.face===3;
  const sign=alongZ?1:-1;
  const unit=projection.x[0],angleY=projection.x[1];
  const data=lookFrame?labels.glance:labels.leg;
  const sy=Math.floor((localY-dest[1])/scale);
  const texX=288*(lookFrame?lookFrame-1:view),texY=lookFrame?0:(row-1)*288;
  const forward=geometry.forwardWorld,center=geometry.hipWorld,edge=geometry.frontCenterWorld;
  const facingAway=seat.face>=2;
  const lip=(edge[0]-center[0])*forward[0]+(edge[2]-center[2])*forward[2];
  const frontEntry=(seat.approach[0]-center[0])*forward[0]+(seat.approach[1]-center[2])*forward[2]>0;
  return (localX,component)=>{
    const furniture=component&15,own=(component>>4)===geometry.owner;
    // Approaching an open bench from its front keeps the knees and shins on
    // the room side of the apron throughout lowering and rising, including
    // the frames in which the pelvis is not yet bearing weight.
    if(!facingAway&&frontEntry&&own&&
      (furniture<=2||furniture===5||furniture===6))return Infinity;
    if(!weight||!row)return neutral;
    const widthOnGround=sign*(localX-hip[0])/unit;
    const sx=Math.floor((localX-dest[0])/scale);
    const part=sy>=0&&sy<288&&sx>=0&&sx<288?data.bytes[(sy+texY)*data.width+sx+texX]:0;
    let delta=.055;
    if(part>=1&&part<=4){
      const lane=part<=2?.12:-.12;
      delta=2*lane-widthOnGround+.035;
      if(part===2||part===4){
        // A hanging shin clears the front of its own cushion. Solving for depth
        // along this camera ray preserves the authored shoe position on screen.
        const limit=widthOnGround+(facingAway?-2:2)*(lip-.045);
        delta=facingAway?Math.min(limit,delta):Math.max(limit,delta);
      }
    }else if(part===5){
      delta=clamp(-widthOnGround,-.32,.38);
    }
    // Displacing the ground point changes both camera depth and the physical
    // height at the same image pixel. The furniture plates use these same axes.
    delta*=weight;
    if(own&&weight>.001){
      if(!facingAway&&weight>.92&&(furniture===0||furniture===3))return Infinity;
      // Cloth and thighs rest on the cushion. Impenetrability along the
      // viewing ray keeps a lip from drawing a stripe through a knee or skirt.
      if((furniture===1||furniture===2)&&part!==2&&part!==4)return Infinity;
    }
    const height=Math.max(0,(footY+angleY*delta-sceneY)*lift);
    return baseDepth+horizontal*delta+vertical*height+.006;
  };
}
