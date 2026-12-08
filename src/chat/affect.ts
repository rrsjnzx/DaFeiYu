import {issueChanges,pressureChange,bondChange,type IssueChange,type PressureChange,type BondChange} from './lasting-feelings.ts';
import {EMOTION_FACES,emotionKey,quietEmotions} from './emotion-language.ts';
import {ModelValidationError} from './model-validation.ts';
import {appraisalTags,expressionView,replySticker,type ExpressionState,type ExpressionView} from './expression.ts';
/** The character owns her interpretation. The clock and accepted events own the numbers. */
export type Axes = { p:number; a:number; d:number };
type CompanyGap = Pick<Axes,'p'|'d'>;
export type Affect = Axes & { at:number; eventAt:number; feeling:string; cause:string; missingCompany?:CompanyGap };
export type Appraisal = Axes & { weight:number; turn:boolean; cause:string; tags?:string[]; confidence?:number; feelings?:IssueChange[]; pressure?:PressureChange; bond?:BondChange };
export type Feeling = { emotion:string; affect?:Affect; face?:string; presentation?:ExpressionView };
export function feelingFields(s:Feeling):Feeling{
  return {emotion:s.emotion,...(s.affect?{affect:s.affect}:{}),...(s.face?{face:s.face}:{}),...(s.presentation?{presentation:s.presentation}:{})};
}
/** A reply can choose a sticker without making that choice part of the next mood. */
export function replyFeeling(s:Feeling&{sticker?:boolean;stickerId?:string}){
  const chosenSticker=replySticker(s);
  return {...feelingFields(s),...(chosenSticker?{chosenSticker}:{})};
}
const baseline:Axes={p:12,a:25,d:10};
export const initialAffect=(at:number,feeling='relaxed'):Affect=>({...baseline,at,eventAt:at,feeling,cause:''});

export function readAppraisal(value:unknown):Appraisal|null {
  if(value==null)return null;
  const v=value as Appraisal;
  if(typeof v!=='object'||!['p','a','d','weight'].every(k=>Number.isFinite(v[k as keyof Axes]))||
    [v.p,v.a,v.d].some(n=>Math.abs(n)>1)||v.weight<0||v.weight>1||typeof v.turn!=='boolean'||
    typeof v.cause!=='string'||!v.cause.trim()||v.cause.length>160)throw new ModelValidationError('model_appraisal_invalid',[{field:'appraisal',
      reason:'无实际新事件填null。评价新事件时，p/a/d分别是−1至1的变化方向小数（不是当前三轴分数或点数），weight是0至1，turn是布尔值，cause是1至160字的真实原因。其他已选工作、台词和对象保留。'}]);
  const tags=Array.isArray(v.tags)?[...new Set(v.tags.filter(t=>appraisalTags.includes(t)))].slice(0,6):[];
  const evidence=tags.length&&typeof v.confidence==='number'&&v.confidence>=0&&v.confidence<=1?{tags,confidence:v.confidence}:{};
  const feelings=issueChanges(v.feelings),pressure=pressureChange(v.pressure),bond=bondChange(v.bond);
  return {p:v.p,a:v.a,d:v.d,weight:v.weight,turn:v.turn,cause:v.cause.trim(),...evidence,...(feelings?{feelings}:{}),...(pressure?{pressure}:{}),...(bond?{bond}:{})};
}

export function settleAffect(s:Affect,now:number,target:Axes=baseline,companyTarget?:CompanyGap):Affect{
  const minutes=Math.max(0,now-s.at)/60000;
  const toward=(x:number,b:number,half:number)=>b+(x-b)*Math.pow(.5,minutes/half);
  const next={...s,p:toward(s.p,target.p,90),a:toward(s.a,target.a,15),d:toward(s.d,target.d,45),at:Math.max(now,s.at)};
  if(minutes>0&&(s.missingCompany||companyTarget)){
    // The same decay gives the counterfactual difference if company had been available.
    const p=toward(s.missingCompany?.p??0,companyTarget?.p??0,90);
    const d=toward(s.missingCompany?.d??0,companyTarget?.d??0,45);
    if(Math.max(p,d)>.001)next.missingCompany={p,d};
    else delete next.missingCompany;
  }
  return next;
}
const longingForCompany=(social:number)=>Math.min(1,Math.max(0,(social-.52)/.48));
export function fulfilmentWithCompany(activity:string,fulfilment:number,social:number){
  if(activity!=='quiet'&&activity!=='waiting')return fulfilment;
  return fulfilment+Math.max(0,.55-fulfilment)*.9*longingForCompany(social);
}
export function lifeBaseline(activity:string,monotony:number,energy:number,needs?:{fulfilment:number;social:number}):Axes & {missingCompany?:CompanyGap}{
  const unit=(n:number)=>Math.max(0,Math.min(1,n));
  const boredom=needs?unit((.55-needs.fulfilment)/.55):activity==='quiet'?unit((monotony-20)/35):0;
  const longing=needs?longingForCompany(needs.social):0;
  // A change of posture cannot remove an unmet need. Rest and work change
  // arousal; the positive side of a hobby comes from an actual appraisal.
  const a=activity==='rest'?15:activity==='explore'||activity==='work'?32:baseline.a+boredom*(energy>.4?7:-7);
  const pleasureLoss=30*boredom+12*Math.max(longing,boredom);
  // Company can break the monotony of waiting. A dull job or an unfulfilling
  // solo pursuit retains its own weight even when someone comes to visit.
  const boredomWithCompany=needs?unit((.55-fulfilmentWithCompany(activity,needs.fulfilment,needs.social))/.55):boredom;
  const missingCompany={p:Math.max(0,pleasureLoss-42*boredomWithCompany),d:9*longing};
  return {p:baseline.p-pleasureLoss,a,d:baseline.d-missingCompany.d,missingCompany};
}
export function appraise(current:Affect,label:string,event:Appraisal|null,enjoyment?:'pleased'|'absorbed'):Affect{
  if(!event||!event.weight)return current;
  const weight=event.weight*(event.turn ? .88 : .34);
  const change=(x:number,step:number,low:number,high:number)=>x+Math.abs(step)*((step<0?low:high)-x);
  // A pastime that actually drew her in carries more weight in pleasure alone.
  // Optimism below still applies just once, and both taper near the ceiling.
  const pleasureWeight=event.turn||!enjoyment||event.p<=0?weight:event.weight*(enjoyment==='absorbed'?.64:.46);
  const pleasure=event.p*pleasureWeight;
  // Optimism amplifies a genuinely pleasant event; the extra response tapers as the step approaches its limit.
  const feltPleasure=pleasure>0?pleasure+.4*pleasure*(1-pleasure):pleasure;
  const control=event.d*weight;
  const missing=current.missingCompany;
  return {...current,p:change(current.p,feltPleasure,-100,100),a:change(current.a,event.a*weight,0,100),
    d:change(current.d,control,-100,100),eventAt:current.at,feeling:label,cause:event.cause,
    ...(missing?{missingCompany:{p:missing.p*(1-Math.abs(feltPleasure)),d:missing.d*(1-Math.abs(control))}}:{})};
}

export function feelingFrom(s:Affect,state?:ExpressionState):Feeling{
  const distance=Math.max(Math.abs(s.p-12),Math.abs(s.a-25),Math.abs(s.d-10));
  const originalKey=emotionKey(s.feeling)??s.feeling;
  const idle=['peaceful','relaxed','calm','content','bored'].includes(originalKey)&&s.p<0&&s.a<40&&s.at-s.eventAt>1500000;
  const label=idle?'bored':distance<7&&s.at-s.eventAt>600000?'relaxed':s.feeling;
  const presentation=expressionView(state,s,s.at);
  return {emotion:label,face:presentation.shownId,affect:s,presentation};
}
const emotionalBearing:Record<string,string>={
    anger:'还在气头上时，更在乎守住哪条界限，话可以直接，动作可以停下来',
    aggrieved:'被误解的地方还硌着，可以只说那一点，也可以先收回原本的热络',
    nervous:'还悬着的那件事容易牵住注意，能帮上忙时会留心确认',
    fear:'受惊后会先留意安全，想停一停或靠近熟悉的人都说得通',
    sadness:'失落的时候兴致起得慢，可以安静陪着，不必把每句话接成热闹话题',
    awkward:'有些难为情，可能顿一下或改口；确实做错时会接住自己的责任',
    relief:'紧绷先松开，想接着做什么取决于那件事解决到了哪一步',
    joy:'有高兴的劲儿，容易把最喜欢的那个细节先说出来',
    contentment:'舒服自在，哪怕和人安静待着也能享受',
    playful:'想逗对方一下，接住眼前的小趣处就够了',
    affection:'更愿意靠近，留意对方的感受，也愿意一起安静待着',
    curiosity:'哪个细节出乎意料，就容易在那儿多看一眼',
    anticipation:'心思朝着即将发生的事，可以留点悬念',
    surprise:'第一下可能愣住，弄清发生了什么再接话',
    pride:'对自己做成的那一点有底气，可以坦然认领',
    moved:'在意的是对方具体花了什么心思，轻轻接住也足够',
    bashful:'明明喜欢，开口却有一点迟疑，靠近和躲眼神可以同时发生',
    wry:'觉得反感时更愿意拉开距离，也可以直说不想跟着做',
    bored:'眼前提不起劲，回得淡或换换手里的事都自然',
    focus:'注意力扎在眼前的事上，接话可以利落',
    confusion:'暂时拼不起来的那个地方会让自己停一下',
    dizzy:'动作和接话都可能慢半拍',
    determined:'想清楚了，愿意干脆决定接下来做什么'
};
export function affectContext(s:Affect){
  const feeling=feelingFrom(s).emotion,key=emotionKey(feeling);
  const family=key&&!quietEmotions.has(key)?EMOTION_FACES[key]?.[1]:undefined;
  const appetite=s.p< -18?'原有的不快仍有分量。自选的额外投入要真的值得；亲近的人在场时，你也可以从他那里得到陪伴':
    s.p>30?'现在有余兴。值得一起享受或继续探索的细节较容易吸引你':'当下的兴趣或需要决定愿意参与多少';
  const pace=s.a<35?'激活较低，心思可以慢一些，仍能顺口接话':s.a>60?'激活较高，眼前在意的东西容易激起直接反应':'激活适中，按事情本身的分量回应';
  const agency=s.d< -20?'眼下较缺乏把握，不确定处可以先留白，选择自己愿意承担的部分':
    s.d>20?'眼下对自己的选择有把握，可以带头，也可以坦率地守住边界':'可以自主选择，也愿意同对方商量';
  return {p:+s.p.toFixed(1),a:+s.a.toFixed(1),d:+s.d.toFixed(1),feeling,
    cause:s.cause,expression:[family&&emotionalBearing[family],appetite,pace,agency].filter(Boolean).join('。')};
}
export const APPRAISAL_PROMPT='情绪连续状态由程序按真实时间维护。读当前p愉悦、a激活、d掌控感及缘由，它们直接影响理解、说话和选择。完整输出的头两个字段依次是emotion和appraisal。输出emotion感受语义，并给appraisal:null表示沿用，或{p,a,d,weight,turn,cause,feelings,bond}评价本次真实新事件：p/a/d各在−1至1表示变化方向和幅度，weight在0至1，turn仅在确有改变处境的新事实时为true，cause简短说明哪里触动了你。主人的实际言行也算新事件。上一刻的缘由如果被对方一句话真正改变，松口气、重燃兴致或更受伤都可以据实评价。只是在措辞上客气，内心没动就沿用。按事情本身给变化量，乐观带来的增幅由程序计一次。提起爱好、摆出姿势和计划探索只代表打算；自己读到的快乐留给那次真实见闻评价，不在台词里再加一次。没有新事就沿用。不要重评重述的旧事，也别向用户报数值。先按这个评价考虑回应的态度和身体选择。有明确事实依据时，appraisal 可附tags数组及confidence(0至1)，从这些事件含义中只选确实发生的：'+appraisalTags.join('/')+'。情绪名称本身不证明发生了事件；不要为了表情猜测。持续的心事区分三种：真实责任或处境造成的压力pressure；仍在盼一件将来有结果的事anticipation；对一个具体行为或未解的事仍介意grievance。眼前的喜怒可以和这些事并存。若有延续到往后的具体新变化，写feelings:[{kind,subject,change,strength,source?}]；无变化用[]。subject是简短事实，strength在0到1。新事arises，已知事情的加重grows、缓解eases、兑现或解决resolved沿用原事件的id作为source，见lasting.burdens；grievance也可从otherIncidents认出同一件事。心事可以同时出现或分别结束。期待要逐项区分时态：对尚待兑现的具体结果填outlook:"pending"；已实现填"fulfilled"，取消或落空填"cancelled"。该项quote逐字摘本次输入中说明这一阶段的原话。已发生的结果只改变当下感受或结束同一个期待；就算很高兴，也不要把已到手的事重新列为期待。有延续到往后的负担要能指出具体处境改变的原话，在pressure与grievance的quote里逐字摘出。对压力还要判断新负担由谁承担：bearing:"self"是你自己的责任或限制，"shared"是你实际参与的共同处境，"owner"是只发生在对方身上，"feeling"是你已产生的感受。只听说对方的心情，可以同理、担心，通常不使你多出一份新责任。已有压力、看到自己的分数、只是心情不好、想缓口气或再次讲同一件事，都没有造成新的负担。爱好是否带来放松由真实活动回执另行判断。关系只有信任trust、爱慕affection（含亲近）。人格决定你看重什么；你的喜欢可以和对一件事没把握同时存在。只有主人亲自做的新事、明确承认的事实或有独立核验的结果才登记：bond:{with:"owner",basis:{role:"actor",quote:"本轮原话中含行为的短句",episode:"指向具体对象及发生的事",evidence:"acted/admitted/verified中的一个"},trust?,affection?}。变化方向各在−1至1，不受此刻PAD自动驱动。对照lasting.sources：重述同一经历标retelling，不重复计入；相似的另一件真实新事可以有独立影响。转述他人、未证实的许诺或猜测不登记。失信要按事实与后果给足分量，重新取得信任通常要靠后续兑现。道歉能让你心软；如果实际后果还在，给这件事缓和的机会。误解说清或事情真正补救了，也可以自己决定释怀。重新开心与解决旧事各有来由。没有独立改变长久感情的证据就不填affection。按lasting.posture和已有经历决定要相信哪些前提、何时核实、愿意靠近到哪里，只在合适时表达，照常回答无关话题。两边都有独处的自由；对方表示想独处就给他空间。可说自己的当下偏好，回忆只采用真实来源。';

