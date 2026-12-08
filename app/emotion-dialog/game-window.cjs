const {spawn}=require('node:child_process');
const {createInterface}=require('node:readline');

function watchGameWindow({executable,window,screen,onChange,image='SlayTheSpire2'}){
 if(process.platform!=='win32')return;
 const handle=window.getNativeWindowHandle().readBigUInt64LE().toString();
 const watcher=spawn(executable,[image,handle],{windowsHide:true,stdio:['pipe','pipe','ignore']});
 const lines=createInterface({input:watcher.stdout});
 lines.on('line',line=>{
  if(window.isDestroyed())return;
  let rect;try{rect=JSON.parse(line);}catch{return;}
  if(rect===null)onChange(null);
  else if(['x','y','width','height'].every(k=>Number.isFinite(rect[k]))&&rect.width>0&&rect.height>0)
   onChange({...screen.screenToDipRect(null,rect),foreground:rect.foreground===true});
 });
 watcher.on('error',error=>console.warn('game_window_watch_unavailable',error.code));
 watcher.on('close',()=>{if(!window.isDestroyed())onChange(null);});
 window.once('closed',()=>watcher.stdin.end());
 return ()=>watcher.stdin.end();
}
module.exports={watchGameWindow};
