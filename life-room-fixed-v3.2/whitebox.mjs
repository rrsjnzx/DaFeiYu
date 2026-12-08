import source from './assets/whitebox.json' with {type:'json'};
import {circularRing} from './radial-shape.mjs';

const signed=(a,b,c)=>(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);
const floorName=elevation=>elevation>=8?'attic':elevation>=4?'upper':'ground';
const meshes=new Map();
for(const [id,{controls,triangles}] of Object.entries(source.floors)){
  const faces=triangles.map(indices=>{
    const face={};
    for(const side of ['world','plate']){
      const p=indices.map(i=>controls[i][side]);
      face[side]={p,den:signed(...p),minX:Math.min(...p.map(q=>q[0])),maxX:Math.max(...p.map(q=>q[0])),minY:Math.min(...p.map(q=>q[1])),maxY:Math.max(...p.map(q=>q[1]))};
    }
    return face;
  });
  const edges=new Map();
  for(const tri of triangles)for(let i=0;i<3;i++){
    const a=tri[i],b=tri[(i+1)%3],key=[Math.min(a,b),Math.max(a,b)].join('/');
    edges.set(key,[controls[a].world,controls[b].world]);
  }
  meshes.set(id,{faces,edges:[...edges.values()]});
}
export const floorElevation=id=>source.floors[id]?.elevation;

function transform(point,floor,from,to){
  if(!Array.isArray(point)||point.length!==2||!point.every(Number.isFinite))return null;
  for(const face of meshes.get(floor)?.faces??[]){
    const f=face[from],[u,v]=point,e=1e-7;
    if(u<f.minX-e||u>f.maxX+e||v<f.minY-e||v>f.maxY+e)continue;
    const [a,b,c]=f.p;
    const wa=signed(b,c,point)/f.den,wb=signed(c,a,point)/f.den,wc=1-wa-wb;
    if(Math.min(wa,wb,wc)<-e)continue;
    const [A,B,C]=face[to].p;
    return [wa*A[0]+wb*B[0]+wc*C[0],wa*A[1]+wb*B[1]+wc*C[1]];
  }
  return null;
}
export function plateToWorld(point,floor='ground'){
  const horizontal=transform(point,floor,'plate','world');
  return horizontal?[horizontal[0],floorElevation(floor),horizontal[1]]:null;
}
export function worldToPlate([x,y,z],floor=floorName(y)){
  const elevation=floorElevation(floor),a=transform([x,z],floor,'world','plate');
  if(!a||Math.abs(y-elevation)<1e-8)return a;
  // Supported props move vertically above their own registered floor. A world
  // storey has a different painted height along the walls than near the stair.
  const next=floor==='ground'?'upper':floor==='upper'?'attic':'upper';
  const b=transform([x,z],next,'world','plate');
  const pixelsPerMetre=b?(a[1]-b[1])/(floorElevation(next)-elevation):78.41;
  return [a[0],a[1]-(y-elevation)*pixelsPerMetre];
}
export function splitAtRegistrationEdges(floor,a,b){
  const values=[0,1],d=[b[0]-a[0],b[1]-a[1]];
  for(const [c,h] of meshes.get(floor)?.edges??[]){
    const v=[h[0]-c[0],h[1]-c[1]], delta=[c[0]-a[0],c[1]-a[1]];
    const den=d[0]*v[1]-d[1]*v[0];
    if(Math.abs(den)<1e-10)continue;
    const t=(delta[0]*v[1]-delta[1]*v[0])/den;
    const s=(delta[0]*d[1]-delta[1]*d[0])/den;
    if(t>1e-8&&t<1-1e-8&&s>=-1e-8&&s<=1+1e-8)values.push(t);
  }
  values.sort((x,y)=>x-y);
  return values.filter((v,i)=>!i||v-values[i-1]>1e-7).map(t=>[a[0]+d[0]*t,a[1]+d[1]*t]);
}

const rect=([x,,z,X,,Z])=>[[x,z],[X,z],[X,Z],[x,Z]];
function projectPolygon(points,floor){
  return points.flatMap((p,i)=>splitAtRegistrationEdges(floor,p,points[(i+1)%points.length]).slice(0,-1))
    .map(([x,z])=>worldToPlate([x,floorElevation(floor),z],floor));
}
const bodies=new Map(source.nodes.map(n=>[n.id,{...n,sourceBounds:n.bounds,sourceParentId:n.parentId,sourceSupportSurface:n.supportSurface,sourceCollisionShapes:n.collisionShapes,
  registration:'canonical volume on the registered storey',visibleInPlate:true}]));
const solids=[
  ['fridge','kitchen.fridge'],['rice-bag','kitchen.rice-bag'],
  ['kitchen-counter','kitchen.sink'],['stove-return','kitchen.stove'],
  ['dining-table','dining.table'],['dining-chair-back-left','dining.chair.west'],
  ['dining-chair-back-right','dining.chair.rear'],['dining-chair-front-left','dining.chair.front'],
  ['dining-chair-front-right','dining.chair.east'],['whale-sofa','living.sofa'],
  ['ottoman','living.pouf'],['coffee-table','living.coffee-table'],['floor-lamp','living.lamp'],
  ['dining-plant','living.plant'],['rear-plant','corner.plant'],['right-door-plant','door.stock.flower'],
  ['rear-archive-console','storage.bookcase'],['archive-sideboard','storage.sideboard'],
  ['stair-cabinet','stair.cabinet.cell0'],['stair-cabinet-middle','stair.cabinet.cell1'],['stair-cabinet-low','stair.cabinet.cell2'],
  ['upper-plant','gallery.left-plant'],['attic-small-chest','attic.chest.left'],['attic-open-chest','attic.chest.middle'],
  ['attic-book-trunk','attic.book-chest'],['attic-drawer','attic.drawer'],['attic-basket','attic.basket'],
];
export const OBSTACLE_OWNERS=Object.fromEntries(solids);

// Several wall drawings changed identity or moved during the approved repaint.
// Slide their physical attachment along the correct wall to the drawing's
// centre column. The original frozen bounds remain available as sourceBounds.
function wallPoint(floor,side,column,depth=.28){
  let lo=0,hi=14;
  for(let i=0;i<36;i++){
    const t=(lo+hi)/2;
    const x=side==='left'?depth:t,z=side==='left'?t:depth;
    const u=worldToPlate([x,floorElevation(floor),z],floor)[0];
    if((side==='left'&&u>column)||(side==='right'&&u<column))lo=t;else hi=t;
  }
  const t=(lo+hi)/2;
  return side==='left'?[depth,t]:[t,depth];
}
function updateBounds(id,newBounds,note){
  const n=bodies.get(id);
  n.bounds=newBounds;n.registration=note;
  n.collisionShapes=[{id:id+'.registered',bounds:newBounds}];
}
function mount(id,floor,side,column,width,height,centreRow,template){
  let n=bodies.get(id);
  if(!n){
    n={id,name:id,kind:'fixture',category:'wall',floor:floorElevation(floor),sourceBounds:null,sourceParentId:null,parentId:null,
      supportSurface:null,walkPolicy:'wall-mounted',blocksMovement:false,visibleInPlate:true,artOnly:true};bodies.set(id,n);
  }
  const [x,z]=wallPoint(floor,side,column);
  const y=floorElevation(floor),foot=worldToPlate([x,y,z],floor),one=worldToPlate([x,y+1,z],floor);
  const h=y+(foot[1]-centreRow)/(foot[1]-one[1]);
  const depth=template??.24;
  const dx=side==='left'?depth:width,dz=side==='left'?width:depth;
  updateBounds(id,[x-dx/2,h-height/2,z-dz/2,x+dx/2,h+height/2,z+dz/2],
    'registered to the painted wall attachment; rebuilt as a suspended volume');
  n.mount={wall:side,column,centreRow};
}
for(const [id,floor,side,x,y] of [
  ['wall.lantern.1','ground','left',333,503],['wall.lantern.2','ground','left',522,457],
  ['wall.lantern.3','ground','right',837,427],['wall.lantern.4','ground','right',1494,538],
  ['wall.lantern.5','upper','left',168,213],['wall.lantern.7','upper','left',533,240],
  ['art.upper-lantern-inner','upper','right',1069,256],['art.upper-lantern-outer','upper','right',1489,225],
])mount(id,floor,side,x,.42,.56,y);
for(const [id,floor,side,x,y,w,h] of [
  ['wall.living-tapestry','ground','left',624,452,1.7,1.04],
  ['wall.stock-art','ground','right',1085,515,.9,.83],['wall.gallery-tapestry','upper','left',160,280,1.45,1.0],
  ['art.upper-right-print','upper','right',1484,309,1.45,1.05],
  ['kitchen.wall-shelf','ground','left',222,540,2.5,.12],
  ['art.upper-left-shelf','upper','left',672,259,3.1,.14],
  ['gallery.wall-shelf','upper','right',1183,270,2.5,.14],
])mount(id,floor,side,x,w,h,y,.36);
for(const id of ['wall.lantern.0','wall.lantern.6','wall.kitchen-hanging','gallery.corner-table','gallery.corner-plant','kitchen.canisters','kitchen.soap','gallery.shelf-whale','storage.teapot','attic.small-keepsake']){
  const n=bodies.get(id);n.visibleInPlate=false;n.registration='source retained for provenance; no distinct matching object on approved plate';
}
function supported(id,parentId,column,width,height,depth,axis){
  const p=bodies.get(parentId),pb=p.bounds;
  const floor=floorName(p.floor),wall=axis??p.mount.wall;
  const centralDepth=wall==='left'?(pb[0]+pb[3])/2:(pb[2]+pb[5])/2;
  const [u,v]=wallPoint(floor,wall,column,centralDepth);
  const dx=wall==='left'?depth:width,dz=wall==='left'?width:depth;
  const x=Math.min(pb[3]-dx/2,Math.max(pb[0]+dx/2,u)),z=Math.min(pb[5]-dz/2,Math.max(pb[2]+dz/2,v));
  const b=[x-dx/2,pb[4],z-dz/2,x+dx/2,pb[4]+height,z+dz/2];
  if(!bodies.has(id))bodies.set(id,{id,name:id,kind:'prop',category:'wall',floor:p.floor,sourceBounds:null,sourceParentId:null,sourceSupportSurface:null,sourceCollisionShapes:[],
    parentId,artOnly:true,visibleInPlate:true,walkPolicy:'supported',blocksMovement:false});
  const n=bodies.get(id);
  n.parentId=parentId;
  n.supportSurface={parentId,y:pb[4],localBounds:[b[0]-pb[0],b[2]-pb[2],dx,dz]};
  updateBounds(id,b,'supported painted object at the registered shelf height and location');
}
supported('art.upper-left-shelf-books','art.upper-left-shelf',704,1.12,.42,.25);
supported('art.upper-left-shelf-vine','art.upper-left-shelf',615,.55,.34,.30);
supported('art.kitchen-shelf-books','kitchen.wall-shelf',231,1.10,.42,.25);
supported('art.kitchen-shelf-vine','kitchen.wall-shelf',172,.55,.34,.30);
supported('art.upper-right-shelf-canisters','gallery.wall-shelf',1161,1.14,.4,.30);
supported('gallery.shelf-plant','gallery.wall-shelf',1213,.62,.40,.30);
supported('art.bookcase-globe','storage.bookcase',550,.39,.55,.38,'left');
supported('art.bookcase-vine','storage.bookcase',528,.33,.25,.28,'left');
supported('storage.whale-light','storage.bookcase',612,.65,.44,.45,'left');
supported('art.sideboard-flower','storage.sideboard',750,.55,.7,.48,'left');
supported('art.sideboard-cup','storage.sideboard',711,.30,.21,.29,'left');
supported('art.sideboard-tea-canister','storage.sideboard',673,.32,.32,.32,'left');
supported('art.attic-drawer-album','attic.drawer',930,.52,.1,.42,'right');
supported('art.attic-photo-frame','art.attic-drawer-album',941,.46,.60,.16,'right');

// The table art combines multiple cups into a semantic tea-set. Their support
// is the same tabletop, but each vessel occupies its own actual patch.
function tabletopGroup(id,parentId,parts){
  const table=bodies.get(parentId),pb=table.bounds;
  const shapes=parts.map(([key,contact,dx,dz,height])=>{
    const lo=[pb[0]+dx/2,pb[2]+dz/2],hi=[pb[3]-dx/2,pb[5]-dz/2];
    let best=null,err=Infinity;
    function probe(x,z){
      const u=Math.max(lo[0],Math.min(hi[0],x)),v=Math.max(lo[1],Math.min(hi[1],z));
      const p=worldToPlate([u,pb[4],v],'ground');
      const d=4*(p[0]-contact[0])**2+(p[1]-contact[1])**2;
      if(d<err){err=d;best=[u,v];}
    }
    for(let i=0;i<=16;i++)for(let j=0;j<=16;j++)probe(lo[0]+(hi[0]-lo[0])*i/16,lo[1]+(hi[1]-lo[1])*j/16);
    for(let step=.1;step>1e-4;step/=2){
      const [x,z]=best;for(const i of [-1,0,1])for(const j of [-1,0,1])probe(x+i*step,z+j*step);
    }
    const [x,z]=best;
    return {id:id+'.'+key,bounds:[x-dx/2,pb[4],z-dz/2,x+dx/2,pb[4]+height,z+dz/2],contactPixel:contact};
  });
  const n=bodies.get(id),b=Array.from({length:6},(_,i)=>Math[i<3?'min':'max'](...shapes.map(s=>s.bounds[i])));
  updateBounds(id,b,'painted group registered as separate occupied pieces on one parent tabletop');
  n.collisionShapes=shapes;
  n.supportSurface={parentId,type:'top',y:pb[4],localBounds:[b[0]-pb[0],b[2]-pb[2],b[3]-b[0],b[5]-b[2]]};
}
tabletopGroup('dining.tea','dining.table',[['rear-cup',[317,689],.20,.20,.17],['front-cup',[418,699],.21,.21,.17]]);
tabletopGroup('dining.flower','dining.table',[['vase',[353,684],.24,.24,.58]]);
tabletopGroup('dining.fruit','dining.table',[['bowl',[395,692],.32,.32,.33]]);
tabletopGroup('living.tea','living.coffee-table',[['pot',[808,805],.28,.28,.31],['cup',[817,823],.19,.19,.16]]);
tabletopGroup('living.table-flower','living.coffee-table',[['vase',[855,806],.25,.25,.50]]);
tabletopGroup('living.open-book','living.coffee-table',[['book',[772,820],.37,.25,.06]]);
for(const d of source.doors){
  const [x,y,z]=d.threshold,dx=d.wall==='x'?.16:d.clear_width,dz=d.wall==='z'?.16:d.clear_width;
  const b=[x-dx/2,y,z-dz/2,x+dx/2,y+d.clear_height,z+dz/2];
  bodies.set('door.'+d.id,{id:'door.'+d.id,name:d.name,floor:y,bounds:b,sourceBounds:b,parentId:null,visibleInPlate:true,
    walkPolicy:'entrance only',collisionShapes:[],kind:'door',registration:'native wall threshold; physical room entry retained',interaction:d});
}

// Leg shafts are visible separately below the apron; their apparent positions
// were changed by the redraw. A leg belongs to its table at both ends. Use a
// shaft column and the visible spread below the apron, never a free-standing
// second collision box on the room floor. The original reserve stays intact.
function containedLegCentre(table,original,desired){
  const b=table.bounds,s=original.bounds,rx=(s[3]-s[0])/2,rz=(s[5]-s[2])/2;
  const box=[b[0]+rx,0,b[2]+rz,b[3]-rx,0,b[5]-rz];
  const w=plateToWorld(desired,'ground');
  if(w[0]>=box[0]&&w[0]<=box[3]&&w[2]>=box[2]&&w[2]<=box[5])return w;
  // Keep the measured column more tightly than the inferred bottom row.
  // Project the clipped, inset physical perimeter first: a world-space axis
  // clamp can unnecessarily shift the shaft sideways by tens of pixels.
  const rim=projectPolygon(rect(box),'ground');
  let best=null,error=Infinity;
  for(let i=0;i<rim.length;i++){
    const a=rim[i],b=rim[(i+1)%rim.length],dx=b[0]-a[0],dy=b[1]-a[1];
    const den=9*dx*dx+dy*dy;
    const t=Math.max(0,Math.min(1,(9*dx*(desired[0]-a[0])+dy*(desired[1]-a[1]))/(den||1)));
    const p=[a[0]+t*dx,a[1]+t*dy],d=9*(p[0]-desired[0])**2+(p[1]-desired[1])**2;
    if(d<error){error=d;best=p;}
  }
  return plateToWorld(best,'ground');
}
const tableDetails={
  'dining.table':{
    reference:'nearest visible shaft length, from underside of apron (378,740) to foot (378,791)',
    span:51,joints:{leg11:[378,740],leg01:[278,708],leg10:[464,706]},
    hidden:{leg00:'rear leg is hidden by the apron and chairs; kept at its source placement'},
  },
  'living.coffee-table':{
    reference:'nearest visible shaft length, from underside of apron (801,841) to foot (801,862)',
    span:21,joints:{leg11:[801,841],leg01:[760,835],leg10:[861,830]},
    hidden:{leg00:'only a small dark piece is visible behind the tabletop, with no identifiable complete shaft; kept at source placement'},
  },
};
for(const [id,fit] of Object.entries(tableDetails)){
  const table=bodies.get(id);
  table.collisionShapes=table.sourceCollisionShapes.map(original=>{
    const key=original.id.slice(id.length+1),s=original.bounds,joint=fit.joints[key];
    let b=s,fitStatus=fit.hidden[key]??'original structural tabletop; conservatively reserves native dimensions';
    if(joint){
      const centre=containedLegCentre(table,original,[joint[0],joint[1]+fit.span]);
      const hx=(s[3]-s[0])/2,hz=(s[5]-s[2])/2;
      b=[centre[0]-hx,s[1],centre[2]-hz,centre[0]+hx,s[4],centre[2]+hz];
      fitStatus='fitted to a visible apron/shaft junction and the table-wide reference length, within the native table reserve';
    }
    const part={id:original.id,bounds:b};
    bodies.set(original.id,{id:original.id,name:table.name+' '+key,kind:'structural-part',category:table.category,role:'source-subshape',
      floor:table.floor,bounds:b,sourceBounds:s,sourceCollisionShapes:[original],collisionShapes:[part],
      parentId:id,sourceParentId:id,sourceSupportSurface:null,supportSurface:null,
      structuralJoint:{table:id,joins:key==='top'?'parent':'underside',y:key==='top'?b[1]:b[4]},
      visibleInPlate:!fit.hidden[key],walkPolicy:'covered by entire parent standing footprint',
      registration:fitStatus,jointPixel:joint??null});
    return part;
  });
}
// The painted pouf has a narrow base, rounded shoulders and a domed seat.
// Fit the three-dimensional profile to its material edge on the approved
// plate. Keep the rectangular source reserve separately for provenance.
{
  const n=bodies.get('living.pouf'),cx=8.223,cz=12.595,r=.540,h=.743;
  n.bounds=[cx-r,0,cz-r,cx+r,h,cz+r];
  n.radialProfile=[[0,.63],[.045,.84],[.15,.97],[.34,1],[.52,.99],[.72,.9],[.87,.66],[.96,.37],[1,0]]
    .map(([height,radius])=>({height:height*h,radius:radius*r}));
  n.footprint=circularRing(cx,cz,r);
  n.collisionShapes=[{id:n.id+'.solid',kind:'cylinder',bounds:n.bounds,worldPolygon:n.footprint}];
  n.registration='round floor reserve and domed skin fitted to the visible fabric; source AABB retained';
}
export const registeredNode=id=>bodies.get(id)??null;
export const WHITEBOX={...source,nodes:[...bodies.values()],tableDetails};
export function projectFootprint(id){
  const n=bodies.get(id);
  if(!n||!n.visibleInPlate)return [];
  return projectPolygon(n.footprint??rect(n.bounds),floorName(n.floor));
}
const obstacles=solids.map(([id,sourceId])=>{
  const n=bodies.get(sourceId),floor=floorName(n.floor),worldPolygon=n.footprint??rect(n.bounds);
  const polygon=projectPolygon(worldPolygon,floor);
  return {id,label:n.name,floor,sourceIds:[sourceId],worldPolygon,polygon,polygons:[polygon],blocksMovement:true,
    worldBounds:n.bounds,collisionShapes:n.collisionShapes,shapePolicy:n.walkPolicy};
});
export const registeredObstacles=()=>obstacles;
