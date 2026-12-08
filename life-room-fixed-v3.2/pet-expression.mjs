// The face keeps its own clock while the feet, body poses and care actions change.
// Eye and muzzle names are registered variants of the same painted body cel.
const sniffPair=t=>(t>=0&&t<.20)||(t>=.37&&t<.60);

export function createPetExpression(now,random=Math.random){
  const range=(lo,hi)=>lo+(hi-lo)*random();
  let blinkAt=now+range(1.2,2.8), glanceAt=now+range(.4,1.2), glanceEnd=now;
  let inhaleAt=now+range(2.6,4.5);
  let glance='look-aside', jaw=0, last=now;
  return (time,{pose,seconds=0,play,purpose})=>{
    const dt=Math.max(0,Math.min(time-last,.25));last=time;
    if(time>blinkAt+.32)blinkAt=time+range(2.8,5.8);
    if(time>=glanceAt){
      glance=random()<.62?'look-aside':'look-down';
      glanceEnd=time+range(.65,1.45);glanceAt=glanceEnd+range(1.5,3.5);
    }
    if(time>inhaleAt+.65)inhaleAt=time+range(4.5,8);
    if(pose==='sleep'||pose==='faint'||pose==='recover'){
      jaw=0;return {};
    }
    const tBlink=time-blinkAt, cycle=seconds%11.6;
    let eye=time<glanceEnd?glance:null, target=0, sniff=false;
    switch(pose){
      case 'idle':
        sniff=sniffPair(time-inhaleAt);
        break;
      case 'sniff-bowl':
        if(cycle<2.9)eye='look-down';
        else if(cycle<4.8)eye='look-up';
        sniff=sniffPair(cycle-.62)||sniffPair(cycle-1.65)||sniffPair(cycle-6.75);
        break;
      case 'beg-food':{
        const t=seconds%6.6;
        eye=(t<2.65||t>3.2&&t<5.2)?'look-up':'soft';
        if(t>.5&&t<1.5)target=.82;
        else if(t>3.45&&t<4.3)target=.52;
        break;
      }
      case 'alert':
        eye=play?.phase==='playing'?'look-down':time<glanceEnd?null:'look-up';
        if(play?.phase==='invite'&&seconds>.42&&seconds<1.65)target=.78;
        break;
      case 'nuzzle':
        // The animal presses its cheek into the hand. This body strip already
        // carries the painted squeeze of both eyes through the contact.
        eye=null;target=.38;break;
      case 'eat':
        eye='look-down';
        if(play?.phase==='playing')sniff=sniffPair(seconds);
        else target=.43-.43*Math.cos(2*Math.PI*(seconds/.76-.10));
        break;
      case 'weak':
        eye=null;break;
      case 'move':
        if(purpose==='bowl'||purpose==='beg')eye=purpose==='bowl'?'look-down':'look-up';
        break;
    }
    if(pose!=='nuzzle'&&tBlink>=0&&tBlink<.30){
      const shut=tBlink<.09?tBlink/.09:tBlink<.15?1:1-(tBlink-.15)/.15;
      if(shut>.82)eye='closed';
      else if(shut>.42)eye='half';
      else if(shut>.14)eye='soft';
    }
    jaw+=(target-jaw)*(1-Math.exp(-dt/.095));
    return {eye,mouth:sniff?'sniff':jaw>.69?'open':jaw>.24?'part':'rest'};
  };
}
