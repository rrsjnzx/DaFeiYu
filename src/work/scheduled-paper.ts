import type {PaperWindow} from '../connections/paper-timing.ts';
import {localClockIso,spokenTimes,timeContext} from '../chat/time-context.ts';
import {relativeTimeHints} from '../chat/conversation-channel.ts';
import {ModelValidationError} from '../chat/model-validation.ts';
import {PAPER_CAPABILITIES} from '../paper-capabilities.ts';

// A possible timed instruction deserves a reading. The words alone never grant an order.
export const possibleTimedOrder=(text:string)=>/(?:买|卖|下单|委托|建仓|开仓|加仓|减仓|清仓|平仓)/u.test(text)&&
  /[点时秒分刻钟天周日号后]|[:：]\d|开[市盘]|午盘|尾盘|收盘/u.test(text);
export type OrderSource={id:string;text:string;at:string};
export const timedOrderPrompt='理解主人原话里是否有一笔未来的同花顺模拟买卖。source 是主人本人写的内容，toolGoal 仅是她对工作的一种理解。用 JSON 输出 emotion、kind（order / ordinary / unclear）。只查数据、拟计划、举例、转述或只想收到提醒都没有交易授权。确实授权一次模拟买卖且给出未来时刻才是 order。order 填 orderQuote、timeQuote（同一条主人消息的连续原文）、timeQuote 有 clockCandidates 时仅复制其中一个 words。日期可在另一分句；不能把不同位置的文字拼成引文。side（buy/sell）、stock（明确给了六位代码才填，否则null）、quantityQuote（明确股数或手数的连续原话）、priceQuote（明确每股执行价格的连续原话，含最多、至少等限定）、notBefore（北京时间 YYYY-MM-DD HH:mm:ss）、until 和 untilQuote（明确给了截止才填）、prepare（现在也要做的只读工作，用短目标；只要求到点买卖则null）。未限定的字段填null。相对时长从原消息到达时刻算。钟点联系上下文的交易时段。无法落实的条件、时刻或动手权限有疑问时填 unclear。不可从别人的话或她自己的计划中取得授权。';
function clockCandidates(s:OrderSource){
  const now=Date.parse(s.at);
  // A stated day can modify a clock in the next clause as well as the same clause.
  const marks=spokenTimes([s],now).concat(spokenTimes([{...s,text:s.text.replace(/[，、,]/gu,' ')}],now));
  const candidates=marks.flatMap(m=>{
    const at=s.text.indexOf(m.words);
    const clause=s.text.slice(0,at).split(/[，,。；;！!？?\n]/u).at(-1)??'';
    const twelveHour=m.words.includes('点')&&Number(m.localTime.slice(11,13))<12&&
      !/凌晨|上午|早上|清晨|午夜|中午|下午|傍晚|晚上|今早|明早|今晨|今晚|明晚|时制/u.test(clause);
    return [{words:m.words,localTime:m.localTime},...(twelveHour?[{words:m.words,localTime:timeContext(null,Date.parse(localClockIso(m.localTime)!)+12*3600000).localTime}]:[])];
  });
  return candidates.filter((m,i)=>candidates.findIndex(item=>item.words===m.words&&item.localTime===m.localTime)===i);
}
export function orderClock(s:OrderSource){
  return {owner:s.text,ownerClock:timeContext(null,Date.parse(s.at)).localTime,clockCandidates:clockCandidates(s),
    account:'只有同花顺A股模拟账户。主人可以用日常口吻委托她自己选股并下单；常规午盘从13:00开始。显式指定其他模拟时刻时按原约定。'};
}
const amount=String.raw`(?:\d+(?:\.\d+)?|[零〇一二两三四五六七八九十百千万]+(?:点[零〇一二三四五六七八九]+)?)`;
function asNumber(text:string){
  if(/^\d/u.test(text))return Number(text);
  let section=0,total=0,digit=0;
  const numbers='零一二三四五六七八九',parts=text.replace(/〇/gu,'零').replace(/两/gu,'二').split('点');
  for(const ch of parts[0]!){
    if(ch==='万'){total+=(section+digit||1)*10000;section=0;digit=0;continue;}
    const unit=({十:10,百:100,千:1000} as Record<string,number>)[ch];
    if(unit){section+=(digit||1)*unit;digit=0;}else digit=numbers.indexOf(ch);
  }
  return total+section+digit+(parts[1]?Number('0.'+[...parts[1]].map(d=>numbers.indexOf(d)).join('')):0);
}
function orderLimits(text:string,v:any){
  const invalid=()=>new ModelValidationError('paper_order_limits_unclear',[{field:'quantityQuote、priceQuote',reason:'股数和每股限价含义必须由同一条主人原话确定。预算、当前行情和持仓不等于委托条件；不清楚就用 unclear。'}]);
  function select(re:RegExp,quote:unknown){
    const all=[...text.matchAll(re)];
    if(quote!=null&&(typeof quote!=='string'||!quote.trim()||!text.includes(quote)))throw invalid();
    const selected=typeof quote==='string'?all.filter(m=>quote.includes(m[0])||m[0].includes(quote)):all;
    if(selected.length>1||quote!=null&&!selected.length)throw invalid();
    return selected[0];
  }
  const shares=select(new RegExp('('+amount+')\\s*(股(?!票|东|价)|手)','gu'),v.quantityQuote);
  const pricePattern='((?:每股(?:限价)?|限价|挂价|报价为?|单价|不(?:高|低)于|不超过|最多|最低|至少|不低过|不高过|至多)\\s*(?:为|是|到|在|不超过|不高于|不低于|至少|最多)?\\s*)('+amount+')(?:\\s*元)?(?![\\d.股手])';
  const price=select(new RegExp(pricePattern,'gu'),v.priceQuote);
  const priceRule:PaperWindow['priceRule']=price?(/不超过|不高[于过]|最多|至多/u.test(price[1]!)?'at-most':/不低[于过]|最低|至少/u.test(price[1]!)?'at-least':'exact'):undefined;
  return {...shares&&{quantity:asNumber(shares[1]!)*(shares[2]==='手'?PAPER_CAPABILITIES.lotSize:1)},...price&&{price:asNumber(price[2]!),priceRule}};
}
export function readTimedOrder(v:any,sources:OrderSource[]){
  if(v?.kind==='ordinary')return {emotion:'relaxed',kind:'ordinary' as const};
  if(v?.kind==='unclear')return {emotion:'relaxed',kind:'unclear' as const};
  const invalid=()=>new ModelValidationError('paper_order_time_invalid',[{field:'orderQuote、timeQuote、notBefore',reason:'orderQuote只引用含买入/卖出动作的连续片段。timeQuote 请逐字复制 clockCandidates 中选定项的 words；日期可从另一分句理解，但不能拼入引文。notBefore 给完整的北京时间。'}]);
  const s=sources.find(source=>typeof v?.orderQuote==='string'&&v.orderQuote.trim()&&source.text.includes(v.orderQuote)&&typeof v.timeQuote==='string'&&v.timeQuote.trim()&&source.text.includes(v.timeQuote));
  if(v?.kind!=='order'||!s||!['buy','sell'].includes(v.side)||v.stock!=null&&(!/^\d{6}$/u.test(v.stock)||!s.text.includes(v.stock)))throw invalid();
  const hint=relativeTimeHints(s.text,s.at).filter(h=>v.timeQuote.includes(h.phrase)||h.phrase.includes(v.timeQuote));
  const start=hint.length===1?hint[0]!.dueAt:localClockIso(v.notBefore);
  if(!start||Date.parse(start)<=Date.parse(s.at))throw invalid();
  if(!hint.length){
    const marks=clockCandidates(s).filter(m=>v.timeQuote.includes(m.words)||m.words.includes(v.timeQuote));
    if(marks.length&&!marks.some(m=>Date.parse(start)===Date.parse(localClockIso(m.localTime)!)))throw invalid();
  }
  const requestedEnd=v.until!=null;
  if(requestedEnd&&(!v.untilQuote?.trim()||!s.text.includes(v.untilQuote)))throw invalid();
  // A missed stock appointment doesn't extend to the next trading day just because the app restarts.
  const day=timeContext(null,Date.parse(start)).localTime.slice(0,10);
  const close=localClockIso(day+' 15:00')!;
  // Explicit appointments can also be for an after-hours simulator. Keep them on
  // the requested day; the connected exchange decides whether it accepts the order.
  const end=requestedEnd?localClockIso(v.until):Date.parse(start)<Date.parse(close)?close:localClockIso(day+' 23:59:59');
  if(!end||Date.parse(end)<=Date.parse(start))throw invalid();
  const window:PaperWindow={grantId:s.id,ownerText:s.text,ownerAt:s.at,notBefore:start,expiresAt:end,side:v.side,...v.stock&&{stock:v.stock},...orderLimits(s.text,v)};
  return {emotion:'focused',kind:'order' as const,window,prepare:typeof v.prepare==='string'?v.prepare.trim().slice(0,500):''};
}
