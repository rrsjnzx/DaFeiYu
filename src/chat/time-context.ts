import {readTimeQuantity,relativeTimeHints} from './conversation-channel.ts';

// Persisted times use UTC; local date and monotonic uptime are supplied separately.
const startedWall=Date.now(),startedMono=performance.now();
// These bands only describe the conversational foreground. Commitments and
// remembered facts have their own lifetime and can always be brought back.
export function topicRecency(at:string|undefined,now:number){
  const elapsed=at?now-Date.parse(at):NaN;
  if(!Number.isFinite(elapsed)||elapsed<0)return 'unknown';
  return elapsed<20*60_000?'current':elapsed<2*3600_000?'background':'past';
}
export function timeContext(lastOwnerAt:string|null,now=Date.now()){
  const mono=performance.now(),previous=lastOwnerAt?Date.parse(lastOwnerAt):NaN;
  const local=(n:number)=>new Date(n).toLocaleString('sv-SE',{timeZone:'Asia/Shanghai'});
  return {now:new Date(now).toISOString(),localTime:local(now),timeZone:'Asia/Shanghai',lastOwnerAt,
    secondsSinceOwner:Number.isFinite(previous)?Math.max(0,Math.floor((now-previous)/1000)):null,
    crossedDay:Number.isFinite(previous)&&local(previous).slice(0,10)!==local(now).slice(0,10),
    runtimeStartedAt:new Date(startedWall).toISOString(),uptimeSeconds:Math.floor((mono-startedMono)/1000),
    clockOffsetSeconds:Math.round((now-startedWall-(mono-startedMono))/1000)};
}

export function localClockIso(text:unknown):string|null{
  if(typeof text!=='string'||!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}(?::\d{2})?$/.test(text))return null;
  const instant=Date.parse(text.replace(' ','T')+'+08:00');
  if(!Number.isFinite(instant)||new Date(instant+8*3600000).toISOString().slice(0,19)!==(text.length===16?text+':00':text).replace(' ','T'))return null;
  return new Date(instant).toISOString();
}

export function validDatedInstant(value:unknown):value is string{
  if(typeof value!=='string'||!/^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d{1,3})?)?(?:Z|[+-]\d\d:\d\d)$/.test(value)||!Number.isFinite(Date.parse(value)))return false;
  const clock=value.slice(0,16).replace('T',' ');
  return localClockIso(clock)!==null;
}

// A spoken clock time has no date of its own. Compare the same date;
// the event, its intended date and the decision still belong to the character.
const clockLiteral=/(?<!\d)(?:[01]?\d|2[0-3])[:：][0-5]\d(?::[0-5]\d)?(?!\d)/gu;
const dayOffsets:Record<string,number>={大后天:3,后天:2,明天:1,明早:1,明晚:1,明晨:1,昨天:-1,昨晚:-1,昨早:-1,前天:-2,大前天:-3};
const dayPart=/(凌晨|午夜|清晨|早上|上午|中午|下午|傍晚|晚上|夜里|今夜|今早|今晚|明早|明晨|明晚|昨晚|昨早)\s*$/u;
function wallTimes(text:string){
  const rows=[...text.matchAll(clockLiteral)].map(m=>{
    const [hour,minute,second=0]=m[0].split(/[:：]/u).map(Number);
    return {words:m[0],index:m.index,hour:hour!,minute:minute!,second};
  });
  const spoken=/([0-9零〇一二两三四五六七八九十]{1,3})点(钟|半|一刻|三刻|([0-9零〇一二三四五六七八九十]{1,3})分?)?/gu;
  for(const m of text.matchAll(spoken)){
    // Bare “一点” often means “a little”. An explicit time of day or a
    // minute/quarter makes this suitable as a clock reference.
    const before=text.slice(0,m.index);
    if(!m[2]&&!dayPart.test(before)&&!/(?:今天|明天|昨天|[前后]天|\d{1,2}[日号])\s*$/u.test(before))continue;
    if(!m[2]&&/^(?:也|都不|儿|点)/u.test(text.slice(m.index+m[0].length)))continue;
    const hour=readTimeQuantity(m[1]!),minute=m[3]?readTimeQuantity(m[3]):m[2]==='半'?30:m[2]==='一刻'?15:m[2]==='三刻'?45:0;
    if(hour<24&&minute<60)rows.push({words:m[0],index:m.index,hour,minute,second:0});
  }
  return rows.sort((a,b)=>a.index-b.index);
}
export function clockReferences(text:string,localNow:string){
  const [date,clock]=localNow.split(' ');
  const [h,m,s]=clock!.split(':').map(Number),elapsed=h!*3600+m!*60+s!;
  return [...new Set(text.match(clockLiteral))].map(literal=>{
    const [hour,minute,second=0]=literal.split(/[:：]/u).map(Number);
    return {literal,date,secondsUntilOnThisDate:hour!*3600+minute!*60+second-elapsed};
  });
}

// A relative expression belongs to the message that introduced it. The
// resident compares that instant to this thought, even after midnight or a restart.
export function spokenTimes(turns:{id:string;text:string;at:string}[],now:number){
  const rows=turns.flatMap(turn=>{
    const at=Date.parse(turn.at);if(!Number.isFinite(at))return [];
    const sourceClock=timeContext(null,at).localTime;
    const sourceMidnight=Date.parse(sourceClock.slice(0,10)+'T00:00:00+08:00');
    const instants=relativeTimeHints(turn.text,turn.at).map(h=>({words:h.phrase,instant:Date.parse(h.dueAt),basis:'原话时刻加时长'}));
    for(const mention of wallTimes(turn.text)){
      const prefix=turn.text.slice(0,mention.index).split(/[，,。；;！!？?\n]/u).at(-1)??'';
      const date=prefix.match(/(\d{4})[-年/](\d{1,2})[-月/](\d{1,2})日?[^\d]{0,12}$/u);
      const day=[...prefix.matchAll(/大后天|大前天|后天|前天|明天|明早|明晚|明晨|昨天|昨晚|昨早|今天|今晚|今早|今晨|今夜/gu)].at(-1)?.[0];
      if(!date&&!day&&/(?:星期|礼拜|周)[一二三四五六日天末]|月.{0,3}[日号]/u.test(prefix))continue;
      const midnight=date?Date.parse(localClockIso(date[1]+'-'+date[2]!.padStart(2,'0')+'-'+date[3]!.padStart(2,'0')+' 00:00')??''):sourceMidnight+(dayOffsets[day??'']??0)*86400000;
      if(!Number.isFinite(midnight))continue;
      let {hour}=mention;
      const clockStandard=/(?:24\s*(?:小?时)制|二十四小时制)/u;
      const explicit24=clockStandard.test(prefix)||clockStandard.test(turn.text.slice(mention.index+mention.words.length).match(/^[\s（(]*[^，。；!！?？)）]{0,8}/u)?.[0]??'');
      const period=dayPart.exec(prefix.replace(clockStandard,'').replace(/[（()）\s]+$/u,''))?.[1]??'';
      const evening=['傍晚','晚上','夜里','今夜','明晚','今晚','昨晚'].includes(period);
      const datedLiteral=!!date&&/^0\d[:：]/u.test(mention.words);
      const preserveClock=explicit24||datedLiteral;
      const endOfDay=evening&&hour===12&&!preserveClock;
      const night=evening||period==='凌晨'&&['今晚','明晚','昨晚','今夜'].includes(day??'');
      const afterMidnight=night&&hour<5;
      if(!preserveClock&&!afterMidnight&&hour>0&&hour<12&&(period==='下午'||evening||period==='中午'&&hour<=2))hour+=12;
      if(endOfDay)hour=0;
      if(!preserveClock&&hour===12&&['凌晨','午夜'].includes(period))hour=0;
      const ongoingNight=Number(sourceClock.slice(11,13))<5&&!date&&!(dayOffsets[day??'']);
      const rollsOver=endOfDay||afterMidnight&&!ongoingNight&&!datedLiteral;
      let basis=date?date[0].trim():day??'按说话当天对照，日期未明说';
      if(afterMidnight&&ongoingNight)basis+='；按说话时尚未结束的这一夜，若原话在谈下一晚则相差一天';
      else if(preserveClock&&hour<12&&(period==='下午'||evening&&!afterMidnight||period==='中午'))basis+='；时段措辞与书写钟面不一致，按钟面暂作对照，实际所指有歧义';
      instants.push({words:mention.words,instant:midnight+(rollsOver?86400000:0)+(hour*3600+mention.minute*60+mention.second)*1000,basis});
    }
    return instants.map(({words,instant,basis})=>{
      const delta=Math.trunc((instant-now)/1000);
      return {sourceId:turn.id,words,basis,sourceLocalTime:sourceClock,localTime:timeContext(null,instant).localTime,
        phase:delta>0?'未到':delta<0?'已过':'此刻',secondsApart:Math.abs(delta)};
    });
  });
  return rows.slice(-8);
}

export function temporalFacts(events:{id:string;kind:string;at:string;feeling?:unknown}[],matters:{id:string;text:string;dueAt?:string|null;status?:string;reminded?:string;revision:number}[],now=Date.now(),lastOwnerAt?:string|null){
  const age=(at:string)=>Math.max(0,Math.floor((now-Date.parse(at))/1000));
  const owner=events.findLast(e=>e.kind==='owner'),feeling=events.findLast(e=>e.feeling);
  return {time:timeContext(lastOwnerAt??owner?.at??null,now),feelingSince:feeling?{at:feeling.at,seconds:age(feeling.at)}:null,
    matters:matters.filter(m=>m.status==='pending').map(m=>({id:m.id,text:m.text,revision:m.revision,reminded:!!m.reminded,dueAt:m.dueAt??null,secondsUntilDue:m.dueAt?Math.floor((Date.parse(m.dueAt)-now)/1000):null})),
    observations:events.filter(e=>e.kind==='tool').slice(-4).map(e=>({id:e.id,observedAt:e.at,ageSeconds:age(e.at)}))};
}
export const TEMPORAL_PROMPT='时间参与理解和行动：结合间隔、事项临近/逾期、旧观察的年龄及当前话题决定是否需要刷新事实、兑现约定、改变语气或留出空间。情绪可以随处境缓和但不强制随时间重置；过期记录不是当前事实，已提醒不等于事项完成，也不是不断催促的理由。只有时间对这句话有用才提时间。没有离线观测就不编造期间见闻。';
