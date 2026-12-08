let tvArt,loading;
export function loadLoungeArt(){
  if(loading)return loading;
  const candidate=new Image();candidate.src=new URL('./assets/interactions/tv-whale.png',import.meta.url).href;
  loading=candidate.decode().then(()=>tvArt=candidate).catch(error=>{loading=undefined;throw error;});
  return loading;
}
const clamp=x=>Math.max(0,Math.min(1,x));
const ease=x=>{x=clamp(x);return x*x*(3-2*x);};
const once=(age,values,intervals)=>values[intervals.filter(t=>age>=t).length];
const lap=14;
function moment(age){
  const t=age%lap,index=Math.floor(age/lap),odd=index%2;
  const jumps=odd?[2.65,8.95]:[3.0,8.4],duration=1.68;
  const jump=jumps.find(begin=>t>=begin&&t<begin+duration);
  const end=jumps.findLast(begin=>t>=begin+duration);
  const splash=end===undefined?-1:t-end-duration;
  return {t,index,odd,jump:jump===undefined?0:(t-jump)/duration,
    stage:jump!==undefined?'breach':splash>=0&&splash<1.28?'splash':t<.8||t>12.7?'coast':'swim',splash};
}
const phases={combat:'战斗',ai_decision:'等待行动',ai_busy:'行动中',map:'选路',rewards:'领奖',card_reward:'选牌',shop:'商店',event:'事件',rest:'休息处',menu:'主菜单',lobby:'大厅',modal:'游戏提示',transition:'前往下一处',loading:'准备牌桌',
  NRewardsScreen:'领取奖励',NCardRewardSelectionScreen:'挑选新牌',CombatRoom:'战场',EventRoom:'事件',MerchantRoom:'商店',TreasureRoom:'宝箱',RestSiteRoom:'休息处'};
const phaseLabel=phase=>phases[phase]??'查看牌局';
export function gameCaption(table){
  const floor=Number.isFinite(table.floor)?`第 ${table.floor} 层`:'';
  const phase=phaseLabel(table.phase);
  return [table.character,floor,phase,Number.isFinite(table.round)?`回合 ${table.round}`:''].filter(Boolean).join(' · ');
}
function paintGame(g,table){
  g.fillStyle='#172637';g.fillRect(0,0,128,100);
  g.fillStyle='#29465b';g.fillRect(0,0,128,24);
  g.fillStyle='#f2ce88';g.font='bold 13px "Microsoft YaHei", sans-serif';g.fillText('杀戮尖塔 Ⅱ',7,17);
  g.fillStyle='#b8d6db';g.font='12px "Microsoft YaHei", sans-serif';
  const place=[Number.isFinite(table.floor)?`第 ${table.floor} 层`:'',Number.isFinite(table.round)?`回合 ${table.round}`:''].filter(Boolean).join(' · ');
  if(place)g.fillText(place,7,42,114);
  g.fillStyle='#fff0ce';g.font='bold 16px "Microsoft YaHei", sans-serif';g.fillText(phaseLabel(table.phase),7,64,114);
  g.fillStyle='#bddee2';g.font='13px "Microsoft YaHei", sans-serif';
  if(table.character)g.fillText(table.character,7,85,114);
  if(Number.isFinite(table.hp)&&table.maxHp>0){
    g.fillStyle='#46505d';g.fillRect(7,91,113,3);
    g.fillStyle='#e7a291';g.fillRect(7,91,Math.round(113*clamp(table.hp/table.maxHp)),3);
  }
}
function paintWhale(g,frame){
  const {t,jump,odd,splash}=frame,w=128,h=100;
  g.imageSmoothingEnabled=false;
  const sky=g.createLinearGradient(0,0,0,81);
  sky.addColorStop(0,odd?'#2188dc':'#1999ec');sky.addColorStop(1,odd?'#a5eefa':'#b9f0ff');
  g.fillStyle=sky;g.fillRect(0,0,w,h);
  const part=(sx,sy,sw,sh,x,y,dw=sw,dh=sh)=>g.drawImage(tvArt,sx,sy,sw,sh,Math.round(x),Math.round(y),dw,dh);
  for(const [x,y,s] of [[97,3,1],[38,20,.61],[-7,33,.48]]){
    const u=(x-t*(2+s)+160)%160-12;
    part(87,0,41,29,u,y,Math.round(41*s),Math.round(29*s));
  }
  for(let x=0;x<w;x++){
    const far=Math.round(72+Math.sin(x*.08+t*1.9)*1.4+Math.sin(x*.37-t*2)*.8);
    g.fillStyle='#a3efff';g.fillRect(x,far,1,2);g.fillStyle='#299fe7';g.fillRect(x,far+2,1,100-far);
    const near=Math.round(85+Math.sin(x*.06+t*2.3)*2);
    g.fillStyle='#0879c7';g.fillRect(x,near,1,h-near);
    if((x+Math.floor(t*8))%24<9){g.fillStyle='#71ddeb';g.fillRect(x,near+2,1,1);}
  }
  for(let i=0;i<3;i++)part(6,6,15,18,5+11*i,5,9,11);
  const run=ease(t/12),wx=9+97*run;
  const height=jump>0?Math.sin(jump*Math.PI)*(odd?27:30):0;
  const by=66+Math.sin(t*2.6)*1.6-height+(t>12?17*ease((t-12)/1.4):0);
  const coinX=[odd?35:37,odd?91:87];
  coinX.forEach((x,i)=>{
    const grab=(odd?[2.65,8.95]:[3,8.4])[i]+.83;
    if(t<grab)part(87,49,18,24,x,45+2*Math.sin(t*2+i),8,11);
    else if(t<grab+.42){
      const radius=1+(t-grab)*14;g.fillStyle='#fff2a7';
      for(let q=0;q<4;q++)g.fillRect(Math.round(x+4+radius*Math.cos(q*Math.PI/2)),Math.round(49+radius*Math.sin(q*Math.PI/2)),2,2);
    }
  });
  g.save();g.translate(Math.round(wx),Math.round(by));g.rotate(jump>0?-.15*Math.sin(jump*2*Math.PI):.035*Math.sin(t*2.6));
  part(12,36,63,47,-16,-14,36,27);g.restore();
  // A ripple passes in front of the belly when she settles back into the sea.
  for(let x=0;x<w;x++){
    const y=Math.round(74+Math.sin(x*.18+t*2.1));
    if((x+Math.floor(t*6))%19<8){g.fillStyle='#d1f9ff';g.fillRect(x,y,1,1);}
  }
  if(splash>=0&&splash<.87){
    for(let i=0;i<7;i++){
      const f=splash/.87,spread=i-3;
      const x=wx+spread*f*4,y=74-(5+Math.abs(spread)*1.5)*Math.sin(Math.PI*f);
      g.fillStyle=i%2?'#f8ffff':'#89e4f2';g.fillRect(Math.round(x),Math.round(y),2,2);
    }
  }
}
function paintTelevision(ctx,frame,canvas){
  const g=canvas.getContext('2d');
  if(frame.table)paintGame(g,frame.table);
  else paintWhale(g,frame);
  ctx.save();ctx.transform(1,-.251,0,1,572,426.2);
  ctx.beginPath();ctx.roundRect(0,-.1,126.5,101.6,7);ctx.clip();
  ctx.globalAlpha*=frame.gain;ctx.imageSmoothingEnabled=false;ctx.drawImage(canvas,0,0,128,101.6);ctx.restore();
}
export function createLoungeTV(){
  let age=0,last=0,gain=0,canvas;
  return (ctx,roomId,seat,phase,p,now)=>{
    if(roomId!=='entertainment'||!tvArt){age=0;gain=0;last=0;return null;}
    const playing=seat?.id==='sofa'&&phase==='seated'&&p?.roomId===roomId&&p.supportId===seat.id&&
      !p.moving&&(p.activity==='leisure'||p.target==='entertainment'&&['working','at-desk'].includes(p.activity));
    const dt=last?Math.max(0,Math.min(.12,now-last)):0;last=now;
    gain=clamp(gain+(playing?1:-1)*dt*2.8);
    if(!gain&&!playing){age=0;return null;}
    if(playing)age+=dt;
    if(!canvas){canvas=document.createElement('canvas');canvas.width=128;canvas.height=100;}
    const table=playing&&p.gameTable;
    const frame={...(table?{stage:'game',table}:moment(age)),gain:ease(gain),playing};
    paintTelevision(ctx,frame,canvas);
    return frame;
  };
}

const social=new WeakMap();
const waits={window:26,tv:36};
export function loungeSeat(body,{kind,phase,seconds,t,presence,programme}){
  const waiting=waits[kind];
  let run=social.get(body);
  if(!run||run.kind!==kind){run={kind,mode:'wait',start:seconds,frame:waiting};social.set(body,run);}
  const same=kind==='window'?presence?.roomId==='bedroom'&&presence.supportId==='desktop-chair'&&!presence.moving:false;
  const mode=phase!=='seated'?'wait':kind==='window'?(same?presence.chatPhase:null)||'wait':
    programme?.playing?programme.stage==='splash'?'splash':'watch':'wait';
  const turn=same?presence?.chatTurnId:null;
  if(mode!==run.mode||(kind==='window'&&turn&&turn!==run.turn)){
    run.previous=run.frame;run.start=seconds;run.mode=mode;run.turn=turn;
  }
  const age=seconds-run.start;
  let frame=waiting,state;
  if(kind==='window'){
    state='window-wait';
    if(mode==='listening'||mode==='replying'){
      frame=mode==='listening'?once(age,[26,27,28],[.10,.32]):
        once(age,[27,28,27,35,27,28],[.1,.45,.55,.77,.98]);
      state=mode==='listening'?'listen-window':'reply-nod';
    }else if(mode==='answered'&&age<1.85){
      frame=once(age,[27,29,30,31,32,33,34,33,32,31,30,29,27],
        [.12,.20,.30,.42,.60,.78,.95,1.14,1.33,1.5,1.62,1.74]);
      state='answer-wave';
    }else if(age<.55&&run.previous>26){
      frame=run.previous>=29&&run.previous<=34?once(age,[30,29,27],[.12,.26]):27;
    }
  }else{
    state='tv-wait';
    if(mode==='watch'){
      frame=programme.stage==='breach'?38:age<.32?36:37;state=programme.stage==='game'?'at-card-table':'watch-whale';
    }else if(mode==='splash'){
      frame=once(age,[38,39,40,41,42,41,40,39,37],[.10,.22,.34,.45,.60,.76,.92,1.04]);
      state='react-splash';
    }else if(age<.45&&run.previous>=39){
      frame=once(age,[40,39,37],[.11,.26]);
    }
  }
  if(phase==='stand'&&t<.94){social.delete(body);return null;}
  run.frame=frame;
  return {cel:frame,state,programme:programme?.playing?programme.stage:undefined};
}
