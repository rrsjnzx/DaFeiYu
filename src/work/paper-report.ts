import type {TaskReceipt} from './task-contract.ts';
import {witnessedPaperAction} from './operation-result.ts';
import {scheduledPaperOperation,type PaperWindow} from '../connections/paper-timing.ts';

type PaperFact={stock:string;side:'buy'|'sell';quantity?:number;limit?:number;contract?:string;
  submitted?:string;observed?:string;state:'unknown'|'accepted'|'observed'|'rejected';status?:string;
  filled?:number;average?:number;unfilled?:number;cancel?:boolean;readOnly?:boolean};
type Style='casual'|'direct'|'gentle';
export function paperReportFacts(receipts:TaskReceipt[],window?:PaperWindow):PaperFact[]{
  const expected=window&&scheduledPaperOperation(window.grantId),originals=new Map<string,TaskReceipt>();
  for(const r of receipts){
    const v=r.result as any;
    if((r.tool==='paper.place'||r.tool==='paper.cancel')&&v?.operationId&&v.kind===r.tool.slice(6)&&(!r.inherited||expected===v.operationId)&&(!expected||expected===v.operationId))
      originals.set(v.operationId,r);
  }
  const facts:PaperFact[]=[];
  for(const source of originals.values()){
    const v=source.result as any;let best=witnessedPaperAction(source),seen=source.at;
    for(const r of receipts){
      const a=r.result as any;if(r===source||r.inherited||Date.parse(r.at)<Date.parse(seen))continue;
      let verified:TaskReceipt|undefined;
      if(r.tool==='paper.verify')verified=witnessedPaperAction(source,r);
      else if(r.tool==='paper.account'&&a?.simulated===true&&a.account===v.account&&Array.isArray(a.orders)){
        const row=a.orders.find((o:any)=>o.orderId===(v.orderId??(best?.result as any)?.orderId)&&(!v.date||o.date===v.date));
        if(row)verified=witnessedPaperAction(source,{...r,tool:'paper.verify',result:{state:'observed',account:a.account,orderId:row.orderId,date:row.date,observed:row}});
      }
      if(verified){best=verified;seen=r.at;}
    }
    const row=(best?.result as any)?.observed,input=v.input;
    const stock=row?.stock??input?.stock??window?.stock,side=input?.side??(row?.side?.endsWith('卖出')?'sell':'buy');
    if(!stock&&!v.orderId)continue;
    const quantity=input?.quantity??row?.quantity,filled=row?.filled;
    const knownFill=Number.isSafeInteger(filled)&&filled>=0&&Number.isSafeInteger(quantity)&&filled<=quantity;
    const submitted=row?.orderTime&&/^\d{8}$/.test(row.date)?row.date.replace(/^(\d{4})(\d\d)(\d\d)$/,'$1-$2-$3')+' '+row.orderTime:local(v.at);
    facts.push({stock:stock??'',side,quantity,limit:input?.price??row?.price,contract:row?.orderId??v.orderId,submitted,observed:best?local(seen):undefined,
      state:best?'observed':v.state==='accepted'?'accepted':v.state==='rejected'?'rejected':'unknown',status:row?.status,cancel:v.kind==='cancel',
      ...(knownFill?{filled,unfilled:quantity-filled}:{}),...(knownFill&&filled>0&&row.averageFillPrice>0?{average:row.averageFillPrice}:{})});
  }
  if(!facts.length&&!window){
    // A later conversation can inspect an old order with no new submission.
    const latest=new Map<string,PaperFact>();
    for(const r of receipts){
      const v=r.result as any,o=v?.observed;
      if(r.inherited||r.tool!=='paper.verify'||v?.state!=='observed'||!v.account||!o?.orderId||o.orderId!==v.orderId||
        !/^\d{6}$/.test(o.stock)||!Number.isSafeInteger(o.quantity)||!Number.isSafeInteger(o.filled)||o.filled<0||o.filled>o.quantity)continue;
      latest.set(v.account+'/'+o.date+'/'+o.orderId,{stock:o.stock,side:String(o.side).endsWith('卖出')?'sell':'buy',quantity:o.quantity,limit:o.price,contract:o.orderId,
        observed:local(r.at),state:'observed',status:o.status,filled:o.filled,unfilled:o.quantity-o.filled,average:o.filled>0&&o.averageFillPrice>0?o.averageFillPrice:undefined,readOnly:true});
    }
    facts.push(...latest.values());
  }
  if(!facts.length&&window)facts.push({stock:window.stock??'',side:window.side,quantity:window.quantity,limit:window.price,state:'unknown'});
  return facts;
}
function local(at:unknown){const n=typeof at==='string'?Date.parse(at):NaN;return Number.isFinite(n)?new Date(n+8*3600_000).toISOString().slice(0,19).replace('T',' '):undefined;}
const side=(f:PaperFact)=>f.side==='buy'?'买':'卖';
export function paperReportCard(facts:PaperFact[]){
  return facts.map(f=>{
    const heading=[f.stock,f.cancel?'撤单':side(f)+'单',f.quantity!==undefined?f.quantity+'股':'',f.limit!==undefined?'限价 '+f.limit+' 元':''].filter(Boolean).join(' · ');
    const status=f.state==='rejected'?'平台拒绝了委托':f.state==='unknown'?'提交结果待核实':f.status??'委托已受理，成交情况待核实';
    return [heading,(f.submitted?'提交尝试 '+f.submitted+'（北京）':'')+(f.contract?'　合同 '+f.contract:''),
      status+(f.filled===undefined?'':'。成交 '+f.filled+' 股，未成交 '+f.unfilled+' 股'+(f.filled>0?(f.average===undefined?'，成交均价未返回':'，成交均价 '+f.average+' 元'):'')+'。'),
      f.observed?'核对时间 '+f.observed+'（北京）':''].filter(Boolean).join('\n');
  }).join('\n\n');
}
/** The character picks a register; quantities and the execution predicate stay attached to their receipt. */
export function paperSpeech(facts:PaperFact[],style:Style='casual',nameStock=true){
  const f=facts.at(-1)!;
  const ref=facts.length>1?'最后这笔':(nameStock&&f.stock?f.stock+' 这笔':'这笔');
  if(f.state==='unknown')return ref+'提交结果还没核实到。';
  if(f.state==='rejected')return ref+'被交易台退回来了。';
  if(f.cancel&&f.state==='observed')return ref+'撤回来了'+(f.filled===undefined?'。':'，成交了 '+f.filled+' 股。');
  if(f.filled===undefined)return ref+'委托已经受理，成交多少还没查到。';
  if(f.filled===0){
    if(/撤|废单|拒绝/.test(f.status??''))return ref+'没成交，委托状态是“'+f.status+'”。';
    if(f.readOnly)return ref+'刚查时还挂着，一股都没成交。';
    return style==='gentle'?ref+'已经挂上。刚查时还一股都没成交呢。':
      style==='direct'?ref+'委托已受理，成交 0 股。':ref+'挂上啦，刚看时一股都还没成交。';
  }
  const price=f.average!==undefined?'，成交均价 '+f.average+' 元':'';
  return f.unfilled?ref+'成交了 '+f.filled+' 股，还有 '+f.unfilled+' 股没成交'+price+'。':
    ref+(style==='casual'?'都成交啦，':'已经全部成交，')+'一共 '+f.filled+' 股'+price+'。';
}
export const paperSlot='〔回执〕';
export function spokenPaperLine(facts:PaperFact[],style:Style,frame:unknown,owner:string){
  if(typeof frame!=='string'||frame.length>32||frame.split(paperSlot).length!==2)throw Error('paper_voice_slot_required');
  const outside=frame.replace(paperSlot,'');
  // The free words express her reaction. Factual claims, timing, price and
  // status all belong to the bound clause; correct the model or fall back.
  if(/[\d¥￥%％]|委托|成交|交割|买|卖|股|交易|价[格位]|限价|[单账仓款]|一笔|挂|到手|[拿抢换]到|落袋|入袋|入手|成功|受理|合同|成了|成啦|搞定|准点|按时|资金|收获|完成|没成|赚|亏|随后|稍后|[再继]续|盯|守着|随时|等会|过会|跟进|帮你|替你|看着|[A-Za-z]{3,}/u.test(outside))throw Error('paper_voice_claim_outside_receipt');
  const names=/(?:哪(?:只|个)|什么股票|(?:告诉|报|说|写|附).{0,8}(?:股票)?代码)/u.test(owner);
  let clause=paperSpeech(facts,style,names).replace(/[。！]$/u,'');
  const last=facts.at(-1)!;
  if(/成交价|均价|买在多少|卖在多少/u.test(owner)&&last.filled&&last.average===undefined)clause+='，这次没查到成交均价';
  const [lead,tail]=frame.trim().split(paperSlot) as [string,string];
  const before=lead&&!/[，。！？、：；…～~—,!.?（(]\s*$/u.test(lead)?lead+'，':lead;
  const distinctTail=tail.trim()&&!/^[，。！？、：；…～~—,!.?（(）)]/u.test(tail.trim())&&!/^(?:呀|啦|哟|吧|嘛|呢|哦|噢|啊)(?:[，。！？…～~!?.]|$)/u.test(tail.trim());
  const text=before+clause+(distinctTail?'。':'')+tail;
  return /[。！!？?～~)）]$/u.test(text)?text:text+'。';
}
export function otherPaperDelivery(facts:PaperFact[],receipts:TaskReceipt[],delivery:string){
  const others=receipts.filter(r=>!r.inherited&&!/^(?:paper\.|ths\.quote$|task\.|body\.)/.test(r.tool)&&r.result);
  if(!others.length)return '';
  const fromMaterial=!!delivery&&others.some(r=>Array.isArray((r.result as any)?.content)&&(r.result as any).content.some((b:any)=>typeof b?.text==='string'&&b.text.includes(delivery)));
  const ids=facts.flatMap(f=>[f.stock,f.contract].filter((id):id is string=>!!id));
  const rows=delivery.split(/(?<=[。！？!?；;\n])/u).filter(line=>!ids.some(id=>line.includes(id))&&
    !/(?:这笔|这单|本单|本次(?:模拟)?(?:买入|卖出)|实际(?:买入|卖出)|(?:已|未|部分|全部|准点)成交|成交均价|合同号|委托状态|冻结.{0,10}元)/u.test(line));
  const pubs=others.flatMap(r=>{const v=r.result as any;
    if(r.tool==='comment.verify'&&v.state==='observed'&&v.commentId)return [(v.platform==='bilibili'?'B站':'同花顺')+'评论已回查，编号 '+v.commentId+'。'];
    if(r.tool==='bili.post'&&v.state==='observed'&&v.dynamicId)return ['B站动态已发布，编号 '+v.dynamicId+'。'];
    return [];
  });
  return [...new Set([fromMaterial?'另项交付原文\n'+delivery:rows.join('').trim(),...pubs].filter(Boolean))].join('\n');
}
