// Plans contain comparisons over fields supplied by our quote adapter only.
// This module never submits an order or treats a closed-market quote as approval.
export const PAPER_FIELDS=['last','previousClose','open','high','low','changePct','openGapPct'] as const;
export type PaperField=typeof PAPER_FIELDS[number];
export type PriceRule={field:PaperField;op:'gte'|'lte';value:number};
export type PaperConditions={entry:PriceRule[];abandon:PriceRule[]};
export function validateConditions(value:any):PaperConditions{
  if(!value||Object.keys(value).sort().join(',')!=='abandon,entry')throw Error('paper_plan_conditions_schema');
  for(const group of ['entry','abandon'] as const){
    const rules=value[group];
    if(!Array.isArray(rules)||rules.length<1||rules.length>4)throw Error('paper_plan_conditions_schema');
    for(const r of rules){
      if(!r||Object.keys(r).sort().join(',')!=='field,op,value'||!PAPER_FIELDS.includes(r.field)||!['gte','lte'].includes(r.op)||!Number.isFinite(r.value))throw Error('paper_plan_condition_unsupported');
      if(r.field.endsWith('Pct')?(r.value < -100||r.value>1000):(r.value<=0||r.value>1000000))throw Error('paper_plan_condition_value');
    }
    // Entry rules are AND; do not accept a mathematically empty interval.
    if(group==='entry')for(const field of PAPER_FIELDS){
      const lower=Math.max(-Infinity,...rules.filter((r:PriceRule)=>r.field===field&&r.op==='gte').map((r:PriceRule)=>r.value));
      const upper=Math.min(Infinity,...rules.filter((r:PriceRule)=>r.field===field&&r.op==='lte').map((r:PriceRule)=>r.value));
      if(lower>upper)throw Error('paper_plan_empty_entry_range');
    }
  }
  return structuredClone(value);
}
export function quoteValue(q:Record<string,any>,field:PaperField):number|null{
  const positive=(x:unknown):x is number=>typeof x==='number'&&Number.isFinite(x)&&x>0;
  if(field==='changePct'||field==='openGapPct'){
    const price=field==='changePct'?q.last:q.open;
    return positive(price)&&positive(q.previousClose)?(price/q.previousClose-1)*100:null;
  }
  return positive(q[field])?q[field]:null;
}
const labels:Record<PaperField,string>={last:'最新价',previousClose:'昨收',open:'开盘价',high:'日内最高价',low:'日内最低价',changePct:'较昨收涨跌幅',openGapPct:'开盘较昨收涨跌幅'};
export function describeRules(rules:PriceRule[],joiner:string){
  return rules.map(r=>labels[r.field]+(r.op==='gte'?'≥':'≤')+r.value+(r.field.endsWith('Pct')?'%':'元')).join(joiner);
}
export function reportConditionIssues(reply:string,conditions:PaperConditions){
  const found:{group:string;field:PaperField;op:string;value:number}[]=[];
  const fieldMap:Record<string,PaperField>={'最新价':'last','股价':'last','价格':'last','报价':'last','昨收':'previousClose','开盘价':'open','日内最高价':'high','日内最高':'high','日内最低价':'low','日内最低':'low','涨跌幅':'changePct','涨幅':'changePct'};
  const operators:Record<string,string>={'≤':'lte','<=':'lte','不高于':'lte','不超过':'lte','小于等于':'lte','至多':'lte','≥':'gte','>=':'gte','不低于':'gte','不少于':'gte','大于等于':'gte','至少':'gte','<':'lt','低于':'lt','跌破':'lt','小于':'lt','>':'gt','高于':'gt','超过':'gt','大于':'gt'};
  // Read comparisons, preserving inclusive vs exclusive bounds. The same
  // number with a different operator is not the same saved condition.
  for(const clause of reply.split(/[；;。\n]/)){
    const group=/放弃|不买|取消|退出/.test(clause)?'abandon':/考虑|入场|买入/.test(clause)?'entry':null;
    if(!group)continue;
    const tokens=/(开盘(?:价)?(?:较|比)昨收(?:涨跌幅|涨幅|高开)?|高开(?:幅度)?|最新价|股价|价格|报价|日内最高价?|日内最低价?|开盘价|昨收|涨跌幅|涨幅)|(<=|>=|≤|≥|不高于|不超过|小于等于|至多|不低于|不少于|大于等于|至少|跌破|低于|小于|高于|超过|大于|<|>)\s*(\d+(?:\.\d+)?)\s*(%|％|元)?/g;
    let field:PaperField|undefined;
    for(const m of clause.matchAll(tokens)){
      if(m[1])field=/高开|开盘.*昨收/.test(m[1])?'openGapPct':fieldMap[m[1]];
      else if(field&&m[2])found.push({group,field,op:operators[m[2]]!,value:Number(m[3])});
    }
  }
  return (['entry','abandon'] as const).flatMap(group=>conditions[group].filter(r=>!found.some(f=>f.group===group&&f.field===r.field&&f.op===r.op&&f.value===r.value)).map(r=>'planCondition:'+group+':'+r.field+':'+r.op+':'+r.value));
}
export function evaluatePaperConditions(conditions:PaperConditions,q:Record<string,any>,stock:string,sessionDate:string,now=Date.now()){
  const evaluate=(rules:PriceRule[])=>rules.map(r=>{const actual=quoteValue(q,r.field);return {...r,actual,satisfied:actual===null?null:r.op==='gte'?actual>=r.value:actual<=r.value};});
  const entry=evaluate(conditions.entry),abandon=evaluate(conditions.abandon),all=[...entry,...abandon];
  const available=all.every(r=>r.actual!==null),sourceAge=now-Date.parse(q.sourceTime),fetchAge=now-Date.parse(q.fetchedAt);
  const currentDate=new Date(now).toLocaleDateString('sv-SE',{timeZone:'Asia/Shanghai'});
  const clock=Number(new Date(now).toLocaleTimeString('en-GB',{timeZone:'Asia/Shanghai',hour12:false}).replaceAll(':',''));
  const continuousSession=(clock>=93000&&clock<113000)||(clock>=130000&&clock<150000);
  // Unknown status, a lunch break, a stale source, or a wrong day never pass.
  const live=q.stock===stock&&currentDate===sessionDate&&q.sourceTime?.slice(0,10)===sessionDate&&continuousSession&&/^(交易中|连续竞价|交易)$/.test(q.marketStatus)&&sourceAge>=-60000&&sourceAge<=120000&&fetchAge>=-60000&&fetchAge<=120000;
  const state=q.stock!==stock?'wrong_stock':!available?'missing_data':!live?'waiting_for_open_fresh_quote':abandon.some(r=>r.satisfied)?'abandon':entry.every(r=>r.satisfied)?'conditions_met':'entry_not_met';
  return {state,quoteId:q.quoteId,stock:q.stock,sourceTime:q.sourceTime,fetchedAt:q.fetchedAt,marketStatus:q.marketStatus,allFieldsAvailable:available,entry,abandon,checkedAt:new Date(now).toISOString(),orderSubmitted:false as const};
}
