import {createSpeech} from './speech.mjs';
import {windowDrag} from './window-drag.mjs';
import {petTouch,headContains} from './pet-touch.mjs';
import {createBodyLife} from './body-life.mjs';
import {createStrideMedia} from './stride-media.mjs';
import {MEDIA_SIZE,MOTIONS,gestureFor,recoveryMotion,nextMotion,motionGeometry,speechHeight,stepProgress,holdExitDelay,motionRate,landingPlayback,edgeExitStart} from './pet-motion.mjs';
const api=window.companionPet,root=document.querySelector('.pet'),portrait=document.querySelector('.portrait');
const toggle=document.getElementById('pet-toggle'),select=document.getElementById('pet-pose'),picture=document.getElementById('pet-image');
const bubble=document.getElementById('pet-speech'),speech=createSpeech(line=>{bubble.textContent=line;bubble.hidden=!line;});
const initial=await api.action('state');
let pose=initial.mode==='outside'?'outside':'home',wantedMode=initial.mode,selection='auto',working=initial.working===true;
let active=null,alive=true,frame,phase='',walkWanted=null,lastStep=-1;
let walkCycles=0,walkTime=0;
let motionStart=0;
let edgeGoal=null;
let edgeOffset=0,edgeTarget=0,edgeTravel=null;
let advanceHoldExit=null;
let interruptLift=null,drop=null;
let contact='none',physical='none',reaction=null,command=null,gesture=null,walkRemaining=0,releaseHold=null,touchReleased=null,touchCueTimer;
const life=createBodyLife();life.update(initial);
const stepButtons=['left','right'].map(direction=>document.getElementById('pet-'+direction));
const failed=new Set(),videos=new Map();
// Keep one compositor surface for videos and stride atlases. Decoded video
// callbacks alone do not guarantee a newly visible video layer was painted.
const surface=document.createElement('canvas'),surfaceContext=surface.getContext('2d',{alpha:true});
surface.width=MEDIA_SIZE;surface.height=MEDIA_SIZE;surface.style.zIndex='2';surface.setAttribute('aria-label','大肥鱼的身体');
surfaceContext.globalCompositeOperation='copy';surfaceContext.imageSmoothingEnabled=true;surfaceContext.imageSmoothingQuality='high';
windowDrag(api.drag,'.speech,nav');
const stridePose=()=>['left','right','sneak-left','sneak-right'].includes(pose);
const outsidePose=()=>pose==='outside'||!!MOTIONS[pose]?.outside||stridePose();
const report=()=>api.body?.({type:'state',mode:outsidePose()?'outside':'home',pose,motion:phase,motionLabel:MOTIONS[phase]?.label,selection,contact:physical!=='none'?physical:contact});
const finishCommand=state=>{if(command)api.body?.({type:'done',id:command.id,state});command=null;};
const interrupt=()=>{finishCommand('interrupted');if(gesture){selection=gesture.selection;wantedMode=outsidePose()?'outside':'home';gesture=null;}walkWanted=null;walkRemaining=0;walkCycles=1;if(active&&MOTIONS[phase]?.step)active.loop=false;api.step('end');releaseHold?.();};
const wake=()=>{touchReleased?.();touchReleased=null;};
const touchCue=document.createElement('span');touchCue.className='touch-cue';touchCue.textContent='♡';touchCue.setAttribute('aria-hidden','true');
petTouch(portrait,{drag:api.drag,interrupt,
 isHead:e=>headContains(e,(active?surface:picture).getBoundingClientRect(),phase==='sit'||MOTIONS[phase]?.seated?'seated':outsidePose()?'outside':'home'),
 preview:(pressed,e)=>{
  if(pressed){const r=portrait.getBoundingClientRect();portrait.style.setProperty('--touch-x',e.clientX-r.left+'px');portrait.style.setProperty('--touch-y',e.clientY-r.top+'px');clearTimeout(touchCueTimer);root.dataset.petting='true';}
  else {clearTimeout(touchCueTimer);touchCueTimer=setTimeout(()=>{delete root.dataset.petting;},contact==='held'?0:650);}
 },contact:value=>{
 contact=value;life.touch();root.dataset.contact=value;
 // Resolve against the pose reached after any in-flight entrance/exit, rather
 // than remembering a standing reaction while the body is still sitting down.
 if(value==='rubbed'&&!phase.startsWith('rub-'))reaction='rub';
 if(value==='held'){delete root.dataset.petting;physical='none';drop=null;reaction=null;warm('held-out');releaseHold?.();wake();if(!MOTIONS[phase]?.hold)active?.pause();}
 else {
  // The host's falling/landed event carries the actual drop height. Do not
  // start a blind, full-length landing tail before that event arrives.
  if(!['held-in','held'].includes(phase))releaseHold?.();
  wake();if(active&&!document.hidden&&!active.ended)void active.play().catch(()=>{});
 }
 report();
}});
api.onPhysical?.(value=>{
 if(value.phase==='placed'){
  const peeking=!!edgeGoal||selection.startsWith('peek-')||pose.startsWith('peek-');
  interrupt();edgeGoal=null;if(peeking){wantedMode='outside';selection='outside';select.value=selection;}releaseHold?.();showState();return;
 }
 if(value.phase==='falling'){
  contact='none';physical='falling';root.dataset.contact='falling';
  drop={from:phase,time:active?.currentTime??0,endsAt:performance.now()+Math.sqrt(value.height/1200)*1000};
  if(value.height>=130)warm(recoveryMotion(pose,outsidePose()));
  interruptLift?.();if(phase==='held')releaseHold?.();
 }
 if(value.phase==='landed'){
  drop??={from:phase,time:active?.currentTime??0,endsAt:performance.now()};
  physical=value.hard?'dizzy':'none';root.dataset.contact=physical;
  if(value.hard)reaction='dizzy';
  interruptLift?.();
  releaseHold?.();wake();if(active&&!active.ended)void active.play().catch(()=>{});
 }
 report();
});
api.onCommand?.(value=>{
 if(!value||command)return;
 const brief=gestureFor(value.action,outsidePose());
 if(brief)gesture={...brief,resume:target(),mode:wantedMode,selection,played:false};
 command=value;walkRemaining=/^(walk|sneak)-/.test(value.action)?value.steps:0;walkWanted=walkRemaining?value.action.replace(/^walk-/,''):null;
 wantedMode=brief?brief.base:walkWanted||value.action==='outside'||MOTIONS[value.action]?.outside?'outside':'home';
 if(!brief){selection=['chin','read','work','rice','melon','sleep','sit','crouch','peek-left','peek-right'].includes(value.action)?value.action:'auto';life.choose(value.action);select.value=selection;}
 // Choosing the current sustained activity is an acknowledgement, not a seek
 // back to its first frame. Conversation must not interrupt ongoing breathing.
 if(!brief&&!walkWanted&&!reaction&&contact==='none'&&physical==='none'&&MOTIONS[phase]?.hold&&pose===target()){
  finishCommand('completed');showState();return;
 }
 releaseHold?.();showState();
});
api.onSpeech(({text,opening})=>speech.say(text,opening));
api.onActivity(value=>{working=value.working===true;life.update(value);root.dataset.expression=life.expression();if(selection==='auto'&&!command&&!contact.includes('held')&&wantedMode==='home'&&pose!==target())releaseHold?.();});
const lifeTimer=setInterval(()=>{
 if(!alive||document.hidden||contact!=='none'||physical!=='none'||command||selection!=='auto')return;
 if(wantedMode==='home'){if(pose!==target())releaseHold?.();}
 else if(pose==='outside'&&!walkWanted&&!walkRemaining){const direction=life.step();if(direction){walkWanted='sneak-'+direction;walkRemaining=1;releaseHold?.();}}
},500);
for(const [id,motion] of Object.entries(MOTIONS)){
 const video=motion.atlas?createStrideMedia(document,motion.atlas):document.createElement('video');
 video.muted=true;video.playsInline=true;video.preload=id.startsWith('rub-')||id==='held-out'||id==='dizzy'?'auto':'metadata';if(!motion.atlas)video.src='../../assets/window-life/'+motion.file;
 video.setAttribute('aria-label',motion.label);portrait.append(video);videos.set(id,video);
}
portrait.append(surface);portrait.append(touchCue);
function showState(){
 const mode=outsidePose()?'outside':'home';root.dataset.mode=mode;
 root.dataset.edge=pose.startsWith('peek-')?pose.slice(5):MOTIONS[phase]?.edge?.side??'';
 picture.src=mode==='outside'?'skin/pet-outside.png':'skin/pet-home.png';
 picture.alt=mode==='outside'?'出来玩的大肥鱼':'小窗里的大肥鱼';
 toggle.textContent=wantedMode!==mode?(wantedMode==='outside'?'出窗中…':'回窗中…'):(mode==='outside'?'回小窗':'出来');
 toggle.disabled=wantedMode!==mode;
 for(const button of stepButtons){button.hidden=mode!=='outside';button.disabled=!!walkWanted||!!MOTIONS[phase]?.step||wantedMode!=='outside';}
 root.dataset.pose=pose;root.dataset.motion=phase;
 if(!MOTIONS[phase]?.transition)root.style.setProperty('--portrait-height',mode==='outside'?'274px':'175px');
 report();
}
function available(target){return !failed.has(target+'-in')&&!failed.has(target)&&!failed.has(target+'-out');}
function target(){
 if(gesture)return gesture.played?gesture.resume:gesture.base;
 if(wantedMode==='outside')return ['sit','crouch','peek-left','peek-right'].includes(selection)&&!walkWanted&&!walkRemaining?selection:'outside';
 if(command)return ['chin','read','work','rice','melon','sleep'].includes(command.action)?command.action:'home';
 const desired=selection==='auto'?life.target():selection;
 return available(desired)?desired:'home';
}
function ready(video){
 if(video.error)return Promise.reject(Error('pet_media_failed'));
 if(video.readyState>=2)return Promise.resolve();
 return new Promise((resolve,reject)=>{
  const finish=error=>{clearTimeout(timer);video.removeEventListener('loadeddata',loaded);video.removeEventListener('error',bad);error?reject(error):resolve();};
  const loaded=()=>finish(),bad=()=>finish(Error('pet_media_failed'));
  const timer=setTimeout(()=>finish(Error('pet_media_timeout')),12000);
  video.addEventListener('loadeddata',loaded,{once:true});video.addEventListener('error',bad,{once:true});
  // Chromium may defer decoding an opacity-zero preload until playback starts.
  // Waiting for loadeddata before requesting play deadlocks that optimization.
  void video.play().then(loaded,bad);
 });
}
function warm(id){
 const media=videos.get(id);if(!media||media===active||media.readyState>=2)return;
 void ready(media).then(()=>{if(media!==active){media.pause();media.currentTime=0;}}).catch(()=>{});
}
function sizeFrame(){
 if(active){const motion=MOTIONS[phase];root.style.setProperty('--portrait-height',speechHeight(phase,active.currentTime)+'px');if(picture.hidden)paint(active,phase);
  if(motion?.step&&!active.paused){
   if(active.currentTime<walkTime-.1){api.step('progress',1);api.step('end');walkCycles--;active.loop=walkCycles>1;api.step('start',{direction:motion.step,distance:motion.distance??56});lastStep=-1;}
   walkTime=active.currentTime;const progress=stepProgress(active.currentTime,active.duration||1);if(progress-lastStep>=.02){lastStep=progress;api.step('progress',progress);}
  }
  if(motion?.edge&&!active.paused&&edgeTravel){const t=stepProgress(active.currentTime-motionStart,(active.duration||1)-motionStart),smooth=t*t*(3-2*t);edgeOffset=edgeTravel.from+(edgeTravel.to-edgeTravel.from)*smooth;}
  advanceHoldExit?.();
 }
 if(alive)frame=requestAnimationFrame(sizeFrame);
}
function paint(media,id){
 if(media.readyState<2)return false;
 try{
  // One successful copy replaces the pixels. Never clear the last body before
  // drawing, including on a decoder failure or a delayed next frame.
  surfaceContext.drawImage(media,0,0,MEDIA_SIZE,MEDIA_SIZE);
  const motion=MOTIONS[id],{height,width}=motionGeometry(id);
  surface.style.height=height*(motion.scale??1)+'px';surface.style.width=width+'px';surface.style.bottom=(motion.bottom??0)+'px';
  surface.style.left=`calc(50% + ${edgeOffset}px)`;
  return true;
 }catch{return false;}
}
async function play(id,repeats=1,options={}){
 const video=videos.get(id),previous=active;
 const start=options.start??edgeExitStart(phase,id,previous?.currentTime??0);video.playbackRate=options.rate??motionRate(id);
 const continuing=previous===video&&MOTIONS[id].hold&&!video.ended;
 const motion=MOTIONS[id],geometry=motionGeometry(id);video.style.height=geometry.height*(motion.scale??1)+'px';video.style.width=geometry.width+'px';video.style.bottom=(motion.bottom??0)+'px';
 // Keep the previous take moving while the next asset loads. No timed still
 // frame between actions, or blank flash when a decoder starts late.
 if(previous?.ended&&MOTIONS[phase]?.hold){previous.loop=true;previous.currentTime=0;void previous.play().catch(()=>{});}
 await ready(video);video.loop=!!motion.hold||(!!motion.step&&repeats>1);
 // Preload can have started decoding an old position. Keep the prior surface
 // visible until the actual seek has finished, rather than flashing that frame.
 if(!continuing&&Math.abs(video.currentTime-start)>.001&&typeof video.seeking==='boolean'){
  video.pause();await new Promise((resolve,reject)=>{
   const done=()=>{clearTimeout(timer);video.removeEventListener('seeked',done);video.removeEventListener('error',bad);resolve();};
   const bad=()=>{clearTimeout(timer);video.removeEventListener('seeked',done);video.removeEventListener('error',bad);reject(Error('pet_media_seek_failed'));};
   const timer=setTimeout(bad,12000);video.addEventListener('seeked',done,{once:true});video.addEventListener('error',bad,{once:true});video.currentTime=start;
  });
 }else if(!continuing)video.currentTime=start;
 const ended=new Promise((resolve,reject)=>{
  const cleanup=()=>{video.removeEventListener('ended',done);video.removeEventListener('error',bad);releaseHold=null;advanceHoldExit=null;interruptLift=null;};
  const done=()=>{cleanup();resolve();},bad=()=>{cleanup();reject(Error('pet_media_failed'));};
  video.addEventListener('ended',done,{once:true});video.addEventListener('error',bad,{once:true});
  if(id==='held-in'||id==='held')interruptLift=done;
  if(motion.hold){
   let requested=false,exitingTo='',remaining=0,lastTime=video.currentTime;
   releaseHold=id==='held'?done:()=>{
    if(requested)return;requested=true;
    // Input handlers update their target after interrupt(). Resolve that target
    // at the end of the event, so a changed selection cannot use a stale exit.
    queueMicrotask(()=>{
     requested=false;if(releaseHold===null)return;
     if(contact==='held'){done();return;}
     const next=reaction?(reaction==='dizzy'?recoveryMotion(pose,outsidePose()):pose==='crouch'?'crouch-out':pose!=='home'&&!outsidePose()?nextMotion(pose,'home'):pose==='sit'?'rub-sit':outsidePose()?'rub-outside':'rub-home')
      :gesture&&!gesture.played&&pose===gesture.base?gesture.motion
      :pose==='outside'&&walkWanted?'turn-'+walkWanted:nextMotion(pose,target());
     if(next===id){advanceHoldExit=null;exitingTo='';return;}
     if(exitingTo===next)return;
     exitingTo=next;remaining=holdExitDelay(id,next,video.currentTime,video.duration);lastTime=video.currentTime;
     if(remaining<=0){done();return;}
     const upcoming=videos.get(next);
     if(upcoming&&upcoming.readyState<2)void ready(upcoming).then(()=>{if(active!==upcoming)upcoming.pause();}).catch(()=>{});
     advanceHoldExit=()=>{
      const now=video.currentTime,delta=now>=lastTime?now-lastTime:video.duration-lastTime+now;
      lastTime=now;remaining-=Math.max(0,delta);if(remaining<=.001)done();
     };
    });
   };
  }
 });
 const decoded=video.requestVideoFrameCallback?new Promise(resolve=>video.requestVideoFrameCallback(resolve)):Promise.resolve();
 await video.play();
 // Reveal only a decoded first frame. The old decoded frame remains on top
 // during seek/loading, so neither a blank alpha frame nor the old last pose flashes.
 await decoded;
 // A fast drag can end while the lifting take is still decoding. Showing
 // that stale first lift frame now would replay the grab after the drop.
 if((id==='held-in'||id==='held')&&contact!=='held'&&drop){
  interruptLift?.();video.pause();pose='outside';await ended;return;
 }
 if(!paint(video,id))throw Error('pet_frame_unavailable');
 phase=id;active=video;motionStart=start;showState();picture.hidden=true;surface.classList.add('visible');
 if(id.startsWith('turn-')||motion.step)warm('stop-'+motion.after);
 if(motion.step){walkCycles=repeats;walkTime=0;lastStep=-1;api.step('start',{direction:motion.step,distance:motion.distance??56});}
 if(motion.edge)edgeTravel={from:edgeOffset,to:motion.edge.enter?edgeTarget:0};
 if(previous&&previous!==video)previous.pause();
 // A contact/selection can change while the first frame is decoding. Reconcile
 // current state after installing the hold callback, instead of losing release.
 if(motion.hold){
  const held=contact==='held';
  if(id==='held'?!held:held||!!reaction||!!walkWanted||pose!==target())releaseHold?.();
 }
 try{await ended;if(motion.step)api.step('progress',1);if(motion.edge&&edgeTravel)edgeOffset=edgeTravel.to;}finally{if(motion.step)api.step('end');if(motion.edge)edgeTravel=null;}
}
async function run(){
 while(alive){
  if(contact==='held'||(physical==='falling'&&!outsidePose())){
   if(outsidePose()&&!['sit','crouch','peek-left','peek-right'].includes(pose)&&!failed.has('held')){
    const id=phase==='held'||phase==='held-in'||failed.has('held-in')?'held':'held-in';
    try{await play(id);}catch(error){failed.add(id);console.warn('pet_reaction_failed',id,error?.message);}
   }
   else {
    // Carrying the room or seated body must not freeze its breathing. Keep an
    // existing sustained take running, and resume that same phase on release.
    if(!MOTIONS[phase]?.hold)active?.pause();
    await new Promise(resolve=>touchReleased=resolve);
   }
   if(!alive)return;continue;
  }
  if(phase==='held'||phase==='held-in'){
   const landing=drop??{from:phase,time:active?.currentTime??0,endsAt:performance.now()};
   try{await play('held-out',1,landingPlayback(landing.from,landing.time,Math.max(0,(landing.endsAt-performance.now())/1000)));}catch(error){failed.add('held-out');phase='outside';console.warn('pet_reaction_failed','held-out',error?.message);}
   drop=null;
   pose='outside';showState();continue;
  }
  if(physical==='falling'){
   // The feet can settle just before the native floor is reached. Keep their
   // last decoded pose for this brief remainder, rather than lifting again.
   await new Promise(resolve=>touchReleased=resolve);continue;
  }
  if(reaction){
   if(pose.startsWith('peek-')){
    const exit=nextMotion(pose,'outside');
    try{await play(exit);}catch(error){failed.add(exit);}
    pose='outside';edgeGoal=null;showState();continue;
   }
   // Touch has no crouched take yet, so it stands and resumes. Landing must
   // stay in the posture that actually fell; never insert a stand-up first.
   if(pose==='crouch'&&reaction==='rub'){
    const exit=nextMotion(pose,'outside');
    try{await play(exit);pose='outside';showState();}catch(error){failed.add(exit);pose='outside';}
    continue;
   }
   // Lower the chin-resting hand or put away a prop before the empty-handed
   // touch take. The immediate heart cue does not replace that physical path.
   if(!outsidePose()&&pose!=='home'){
    const exit=nextMotion(pose,'home');
    try{await play(exit);pose='home';showState();}catch(error){failed.add(exit);pose='home';}
    continue;
   }
   const id=reaction==='rub'?(pose==='sit'?'rub-sit':outsidePose()?'rub-outside':'rub-home'):recoveryMotion(pose,outsidePose());reaction=null;
   try{await play(id);}catch(error){failed.add(id);console.warn('pet_reaction_failed',id,error?.message);}
   if(contact==='rubbed'&&id.startsWith('rub-')&&!failed.has(id))reaction='rub';
   if(physical==='dizzy'){physical='none';root.dataset.contact=contact;report();}
   continue;
  }
  if(document.hidden){await new Promise(resolve=>document.addEventListener('visibilitychange',resolve,{once:true}));continue;}
  const desired=target();
  if(pose==='outside'&&desired.startsWith('peek-')&&!walkWanted&&!walkRemaining&&edgeGoal!==desired){
   const plan=await api.action('edge-plan',desired.slice(5));
   if(!plan||!Number.isInteger(plan.steps)){finishCommand('failed');selection='outside';showState();continue;}
   edgeGoal=desired;edgeTarget=plan.offset;walkRemaining=plan.steps;walkWanted=plan.steps?plan.direction:null;
  }
  if(gesture&&!gesture.played&&pose===gesture.base){
   const current=gesture;
   try{await play(current.motion);}catch(error){failed.add(current.motion);finishCommand('failed');wantedMode=current.mode;selection=current.selection;gesture=null;showState();continue;}
   // A real touch can cancel the gesture while the video is playing.
   if(gesture===current){current.played=true;wantedMode=current.mode;selection=current.selection;select.value=selection;
    if(pose===target()){finishCommand('completed');gesture=null;}showState();}
   continue;
  }
  const id=stridePose()?(wantedMode==='outside'&&walkRemaining>0?'walk-':'stop-')+pose:pose==='outside'&&wantedMode==='outside'&&walkWanted?'turn-'+walkWanted:nextMotion(pose,target()),motion=MOTIONS[id];
  const repeats=motion.step?Math.max(1,walkRemaining):1;
  if(motion.step){walkRemaining=0;walkWanted=null;}
  try{
   await play(id,repeats);if(!alive)return;pose=motion.after;
   if(motion.edge&&!motion.edge.enter)edgeGoal=null;
   if(motion.transition)await api.action('mode',pose==='outside'?'outside':'home');
   if(command&&(!gesture||gesture.played)&&pose===target()&&!walkWanted&&!walkRemaining){finishCommand('completed');gesture=null;}
   showState();
  }catch(error){
   console.warn('pet_motion_failed',id,error?.message??String(error));
   videos.get(id).classList.remove('visible');
   failed.add(id);toggle.title='这段动作暂时无法播放，可以先换个姿态。';
   // Failed media cannot commit an exit or endlessly retry the same asset.
   wantedMode=outsidePose()?'outside':'home';selection=wantedMode;select.value=selection;gesture=null;finishCommand('failed');
   if(pose!=='home'&&pose!=='outside'&&id.endsWith('-out'))pose=outsidePose()?'outside':'home';
   showState();
   if(id==='idle'||id==='outside'){
    picture.hidden=false;picture.classList.add('breathing-fallback');surface.classList.remove('visible');
    await new Promise(resolve=>{
     const wake=()=>{select.removeEventListener('change',wake);toggle.removeEventListener('click',wake);resolve();};
     select.addEventListener('change',wake);toggle.addEventListener('click',wake);
    });
   }
  }
 }
}
toggle.onclick=()=>{interrupt();wantedMode=outsidePose()?'home':'outside';selection='auto';select.value=selection;life.choose(wantedMode);showState();};
for(const [index,direction] of ['left','right'].entries())stepButtons[index].onclick=()=>{interrupt();walkWanted=direction;walkRemaining=1;showState();};
select.onchange=()=>{interrupt();selection=select.value;if(selection!=='auto')wantedMode=selection==='outside'||MOTIONS[selection]?.outside?'outside':'home';showState();};
document.getElementById('pet-chat').onclick=()=>api.action('chat');
document.addEventListener('visibilitychange',()=>{if(document.hidden)active?.pause();else if(active&&!active.ended&&(MOTIONS[phase]?.hold||contact!=='held'))void active.play().catch(()=>{});});
window.addEventListener('beforeunload',()=>{alive=false;clearInterval(lifeTimer);clearTimeout(touchCueTimer);touchReleased?.();finishCommand('interrupted');speech.stop();cancelAnimationFrame(frame);api.step('end');for(const video of videos.values())video.pause();},{once:true});
showState();sizeFrame();void run();
