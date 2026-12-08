// The lower compartment is 64 scene pixels across. Paint it once at the
// plate's resolution so the food stays fixed while the original door swings.
export function paintFridgeShelves() {
  const panel=document.createElement('canvas');
  panel.width=68;panel.height=112;
  const ctx=panel.getContext('2d');
  ctx.lineWidth=.75;ctx.lineJoin='round';ctx.lineCap='round';
  function shape(d,fill,outline) {
    const p=new Path2D(d);
    ctx.fillStyle=fill;ctx.fill(p);
    if(outline){ctx.strokeStyle=outline;ctx.stroke(p);}
  }
  function oval(x,y,rx,ry,tilt,color) {
    ctx.fillStyle=color;ctx.beginPath();ctx.ellipse(x,y,rx,ry,tilt,0,2*Math.PI);ctx.fill();
  }
  function shelf(y,stock) {
    ctx.save();ctx.translate(0,y);
    shape('M6 -4 L57 -15 L62 -12 L7 0 Z','#ddd7bd');
    stock();
    shape('M7 0 L62 -12 L62 -10 L7 2 Z','#f9ecd0','#b7aa93');
    ctx.restore();
  }
  function milk() {
    oval(17,-5,7.7,1.9,-.21,'#816f5c76');
    shape('M10 -20 L13 -25 L20 -26.5 L23 -23 L23 -6 L13 -3.8 L10 -5.3 Z','#f8f0d6','#746f61');
    shape('M13 -20 L23 -22.5 L23 -6 L13 -3.8 Z','#fff7e3');
    shape('M10 -20 L13 -18.3 L13 -3.8 L10 -5.3 Z','#a8b7b4');
    shape('M10 -20 L13 -25 L15 -22 L13 -18.3 Z','#dae2d7');
    shape('M13 -25 L20 -26.5 L23 -22.5 L13 -20 Z','#82b8c7');
    shape('M13 -25 L20 -26.5 L20 -25 L13 -23.6 Z','#f5f5de','#778e90');
    shape('M13 -15 L23 -17 L23 -9 L13 -7 Z','#458aaf');
    shape('M10 -16.6 L13 -15 L13 -7 L10 -8.4 Z','#366e8d');
    shape('M18.6 -14.5 Q22 -11.1 19 -10 Q16 -9.4 16.8 -11.7 Z','#fdf8dc');
  }
  function eggs() {
    oval(34,-7.5,9.1,2.2,-.20,'#88775680');
    for(const [x,y,tint] of [[37,-11.2,'#e7b97a'],[32.4,-10,'#ffdda0'],[27.9,-8.8,'#f5cc93']]){
      ctx.save();ctx.translate(x,y);
      shape('M-2.6 1 Q-3.7 -1 -2.2 -4.7 Q-.5 -8 1.5 -5.8 Q3.8 -2.6 2.8 .5 Q1.3 3 -2.6 1 Z',tint,'#9f7952');
      oval(-.8,-3.7,.7,1.25,.36,'#fff0c3');ctx.restore();
    }
    shape('M24 -8 L27.2 -7 L30 -8.6 L32 -8.2 L35 -9.8 L37 -9.3 L41 -11 L39.6 -7.6 L26.3 -4.5 Z','#a7af92','#687a6e');
  }
  function tomato(x,y,r) {
    ctx.save();ctx.translate(x,y);ctx.scale(r,r);
    oval(.6,1.1,5.6,1.4,-.19,'#876f526b');
    shape('M-5 -3 C-6 -7 -3.5 -9 -.6 -8.1 C3.3 -10 6 -7.5 5.3 -4 C4.8 .1 2.1 1.5 -.9 1 C-3.7 1 -5 .2 -5 -3 Z','#dc6344','#94543c');
    shape('M-4.6 -3 C-2.1 -.6 2.8 .3 5 -5 C5.2 -.9 2.1 1.2 -.9 1 C-3.1 1 -4.3 .4 -4.6 -3 Z','#bc503b');
    shape('M-.4 -8.2 L-2.5 -10 L-.1 -8.9 L1.8 -10.5 L1.3 -8.6 L3.5 -8.3 L1 -7.6 L.8 -6.5 L-.6 -7.6 L-2.8 -7.3 Z','#577645');
    oval(-2.5,-5.2,1.5,.85,-.66,'#ffb28a');ctx.restore();
  }
  function lunchBox() {
    oval(39,-8.8,8,2,-.22,'#8c796655');
    shape('M30 -16 L44 -19 L49 -16 L48 -9.8 L34.2 -6.8 L31 -8.6 Z','#ceaa7c','#88745e');
    shape('M34 -13 L48 -16 L48 -11 L34 -8 Z','#f3d3a1');
    shape('M30 -16.3 L44.3 -19.4 L49 -17 L49 -15.1 L34 -11.9 L30 -14.1 Z','#72a5a5','#617f80');
    shape('M31.2 -16.2 L44.1 -18.9 L47.2 -17.1 L34 -14.2 Z','#add0c1');
    shape('M38 -13.9 L41 -14.6 L41 -12.6 L38 -11.9 Z','#f4e8c2');
  }
  function greens() {
    oval(19,-6.1,9,2,-.22,'#7d805a6b');
    shape('M18 -5 C12 -7 9 -10 8 -14 C6 -16.4 9 -18 11 -17 C9 -21 13 -21.5 15 -19 C16 -23.5 19 -22.1 20 -19.4 C22 -22 25 -19.4 23 -16.6 C27 -18 28 -14.5 25 -12 Z','#69864a','#52683d');
    shape('M17 -5 C9 -9 8 -13 8.5 -15 C9.4 -17.8 12 -16.8 13 -14.8 C14.3 -19.4 17.2 -18.2 17.5 -15.8 C21 -18.4 23.4 -16 21.2 -13 L19 -6 Z','#93a957');
    shape('M14 -14 C15 -11.7 16.1 -8.4 18.2 -6.5 C20 -9.4 21.3 -10.8 23.7 -12.7 C22.3 -9.4 20.6 -5.1 18.4 -3.9 Q16.4 -3.3 15.5 -5.1 Z','#d4d490','#7d9458');
    shape('M10 -14 L15.8 -8 L12.7 -13 Z','#b2bd73');
  }
  function carrots() {
    oval(33,-8.3,8.1,1.8,-.22,'#81755560');
    for(const [x,y] of [[35,-13],[29,-10]]){
      ctx.save();ctx.translate(x,y);
      shape('M1 -2 L3 -6.5 L4 -4.2 L7 -7 L5.7 -3.6 L8 -4 L4 -.8 Z','#658248');
      shape('M1.8 -4 Q5 -5.6 5.8 -1.9 Q6 -.2 3.9 1 L-6.8 4.5 Q-8.7 5 -7.5 3.4 Z','#e58936','#a56b3d');
      shape('M-5 2.4 L.7 -1.8 L1.5 -1 L-5.4 3.2 Z','#f7b664');ctx.restore();
    }
  }
  const light=ctx.createLinearGradient(2,0,66,0);
  for(const [offset,color] of [[0,'#827f72'],[.08,'#aeaa96'],[.22,'#d1ccaf'],[.79,'#e8dcc1'],[1,'#a99d8a']])light.addColorStop(offset,color);
  ctx.fillStyle=light;ctx.fillRect(0,0,panel.width,panel.height);
  shelf(41,()=>{milk();eggs();});
  shelf(71,()=>{lunchBox();tomato(22,-6.5,.88);tomato(14.8,-4.4,1.05);});
  shelf(99,()=>{
    greens();carrots();
    shape('M7 -6 L62 -18 L62 -12 L7 0 Z','rgba(189,212,194,.28)','#a1b3a2');
    shape('M7 -6.4 L62 -18.4 L62 -17.4 L7 -5.4 Z','#d8e1c4');
  });
  return panel;
}
