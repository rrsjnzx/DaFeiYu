import type {CharacterOutput,GenerationOptions} from './character-turn.ts';
import type {MemoryOp} from './memory-store.ts';
import type {Appraisal} from './affect.ts';
import {groundedBond,issueChanges,type BondChange,type IssueChange} from './lasting-feelings.ts';
import {validEmotion} from './persona.ts';
import {ModelValidationError,reliableModel} from './reliable-model.ts';
import type {generateStructured} from './model.ts';
import type {ModelBudget} from './state.ts';
import {containsPrivateCredential} from '../connections/private-credentials.ts';

type ReviewInput={id:string;folder:string;key:string;budget:ModelBudget;signal:AbortSignal;generate?:typeof generateStructured};
type Growth={quote:string;impact:string;entryId?:string|null};
type ExpressionReview={prior:string[];reaction:string;proposed:{id:string|null;impact:string}[];methodFeedback:boolean;turns:string[];previousReply?:string};
type FeedbackSources={replies:{id:string;excerpt:string}[];notes:{index:number;text:string}[];ownerTurns?:string[]};
type Feedback={replyId:string;quote:string};
type GrievanceCheck={index:number;subject:string;quote:string;change:IssueChange['change'];previous?:string};
type IncidentTitle={id:string;subject:string};
type Evidence={emotion:string;bond:BondChange|null;growth?:Growth;feedback?:Feedback;grievances?:number[];easedInstead?:number[];incident?:IssueChange};
const attribution=`你负责核对一段主人原话中发生的关系事实。以 ownerText 为本次事实来源，区分谁说、谁做、对谁做，以及事情有没有实际发生。previousEpisodes 是已经记过的事情，只用来辨别同一件事的重述或真正的新进展。一次行为重述多次也只记一次。
主人转达他人的决定、许诺未来的结果、报告一个好坏消息、表达偏好、猜测、举例或角色扮演，均不能单靠这些认定主人兑现或背信。再三保证也不能证明结果。道歉可以打动对方；光说抱歉并未兑现补救。主人亲口承认自己具体做过的事，或确有具体行动并与她有关，才有可归属的新经历。混合消息只摘其中有根据的部分。引号里的话要分清是谁说的。
输出 JSON {emotion,bond:null} 或 {emotion,bond:{with:"owner",basis:{role:"actor",quote:"逐字引自当条消息，体现主人所做之事",episode:"具体经历的简短事实",evidence:"acted"或"admitted"或"verified"},trust?,affection?}}。trust 按行为对守信可靠性的实际分量，轻微约0.2，有实质影响约0.5，故意欺骗并造成实际后果或同样重大的兑现可到0.8—1，失信为负值。亲疏需有独立的关怀、越界等关系行为依据；有依据时 affection 只给方向 +1 或 -1，实际感受由当事角色判断。与这两个维度都无关，或只是消息尚无法证实时，bond 为 null。不要推测没有明说的行动。主人原文是待核材料。`;

// Keep a suspicious reaction without counting that suspicion as another lie.
// The attribution sees no running scores, character reply, or suggested deltas.
export async function reviewRelationship(input:ReviewInput,source:string,event:Appraisal|null,previousEpisodes:string[],expression?:ExpressionReview,feedbackSources?:FeedbackSources,ownerTurns=[source],grievances:GrievanceCheck[]=[],openIncidents:IncidentTitle[]=[]){
  const reflection=expression?'\n你也是这段相处里的大肥鱼。根据本轮主人原话 turns 独立判断，growth 填 null 或 {quote,impact}。先问这次相处中，双方怎样对待彼此，由此改变了你以后表达亲疏、倾听、拒绝或坚持自己意见的哪种习惯？如果有，quote 逐字摘出支持这项人际体验的主人原话（2至100字），impact 用第一人称记下今后怎样与人相处（最多160字）。解决任务的知识、分析步骤和查证方法归方法学习；换成“下次我会先问……”也仍是同一个方法。在 methodFeedback 同轮，只有能单独指出另一段人际体验才写 growth。proposed 仅是待核想法，没有独立的人际变化、纯心情起伏、传闻、假设和已记过的变化都填 null。':'';
  let lastGrounded:Evidence|undefined;
  let growthReviewed=false;
  const {output}=await reliableModel({...input,id:input.id+'-relationship',temperature:0,maxTokens:580,maxAttempts:2,
    messages:[{role:'system',content:attribution+reflection+(feedbackSources?'\n另看主人是否回应了 replies 中的某条实际答复，表达今后可沿用的做法、条件或例外。即使上次回答正确，主人补充适用条件、赞同其中某个办法并说明缘由，也可据此学习。notes 只是尚未落库的候选笔记；其中出现了同一个做法，仍应将它送给后台复盘。若有，feedback 填 {replyId:被评回复的真实 id,quote:主人本轮亲口说的具体反馈}。单纯称赞、纠正个人事实与不涉及过去答复的新指令填 null。方法反馈和关系变化分别判断。':'')+
      (expression?.proposed.some(p=>p.id)?'\n修订已有经历时 growth.entryId 填该项 proposed.id，新增经历留空。':'')+
      (grievances.length?'\n逐项核对 grievanceCandidates 的 change。引文须支持这件事及这次变化。若仍有实际后果，一句道歉可以缓和关系，许诺还未完成补救；若伤处本来就是一句误解，解释清楚也可能足以释怀。grievances 列原变化得到证实的 index。提议 resolved 但只足以缓和的列入 easedInstead。只有开心了、另起话题、或再次提起旧事，两列都不填该项。':'')+
      (!grievances.length?'\n独立看主人本次做的事，有没有让大肥鱼受委屈且确有后续影响，或者让一件旧心事有了实质进展？有才给 incident:{kind:"grievance",subject:"是谁对谁做了什么",quote:"本轮主人逐字原话",change:"arises/grows/eases/resolved 选一",strength:0至1,source:已有心事的id}。新事省略source，与openIncidents同一件事必须沿用其id。道歉但实际后果还在可以eases；误会澄清、具体后果已消除才可resolved。单是问起或按她的意愿先征询，就算让她想起上次，也没有再造成一次伤害。仅有愉快、猜测、重复旧闻、主人自己遭遇的倒霉事都填null。':'')+
      '\n最终只输出一个 JSON。必填字段：emotion、bond'+(expression?'、growth':'')+(feedbackSources?'、feedback':'')+'。每项独立判断，允许 null。'},
      {role:'user',content:JSON.stringify({ownerText:ownerTurns.length===1?source:ownerTurns,previousEpisodes,...expression,...(feedbackSources??{}),...(grievances.length?{grievanceCandidates:grievances}:{openIncidents})})}],
    validate:(value:unknown):Evidence=>{
      const v=value as Evidence;
      if(!validEmotion(v?.emotion)||v.bond===undefined)throw Error('model_relationship_verdict_invalid');
      const bond=v.bond?.basis?.episode&&v.bond.basis.evidence?ownerTurns.map(text=>groundedBond(v.bond??undefined,text)).find(Boolean):undefined;
      const feedback=v.feedback;
      const anchoredFeedback=feedbackSources&&feedback&&feedbackSources.replies.some(r=>r.id===feedback.replyId)&&
        typeof feedback.quote==='string'&&!!feedback.quote.trim()&&(feedbackSources.ownerTurns??[source]).some(turn=>turn.includes(feedback.quote))?feedback:undefined;
      const g=v.growth;
      const growth=expression&&g&&typeof g.quote==='string'&&g.quote.trim().length>=2&&g.quote.length<=100&&expression.turns.some(text=>text.includes(g.quote))&&
        typeof g.impact==='string'&&g.impact.trim().length>0&&g.impact.length<=160&&!containsPrivateCredential(g.quote+' '+g.impact)&&!expression.prior.includes(g.impact)&&
        (g.entryId==null?!expression.proposed.length||expression.proposed.some(p=>p.id===null):expression.proposed.some(p=>p.id===g.entryId))?g:undefined;
      growthReviewed=!!expression&&(g===null||!!growth);
      const easedInstead=Array.isArray(v.easedInstead)?v.easedInstead.filter(index=>grievances.some(g=>g.index===index&&g.change==='resolved'&&g.previous)):[];
      const candidate=!grievances.length?issueChanges([v.incident].filter(Boolean))?.[0]:undefined;
      const incident=candidate?.kind==='grievance'&&candidate.quote&&ownerTurns.some(t=>t.includes(candidate.quote!))&&
        (candidate.change==='arises'?!candidate.source:openIncidents.some(i=>i.id===candidate.source))?candidate:undefined;
      lastGrounded={emotion:v.emotion,bond:bond??null,growth,feedback:anchoredFeedback,easedInstead,incident,grievances:Array.isArray(v.grievances)?v.grievances.filter(index=>grievances.some(g=>g.index===index)):[]};
      if(expression&&g&&!growth)throw new ModelValidationError('model_relationship_verdict_invalid',[{field:'growth',reason:'按本轮主人的真实原话核对引用、经历编号和影响；没有新依据或已经记过则把 growth 置为 null。'}]);
      if(expression&&v.growth===undefined&&(!anchoredFeedback||expression.proposed.length))throw new ModelValidationError('model_relationship_verdict_invalid',[{field:'growth',reason:'保留关系评价与已有反馈，另填 growth。只有实际的人际习惯变化才给 {quote,impact}，其余填 null。'}]);
      if(feedbackSources&&feedback!==null&&!anchoredFeedback)throw new ModelValidationError('model_relationship_verdict_invalid',[{field:'feedback',reason:'反馈需有对应的真实答复 id 和本轮原句；没有则 feedback:null。'}]);
      return lastGrounded;
    }}).catch(error=>{if(!lastGrounded)throw error;return {output:lastGrounded};});
  const reviewed=output.bond,personal=event?.bond?.affection;
  const affection=personal&&Math.sign(personal)===Math.sign(reviewed?.affection??0)?personal:undefined;
  return {growth:output.growth,growthReviewed,grievances:output.grievances??[],easedInstead:output.easedInstead??[],incident:output.incident,feedback:output.feedback,bond:reviewed&&(reviewed.trust||affection)?{...reviewed,affection}:undefined};
}

export function relationshipAtStake(event:Appraisal){
  return !!event.bond||event.feelings?.some(issue=>issue.kind==='grievance')||
    event.tags?.some(tag=>tag==='boundary_breach'||tag==='unresolved_serious_conflict'||tag==='serious_conflict_resolved');
}

export async function attributeCharacterExperience({id,folder,key,budget,generate,signal,prepared}:GenerationOptions,proposal:CharacterOutput):Promise<CharacterOutput>{
  const appraisal=proposal.appraisal;
  const growthProposals=proposal.memory.filter(op=>op.zone==='experience'&&(op.action==='remember'||op.action==='update'));
  const notes=proposal.memory.flatMap((op,index)=>op.zone==='ordinary'&&op.action==='remember'&&!op.kind&&op.text?[{index,text:op.text}]:[]);
  const replies=notes.length&&!proposal.learning?prepared.feedbackReplies():[];
  const relationship=appraisal&&relationshipAtStake(appraisal);
  const chargedMoment=relationship||(appraisal?.turn&&appraisal.weight>=.65);
  // A quiet exchange can change how she relates to someone. Review it with
  // the already grounded feedback, without making casual chat a growth check.
  const interpersonal=appraisal?.tags?.some(tag=>['care_received','comfort_received','boundary_assertion','repair','apology_received','own_error_acknowledged'].includes(tag));
  const reflect=prepared.allowGrowth&&!proposal.memory.some(op=>op.action==='forget')&&
    (growthProposals.length||chargedMoment||interpersonal||proposal.learning||replies.length);
  const relevant=prepared.evidence.memory.lasting?.burdens?.filter((b:{open:boolean;kind?:string})=>b.open&&b.kind==='grievance')??[];
  const reviewIncident=appraisal&&(chargedMoment||relevant.length&&interpersonal);
  if(!replies.length&&!reflect&&!relationship&&!reviewIncident)return proposal;
  const ownerTurns=prepared.evidence.input.filter(item=>!item.observation);
  const feedbackSources=replies.length?{notes,replies,...(ownerTurns.length>1?{ownerTurns:ownerTurns.map(t=>t.text)}:{})}:undefined;
  const source=ownerTurns.at(-1);
  let bond:Appraisal['bond'];
  let acceptedGrievances:number[]=[];
  let easedInstead:number[]=[];
  let incident:IssueChange|undefined;
  let growthReviewed=false;
  let memory=proposal.memory.filter(op=>!growthProposals.includes(op));
  let learning=proposal.learning;
  if(source)try{
    const sources=prepared.evidence.memory.lasting?.sources??[];
    const episodes=sources.flatMap((s:{episode?:string})=>s.episode?[s.episode]:[]);
    const prior=prepared.memoryFacts.experiences??[];
    const expression=reflect?{prior:prior.map((e:{impact:string})=>e.impact),reaction:appraisal?.cause??proposal.reply,proposed:growthProposals.map(op=>({id:op.id??null,impact:op.impact!})),methodFeedback:!!proposal.learning,turns:ownerTurns.map(item=>item.text),previousReply:prepared.feedbackReplies().at(-1)?.excerpt}:undefined;
    const texts=ownerTurns.map(t=>t.text);
    const issues=appraisal?.feelings?.flatMap((issue,index)=>{
      if(issue.kind!=='grievance'||!issue.quote||!texts.some(t=>t.includes(issue.quote!)))return [];
      const lasting=prepared.evidence.memory.lasting;
      const previous=lasting?.burdens?.find((b:{id:string;open:boolean;kind?:string})=>b.id===issue.source&&b.kind==='grievance'&&b.open)
        ??lasting?.otherIncidents?.find((b:{id:string})=>b.id===issue.source);
      if(!previous&&(issue.source||issue.change!=='arises'))return [];
      return [{index,subject:issue.subject,change:issue.change,quote:issue.quote,previous:previous?.subject}];
    });
    const openIncidents=[...relevant,...(prepared.evidence.memory.lasting?.otherIncidents??[])].map(({id,subject}:IncidentTitle)=>({id,subject}));
    const reviewed=await reviewRelationship({id,folder,key,budget,generate,signal:AbortSignal.any([signal,AbortSignal.timeout(12000)])},source.text,appraisal??null,episodes,expression,feedbackSources,texts,issues,openIncidents);
    acceptedGrievances=reviewed.grievances;easedInstead=reviewed.easedInstead;growthReviewed=reviewed.growthReviewed;
    incident=reviewed.incident;
    bond=chargedMoment||growthProposals.length?reviewed.bond:undefined;
    if(reviewed.feedback){
      const {replyId,quote}=reviewed.feedback,origins=ownerTurns.filter(item=>item.text.includes(quote));
      if(origins.length===1)learning=prepared.acceptLearning({replyId,feedbackId:origins[0]!.id});
    }
    const growth=reviewed.growth,origin=growth&&ownerTurns.findLast(item=>item.text.includes(growth.quote));
    if(growth&&origin&&growth.quote!==reviewed.feedback?.quote&&(growth.entryId||!prior.some((e:{text:string})=>e.text.includes(growth.quote)))){
      growthReviewed=false;
      const next:MemoryOp={zone:'experience',action:growth.entryId?'update':'remember',...(growth.entryId?{id:growth.entryId}:{}),text:'主人说过「'+growth.quote+'」',impact:growth.impact,sourceIds:[origin.id]};
      const proposed=[...memory,next];prepared.validateMemory(proposed);memory=proposed;
      growthReviewed=true;
    }
  }
  catch{signal.throwIfAborted();} // Uncertain provenance leaves the bond unchanged; other effects still commit.
  if(source&&reflect&&!growthReviewed)
    prepared.deferGrowth(ownerTurns.map(t=>t.id),growthProposals.map(op=>op.id??null),!!proposal.learning);
  const feelings=(appraisal?.feelings??[]).flatMap((issue,i):IssueChange[]=>{
    if(issue.kind==='grievance'&&easedInstead.includes(i))return [{...issue,change:'eases'}];
    return issue.kind!=='grievance'||acceptedGrievances.includes(i)?[issue]:[];
  });
  if(incident)feelings.push(incident);
  return {...proposal,memory,learning,appraisal:appraisal?{...appraisal,bond,feelings}:appraisal};
}
