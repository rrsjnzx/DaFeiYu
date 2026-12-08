// One interpretation for model-visible receipts, completion and diagnostics.
// Unknown external writes remain unknown: retry permission is never inferred.
import type {TaskReceipt} from './task-contract.ts';
import {supportsPaperStock} from '../paper-capabilities.ts';
export type OperationOutcome='succeeded'|'not_executed'|'waiting'|'unavailable'|'unknown'|'failed';
export function nativeFileAccess(tool:string){
  if(tool==='read'||tool==='read_image')return 'read';
  if(tool==='write'||tool==='edit'||tool==='draw_pixel_art')return 'write';
  return null;
}
export type OperationResult={outcome:OperationOutcome;error?:string;retry:'none'|'readback'|'after_event'|'after_correction'};
export function operationResult(value:any):OperationResult{
  const state=value?.state,error=typeof value?.error==='string'?value.error:undefined;
  if(state==='approval_pending'||state==='waiting_login')return {outcome:'waiting',retry:'after_event'};
  if(['sending','dispatching','claimed','accepted','accepted_unverified','unknown_or_rejected','unknown'].includes(state))return {outcome:'unknown',error,retry:'readback'};
  if(state==='not_sent')return {outcome:'not_executed',error,retry:'after_correction'};
  if(['approval_rejected','rejected'].includes(state))return {outcome:'not_executed',error,retry:'none'};
  if(value?.ok===false){
    if(error&&/uncertain|unknown_receipt/.test(error))return {outcome:'unknown',error,retry:'readback'};
    if(error&&/unavailable|timeout|network|http_5\d\d/.test(error))return {outcome:'unavailable',error,retry:'after_event'};
    return {outcome:'failed',error,retry:'after_correction'};
  }
  return {outcome:'succeeded',retry:'none'};
}
export function resultError(value:any){return ['failed','unavailable','unknown'].includes(operationResult(value).outcome);}
// A conversational handoff needs to know what actually happened, without
// inheriting commands, private paths, account details or the material itself.
export function briefOperations(receipts:TaskReceipt[],ownerRequest:string){
  const rows=[],seen=new Set<string>();
  for(let i=receipts.length-1;i>=0&&rows.length<8;i--){
    const {tool,target,inherited,result}=receipts[i]!,v=result as {cachedThisTask?:boolean;sourceKinds?:unknown;frameCount?:number;simulated?:boolean;platform?:string;commentId?:string}|null;
    if(inherited||!v||v.cachedThisTask||tool==='dsh.bundle'||!/^[-\w.]{1,64}$/.test(tool))continue;
    const outcome=operationResult(v).outcome;
    // Public content IDs distinguish two self-selected works without exposing
    // private account numbers, paths or arbitrary text from a tool result.
    const comment=['comment.publish','comment.verify'].includes(tool);
    const publicSubject=(tool.startsWith('bili.')||comment&&v.platform==='bilibili')&&/^BV[a-zA-Z0-9]{10}$/.test(target)
      ||(['ths.posts','ths.comments'].includes(tool)||comment&&v.platform==='tonghuashun')&&/^\d{1,24}$/.test(target)
      ||tool==='ths.quote'&&/^(?:SH|SZ):\d{6}$/.test(target);
    const subject=target&&target.length<=64&&(ownerRequest.includes(target)||publicSubject)?target:undefined;
    const kinds=Array.isArray(v.sourceKinds)?v.sourceKinds.filter((k):k is string=>typeof k==='string'&&/^[a-z_]{1,32}$/.test(k)).slice(0,4):[];
    const facts={tool,outcome,...(subject?{subject}:{}),...(comment&&v.commentId&&/^\d{1,24}$/.test(v.commentId)?{commentId:v.commentId}:{}),...(kinds.length?{sourceKinds:kinds}:{}),
      ...(typeof v.frameCount==='number'&&Number.isSafeInteger(v.frameCount)&&v.frameCount>=0?{frameCount:v.frameCount}:{}),...(v.simulated===true?{simulated:true}:{})};
    const key=JSON.stringify(facts);if(seen.has(key))continue;
    seen.add(key);rows.push(facts);
  }
  return rows.reverse();
}
// Batch reads describe returned objects, not the number of requests. Derive
// identities from the original receipt so older ledgers need no rewriting.
export function witnessedPaperAction(submission:TaskReceipt,proof:TaskReceipt=submission):TaskReceipt|undefined{
  const order=submission.result as any,read=proof.result as any,row=read?.observed;
  if(!['paper.place','paper.cancel'].includes(submission.tool)||order?.kind!==submission.tool.slice(6)||
     !order.operationId||!order.account||read?.account!==order.account||read.state!=='observed'||!row?.orderId||
     read.orderId!==row.orderId||!/^\d{8}$/.test(row.date)||read.date&&read.date!==row.date)return;
  if(proof!==submission&&proof.tool!=='paper.verify')return;
  if(order.orderId?order.orderId!==row.orderId:read.operationId!==order.operationId)return;
  const expectedDate=order.date??(Number.isFinite(Date.parse(order.at))?new Date(order.at).toLocaleDateString('sv-SE',{timeZone:'Asia/Shanghai'}).replaceAll('-',''):undefined);
  if(expectedDate!==row.date)return;
  const input=order.input;
  if(order.kind==='place'){
    if(!input||!['buy','sell'].includes(input.side)||!['SH','SZ'].includes(input.market)||!/^\d{6}$/.test(input.stock)||
      row.stock!==input.stock||typeof row.side!=='string'||!row.side.endsWith(input.side==='buy'?'买入':'卖出')||
      row.quantity!==input.quantity||!Number.isSafeInteger(input.quantity)||input.quantity<=0||!Number.isFinite(input.price)||input.price<=0||
      Math.round(row.price*100)!==Math.round(input.price*100))return;
  }else if(input?.orderId!==row.orderId||input.date!==row.date||!['全部撤单','部分撤单','已撤','部撤'].includes(row.status))return;
  return {...submission,result:{...order,state:'observed',orderId:row.orderId,date:row.date,observed:row}};
}

export function operationTargets(tool:string,target:string,value:any,requested?:readonly string[]):string[]{
  if(tool==='paper.quote'||tool==='ths.quote'||tool==='paper.place'||tool==='paper.cancel'||tool==='paper.verify'&&value?.observed?.orderId){
    const stock=value?.input?.stock??value?.stock??value?.observed?.stock;
    const market=value?.input?.market??value?.market??(typeof stock==='string'?['SH','SZ'].find(m=>supportsPaperStock(m,stock)):undefined);
    const instrument=/^(SH|SZ):\d{6}$/.test(stock)?stock:/^(SH|SZ)$/.test(market)&&/^\d{6}$/.test(stock)?market+':'+stock:undefined;
    const id=value?.orderId??value?.observed?.orderId??instrument;
    if(!id)return [target];
    if(requested?.length===0)return [id];
    const labels=[...new Set<string>([id,instrument,instrument?.slice(3)].filter(Boolean))];
    return requested?labels.filter(label=>requested.includes(label)):labels;
  }
  if(tool==='paper.account'&&value?.simulated===true){
    // An unqualified account read counts once. A check naming particular
    // orders must match their actual rows in this account snapshot.
    if(requested?.length===0)return [target];
    const orders=Array.isArray(value.orders)?value.orders:[];
    const stocks=[...orders,...(Array.isArray(value.positions)?value.positions:[])].flatMap((o:any)=>{
      const market=typeof o?.stock==='string'?['SH','SZ'].find(m=>supportsPaperStock(m,o.stock)):undefined;
      return market?[o.stock,market+':'+o.stock]:[];
    });
    const labels=new Set<string>([target,...orders.map((o:any)=>o?.orderId),...stocks].filter(s=>typeof s==='string'&&s));
    return [...labels].filter(id=>!requested||requested.includes(id));
  }
  const batch=tool==='bili.search'?value?.videos:tool==='ths.posts'?value?.items:undefined;
  if(tool!=='bili.search'&&tool!=='ths.posts')return [target];
  if(!Array.isArray(batch))return [];
  return [...new Set(batch.map(item=>tool==='bili.search'?item?.bvid:item?.postId).filter((id):id is string=>typeof id==='string'&&id.length>0))];
}
// Trust transport metadata, never an error-looking sentence inside a webpage.
// The same interpretation feeds the worker, its evidence ledger and diagnostics.
export function nativeResult(block:any,tool?:string){
  const content=block.content??block.result??block.output,meta=block.meta;
  const status=meta?.statusCode;
  let error=block.isError?String(block.error?.message??'native_tool_failed'):undefined;
  if(tool==='pwsh'||tool==='bash'){
    const output=Array.isArray(content)?content.at(-1)?.text:content;
    const lastLine=typeof output==='string'?output.trimEnd().split(/\r?\n/).at(-1):'';
    const code=Number(lastLine?.match(/^\[exit code: (-?\d+)\]$/)?.[1]??0);
    if(code!==0)error='process_exit_'+code;
  }
  if(Number.isInteger(status)&&(status<200||status>=300))error='http_'+status;
  const values=content&&typeof content==='object'&&!Array.isArray(content)?[content]:[];
  for(const part of Array.isArray(content)?content:typeof content==='string'?[{text:content}]:[]){
    try{values.push(JSON.parse(part.text));}catch{}
  }
  const failed=values.find(resultError);
  if(failed)return {...failed,ok:false,content,...(meta?{meta}:{})};
  return {ok:!error,...(error?{error}:{}),content,...(meta?{meta}:{})};
}
export function sdkResultError(data:any){return (data?.message?.content??[]).some((b:any)=>b.type==='tool-result'&&resultError(nativeResult({...b,meta:b.meta??data.meta})));}
