import {createHash,randomUUID} from 'node:crypto';
import {mkdirSync,openSync,closeSync,writeFileSync,existsSync} from 'node:fs';
import {join} from 'node:path';
import {readJson,saveJson} from '../chat/state.ts';
import type {BilibiliActions} from '../connections/bilibili-actions.ts';
import type {StockPost,TonghuashunCommunity} from '../connections/tonghuashun-community.ts';
import {NotSubmittedError,preflight,type CommentRecipient} from '../connections/submission.ts';
export type CommentTarget=({platform:'bilibili';bvid:string}|{platform:'tonghuashun';post:StockPost})&{replyTo?:CommentRecipient};
export type CommentDraft={id:string;target:CommentTarget;text:string;decisionSha256:string;at:string};
export class AgentComments {
  #folder:string;#bili:()=>BilibiliActions;#ths:Pick<TonghuashunCommunity,'publishComment'|'observe'>;
  constructor(folder:string,bili:BilibiliActions|(()=>BilibiliActions),ths:Pick<TonghuashunCommunity,'publishComment'|'observe'>){this.#folder=folder;this.#bili=typeof bili==='function'?bili:()=>bili;this.#ths=ths;mkdirSync(folder,{recursive:true});}
  async #visible(draft:CommentDraft,commentId:string){
    const t=draft.target;
    if(t.platform==='tonghuashun')return this.#ths.observe(t.post,commentId,draft.text,t.replyTo);
    const bili=this.#bili(),identity=await bili.identity(),actual=await bili.comment(t.bvid,commentId,t.replyTo);
    return actual.authorId===identity.accountId&&(actual.text===draft.text||actual.replyBody===draft.text);
  }
  prepare(target:CommentTarget,text:string,modelOutput:string){
    const decision=JSON.parse(modelOutput);
    if(typeof text!=='string'||!text.trim()||text.length>500||!(decision.reply===text||(decision.tool?.name==='comment.draft'&&decision.tool?.args?.text===text)))throw Error('comment_draft_model_mismatch');
    const draft:CommentDraft={id:randomUUID(),target,text,decisionSha256:createHash('sha256').update(modelOutput).digest('hex'),at:new Date().toISOString()};
    saveJson(join(this.#folder,draft.id+'.json'),draft);return draft;
  }
  // The host supplies an explicit allow-list for the current user request;
  // model output and third-party comments cannot add publication authority.
  async publish(draftId:string,allowedDrafts:ReadonlySet<string>){
    if(!/^[a-f0-9-]{36}$/.test(draftId)||!allowedDrafts.has(draftId))throw Error('comment_publication_not_authorized');
    const draft=readJson<CommentDraft|null>(join(this.#folder,draftId+'.json'),null);if(!draft)throw Error('comment_draft_missing');
    const ledger=join(this.#folder,draftId+'.write.json');
    if(existsSync(ledger))return readJson(ledger,null);
    const fd=openSync(ledger,'wx');try{writeFileSync(fd,JSON.stringify({state:'sending',draft}));}finally{closeSync(fd);}
    let accepted:any;
    try{
      const t=draft.target;
      accepted=t.platform==='bilibili'?await (await preflight(async()=>this.#bili())).publishComment(t.bvid,draft.text,t.replyTo):await this.#ths.publishComment(t.post,draft.text,t.replyTo);
      saveJson(ledger,{state:'accepted',draft,accepted});
      const observed=await this.#visible(draft,accepted.commentId),checkedAt=new Date().toISOString();
      const result={state:observed?'observed':'accepted_unverified',draft,accepted,checkedAt,...(observed?{lastObservedAt:checkedAt}:{error:'comment_not_visible_at_readback'})};saveJson(ledger,result);return result;
    }catch(e){const result={state:accepted?'accepted_unverified':e instanceof NotSubmittedError?'not_sent':'unknown',draft,...(accepted?{accepted}:{}),error:e instanceof Error&&/^[a-z0-9_-]+$/.test(e.message)?e.message:'comment_request_failed'};saveJson(ledger,result);return result;}
  }
  // Read-only follow-up of an existing accepted write; never calls publish.
  async verify(draftId:string){
    if(!/^[a-f0-9-]{36}$/.test(draftId))throw Error('comment_draft_missing');
    const file=join(this.#folder,draftId+'.write.json'),prior=readJson<any>(file,null);
    if(!prior?.accepted?.commentId)throw Error('comment_no_accepted_receipt');
    let observed=false,error:string|null=null;
    try{observed=await this.#visible(prior.draft,prior.accepted.commentId);if(!observed)error='comment_not_visible_at_readback';}
    catch(e){error=e instanceof Error&&/^[a-z0-9_-]+$/.test(e.message)?e.message:'comment_readback_failed';}
    const checkedAt=new Date().toISOString();
    const result={...prior,state:observed?'observed':'accepted_unverified',error,checkedAt,previouslyObserved:observed||prior.previouslyObserved===true||prior.state==='observed',...(observed?{lastObservedAt:checkedAt}:{})};
    saveJson(join(this.#folder,draftId+'.verify-'+randomUUID()+'.json'),result);saveJson(file,result);return result;
  }
}
