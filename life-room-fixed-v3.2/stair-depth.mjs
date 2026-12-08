// Surveyed left edges on the final plate. Each record runs from the nose
// of one painted tread to its back edge directly under the following riser.
// The horizontal span changes from the bottom riser to the upper landing.
const edges=[
 [886,851,907,846],[906,832,925,827],[924,813,945,808],[944,794,964,789],
 [963,775,983,770],[981,756,1002,750],[999,736,1020,731],[1019,717,1042,712],
 [1040,698,1062,693],[1060,678,1080,674],[1078,659,1102,654],
 [1098,641,1120,636],[1118,622,1139,617],[1137,602,1159,598],
 [1157,583,1177,579],[1176,563,1197,559],[1194,544,1215,539],
 [1213,525,1233,520],[1230,506,1254,501],[1252,485,1276,481],
 [1273,466,1283,453]
];
const lerp=(a,b,t)=>a+(b-a)*t;
const fraction=x=>Math.min(1,Math.max(0,(x-886)/397));
const spanX=t=>lerp(75,92,t),spanY=t=>lerp(19,20,t);

// Track the level part of each visible step before lifting to the next one.
// A straight line through the full incline puts the soles inside the first
// vertical face and then changes their depth as the connector starts.
export function stairFootContacts({x0,x1,lowerZ,upperZ,rise}){
  const world=[],plate=[];
  for(const [ax,ay,bx,by] of edges){
    const t=fraction(ax),u=fraction(bx);
    for(const along of [.08,.73]){
      const at=lerp(t,u,along);
      world.push([(x0+x1)/2,rise*u,lerp(lowerZ,upperZ,at)]);
      plate.push([lerp(ax,bx,along)+spanX(at)/2,lerp(ay,by,along)+spanY(at)/2]);
    }
  }
  return {world,plate};
}

export function createStairDepthMap(geometry,outline){
  const xs=outline.map(p=>p[0]),ys=outline.map(p=>p[1]);
  const x0=Math.floor(Math.min(...xs)),x1=Math.ceil(Math.max(...xs)),y0=Math.floor(Math.min(...ys)),y1=Math.ceil(Math.max(...ys));
  const width=x1-x0,height=y1-y0,depth=new Float32Array(width*height),altitude=new Float32Array(width*height);
  const stripes=Array.from({length:width},()=>[]);
  const {x0:rearX,x1:frontX,upperZ,lowerZ,rise}=geometry;
  function line(a,b){ // screen x/y, world x+z, top height above ground
    if(a[0]>b[0]){line(b,a);return;}
    for(let x=Math.max(x0,Math.ceil(a[0]-.5));x<Math.min(x1,Math.ceil(b[0]-.5));x++){
      const t=(x+.5-a[0])/(b[0]-a[0]);
      stripes[x-x0].push([lerp(a[1],b[1],t),lerp(a[2],b[2],t),lerp(a[3],b[3],t)]);
    }
  }
  function span(leftX,leftY,t,top){
    const z=lerp(lowerZ,upperZ,t),dx=spanX(t),dy=spanY(t);
    return [[leftX,leftY,rearX+z,top],[leftX+dx,leftY+dy,frontX+z,top]];
  }
  let bottom=span(886,869,0,0);
  line(...bottom);
  for(const [ax,ay,bx,by] of edges){
    const t=fraction(ax),u=fraction(bx),h=rise*u;
    const near=span(ax,ay,t,h),far=span(bx,by,u,h);
    line(...near);line(...far);
    for(const side of [0,1]){line(bottom[side],near[side]);line(near[side],far[side]);}
    bottom=far;
  }
  // For columns cutting through the exposed stringer the last contact is
  // its outer face. Interior pixels interpolate tread/face contacts at the
  // same column instead of inheriting the depth of this foreground face.
  for(let i=0;i<width;i++){
    const samples=stripes[i].sort((a,b)=>a[0]-b[0]);
    if(!samples.length){for(let y=0;y<height;y++)depth[y*width+i]=-Infinity;continue;}
    let j=0;
    for(let y=y0;y<y1;y++){
      while(j+1<samples.length&&samples[j+1][0]<=y+.5)j++;
      const a=samples[j],b=samples[Math.min(j+1,samples.length-1)];
      const f=Math.max(0,Math.min(1,(y+.5-a[0])/(b[0]-a[0]||1)));
      const k=(y-y0)*width+i;depth[k]=lerp(a[1],b[1],f);altitude[k]=lerp(a[2],b[2],f);
    }
  }
  return {left:x0,top:y0,width,height,depths:depth,altitudes:altitude};
}
