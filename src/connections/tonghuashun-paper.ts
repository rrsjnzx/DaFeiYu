import { createHash } from 'node:crypto';
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ConnectionError, id, object, parseJson } from './http.ts';
import {PAPER_CAPABILITIES,supportsPaperStock,paperOrderIssue} from '../paper-capabilities.ts';
import {acquireProcessLock} from '../runtime/process-owner.ts';
import {authorizePaperOrder,scheduledPaperOperation} from './paper-timing.ts';
export {PAPER_CAPABILITIES} from '../paper-capabilities.ts';

// Protocol learned from the official simulated exchange's newstock.min.js.
// Only this origin has trading endpoints. No real brokerage transport exists.
export const PAPER_ORIGIN = 'https://mncg.10jqka.com.cn';
export type PaperMarket = { market: 'SH' | 'SZ'; code: string; shareholder: string };
export type PaperOrderInput = { side: 'buy' | 'sell'; market: 'SH' | 'SZ'; stock: string; price: number; quantity: number };
export type PaperOrder = { orderId: string; date: string; stock: string; price: number; quantity: number; filled: number; averageFillPrice?:number;orderTime?:string; status: string; side: string; shareholder: string };
export type PaperRecord = { operationId: string; kind: 'place' | 'cancel'; account: string; fingerprint: string; state: 'dispatching' | 'accepted' | 'observed' | 'rejected' | 'unknown'; at: string; input?:unknown; orderId?: string; date?: string; error?: string; observed?: PaperOrder; ordersBefore?:string[] };

export class PaperLedger {
  readonly directory: string;
  constructor(directory: string) { this.directory=directory; mkdirSync(directory, { recursive: true }); }
  records(account:string):PaperRecord[] {
    const records=readdirSync(this.directory).filter(name=>name.endsWith('.json')).map(name=>this.get(name.slice(0,-5))!);
    return records.filter(r=>r.account===account);
  }
  pending(account:string){return this.records(account).filter(r=>['dispatching','accepted','unknown'].includes(r.state));}
  #path(key: string) {
    if (!/^[a-zA-Z0-9_-]{8,80}$/.test(key)) throw new ConnectionError('invalid_operation_id');
    return join(this.directory, key + '.json');
  }
  get(key: string): PaperRecord | undefined {
    const file = this.#path(key);
    return existsSync(file) ? object(parseJson(readFileSync(file, 'utf8'))) as PaperRecord : undefined;
  }
  claim(record: PaperRecord) {
    const fd = openSync(this.#path(record.operationId), 'wx', 0o600);
    try { writeFileSync(fd, JSON.stringify(record)); fsyncSync(fd); } finally { closeSync(fd); }
  }
  update(record: PaperRecord) {
    const file = this.#path(record.operationId), temp = file + '.tmp';
    const fd = openSync(temp, 'w', 0o600);
    try { writeFileSync(fd, JSON.stringify(record)); fsyncSync(fd); } finally { closeSync(fd); }
    renameSync(temp, file);
  }
}

function number(value: unknown): number {
  if ((typeof value !== 'string' && typeof value !== 'number') || String(value).trim() === '') throw new ConnectionError('paper_schema');
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) throw new ConnectionError('paper_schema');
  return n;
}
function count(value: unknown) { const n = number(value); if (!Number.isSafeInteger(n)) throw new ConnectionError('paper_schema'); return n; }
function decimal(value: unknown) { return Math.round(number(value) * 100); }
function list(value: any): any[] { if (!Array.isArray(value)) throw new ConnectionError('paper_list_schema'); return value; }
function queryResult(value: any) {
  const v=object(value);
  if(String(v.errorcode)!=='0')throw new ConnectionError('paper_query_failed');
  const result=object(v.result);
  if(String(object(result.data).ret_code)!=='0')throw new ConnectionError('paper_query_failed');
  return result;
}
function order(value: any): PaperOrder {
  const v = object(value);
  // The simulated exchange labels d_2127 as 委托价格 and d_2129 as 成交均价.
  const filled=count(v.d_2128),average=Number(v.d_2129),time=String(v.d_2140??'').match(/^([01]\d|2[0-3]):?([0-5]\d):?([0-5]\d)$/);
  return { orderId: id(v.d_2135), date: id(v.d_2139), stock: String(v.d_2102), price: number(v.d_2127), quantity: count(v.d_2126),
    filled,...(filled>0&&Number.isFinite(average)&&average>0?{averageFillPrice:average}:{}),...(time?{orderTime:time.slice(1).join(':')}:{}),
    status: String(v.d_2105), side: String(v.d_2109), shareholder: String(v.d_2106) };
}

export class TonghuashunPaperConnection {
  #stopped = new AbortController();
  #requests = 0;
  #writes = 0;
  #busy = false;
  readonly #options: { account: string; markets: PaperMarket[]; ledger: PaperLedger; fetcher: typeof fetch; assertSession: () => Promise<void>; maxRequests: number; maxWrites: number; maxNotional: number|null };
  constructor(options: { account: string; markets: PaperMarket[]; ledger: PaperLedger; fetcher: typeof fetch; assertSession: () => Promise<void>; maxRequests?: number; maxWrites?: number; maxNotional?: number|null }) {
    id(options.account);
    this.#options = { maxRequests: 30, maxWrites: 2, maxNotional: PAPER_CAPABILITIES.maxNotional, ...options };
    if (!Number.isSafeInteger(this.#options.maxRequests) || this.#options.maxRequests < 1 || this.#options.maxRequests > 100 ||
        !Number.isSafeInteger(this.#options.maxWrites) || this.#options.maxWrites < 0 || this.#options.maxWrites > 20 ||
        (this.#options.maxNotional!==null&&(!Number.isFinite(this.#options.maxNotional) || this.#options.maxNotional <= 0))) throw new ConnectionError('invalid_paper_budget');
    for (const m of options.markets) if (!['SH','SZ'].includes(m.market) || !/^\d{1,5}$/.test(m.code) || !/^[A-Z0-9]{5,25}$/.test(m.shareholder)) throw new ConnectionError('invalid_market_binding');
  }
  get usage() { return { requests: this.#requests, writes: this.#writes, retries: 0 }; }
  stop() { this.#stopped.abort(); }
  async #request(endpoint: 'updateclass/' | 'qrystock/' | 'tradestock/' | 'cancelDelegated/', data: Record<string,string>, claimWrite?:()=>void) {
    if (this.#stopped.signal.aborted) throw new ConnectionError('stopped');
    await this.#options.assertSession();
    this.#stopped.signal.throwIfAborted();
    if (this.#requests >= this.#options.maxRequests) throw new ConnectionError('request_budget_exhausted');
    if (claimWrite && this.#writes >= this.#options.maxWrites) throw new ConnectionError('write_budget_exhausted');
    claimWrite?.();
    this.#requests++;
    if (claimWrite) this.#writes++;
    const signal = AbortSignal.any([this.#stopped.signal, AbortSignal.timeout(15000)]);
    try {
      const response = await this.#options.fetcher(PAPER_ORIGIN + '/cgiwt/delegate/' + endpoint, {
        method: 'POST', credentials: 'include', redirect: 'error', signal,
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: PAPER_ORIGIN, Referer: PAPER_ORIGIN + '/cgiwt/index/index' },
        body: new URLSearchParams(data).toString()
      });
      if (!response.ok || !response.body) throw new ConnectionError('paper_http_failed');
      const reader = response.body.getReader(), chunks: Uint8Array[] = [];
      let size = 0;
      try { while (true) { const {done,value} = await reader.read(); if (done) break; size += value.length; if (size > 1000000) throw new ConnectionError('response_too_large'); chunks.push(value); } }
      finally { await reader.cancel(); }
      const json = object(parseJson(Buffer.concat(chunks).toString('utf8')));
      if (String(json.errorcode) !== '0') throw new ConnectionError('paper_rejected_' + (/^-?\d+$/.test(String(json.errorcode)) ? json.errorcode : 'schema'));
      return object(json.result);
    } catch (e) { if (e instanceof ConnectionError) throw e; throw new ConnectionError(signal.aborted ? 'stopped_or_timed_out' : 'paper_transport_failed'); }
  }
  async snapshot() {
    const result = await this.#request('updateclass/', { type:'cmd_qu_chedan', updateClass:'qryzijin|qryChedan|qryDelegated|qryChicang|' });
    const funds = queryResult(result.qryzijin), data = object(funds.data);
    if (id(data.zjzh) !== this.#options.account) { this.stop(); throw new ConnectionError('paper_account_changed'); }
    return { simulated: true as const, checkedAt:new Date().toISOString(), account: id(data.zjzh), available: number(data.kyje), frozen: number(data.djje), cash: number(data.zjye),
      pendingOperations:this.#options.ledger.pending(this.#options.account).map(({operationId,at,kind,input})=>({operationId,at,kind,input})),
      orders: list(queryResult(result.qryDelegated).list).map(order),
      cancellable: list(queryResult(result.qryChedan).list).map(order),
      positions: list(queryResult(result.qryChicang).list).map(v => ({ stock: String(v.d_2102), name:String(v.d_2103), quantity:count(v.d_2117), available: count(v.d_2121), frozen:count(v.d_2118), shareholder: String(v.d_2106) })) };
  }
  #market(market: 'SH'|'SZ', stock: string) {
    if (!supportsPaperStock(market,stock)) throw new ConnectionError('paper_stock_not_supported');
    const matches = this.#options.markets.filter(m => m.market === market);
    if (matches.length !== 1) throw new ConnectionError('paper_market_ambiguous');
    return matches[0];
  }
  async quote(market: 'SH'|'SZ', stock: string, side: 'buy'|'sell' = 'buy') {
    const binding = this.#market(market, stock);
    const result = await this.#request('qrystock/', { type: side === 'buy' ? 'cmd_wt_mairu' : 'cmd_wt_maichu', stockcode: stock, mkcode: binding.code });
    const d = object(result.data);
    if(String(d.ret_code)!=='0'||id(d.zjzh)!==this.#options.account)throw new ConnectionError('paper_quote_account_mismatch');
    if (String(d.stockcode) !== stock || String(d.mkcode) !== binding.code) throw new ConnectionError('paper_quote_mismatch');
    return { stock, market, last: number(d.st_price), lower: number(d.st_down_limit), upper: number(d.st_up_limit), time: number(d.st_time)*1000 };
  }
  async #mutate(operationId: string, kind: 'place'|'cancel', payload: unknown, run: (record: PaperRecord) => Promise<PaperRecord>) {
    const fingerprint = createHash('sha256').update(JSON.stringify(payload)).digest('hex');
    const previous = this.#options.ledger.get(operationId);
    if (previous) {
      if (previous.fingerprint !== fingerprint || previous.account !== this.#options.account || previous.kind !== kind) throw new ConnectionError('operation_id_conflict');
      return previous; // Includes unresolved dispatch: never resend.
    }
    if (this.#busy) throw new ConnectionError('paper_operation_unresolved');
    this.#busy = true;
    const record: PaperRecord = { operationId, kind, account:this.#options.account, fingerprint, input:payload, state:'dispatching', at:new Date().toISOString() };
    let lease:Awaited<ReturnType<typeof acquireProcessLock>>=null;
    try {
      lease=await acquireProcessLock(join(this.#options.ledger.directory,'account-'+record.account+'.lock'));
      if(!lease||this.#options.ledger.pending(record.account).length)throw new ConnectionError('paper_operation_unresolved');
      return await run(record);
    } finally {lease?.release();this.#busy=false;}
  }
  async #dispatch(record: PaperRecord, endpoint: 'tradestock/'|'cancelDelegated/', fields: Record<string,string>, grantId?:string,ownerText?:string) {
    let claimed=false;
    try {
      const response = await this.#request(endpoint, fields, ()=>{
        const claim=()=>{record.at=new Date().toISOString();this.#options.ledger.claim(record);};
        if(record.kind==='place')authorizePaperOrder(this.#options.ledger.directory,record.account,record.input as PaperOrderInput,grantId,claim,ownerText);
        else claim();
        claimed=true;
      });
      record.state = 'accepted';
      if (record.kind === 'place') record.orderId = id(object(response.data).htbh);
      this.#options.ledger.update(record);
    } catch (e) {
      if(!claimed)throw e;
      const code = e instanceof ConnectionError ? e.code : 'ledger_failed';
      record.error = code;
      record.state = code.startsWith('paper_rejected_') && code !== 'paper_rejected_schema' ? 'rejected' : 'unknown';
      this.#options.ledger.update(record);
    }
    return record;
  }
  async place(operationId: string, input: PaperOrderInput, grantId?:string,ownerText?:string) {
    if(grantId!==undefined&&operationId!==scheduledPaperOperation(grantId))throw new ConnectionError('paper_schedule_operation_mismatch');
    if (!['buy','sell'].includes(input.side)) throw new ConnectionError('invalid_side');
    const binding = this.#market(input.market, input.stock);
    const issue=paperOrderIssue(input.market,input.stock,input.quantity,input.price,this.#options.maxNotional);
    if(issue)throw new ConnectionError(issue);
    return this.#mutate(operationId, 'place', input, async record => {
      const before = await this.snapshot(), quote = await this.quote(input.market, input.stock, input.side);
      if (Date.now() - quote.time > 120000 || quote.time > Date.now()+5000) throw new ConnectionError('paper_quote_stale');
      if (input.price < quote.lower || input.price > quote.upper) throw new ConnectionError('paper_price_out_of_range');
      if (input.side === 'buy' && before.available < input.price*input.quantity + 10) throw new ConnectionError('paper_insufficient_cash');
      if (input.side === 'sell' && !before.positions.some(p=>p.stock===input.stock && p.shareholder===binding.shareholder && p.available>=input.quantity)) throw new ConnectionError('paper_insufficient_position');
      record.ordersBefore=before.orders.map(o=>o.date+'/'+o.orderId);
      await this.#dispatch(record, 'tradestock/', { type:input.side==='buy'?'cmd_wt_mairu':'cmd_wt_maichu', mkcode:binding.code, gdzh:binding.shareholder, stockcode:input.stock, price:input.price.toFixed(2), amount:String(input.quantity) },grantId,ownerText);
      if (record.state !== 'accepted') return record;
      try {
        const after = await this.snapshot(), found = after.orders.find(o=>o.orderId===record.orderId);
        if (!found || !sameOrder(found,input,binding.shareholder)) throw new ConnectionError('paper_order_not_observed');
        record.state='observed'; record.date=found.date; record.observed=found;
      } catch { record.error='paper_order_not_observed'; }
      this.#options.ledger.update(record); return record;
    });
  }
  async cancel(operationId: string, target: { orderId: string; date: string }) {
    return this.#mutate(operationId, 'cancel', target, async record => {
      id(target.orderId); if (!/^\d{8}$/.test(target.date)) throw new ConnectionError('invalid_order_date');
      const before = await this.snapshot();
      const matches = before.cancellable.filter(o=>o.orderId===target.orderId && o.date===target.date);
      if (matches.length!==1 || !this.#options.markets.some(m=>m.shareholder===matches[0].shareholder)) throw new ConnectionError('paper_order_not_cancellable');
      record.orderId=target.orderId; record.date=target.date;
      await this.#dispatch(record, 'cancelDelegated/', { htbh:target.orderId, wtrq:target.date });
      if (record.state !== 'accepted') return record;
      try {
        const after=await this.snapshot(), found=after.orders.find(o=>o.orderId===target.orderId && o.date===target.date);
        if (!found || !['全部撤单','部分撤单','已撤','部撤'].includes(found.status)) throw new ConnectionError('paper_cancel_not_observed');
        record.state='observed'; record.observed=found;
      } catch { record.error='paper_cancel_not_observed'; }
      this.#options.ledger.update(record); return record;
    });
  }
  async verify(operationId:string,confirmedOrderId?:string){
    const lease=await acquireProcessLock(join(this.#options.ledger.directory,'account-'+this.#options.account+'.lock'));
    if(!lease)throw new ConnectionError('paper_operation_unresolved');
    try{return await this.#verify(operationId,confirmedOrderId);}finally{lease.release();}
  }
  async #verify(operationId:string,confirmedOrderId?:string){
    const record=this.#options.ledger.get(operationId);
    if(!record||record.account!==this.#options.account)throw new ConnectionError('paper_operation_unknown');
    if(record.state==='rejected')return record;
    const snapshot=await this.snapshot();
    if(!record.orderId&&record.kind==='place'){
      const input=record.input as PaperOrderInput|undefined;
      if(!input)return record;
      const date=new Date(record.at).toLocaleDateString('sv-SE',{timeZone:'Asia/Shanghai'}).replaceAll('-','');
      const binding=this.#market(input.market,input.stock);
      const linked=this.#options.ledger.records(record.account).filter(r=>r.kind==='place'&&r.operationId!==record.operationId&&r.orderId);
      const candidates=snapshot.orders.filter(o=>o.date===date&&sameOrder(o,input,binding.shareholder)&&!record.ordersBefore?.includes(o.date+'/'+o.orderId)
        &&!linked.some(r=>r.orderId===o.orderId&&(!r.date||r.date===o.date)));
      // A matching order could also come from another client of the account.
      // Its number is bound only after a user identifies the broker's receipt.
      if(!confirmedOrderId)return {...record,reconciliation:{candidates:candidates.map(o=>({orderId:o.orderId,date:o.date,status:o.status})),needsOwnerReceipt:true}};
      if(candidates.filter(o=>o.orderId===id(confirmedOrderId)).length!==1)throw new ConnectionError('paper_receipt_mismatch');
      record.orderId=confirmedOrderId;record.date=date;
    }
    const found=snapshot.orders.find(o=>o.orderId===record.orderId&&(!record.date||o.date===record.date));
    if(!found)return record;
    if(record.kind==='place'){
      const input=record.input as PaperOrderInput|undefined;if(!input)return record;
      const binding=this.#market(input.market,input.stock);
      if(!sameOrder(found,input,binding.shareholder))return record;
    }else if(!['全部撤单','部分撤单','已撤','部撤'].includes(found.status))return record;
    record.state='observed';record.date=found.date;record.observed=found;delete record.error;this.#options.ledger.update(record);return record;
  }
}
function sameOrder(o:PaperOrder,input:PaperOrderInput,shareholder:string){
  return o.stock===input.stock&&o.shareholder===shareholder&&o.side.endsWith(input.side==='buy'?'买入':'卖出')
    &&o.quantity===input.quantity&&decimal(o.price)===decimal(input.price);
}
