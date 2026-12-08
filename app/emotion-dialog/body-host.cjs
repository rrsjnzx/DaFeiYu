const {randomUUID}=require('node:crypto');
// Electron owns observations; the shared work service owns model commands.
// Neither can turn a requested pose into a completed one without renderer ACK.
function bodyHost({body,desktop,ipcMain,trial}){
 const disconnectTouch=trial && require('./touch-host.cjs').connectTouch({desktop,ipcMain,trial});
 const session=randomUUID();let current=null,active=null,contactAt,lastContact,last=null,closed=false;
 const observe=()=>{
  if(!current||closed||desktop.pet.isDestroyed())return;
  const {x,y}=desktop.pet.getBounds();
  body.observe({session,at:new Date().toISOString(),...current,x,y,visible:desktop.pet.isVisible(),contactAt,lastContact,command:active?.id??last});
 };
 ipcMain.on('pet:body',(event,value)=>{
  if(!desktop.trustedPet(event)||!value||typeof value!=='object')return;
  if(value.type==='state'){
   if(!['home','outside'].includes(value.mode)||!['none','rubbed','held','falling','dizzy'].includes(value.contact)||typeof value.pose!=='string'||value.pose.length>24||typeof value.motion!=='string'||value.motion.length>24)return;
   if(value.contact!=='none'&&value.contact!==current?.contact){contactAt=new Date().toISOString();lastContact=value.contact;}
   current={mode:value.mode,pose:value.pose,motion:value.motion,contact:value.contact,...(typeof value.motionLabel==='string'&&value.motionLabel.length<=32?{motionLabel:value.motionLabel}:{}),...(typeof value.selection==='string'&&/^[a-z-]{1,24}$/.test(value.selection)?{selection:value.selection}:{})};
   if(value.renderer==='live2d'||value.renderer==='portrait'){
    current.renderer=value.renderer;
    const supported=['idle','home','nod','tilt','shake','wave'];
    current.availableActions=supported.filter(action=>Array.isArray(value.availableActions)&&value.availableActions.includes(action));
   }
   if(typeof value.error==='string')current.error=value.error.slice(0,160);
   observe();
  }else if(value.type==='done'&&active?.id===value.id&&['completed','interrupted','failed'].includes(value.state)){
   body.finish(active.id,value.state,typeof value.detail==='string'?value.detail.slice(0,160):undefined);last=active.id;active=null;observe();
  }
 });
 const timer=setInterval(()=>{
  observe();if(active&&Date.parse(active.expiresAt)<Date.now()){body.finish(active.id,'interrupted','body_execution_timeout');last=active.id;active=null;}
  if(!current||active||closed||current.contact!=='none')return;
  const next=body.next(session);if(next){active=next;desktop.pet.webContents.send('pet:command',next);}
 },200);timer.unref();
 return {close(){closed=true;disconnectTouch?.();clearInterval(timer);if(active)body.finish(active.id,'interrupted','desktop_closed');if(current)body.observe({session,...current,at:new Date(0).toISOString(),x:0,y:0,visible:false});}};
}
module.exports={bodyHost};
