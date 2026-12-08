import {SCENE} from './scene-data.mjs';

const portal=SCENE.portals.find(p=>p.id==='attic-ladder');
const lengths=portal.path.slice(1).map((p,i)=>Math.hypot(p[0]-portal.path[i][0],p[1]-portal.path[i][1]));
const total=lengths.reduce((sum,n)=>sum+n,0);
const clamp=n=>Math.max(0,Math.min(1,n));

// Phase belongs to the original ladder, not to a possibly shortened resume
// route. The zero-length chart transfer deliberately adds no visual travel.
export function ladderPosition(point,descending=false){
 let nearest=null,offset=0;
 for(let i=0;i<lengths.length;i++){
  const length=lengths[i];if(length===0)continue;
  const a=portal.path[i],b=portal.path[i+1],dx=b[0]-a[0],dy=b[1]-a[1];
  const t=clamp(((point[0]-a[0])*dx+(point[1]-a[1])*dy)/(length*length));
  const distance=Math.hypot(point[0]-a[0]-dx*t,point[1]-a[1]-dy*t);
  if(!nearest||distance<nearest.distance)nearest={distance,arc:offset+t*length};
  offset+=length;
 }
 const upProgress=(nearest?.arc??0)/total;
 return {progress:descending?1-upProgress:upProgress,upProgress,
  shaftDistance:Math.max(0,Math.min(186,portal.path[0][1]-point[1])),
  horizontalDistance:Math.hypot(point[0]-portal.transfer.plate[0],point[1]-portal.transfer.plate[1])};
}

export function ladderTravel(point,target,worldRemaining,dt){
 const pixels=Math.hypot(target[0]-point[0],target[1]-point[1]);
 if(pixels<1e-7)return worldRemaining;
 const vertical=Math.abs(target[0]-point[0])<.01;
 const phase=ladderPosition(point),distance=phase.shaftDistance;
 // Both surveyed shaft pieces use the same pixels-per-second speed. Their
 // world-to-image ratios differ; using world speed caused an upper-half rush.
 const cadence=1-.06*Math.cos(distance/36*Math.PI*2);
 const ramp=vertical?Math.min(1,.4+distance/18,.4+(186-distance)/18):Math.min(1,.45+phase.horizontalDistance/24);
 const speed=(vertical?38:54)*ramp*(vertical?cadence:1);
 return Math.min(worldRemaining,dt*speed*worldRemaining/pixels);
}
