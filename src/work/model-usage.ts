import {existsSync,readFileSync,statSync} from 'node:fs';
import {join} from 'node:path';
import {readJson,saveJson} from '../chat/state.ts';
import type {Usage} from '../chat/model.ts';
import {setModelAvailability,providerState,type ModelReserve} from '../chat/model-availability.ts';

// Read the authoritative ledgers only. Backups, diagnostics and copied sessions
// are deliberately excluded; an application job's rollup is not a second bill.
const LEDGERS=[
  ['陪聊 · 本地','emotion-dialog/sessions/usage.json'],['陪聊 · QQ','qq-chat/usage.json'],
  ['应用 · QQ','qq-tools/usage.json'],['应用 · 本地','qq-tools/usage-local.json'],
  ['视频理解','video-understanding/usage.json'],['记忆整理','persona/usage.json'],
  ['工作汇报','dsh-work/usage.json'],['自主跟进','dsh-work/agency-usage.json'],
  ['记忆核对','character/maintenance-usage.json'],
  ['常驻人格','character/inference-usage.json'],['工作核对','dsh-work/contract-usage.json'],
] as const;
type Row={id:string;day:string;at?:string;model?:string;usage?:Usage};
type Totals={calls:number;tokens:number;inputTokens:number;outputTokens:number;unknownCalls:number;unpricedCalls:number;estimatedCny:{min:number;max:number}};
type Wallet={currency:'CNY'|'USD';total:string;granted:string;toppedUp:string};
type Balance={checkedAt?:string;attemptedAt?:string;available?:boolean;wallets:Wallet[];error?:string};
export const walletReadingGuide='问还剩多少，给钱包当前可用金额和币种就够了。total、granted、toppedUp 分别是当前余额、赠送余款和充值余款，三者都不是累计充值或消费。today.tokens 是模型计量单位，不能换成汉字数。消费去向和未来能用多久均未知。stale 时说明是上次记录；fridgeOpened 只证明本轮是否实际开柜。';
// Separate low-water marks for the supported wallets. No exchange rate or
// token count is inferred from the balance, and a funded wallet covers an empty one.
function walletReserve(wallets:Wallet[]):ModelReserve|'margin'{
  const levels={CNY:[0.50,1.00],USD:[0.07,0.15]} as const;
  if(wallets.some(w=>Number(w.total)>=levels[w.currency][1]))return 'ready';
  return wallets.every(w=>Number(w.total)<=levels[w.currency][0])?'low':'margin';
}
const day=(at:string)=>new Date(at).toLocaleDateString('sv-SE',{timeZone:'Asia/Shanghai'});
const empty=():Totals=>({calls:0,tokens:0,inputTokens:0,outputTokens:0,unknownCalls:0,unpricedCalls:0,estimatedCny:{min:0,max:0}});
const natural=(n:unknown):n is number=>Number.isSafeInteger(n)&&Number(n)>=0;
export function estimateUsage(row:Row):{min:number;max:number}|null{
  const u=row.usage;
  // Older ledgers did not record model identity. Do not retrospectively invent it.
  if(!u||!row.model||!['deepseek-flash','deepseek-v4-flash','deepseek-v4-flash-vision-exp'].includes(row.model))return null;
  if(!natural(u.prompt_tokens)||!natural(u.completion_tokens))return null;
  const split=natural(u.prompt_cache_hit_tokens)&&natural(u.prompt_cache_miss_tokens)&&u.prompt_cache_hit_tokens+u.prompt_cache_miss_tokens===u.prompt_tokens;
  const lowInput=split?u.prompt_cache_hit_tokens!*0.02+u.prompt_cache_miss_tokens!:u.prompt_tokens*0.02;
  const highInput=split?lowInput:u.prompt_tokens;
  // The rate is the documented 2026-10-28 rate, not a provider invoice.
  // Outside weekday peak windows the rate is known; inside, holidays are unknown.
  let peakPossible=true;
  if(row.at&&Number.isFinite(Date.parse(row.at))){const c=new Date(Date.parse(row.at)+8*3600000),h=c.getUTCHours();peakPossible=c.getUTCDay()>0&&c.getUTCDay()<6&&(h>=9&&h<12||h>=14&&h<18);}
  return {min:(lowInput+u.completion_tokens*4)/1e6,max:(highInput+u.completion_tokens*4)*(peakPossible?2:1)/1e6};
}
function sum(rows:Row[]):Totals{
  const t=empty();for(const r of rows){t.calls++;const u=r.usage;
    if(!u||!natural(u.total_tokens)){t.unknownCalls++;continue;}
    t.tokens+=u.total_tokens;t.inputTokens+=natural(u.prompt_tokens)?u.prompt_tokens:0;t.outputTokens+=natural(u.completion_tokens)?u.completion_tokens:0;
    const cost=estimateUsage(r);if(!cost)t.unpricedCalls++;else{t.estimatedCny.min+=cost.min;t.estimatedCny.max+=cost.max;}
  }return t;
}
export function normalizeBalance(value:any):Pick<Balance,'available'|'wallets'>{
  if(typeof value?.is_available!=='boolean'||!Array.isArray(value.balance_infos)||!value.balance_infos.length)throw Error('invalid_response');
  const amount=(v:unknown)=>{if(typeof v!=='string'||!/^[-+]?\d+(?:\.\d+)?$/.test(v)||!Number.isFinite(Number(v)))throw Error('invalid_response');return v;};
  return {available:value.is_available,wallets:value.balance_infos.map((b:any)=>{
    if(!['CNY','USD'].includes(b.currency))throw Error('invalid_response');
    return {currency:b.currency,total:amount(b.total_balance),granted:amount(b.granted_balance),toppedUp:amount(b.topped_up_balance)};
  })};
}
export class ModelUsage {
  #root:string;#key:string;#file:string;#balance:Balance;#fetch:typeof fetch;#clock:()=>number;#changed:()=>void;
  #onReserve?: (reserve:ModelReserve,at:number)=>void;#observedReserve?:string;
  #pending?:Promise<void>;#lastAttempt=-Infinity;#lastScan=-Infinity;#rows:Row[]=[];#sources:{label:string;total:Totals;today:Totals}[]=[];#errors:string[]=[];
  #files=new Map<string,{signature:string;value:any}>();
  constructor(root:string,key:string,changed:()=>void=()=>{},options:{fetch?:typeof fetch;clock?:()=>number;onReserve?:(reserve:ModelReserve,at:number)=>void}={}){
    this.#root=root;this.#key=key;this.#changed=changed;this.#fetch=options.fetch??fetch;this.#clock=options.clock??Date.now;
    this.#file=join(root,'private/dsh-work/model-balance.json');this.#balance=readJson(this.#file,{wallets:[]});this.#onReserve=options.onReserve;
  }
  #read(file:string,lines=false){
    if(!existsSync(file))return lines?[]:null;
    const st=statSync(file),signature=st.mtimeMs+':'+st.size,old=this.#files.get(file);if(old?.signature===signature)return old.value;
    const text=readFileSync(file,'utf8').replace(/^\uFEFF/,'');
    const value=lines?text.split(/\r?\n/).filter(Boolean).flatMap(s=>{try{return [JSON.parse(s)];}catch{return [];}}):JSON.parse(text);
    this.#files.set(file,{signature,value});return value;
  }
  #scan(){
    const now=this.#clock();if(now-this.#lastScan<10000)return;this.#lastScan=now;
    const today=day(new Date(now).toISOString());this.#rows=[];this.#sources=[];this.#errors=[];
    const add=(label:string,rows:Row[])=>{this.#rows.push(...rows);this.#sources.push({label,total:sum(rows),today:sum(rows.filter(r=>r.day===today))});};
    for(const [label,path]of LEDGERS){try{const rows=this.#read(join(this.#root,'private',path))??[];add(label,[...new Map<string,Row>(rows.map((r:Row)=>[r.id,r])).values()]);}catch{this.#errors.push(label);}}
    try{
      const index=this.#read(join(this.#root,'private/dsh-work/index.json')),rows:Row[]=[];
      for(const j of index?.jobs??[]){if(j.engine==='applications')continue;
        const calls=new Map<string,Row>();
        for(const e of this.#read(join(this.#root,'private/dsh-work/jobs',j.id,'events.jsonl'),true)){
          if(!['step/start','assistant/message'].includes(e.type))continue;
          const d=e.data,id=[e.origin??'initial',d.turn,d.step].join(':'),at=e.at??j.revisions?.find((r:any)=>r.origin===e.origin)?.at??j.at;
          const r:Row=calls.get(id)??{id:j.id+':'+id,day:day(at),at,model:e.model};
          const u=d.usage;if(e.type==='assistant/message'&&natural(u?.totalTokens)&&natural(u?.inputTokens)&&natural(u?.outputTokens)){
            const hit=u.cacheReadTokens??0,miss=u.inputTokens+(u.cacheWriteTokens??0);
            if(natural(hit)&&natural(miss)&&hit+miss+u.outputTokens===u.totalTokens)r.usage={prompt_tokens:hit+miss,completion_tokens:u.outputTokens,total_tokens:u.totalTokens,prompt_cache_hit_tokens:hit,prompt_cache_miss_tokens:miss};
          }calls.set(id,r);
        }rows.push(...calls.values());
      }add('DSH 工作',rows);
    }catch{this.#errors.push('DSH 工作');}
  }
  view(){this.#scan();const now=this.#clock(),today=day(new Date(now).toISOString());
    const paymentDenied=providerState(this.#key)?.available===false&&this.#balance.available!==false;
    return {
    balance:{...this.#balance,...(paymentDenied?{available:false}:{}),stale:paymentDenied||!this.#balance.checkedAt||now-Date.parse(this.#balance.checkedAt)>300000||!!this.#balance.error},
    today:{day:today,...sum(this.#rows.filter(r=>r.day===today))},total:sum(this.#rows),sources:this.#sources,readErrors:this.#errors,
    priceBasis:'2026-10-28 DeepSeek Flash CNY 单价估算；只计有模型身份和用量回执的调用，不含未报告用量、旧记录缺失模型及 Search/Fetch 等工具费。账户余额含同密钥其他程序的消费，不能用余额差当本程序费用。',
  };}
  context(){const v=this.view();return '\n维持我说话、思考的额度就是我的口粮。问我饿不饿可以聊感受；要查我自己的余粮时，小屋里选 room:"fridge" 就能亲自开柜取回账目。只在原地查、或小屋离线时用 tool:{name:"usage.status"}。宠物的食盆和我吃的白饭另算。余额按币种，已用量按 token，不能由余额断言剩余 token 数或能用几天。日常缓存：'+JSON.stringify({checkedAt:v.balance.checkedAt,available:v.balance.available,stale:v.balance.stale,todayCalls:v.today.calls,todayTokens:v.today.tokens});}
  #observe(){
    const state=providerState(this.#key);
    const reserve=state?.reserve??(state?.available===false?'empty':undefined);
    const stamp=state?.at+'|'+reserve;
    if(this.#onReserve&&reserve&&state&&stamp!==this.#observedReserve){
      this.#onReserve(reserve,Date.parse(state.at));this.#observedReserve=stamp;
    }
    return state?.available!==false;
  }
  poll(){const available=this.#observe();if(!this.#pending&&this.#clock()-this.#lastAttempt>=(available?300000:30000))void this.refresh(!available).catch(()=>{});}
  async refresh(force=false){
    if(this.#pending){await this.#pending;return this.view();}
    if(this.#clock()-this.#lastAttempt<(force?5000:300000))return this.view();
    this.#lastAttempt=this.#clock();this.#pending=(async()=>{
      const attemptedAt=new Date(this.#clock()).toISOString();
      try{const res=await this.#fetch('https://api.deepseek.com/user/balance',{redirect:'error',headers:{Authorization:'Bearer '+this.#key},signal:AbortSignal.timeout(10000)});
        if(res.status===402)setModelAvailability(this.#key,false,{reserve:'empty',since:attemptedAt,at:new Date(this.#clock()).toISOString()});
        if(!res.ok)throw Error(res.status===401?'authentication_required':res.status===429?'rate_limited':'balance_http_'+res.status);
        this.#balance={...normalizeBalance(await res.json()),checkedAt:new Date(this.#clock()).toISOString(),attemptedAt};
        setModelAvailability(this.#key,this.#balance.available!,{reserve:walletReserve(this.#balance.wallets),since:attemptedAt,at:this.#balance.checkedAt!});
      }catch(e){const s=e instanceof Error?e.message:'';this.#balance={...this.#balance,attemptedAt,error:/^(?:authentication_required|rate_limited|invalid_response|balance_http_\d+)$/.test(s)?s:'network_unavailable'};}
      saveJson(this.#file,this.#balance);this.#observe();this.#lastScan=-Infinity;this.#changed();
    })().finally(()=>{this.#pending=undefined;});await this.#pending;return this.view();
  }
}
