import {EventEmitter} from 'node:events';
import {createHash,randomInt} from 'node:crypto';
import {join} from 'node:path';
import {mkdirSync,writeFileSync,readFileSync} from 'node:fs';
import {readJson,saveJson} from '../chat/state.ts';
import {qqBindings,savedQqTransport} from './qq-bindings.ts';
import {clientRows,legacyQqImageNotice,QqHostError,type QqMessage} from './qq-desktop.ts';
import {localQqSession} from './qq-session.ts';
import {openQqTransport} from './qq-onebot.ts';
import {validateOwnerText,type OwnerDelivery,type OwnerMessage,type QqPurpose} from './qq-owner-channel.ts';
import {PersonalWorkspace} from '../work/personal-workspace.ts';
import {exportQqRowMedia,type QqMediaRow} from './qq-client-media.ts';
import {extendScreenGap,previousTail,type ScreenGap} from './qq-client-history.ts';

const hash=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const mediaPart=(row:QqMessage)=>row.mediaIds?[row.mediaScope,...row.mediaIds]:row.mediaUnavailable?['missing']:[];
const signature=(row:QqMessage)=>hash([row.localId,row.direction,row.text,...mediaPart(row)]);
const contentSignature=(row:QqMessage)=>hash([row.direction,row.text,...mediaPart(row)]);
type PendingWindowMessage=OwnerMessage&{mediaRow?:QqMediaRow;retryMediaAt?:number};
type ScreenCursor={order:string[];content?:string[];sequence:number;gapAt?:number;pending?:PendingWindowMessage[];mediaSchema?:1;
  scope?:string;gaps?:ScreenGap[];unlocatedGapAt?:number};

export const ownerTransport=openQqTransport;

// The native helper reads the verified official client window. Visible rows carry
// accessibility IDs, not QQ server timestamps or protocol message identifiers.
export class QqClientTransport extends EventEmitter implements OwnerDelivery {
  readonly transportId='desktop-client' as const;
  readonly supportsStickers=false;
  readonly supportsWorkspaceImages=false;
  readonly accounts;
  readonly #root:string;
  readonly #open:typeof localQqSession;
  readonly #folder:string;
  #client?:ReturnType<typeof localQqSession>;
  #controller?:AbortController;
  #queue:Promise<unknown>=Promise.resolve();
  #unavailableExports=new Set<string>();
  ready=false;
  lastPacketAt=0;
  historyGapAt?:number;
  pendingMediaAt?:number;
  recentObservation?:'watching'|'changed'|'unavailable';
  readOnlyWindow=false;

  constructor(root:string,open=localQqSession){
    super();this.#root=root;this.#open=open;this.accounts=qqBindings(root);
    if(!this.accounts.owner||!this.accounts.role)throw Error('qq_binding_invalid');
    this.#folder=join(root,'private','qq-client',hash(this.accounts));
  }
  get #cursorFile(){return join(this.#folder,'cursor.json');}
  #loadCursor(){
    const cursor=readJson<ScreenCursor|null>(this.#cursorFile,null);
    if(cursor&&!cursor.mediaSchema){
      for(const m of cursor.pending??[])if(!m.mediaRow&&!m.images?.length&&m.text.endsWith(legacyQqImageNotice)){
        m.text=m.text.slice(0,-legacyQqImageNotice.length);m.mediaRow={localId:'',direction:'incoming'};
      }
      cursor.mediaSchema=1;saveJson(this.#cursorFile,cursor);
    }
    return cursor;
  }
  #assertBinding(){
    const current=qqBindings(this.#root);
    if(savedQqTransport(this.#root)!==this.transportId||current.role!==this.accounts.role||current.owner!==this.accounts.owner){
      this.close();throw Error('qq_protocol_account_changed');
    }
  }
  #serial<T>(action:()=>Promise<T>):Promise<T>{
    const next=this.#queue.then(action);this.#queue=next.catch(()=>{});return next;
  }
  async #request(action:'read'|'send',text?:string){
    this.#assertBinding();
    const client=this.#client,controller=this.#controller;
    if(!client||!controller)throw Error('qq_protocol_not_sent');
    const raw=await client.host({action,ownerAccount:this.accounts.owner,...(text!==undefined&&{text})},controller.signal);
    controller.signal.throwIfAborted();
    this.#assertBinding();
    const result=clientRows(raw,{roleAccount:this.accounts.role,ownerAccount:this.accounts.owner});
    if(action==='read'){
      const state=result.result;
      if(state.status==='owner_view_closed'){
        if(result.messages.length||!['watching','changed','unavailable'].includes(state.observation))throw Error('qq_read_failed');
        this.recentObservation=state.observation;this.readOnlyWindow=true;
      }else if(state.status==='read'){
        this.recentObservation=undefined;this.readOnlyWindow=state.canSendNow===false;
      }
    }
    this.lastPacketAt=Date.now();return result;
  }
  async connect(recover?:()=>Promise<void>){
    const client=await this.#serial(async()=>{
      this.#assertBinding();
      if(this.ready&&this.#client)return this.#client;
      this.#controller=new AbortController();this.#client=this.#open(this.#root);
      try{
        const {result,messages}=await this.#request('read');
        if(this.recentObservation){this.ready=true;return this.#client;}
        if(result.status!=='read')throw Error('qq_read_failed');
        if(result.atTail===false&&!this.#loadCursor()?.gaps?.length)throw Error('qq_client_latest_messages_required');
        this.#capture(messages,result.atTail,result.viewScope);
        this.ready=true;return this.#client;
      }catch(error){this.close();throw error;}
    });
    try{
      await recover?.();
      if(!this.ready||this.#client!==client)throw Error('qq_session_closed');
      return {user_id:this.accounts.role,source:'official_qq_window'};
    }catch(error){if(this.#client===client)this.close();throw error;}
  }
  close(){
    const online=this.ready;this.ready=false;this.#controller?.abort();this.#client?.close();
    this.#unavailableExports.clear();
    this.recentObservation=undefined;this.readOnlyWindow=false;
    this.#controller=undefined;this.#client=undefined;if(online)this.emit('offline');
  }
  async #deliverObserved(cursor:ScreenCursor,receive:(message:OwnerMessage)=>Promise<void>,visible:QqMessage[]=[]){
    const pending=cursor.pending??[];
    for(const item of [...pending]){
      this.#assertBinding();
      if(!this.ready)throw Error('qq_session_closed');
      if(item.mediaRow){
        const row=item.mediaRow;
        this.pendingMediaAt??=item.receivedAt;
        if(this.readOnlyWindow||!row.mediaIds?.length ||!row.mediaScope||this.#unavailableExports.has(item.id)||Date.now()<(item.retryMediaAt??0)||
          !visible.some(v=>v.direction==='incoming'&&v.localId===row.localId&&v.mediaScope===row.mediaScope&&
            v.mediaIds?.join(',')===row.mediaIds!.join(',')))continue;
        try{
          for(const id of row.mediaIds.slice(item.images?.length??0)){
            const result=await exportQqRowMedia(this.#root,this.#client!.host,this.#controller!.signal,this.accounts,row,id);
            this.#assertBinding();
            const folder=join(this.#folder,'media');mkdirSync(folder,{recursive:true});
            const file=join(folder,result.sha256);
            try{writeFileSync(file,result.bytes,{flag:'wx'});}catch(e){
              if((e as NodeJS.ErrnoException).code!=='EEXIST'||!readFileSync(file).equals(result.bytes))throw e;
            }
            (item.images??=[]).push('qq-original-'+result.sha256);
            saveJson(this.#cursorFile,cursor);
          }
        }catch(e){
          if(!this.ready||this.#controller?.signal.aborted||e instanceof Error&&e.message==='qq_protocol_account_changed')throw e;
          if(e instanceof Error&&e.message==='qq_original_command_unavailable')this.#unavailableExports.add(item.id);
          item.retryMediaAt=Date.now()+60_000;saveJson(this.#cursorFile,cursor);continue;
        }
        delete item.mediaRow;delete item.retryMediaAt;saveJson(this.#cursorFile,cursor);
      }
      await receive(item);
      pending.splice(pending.indexOf(item),1);
      if(!pending.length)delete cursor.pending;
      saveJson(this.#cursorFile,cursor);
    }
    this.pendingMediaAt=pending.find(m=>m.mediaRow)?.receivedAt;
  }
  // Record at observation time. A row present in the first authenticated view
  // after reconnect can vanish before the first history poll or while sending.
  #enqueueRows(prior:ScreenCursor,rows:QqMessage[],observed:number,latestMessageTime=observed){
    for(const row of rows){
      if(row.direction!=='incoming'||!row.text.trim()&&!row.mediaIds&&!row.mediaUnavailable)continue;
      const id='client-'+(++prior.sequence)+'-'+signature(row).slice(0,16);
      (prior.pending??=[]).push({id,text:row.text,time:latestMessageTime,receivedAt:observed,
        ...((row.mediaIds||row.mediaUnavailable)&&{mediaRow:{localId:row.localId,direction:row.direction,mediaScope:row.mediaScope,mediaIds:row.mediaIds}})});
    }
  }
  #capture(rows:QqMessage[],atTail:unknown,viewScope:unknown){
    const file=this.#cursorFile,prior=this.#loadCursor();
    this.historyGapAt=prior?.gapAt;
    const scope=typeof viewScope==='string'&&/^[0-9a-f]{64}$/.test(viewScope)?viewScope:undefined;
    const order=rows.map(signature),content=rows.map(contentSignature);
    if(!prior){
      if(atTail===false)return null;
      const baseline:ScreenCursor={order,content,scope,sequence:0,mediaSchema:1};
      saveJson(file,baseline);
      return baseline;
    }
    if(prior.gapAt&&!prior.gaps?.length&&!prior.unlocatedGapAt)prior.unlocatedGapAt=prior.gapAt;
    let changed=false;
    for(const gap of [...(prior.gaps??[])]){
      const patch=extendScreenGap(gap,rows,scope,signature);
      if(patch.missing){
        this.#enqueueRows(prior,patch.missing,Date.now(),gap.at);
        prior.gaps!.splice(prior.gaps!.indexOf(gap),1);
      }
      changed ||= patch.changed;
    }
    const persist=()=>{
      if(!changed)return prior;
      const first=prior.gaps?.[0]?.at;
      this.historyGapAt=prior.gapAt=prior.unlocatedGapAt&&first?Math.min(prior.unlocatedGapAt,first):prior.unlocatedGapAt??first;
      if(!prior.gaps?.length)delete prior.gaps;
      saveJson(file,prior);return prior;
    };
    if(atTail===false)return persist();
    // A transient blank redraw is not a new beginning of QQ history.
    if(!rows.length)return persist();
    if((!scope||!prior.scope||scope===prior.scope)&&prior.order.length===order.length&&prior.order.every((s,i)=>s===order[i])){
      if(scope&&!prior.scope){prior.scope=scope;changed=true;}
      return persist();
    }
    let end=scope&&prior.scope&&scope!==prior.scope?-1:previousTail(prior.order,order);
    if(end<0&&prior.content)end=previousTail(prior.content,content,2);
    if(end<0){
      if(atTail===true){
        (prior.gaps??=[]).push({at:Date.now(),left:prior.order,leftScope:prior.scope,rightScope:scope,afterLeft:[],right:rows});
        prior.order=order;prior.content=content;prior.scope=scope;changed=true;
      }else if(!prior.unlocatedGapAt){
        prior.unlocatedGapAt=Date.now();changed=true;
      }
      return persist();
    }
    this.#enqueueRows(prior,rows.slice(end+1),Date.now());
    prior.order=order;prior.content=content;
    if(scope)prior.scope=scope;
    changed=true;return persist();
  }
  recoverOwnerHistory(_since:number,receive:(message:OwnerMessage)=>Promise<void>){
    return this.#serial(async()=>{
      if(!this.ready)throw Error('qq_protocol_not_sent');
      let view;
      const prior=this.#loadCursor();
      if(prior?.pending?.length)await this.#deliverObserved(prior,receive);
      try{view=await this.#request('read');}catch(e){this.close();throw e;}
      if(this.recentObservation)return 'owner_view_closed' as const;
      if(view.result.status!=='read'){this.close();throw Error('qq_read_failed');}
      const cursor=this.#capture(view.messages,view.result.atTail,view.result.viewScope);
      if(cursor?.pending?.length)await this.#deliverObserved(cursor,receive,view.messages);
      return 'viewport' as const;
    });
  }
  // Explicit real-client acceptance only. The normal outbox keeps advertising
  // text until a phone has independently observed the candidate sender.
  checkWorkspaceImageSend(imageId:string,operation:string){
    if(!/^[0-9a-f]{32}$/.test(operation))throw Error('qq_image_operation_invalid');
    const workspace=new PersonalWorkspace(join(this.#root,'private/character/workspace'));
    const image=workspace.image(imageId,{forSharing:true});
    const sha256=createHash('sha256').update(image.bytes).digest('hex');
    return this.#serial(async()=>{
      this.#assertBinding();
      const client=this.#client,signal=this.#controller?.signal;
      if(!this.ready||!client||!signal)throw Error('qq_protocol_not_sent');
      const before=await this.#request('read');
      if(this.readOnlyWindow)throw Error('qq_protocol_not_sent');
      if(before.result.status!=='read'||before.result.atTail!==true)throw Error('qq_client_latest_messages_required');
      this.#capture(before.messages,before.result.atTail,before.result.viewScope);
      const oldIds=new Set(before.messages.map(r=>r.localId));
      const raw=await client.host({action:'send-image',ownerAccount:this.accounts.owner,imageId,sha256,operation},signal);
      signal.throwIfAborted();this.#assertBinding();
      const {result,messages}=clientRows(raw,{roleAccount:this.accounts.role,ownerAccount:this.accounts.owner});
      const fresh=messages.filter(r=>r.direction==='outgoing'&&!oldIds.has(r.localId)&&r.mediaIds?.length);
      if(result.status!=='image_row_observed'||result.operation!==operation||fresh.length!==1||fresh[0]!.localId!==result.rowId||fresh[0]!.mediaIds!.length!==1)
        throw Error('qq_image_selection_unconfirmed');
      const row=fresh[0]!;
      const saved=await exportQqRowMedia(this.#root,client.host,signal,this.accounts,row,row.mediaIds![0]!);
      signal.throwIfAborted();this.#assertBinding();
      if(!saved.bytes.equals(image.bytes)||saved.sha256!==sha256)throw Error('qq_sent_image_content_unconfirmed');
      // No QQ server ID is available through the window. Keep this receipt
      // separate from production outboxes and the recipient's phone receipt.
      return {scope:'sender_row_and_original_bytes' as const,operation,sha256,bytes:image.bytes.length};
    });
  }
  sendOwner(text:string,purpose:QqPurpose='chat',stickerId?:string,workspaceImageId?:string){
    if(stickerId||workspaceImageId)throw Error('qq_client_media_unavailable');
    validateOwnerText(text,purpose);
    return this.#serial(async()=>{
      if(!this.ready)throw Error('qq_protocol_not_sent');
      let before;
      try{before=await this.#request('read');}catch(e){this.close();throw Error('qq_protocol_not_sent',{cause:e});}
      if(this.readOnlyWindow||before.result.status!=='read'||before.result.atTail===false)throw Error('qq_protocol_not_sent');
      this.#capture(before.messages,before.result.atTail,before.result.viewScope);
      const preceding=new Set(before.messages.map(signature));
      let after;
      try{after=await this.#request('send',text);}catch(e){
        this.close();
        if(e instanceof QqHostError&&e.notDispatched)throw Error('qq_protocol_not_sent',{cause:e});
        throw e;
      }
      const fresh=after.messages.filter(r=>r.direction==='outgoing'&&r.text===text&&!preceding.has(signature(r)));
      if(after.result.status!=='visible_sent'||after.result.draftEmpty!==true||fresh.length!==1)throw Error('qq_client_send_unconfirmed');
      this.#capture(after.messages,after.result.atTail,after.result.viewScope);
      const id=randomInt(1,2**47);
      saveJson(join(this.#folder,'receipts',id+'.json'),{id,row:signature(fresh[0]!),text:hash(text),at:this.lastPacketAt});
      return id;
    });
  }
  async observeSent(id:number,text:string,stickerId?:string,workspaceImageId?:string){
    this.#assertBinding();
    if(stickerId||workspaceImageId||!Number.isSafeInteger(id)||id<1)return false;
    const receipt=readJson<{id:number;row:string;text:string}|null>(join(this.#folder,'receipts',id+'.json'),null);
    return receipt?.id===id&&!!receipt.row&&receipt.text===hash(text);
  }
  async readOwnerImage(file:string):Promise<Buffer>{
    this.#assertBinding();
    const digest=/^qq-original-([0-9a-f]{64})$/.exec(file)?.[1];
    if(!digest)throw Error('qq_client_media_unavailable');
    const bytes=readFileSync(join(this.#folder,'media',digest));
    if(createHash('sha256').update(bytes).digest('hex')!==digest)throw Error('qq_client_media_unavailable');
    return bytes;
  }
}
