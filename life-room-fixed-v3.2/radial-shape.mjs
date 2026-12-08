// A cross section is a physical radius at a height above the floor. The same
// sampled circles define the reserved silhouette in plan and the visible skin.
export function circularRing(cx,cz,r,count=64){
  return Array.from({length:count},(_,i)=>{
    const angle=2*Math.PI*i/count;
    return [cx+r*Math.cos(angle),cz+r*Math.sin(angle)];
  });
}
export function radialDepthMap(node,project,area){
  const [x0,y0,z0,x1,,z1]=node.bounds,cx=(x0+x1)/2,cz=(z0+z1)/2;
  const rings=node.radialProfile.map(({height,radius})=>circularRing(cx,cz,radius).map(([x,z])=>[...project([x,y0+height,z]),x+z]));
  const left=Math.floor(area.minX)-2,top=Math.floor(area.minY)-2;
  const width=Math.ceil(area.maxX)-left+2,height=Math.ceil(area.maxY)-top+2;
  const samples=new Float32Array(width*height).fill(-Infinity);
  function face(a,b,c){
    const ux=b[0]-a[0],uy=b[1]-a[1],vx=c[0]-a[0],vy=c[1]-a[1],det=ux*vy-uy*vx;
    if(Math.abs(det)<1e-8)return;
    const ymin=Math.max(top,Math.floor(Math.min(a[1],b[1],c[1]))),ymax=Math.min(top+height-1,Math.ceil(Math.max(a[1],b[1],c[1])));
    const xmin=Math.max(left,Math.floor(Math.min(a[0],b[0],c[0]))),xmax=Math.min(left+width-1,Math.ceil(Math.max(a[0],b[0],c[0])));
    for(let y=ymin;y<=ymax;y++)for(let x=xmin;x<=xmax;x++){
      const i=(y-top)*width+x-left,px=x+.5-a[0],py=y+.5-a[1];
      const s=(px*vy-py*vx)/det,t=(ux*py-uy*px)/det;
      if(s>=0&&t>=0&&s+t<=1)samples[i]=Math.max(samples[i],a[2]+s*(b[2]-a[2])+t*(c[2]-a[2]));
    }
  }
  for(let j=1;j<rings.length;j++)for(let i=0;i<rings[j].length;i++){
    const k=(i+1)%rings[j].length,a=rings[j-1],b=rings[j];
    face(a[i],a[k],b[k]);face(a[i],b[k],b[i]);
  }
  // The original ink can extend a pixel outside the sampled physical skin.
  // Give those outline pixels the depth of their nearest real surface sample.
  const depths=samples.slice();
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const i=y*width+x;if(Number.isFinite(samples[i]))continue;
    let best=Infinity;
    for(let sy=Math.max(0,y-3);sy<=Math.min(height-1,y+3);sy++)for(let sx=Math.max(0,x-3);sx<=Math.min(width-1,x+3);sx++){
      const d=(sx-x)**2+(sy-y)**2,value=samples[sy*width+sx];
      if(d<best&&Number.isFinite(value)){best=d;depths[i]=value;}
    }
  }
  return {left,top,width,height,depths};
}
