import {ModelValidationError} from '../chat/model-validation.ts';

export type InkStroke={color:string;width:number;points:[number,number][]};
export type SketchPass={title:string;strokes:InkStroke[];finish:boolean};
export type SketchSheet={title:string;strokes:InkStroke[];finished:boolean;revision:number;imageId:string;lastPassId:string};
export const PAPER={width:96,height:64};
export const BRUSH_GUIDE='drawing:{title,strokes:[{color:"#rrggbb",width:1至8,points:[[x,y],...]}],finish:布尔}。纸横96格、竖64格，原点左上。自己选构图和用色，每轮1至12笔，每笔1至18个点连成折线。只添本轮新笔，完成时 finish:true。';

export function readSketch(value:unknown,limits={strokes:12,width:8,points:18}):SketchPass|null{
  if(value==null)return null;
  const v=value as Partial<SketchPass>;
  if(typeof v.title!=='string'||!v.title.trim()||v.title.length>32||typeof v.finish!=='boolean'||
    !Array.isArray(v.strokes)||!v.strokes.length||v.strokes.length>limits.strokes)throw Error('drawing_pass_invalid');
  for(const [i,stroke] of v.strokes.entries()){
    const field='strokes['+i+']';
    if(!stroke||!/^#[0-9a-f]{6}$/i.test(stroke.color))throw new ModelValidationError(field+'.color expects #rrggbb',[{field:field+'.color',reason:'填写六位十六进制色值 #rrggbb。'}]);
    if(!Number.isInteger(stroke.width)||stroke.width<1||stroke.width>limits.width)throw new ModelValidationError(field+'.width expects 1–'+limits.width,[{field:field+'.width',reason:'笔宽为1至'+limits.width+'的整数。'}]);
    if(!Array.isArray(stroke.points)||!stroke.points.length||stroke.points.length>limits.points)throw new ModelValidationError(field+'.points expects 1–'+limits.points+' points',[{field:field+'.points',reason:'每笔保留1至'+limits.points+'个点。'}]);
    const invalid=stroke.points.findIndex(p=>!Array.isArray(p)||p.length!==2||!Number.isInteger(p[0])||!Number.isInteger(p[1])||
      p[0]<0||p[0]>=PAPER.width||p[1]<0||p[1]>=PAPER.height);
    if(invalid>=0)throw new ModelValidationError(field+'.points['+invalid+'] expects integer [x:0–95,y:0–63]',[{field:field+'.points['+invalid+']',reason:'坐标必须为整数 [x:0至95,y:0至63]。'}]);
  }
  return {title:v.title.trim(),finish:v.finish,strokes:v.strokes.map(s=>({color:s.color.toLowerCase(),width:s.width,points:s.points}))};
}
