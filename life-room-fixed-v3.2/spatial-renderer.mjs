import {OCCLUDERS} from './occlusion-data.mjs';
import {radialDepthMap} from './radial-shape.mjs';
import {RAILS,galleryContact,galleryMargin} from './rail-data.mjs';
import {createStairDepthMap} from './stair-depth.mjs';
import {WHITEBOX,floorElevation,registeredNode,projectFootprint,plateToWorld,worldToPlate,splitAtRegistrationEdges} from './whitebox.mjs';

export function shape(points){
  const path=new Path2D();points.forEach(([x,y],i)=>i?path.lineTo(x,y):path.moveTo(x,y));path.closePath();return path;
}
const depth=p=>p[0]+p[2];
function nativeEdge(floor,a,b){
  return splitAtRegistrationEdges(floor,a,b).map(([x,z])=>[worldToPlate([x,floorElevation(floor),z],floor)[0],x+z]);
}
// The nearest contact at a given image column belongs to the support. Parts
// such as cups, leaves and chair feet retain that contact even when they overhang.
function depthProfile(contacts){
  const ordered=[...contacts].sort((a,b)=>a[0]-b[0]);
  return x=>{
    let nearest=-Infinity;
    for(let i=1;i<contacts.length;i++){
      const [u,a]=contacts[i-1],[v,b]=contacts[i];
      if(x<Math.min(u,v)||x>Math.max(u,v))continue;
      nearest=Math.max(nearest,Math.abs(v-u)<1e-6?Math.max(a,b):a+(b-a)*(x-u)/(v-u));
    }
    if(Number.isFinite(nearest))return nearest;
    return x<=ordered[0][0]?ordered[0][1]:ordered.at(-1)[1];
  };
}
export function createPainter(scene){
  const groups=new Map();
  function add(id,polygon,profile,eligible,{floor,deckY,connector}={}){
    let g=groups.get(id);
    if(!g){g={id,parts:[],profile,eligible,floor,deckY,connector,minX:Infinity,maxX:-Infinity,minY:Infinity,maxY:-Infinity};groups.set(id,g);}
    g.parts.push(shape(polygon));
    for(const [x,y] of polygon){g.minX=Math.min(g.minX,x);g.maxX=Math.max(g.maxX,x);g.minY=Math.min(g.minY,y);g.maxY=Math.max(g.maxY,y);}
  }
  const stairs=scene.calibration.stairs;
  const deckEdge=depthProfile([...nativeEdge('upper',[3.2,14],[3.2,3.2]),...nativeEdge('upper',[3.2,3.2],[14,3.2])]);

  const atticFront=28-8*14/12.16;
  for(const item of OCCLUDERS){
    if(item.surface||item.connector||item.backdrop)continue;
    if(!item.structural){
      const owner=registeredNode(item.ownerId);
      if(!owner?.visibleInPlate)throw Error('Missing visible support: '+item.ownerId);
      let profile=groups.get(owner.id)?.profile;
      if(!profile){
        const contacts=projectFootprint(owner.id).map(p=>[p[0],depth(plateToWorld(p,item.floor))]);contacts.push(contacts[0]);
        profile=depthProfile(contacts);
      }
      const children=WHITEBOX.nodes.filter(n=>n.visibleInPlate&&n.parentId===owner.id);
      const highest=Math.max(owner.bounds[4],...children.map(n=>n.bounds[4]));
      add(owner.id,item.polygon,profile,a=>a.worldPoint[1]<highest+.01,{floor:item.floor});
    }else if(item.id.startsWith('attic-platform-')){
      add('attic deck',item.polygon,()=>atticFront,a=>a.worldPoint[1]<8,{floor:'attic',deckY:8,connector:'ladder'});
    }else if(item.id.startsWith('attic-roof-')){
      add('roof',item.polygon,()=>Infinity,()=>true);
    }else if(item.id==='stairs-flight-underpass'){
      add(item.id,item.polygon,null,a=>a.worldPoint[1]<stairs.rise);
      groups.get(item.id).skin=createStairDepthMap(stairs,item.polygon);
    }else if(item.id.startsWith('gallery-deck-')||item.id.startsWith('upper-floor-')){
      add('gallery',item.polygon,deckEdge,a=>a.worldPoint[1]<4,{floor:'upper',deckY:4,connector:'stairs'});
    }else{throw Error('Unbound architecture: '+item.id);}
  }
  for(const member of RAILS){
    const contacts=member.base.map(([x,y])=>{
      if(member.wing)return [x,galleryContact(member.wing,x)];
      const t=Math.max(0,Math.min(1,(x-898)/(1286-898)));
      return [x,stairs.x0+stairs.lowerZ+(stairs.upperZ-stairs.lowerZ)*t];
    });
    add(member.id,member.polygon,depthProfile(contacts),a=>a.worldPoint[1]<5.12);
    if(member.wing)groups.get(member.id).wing=member.wing;
  }
  for(const g of groups.values()){
    g.start=Math.floor(g.minX);
    if(g.profile)g.columns=Float32Array.from({length:Math.ceil(g.maxX)-g.start},(_,i)=>g.profile(g.start+i+.5));
    const owner=registeredNode(g.id);
    if(owner?.radialProfile)g.skin=radialDepthMap(owner,p=>worldToPlate(p,g.floor),g);
  }
  const ladder=scene.portals.find(p=>p.kind==='ladder'),mouth=ladder.transfer;
  const verticalScale=scene.calibration.visibleCharacterHeight/scene.calibration.characterHeight;
  // The rear rim is traced from the wooden opening on the plate. Extending
  // its top edge into the emerging body prevents an isolated tuft of hair
  // from appearing above a band of opaque floor in this compressed cutaway.
  const rim=depthProfile([[394,175],[396,172],[413,168],[432,167],[454,170],[470,174],[474,178]]);
  return (ctx,actor,left,top,size)=>{
    const d=depth(actor.worldPoint);ctx.save();ctx.globalCompositeOperation='destination-out';

    for(const g of groups.values()){
      // The occupied seat supplies its own foreground armrest.
      if(g.id===actor.supportId)continue;
      if(!g.eligible(actor)||left+size<g.minX||left>g.maxX||top+size<g.minY||top>g.maxY)continue;
      const lo=Math.max(g.start,Math.floor(left)),hi=Math.min(Math.ceil(g.maxX),Math.ceil(left+size));
      // A head crosses the opening before the shoes. Clip the deck only
      // against the part still below it, in the same vertical units as the sprite.
      let maskTop=g.minY-1;
      if(g.connector&&actor.mode===g.connector){
        maskTop=Math.max(maskTop,actor.point[1]-(g.deckY-actor.worldPoint[1])*verticalScale);
        if(maskTop>=g.maxY+1)continue;
      }
      // Above the painted hatch use its attic depth even while the feet are
      // still on the shaft. Changing floor charts then has no visual depth jump.
      const onShaft=actor.mode==='ladder'&&Math.abs(actor.worldPoint[0]-mouth.from[0])<1e-5&&Math.abs(actor.worldPoint[2]-mouth.from[2])<1e-5;
      const actorDepth=g.floor==='attic'&&onShaft?depth(mouth.to):d;
      ctx.save();ctx.beginPath();let any=false,start=null;
      if(g.skin){
        const skin=g.skin,first=Math.max(skin.top,Math.floor(top)),last=Math.min(skin.top+skin.height,Math.ceil(top+size));
        for(let y=first;y<last;y++){
          const row=(y-skin.top)*skin.width-skin.left;
          for(let x=lo;x<=hi;x++){
            const sample=row+x;
            if(x<hi&&skin.depths[sample]>actorDepth&&(!skin.altitudes||actor.worldPoint[1]<skin.altitudes[sample]-.002)){if(start===null)start=x;}
            else if(start!==null){ctx.rect(start,y,x-start,1);any=true;start=null;}
          }
        }
        if(any){ctx.clip();for(const path of g.parts)ctx.fill(path);}
        ctx.restore();continue;
      }
      const emerging=g.connector==='ladder'&&actor.mode==='ladder';
      for(let x=lo;x<=hi;x++){
        const contact=g.columns[x-g.start];
        const visible=x<hi&&(g.wing?galleryMargin(g.wing,actor,contact)>0:contact>actorDepth);
        if(emerging&&visible){
          const lip=Math.max(maskTop,rim(x+.5));
          if(lip<g.maxY+1){ctx.rect(x,lip,1,g.maxY+1-lip);any=true;}
          continue;
        }
        if(visible&&start===null)start=x;
        if(!visible&&start!==null){ctx.rect(start,maskTop,x-start,g.maxY+1-maskTop);any=true;start=null;}
      }
      if(any){ctx.clip();for(const path of g.parts)ctx.fill(path);}
      ctx.restore();
    }
    ctx.restore();
  };
}
