import {EXIT_PHASES} from './pet-seam-data.mjs';
import {LANDING_FRAMES} from './pet-landing-data.mjs';
// One small pose graph for every entrance, sustained action and return. A
// requested pose never skips the current prop's put-away segment.
const clip=(file,label,after,extra={})=>({file,label,after,...extra});
export const MEDIA_SIZE=648;
const stride=(id,label,after,extra)=>clip(`quality-20261031/${id}.webm`,label,after,{
 ...extra,atlas:{file:`quality-20261031/${id}.png`,width:MEDIA_SIZE,height:MEDIA_SIZE,columns:4,
 count:{'walk-left':24,'walk-right':23,'walk-sneak-left':21,'walk-sneak-right':18}[id],fps:24}
});
export const MOTIONS={
 idle:clip('quality-20261031/idle.webm','倚窗休息','home', {hold:true}),
 'chin-in':clip('quality-20261031/chin-in.webm','轻轻托腮','chin'),
 chin:clip('quality-20261031/chin.webm','托腮望着你','chin',{hold:true}),
 'chin-out':clip('quality-20261031/chin-out.webm','放下手','home'),
 'read-in':clip('quality-20261031/read-in.webm','拿起书','read'),
 read:clip('quality-20261031/read.webm','翻阅资料姿势','read',{hold:true}),
 'read-out':clip('quality-20261031/read-out.webm','收好书','home'),
 'work-in':clip('quality-20261031/work-in.webm','打开电脑','work'),
 work:clip('quality-20261031/work.webm','在小窗里工作','work',{hold:true}),
 'work-out':clip('quality-20261031/work-out.webm','收好电脑','home'),
 'rice-in':clip('quality-20261031/rice-in.webm','端起白饭','rice'),
 rice:clip('quality-20261031/rice.webm','慢慢吃白饭','rice',{hold:true}),
 'rice-out':clip('quality-20261031/rice-out.webm','收好饭碗','home'),
 'melon-in':clip('quality-20261031/melon-in.webm','拿起一片西瓜','melon'),
 melon:clip('quality-20261031/melon.webm','慢慢吃瓜','melon',{hold:true}),
 'melon-out':clip('quality-20261031/melon-out.webm','收好西瓜','home'),
 stretch:clip('quality-20261031/stretch.webm','伸个舒服的懒腰','home'),
 nod:clip('quality-20261031/nod.webm','轻轻点头','home'),
 tilt:clip('quality-20261031/tilt.webm','好奇地歪头','home'),
 shake:clip('quality-20261031/shake.webm','轻轻摇头','home'),
 tidy:clip('quality-20261031/tidy.webm','理好额前头发','home'),
 'sleep-in':clip('quality-20261031/sleep-in.webm','慢慢趴在窗台','sleep'),
 sleep:clip('quality-20261031/sleep.webm','趴窗小睡','sleep',{hold:true}),
 'sleep-out':clip('quality-20261031/sleep-out.webm','揉揉眼睛醒来','home'),
 'sit-in':clip('quality-20261031/sit-in.webm','慢慢坐下','sit',{outside:true,bottom:-26}),
 sit:clip('quality-20261031/sit.webm','坐着轻晃双脚','sit',{outside:true,bottom:-26,hold:true}),
 'sit-out':clip('quality-20261031/sit-out.webm','起身站稳','outside',{outside:true,bottom:-26}),
 'crouch-in':clip('quality-20261031/crouch-in.webm','慢慢蹲下来','crouch',{outside:true,bottom:-26}),
 crouch:clip('quality-20261031/crouch.webm','蹲着歇一会儿','crouch',{outside:true,seated:true,bottom:-26,hold:true}),
 'crouch-out':clip('quality-20261031/crouch-out.webm','起身舒展双腿','outside',{outside:true,bottom:-26}),
 'nod-outside':clip('quality-20261031/nod-outside.webm','站着轻轻点头','outside',{outside:true,bottom:-26}),
 'tilt-outside':clip('quality-20261031/tilt-outside.webm','站着好奇歪头','outside',{outside:true,bottom:-26}),
 'shake-outside':clip('quality-20261031/shake-outside.webm','站着轻轻摇头','outside',{outside:true,bottom:-26}),
 'stretch-outside':clip('quality-20261031/stretch-outside.webm','站着伸个懒腰','outside',{outside:true,bottom:-26}),
 wave:clip('quality-20261031/wave.webm','笑着挥挥手','outside',{outside:true,bottom:-26}),
 'rub-home':clip('quality-20261031/rub-home.webm','舒服地蹭蹭','home',{reaction:true}),
 'rub-outside':clip('quality-20261031/rub-outside.webm','眯眼蹭蹭','outside',{outside:true,bottom:-26,reaction:true}),
 'rub-sit':clip('quality-20261031/rub-sit.webm','坐着眯眼蹭蹭','sit',{outside:true,seated:true,bottom:-26,reaction:true}),
 'held-in':clip('quality-20261031/held-in.webm','被提起时收拢双脚','outside',{outside:true,bottom:-26,reaction:true}),
 held:clip('quality-20261031/held.webm','被提起轻晃双脚','outside',{outside:true,bottom:-26,hold:true,reaction:true}),
 'held-out':clip('quality-20261031/held-out.webm','放下双脚轻轻站稳','outside',{outside:true,bottom:-26,reaction:true}),
 dizzy:clip('quality-20261031/dizzy.webm','坐下缓一缓再起身','outside',{outside:true,bottom:-26,reaction:true}),
 'dizzy-crouch':clip('quality-20261031/dizzy-crouch.webm','蹲着缓冲、晕一下再恢复','crouch',{outside:true,seated:true,bottom:-26,reaction:true}),
 'dizzy-sit':clip('quality-20261031/dizzy-sit.webm','坐着缓一缓','sit',{outside:true,seated:true,bottom:-26,reaction:true}),
 'dizzy-home':clip('quality-20261031/dizzy-home.webm','在窗内缩肩缓一缓','home',{reaction:true}),
 leave:clip('quality-20261031/leave.webm','从小窗爬出来','outside',{transition:'out',bottom:-26}),
 return:clip('edge-return-20261101/return.webm','扶窗跨腿回到小屋','home',{transition:'in',duration:217/24,bottom:-26}),
 outside:clip('quality-20261031/outside.webm','在外面站着休息','outside',{hold:true,bottom:-26}),
 'peek-left-in':clip('edge-return-20261101/peek-left-in.webm','躲到桌面左边缘','peek-left',{outside:true,bottom:-26,edge:{side:'left',enter:true}}),
 'peek-left':clip('edge-return-20261101/peek-left.webm','在桌面左边缘探头','peek-left',{outside:true,bottom:-26,hold:true}),
 'peek-left-out':clip('edge-return-20261101/peek-left-out.webm','从左边缘探出身子','outside',{outside:true,bottom:-26,edge:{side:'left',enter:false}}),
 'peek-right-in':clip('edge-return-20261101/peek-right-in.webm','躲到桌面右边缘','peek-right',{outside:true,bottom:-26,edge:{side:'right',enter:true}}),
 'peek-right':clip('edge-return-20261101/peek-right.webm','在桌面右边缘探头','peek-right',{outside:true,bottom:-26,hold:true}),
 'peek-right-out':clip('edge-return-20261101/peek-right-out.webm','从右边缘探出身子','outside',{outside:true,bottom:-26,edge:{side:'right',enter:false}}),
 'turn-left':clip('quality-20261031/turn-left.webm','转身向左','left',{outside:true,bottom:-26}),
 'walk-left':stride('walk-left','向左迈步','left',{step:'left',bottom:-26}),
 'stop-left':clip('quality-20261031/stop-left.webm','向左站定','outside',{outside:true,bottom:-26}),
 'turn-right':clip('quality-20261031/turn-right.webm','转身向右','right',{outside:true,bottom:-26}),
 'walk-right':stride('walk-right','向右迈步','right',{step:'right',bottom:-26}),
 'stop-right':clip('quality-20261031/stop-right.webm','向右站定','outside',{outside:true,bottom:-26}),
 'turn-sneak-left':clip('quality-20261031/turn-sneak-left.webm','悄悄看左边','sneak-left',{outside:true,bottom:-26}),
 'walk-sneak-left':stride('walk-sneak-left','向左偷偷挪步','sneak-left',{step:'left',distance:24,bottom:-26}),
 'stop-sneak-left':clip('quality-20261031/stop-sneak-left.webm','轻轻站定','outside',{outside:true,bottom:-26}),
 'turn-sneak-right':clip('quality-20261031/turn-sneak-right.webm','悄悄看右边','sneak-right',{outside:true,bottom:-26}),
 'walk-sneak-right':stride('walk-sneak-right','向右偷偷挪步','sneak-right',{step:'right',distance:24,bottom:-26}),
 'stop-sneak-right':clip('quality-20261031/stop-sneak-right.webm','轻轻站定','outside',{outside:true,bottom:-26})
};
export const POSES=['home','chin','read','work','rice','melon','sleep','outside','sit','crouch','peek-left','peek-right'];
export const GESTURES={stretch:{base:'home',outside:'stretch-outside'},wave:{base:'outside'},nod:{base:'home',outside:'nod-outside'},tilt:{base:'home',outside:'tilt-outside'},shake:{base:'home',outside:'shake-outside'},tidy:{base:'home'}};
export function gestureFor(action,outside){
 const gesture=GESTURES[action];
 return gesture?{base:outside&&gesture.outside?'outside':gesture.base,motion:outside&&gesture.outside?gesture.outside:action}:null;
}
export function recoveryMotion(pose,outside){
 return pose==='crouch'?'dizzy-crouch':pose==='sit'?'dizzy-sit':outside?'dizzy':'dizzy-home';
}
export function nextMotion(current,target){
 if(!POSES.includes(current)||!POSES.includes(target))throw Error('pet_pose_invalid');
 if(current===target)return current==='home'?'idle':current;
 if(current!=='home'&&current!=='outside')return current+'-out';
 const targetOutside=target==='outside'||MOTIONS[target]?.outside;
 if(current==='outside')return targetOutside?target+'-in':'return';
 return targetOutside?'leave':target+'-in';
}
// All outside and transition footage uses the same square camera stage.
// Only the speech anchor travels; neither body dimensions nor aspect animate.
export function motionGeometry(id){
 const outside=id==='outside'||MOTIONS[id]?.outside||MOTIONS[id]?.step||MOTIONS[id]?.transition;
 return {height:outside?324:175,width:outside?324:175};
}
export function speechHeight(id,seconds=0){
 const transition=MOTIONS[id]?.transition;
 if(transition){const t=Math.max(0,Math.min(1,transition==='in'?(6-seconds)/6:seconds/4));return 175+99*t;}
 if(id==='crouch'||id==='dizzy-crouch')return 218;
 if(id==='crouch-in')return 274-56*Math.min(1,seconds/(56/24));
 if(id==='crouch-out')return 218+56*Math.max(0,Math.min(1,(seconds-.5)/2.5));
 if(id==='sit'||MOTIONS[id]?.seated)return 206;
 if(id==='sit-in')return 274-68*Math.min(1,seconds/2.5);
 if(id==='sit-out')return 206+68*Math.max(0,Math.min(1,(seconds-3)/3));
 return id==='outside'||MOTIONS[id]?.outside||MOTIONS[id]?.step?274:175;
}
export const stepProgress=(seconds,duration=1)=>Math.max(0,Math.min(1,seconds/duration));
export function edgeExitStart(current,next,seconds){
 if(!/^peek-(left|right)$/.test(current)||next!==current+'-out')return 0;
 const phase=Math.floor(Math.max(0,seconds)*24)%120,sourceFrame=phase<=60?60+phase:180-phase;
 return (120-sourceFrame)/24;
}
// Continue the current movement to a nearby compatible pose, never rewind a
// hand/prop or wait a whole 15-second idle loop. The score is measured from
// actual RGBA footage, not an action-name rule or a generated pose.
export function holdExitDelay(id,next,seconds,duration){
 const phase=EXIT_PHASES[id],scores=phase?.targets[next];
 if(!scores||!Number.isFinite(duration)||duration<=0)return 0;
 const current=Math.max(0,seconds)*phase.fps,index=Math.floor(current)%phase.count;
 let best=0,bestScore=scores[index];
 for(let offset=1;offset<=(next.startsWith('turn-')?6:20);offset++){
  const score=scores[(index+offset)%phase.count]+offset*.12;
  if(score<bestScore-1.5){bestScore=score;best=offset;}
 }
 return best?Math.max(0,(Math.floor(current)+best-current)/phase.fps):0;
}
export function motionRate(id){
 if(id==='return')return 1.25;
 if(['nod-outside','tilt-outside','shake-outside','crouch-in','crouch-out'].includes(id))return 1.2;
 if(id==='stretch-outside')return 1.15;
 if(id==='dizzy-crouch'||id==='dizzy-sit')return 1.5;
 if(id.startsWith('turn-')||id.startsWith('stop-'))return id.includes('sneak')?1.8:1.55;
 if(MOTIONS[id]?.step)return 1.2;
 return id==='held-in'||id==='dizzy'?1.8:1;
}
export function landingPlayback(from,seconds,fallSeconds=0){
 const frames=LANDING_FRAMES[from],index=frames?.[Math.max(0,Math.min(frames.length-1,Math.floor(seconds*24)))];
 const start=(index??0)/24,remaining=23/24-start;
 return {start,rate:Math.max(1.8,Math.min(4,remaining/Math.max(.12,fallSeconds)))};
}
