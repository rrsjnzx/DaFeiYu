import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import {randomUUID} from 'node:crypto';
import {assertModelAvailable} from './model-availability.ts';
import type { QqMessage } from '../connections/qq-desktop.ts';
import { MODEL,type ChatLine,type Feeling,type Usage } from './model.ts';

export function saveJson(file: string, value: unknown) {
  mkdirSync(dirname(file), { recursive: true });
  const temp = file + '.' + randomUUID() + '.tmp', fd = openSync(temp, 'wx', 0o600);
  try { writeFileSync(fd, JSON.stringify(value, null, 2)); fsyncSync(fd); } finally { closeSync(fd); }
  // Readers and scanners can briefly hold a Windows delete-sharing lock.
  // Retry the atomic replacement; never truncate the committed ledger.
  for(let attempt=0;;attempt++){
    try{renameSync(temp,file);break;}
    catch(error){
      if(process.platform!=='win32'||!['EPERM','EACCES','EBUSY'].includes((error as NodeJS.ErrnoException).code??'')||attempt>=8)throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,20*(attempt+1));
    }
  }
}
export function readJson<T>(file: string, fallback: T): T {
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, '')) as T : fallback;
}

// UI runtime IDs are session-local, not server IDs. A fresh session establishes a
// baseline and never auto-replays old messages. Losing the visible tail stops it.
export class VisibleCursor {
  #seen = new Map<string, string>();
  #last: string | undefined;
  #started = false;
  scan(rows: QqMessage[]): QqMessage[] {
    if (!rows.length) return [];
    const signature = (r: QqMessage) => JSON.stringify([r.direction, r.text]);
    if (new Set(rows.map(r => r.localId)).size !== rows.length) throw Error('qq_cursor_duplicate_id');
    for (const row of rows) if (this.#seen.has(row.localId) && this.#seen.get(row.localId) !== signature(row)) throw Error('qq_cursor_content_changed');
    const at = this.#last ? rows.findIndex(r => r.localId === this.#last) : -1;
    if (this.#started && this.#last && at < 0) throw Error('qq_cursor_lost');
    const added = this.#started ? rows.slice(at + 1).filter(r => !this.#seen.has(r.localId)) : [];
    for (const r of rows) this.#seen.set(r.localId, signature(r));
    if (this.#seen.size > 30000) throw Error('qq_cursor_budget');
    this.#last = rows.at(-1)!.localId; this.#started = true;
    return added.filter(r => r.direction === 'incoming');
  }
}

export type Conversation = { owner: string; role: string; history: ChatLine[]; feeling: Feeling; lastInteractionAt: string | null; appliedDeliveries?:string[];appliedInputs?:string[] };
export function appendHistory(history: ChatLine[], lines: ChatLine[]) {
  const next = [...history, ...lines].slice(-24);
  while (next.length > 1 && next.reduce((n, r) => n + r.content.length, 0) > 6000) next.shift();
  while (next[0]?.role === 'assistant') next.shift();
  if (next.some(r => r.content.length > 6000)) throw Error('chat_input_too_long');
  return next;
}
type Charge = { id: string; day: string; at?:string; model?:string; reserved: number; usage?: Usage; state: 'reserved' | 'reported' | 'unknown' };
export class ModelBudget {
  #file: string; #rows: Charge[]; #maxCalls: number | null; #maxTokens: number | null;
  constructor(file: string, maxCalls: number | null = null, maxTokens: number | null = null) {
    this.#file = file; this.#rows = readJson<Charge[]>(file, []); this.#maxCalls = maxCalls; this.#maxTokens = maxTokens;
  }
  summary(day = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' })) {
    this.#rows=readJson<Charge[]>(this.#file,[]);
    const rows = this.#rows.filter(r => r.day === day);
    return { day, calls: rows.length, reportedTokens: rows.reduce((s, r) => s + (r.usage?.total_tokens ?? 0), 0),
      unknownReservedTokens: rows.filter(r => !r.usage).reduce((s, r) => s + r.reserved, 0), maxCalls: this.#maxCalls, maxTokens: this.#maxTokens, retries: rows.filter(r=>/-(?:format-)?retry-\d+$/.test(r.id)).length };
  }
  hasCharge(id:string){this.#rows=readJson<Charge[]>(this.#file,[]);return this.#rows.some(r=>r.id===id);}
  reserve(id: string, tokens: number, providerKey?:string) {
    if(providerKey)assertModelAvailable(providerKey);
    const s = this.summary();
    if (!Number.isSafeInteger(tokens) || tokens < 1) throw Error('model_reservation_invalid');
    if (this.#rows.some(r => r.id === id)) throw Error('model_charge_duplicate');
    if ((this.#maxCalls!==null && s.calls >= this.#maxCalls) || (this.#maxTokens!==null && s.reportedTokens + s.unknownReservedTokens + tokens > this.#maxTokens)) throw Error('model_daily_budget');
    this.#rows.push({ id, day: s.day, at:new Date().toISOString(), model:MODEL, reserved: tokens, state: 'reserved' }); saveJson(this.#file, this.#rows);
  }
  settle(id: string, usage?: Usage) {
    this.#rows=readJson<Charge[]>(this.#file,[]);
    const row = this.#rows.find(r => r.id === id); if (!row || row.state !== 'reserved') throw Error('model_charge_state');
    row.state = usage ? 'reported' : 'unknown'; row.usage = usage; saveJson(this.#file, this.#rows);
  }
}
