import {spawn,type ChildProcess} from 'node:child_process';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import type {Stock} from './tonghuashun.ts';
import type {StockPost} from './tonghuashun-community.ts';
import {NotSubmittedError,preflight,type CommentRecipient} from './submission.ts';
import {applicationRoot,electronBinary} from '../runtime/layout.ts';

export class CommunityIpc {
  #root:string;#child?:ChildProcess;#started?:Promise<void>;
  #pending=new Map<string,{resolve:(v:any)=>void;reject:(e:Error)=>void;timer:NodeJS.Timeout}>();
  constructor(root:string){this.#root=root;}
  async #start(){
    if(this.#started)return this.#started;
    this.#started=new Promise<void>((resolve,reject)=>{
      const env={...process.env};delete env.ELECTRON_RUN_AS_NODE;
      if(this.#root!==applicationRoot)env.DAFEIYU_HOME=this.#root;
      const child=this.#child=spawn(electronBinary(),['app/agent/community-host.cjs'],{cwd:applicationRoot,windowsHide:true,env,stdio:['ignore','ignore','ignore','ipc']});
      const timer=setTimeout(()=>{reject(Error('ths_ipc_start_timeout'));this.close();},20000);
      child.on('message',(m:any)=>{
        if(m.ready){clearTimeout(timer);resolve();return;}
        if(!m.id&&m.error){clearTimeout(timer);reject(Error(m.error));return;}
        const p=this.#pending.get(m.id);if(!p)return;
        clearTimeout(p.timer);this.#pending.delete(m.id);m.error?p.reject(m.submitted===false?new NotSubmittedError(m.error):Error(m.error)):p.resolve(m.result);
      });
      const failed=()=>{clearTimeout(timer);reject(Error('ths_ipc_closed'));for(const p of this.#pending.values()){clearTimeout(p.timer);p.reject(Error('ths_ipc_closed'));}this.#pending.clear();this.#started=undefined;this.#child=undefined;};
      child.on('error',failed);child.on('exit',failed);
    });
    return this.#started;
  }
  async #call(action:string,args:Record<string,unknown>):Promise<any>{
    await preflight(()=>this.#start());const id=randomUUID();
    return new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>{this.#pending.delete(id);reject(Error('ths_ipc_timeout'));},70000);
      this.#pending.set(id,{resolve,reject,timer});
      this.#child!.send({id,action,...args},e=>{if(e){clearTimeout(timer);this.#pending.delete(id);reject(Error('ths_ipc_disconnected'));}});
    });
  }
  target(stock:Stock,postId:string,feedPage=1):Promise<StockPost>{return this.#call('target',{stock,postId,feedPage});}
  account(){return this.#call('account',{});}
  paperAccount(){return this.#call('paper-account',{});}
  paperQuote(market:'SH'|'SZ',stock:string,side:'buy'|'sell'='buy'){return this.#call('paper-quote',{market,stock,side});}
  paperPlace(operationId:string,input:import('./tonghuashun-paper.ts').PaperOrderInput,grantId?:string,ownerText?:string){return this.#call('paper-place',{operationId,input,grantId,ownerText});}
  paperCancel(operationId:string,target:{orderId:string;date:string}){return this.#call('paper-cancel',{operationId,target});}
  paperVerify(operationId:string,confirmedOrderId?:string){return this.#call('paper-verify',{operationId,confirmedOrderId});}
  roleAvatar(platform:'bilibili'|'qq'|'tonghuashun',imageId:string,submit:boolean){return this.#call('role-avatar',{platform,imageId,submit});}
  comments(target:StockPost,page=1,queryType:1|2=1,rootId?:string){return this.#call('comments',{target,page,queryType,rootId});}
  publishComment(target:StockPost,text:string,thread?:CommentRecipient){return this.#call('publish',{target,text,thread});}
  observe(target:StockPost,commentId:string,text:string,thread?:CommentRecipient):Promise<boolean>{return this.#call('observe',{target,commentId,text,thread});}
  close(){if(this.#child?.connected)this.#child.disconnect();this.#child?.kill();}
}
