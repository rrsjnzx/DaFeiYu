import {createHash} from 'node:crypto';
import {existsSync,mkdirSync,readFileSync} from 'node:fs';
import {join,toNamespacedPath} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {ConnectionError} from './http.ts';
import {validDatedInstant} from '../chat/time-context.ts';
import {PAPER_CAPABILITIES} from '../paper-capabilities.ts';

/** Stored by the owner's scheduler. The application model cannot supply this in order arguments. */
export type PaperWindow={grantId:string;ownerText:string;ownerAt:string;notBefore:string;expiresAt:string;side:'buy'|'sell';stock?:string;quantity?:number;price?:number;priceRule?:'exact'|'at-most'|'at-least'};
type OrderScope={side:'buy'|'sell';stock:string;quantity:number;price:number};
export const paperLedgerDirectory=(root:string)=>join(root,'private','paper-ledger');
export const scheduledPaperOperation=(grantId:string)=>'schedule-'+createHash('sha256').update(grantId).digest('hex').slice(0,40);
const fail=(code:string):never=>{throw new ConnectionError(code);};
function instant(value:string){
  if(!validDatedInstant(value))fail('paper_schedule_time_invalid');
  return new Date(value).toISOString();
}
function original(window:PaperWindow):PaperWindow{
  if(!window||typeof window.grantId!=='string'||!window.grantId.trim()||window.grantId.length>300||
    typeof window.ownerText!=='string'||!window.ownerText.trim()||!['buy','sell'].includes(window.side)||
    window.stock!==undefined&&(typeof window.stock!=='string'||!/^\d{6}$/.test(window.stock)))fail('paper_schedule_invalid');
  const ownerAt=instant(window.ownerAt),notBefore=instant(window.notBefore),expiresAt=instant(window.expiresAt);
  if(ownerAt>notBefore||notBefore>=expiresAt)fail('paper_schedule_time_invalid');
  const {quantity,price,priceRule}=window;
  if(quantity!==undefined&&(!Number.isSafeInteger(quantity)||quantity<=0||quantity%PAPER_CAPABILITIES.lotSize!==0)||
    price!==undefined&&(!Number.isFinite(price)||price<=0||Math.abs(price*100-Math.round(price*100))>1e-7)||
    priceRule!==undefined&&(price===undefined||!['exact','at-most','at-least'].includes(priceRule)))fail('paper_schedule_order_limits_invalid');
  return {grantId:window.grantId,ownerText:window.ownerText,ownerAt,notBefore,expiresAt,side:window.side,...(window.stock?{stock:window.stock}:{}),
    ...(quantity!==undefined?{quantity}:{}),...(price!==undefined?{price,priceRule:priceRule??'exact'}:{})};
}
function optionalJson(file:string){
  try{return JSON.parse(readFileSync(file,'utf8').replace(/^\uFEFF/,''));}
  catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT')return undefined;throw e;}
}
export function boundPaperAccount(root:string):string|undefined{
  const dir=join(root,'private');
  const current=optionalJson(join(dir,'connections','tonghuashun-paper','binding.json'));
  const account=current?current.account:optionalJson(join(dir,'ths-paper-read.json'))?.result?.qryzijin?.result?.data?.zjzh;
  if(!current&&account==null)return;
  if(!/^\d+$/.test(String(account)))fail('paper_account_binding_invalid');
  return String(account);
}
const dbName='owner-windows.sqlite';
export const paperWindowArchivePath='private/paper-ledger/'+dbName;
function transaction<T>(directory:string,run:(db:DatabaseSync)=>T,create=false){
  if(create)mkdirSync(directory,{recursive:true});
  const db=new DatabaseSync(toNamespacedPath(join(directory,dbName)));
  try{
    db.exec('PRAGMA busy_timeout=5000; BEGIN IMMEDIATE');
    if(create)db.exec(`CREATE TABLE IF NOT EXISTS owner_window (
      id TEXT PRIMARY KEY, account TEXT, original TEXT NOT NULL, side TEXT NOT NULL, stock TEXT,
      opens INTEGER NOT NULL, closes INTEGER NOT NULL, cancelled INTEGER NOT NULL DEFAULT 0, claimed INTEGER NOT NULL DEFAULT 0
    ); CREATE INDEX IF NOT EXISTS owner_window_active ON owner_window(side,closes) WHERE cancelled=0 AND claimed=0`);
    const value=run(db);db.exec('COMMIT');return value;
  }finally{db.close();}
}
export function savePaperWindow(root:string,input:PaperWindow):PaperWindow{
  const w=original(input),body=JSON.stringify(w),account=boundPaperAccount(root);
  if(!account)throw new ConnectionError('paper_schedule_account_unbound');
  return transaction(paperLedgerDirectory(root),db=>{
    const saved=db.prepare('SELECT original,account FROM owner_window WHERE id=?').get(w.grantId);
    if(saved){
      if(saved.original!==body||saved.account!==account)fail('paper_schedule_conflict');
    }else db.prepare('INSERT INTO owner_window (id,account,original,side,stock,opens,closes) VALUES (?,?,?,?,?,?,?)')
      .run(w.grantId,account,body,w.side,w.stock??null,Date.parse(w.notBefore),Date.parse(w.expiresAt));
    return w;
  },true);
}
export function cancelPaperWindow(root:string,grantId:string){
  const directory=paperLedgerDirectory(root);
  if(existsSync(join(directory,dbName)))transaction(directory,db=>db.prepare('UPDATE owner_window SET cancelled=1 WHERE id=? AND claimed=0').run(grantId));
}
/** At dispatch the paper account has been verified. Re-read after all async session/quote checks. */
function explicitlySeparate(ownerText:string|undefined,input:OrderScope){
  if(!ownerText||/[?？]|(?:不(?:要|用|必)|别).{0,8}(?:买|卖|下单)|如果|假如|假设/u.test(ownerText))return false;
  const codes=[...new Set(ownerText.match(/\b\d{6}\b/g))];
  if(codes.length!==1||codes[0]!==input.stock)return false;
  // A separate immediate order for an identified instrument can coexist with an
  // open-ended stock-picking appointment. Never infer independence from "go ahead".
  const verb=input.side==='buy'?/买|加仓|建仓/u:/卖|清仓|减仓/u;
  return ownerText.split(/[。！？；;\n]/u).some(s=>s.includes(input.stock)&&verb.test(s)&&
    /另外|另(?:一|外)?笔|单独|独立|另外一单|再开一笔/u.test(s)&&/现在|立刻|马上|即刻|立即|当场/u.test(s)&&
    !/不要|不用|先别|先不|只查|只看|只读|暂不|如果|假如|假设|举例|[?？]/u.test(s));
}
export function authorizePaperOrder(directory:string,account:string|undefined,input:OrderScope,grantId?:string,claim?:()=>void,ownerText?:string){
  if(!existsSync(join(directory,dbName))){
    if(grantId!==undefined)fail('paper_schedule_unknown');
    claim?.();return;
  }
  transaction(directory,db=>{
    const now=Date.now();
    if(grantId!==undefined){
      const row=db.prepare('SELECT * FROM owner_window WHERE id=?').get(grantId);
      if(!row)throw new ConnectionError('paper_schedule_unknown');
      if(row.cancelled)fail('paper_schedule_cancelled');
      if(!row.account)fail('paper_schedule_account_unbound');
      if(account&&row.account&&account!==row.account)fail('paper_schedule_account_mismatch');
      if(row.side!==input.side||row.stock&&row.stock!==input.stock)fail('paper_schedule_order_mismatch');
      if(now<Number(row.opens))fail('paper_before_not_before');
      if(now>=Number(row.closes))fail('paper_schedule_expired');
      const allowed:PaperWindow=JSON.parse(String(row.original));
      if(allowed.quantity!==undefined&&allowed.quantity!==input.quantity)fail('paper_schedule_quantity_mismatch');
      if(allowed.price!==undefined){
        const delta=Math.round(input.price*100)-Math.round(allowed.price*100);
        if(!Number.isFinite(delta)||(allowed.priceRule==='at-most'?delta>0:allowed.priceRule==='at-least'?delta<0:delta!==0))fail('paper_schedule_limit_price_mismatch');
      }
      if(claim){
        if(!account)fail('paper_schedule_account_required');
        if(row.claimed)fail('paper_schedule_already_submitted');
        db.prepare('UPDATE owner_window SET claimed=1 WHERE id=?').run(grantId);
      }
    }else{
      // Recreating a job from the original scheduled instruction cannot turn
      // an expired/cancelled/previously used authority into an immediate one.
      if(ownerText&&db.prepare(`SELECT 1 FROM owner_window WHERE (? IS NULL OR account IS NULL OR account=?)
        AND side=? AND (stock IS NULL OR stock=?) AND json_extract(original,'$.ownerText')=?`).get(account??null,account??null,input.side,input.stock,ownerText))
        fail('paper_scheduled_grant_required');
      const pending=db.prepare(`SELECT opens FROM owner_window WHERE cancelled=0 AND claimed=0 AND closes>?
        AND (? IS NULL OR account IS NULL OR account=?) AND side=? AND (stock IS NULL OR stock=?) ORDER BY opens LIMIT 1`)
        .get(now,account??null,account??null,input.side,input.stock);
      if(pending&&!explicitlySeparate(ownerText,input))fail(now<Number(pending.opens)?'paper_before_not_before':'paper_scheduled_grant_required');
      // An unqualified follow-up with no purchasing instruction cannot revive
      // the last cancelled, expired or consumed mandate. Fresh orders still work.
      if(ownerText&&!(input.side==='buy'?/买|建仓|开仓|加仓|下单/u:/卖|减仓|平仓|清仓|下单/u).test(ownerText)&&
        db.prepare('SELECT 1 FROM owner_window WHERE (? IS NULL OR account IS NULL OR account=?) AND side=? AND (stock IS NULL OR stock=?) LIMIT 1')
          .get(account??null,account??null,input.side,input.stock))fail('paper_scheduled_grant_required');
    }
    claim?.();
  });
}
