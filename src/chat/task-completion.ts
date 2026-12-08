import type {Stock} from '../connections/tonghuashun.ts';
import {PAPER_CAPABILITIES,paperOrderIssue} from '../paper-capabilities.ts';
import {validateConditions,describeRules,evaluatePaperConditions,type PaperConditions} from './paper-conditions.ts';
import {ModelValidationError} from './model-validation.ts';
import {TASK_REPORT_MAX_CHARS} from '../text-limits.ts';

export type QuoteEvidence={quoteId:string;source:string;stock:string;name:string;last:number;sourceTime:string;fetchedAt:string;[key:string]:unknown};
export type PaperPlan={simulationOnly:true;stock:Stock;name:string;quoteId:string;referencePrice:number;quoteTime:string;sessionDate:string;quantity:number;reason:string;risks:string;conditions:PaperConditions;conditionVersion:1;validation:ReturnType<typeof evaluatePaperConditions>;entryCondition:string;abandonCondition:string;execution:'not_submitted';requiresFreshQuoteAtOpen:true;requiresSimulatedBalanceCheck:true;capabilityCheck?:{profileId:string;maxNotional:number|null;referenceNotional:number}};
export type ReadbackProgress={draftId:string;commentId:string;platform:string;state:string;attempts:number;maxAttempts:number};
type SourceItem={id?:unknown;text?:unknown;replies?:SourceItem[]};
type SourceReceipt={result?:{items?:SourceItem[];root?:SourceItem}};
export function receiptComments(result:SourceReceipt['result']){
  const items=[...(Array.isArray(result?.items)?result.items:[]),...(result?.root?[result.root]:[])];
  for(let i=0;i<items.length;i++)if(Array.isArray(items[i]?.replies))items.push(...items[i]!.replies!);
  return items;
}
// Copy the chosen passage from the same recorded item. The model chooses
// the passage and the line around it; the original evidence never changes.
export function spokenSource(line:string,quote:{step:number;id:string|number;text:string;numberRequest?:string;fullRequest?:string}|null|undefined,receipts:SourceReceipt[],owner:string){
  const slot='{{引文}}';
  const invalid=(reason:string)=>new ModelValidationError('spoken_source_invalid',[{field:'sourceQuote',reason}]);
  if(!quote){
    if(typeof line==='string'&&line.includes(slot))throw invalid('台词要展示原文时提供对应的 sourceQuote。');
    return line;
  }
  const result=receipts[quote.step-1]?.result;
  const source=receiptComments(result).find(item=>item.id!=null&&String(item.id)===String(quote.id)&&typeof item.text==='string');
  if(!source||typeof source.text!=='string')throw invalid('用真实条目 id 及所在的 evidenceIndex。');
  if(typeof quote.text!=='string'||!quote.text.trim()||!source.text.includes(quote.text))throw invalid('text 必须逐字取自所选条目的一个连续片段，亦可取消引用自行概括。');
  if(typeof line!=='string'||line.split(slot).length>2)throw invalid('reply 可放一个 {{引文}}，其余部分按主人的原话自由作答。');
  const requested=typeof quote.numberRequest==='string'&&quote.numberRequest.trim()&&owner.includes(quote.numberRequest);
  const reference=requested&&!line.includes(String(source.id))?'（编号 '+source.id+'）':'';
  const full=typeof quote.fullRequest==='string'&&quote.fullRequest.trim()&&owner.includes(quote.fullRequest);
  const passage=full?source.text:quote.text,citation='「'+passage+'」'+reference;
  if(full&&!line.includes(slot)&&!line.includes(passage))throw invalid('主人要这条发言原话。把 {{引文}} 放在要展示的位置，宿主会带入整条。');
  const spoken=line.includes(slot)?line.replace(slot,()=>citation):line.trim()?line+reference:citation;
  if(spoken.length>TASK_REPORT_MAX_CHARS)throw invalid('选更短的连续原文，给回复中其他交付项留出篇幅。');
  return spoken;
}
export function validQuote(q:any,now=Date.now()):q is QuoteEvidence{
  const age=now-Date.parse(q?.sourceTime);
  return !!q&&typeof q.quoteId==='string'&&/^(SH|SZ):\d{6}$/.test(q.stock)&&Number.isFinite(q.last)&&q.last>0&&Number.isFinite(age)&&age>=-60000&&age<=7*86400000;
}
export function needsPaperPlan(text:string){return /模拟/.test(text)&&/选股|选一只|选.*股票|查数据|买入计划|模拟计划/.test(text);}
export function researchProgress(readbacks:ReadbackProgress[],quotes:QuoteEvidence[],plan:PaperPlan|undefined,required:boolean){
  const pending:any[]=[],blocked:any[]=[];
  for(const r of readbacks){
    if(r.state==='observed')continue;
    const item={goal:'comment_readback',...r,nextTool:'comment.verify'};
    (r.attempts>=r.maxAttempts?blocked:pending).push(item);
  }
  const candidates=[...new Set(quotes.filter(q=>validQuote(q)).map(q=>q.stock))];
  if(required&&!plan)pending.push({goal:'paper_plan',nextTool:'paper.plan'});
  return {pending,blocked,canFinish:pending.length===0,success:pending.length===0&&blocked.length===0,candidateStocks:candidates};
}
export function makePaperPlan(a:any,quotes:QuoteEvidence[],calendar?:{nextSession:string}):PaperPlan{
  if(a.simulationOnly!==true||!['SH','SZ'].includes(a.market)||!/^\d{6}$/.test(a.code))throw Error('paper_plan_simulation_only');
  const valid=quotes.filter(q=>validQuote(q)),quote=valid.find(q=>q.quoteId===a.quoteId&&q.stock===a.market+':'+a.code);
  if(!quote)throw Error('paper_plan_quote_required');
  if(!Number.isSafeInteger(a.quantity)||a.quantity<PAPER_CAPABILITIES.lotSize||a.quantity>PAPER_CAPABILITIES.maxQuantity||a.quantity%PAPER_CAPABILITIES.lotSize)throw Error('paper_plan_quantity');
  if(typeof a.sessionDate!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(a.sessionDate)||!Number.isFinite(Date.parse(a.sessionDate+'T00:00:00Z'))||new Date(a.sessionDate+'T00:00:00Z').toISOString().slice(0,10)!==a.sessionDate||[0,6].includes(new Date(a.sessionDate+'T09:30:00+08:00').getUTCDay()))throw Error('paper_plan_session_date');
  if(calendar&&a.sessionDate!==calendar.nextSession)throw Error('paper_plan_calendar_mismatch');
  const prose:Record<string,string>={};
  for(const k of ['reason','risks']){
    if(typeof a[k]!=='string'||a[k].trim().length<5||a[k].length>240)throw Error('paper_plan_conditions_required');
    prose[k]=a[k].trim();
  }
  if(a.entryCondition!==undefined||a.abandonCondition!==undefined)throw Error('paper_plan_use_structured_conditions');
  const conditions=validateConditions(a.conditions),validation=evaluatePaperConditions(conditions,quote,quote.stock,a.sessionDate);
  if(!validation.allFieldsAvailable)throw Error('paper_plan_condition_data_missing');
  const issue=paperOrderIssue(a.market,a.code,a.quantity,quote.last);
  if(issue)throw Error(issue==='paper_stock_not_supported'?'paper_plan_stock_not_supported':'paper_plan_order_limit');
  const capabilityCheck={profileId:PAPER_CAPABILITIES.id,maxNotional:PAPER_CAPABILITIES.maxNotional,referenceNotional:Math.round(quote.last*a.quantity*100)/100};
  return {capabilityCheck,simulationOnly:true,stock:{market:a.market,code:a.code},name:quote.name,quoteId:quote.quoteId,referencePrice:quote.last,quoteTime:quote.sourceTime,sessionDate:a.sessionDate,quantity:a.quantity,...prose as Pick<PaperPlan,'reason'|'risks'>,conditions,conditionVersion:1,validation,entryCondition:describeRules(conditions.entry,'且'),abandonCondition:describeRules(conditions.abandon,'或'),execution:'not_submitted',requiresFreshQuoteAtOpen:true,requiresSimulatedBalanceCheck:true};
}
export function stockLabels(plan:PaperPlan,quotes:QuoteEvidence[]=[]){
  const name=plan.name.trim(),labels=[plan.stock.code,name];
  const others=quotes.filter(q=>q.stock!==plan.stock.market+':'+plan.stock.code).map(q=>q.name);
  // Only unambiguous prefixes of the actual quoted name; no guessed ticker map.
  for(let size=2;size<name.length;size++){const prefix=name.slice(0,size);if(!others.some(n=>n.startsWith(prefix)))labels.push(prefix);}
  return [...new Set(labels)].filter(Boolean);
}
export function mentionsSessionDate(reply:string,date:string){
  const [year,month,day]=date.split('-').map(Number);
  const dates=[...reply.matchAll(/(?<!\d)(?:(\d{4})\s*[-/.年]\s*)?(\d{1,2})\s*[-/.月]\s*(\d{1,2})(?:日|号)?(?!\d)/g)];
  return dates.some(m=>(!m[1]||Number(m[1])===year)&&Number(m[2])===month&&Number(m[3])===day);
}
export function missingReportFacts(reply:string,plan?:PaperPlan,quotes:QuoteEvidence[]=[]){
  const missing:string[]=[];
  if(plan){
    if(!stockLabels(plan,quotes).some(label=>reply.includes(label)))missing.push('selectedStock:'+plan.stock.code);
    if(!mentionsSessionDate(reply,plan.sessionDate))missing.push('sessionDate:'+plan.sessionDate);
  }
  return missing;
}
