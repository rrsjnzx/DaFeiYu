// Small pixel acting marks stay readable even when a seated figure has her
// back to the camera. Only a pronounced facial accent gets one.
const accents={
  pleased:{color:'#ffc868',pixels:['......x.','.....xxx','..x...x.','.xxx....','xxxxx...','.xxx....','..x.....']},
  shy:{color:'#ed9aa3',pixels:['...x..x','..x..x.','.x..x..','x..x...']},
  hurt:{color:'#9dd8f2',pixels:['...x...','...xx..','..xxx..','.xxxxx.','.xxxxx.','..xxx..']},
  angry:{color:'#ee8072',pixels:['..x..x.','..x..x.','xxx..xx','.......','xx..xxx','.x..x..','.x..x..']},
  startled:{color:'#ffcf75',pixels:['.xx.','xxxx','xxxx','.xx.','.xx.','....','.xx.']},
};
export function createMoodAccent(){
  let key, source, goal, strength=0, opacity=0, last=performance.now();
  const stamps=new Map();
  function stamp(name){
    if(stamps.has(name))return stamps.get(name);
    const {pixels,color}=accents[name],art=document.createElement('canvas');
    art.width=10;art.height=10;
    const ink=art.getContext('2d');
    for(const [dx,dy,tone] of [[-1,0,'#525975'],[1,0,'#525975'],[0,-1,'#525975'],[0,1,'#525975'],[0,0,color]]){
      ink.fillStyle=tone;
      pixels.forEach((line,y)=>[...line].forEach((v,x)=>{if(v==='x')ink.fillRect(1+x+dx,1+y+dy,1,1);}));
    }
    stamps.set(name,art);return art;
  }
  return function draw(ctx,face,point,height){
    if(!face||!point)return;
    if(face!==source){
      source=face;
      const signals={angry:face.CheeckPuff,shy:face.key7,hurt:face.key2,
        startled:Math.max(0,face.ParamEyeLOpen-1)*3*face.ParamMouthOpenY,
        pleased:Math.max(0,face.ParamMouthForm)*face.ParamMouthOpenY};
      [goal,strength]=Object.entries(signals).sort((a,b)=>b[1]-a[1])[0];
      if(!(strength>.41))goal=null;
    }
    const now=performance.now(), gain=1-Math.exp(-(now-last)/135); last=now;
    if(!key||opacity<.04)key=goal;
    opacity+=((key===goal&&goal?Math.min(1,strength):0)-opacity)*gain;
    if(!key||opacity<.035)return;
    const unit=Math.max(1,Math.round(height/90)), img=stamp(key);
    ctx.save();ctx.globalAlpha=opacity;ctx.imageSmoothingEnabled=false;
    ctx.drawImage(img,Math.round(point[0]+height*.22),Math.round(point[1]-height*.85),img.width*unit,img.height*unit);
    ctx.restore();
  };
}
