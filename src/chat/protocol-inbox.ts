import { readJson, saveJson } from './state.ts';
import {createHash} from 'node:crypto';
import {dirname,join} from 'node:path';
import type { OwnerMessage } from '../connections/qq-owner-channel.ts';

export type InboxRow = OwnerMessage & { state: 'awaiting_images' | 'pending' | 'claimed' | 'sent' | 'stopped' | 'stale' | 'failed'; turn?: string; retryAt?:number; attempts?:number; storedImages?:Record<string,string> };
export class ProtocolInbox {
  #path: string; #rows: InboxRow[];
  constructor(path: string) { this.#path = path; this.#rows = readJson<InboxRow[]>(path, []); }
  get #cursorFile(){return join(dirname(this.#path),'inbox-cursor.json');}
  historySince(startedAt:number){
    const saved=readJson<{since:number}|null>(this.#cursorFile,null);
    if(saved)return saved.since;
    const since=Math.floor(startedAt/1000)*1000;
    saveJson(this.#cursorFile,{since});return since;
  }
  caughtUp(at:number){
    const prior=this.historySince(at),since=Math.floor((at-60_000)/1000)*1000;
    if(since>prior)saveJson(this.#cursorFile,{since});
  }
  #shard(id:string){return join(dirname(this.#path),'inbox-archive',createHash('sha256').update(id).digest('hex').slice(0,2)+'.json');}
  #find(id:string){return this.#rows.find(r=>r.id===id)??readJson<InboxRow[]>(this.#shard(id),[]).find(r=>r.id===id);}
  has(id:string){return !!this.#find(id);}
  row(id:string){return this.#find(id);}
  awaitingImages(now=Date.now()){return this.#rows.filter(r=>r.state==='awaiting_images'&&(r.retryAt??0)<=now);}
  retryImagesLater(id:string){
    const row=this.#find(id);if(row?.state!=='awaiting_images')return;
    row.attempts=(row.attempts??0)+1;row.retryAt=Date.now()+Math.min(600_000,4000*2**Math.min(row.attempts-1,8));this.#save();
  }
  deferImages(message:OwnerMessage){
    if(!message.images?.length||this.has(message.id))return;
    this.#rows.push({...message,state:'awaiting_images'});this.#save();
  }
  imageStored(messageId:string,file:string,assetId:string){
    const row=this.#find(messageId);
    if(row?.state!=='awaiting_images'||!row.images?.includes(file))throw Error('qq_attachment_not_received');
    row.storedImages={...row.storedImages,[file]:assetId};this.#save();
  }
  accept(message: OwnerMessage, startedAt: number) {
    const old = this.#find(message.id);
    if (old?.state==='awaiting_images'){
      if(old.time!==message.time||message.images?.length||!message.imageIds?.length)throw Error('qq_protocol_message_changed');
      Object.assign(old,message,{images:undefined,state:'pending'});delete old.attempts;delete old.retryAt;delete old.storedImages;this.#save();return true;
    }
    if (old) { if (old.text !== message.text || old.time !== message.time || JSON.stringify(old.imageIds??[])!==JSON.stringify(message.imageIds??[])) throw Error('qq_protocol_message_changed'); return false; }
    // History is bounded by a durable subscription cursor at the transport.
    // An authenticated live push can arrive late or out of order after reconnect.
    this.historySince(startedAt);
    if(this.#rows.length>=8192)this.#archiveFinished();
    this.#rows.push({ ...message, state: message.text === '/停止' ? 'stopped' : 'pending' });
    this.#save(); return true;
  }
  #archiveFinished(){
    const terminal=this.#rows.filter(r=>r.state!=='pending'&&r.state!=='claimed'&&r.state!=='awaiting_images').slice(0,-2048);
    if(!terminal.length)return;
    const shards=Map.groupBy(terminal,r=>this.#shard(r.id));
    for(const [file,rows] of shards){
      const prior=new Map(readJson<InboxRow[]>(file,[]).map(r=>[r.id,r]));
      for(const r of rows)prior.set(r.id,r);
      saveJson(file,[...prior.values()]);
    }
    // Persist archive first. A crash leaves duplicate receipts, never a missing ID.
    const retired=new Set(terminal.map(r=>r.id));this.#rows=this.#rows.filter(r=>!retired.has(r.id));
  }
  pending() { return this.#rows.filter(r => r.state === 'pending').sort((a,b)=>a.time-b.time); }
  unresolved() { return this.#rows.filter(r => r.state === 'claimed'); }
  recover(turn:string) {
    const rows=this.#rows.filter(r=>r.turn===turn&&r.state==='claimed');
    for(const row of rows){row.state='pending';delete row.turn;}this.#save();
  }
  claim(ids: string[], turn: string) {
    const rows = ids.map(id => this.#rows.find(r => r.id === id));
    if (!rows.length || rows.some(r => !r || r.state !== 'pending') || new Set(ids).size !== ids.length) throw Error('qq_protocol_claim_invalid');
    for (const row of rows) { row!.state = 'claimed'; row!.turn = turn; } this.#save();
  }
  sent(turn: string, ids?:string[]) {
    const rows = ids?.map(id=>this.#find(id))??this.#rows.filter(r => r.turn === turn);
    if (!rows.length || rows.some(r => !r || r.turn!==turn || (r.state!=='claimed'&&r.state!=='sent'))) throw Error('qq_protocol_commit_invalid');
    const claimed=rows.filter(r=>r?.state==='claimed');
    if(!claimed.length)return;
    for (const row of claimed) row!.state='sent';
    this.#save();
  }
  failed(turn: string) {
    const rows = this.#rows.filter(r => r.turn === turn);
    if (!rows.length || rows.some(r => r.state !== 'claimed')) throw Error('qq_protocol_commit_invalid');
    for (const row of rows) row.state = 'failed'; this.#save();
  }
  #save() { saveJson(this.#path, this.#rows); }
}
