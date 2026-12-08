// Trace foreground structures in the shell's original 996 × 664 pixel coordinates.
// Reuse their painted pixels so a moving character passes behind the actual rail.
function stroke(g, points, width) {
  g.lineWidth = width;
  g.beginPath();
  points.forEach(([x,y],i) => i ? g.lineTo(x,y) : g.moveTo(x,y));
  g.stroke();
}

function makeLayer(shell, trace) {
  const layer = document.createElement('canvas');
  layer.width = shell.naturalWidth;
  layer.height = shell.naturalHeight;
  const g = layer.getContext('2d');
  trace(g);
  g.globalCompositeOperation = 'source-in';
  g.drawImage(shell,0,0);
  return layer;
}

let shellLayers;
export function houseLayers(shell) {
  if (shellLayers || !shell.naturalWidth) return shellLayers;
  const balcony = makeLayer(shell, g => {
    const posts = [
      [244,274,309],[299,257,291],[352,241,273],[407,224,256],
      [456,208,240],[510,192,223],[553,180,210],[595,195,226],
      [637,212,242],[680,228,259],[722,244,276],[774,263,298],[813,251,285]
    ];
    stroke(g,posts.map(([x,y]) => [x,y]),5);
    stroke(g,posts.map(([x,,y]) => [x,y]),5);
    for (const [x,y,bottom] of posts) stroke(g,[[x,y-2],[x,bottom+2]],7);
  });
  const pillar = makeLayer(shell, g => {
    g.fill(new Path2D('M65 267 L88 272 L292 365 L292 552 L274 562 L259 555 L259 390 L64 303 Z'));
  });
  const stairs = makeLayer(shell, g => {
    // Only the nearer railing crosses the walking line on the steps.
    stroke(g,[[775,484],[892,292],[944,274]],7);
    stroke(g,[[775,484],[775,536]],10);
    for (const [x,y,h] of [[786,465,39],[800,444,37],[814,422,37],[827,399,36],
       [841,377,36],[854,356,36],[869,333,36],[882,312,36],[892,292,42],
       [906,288,37],[920,283,37],[934,278,37],[944,274,37]]) {
      stroke(g,[[x,y],[x,y+h]],4);
    }
  });
  shellLayers = {balcony,pillar,stairs};
  return shellLayers;
}

const sprites = new WeakMap();
function silhouette(im) {
  let raster = sprites.get(im);
  if (!raster && im.naturalWidth) {
    const canvas = document.createElement('canvas');
    canvas.width = im.naturalWidth;
    canvas.height = im.naturalHeight;
    const g = canvas.getContext('2d');
    g.drawImage(im,0,0);
    const alpha = g.getImageData(0,0,canvas.width,canvas.height).data;
    g.globalCompositeOperation = 'source-in';
    g.fillStyle = '#645466';
    g.fillRect(0,0,canvas.width,canvas.height);
    raster = {canvas,alpha};
    sprites.set(im,raster);
  }
  return raster;
}

export function onFurniture(im,u,v) {
  const s = silhouette(im);
  if (!s) return false;
  const i = Math.floor(v*im.naturalHeight)*im.naturalWidth+Math.floor(u*im.naturalWidth);
  return s.alpha[i*4+3]>42;
}

export function groundShadow(g,im,p,f) {
  const s = silhouette(im);
  if (!s) return;
  if (!s.shadow) {
    const canvas=document.createElement('canvas'),g=canvas.getContext('2d');
    const left=Math.ceil(f.w/2+f.h*.25),top=Math.ceil(f.w*.19+2);
    canvas.width=(left+Math.ceil(f.w/2)+1)*2;
    canvas.height=(top+Math.ceil(f.h*.15)+2)*2;
    g.scale(2,2);
    g.translate(left,top);
    g.save();
    // Sunlight from the upper-right windows throws a short shadow across the floor.
    g.transform(.96,0,.25,-.14,0,-f.w*.06);
    g.globalAlpha=.19;
    g.drawImage(s.canvas,-f.w/2,-f.h,f.w,f.h);
    g.restore();
    g.translate(0,-f.w*.065);
    g.scale(f.w*.45,Math.max(2,f.w*.10));
    const contact=g.createRadialGradient(0,0,0,0,0,1);
    contact.addColorStop(0,'rgba(69,46,57,.26)');
    contact.addColorStop(1,'rgba(69,46,57,0)');
    g.fillStyle=contact;
    g.fillRect(-1,-1,2,2);
    s.shadow={canvas,left,top};
  }
  const {canvas,left,top}=s.shadow;
  g.drawImage(canvas,p.x-left,p.y-top,canvas.width/2,canvas.height/2);
}
