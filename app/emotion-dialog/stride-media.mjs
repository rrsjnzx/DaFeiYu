// A short walking loop is decoded once as an atlas. It implements the same
// media contract as video, so pose transitions, touch and physics stay shared.
// Repeating a stride never seeks a decoder or replaces the visible surface.
export function createStrideMedia(document,atlas,{ImageType=Image,now=()=>performance.now(),raf=requestAnimationFrame,caf=cancelAnimationFrame,EventType=Event}={}){
 const canvas=document.createElement('canvas'),context=canvas.getContext('2d',{alpha:true});
 canvas.width=atlas.width;canvas.height=atlas.height;context.globalCompositeOperation='copy';
 const image=new ImageType();let time=0,rate=1,paused=true,ended=false,ready=0,error=null,frame,lastTick=0,lastIndex=-1,nextCallback=0;
 const callbacks=new Map(),duration=atlas.count/atlas.fps;
 const draw=()=>{const index=Math.min(atlas.count-1,Math.floor(time*atlas.fps));if(index===lastIndex)return;lastIndex=index;
  context.drawImage(image,index%atlas.columns*atlas.width,Math.floor(index/atlas.columns)*atlas.height,atlas.width,atlas.height,0,0,atlas.width,atlas.height);
 };
 const loaded=new Promise((resolve,reject)=>{
  image.onload=()=>{ready=2;draw();canvas.dispatchEvent(new EventType('loadeddata'));resolve();};
  image.onerror=()=>{error={code:4};canvas.dispatchEvent(new EventType('error'));reject(Error('stride_atlas_failed'));};
 });void loaded.catch(()=>{});
 image.src='../../assets/window-life/'+atlas.file;
 const tick=stamp=>{
  frame=null;if(paused)return;time+=Math.min(.1,Math.max(0,(stamp-lastTick)/1000))*rate;lastTick=stamp;
  if(time>=duration){if(canvas.loop)time%=duration;else{time=duration;paused=true;ended=true;}}
  draw();const pending=[...callbacks.values()];callbacks.clear();for(const callback of pending)callback(stamp,{mediaTime:time});
  if(ended)canvas.dispatchEvent(new EventType('ended'));else frame=raf(tick);
 };
 Object.defineProperties(canvas,{
  currentTime:{get:()=>time,set:value=>{time=Math.max(0,Math.min(duration,Number(value)||0));ended=false;lastIndex=-1;lastTick=now();if(ready)draw();}},
  duration:{get:()=>duration},paused:{get:()=>paused},ended:{get:()=>ended},readyState:{get:()=>ready},error:{get:()=>error},
  playbackRate:{get:()=>rate,set:value=>{if(Number.isFinite(value)&&value>0)rate=Math.min(4,value);}}
 });
 canvas.loop=false;canvas.play=async()=>{await loaded;if(!paused)return;if(ended){time=0;ended=false;}paused=false;lastTick=now();draw();if(frame===undefined||frame===null)frame=raf(tick);};
 canvas.pause=()=>{paused=true;if(frame!==undefined&&frame!==null)caf(frame);frame=null;};
 canvas.requestVideoFrameCallback=callback=>{const id=++nextCallback;callbacks.set(id,callback);return id;};
 canvas.cancelVideoFrameCallback=id=>callbacks.delete(id);
 return canvas;
}
