// A lift has a stable floor captured at pointer-down. Only the native host
// changes screen coordinates; renderer timing and model calls cannot delay it.
function createPetPhysics({bounds,area,move,notify,settled,now=Date.now,tick=setInterval,untick=clearInterval}){
 let held=null,fall=null,timer=null;
 const stop=()=>{if(timer!==null)untick(timer);timer=null;fall=null;};
 const fit=(x,y)=>{const b=bounds(),a=area(b);return {x:Math.round(Math.max(a.x,Math.min(x,a.x+a.width-b.width))),y:Math.round(Math.max(a.y,Math.min(y,a.y+a.height-b.height)))};};
 const place=(x,y)=>{const p=fit(x,y);move(p.x,p.y);};
 return {
  get busy(){return !!held||!!fall;},
  start(point){const b=bounds(),floor=fall?.floor??b.y;stop();held={point,bounds:b,floor};notify({phase:'held'});},
  move(point){if(held)place(held.bounds.x+point.x-held.point.x,held.bounds.y+point.y-held.point.y);},
  release(){
   if(!held)return;const b=bounds(),floor=fit(b.x,held.floor).y,distance=Math.max(0,floor-b.y);held=null;
   if(distance<2){place(b.x,floor);notify({phase:'landed',height:0,hard:false});settled();return;}
   fall={x:b.x,y:b.y,floor,start:now(),height:distance};notify({phase:'falling',height:distance});
   timer=tick(()=>{
    if(!fall)return;const f=fall,seconds=Math.max(0,now()-f.start)/1000;
    const y=Math.min(f.floor,f.y+1200*seconds*seconds);place(f.x,y);
    if(y>=f.floor){const height=f.height;stop();notify({phase:'landed',height,hard:height>=130});settled();}
   },16);timer?.unref?.();
  },
  cancel(){held=null;stop();},
  close(){held=null;stop();}
 };
}
module.exports={createPetPhysics};
