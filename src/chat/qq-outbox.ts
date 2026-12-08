import {mkdirSync,readdirSync} from 'node:fs';
import {join} from 'node:path';
import {readJson,saveJson} from './state.ts';
import {validateOwnerText,type OwnerDelivery} from '../connections/qq-owner-channel.ts';
import {isStickerId} from './expression.ts';
import {imageIds} from './image-input.ts';

export type Delivery={id:string;text:string;purpose:'chat'|'task_report';context:Record<string,any>;
  state:'prepared'|'sending'|'accepted'|'observed'|'unknown'|'invalid'|'cancelled';createdAt:number;updatedAt:number;
  transport?:OwnerDelivery['transportId'];separateSticker?:true;messageId?:number;acceptedAt?:number;error?:string;checks:number;nextAt:number;settled?:boolean};
export class QqOutbox {
  #folder:string;#rows=new Map<string,Delivery>();#busy=false;#background:boolean;
  constructor(folder:string,background=false) {
    this.#folder=folder;this.#background=background;mkdirSync(folder,{recursive:true});
    for(const name of readdirSync(folder).filter(n=>/^[a-zA-Z0-9_-]+(?:\.sticker)?\.json$/.test(n))) {
      const row=readJson<Delivery>(join(folder,name),null as any);
      if(row.id+'.json'!==name)throw Error('qq_delivery_identity');
      if((row.transport==='qq-background')!==background)throw Error('qq_delivery_profile_mismatch');
      this.#rows.set(row.id,row);
      // The request may have left the process. Never infer non-delivery.
      if(row.state==='sending')this.#save({...row,state:'unknown',error:'qq_delivery_interrupted_without_receipt'});
    }
    // A crash can fall between saving the text receipt and queuing its sticker.
    for(const row of this.rows())if(row.separateSticker&&(row.state==='accepted'||row.state==='observed'))this.#queueSticker(row);
  }
  get busy(){return this.#busy;}
  get(id:string){return this.#rows.get(id);}
  rows(){return [...this.#rows.values()];}
  summary(){const rows=this.rows();return {pending:rows.filter(r=>['prepared','sending','accepted'].includes(r.state)).length,
    unconfirmed:rows.filter(r=>r.state==='unknown'||r.state==='invalid').map(r=>({id:r.id,state:r.state,error:r.error})),observed:rows.filter(r=>r.state==='observed').length,
    observationScope:'sender_record' as const,recipientReceiptAvailable:false};}
  enqueue(id:string,text:string,purpose:Delivery['purpose'],context:Delivery['context']) {
    if(!/^[a-zA-Z0-9_-]{1,160}$/.test(id))throw Error('qq_delivery_id');
    validateOwnerText(text,purpose);
    if(context.stickerId!==undefined&&!isStickerId(context.stickerId))throw Error('qq_protocol_send_invalid');
    if(context.workspaceImageId!==undefined)imageIds([context.workspaceImageId]);
    const old=this.#rows.get(id);
    if(old){if(old.text!==text||old.purpose!==purpose||JSON.stringify(old.context)!==JSON.stringify(context))throw Error('qq_delivery_changed');return old;}
    return this.#save({id,text,purpose,context,state:'prepared',...(this.#background&&{transport:'qq-background'}),createdAt:Date.now(),updatedAt:Date.now(),checks:0,nextAt:0});
  }
  settled(id:string){const row=this.#rows.get(id);if(!row||row.state!=='observed')throw Error('qq_delivery_not_observed');this.#save({...row,settled:true});}
  cancelPrepared(id:string){const row=this.#rows.get(id);if(row?.state==='prepared')this.#save({...row,state:'cancelled'});}
  restoreInitiative(id:string,context:Delivery['context']){
    const row=this.get(id);
    if(row?.state==='prepared'&&['initiative','work-report'].includes(row.context.kind))this.#save({...row,context:{...row.context,...context}});
  }
  #queueSticker(parent:Delivery){
    const id=parent.id+'.sticker';
    if(this.#rows.has(id))return;
    this.#save({id,text:'',purpose:parent.purpose,context:{kind:'reply-sticker',parentId:parent.id,stickerId:parent.context.stickerId},
      state:'prepared',...(this.#background&&{transport:'qq-background'}),createdAt:parent.acceptedAt!,updatedAt:Date.now(),checks:0,nextAt:0});
  }
  async pump(connection:OwnerDelivery,now=Date.now(),guard:(row:Delivery)=>boolean=()=>true) {
    if(this.#busy||!connection.ready||(connection.transportId==='qq-background')!==this.#background)return;
    const priority=(r:Delivery)=>r.state==='accepted'?2:r.context.kind==='reply-sticker'?0:1;
    const transport=connection.transportId??'onebot-native';
    const row=this.rows().filter(r=>['prepared','accepted'].includes(r.state)&&r.nextAt<=now&&(r.state==='accepted'?(r.transport??'onebot-native')===transport:
      (!r.context.workspaceImageId||connection.supportsWorkspaceImages===true)&&guard(r)))
      .sort((a,b)=>priority(a)-priority(b)||a.createdAt-b.createdAt)[0];
    if(!row)return;
    this.#busy=true;
    try {
      if(row.state==='prepared') {
        if(row.context.kind==='reply-sticker'&&connection.supportsStickers===false){
          this.#save({...row,state:'cancelled',transport,error:'qq_client_media_unavailable'});return;
        }
        // A legacy prepared row has never dispatched with its current attempt.
        // Accepted and uncertain legacy rows retain their original combined receipt.
        const separateSticker=row.text!==''&&row.context.stickerId!==undefined;
        const sending=this.#save({...row,state:'sending',transport,...(separateSticker?{separateSticker:true}:{})});
        let id:number;
        try{id=await connection.sendOwner(row.text,row.purpose,separateSticker?undefined:row.context.stickerId,row.context.workspaceImageId);}
        catch(e){const error=this.#error(e);this.#save({...row,state:error==='qq_protocol_not_sent'?'prepared':error==='qq_protocol_send_invalid'?'invalid':'unknown',error,nextAt:now+1000});return;}
        // Save the accepted ID before attempting any readback.
        this.#save({...sending,state:'accepted',messageId:id,acceptedAt:Date.now(),nextAt:0});
      }
      const accepted=this.#rows.get(row.id)!;
      if(accepted.separateSticker)this.#queueSticker(accepted);
      try {
        if(await connection.observeSent(accepted.messageId!,accepted.text,accepted.separateSticker?undefined:accepted.context.stickerId,accepted.context.workspaceImageId))this.#save({...accepted,state:'observed',error:undefined,checks:accepted.checks+1});
        else this.#defer(accepted,'qq_delivery_readback_pending',now);
      }catch(e){this.#defer(accepted,this.#error(e),now);}
    } finally {this.#busy=false;}
  }
  #defer(row:Delivery,error:string,now:number){this.#save({...row,error,checks:row.checks+1,nextAt:now+Math.min(30000,500*2**Math.min(row.checks,6))});}
  #error(e:unknown){return e instanceof Error&&/^qq_[a-z0-9_]+$/.test(e.message)?e.message:'qq_delivery_transport_unknown';}
  #save(row:Delivery){row={...row,updatedAt:Date.now()};saveJson(join(this.#folder,row.id+'.json'),row);this.#rows.set(row.id,row);return row;}
}
