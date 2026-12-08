import traces from './assets/interactions/seated-face-traces.json' with {type:'json'};
import standing from './assets/interactions/standing-face-traces.json' with {type:'json'};

// One scanline describes the visible eyes and lips in one 288 px cel. Values
// are original texel coordinates. Empty columns keep the entire drawing.
const rows=new Map();
const poses={...traces.poses,...standing.poses};
// A locally supplied sprite sheet can have no registered face regions.
export const seatFaceBandHeight=Math.max(1,2*Object.keys(poses).length);
export const seatFaceBands=new Uint8Array(288*seatFaceBandHeight*4);
export const facePaintAtlas=[...standing.material.atlas,...standing.material.tile];
for(const [key,parts] of Object.entries(poses)){
  const row=2*rows.size;
  const eyes=parts.slice(0,2).filter(p=>p&&p[1].length);
  const boxes=eyes.map(([x,band])=>{
    const points=band.filter(([t,b])=>b>t);
    const top=Math.min(...points.map(p=>p[0])),bottom=Math.max(...points.map(p=>p[1]));
    return [x+band.length*.5,(top+bottom)*.5,band.length*.5,(bottom-top)*.5];
  });
  const lip=parts[2],mouth=[0,0,0,0];
  if(lip?.[1].length){
    const points=lip[1].filter(([t,b])=>b>t),cx=lip[0]+lip[1].length/2;
    const halfWidth=Math.max(7,lip[1].length/2+2);
    mouth.splice(0,4,cx-halfWidth,Math.min(...points.map(p=>p[0]))-2,cx+halfWidth,Math.max(...points.map(p=>p[1]))+2);
  }
  rows.set(key,{row,boxes,mouth,lip:standing.material.mouths[key]??[0,0,0,0],
    strong:standing.material.strong[key]??[0,0,0],paint:standing.material.rects[key]});
  for(const [x,edges] of (standing.material.contours[key]??[]).entries())
    seatFaceBands.set(edges,((row+1)*288+x)*4);
  for(const [x,band] of eyes){
    band.forEach(([top,bottom],i)=>{
      const index=(row*288+x+i)*4;
      seatFaceBands[index]=top;seatFaceBands[index+1]=bottom;
    });
  }
}

const smooth=t=>{t=Math.max(0,Math.min(t,1));return t*t*(3-2*t);};
const windowAt=(t,a,b,c,d)=>smooth((t-a)/(b-a))*(1-smooth((t-c)/(d-c)));

const files={'walk.png':'walk','b-front-idle.png':'front','turn.png':'turn',
  'sofa-supported.png':'hall','sofa-sit.png':'seat','seated-glance.png':'glance','pixel-b-attic.png':'attic'};
export function faceSheet(image){
  return files[(image.currentSrc||image.src||'').split(/[?#]/)[0].split('/').at(-1)];
}
function cellKey(clip,col,row){
  if(clip==='seat')return row===0?'walk/'+[0,1,3,2][col]+'/0':'seat/'+col+'/'+row;
  if(clip==='hall')return 'hall/0/'+row;
  return clip+'/'+row+'/'+col;
}
export function nativeLipBase(image,clip){
  if(!clip)return image;
  // Correct only registered original lip texels, once at native resolution.
  // From this point the skin (and its antialias) belongs to the whole sprite.
  const canvas=document.createElement('canvas');
  canvas.width=image.naturalWidth||image.width;canvas.height=image.naturalHeight||image.height;
  const ctx=canvas.getContext('2d',{willReadFrequently:true});
  ctx.drawImage(image,0,0);
  for(let row=0;row<canvas.height/288;row++)for(let col=0;col<canvas.width/288;col++){
    const runs=standing.material.repairs[cellKey(clip,col,row)];
    if(!runs)continue;
    const l=Math.min(...runs.map(a=>a[0])),r=Math.max(...runs.map(a=>a[0]+a[2].length/3));
    const t=runs[0][1],b=runs.at(-1)[1]+1,x=col*288+l,y=row*288+t;
    const block=ctx.getImageData(x,y,r-l,b-t);
    for(const [rx,ry,colors] of runs){
      let index=((ry-t)*block.width+rx-l)*4;
      for(let j=0;j<colors.length;j+=3,index+=4){
        block.data[index]=colors[j];block.data[index+1]=colors[j+1];block.data[index+2]=colors[j+2];
      }
    }
    ctx.putImageData(block,x,y);
  }
  return canvas;
}

export function standingExpression(clip,view,frame,seconds=0,blink=0,gain=1){
  const mark=rows.get(cellKey(clip,frame,view));
  if(!mark)return null;
  const t=seconds%34.7;
  const glance=windowAt(t,2.8,3.06,4.37,4.73)-.8*windowAt(t,12.6,12.94,15.2,15.53);
  const lower=windowAt(t,21.9,22.18,23.75,24.14);
  return {...mark,closure:blink,gaze:[gain*2.65*glance,gain*(1.65*lower+.35*Math.abs(glance))]};
}

export function seatExpression({clip,view=0,frame,phase,progress=1,seconds=0,blink=0}){
  // The first seat cel is exactly the neutral walking pose for that direction.
  const mark=clip==='seat'&&frame===0?rows.get('walk/'+[0,1,3,2][view]+'/0')
    :rows.get(clip+'/'+(clip==='seat'?view:0)+'/'+frame);
  if(!mark)return null;
  const resting=phase==='seated'||phase==='look';
  // Look down to judge the seat and release the eyelids as weight lands.
  // Sitting still has a long steady look, with occasional refocusing.
  const check=resting?0:windowAt(progress,0,.22,.59,.89);
  const settle=resting?0:windowAt(progress,.50,.69,.73,.94);
  const time=seconds%23.7;
  const refocus=resting?windowAt(time,2.4,2.62,4.3,4.61)-.65*windowAt(time,13.1,13.39,15.8,16.14):0;
  const direction=clip==='seat'&&view===0?-1:1;
  return {...mark,closure:Math.max(blink,.28*settle),
    gaze:[direction*(refocus*1.75+check*.55),check*2.1+Math.max(0,refocus)*.70]};
}
