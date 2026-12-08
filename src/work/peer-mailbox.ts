import {createHash} from 'node:crypto';
import {mkdirSync,readdirSync} from 'node:fs';
import {join} from 'node:path';
import {readJson,saveJson} from '../chat/state.ts';
import {containsPrivateCredential} from '../connections/private-credentials.ts';

export type PeerRequest = {
  id:string; origin:string; conversation:string; question:string; context:string;
  at:string; state:'queued'|'answered'|'consumed';
  answer?:{text:string;at:string;threadId:string};
};
export class PeerMailbox {
  readonly folder:string;
  constructor(folder:string){this.folder=folder;mkdirSync(folder,{recursive:true});}
  binding(){return readJson<{threadId:string;enabled:boolean;pollMinutes:number}|null>(join(this.folder,'binding.json'),null);}
  requests(){return readdirSync(this.folder).filter(n=>/^ask-[a-f0-9]{32}\.json$/.test(n)).map(n=>readJson<PeerRequest>(join(this.folder,n),null as any)).filter(Boolean);}
  ask(origin:string,conversation:string,question:string,context=''){
    if(typeof question!=='string'||!question.trim()||question.length>800||typeof context!=='string'||context.length>1600)throw Error('codex_question_invalid');
    if(containsPrivateCredential(question+context))throw Error('codex_private_credential_forbidden');
    const binding=this.binding();
    // A disabled destination is a definite non-delivery, not a failed chat turn.
    if(!binding?.enabled)return {state:'unavailable',delivered:false,reason:'channel_disabled',note:'开发助手求助通道当前关闭；此次没有转交或排队，也不会自动唤醒对方。'};
    const id='ask-'+createHash('sha256').update(origin).digest('hex').slice(0,32),file=join(this.folder,id+'.json');
    const old=readJson<PeerRequest|null>(file,null);if(old)return {id,state:old.state};
    const request:PeerRequest={id,origin,conversation,question:question.trim(),context,at:new Date().toISOString(),state:'queued'};
    saveJson(file,request);return {id,state:'queued',destinationThread:binding.threadId,note:'已进入当前Codex对话的求助队列；尚未收到答复，不等于已经解决。'};
  }
  answer(id:string,text:string,threadId:string){
    if(!/^ask-[a-f0-9]{32}$/.test(id)||threadId!==this.binding()?.threadId||!text.trim()||text.length>6000)throw Error('codex_answer_invalid');
    const file=join(this.folder,id+'.json'),request=readJson<PeerRequest|null>(file,null);
    if(!request)throw Error('codex_request_unknown');
    if(request.answer){if(request.answer.text!==text)throw Error('codex_answer_already_recorded');return request;}
    request.answer={text,threadId,at:new Date().toISOString()};request.state='answered';saveJson(file,request);return request;
  }
  consumed(id:string){const r=this.requests().find(r=>r.id===id);if(r){r.state='consumed';saveJson(join(this.folder,id+'.json'),r);}}
  context(){const b=this.binding();return {connected:!!b?.enabled,transport:b?.enabled?'本地求助信箱；是否已被收取以真实回执为准':'求助通道关闭，没有自动转交或唤醒',pending:this.requests().filter(r=>r.state!=='consumed').map(r=>({id:r.id,state:r.state,question:r.question,at:r.at})).slice(-3)};}
}
