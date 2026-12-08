import {localClockIso,timeContext,validDatedInstant} from './time-context.ts';
export type CareIntent={reason:string;notBefore:string|null;expiresAt:string;stopWhen:string;mode:'later'|'next-meeting';contactId?:string};
const text=(v:unknown,n:number)=>typeof v==='string'&&!!v.trim()&&v.length<=n;
export function careTimes<T extends CareIntent>(care:T):T{
  return {...care,notBefore:localClockIso(care.notBefore)??care.notBefore,expiresAt:localClockIso(care.expiresAt)??care.expiresAt};
}
export function careIssue(v:unknown,now=Date.now()){
  if(!v||typeof v!=='object'||Object.keys(v).some(k=>!['reason','notBefore','expiresAt','stopWhen','mode'].includes(k)))
    return {field:'care',reason:'只填写关怀的 reason、mode、notBefore、expiresAt、stopWhen。联系回执由宿主保存。'};
  const c=careTimes(v as CareIntent);
  for(const field of ['reason','stopWhen'] as const)if(!text(c[field],200))return {field:'care.'+field,reason:'请写一项非空且不超过 200 字的说明。'};
  if(!['later','next-meeting'].includes(c.mode))return {field:'care.mode',reason:'稍后自主考虑用 later，下次遇见主人再谈用 next-meeting。'};
  if(c.mode==='next-meeting'&&c.notBefore!==null)return {field:'care.notBefore',reason:'下次见面再考虑时，此值填 null。'};
  if(!validDatedInstant(c.expiresAt)||Date.parse(c.expiresAt)<=now||
    c.mode==='later'&&(!validDatedInstant(c.notBefore)||Date.parse(c.notBefore)<now-60000||Date.parse(c.notBefore)>=Date.parse(c.expiresAt))){
    const clock=timeContext(null,now);
    return {field:'care.notBefore / care.expiresAt',reason:'关怀窗口的截止必须在现在之后；later 的开始应在现在或以后，且早于截止。照当前北京时间填写 YYYY-MM-DD HH:mm，不加时区、不要减八小时。现在是 '+clock.localTime+'。'};
  }
}
export function validCare(v:unknown,now=Date.now()):v is CareIntent{
  return !careIssue(v,now);
}
export const OUTCOME_CONTEXT='分清对方此刻的期待和后来才会知道的结果。事情还没发生，接他眼前的心情或说个联想就好，不向他索取以后的见闻，也不必预告你会等回音。此刻真能回答、确实想知道的事照常聊。';
export const CARE_SOURCE_CONTEXT=OUTCOME_CONTEXT+'回看近况时分清是谁说的。你说愿意陪着或想听后续，只代表你的心意。主人说要等一件事有结果，把对方最早能知道结果的时刻当成后续问候的下限。现在有新消息、或真有能及时帮上的事，再考虑提前联系；已经说过的建议和刚才没有答的追问可以安静放着。没有可靠时间就留待他下次提起。开口时抓住自己最挂念的那一点。让对方顺着聊就好，发生了没有、结果怎样、再补一个细节，不用一口气都向他要。';
export const CARE_PROMPT=`
重要事项也可保存你自己有依据的关怀意向，仍是important区，不是新的记忆区，不是主人订的闹钟。只有当前真实互动值得后续关心才提议；普通闲聊无需凑意向。不得从演示/虚构情境推断真实生活。
从主人随口说的生活里挑你真会惦记的事。可以是期待、头一次尝试、担心来不及，或一件到时问一句真能帮上忙的小事。先弄清是谁的事、眼下还有什么悬着、早一点还是事后开口有用。亲友的计划、故事里的遭遇别算到主人头上；时间含糊就等自然接话。你自己心情好、手头有事也可以惦记对方。值得就同轮保存；主人说改期、已解决、想独处时，结合原意向调整。随口聊得开心也完全可以就聊到这里。
在memory的important remember/update上可加care:{reason:"为什么想后续关注，200字内",mode:"later或next-meeting",notBefore:"北京时间 YYYY-MM-DD HH:mm，next-meeting时null",expiresAt:"过了就不再追问的北京时间 YYYY-MM-DD HH:mm",stopWhen:"何时已解决或应停止，200字内"}，dueAt:null。时间由当前处境决定，不用固定几分钟规则；只是到时重新考虑是否值得说，不保证必发。later适合确有稍后关注价值；next-meeting适合等主人下次来时自然接续。不能把关怀意向说成已设定的强制提醒。
当前matters里care已联系过的contactId表示问过一次，没回应不等于拒绝，也不能催。主人说已解决用complete，说先别提用cancel；改意图用update。同一件事沿用已有ID，不跨渠道另造一份。时间、后来的反馈、正在进行的话题决定现在说/推迟/结束；少说教，不凭沉默编造冷落。${CARE_SOURCE_CONTEXT}`;
