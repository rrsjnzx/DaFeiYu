const clamp = value => Math.max(0, Math.min(1, value));
const smooth = value => { const t=clamp(value); return t*t*(3-2*t); };

// A shorter inhale, a soft crest and a longer exhale. Time is shared with the
// scene so entering an idle pose does not restart the lungs at frame zero.
export function breathingAt(seconds) {
  const phase=((seconds/3.8)%1+1)%1;
  const level=phase<.33?smooth(phase/.33)
    :phase<.39?1:phase<.91?1-smooth((phase-.39)/.52):0;
  const amplitude=1+.055*Math.sin(seconds*Math.PI*2/23);
  return {level,lift:2.15*level*amplitude,spread:.012*level,
    sway:.26*level*Math.sin(phase*Math.PI*2-.4)};
}

// Deform a whole-body drawing continuously. The cranium translates rigidly;
// only the chest expands. The support point and everything below it stay put.
export function drawBreathingSprite(ctx,image,rect,{time,support,headY,strength=1}) {
  const {sx,sy,sw,sh,dx,dy,dw,dh}=rect;
  const breath=breathingAt(time),anchorY=support[1],neckY=headY+12;
  if(strength*breath.level<=.0001){ctx.drawImage(image,sx,sy,sw,sh,dx,dy,dw,dh);return;}
  const chestSpan=Math.max(15,anchorY-neckY);
  const liftAt=y=>breath.lift*strength*smooth((anchorY-y)/chestSpan);
  // Fill complete destination pixel rows. Fractional destination strips would
  // antialias both shared edges and leave visible horizontal seams.
  const sourceY=outputY=>{
    let y=outputY;
    for(let i=0;i<4;i++)y=outputY+liftAt(y);
    return Math.max(dy,Math.min(dy+dh,y));
  };
  ctx.save();ctx.imageSmoothingEnabled=true;ctx.imageSmoothingQuality='high';
  for(let outputY=Math.floor(dy-liftAt(dy));outputY<Math.ceil(dy+dh);outputY++) {
    const y0=sourceY(outputY),y1=sourceY(outputY+1),middle=(y0+y1)/2;
    if(y1<=y0)continue;
    const t0=(y0-dy)/dh,t1=(y1-dy)/dh;
    const torso=clamp((middle-neckY)/chestSpan);
    const chest=middle<neckY||middle>anchorY?0:Math.sin(torso*Math.PI);
    const width=1+breath.spread*strength*chest;
    const sway=breath.sway*strength*smooth((anchorY-middle)/chestSpan);
    const left=support[0]+(dx-support[0])*width+sway;
    ctx.drawImage(image,sx,sy+sh*t0,sw,sh*(t1-t0),left,outputY,dw*width,1);
  }
  ctx.restore();
}
