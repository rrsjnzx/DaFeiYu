// Small continuous needs in the existing character metadata. Values influence
// the character's choices; they never prescribe an emotion or generate speech.
export type LifeActivity='quiet'|'rest'|'leisure'|'explore'|'work'|'waiting';
export type EnergyUse='idle'|'seated'|'walking'|'studying'|'playing'|'working'|'sleeping';
const usualEnergy:Record<LifeActivity,EnergyUse>={quiet:'idle',rest:'sleeping',leisure:'idle',explore:'studying',work:'working',waiting:'idle'};
export function energyUseFor(activity:LifeActivity,pose?:string):EnergyUse{
  if(activity==='rest'||activity==='work')return usualEnergy[activity];
  if(['sitting','resting','sit','chin','crouch','rice','melon','eating','leisure','at-desk','finished-reading','finished-painting'].includes(pose??''))return 'seated';
  if(['walking','walk-left','walk-right','sneak-left','sneak-right','stroll','stretch'].includes(pose??''))return 'walking';
  if(['reading','read','book','painting','searching-archive','returning-archive'].includes(pose??''))return 'studying';
  if(['playing','gaming','playing-with-pet','playing-game','visiting-pet'].includes(pose??''))return 'playing';
  return usualEnergy[activity];
}
// Exact integrals make the same observed interval cost the same across sampling rates.
export function settleEnergy(start:number,use:EnergyUse,hours:number){
  if(hours<=0)return start;
  if(use==='sleeping'||use==='seated'){
    const ceiling=use==='sleeping'?1:.75,halfLife=use==='sleeping'?2.4:2.9;
    if(start>=ceiling)return start;
    return clamp(ceiling+(start-ceiling)*Math.pow(.5,hours/halfLife));
  }
  const cost={idle:.024,walking:.072,studying:.062,playing:.087,working:.115}[use];
  return clamp(start-cost*hours);
}
// Only an actual wish for company can turn this opportunity into speech.
// Silence itself changes neither mood nor the relationship.
export function followupMotive(mood:{p:number;a:number},life:{activity:LifeActivity;energy:number}){
  if(life.activity==='work'||life.activity==='rest'||life.energy<.24)return null;
  if(mood.p<=-35)return 'seeking_comfort' as const;
  return mood.p>=35&&mood.a>=45?'seeking_company' as const:null;
}
export type DesktopSleep={started:number;until:number;ended?:number};
export type CharacterLife={at:number;activity:LifeActivity;since:number;energy:number;energyUse?:EnergyUse;fulfilment:number;social:number;lastOwnerAt:number|null;contactedFor:string|null;lastExploredAt:number|null;sleep?:DesktopSleep;bedUntil?:number;lastWokeAt?:number;lastReunionAt?:number};
const clamp=(n:number)=>Math.min(1,Math.max(0,n));
export function initialLife(now:number,lastOwnerAt:string|null):CharacterLife{
  const last=lastOwnerAt?Date.parse(lastOwnerAt):null;
  const gap=last===null?0:Math.max(0,now-last)/3600000;
  return {at:now,activity:'quiet',since:now,energy:.75,fulfilment:.6,social:clamp(.18+Math.min(.4,gap*.22)),lastOwnerAt:last,contactedFor:null,lastExploredAt:null};
}
export function advanceLife(state:CharacterLife,now:number,activity=state.activity,energyUse=activity===state.activity?state.energyUse??usualEnergy[activity]:usualEnergy[activity]):CharacterLife{
  if(now<state.at)return state;
  const elapsed=now-state.at;
  // Only a sleep already entered has a known offline interval.
  const sleepEnd=state.activity==='rest'&&(state.sleep?.ended??state.sleep?.until??state.bedUntil);
  const hours=sleepEnd?Math.max(0,Math.min(now,sleepEnd)-state.at)/3600000:
    elapsed<=120000?elapsed/3600000:0;
  // Time can tire her or leave a need unmet. Enjoyment is credited by the
  // appraisal of a sourced experience, never by the name of the current pose.
  const rates:Record<LifeActivity,[number,number]>={quiet:[-.32,.22],rest:[0,.04],leisure:[-.32,.22],explore:[-.06,.08],work:[-.08,.06],waiting:[-.25,.12]};
  const [fulfilment,social]=rates[state.activity];
  return {...state,at:now,activity,energyUse,since:activity===state.activity&&now-state.at<=120000?state.since:now,
    energy:settleEnergy(state.energy,state.energyUse??usualEnergy[state.activity],hours),fulfilment:clamp(state.fulfilment+fulfilment*hours),social:clamp(state.social+social*hours)};
}
const homeClock=new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Shanghai',hour:'2-digit',hourCycle:'h23'});
export const homeHour=(now:number)=>Number(homeClock.format(now));
export type SleepPlan='nap'|'full';
export function sleepMinutes(now:number,energy:number,choice?:SleepPlan){
  const h=homeHour(now),plan=choice??(h>=22||h<8?'full':'nap');
  return plan==='nap'?(energy<.25?30:energy<.6?25:20):(energy<.25?510:energy>.8?390:450);
}
export function sleepOptions(now:number,energy:number,wakeBy=Infinity){
  const option=(kind:SleepPlan)=>{
    const minutes=Math.min(sleepMinutes(now,energy,kind),Math.max(0,(wakeBy-now)/60000));
    return {minutes,wakeLocal:new Date(now+minutes*60000).toLocaleString('sv-SE',{timeZone:'Asia/Shanghai'})};
  };
  return {nap:option('nap'),full:option('full')};
}
// undefined = no desktop observation, false = observed awake. A closed
// window cannot by itself interrupt or start a sleep already in the ledger.
export function desktopSleep(state:CharacterLife,observed:boolean|undefined,now:number,minutes?:number,wakeBy=Infinity):DesktopSleep|undefined{
  const old=state.sleep;
  if(observed===false)return undefined;
  if(old){
    if(!old.ended){
      const until=Math.max(old.started,Math.min(old.until,wakeBy));
      if(now>=until)return {...old,until,ended:until};
      if(until!==old.until)return {...old,until};
    }
    return old;
  }
  if(!observed)return undefined;
  const until=Math.max(now,Math.min(now+(minutes??sleepMinutes(now,state.energy))*60000,wakeBy));
  return {started:now,until,...(until===now?{ended:now}:{})};
}
const localStamp=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai',dateStyle:'short',timeStyle:'medium'});
export function elapsedSince(start:number|undefined,now:number){
  if(start===undefined||!Number.isFinite(start)||start<=0||start>now)return null;
  const seconds=Math.floor((now-start)/1000),minutes=Math.floor(seconds/60);
  const duration=minutes>=60?Math.floor(minutes/60)+'小时'+minutes%60+'分':minutes?minutes+'分钟':seconds+'秒';
  return {sinceLocal:localStamp.format(start),seconds,duration};
}
export function lifeContext(state:CharacterLife,now=Date.now(),affection=.685,roomSleep?:{awoke:number;sleepUntil:number}){
  const s=advanceLife(state,now),idle=now-(s.lastOwnerAt??now),ready=idle>90000;
  const sleepEnd=s.sleep?.ended??s.sleep?.until??0,bedEnd=roomSleep?.sleepUntil??0;
  const awakeFor=sleepEnd>now||bedEnd>now?null:elapsedSince(Math.max(s.lastWokeAt??0,sleepEnd,roomSleep?.awoke??0,bedEnd),now);
  const hour=homeHour(now),night=hour<6||hour>=23,late=hour<8||hour>=21;
  const sleepPressure=clamp((1-s.energy)*.65+(night ? .55 : late ? .27 : .04));
  const distance=.685-clamp(affection);
  const free=s.activity!=='work'&&s.activity!=='rest';
  const {lastReunionAt,...life}=s;
  const company=lastReunionAt!==undefined&&lastReunionAt===s.lastOwnerAt&&now-lastReunionAt<=120000?'等到了主人，想见面的那股低落已经缓过来了。':undefined;
  return {...life,energyUse:s.energyUse??usualEnergy[s.activity],...(company?{company}:{}),awakeFor,night,sleepPressure:+sleepPressure.toFixed(2),energy:+s.energy.toFixed(2),fulfilment:+s.fulfilment.toFixed(2),social:+s.social.toFixed(2),activitySeconds:Math.max(0,Math.floor((now-s.since)/1000)),
    wantsContact:free&&ready&&s.social>=Math.max(.45,Math.min(.63,.52+.2*distance)),wantsActivity:free&&ready&&s.fulfilment<.55+.10*distance,
    nextConsiderSeconds:s.activity==='rest'?1800:Math.round(Math.max(90,Math.min(900,120+600*Math.min(s.fulfilment,1-s.social)))),
    preferredActivities:s.activity==='work'?['work']:s.energy<.3?['sleep','sit','chin']:s.activity==='leisure'?['rice','melon','sit']:['chin','idle','stretch','walk-left','walk-right']};
}
export type LifeJob={state:string;personal?:boolean;station?:{site:string;state:string;startedAt?:string;finishedAt?:string};awaitingTool?:boolean};
export function observedActivity(jobs:LifeJob[],selection?:string):LifeActivity{
  const executing=jobs.filter(j=>j.state==='running');
  if(executing.some(j=>!j.personal))return 'work';
  if(executing.length)return 'explore';
  if(jobs.some(j=>j.state==='waiting'||j.state==='queued'))return 'waiting';
  if(selection==='sleep')return 'rest';
  if(['rice','melon','sit','crouch'].includes(selection??''))return 'leisure';
  return 'quiet';
}
export function observedEnergy(jobs:LifeJob[],activity:LifeActivity,pose?:string):EnergyUse{
  const running=jobs.filter(job=>job.state==='running');
  if(running.length){
    if(running.every(job=>job.awaitingTool||job.station?.state==='going'))return energyUseFor('quiet',pose);
    if(running.every(job=>job.station?.site==='entertainment'&&job.station.state==='arrived'&&job.station.startedAt&&!job.station.finishedAt))return 'playing';
  }
  return energyUseFor(activity,pose);
}
export const LIFE_PROMPT=`你有连续的生活状态life：energy是精神余力，fulfilment是当前充实感，social是想交流的程度，都是角色模拟状态，不是生理诊断或好感分。结合真实事件、情绪余韵和这些倾向自主理解感受；无聊可以找兴趣、走走或想聊聊，孤独可以温和表达，也能自己消遣。数值不指定情绪，不向主人播报数值，不因离开推断被抛弃，不以痛苦或催促换回应。
有劲却心情低落时，想一想自己在惦记谁或什么，找人作伴、钻进喜欢的东西、自己待一会儿都可能合心意。喜欢的游戏也会玩累；坐稳歇息会缓过一部分，睡眠恢复得更充分。累了可以选不费力的事或睡一觉，睡前想想有没有约好要赴的事。休息恢复的是力气，先前发生的事和余下的委屈还记得。
life.awakeFor 从已登记的醒点算到现在，睡眠跨离线时按已到期的睡眠终点结算；null 表示在睡或醒点未知。room.time 里 site.firstSeen 是第一次确认到此的时刻，continuous 是本段连续看到的停留，activity 是当前具体活动。离开后的几处记在 recentSites，span 可能跨过观察空档；能确认的停留至少有 continuous 那么久。经过几小时和经过几分钟，会让你对眼下想做的事有不同感受；结合精力、活动进展和兴趣自己决定。观察中断的那段经历留白，停在工位不代表一直工作。日常不用报时。手里拿书只是姿势；哪份资料已经打开、读到了哪，依据实际回执。兴趣记忆里惦记的具体问题，即使心情平稳也值得接着探索。想找人陪、想弄明白一件事、困了和想独处可以同时存在。主人回来时只讲亲自取得的细节。`;
