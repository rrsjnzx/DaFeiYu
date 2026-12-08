import {createHash} from 'node:crypto';
import {join} from 'node:path';
import {readdirSync} from 'node:fs';
import {readJson,saveJson} from './state.ts';
import type {CommunityIpc} from '../connections/community-ipc.ts';
import type {PaperOrder} from '../connections/tonghuashun-paper.ts';
import {taskGoalText,type RecordStep,type Request} from './task-recovery.ts';
import {paperOrderIssue} from '../paper-capabilities.ts';
import {readOnlyFor,siteOwnerText} from './application-scope.ts';
import {authorizePaperOrder,boundPaperAccount,paperLedgerDirectory,scheduledPaperOperation} from '../connections/paper-timing.ts';
import {possibleTimedOrder} from '../work/scheduled-paper.ts';
import {spokenTimes} from './time-context.ts';

export function paperTradingEnabled(root:string){return readJson<any>(join(root,'private/connections/paper-access.json'),{}).autonomousSimulation===true;}
export const PAPER_TRADING_PROMPT=`模拟交易工具已内置，支持自主选股，不要求主人逐只点名。只连接同花顺虚拟交易所，不存在实盘路径。宿主会提供本任务是否获准模拟交易；只读、旧任务恢复和只准备计划时不得交易。
paper.quote {market:"SH"或"SZ",code:6位代码,side:"buy"或"sell"} 查询当前模拟交易报价/涨跌停价，返回quoteId；
paper.place {simulationOnly:true,market,code,side:"buy"或"sell",quoteId,price:限价,quantity:100的整数倍} 实际提交模拟委托。quoteId 使用本任务该股票的最新 ths.quote 或同方向 paper.quote 回执，后者还提供涨跌停价。按模拟可用资金/可卖持仓决定价量。模拟交易端提交前会按买卖方向重新查账户、报价和限价。主人只让选股或查行情时只查询。
paper.cancel {simulationOnly:true,orderId,date:"YYYYMMDD"} 撤销已读取的模拟可撤委托；订单号从本任务paper.account或paper.place实际回执取得。已成交部分不能撤销。
paper.verify {operationId} 只读核对刚提交的操作或 paper.account.pendingOperations 中的旧单。若未取得合同号，回查会列出同日同方向价量相符的候选。即使只剩一项也不能当作本单；主人在原话中明确确认自己的合同号后，带 confirmedOrderId 核实并关联，不能重新下单。
observed 表示查到了委托，filled>0 才有实际成交。随后用 paper.account 刷新资金、持仓和委托。quantity 是总持仓，available 是可卖股数，缺字段表示未知。后续问当前状态再读快照，不执行旧计划。`;

const isMutation=(r:RecordStep)=>['paper.place','paper.cancel'].includes(r.tool.name)&&['observed','accepted','dispatching','unknown'].includes(r.result?.state);
// A later verification invalidates an account snapshot only when it reveals
// an order state the snapshot didn't already contain. Polling the same open
// order doesn't change the cash, holdings or evidence it was read alongside.
function currentAccountIndex(receipts:RecordStep[],mutation:number){
 const expected=receipts[mutation]?.result?.account;
 const index=receipts.findLastIndex(r=>r.tool.name==='paper.account'&&r.result?.simulated===true&&(!expected||r.result.account===expected));
 if(index<=mutation)return -1;
 const account=receipts[index]!.result;
 const equivalent=receipts.slice(index+1).every(({tool,result})=>{
  if(tool.name!=='paper.verify'||result?.state!=='observed')return true;
  const seen=result.observed;
  if(!account.account||result.account!==account.account||!seen?.orderId||!seen.date)return false;
  const previous=account.orders?.find((o:PaperOrder)=>o.orderId===seen.orderId&&o.date===seen.date);
  return previous&&(['stock','side','quantity','price','status','filled','averageFillPrice'] as const).every(key=>previous[key]===seen[key]);
 });
 return equivalent?index:-1;
}
function hasUnboundOrderTime(ownerText:string,turn:string){
 const now=Date.now(),at=new Date(now).toISOString();
 return ownerText.split(/[，,。！？；;\n]/u).some(text=>{
   if(!possibleTimedOrder(text))return false;
   if(/(?:等(?:到|会|下|开)|开(?:市|盘)(?:了|后|再|才)|届时|到时|收盘前|明天|后天|下周)/u.test(text))return true;
   const times=spokenTimes([{id:turn,text,at}],now);
   if(!times.length)return false;
   if(times.some(t=>t.phase==='未到'))return true;
   if(/昨天|前天|上次|刚才|之前|当时/u.test(text)&&times.every(t=>t.phase==='已过'))return false;
   return !/(?:现在|立刻|立即|马上|当场|即刻).{0,8}(?:买|卖|下单)/u.test(text);
 });
}
export function paperStateBrief(receipts:RecordStep[]):string|undefined{
 const mutation=receipts.findLastIndex(isMutation),account=currentAccountIndex(receipts,mutation);
 const submitted=receipts[mutation]?.result;
 const verified=submitted?.operationId?receipts.findLastIndex((r,i)=>i>mutation&&r.tool.name==='paper.verify'&&r.tool.args?.operationId===submitted.operationId&&r.result?.state==='observed'):-1;
 const order=receipts[verified]?.result??submitted,parts:string[]=[];
 const freshAccount=account>=0;
 const observed=(freshAccount?receipts[account]?.result?.orders?.find((o:any)=>o.orderId===order?.orderId&&(!order.date||o.date===order.date)):undefined)??order?.observed;
 if(order)parts.push('模拟'+(order.kind==='cancel'?'撤单':'委托')+' '+(order.input?.stock??observed?.stock??'')+' #'+(order.orderId??'待确认')+'：'+(observed?.status??order.state)+'，成交'+(observed?.filled??'未知')+'股');
 if(freshAccount){
  const a=receipts[account]!.result;
  const positions=!Array.isArray(a.positions)?'未知':a.positions.length?a.positions.slice(0,3).map((p:any)=>p.stock+' '+(p.quantity??'未知')+'股/可卖'+(p.available??'未知')+'股').join('、'):'空';
  parts.push('账户快照 '+(a.checkedAt??receipts[account]!.at)+'，可用'+(a.available??'未知')+'元；持仓'+positions);
 }else if(mutation>=0)parts.push('尚无交易后的账户快照，不能沿用交易前资金或持仓');
 if(!parts.length)return;
 return (parts.join('；').slice(0,155)+'。这是历史回执，当前状态须只读刷新。').slice(0,180);
}
export function savedPaperReceipts(root:string,jobId:string){
 if(!/^[a-f0-9-]{36}$/.test(jobId))return [];
 const folder=join(root,'private/qq-tools/jobs',jobId);let names:string[];
 try{names=readdirSync(folder).filter(n=>/^step-\d+\.json$/.test(n)).sort((a,b)=>Number(a.match(/\d+/)![0])-Number(b.match(/\d+/)![0]));}catch{return [];}
 return names.map(n=>readJson<RecordStep>(join(folder,n),null as any)).filter(Boolean);
}
export const savedPaperBrief=(root:string,jobId:string)=>paperStateBrief(savedPaperReceipts(root,jobId));

export function paperTradeGoals(text:string):('paper.place'|'paper.cancel')[]{
 text=siteOwnerText(text,'tonghuashun');
 const positive=text.split(/[，,。！？；;\n]/).filter(s=>!/(?:只读|仅阅读|不要|不用|别|暂不|不下单|计划|准备|观察|明天|下次|能不能|能否|是否|权限)/.test(s)).join('。');
 if(!/模拟/.test(text))return [];
 return [...(/买入|买一|买点|买些|下单|卖出/.test(positive)?['paper.place' as const]:[]),...(/撤单|撤销.{0,8}委托/.test(positive)?['paper.cancel' as const]:[])];
}
// Reuse one execution path for local and QQ. Operation identities come from
// the job and order payload, never from a model-generated retry nonce.
export function paperTradingTask({root,folder,jobId,request,community,receipts}:{root:string;folder:string;jobId:string;request:Request;community:CommunityIpc;receipts:RecordStep[]}){
 const ownerText=siteOwnerText(request.ownerText,'tonghuashun');
 const requireWrite=()=>{
  if(!request.paperTrading||request.access==='read-only'||request.verificationOf||request.delegation)throw Error('paper_task_not_authorized');
  if(request.paperWindow&&request.ownerText!==request.paperWindow.ownerText)throw Error('paper_schedule_source_mismatch');
  // An explicit read-only preparation clause ends when its separately authorized order becomes due.
  const writeText=request.paperWindow?ownerText.split(/[，,。！？；;\n]/u).filter(s=>!/(?:先|现在|目前|此时).{0,5}(?:只|仅)(?:查|看|读|核对)/u.test(s)).join('，'):ownerText;
  if(readOnlyFor(writeText,'tonghuashun')||/(?:只|仅)(?:需|想|要)?(?:查|核对|核实)|不下单|别下单|不要.{0,6}(?:交易|下单|买入)/.test(writeText))throw Error('paper_task_not_authorized');
 };
 const progress=()=>{
 const items:any[]=paperTradeGoals(taskGoalText(request)).map(name=>{
  const records=receipts.filter(r=>r.tool.name===name),done=records.find(r=>r.result?.state==='observed');
  const checked=receipts.filter(r=>r.tool.name==='paper.verify'&&records.some(p=>p.result?.operationId===r.tool.args.operationId));
  if(done||checked.some(r=>r.result?.state==='observed'))return null;
  const attempted=records.find(r=>isMutation(r)||r.result?.state==='rejected');
  if(attempted&&isMutation(attempted))return null; // Its individual receipt is checked below.
  // Different preflight errors can be progress toward one valid order.
  // Treat only consecutive failures for the same reason as an exhausted retry.
  const recent=records.slice(-3),last=recent.at(-1)?.result;
  if(last?.error==='paper_before_not_before'||last?.error?.startsWith('paper_schedule'))
    return {blocked:true,goal:'simulated_trade',operation:name,nextTool:'none',state:last.error};
  const previous=records.at(-1);
  if(!attempted&&name==='paper.place'&&previous&&last?.error==='paper_current_quote_required'){
    const {market,code,side}=previous.tool.args;
    // paper.place already checked this instrument and direction. A fresh
    // read can repair the reference; only the character can choose to submit.
    const refreshed=receipts.slice(receipts.indexOf(previous)+1).findLast(r=>r.tool.name==='paper.quote'&&
      r.tool.args.market===market&&r.tool.args.code===code&&r.tool.args.side===side);
    if(!refreshed)return {blocked:false,goal:'simulated_trade',nextTool:'paper.quote',args:{market,code,side}};
    if(refreshed.result?.quoteId)return {blocked:false,goal:'simulated_trade',nextTool:name,quoteId:refreshed.result.quoteId};
  }
  if(attempted||(recent.length===3&&last?.error&&recent.every(r=>r.result?.ok===false&&r.result.error===last.error)))
    return {blocked:true,goal:'simulated_trade',nextTool:'none',operation:name,state:attempted?.result?.state??last.error};
  return {blocked:false,goal:'simulated_trade',nextTool:name};
 }).filter(Boolean);
 for(const receipt of receipts.filter(isMutation)){
  const order=receipt.result;
  if(order.state==='observed')continue;
  const checks=receipts.filter(r=>r.tool.name==='paper.verify'&&r.tool.args.operationId===order.operationId);
  if(checks.some(r=>r.result?.state==='observed'))continue;
  const blocked=!order.operationId||checks.length>=3||checks.some(r=>r.result?.reconciliation?.needsOwnerReceipt);
  if(!items.some(p=>p.goal==='paper_readback'&&p.operationId===order.operationId))
   items.push({blocked,goal:'paper_readback',nextTool:blocked?'none':'paper.verify',operationId:order.operationId,state:order.state,attempts:checks.length});
 }
 const mutation=receipts.findLastIndex(isMutation),after=receipts.slice(mutation+1);
 if(mutation>=0&&currentAccountIndex(receipts,mutation)<0){
  const failed=after.filter(r=>r.tool.name==='paper.account'&&r.result?.ok===false).length;
  items.push({blocked:failed>=3,goal:'post_trade_account',nextTool:failed>=3?'none':'paper.account',failures:failed});
 }
 return items;
 };
 const execute=async(name:string,a:any)=>{
  if(name==='paper.quote'){
   if(!['SH','SZ'].includes(a.market)||!/^\d{6}$/.test(a.code)||!['buy','sell'].includes(a.side))throw Error('paper_quote_args');
   return {...await community.paperQuote(a.market,a.code,a.side),side:a.side,quoteId:createHash('sha256').update(jobId+JSON.stringify(a)+Date.now()).digest('hex').slice(0,32)};
  }
  if(name==='paper.verify'){
    if(a.orderId!==undefined){
      if(typeof a.orderId!=='string'||!/^\d{1,32}$/.test(a.orderId)||a.operationId!==undefined||a.confirmedOrderId!==undefined||
        a.date!==undefined&&(typeof a.date!=='string'||!/^\d{8}$/.test(a.date)))throw Error('paper_verify_order_args');
      const account=await community.paperAccount();
      if(account?.simulated!==true||typeof account.account!=='string'||!Array.isArray(account.orders))throw Error('paper_account_snapshot_unavailable');
      const priorAccount=receipts.findLast(r=>r.tool.name==='paper.account'&&r.result?.simulated===true&&r.result.account)?.result.account;
      if(priorAccount&&account.account!==priorAccount)throw Error('paper_account_changed');
      const matches=account.orders.filter((row:PaperOrder)=>row.orderId===a.orderId&&(!a.date||row.date===a.date));
      if(matches.length!==1)throw Error(matches.length?'paper_order_date_required':'paper_order_not_in_account_snapshot');
      return {simulated:true,state:'observed',account:account.account,checkedAt:new Date().toISOString(),orderId:a.orderId,date:matches[0]!.date,observed:matches[0]};
    }
    if(typeof a.operationId!=='string'||!a.operationId)throw Error('paper_verify_id_required');
    const current=receipts.some(r=>['paper.place','paper.cancel'].includes(r.tool.name)&&r.result?.operationId===a.operationId
      ||r.tool.name==='paper.account'&&r.result?.pendingOperations?.some((p:any)=>p.operationId===a.operationId));
    if(!current)throw Error('paper_operation_not_current');
    const confirmedOrderId=a.confirmedOrderId;
    if(confirmedOrderId!==undefined){
      // Only explicit owner confirmation can link an ambiguous server receipt.
      const confirmations=request.ownerText.split(/[，,。！!；;\n]/).map(s=>s.trim().match(/^(?:我(?:已(?:经)?)?|已(?:经)?)?(?:确认|核实)(?:这笔|这次|该笔|这个)?(?:模拟)?(?:委托|订单)?的?(?:合同号|委托号)(?:为|是)?[\s:：#]*(\d+)$/)?.[1]).filter(Boolean);
      if(request.delegation||typeof confirmedOrderId!=='string'||confirmations.length!==1||confirmations[0]!==confirmedOrderId)throw Error('paper_owner_receipt_confirmation_required');
    }
    return community.paperVerify(a.operationId,confirmedOrderId);
  }
  requireWrite();if(a.simulationOnly!==true)throw Error('paper_simulation_required');
  let payload:any;
  if(name==='paper.place'){
   if(!['buy','sell'].includes(a.side))throw Error('invalid_side');
   const issue=paperOrderIssue(a.market,a.code,a.quantity,a.price);if(issue)throw Error(issue);
   const quote=typeof a.quoteId==='string'&&a.quoteId?receipts.findLast(r=>r.result?.quoteId===a.quoteId):undefined;
   // Both receipts can identify the selected instrument. The paper exchange
   // always obtains its own side-specific price and limits before dispatch.
   let quotedAt=NaN;
   if(quote?.tool.name==='paper.quote'&&quote.result.market===a.market&&quote.result.stock===a.code&&quote.result.side===a.side)
     quotedAt=quote.result.time;
   else if(quote?.tool.name==='ths.quote'&&quote.result.stock===a.market+':'+a.code&&quote.result.freshness!=='unknown_or_delayed')
     quotedAt=Date.parse(quote.result.sourceTime);
   if(!Number.isFinite(quotedAt)||quotedAt<Date.now()-120000||quotedAt>Date.now()+5000)throw Error('paper_current_quote_required');
   payload={side:a.side,market:a.market,stock:a.code,price:a.price,quantity:a.quantity};
   if(!request.paperWindow&&hasUnboundOrderTime(ownerText,request.turn))throw Error('paper_scheduled_grant_required');
   const account=receipts.findLast(r=>r.tool.name==='paper.account'&&r.result?.simulated===true)?.result?.account??boundPaperAccount(root);
   authorizePaperOrder(paperLedgerDirectory(root),account,payload,request.paperWindow?.grantId,undefined,ownerText);
  }else if(name==='paper.cancel'){
   if(request.paperWindow)throw Error('paper_schedule_order_mismatch');
   if(!/^\d+$/.test(a.orderId)||!/^\d{8}$/.test(a.date))throw Error('paper_cancel_args');
   const known=receipts.some(r=>r.tool.name==='paper.account'&&r.result?.cancellable?.some((o:any)=>o.orderId===a.orderId&&o.date===a.date)||r.tool.name==='paper.place'&&r.result?.orderId===a.orderId&&r.result?.date===a.date);
   if(!known)throw Error('paper_order_not_read');payload={orderId:a.orderId,date:a.date};
  }else throw Error('paper_tool_invalid');
  const operationId=name==='paper.place'&&request.paperWindow?scheduledPaperOperation(request.paperWindow.grantId):
    'chat-'+createHash('sha256').update(jobId+name+JSON.stringify(payload)).digest('hex').slice(0,40);
  const file=join(folder,'paper-actions',operationId+'.json');
  const prior=readJson<any>(file,null);
  if(prior&&JSON.stringify(prior.payload)!==JSON.stringify(payload))throw Error('operation_id_conflict');
  if(prior?.result)return prior.result;
  saveJson(file,{operationId,tool:name,payload,at:prior?.at??new Date().toISOString(),state:'dispatching'});
  const result=name==='paper.place'?await community.paperPlace(operationId,payload,request.paperWindow?.grantId,ownerText):await community.paperCancel(operationId,payload);
  saveJson(file,{operationId,tool:name,payload,result,at:new Date().toISOString()});return result;
 };
 return {execute,progress};
}
