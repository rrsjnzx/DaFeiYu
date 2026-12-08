import type {CharacterOutput,GenerationOptions} from './character-turn.ts';
import {assertIdentityText} from './identity.ts';
import {validateReply} from './model.ts';
import {reliableModel,ModelValidationError} from './reliable-model.ts';
import type {PersonaMemory} from './memory-store.ts';

// A bounded, current character state, kept in the existing memory metadata.
// This is an expressed stance, not hidden reasoning or a new long-term memory.
export type ContactWish={mode:'space'|'welcome';quote:string};
export type Perspective={cause:string;attention:string;stance:string;topic?:'parked'|'open';contact?:ContactWish|null};
export type CurrentPerspective=Perspective&{sourceIds:string[];at:string};
export function readContact(value:unknown):ContactWish|undefined{
  const wish=value as ContactWish;
  return wish&&['space','welcome'].includes(wish.mode)&&typeof wish.quote==='string'&&wish.quote.trim().length>=2&&wish.quote.length<=120
    ?{mode:wish.mode,quote:wish.quote.trim()}:undefined;
}
export function validatePerspective(value:unknown):Perspective|null{
  if(value==null)return null;
  const v=value as Perspective;
  // A parked topic has no active focus; null and omission mean exactly the
  // empty string we persist. Keep the actual contact decision in the turn.
  const attention=v.topic==='parked'&&v.attention==null?'':v.attention;
  // The model sees saved stances. Their provenance is assigned by the host
  // again on commit; an echoed timestamp or source never becomes evidence.
  if(typeof v!=='object'||Array.isArray(v)||Object.keys(v).some(k=>!['attention','cause','stance','topic','contact','sourceIds','at','topicRecency'].includes(k))||(v.topic!==undefined&&v.topic!=='parked'&&v.topic!=='open')||
    [v.cause,attention,v.stance].some(s=>typeof s!=='string'||s.length>120||/[\x00-\x1f]/.test(s)))throw new ModelValidationError('model_perspective_invalid',[{field:'perspective',reason:'有立场时用 cause、attention、stance 三个至多120字的单行文本。topic 可为 open 或 parked；放下话题时 attention 可留空。没有新的立场可填 null。'}]);
  const contact=readContact(v.contact);
  return {cause:v.cause.trim(),attention:v.topic==='parked'?'':v.attention.trim(),stance:v.stance.trim(),...(v.topic?{topic:v.topic}:{}),...(contact?{contact}:v.contact===null?{contact:null}:{})};
}
export const PERSPECTIVE_PROMPT='同次JSON输出perspective:null或{cause:"此刻感受的具体缘由",attention:"仍在意的人/话题/疑问",stance:"当前立场或愿望",topic?:"parked或open"}。每项120字内，null沿用。已经搁下的话题填parked并清空attention，对方重新提起可用open。它只记录你的感受和关注，不创建任务、提醒，不写推理过程。';
export const CONTACT_PROMPT='每轮单独判断主人是否允许你主动找他。无论话题是否继续、你的情绪和立场是否改变，顶层 ownerContact 必填。主人希望自己待着、等他先开口时给 {mode:"space",quote:"本轮主人表达这项意愿的逐字原话"}。之前离开的人明确回来聊天、允许你来找他时给 {mode:"welcome",quote:"本轮逐字原话"}。仅插问问题、给指令、转述他人、假设或闲聊都给 {mode:"unchanged"}。独处中照常回答主人主动提出的问题、照办已约定的事。自己想做什么写在 perspective，不能替主人改变意愿。';
export function recentActivityChoices(room:ReturnType<PersonaMemory['surroundings']>|null,events:readonly {id:string;at:string;text:string}[],since:string){
  const choices=[...(room?.travel?.speech.slice(0,1)??(room?.activityDetail?['本鱼这会儿'+room.activityDetail+'。']:[]))];
  for(const event of events){
    if(event.at<since||!event.id.startsWith('activity-house-'))continue;
    try{
      const record=JSON.parse(event.text);
      if(record.state!=='completed'||typeof record.title!=='string'||!record.material)continue;
      if(event.id.startsWith('activity-house-library-'))choices.push('刚才我读了《'+record.title+'》。');
      if(event.id.startsWith('activity-house-studio-'))choices.push('刚才我画了会儿《'+record.title+'》。');
    }catch{/* Historical entries can be plain text without a completion receipt. */}
  }
  return [...new Set(choices)];
}
export type ActivityChoice=number|'unknown'|null;
export function readActivityChoice(choice:unknown,facts:readonly string[]):ActivityChoice{
  if(choice===null||choice==='unknown'||typeof choice==='number'&&Number.isInteger(choice)&&choice>=0&&choice<facts.length)return choice;
  throw new ModelValidationError('model_activity_choice_invalid',[{field:'activityChoice',reason:'仅填写 facts 中一个从 0 开始的数字下标、"unknown" 或 null。'}]);
}
const activityText=(choice:ActivityChoice,facts:readonly string[])=>choice===null?'':choice==='unknown'?'刚才那段的细节我记不准了。':facts[choice]!;

export async function reviewContactWording({id,folder,key,budget,generate,signal,prepared,text}:GenerationOptions,proposal:CharacterOutput){
  const {perspective,ownerContact,activityChoice,activityQuestion,...rest}=proposal;
  const previous=prepared.snapshot.ownerContact,away=previous?.mode==='space';
  const requested=ownerContact===undefined?perspective?.contact:ownerContact;
  const {contact:legacy,...stance}=perspective??{};
  const base={...rest,perspective:perspective?stance as Perspective:perspective};
  if(!away&&(requested===null||requested===undefined&&perspective===undefined))return {output:base,expressionSettled:false};
  const source=prepared.evidence.input.map(entry=>entry.text);
  let contact=requested&&source.some(t=>t.includes(requested.quote))?requested:null;
  const classify=requested===undefined||!!requested&&!contact||away&&!contact;
  const facts=prepared.reunionActivities??[];
  let answer=proposal.reply,activity=activityChoice;
  const questionQuoted=!!activityQuestion&&source.some(line=>line.includes(activityQuestion));
  const verifyQuestion=away&&activityChoice!=null&&(classify||contact?.mode!=='welcome'||!questionQuoted);
  let requestedActivity=!verifyQuestion;
  const legacyReply=away&&activity===undefined&&!!answer.trim()&&!proposal.tool&&!proposal.memory.length&&(classify||contact?.mode==='welcome');
  if(source.length&&(classify||legacyReply||verifyQuestion)){
    let contactChecked=!classify;
    const records:{id:string;text:string}[]=[...(prepared.memoryFacts?.matters??[]),...(prepared.memoryFacts?.ordinary??[])].filter(r=>typeof r.text==='string');
    const classifyPrompt=classify?CONTACT_PROMPT+' 逐句看本轮是否有两个意思。回来重新聊天又问一件事，独立问题不抵消欢迎；只是插问则维持原状。输出 emotion 和 ownerContact。':'主人意愿已确定，只分开旧草稿的独立答话与活动近况。输出 emotion。';
    const questionPrompt=' 独立判断主人本轮是否在问大肥鱼本人的实际活动或刚才的近况。若有，activityQuestion 填明确指向她实际活动的主人逐字原句；若只是插问其他事、提问别人或告诉自己的近况，填 null。是否恢复联系与是否询问她的活动分别判断。';
    const splitPrompt=' 旧草稿还没有把两项回答分开。若主人已经回来，必须另给 answer 和 activityChoice。answer 只选独立答话：若问交代过的人员、物品、安排，选 {record:records 下标} 取回整条已经核实的记忆；其余独立问题选 {quote:"草稿中回答该问题的准确连续原话"}，独立内容没有时填 null。不要新写回答。自己已经做了哪些事只能用 activityChoice 选 facts 的下标；没有依据就用 "unknown"，没有谈及自己的实际活动填 null。主人的事情不能当作你的活动。';
    try{
      await reliableModel({id:id+'-contact',folder,key,budget,generate,signal:AbortSignal.any([signal,AbortSignal.timeout(legacyReply?12000:6500)]),temperature:0,maxTokens:legacyReply?420:180,maxAttempts:legacyReply?2:1,
        messages:[{role:'system',content:classifyPrompt+(verifyQuestion?questionPrompt:'')+(legacyReply?splitPrompt:'')},
          {role:'system',content:JSON.stringify({earlierContact:previous??null,resolvedContact:contact?.mode,draftStance:perspective,...(legacyReply?{draft:answer,records:records.map(r=>r.text),facts}:{})})},
          ...source.map(content=>({role:'user' as const,content}))],
        validate:v=>{
          const a=v as {ownerContact?:unknown;contact?:unknown;activityQuestion?:unknown;answer?:{record?:number;quote?:string}|null;activityChoice?:unknown};
          if(!contactChecked){
            const raw=a.ownerContact===undefined?a.contact:a.ownerContact,wish=readContact(raw);
            if(raw!==null&&(raw as {mode?:string}|null)?.mode!=='unchanged'&&(!wish||!source.some(line=>line.includes(wish.quote))))throw Error('model_contact_evidence_invalid');
            contact=wish??null;contactChecked=true;
          }
          if(verifyQuestion){
            const quote=a.activityQuestion;
            requestedActivity=typeof quote==='string'&&!!quote.trim()&&source.some(line=>line.includes(quote));
          }
          if(legacyReply&&contact?.mode==='welcome'){
            const choice=readActivityChoice(a.activityChoice,facts);
            if(choice!==null){
              const record=a.answer?.record;
              const quote=a.answer?.quote;
              const original=typeof quote==='string'&&!!quote.trim()&&proposal.reply.includes(quote)&&!/\n\s*\n/u.test(quote);
              const selected=a.answer===null?'':typeof record==='number'&&Number.isInteger(record)?records[record]?.text:original?quote:undefined;
              if(selected===undefined)throw new ModelValidationError('model_activity_answer_invalid',[{field:'answer',reason:'有独立问题时保留回答，取相关记录的完整下标或草稿连续原文；没有独立问题填 null。'}]);
              answer=selected;
            }
            activity=choice;
          }
          return {emotion:'平静'};
        }});
    }catch{signal.throwIfAborted();} // Optional attribution cannot discard an accepted answer.
  }
  const spoken=activity===undefined||!requestedActivity?'':activityText(activity,facts);
  let reply=answer||(!requestedActivity?'嗯，我在。':'');
  if(spoken){
    const joined=[answer.trim(),spoken].filter(Boolean).join('\n\n');
    try{validateReply({emotion:proposal.emotion,reply:joined},400,true);assertIdentityText(joined,prepared.snapshot.identity,text);reply=joined;}
    catch{reply=proposal.reply;}
  }
  return {output:{...base,reply,ownerContact:contact},expressionSettled:activity!==undefined||legacyReply};
}
