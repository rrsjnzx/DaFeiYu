import {floorElevation,plateToWorld,worldToPlate,splitAtRegistrationEdges} from './whitebox.mjs';
export function inside(point, polygon) {
  const [x,y]=point; let hit=false;
  for(let i=0,j=polygon.length-1;i<polygon.length;j=i++) {
    const [a,b]=polygon[i],[c,d]=polygon[j];
    if((b>y)!==(d>y)&&x<(c-a)*(y-b)/(d-b)+a)hit=!hit;
  }
  return hit;
}
export const distance=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
const pointSegmentDistance=(p,a,b)=>{
  const dx=b[0]-a[0],dy=b[1]-a[1],t=Math.max(0,Math.min(1,((p[0]-a[0])*dx+(p[1]-a[1])*dy)/(dx*dx+dy*dy||1)));
  return distance(p,[a[0]+t*dx,a[1]+t*dy]);
};
const edges=polygon=>polygon.map((a,i)=>[a,polygon[(i+1)%polygon.length]]);
const geometry=polygon=>({polygon,edges:edges(polygon),bounds:[
  Math.min(...polygon.map(p=>p[0])),Math.min(...polygon.map(p=>p[1])),
  Math.max(...polygon.map(p=>p[0])),Math.max(...polygon.map(p=>p[1]))
]});
const nearBounds=(p,b,r)=>p[0]>=b[0]-r&&p[0]<=b[2]+r&&p[1]>=b[1]-r&&p[1]<=b[3]+r;
const boundsOverlap=(x0,y0,x1,y1,b,r)=>x1>=b[0]-r&&x0<=b[2]+r&&y1>=b[1]-r&&y0<=b[3]+r;
function segmentDistance(a,b,c,d){
  const cross=(p,q,r)=>(q[0]-p[0])*(r[1]-p[1])-(q[1]-p[1])*(r[0]-p[0]);
  if(cross(a,b,c)*cross(a,b,d)<0&&cross(c,d,a)*cross(c,d,b)<0)return 0;
  return Math.min(pointSegmentDistance(a,c,d),pointSegmentDistance(b,c,d),pointSegmentDistance(c,a,b),pointSegmentDistance(d,a,b));
}
export function createNavigation(scene) {
  const footRadius=scene.calibration.collisionRadius;
  const floors=new Map(scene.floors.map(f=>[f.id,geometry(f.worldBoundary)]));
  const obstacles=new Map(scene.floors.map(f=>[f.id,scene.obstacles.filter(o=>o.floor===f.id&&o.blocksMovement!==false).map(o=>({id:o.id,...geometry(o.worldPolygon)}))]));
  const cache=new Map(), edgeCache=new Map();
  function collision(floor, point, radius=footRadius) {
    const f=floors.get(floor);
    if(!f||!point.every(Number.isFinite))return 'unknown_floor_or_point';
    if(!inside(point,f.polygon)||f.edges.some(([a,b])=>pointSegmentDistance(point,a,b)<radius))return 'floor_edge';
    return obstacles.get(floor).find(o=>nearBounds(point,o.bounds,radius)&&
      (inside(point,o.polygon)||o.edges.some(([a,b])=>pointSegmentDistance(point,a,b)<radius)))?.id??null;
  }
  function clear(floor,a,b) {
    if(collision(floor,a)||collision(floor,b))return false;
    // Swept foot circle against complete edges, including concave corners.
    // Sampling a line every 2px can miss a tangent intersection between samples.
    const clearance=footRadius+1e-6;
    const x0=Math.min(a[0],b[0]),y0=Math.min(a[1],b[1]),x1=Math.max(a[0],b[0]),y1=Math.max(a[1],b[1]);
    const clearEdges=geometry=>geometry.edges.every(([c,d])=>segmentDistance(a,b,c,d)>=clearance);
    // AABB is only a broad-phase rejection. Close geometry keeps the exact
    // swept-circle test and its original margin, including concave corners.
    return clearEdges(floors.get(floor))&&obstacles.get(floor).every(o=>
      !boundsOverlap(x0,y0,x1,y1,o.bounds,clearance)||clearEdges(o));
  }
  function grid(floor,gridStep) {
    const key=`${floor}:${gridStep}`;
    if(cache.has(key))return cache.get(key);
    const nodes=new Map();
    const boundary=floors.get(floor).polygon;
    const minX=Math.floor(Math.min(...boundary.map(p=>p[0]))/gridStep),maxX=Math.ceil(Math.max(...boundary.map(p=>p[0]))/gridStep);
    const minY=Math.floor(Math.min(...boundary.map(p=>p[1]))/gridStep),maxY=Math.ceil(Math.max(...boundary.map(p=>p[1]))/gridStep);
    for(let y=minY;y<=maxY;y++)for(let x=minX;x<=maxX;x++) {
      const p=[x*gridStep,y*gridStep];
      if(!collision(floor,p))nodes.set(`${x},${y}`,{key:`${x},${y}`,x,y,p});
    }
    cache.set(key,nodes);return nodes;
  }
  function onFloor(floor,start,end) {
    const blocked=collision(floor,end);if(blocked)throw Error(`blocked:${blocked}`);
    if(collision(floor,start))throw Error('invalid_start');
    if(clear(floor,start,end))return [start,end];
    for(const spacing of [.19,.095]){
      const path=searchGrid(floor,start,end,spacing);
      if(path)return path;
    }
    throw Error('unreachable');
  }
  function searchGrid(floor,start,end,spacing) {
    const nodes=grid(floor,spacing);
    const nearby=p=>[...nodes.values()].filter(n=>distance(n.p,p)<spacing*3&&clear(floor,p,n.p)).sort((a,b)=>distance(a.p,p)-distance(b.p,p));
    const starts=nearby(start),ends=new Set(nearby(end).map(n=>n.key));
    if(!starts.length||!ends.size)return null;
    const cost=new Map(),previous=new Map(),open=[];
    const push=(node,g)=>{cost.set(node.key,g);open.push({node,g,f:g+distance(node.p,end)});};
    for(const n of starts)push(n,distance(start,n.p));
    let goal;
    while(open.length) {
      let best=0;for(let i=1;i<open.length;i++)if(open[i].f<open[best].f)best=i;
      const current=open.splice(best,1)[0],n=current.node;
      if(current.g!==cost.get(n.key))continue;
      if(ends.has(n.key)){goal=n;break;}
      for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++) {
        if(!dx&&!dy)continue;
        const next=nodes.get(`${n.x+dx},${n.y+dy}`);if(!next)continue;
        const edgeKey=`${floor}:${spacing}:${[n.key,next.key].sort().join(':')}`;
        if(!edgeCache.has(edgeKey))edgeCache.set(edgeKey,clear(floor,n.p,next.p));
        if(!edgeCache.get(edgeKey))continue;
        const g=current.g+distance(n.p,next.p);
        if(g>=(cost.get(next.key)??Infinity))continue;
        previous.set(next.key,n.key);push(next,g);
      }
    }
    if(!goal)return null;
    const raw=[end,goal.p];let key=goal.key;
    while(previous.has(key)){key=previous.get(key);raw.push(nodes.get(key).p);}
    raw.push(start);raw.reverse();
    const path=[raw[0]];let i=0;
    while(i<raw.length-1){let j=raw.length-1;while(j>i+1&&!clear(floor,raw[i],raw[j]))j--;path.push(raw[j]);i=j;}
    return path;
  }
  const xz=p=>[p[0],p[2]];
  const asWorld=p=>p.world??plateToWorld(p.point,p.floor);
  function plan(from,to) {
    if(!floors.has(to.floor))throw Error('unknown_floor');
    const target=asWorld(to);
    if(!target||target.length!==3||!target.every(Number.isFinite)||Math.abs(target[1]-floorElevation(to.floor))>1e-5)throw Error('invalid_surface_point');
    const blocked=collision(to.floor,xz(target));
    if(blocked)throw Error('blocked:'+blocked);
    const transitions=[],names=scene.floors.map(f=>f.id);
    const step=Math.sign(names.indexOf(to.floor)-names.indexOf(from.floor));
    for(let n=names.indexOf(from.floor);n!==names.indexOf(to.floor);n+=step){
      const p=scene.portals.find(p=>p.from.floor===names[Math.min(n,n+step)]&&p.to.floor===names[Math.max(n,n+step)]);
      if(!p)throw Error('unreachable_floor');
      transitions.push({p,reverse:step<0});
    }
    let position=from;
    const segments=[];
    function walk(end){
      const floor=position.floor;
      const points=onFloor(floor,xz(asWorld(position)),xz(asWorld(end)));
      const projected=points.slice(1).flatMap((b,i)=>splitAtRegistrationEdges(floor,points[i],b).slice(0,-1));
      const worldPath=[...projected,points.at(-1)].map(([x,z])=>[x,floorElevation(floor),z]);
      if(distance(points[0],points.at(-1))>1e-6)segments.push({kind:'walk',floor,worldPath,path:worldPath.map(p=>worldToPlate(p,floor))});
    }
    for(const {p,reverse} of transitions){
      const entry=reverse?p.to:p.from,exit=reverse?p.from:p.to;
      walk(entry);
      segments.push({kind:p.kind,floor:entry.floor,toFloor:exit.floor,portalId:p.id,
        path:reverse?[...p.path].reverse():p.path,worldPath:reverse?[...p.worldPath].reverse():p.worldPath});
      position=exit;
    }
    walk(to);
    return segments;
  }
  function plateCollision(floor,point){
    const w=plateToWorld(point,floor);
    return !w?'outside_registration':collision(floor,xz(w));
  }
  return {plan,collision:plateCollision,worldCollision:collision,worldClear:clear};
}
