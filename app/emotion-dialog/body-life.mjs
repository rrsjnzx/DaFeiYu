// Low-cost embodied attention, shared with the pose graph. No model polling,
// text keyword triggers, or automatic book loop. Deliberate activities win.
export function createBodyLife({now=Date.now,random=Math.random}={}){
 let working=false,reading=false,listening=false,emotion='relaxed',bright=false,rest='home',mayWander=false;
 let next=now()+24000+random()*26000,lastWalk=now();
 const quiet=()=>/relaxed|calm|sad|tired|平和|轻松|失落|委屈|疲惫/.test(emotion);
 return {
  update(value){working=value.working===true;reading=value.reading===true;listening=value.listening===true;if(value.emotion){emotion=value.emotion;bright=value.bright===true;}},
  expression(){return listening?'attentive':/angry|sad|afraid|生气|委屈|失落|害怕/.test(emotion)?'reserved':bright?'bright':'easy';},
  choose(pose){rest=pose==='chin'?'chin':'home';mayWander=pose==='outside';next=now()+20000+random()*30000;lastWalk=now();},
  target(){
   if(working)return reading?'read':'work';
   if(listening)return quiet()?'chin':'home';
   if(now()>=next){rest=rest==='home'?'chin':'home';next=now()+24000+random()*46000;}
   return rest;
  },
  step(){if(!mayWander||working||listening||now()-lastWalk<65000+random()*45000)return null;lastWalk=now();return random()<.5?'left':'right';},
  touch(){mayWander=false;lastWalk=now();next=now()+20000+random()*30000;}
 };
}
