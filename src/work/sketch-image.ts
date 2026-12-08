import {crc32,deflateSync} from 'node:zlib';
import {PAPER,type InkStroke,type SketchSheet} from '../character/sketch.ts';
import type {PersonalWorkspace} from './personal-workspace.ts';
import type {ModelMessage} from '../chat/image-input.ts';

export function sketchReviewInput(sheet:SketchSheet|undefined,personal:PersonalWorkspace):ModelMessage{
  const content=JSON.stringify({sheet:sheet?.strokes??[],remainingStrokes:72-(sheet?.strokes.length??0)});
  if(!sheet)return {role:'user',content};
  try{personal.image(sheet.imageId);}
  catch{return {role:'user',content:content+'\n上一版图像无法读回，纸上仅能核对记录的笔迹。'};}
  return {role:'user',content,images:[{id:sheet.imageId,workspace:personal.folder}]};
}

// Lossless pixel paper. Every coloured mark comes from a brush decision.
export function sketchPng(strokes:InkStroke[],background=0xfff8e8):Buffer{
  const {width,height}=PAPER,paper=Buffer.alloc(width*height*3);
  for(let i=0;i<paper.length;i+=3)paper.writeUIntBE(background,i,3);
  for(const {color,width:weight,points} of strokes){
    const ink=Number.parseInt(color.slice(1),16);
    const dab=(x:number,y:number)=>{
      const radius=(weight-1)/2;
      for(let py=Math.ceil(y-radius-.5);py<=Math.floor(y+radius+.5);py++)
        for(let px=Math.ceil(x-radius-.5);px<=Math.floor(x+radius+.5);px++)
          if(px>=0&&px<width&&py>=0&&py<height&&Math.hypot(px-x,py-y)<=weight/2)
            paper.writeUIntBE(ink,(py*width+px)*3,3);
    };
    let [x,y]=points[0]!;dab(x,y);
    for(const [nx,ny] of points.slice(1)){
      const steps=Math.max(Math.abs(nx-x),Math.abs(ny-y));
      for(let i=1;i<=steps;i++)dab(Math.round(x+(nx-x)*i/steps),Math.round(y+(ny-y)*i/steps));
      x=nx;y=ny;
    }
  }
  const scale=4,rowBytes=width*scale*3+1,rows=Buffer.alloc(height*scale*rowBytes);
  for(let y=0;y<height*scale;y++)for(let x=0;x<width*scale;x++){
    const offset=(Math.floor(y/scale)*width+Math.floor(x/scale))*3;
    paper.copy(rows,y*rowBytes+1+x*3,offset,offset+3);
  }
  const header=Buffer.alloc(13);
  header.writeUInt32BE(width*scale);header.writeUInt32BE(height*scale,4);header[8]=8;header[9]=2;
  function chunk(type:string,data:Buffer){
    const size=Buffer.alloc(4),check=Buffer.alloc(4),body=Buffer.concat([Buffer.from(type),data]);
    size.writeUInt32BE(data.length);check.writeUInt32BE(crc32(body));
    return Buffer.concat([size,body,check]);
  }
  return Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',header),chunk('IDAT',deflateSync(rows)),chunk('IEND',Buffer.alloc(0))]);
}
