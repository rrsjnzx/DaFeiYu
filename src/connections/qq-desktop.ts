import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { join, resolve, toNamespacedPath } from 'node:path';
import { ConnectionError, object, parseJson } from './http.ts';
import {applicationRoot} from '../runtime/layout.ts';

export type QqHostRequest = { action: 'read' | 'send'; ownerAccount: string; text?: string; resumePrepared?: boolean }
  | {action:'send-image';ownerAccount:string;imageId:string;sha256:string;operation:string}
  | {action:'export-row-media';ownerAccount:string;direction:'incoming'|'outgoing';rowId:string;mediaId:string;mediaScope:string;exportId:string};
export type QqHost = (request: QqHostRequest, signal: AbortSignal) => Promise<unknown>;
export type QqSendRecord = { operationId: string; fingerprint: string; owner: string; role: string; state: 'dispatching' | 'observed_in_client' | 'not_dispatched' | 'unknown'; at: string; error?: string };
export class QqHostError extends ConnectionError {
  readonly notDispatched: boolean;
  constructor(code: string, notDispatched: boolean) { super(code); this.notDispatched = notDispatched; }
}
export type QqMessage = { localId: string; direction: 'incoming' | 'outgoing'; text: string; untrusted: true; source: 'qq_client_visible'; mediaIds?:string[];mediaScope?:string;mediaUnavailable?:true };
export const legacyQqImageNotice='[QQ 客户端显示图片，当前未取得原图]';
const account = (v: string) => { if (!/^[1-9]\d{4,11}$/.test(v)) throw new ConnectionError('invalid_qq_account'); return v; };

export function qqClientCommand(args:string[],code=applicationRoot){
  const host=join(code,'runtime/dotnet/dotnet.exe'),base=join(code,'native/qq-client/bin/Release/net10.0-windows/qq-client');
  // The Windows host itself opens framework files relative to this executable.
  // Preserve the extended path through CreateProcess for a deep installation.
  return existsSync(host)?{executable:toNamespacedPath(host),args:[toNamespacedPath(base+'.dll'),...args]}:{executable:base+'.exe',args};
}
// Fixed local helper; never a shell command, public endpoint or arbitrary computer-use interface.
export function localQqHost(root: string): QqHost {
  const binding = resolve(root, 'private/qq-owner.json');
  return (request, signal) => new Promise((resolveResult, reject) => {
    const cmd=qqClientCommand([request.action,binding]);
    const child = spawn(cmd.executable, cmd.args, { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'], signal });
    let stdout = '', size = 0, settled = false;
    const finish = (error?: Error, value?: unknown) => {
      if (settled) return; settled = true; clearTimeout(timer);
      if (error) reject(error); else resolveResult(value);
    };
    const timer = setTimeout(() => { child.kill(); finish(new ConnectionError('qq_host_timeout')); }, request.action === 'send' ? 90_000 : 45_000);
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (data: string) => {
      size += Buffer.byteLength(data, 'utf8');
      if (size > 2_000_000) { child.kill(); finish(new ConnectionError('qq_host_response_limit')); }
      else stdout += data;
    });
    child.stderr.resume();
    child.on('error', () => finish(new ConnectionError('qq_host_unavailable_or_stopped')));
    child.on('close', (code) => {
      if (settled) return;
      try {
        const result = object(parseJson(stdout));
        if (code !== 0 || result.error) {
          const diagnostics = resolve(root, 'private/qq-host-errors');
          mkdirSync(diagnostics, { recursive: true });
          writeFileSync(join(diagnostics, randomUUID() + '.json'), JSON.stringify({at:new Date().toISOString(),exitCode:code,...result}));
          throw new QqHostError(/^qq_[a-z0-9_]+$/.test(result.code) ? result.code : 'qq_host_failed', result.sendInvoked === false);
        }
        finish(undefined, result);
      } catch (e) { finish(e instanceof Error ? e : new ConnectionError('qq_host_failed')); }
    });
    child.stdin.on('error', () => {});
    child.stdin.end(JSON.stringify(request));
  });
}

export function clientRows(value: unknown, binding:{ownerAccount:string;roleAccount:string}): { result: Record<string, any>; messages: QqMessage[] } {
    const result = object(value);
    if (result.owner !== binding.ownerAccount || result.role !== binding.roleAccount || result.source !== 'qq_client_visible') throw new ConnectionError('qq_account_or_owner_changed');
    if (!Array.isArray(result.messages) || result.messages.length > 30) throw new ConnectionError('qq_message_schema');
    return { result, messages: result.messages.map((raw: any) => {
      const m = object(raw);
      if (typeof m.LocalId !== 'string' || !['incoming', 'outgoing'].includes(m.Direction) || typeof m.Text !== 'string' || m.Text.length > 16000) throw new ConnectionError('qq_message_schema');
      const row:QqMessage={localId:m.LocalId,direction:m.Direction,text:m.Text,untrusted:true,source:'qq_client_visible'};
      if(m.MediaIds!=null){
        if(typeof m.MediaIds!=='string'||m.MediaIds.length>4096||typeof m.MediaScope!=='string'||!/^[a-f0-9]{64}$/.test(m.MediaScope))throw new ConnectionError('qq_message_schema');
        const ids=m.MediaIds.split(',');
        if(ids.length>32||new Set(ids).size!==ids.length||ids.some(id=>!/^-?\d+(?:\.-?\d+)+$/.test(id)))throw new ConnectionError('qq_message_schema');
        row.mediaIds=ids;row.mediaScope=m.MediaScope;
      }else if(!('MediaIds' in m)&&row.text.endsWith(legacyQqImageNotice)){
        row.text=row.text.slice(0,-legacyQqImageNotice.length);row.mediaUnavailable=true;
      }
      return row;
    }) };
  }

export class QqDesktopConnection {
  readonly #options: { ownerAccount: string; roleAccount: string; host: QqHost; ledgerDirectory: string; maxReads: number; maxSends: number };
  #controller = new AbortController();
  #reads = 0; #sends = 0; #busy = false; #blocked = false;
  constructor(options: { ownerAccount: string; roleAccount: string; host: QqHost; ledgerDirectory: string; maxReads?: number; maxSends?: number }) {
    account(options.ownerAccount); account(options.roleAccount);
    this.#options = { maxReads: 12, maxSends: 2, ...options };
    if (options.ownerAccount === options.roleAccount || !Number.isSafeInteger(this.#options.maxReads) || this.#options.maxReads < 1 || this.#options.maxReads > 100000 ||
      !Number.isSafeInteger(this.#options.maxSends) || this.#options.maxSends < 0 || this.#options.maxSends > 200) throw new ConnectionError('invalid_qq_scope');
    mkdirSync(options.ledgerDirectory, { recursive: true });
    this.#blocked = this.#hasUnresolved();
  }
  #hasUnresolved() {
    return readdirSync(this.#options.ledgerDirectory).filter(f => f.endsWith('.json')).some(f => {
      const row = object(parseJson(readFileSync(join(this.#options.ledgerDirectory, f), 'utf8')));
      return row.role === this.#options.roleAccount && ['dispatching', 'unknown'].includes(row.state);
    });
  }
  get usage() { return { reads: this.#reads, sends: this.#sends, retries: 0 }; }
  stop() { this.#controller.abort(); }
  #file(key: string) {
    if (!/^[a-zA-Z0-9_-]{8,80}$/.test(key)) throw new ConnectionError('invalid_operation_id');
    return join(this.#options.ledgerDirectory, key + '.json');
  }
  async readOwner(): Promise<QqMessage[]> {
    if (this.#controller.signal.aborted) throw new ConnectionError('stopped');
    if (this.#busy) throw new ConnectionError('qq_connection_busy');
    if (this.#reads >= this.#options.maxReads) throw new ConnectionError('qq_read_budget');
    this.#busy = true; this.#reads++;
    try {
      const { result, messages } = clientRows(await this.#options.host({ action: 'read', ownerAccount: this.#options.ownerAccount }, this.#controller.signal),this.#options);
      if (result.status !== 'read') throw new ConnectionError('qq_read_failed');
      return messages;
    } finally { this.#busy = false; }
  }
  async sendOwner(operationId: string, ownerAccount: string, text: string, resumePrepared = false): Promise<QqSendRecord> {
    if (ownerAccount !== this.#options.ownerAccount) throw new ConnectionError('qq_owner_not_allowed');
    if (typeof text !== 'string' || !text.trim() || text.length > 400 || /[\r\n]/.test(text)) throw new ConnectionError('qq_text_limit');
    const file = this.#file(operationId), fingerprint = createHash('sha256').update(JSON.stringify([ownerAccount, text])).digest('hex');
    if (existsSync(file)) {
      const prior = object(parseJson(readFileSync(file, 'utf8'))) as QqSendRecord;
      if (prior.fingerprint !== fingerprint || prior.owner !== ownerAccount || prior.role !== this.#options.roleAccount) throw new ConnectionError('operation_id_conflict');
      return prior; // Never resend even after timeout, cancellation, process exit or restart.
    }
    if (this.#controller.signal.aborted) throw new ConnectionError('stopped');
    if (this.#busy) throw new ConnectionError('qq_operation_unresolved');
    this.#blocked = this.#hasUnresolved(); // See other instances and explicit, evidenced operator reconciliation.
    if (this.#blocked) throw new ConnectionError('qq_operation_unresolved');
    if (this.#sends >= this.#options.maxSends) throw new ConnectionError('qq_send_budget');
    this.#busy = true;
    let claimed = false;
    const record: QqSendRecord = { operationId, fingerprint, owner: ownerAccount, role: this.#options.roleAccount, state: 'dispatching', at: new Date().toISOString() };
    try {
      const fd = openSync(file, 'wx', 0o600);
      claimed = true; this.#blocked = true;
      try { writeFileSync(fd, JSON.stringify(record)); fsyncSync(fd); } finally { closeSync(fd); }
      this.#sends++; this.#blocked = true;
      const { result, messages } = clientRows(await this.#options.host({ action: 'send', ownerAccount, text, resumePrepared }, this.#controller.signal),this.#options);
      if (result.status !== 'visible_sent' || result.draftEmpty !== true || !messages.some(m => m.direction === 'outgoing' && m.text === text)) throw new ConnectionError('qq_send_not_observed');
      record.state = 'observed_in_client';
    } catch (error) {
      if (!claimed) throw new ConnectionError('qq_ledger_claim_failed');
      record.state = error instanceof QqHostError && error.notDispatched ? 'not_dispatched' : 'unknown';
      record.error = error instanceof ConnectionError ? error.code : 'qq_send_failed'; this.#blocked = true;
    }
    finally { this.#busy = false; }
    // Save before clearing the in-memory block. A persistence error must remain blocked.
    const temp = file + '.tmp'; const fd = openSync(temp, 'w', 0o600);
    try { writeFileSync(fd, JSON.stringify(record)); fsyncSync(fd); } finally { closeSync(fd); }
    renameSync(temp, file); this.#blocked = record.state === 'unknown';
    return record;
  }
}
