export function paintPaper(ctx,x,y,w,h,sheet){
  ctx.save();
  ctx.translate(x,y);ctx.scale(w/96,h/64);
  ctx.fillStyle='#fff8e8';ctx.fillRect(0,0,96,64);
  ctx.lineJoin='round';ctx.lineCap='round';
  for(const stroke of sheet?.strokes??[]){
    const [[x0,y0],...rest]=stroke.points;
    ctx.beginPath();ctx.lineWidth=stroke.width;ctx.strokeStyle=ctx.fillStyle=stroke.color;
    if(!rest.length){ctx.arc(x0,y0,stroke.width/2,0,Math.PI*2);ctx.fill();continue;}
    ctx.moveTo(x0,y0);
    for(const [sx,sy] of rest)ctx.lineTo(sx,sy);
    ctx.stroke();
  }
  ctx.restore();
}
