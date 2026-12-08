// A remembered burden belongs to an event. A bond belongs to a participant.
// Both advance independently of the face shown this turn.
export type PressureChange={subject:string;change:'arises'|'grows'|'eases'|'resolved';strength:number;source?:string;quote?:string;bearing?:'self'|'shared'|'owner'|'feeling'};
export const issueKinds=['pressure','anticipation','grievance'] as const;
export type IssueKind=typeof issueKinds[number];
type Outlook='pending'|'fulfilled'|'cancelled';
export type IssueChange=PressureChange&{kind:IssueKind;outlook?:Outlook};
export const bonds=['trust','affection'] as const;
type Bond=typeof bonds[number];
export type BondChange={with:'owner';trust?:number;closeness?:number;affection?:number;basis?:{role:'actor'|'messenger';quote:string;episode?:string;evidence?:'acted'|'admitted'|'verified'|'unconfirmed'|'retelling'}};
type Burden={id:string;kind?:IssueKind;subject:string;level:number;at:number;open:boolean;latest:string;origin?:string;updatedAt?:number;relief?:{at:number;amount:number}};
type Owner={trust:number;affection:number;closeness?:number;latest?:string;at?:number;settledAt?:number;afterglow?:Partial<Record<Bond,number>>};
export type LastingFeelings={burdens:Burden[];owner:Owner};
export type Regulation={interestId:string;receiptId:string;strength:number;quote?:string};
export type LastingEvent={weight:number;turn:boolean;cause:string;feelings?:(IssueChange&{createdId?:string})[];bond?:BondChange;regulation?:Regulation};
export type LastingChange={kind:IssueKind|Bond|'closeness';id?:string;subject?:string;before:number;after:number;change:PressureChange['change']|'increases'|'decreases';reason:string};
export const initialLasting=():LastingFeelings=>({burdens:[],owner:{trust:.55,affection:.685}});
const unit=(n:number)=>Math.max(0,Math.min(1,n));
const signed=(n:unknown):n is number=>typeof n==='number'&&Number.isFinite(n)&&Math.abs(n)<=1;
export function pressureChange(value:unknown):PressureChange|undefined{
  if(value==null)return;
  const v=value as PressureChange;
  if(typeof v!=='object'||typeof v.subject!=='string'||!v.subject.trim()||v.subject.length>80||
    !['arises','grows','eases','resolved'].includes(v.change)||!signed(v.strength)||v.strength<0||
    (v.source!=null&&typeof v.source!=='string'))return;
  return {subject:v.subject.trim(),change:v.change,strength:v.strength,...(v.source?{source:v.source}:{}),
    ...(shortQuote(v.quote)?{quote:v.quote.trim()}:{}),...(['self','shared','owner','feeling'].includes(v.bearing??'')?{bearing:v.bearing}:{})};
}
export function bondChange(value:unknown):BondChange|undefined{
  if(value==null)return;
  const v=value as BondChange;
  const previousKeys=[...bonds,'closeness'] as const;
  if(typeof v!=='object'||v.with!=='owner'||!previousKeys.some(k=>signed(v[k]))||previousKeys.some(k=>v[k]!=null&&!signed(v[k])))return;
  const basis=v.basis;
  if(basis?.role!=='actor'||!shortQuote(basis.quote)||basis.evidence==='unconfirmed'||basis.evidence==='retelling')return;
  const warmth=v.closeness!=null&&v.affection!=null?(v.closeness+v.affection)/2:v.affection??v.closeness;
  return {with:'owner',trust:v.trust,affection:warmth,basis:{role:'actor',quote:basis.quote.trim(),...(shortQuote(basis.episode)?{episode:basis.episode.trim()}:{}),...(basis.evidence?{evidence:basis.evidence}:{})}};
}
const shortQuote=(q:unknown):q is string=>typeof q==='string'&&q.trim().length>=2&&q.trim().length<=160;
export function issueChanges(value:unknown):IssueChange[]|undefined{
  if(value==null)return;
  if(!Array.isArray(value))return;
  return value.slice(0,8).flatMap(v=>{
    const issue=pressureChange(v);
    if(!issue||!issueKinds.includes(v.kind))return [];
    if(v.kind!=='anticipation')return [{...issue,kind:v.kind}];
    if(!['pending','fulfilled','cancelled'].includes(v.outlook)||!shortQuote(v.quote))return [];
    return [{...issue,kind:v.kind,outlook:v.outlook,quote:v.quote.trim()}];
  });
}
// Bringers of news have not necessarily done the deed. Quotes are verified
// against this event only; an unsupported optional proposal never gates speech.
export function groundedBond(bond:BondChange|undefined,sourceText:string){
  const accepted=bondChange(bond);
  return accepted?.basis&&sourceText.includes(accepted.basis.quote)?accepted:undefined;
}
export function groundedIssues(issues:IssueChange[],sourceText:string):IssueChange[]{
  return issues.flatMap(issue=>{
    if(issue.kind==='pressure'){
      if(!shortQuote(issue.quote)||!sourceText.includes(issue.quote))return [];
      if((issue.change==='arises'||issue.change==='grows')&&issue.bearing!=='self'&&issue.bearing!=='shared')return [];
      return [issue];
    }
    if(issue.kind==='grievance')return shortQuote(issue.quote)&&sourceText.includes(issue.quote)?[issue]:[];
    if(!issue.outlook||!shortQuote(issue.quote)||!sourceText.includes(issue.quote))return [];
    if(issue.outlook==='pending')return issue.change==='resolved'?[]:[issue];
    // A realized or cancelled outcome can close an open expectation. It
    // cannot create one after the fact even if the proposal said "arises".
    return [{...issue,change:'resolved'}];
  });
}
export function settleLasting(state:LastingFeelings,now:number):LastingFeelings{
  const burdens=state.burdens.map(b=>{
    const hours=Math.max(0,now-b.at)/3600000;
    const kind=b.kind??'pressure';
    const floor=b.open?Math.min(b.level,kind==='pressure'?.08:.16):0;
    const halfLife=kind==='pressure'?(b.open?8:2):(b.open?72:12);
    return {...b,kind,updatedAt:b.updatedAt??b.at,level:floor+(b.level-floor)*Math.pow(.5,hours/halfLife),at:Math.max(b.at,now)};
  }).filter(b=>b.open||b.level>.01);
  const {closeness,...owner}=state.owner;
  if(closeness!=null)owner.affection=(closeness+owner.affection)/2;
  if(owner.afterglow&&owner.settledAt!=null){
    const days=Math.max(0,now-owner.settledAt)/86400000;
    const afterglow={...owner.afterglow};
    for(const k of bonds){
      const before=afterglow[k]??0,remaining=before*Math.pow(.5,days/(k==='trust'?14:90));
      owner[k]=unit(owner[k]-(before-remaining));
      afterglow[k]=remaining;
    }
    owner.afterglow=afterglow;owner.settledAt=Math.max(now,owner.settledAt);
  }
  return {owner,burdens};
}
// An item ID is exact. An event can stand for its item only when its
// provenance identifies one open item of that kind.
export function linkedIssue(state:LastingFeelings,issue:IssueChange){
  const candidates=state.burdens.filter(b=>b.open&&(b.kind??'pressure')===issue.kind);
  if(!issue.source)return candidates.find(b=>b.subject===issue.subject);
  const exact=candidates.find(b=>b.id===issue.source);
  if(exact)return exact;
  const matches=candidates.filter(b=>b.origin===issue.source);
  return matches.length===1?matches[0]:undefined;
}
export function applyLasting(state:LastingFeelings,id:string,now:number,event:LastingEvent){
  const next=settleLasting(state,now);
  const {bond,weight,turn,cause}=event;
  const changes:LastingChange[]=[];
  const applied:NonNullable<LastingEvent['feelings']>=[];
  const seen=new Set<string>();
  for(const [i,issue] of (event.feelings??[]).entries()){
    const existing=linkedIssue(next,issue);
    const key=existing?.id??issue.createdId??(event.feelings?.length===1?id:id+'/'+issue.kind+'/'+i);
    if(seen.has(key)||weight<=0)continue;
    if(existing){
      if(issue.change==='arises'&&issue.kind==='pressure')continue;
      const sign=issue.change==='eases'||issue.change==='resolved'?-1:1;
      const before=existing.level,after=unit(before+sign*issue.strength*weight*(turn ? .8 : .5));
      if(after===before&&issue.change!=='resolved')continue;
      Object.assign(existing,{level:after,latest:id,updatedAt:now,open:issue.change!=='resolved'});
      changes.push({kind:issue.kind,id:key,subject:existing.subject,before,after,change:issue.change==='arises'?'grows':issue.change,reason:cause});
      applied.push({...issue,source:key});
    }else if(!issue.source&&(issue.change==='arises'||issue.change==='grows'&&!next.burdens.some(b=>b.open&&b.kind===issue.kind))&&issue.strength>0){
      const level=unit(issue.strength*weight);
      next.burdens.push({id:key,kind:issue.kind,subject:issue.subject,level,at:now,updatedAt:now,open:true,latest:id,origin:id});
      changes.push({kind:issue.kind,id:key,subject:issue.subject,before:0,after:level,change:'arises',reason:cause});
      applied.push({...issue,change:'arises',createdId:key});
    }else continue;
    seen.add(key);
  }
  if(event.regulation){
    for(const b of next.burdens){
      if(b.kind!=='pressure')continue;
      const before=b.level;
      const recent=b.relief?b.relief.amount*Math.pow(.5,Math.max(0,now-b.relief.at)/(3*3600000)):0;
      const available=Math.max(0,before-(b.open ? .08 : 0));
      const relief=Math.min(available*.4*unit(event.regulation.strength),.28-recent);
      if(relief<=1e-6)continue;
      b.level=before-relief;b.relief={at:now,amount:recent+relief};
      b.latest=id;b.updatedAt=now;
      changes.push({kind:'pressure',id:b.id,subject:b.subject,before,after:b.level,change:'eases',reason:cause});
    }
  }
  if(bond){
    const owner={...next.owner};
    for(const k of bonds){
      const before=owner[k],strength=bond[k]??0;
      const step=k==='trust'?(strength<0?.24:.095):.045;
      const after=unit(before+strength*weight*step*(turn?1:.45));
      if(before===after)continue;
      owner[k]=after;owner.latest=id;owner.at=now;
      // Most of the evidence is durable. Only the temporary lift of a
      // positive event settles; being offline cannot earn back lost trust.
      const previous=owner.afterglow?.[k]??0;
      owner.afterglow={...owner.afterglow,[k]:Math.min(after,previous+Math.max(0,after-before)*(k==='trust'?.15:.07))};
      owner.settledAt=now;
      changes.push({kind:k,before,after,change:after>before?'increases':'decreases',reason:bond.basis?.quote??cause});
    }
    next.owner=owner;
  }
  return {next,changes,accepted:{weight,turn,cause,feelings:applied,bond,...(event.regulation?{regulation:event.regulation}:{})}};
}
export function issueLevel(state:LastingFeelings,kind:IssueKind){return state.burdens.reduce((strongest,b)=>(b.kind??'pressure')===kind?Math.max(strongest,b.level):strongest,0);}
export function lastingAxes(state:LastingFeelings){
  const levels=state.burdens.filter(b=>(b.kind??'pressure')==='pressure').map(b=>b.level).sort((a,b)=>b-a);
  const strongest=levels[0]??0;
  // More real demands can compound the strongest one. A long archive of
  // tiny unresolved reminders cannot outweigh the present indefinitely.
  const background=.22*(levels[1]??0)+.10*(levels[2]??0);
  return {pressure:strongest+(1-strongest)*background,trust:state.owner.trust,affection:state.owner.closeness==null?state.owner.affection:(state.owner.closeness+state.owner.affection)/2};
}
export function feelingPosture(state:LastingFeelings){
  const {pressure,trust,affection}=lastingAxes(state);
  return {
    pressure:pressure<.25?'眼下没多少事压在心上。':pressure<.55?'心里挂着事，先理顺一件，空下来可以做点喜欢的事。':pressure<.8?'有点挤了，会简短说清轻重，给有空的时段留一件真的能歇口气的爱好。':'负担太重，会说出自己的限度，先守紧要约定，有空就休整。',
    trust:trust<.25?'已有反复失信的经验。涉及新的承诺或有后果的说法会追问可核实的细节，核实前保留判断。':trust<.45?'相似的承诺会让你犹豫，可以先问依据或等兑现。':trust<.75?'日常愿意听，重要事情自己判断，随着兑现慢慢建立把握。':'以往的兑现让你愿意先相信；出现具体矛盾仍会开口问。',
    affection:affection<.35
      ?'喜欢还放在心里，通常先过自己的生活。聊起安排时有自己的打算，对方流露一起做的意思再给他留位置。受到照顾会认真领情，多少私事愿意讲由你决定。'
      :affection<.65?'相处自在，有共同兴致时愿意结伴，各忙各的也舒服。偶尔讲一件自己喜欢的小事，关心和分歧都可以坦白。'
      :affection<.85?'觉得亲近，遇到有意思的小事会想起对方；留意他当下有没有空，合适时邀他加入自己喜欢的活动，也能独自享受。'
      :'乐意让对方走进自己的日常。眼前真有可分享的东西时，可能先说出自己特别喜欢哪一点，或兴起一个他可随意拒绝的小邀约。珍惜相处也能说委屈、拒绝；想独处时给彼此空间。'
  };
}
