import {turnDuration,turnFrame} from './facing.mjs';

const CYCLES=[4.2,4.55,3.95,4.35];
const CYCLE_SPAN=CYCLES.reduce((sum,n)=>sum+n,0);
const BLINK_INTERVALS=[6.2,8.1,5.6,7.4,8.7,6.8];
const BLINK_STARTS=BLINK_INTERVALS.map((_,i)=>BLINK_INTERVALS.slice(0,i+1).reduce((sum,n)=>sum+n,0));
const BLINK_SPAN=BLINK_STARTS.at(-1);
const ENTER_SECONDS=1.05,EXIT_SECONDS=.18;
const CHANNELS=['lift','expand','sway','hair','tail','blink'];
const clamp=t=>Math.max(0,Math.min(1,t));
const smooth=t=>{t=clamp(t);return t*t*t*(t*(6*t-15)+10);};
const zero=()=>Object.fromEntries(CHANNELS.map(key=>[key,0]));

// Registered directly against the approved front drawing, in the same 288px cell as the gait.
const FRONT_RIG={anchor:[144,270],head:[144,110],neckY:152,hipY:209,headFollow:.7,
  tail:{center:[211,230],radius:[34,25]}};
export function drawStanding(surface,ctx,{walk,turn,front},rect,row,rig,pose){
  if(pose.turn){
    const frame=pose.turn;
    surface.draw(ctx,frame.sheet==='walk'?walk:turn,{...rect,sx:frame.column*288,sy:frame.row*288,sw:288,sh:288});
    return;
  }
  const key=row<2?pose.frontView:'diagonal',direct=key==='front',pivot=key==='pivot';
  surface.draw(ctx,direct?front:pivot?turn:walk,{...rect,sx:0,sy:direct||pivot?0:row*288,sw:288,sh:288},
    {rig:direct?FRONT_RIG:rig,motion:pose.motion});
}

// Quintic arcs meet at zero velocity and acceleration. Cycle length changes do
// not insert a hold or exchange a drawing; they only change the next breath.
function breathAt(seconds){
  let local=((seconds%CYCLE_SPAN)+CYCLE_SPAN)%CYCLE_SPAN,index=0;
  while(index<CYCLES.length-1&&local>=CYCLES[index])local-=CYCLES[index++];
  const phase=local/CYCLES[index];
  return phase<.36?smooth(phase/.36):1-smooth((phase-.36)/.64);
}

function blinkAt(elapsed){
  if(elapsed<BLINK_STARTS[0])return 0;
  const cycle=Math.floor(elapsed/BLINK_SPAN),local=elapsed-cycle*BLINK_SPAN;
  let age=cycle>0&&local<.26?local:Infinity;
  for(const start of BLINK_STARTS){
    const candidate=local-start;
    if(candidate>=0&&candidate<.26){age=candidate;break;}
  }
  if(age<.085)return smooth(age/.085);
  if(age<.12)return 1;
  return age<.26?1-smooth((age-.12)/.14):0;
}

// Source-space values refer to the existing 288px whole-body drawing. The
// renderer owns contact anchors and local mesh weights; no texture is loaded.
export function createIdlePlayer(){
  let state=null,clockOrigin=null;
  let smileCue=null;
  function smileAt(now){
    if(!smileCue)return 0;
    const t=Math.max(0,now-smileCue.start);
    if(t>=2.6)return 0;
    if(t<.4)return smileCue.from+(smileCue.level-smileCue.from)*smooth(t/.4);
    return smileCue.level*(1-smooth((t-1.35)/1.25));
  }
  function smile(now,level){
    smileCue={start:now,from:smileAt(now),level};
  }
  function clockAt(now){
    if(clockOrigin===null)clockOrigin=now;
    return Math.max(0,now-clockOrigin);
  }
  function bodyMotion(time,seated=false,moving=false,holding=false){
    const level=breathAt(time),amplitude=1+.04*Math.sin(time*Math.PI*2/29);
    // Shoulders lead the breath; head movement is attenuated by the surface
    // weights. Seated support and hands at the lap must remain quiet.
    // At the actual 128px character height, the former 1.65-source-pixel
    // inhale became less than half a displayed pixel. Keep the contact fixed
    // and give the upper body a visible, slow ~2px breath instead.
    const posture=seated?.88:holding?.42:1,secondary=seated?.66:1,activity=moving?.24:1;
    return {
      lift:4.8*level*amplitude*posture*activity,
      expand:.014*level*posture*activity,
      sway:moving||holding?0:.17*Math.sin(time*Math.PI*2/19)*secondary,
      // Small secondary motion has its own cadence. Hair and tail no longer
      // both expand on every inhale as though the whole sprite were pumping.
      hair:holding?0:(.44*Math.sin(time*Math.PI*2/7.7)+.18*(breathAt(time-.28)-.5))*secondary,
      tail:holding?0:(.63*Math.sin(time*Math.PI*2/10.6+.4)+.20*Math.sin(time*Math.PI*2/17.3))*secondary,
      blink:0
    };
  }
  function motionAt(now){
    const elapsed=Math.max(0,now-state.entered),time=clockAt(now);
    const gain=smooth(elapsed/ENTER_SECONDS);
    if(gain===0)return zero();
    const motion=bodyMotion(time,state.key==='seat',false,state.key==='ladder');
    for(const key of CHANNELS)motion[key]*=gain;
    // Eye timing survives a walk or pose change, so short activities do not
    // perpetually postpone the next blink. Re-entry never pops a closed eye.
    motion.blink=state.backFacing?0:blinkAt(time)*smooth(elapsed/.12);
    motion.faceTime=time;
    motion.faceGain=gain;
    return motion;
  }
  function setPose(key,now){
    if(state?.key===key)return;
    if(key!=='seat'&&key!=='ladder'&&!/^stand-[0-3]$/.test(key))throw Error('Unknown idle pose: '+key);
    clockAt(now);
    state={key,entered:now,backFacing:key==='ladder'||key==='stand-2'||key==='stand-3',exit:null};
  }
  function stand(row,now,faceCamera=true){
    setPose('stand-'+row,now);
    if(row<2||!faceCamera||state.exit||now-state.entered<.65)return row;
    // Finish the last stride before turning through the nearest side profile.
    const frontRow=row-2,duration=turnDuration(row,frontRow);
    setPose('stand-'+frontRow,now+duration);
    state.turn={from:row,to:frontRow,started:now,duration};
    return frontRow;
  }
  function sample(now){
    if(!state)return null;
    if(state.turn&&now<state.entered){
      const {from,to,started,duration}=state.turn;
      return {key:state.key,motion:zero(),phase:'turn',active:true,turn:turnFrame(from,to,(now-started)/duration)};
    }
    if(state.exit){
      const {started,values,velocities}=state.exit,u=clamp((now-started)/EXIT_SECONDS);
      if(u===1)return {key:state.key,motion:zero(),phase:'neutral',active:false,frontView:'diagonal'};
      const h00=(1+2*u)*(1-u)*(1-u),h10=u*(1-u)*(1-u);
      const motion=Object.fromEntries(CHANNELS.map(key=>[key,
        h00*values[key]+h10*EXIT_SECONDS*velocities[key]]));
      // Eyelid closure has a bounded range, unlike signed spatial motion.
      motion.blink=clamp(motion.blink);
      motion.faceTime=clockAt(now);
      motion.faceGain=h00*(values.faceGain??0);
      const time=Math.max(0,Math.min(.24,started-state.entered)-u*.24);
      return {key:state.key,motion,phase:'exit',active:true,frontView:standingView(time)};
    }
    const motion=motionAt(now);
    return {key:state.key,motion,frontView:standingView(now-state.entered),
      phase:now-state.entered<ENTER_SECONDS?'enter':motion.blink>0?'blink':'breath',active:true};
  }
  function requestExit(now){
    if(!state||state.exit)return;
    const values=motionAt(now),epsilon=.0001;
    const before=motionAt(now-epsilon),after=motionAt(now+epsilon);
    const velocities=Object.fromEntries(CHANNELS.map(key=>[key,(after[key]-before[key])/(2*epsilon)]));
    state.exit={started:now,values,velocities};
  }
  return {setPose,stand,sample,requestExit,smile,smileAt,
    // Walking cels already contain their own weight transfer. This adds only
    // a quiet chest/hair/tail response, never another whole-body bob. Eye masks
    // belong to the registered neutral cel and are not applied to moving cels.
    movingMotion:now=>bodyMotion(clockAt(now),false,true),
    isReady:now=>!state||!!state.exit&&now>=state.exit.started+EXIT_SECONDS,
    reset:()=>{state=null;}};
}

function standingView(restSeconds){
  return restSeconds<.08?'diagonal':restSeconds<.19?'pivot':'front';
}
