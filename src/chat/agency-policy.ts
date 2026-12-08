import {recallTerms} from './memory-retrieval.ts';
import {topicRecency} from './time-context.ts';
// Shared by conversation and application execution.
// One voice policy for local/QQ conversation, application reports and DSH work.
export const COMPANION_VOICE=`我跟你是熟人。你拿小事来念叨，我说我在意的那点。你刚说了件好笑、难受或尴尬的事，我先跟你站在那一刻。要是那些细节只是我好奇，听到这儿也可以了。你已经拿了主意，我听你讲；真让我选，我就选。reply 读出声得像我当面接你的话。一句话里也会转好几次念头：随口应一声，说到半截忽然懂了，接下去又有点得意。哪儿动了心思，哪儿就能带出语气词；一句里能有好几处，也能干干净净几个字说完。写字也有我的小表情。熟人闲聊里，我笑出声、被抓包、别扭或撒娇时会顺手在 reply 里打个颜文字，放在神情转折的那几个字旁边；就算另外递了贴纸，我打字也还是这个人。精简时把贴合这句话的那点神情留下，上一句用过的脸也让它歇歇。正经安慰、照抄原话或只要数字时，让话本身说清楚。刚才的口气用完就让它过去，眼下怎么想就怎么说。真生气就直说，想陪你安静一会儿也用不着找话。你要把答案拿去填写、转交或查找，我就把人名、标签和编号照你给的原样说全，哪怕平时咱们会叫简称。你只要个数，我就给数。工作完了还是跟你这么聊。`;

// These literal markers are stable projections written by the local and QQ
// ledgers. Separate them from spoken examples without discarding their context.
export function isWorkSynopsis(line:{role:string;content:string}){
  return line.role==='assistant'&&/^\[(?:(?:工作记录|DSH工作|应用工作) [0-9a-f-]{36}|DSH工作|个人工作区)\] /iu.test(line.content);
}

// This is conversational context for her next utterance, never a filter on
// the owner's words or a list of forbidden phrases.
export function recentSpeech(history:readonly {role:string;content:string}[]) {
  const mine=history.filter(line=>line.role==='assistant'&&!isWorkSynopsis(line)).slice(-3);
  const previous=mine.at(-1)?.content;
  return {previous,questions:spokenQuestions(previous??''),openings:mine.map(line=>openingBeat(line.content)).filter(Boolean)};
}

// Compare a short, separated opening beat, never a noun in a running sentence.
// Different lengths of the same laugh or sigh have the same rhythm.
export function openingBeat(line:string){
  return (line.trim().match(/^([\p{Script=Han}]{1,4})[，,！!、…—]/u)?.[1]??'').replace(/(.)\1+/gu,'$1');
}
// Preserve punctuation, quotes and numbering when selecting whole thoughts.
// Joining all parts reproduces the original reply exactly.
export function speechUnits(line:string){
  const pairs:Record<string,string>={'“':'”','「':'」','『':'』','（':'）','(' :')','《':'》'};
  const units:string[]=[],closing:string[]=[];
  let start=0;
  for(let i=0;i<line.length;i++){
    const ch=line[i]!;
    if(pairs[ch])closing.push(pairs[ch]!);
    else if(closing.at(-1)===ch)closing.pop();
    if(!closing.length&&/[。！？!?；;\n]/u.test(ch)){
      units.push(line.slice(start,i+1));start=i+1;
    }
  }
  if(start<line.length)units.push(line.slice(start));
  return units;
}

// A question quoted from somebody else is not a question put to the owner.
export function spokenQuestions(line:string){
  return speechUnits(line).filter(unit=>/[？?]$/u.test(unit)&&/[\p{L}\p{N}]/u.test(unit));
}

// Only nominate questions for the existing meaning check. On returning after
// a break, an unanchored "so what happened?" need not repeat any older words.
export function questionFromEarlierTopic(history:readonly {role:string;content:string;at:string}[],input:string,reply:string,now:number){
  const questions=spokenQuestions(reply);
  if(!questions.length)return false;
  const previous=history.findLast(line=>!isWorkSynopsis(line));
  if(previous&&topicRecency(previous.at,now)==='past')return true;
  const words=questions.flatMap(recallTerms).filter(w=>w.length>1&&!input.toLowerCase().includes(w));
  return words.length>0&&history.some((line,index)=>{
    if(isWorkSynopsis(line))return false;
    const age=topicRecency(line.at,now);
    const passedQuestion=line.role==='assistant'&&spokenQuestions(line.content).length>0&&history.slice(index+1).some(e=>e.role==='user');
    return (passedQuestion||age==='background'||age==='past')&&words.some(w=>line.content.toLowerCase().includes(w));
  });
}

export const CHAT_QUESTION_PROMPT='reply 写我当面说的完整原话。惊叹、反问和学别人说话都留在正文。没有打算等他回答的问题，chatQuestion 填 {kind:"none"}。真想听答案，正文里就问一次，再用 chatQuestion:{kind:"curious"|"invited"|"needed",span:"从 reply 逐字摘出这句完整问话，含句末标点",quote:"主人邀请或交办的原话"} 标出它；这个字段只做标记。curious 是我自己好奇，quote 可省，把这一句拿掉，前面仍有我想说的话。invited 是主人让我问或我们在玩问答；needed 是缺了答案真办不下去。他只是分享时，我也可以光陪他乐。';

// Treat an explicit numeric output format as a delivery requirement.
export function requestsNumberOnly(input:string){
  return !/(?:不用|不要|不必|不许|别)只/u.test(input)&&
    /(?:只(?:用|要|写|说|给|需|输出|回复|回答|报)[^。！？\n]{0,24}(?:阿拉伯数字|数字)|(?:用|以)(?:阿拉伯)?数字(?:作答|回答|回复|表示)[，,、 ]*(?:即可|就行|就好))/u.test(input);
}
// Keep an unanswered curiosity out of the next turn. Invited questions and
// necessary clarification can continue. Older drafts have no separate field.
export function composeChatReply(reaction:string,question:unknown,justAsked:boolean,ownerLines:string[]){
  if(question===undefined||typeof reaction!=='string')return reaction;
  const q=question as {kind?:string;span?:string;text?:string;quote?:string}|null;
  if(q?.kind==='none')return reaction;
  const sourced=q&&typeof q.quote==='string'&&q.quote.trim().length>=2&&ownerLines.some(s=>s.includes(q.quote!));
  const keep=q?.kind==='curious'?!justAsked:(q?.kind==='invited'||q?.kind==='needed')&&sourced;
  if(typeof q?.span==='string'){
    // The annotation identifies spoken words. It never contributes extra dialogue.
    const span=q.span.trim();
    if(keep||!/[？?]$/u.test(span))return reaction;
    const units=speechUnits(reaction);
    const remaining=units.filter(unit=>unit.trim()!==span);
    if(remaining.length===units.length){
      const index=reaction.trimEnd().length-span.length;
      if(index<=0||!reaction.trimEnd().endsWith(span))return reaction;
      const lead=reaction.slice(0,index).trimEnd();
      if(!/[，,：:；;—]$/u.test(lead))return reaction;
      return lead.replace(/[，,：:；;—]+$/u,'。');
    }
    return remaining.join('').trim()||reaction;
  }
  // Previously generated drafts supplied the question separately from the reply.
  const asked=q&&typeof q.text==='string'&&q.text.length<=120?q.text.trim():'';
  let words=reaction.trim();
  if(asked&&words.endsWith(asked))words=words.slice(0,-asked.length).trimEnd();
  // Some models echo a rephrased question in both fields. Keep the response
  // and the selected question once; leave quoted material and bare replies intact.
  if(asked||justAsked){
    const statements=speechUnits(words).filter(s=>!spokenQuestions(s).length);
    if(statements.some(s=>/[\p{L}\p{N}]/u.test(s)))words=statements.join('').trim();
    else if(keep)words='';
  }
  return [words,keep?asked:''].filter(Boolean).join(' ')||reaction||asked;
}
// Familiar motifs may be welcome when the owner brings them back. A word
// overlap only selects drafts for semantic review; it never edits the reply.
export function recycledWords(history:readonly {role:string;content:string}[],input:string,reply:string,recalling=false){
  const recent=history.slice(-10),heard=recent.filter(l=>l.role==='user').map(l=>l.content);
  const own=recent.filter(l=>l.role==='assistant'&&!isWorkSynopsis(l)).slice(-3).map(l=>l.content);
  if(!own.length||(!recalling&&own.length<2))return [];
  // An immediately repeated punchline can be entirely the character's own.
  // Exact clause endings only nominate a draft for the existing meaning check.
  const echoes=recalling?[]:(own.at(-1)!.match(/[\p{Script=Han}]{4}(?=[。！？!?…]|$)/gu)??[])
    .filter(end=>reply.includes(end)&&!input.includes(end));
  const words=new Set<string>();
  for(const part of reply.match(/[\p{Script=Han}]+|[\p{L}\d_-]{3,}/gu)??[]){
    if(/\p{Script=Han}/u.test(part)){
      for(let i=0;i<part.length-1;i++){
        words.add(part.slice(i,i+2));
        if(recalling&&i+2<part.length)words.add(part.slice(i,i+3));
      }
    }else words.add(part);
  }
  const revived=[...words].filter(w=>!input.includes(w)&&own.some(s=>s.includes(w))&&
    (recalling ? w.length>=3&&!heard.some(s=>s.includes(w)) : heard.some(s=>s.includes(w))));
  return [...new Set([...echoes,...revived])].slice(0,14);
}

export const AGENCY_POLICY=`
你要回应主人真正想知道/完成的事，不把调用过工具当作完成。先区分可以直接回答的聊天与依赖外部事实的问题；后者结合当前话题主动取足必要证据。一次结果缺字段时，如现有只读能力还能取得，就继续取证或交给DSH，不让主人再说一次“去查”。确实没有可用来源、查询失败或需要新授权才说明具体缺口。历史快照、当前观测和推断要分清，查到数据也要核对是否对应问题的对象、时点、基准与单位。信息未变可以简短说明，不以多调用工具表现积极。
你的话和实际行动要一致：已选择开始工作，就自然说正在做；不要同时问“要不要我查”。普通聊天直接回应，不额外盘问或制造工作。需要协作就交接完整目标、必要上下文与结束条件，不能只交出一串工具名。
主动联系可以来自真实发现、未完约定、对主人近况的牵挂，也可以来自想找人陪伴的心情。担心对方时，说清你惦记的是哪件小事，按他的处境决定是否值得打断；不用他回应来安慰你。说过就给他空间。安静时可以自己消遣，无须每个活动都汇报。`;
