import {replySticker} from './expression.ts';
import {feelingFields,replyFeeling} from './affect.ts';
import {CharacterTurn,generateCharacter} from './character-turn.ts';
import {answerWorkReceipt,recordWorkReceipt,immediateWorkReceipt} from './work-receipt.ts';
import {LocalLearning} from './local-learning.ts';
import {join} from 'node:path';
import {existsSync,readdirSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {qqBindings,qqNativeResumeAt,qqProtocolFolder} from '../connections/qq-bindings.ts';
import type {OwnerMessage,OwnerDelivery} from '../connections/qq-owner-channel.ts';
import {QqOutbox,type Delivery} from './qq-outbox.ts';
import {ProtocolInbox} from './protocol-inbox.ts';
import {cacheOwnerImages} from './owner-images.ts';
import {PersonalWorkspace} from '../work/personal-workspace.ts';
import {appendHistory,readJson,saveJson,ModelBudget,type Conversation} from './state.ts';
import {toolMessages,validateChatDecision} from './tool-model.ts';
import type {generateStructured,Feeling} from './model.ts';
import {ApplicationTaskRuntime,type ToolCompletion} from './tool-runtime.ts';
import {reportPages} from '../work/report-card.ts';
import {PersonaMemory,workNoticeReference,type MemoryOp} from './memory-store.ts';
import {characterMemory} from './character-memory.ts';
import {CommentPermissions,approvalText} from './comment-permissions.ts';
import {memoryContext} from './memory-context.ts';
import {MemoryWorker} from './memory-worker.ts';
import {MODEL_CONTEXT_TOKENS,tokenBound} from './persona.ts';
import type {WorkNotice,WorkTool} from '../work/dsh-work.ts';
import type {WorkConnection} from '../work/work-client.ts';
import {characterSpeech} from './character-speech.ts';
import {imageIds} from './image-input.ts';
import {readContact,type Perspective} from './character-perspective.ts';

function initiativeContext({at,focus,careId,careRevision,share,opening,invitationOf,invitationUntil,company}:WorkNotice){
  return {kind:'initiative',at,focus,...(careId?{careId,careRevision}:{}),...(share?{share:true}:{}),...(opening?{opening}:{}),
    ...(invitationOf?{invitationOf,invitationUntil,company}:{})};
}

// The service and failure tests use this exact conversation/delivery pipeline.
// Receiving, model generation, task execution and delivery have separate state.
export class QqSession {
  readonly inbox:ProtocolInbox;readonly outbox:QqOutbox;readonly budget:ModelBudget;
  readonly memory:PersonaMemory;readonly memoryWorker:MemoryWorker;readonly learning:LocalLearning;readonly core:CharacterTurn;
  #root:string;#folder:string;#conversationPath:string;#conversation:Conversation;
  #key:string;#runtime:ApplicationTaskRuntime;#generate?:typeof generateStructured;#busy=false;#signal:AbortSignal;
  #onState:(f:Feeling)=>void;
  #work?:WorkConnection;#workAt=0;#workBusy=false;
  #workThread:string;readonly receiveFrom:number;
  lastError:string|null=null;lastMetrics:Record<string,unknown>|null=null;turns=0;
  constructor(root:string,key:string,runtime:ApplicationTaskRuntime,signal:AbortSignal,options:{accounts?:ReturnType<typeof qqBindings>;generate?:typeof generateStructured;onState?:(f:Feeling)=>void;work?:WorkConnection}={}){
    this.#root=root;this.#folder=qqProtocolFolder(root);
    this.receiveFrom=qqNativeResumeAt(root);
    this.#conversationPath=join(root,'private/qq-chat/conversation.json');
    this.#key=key;this.#runtime=runtime;this.#signal=signal;this.#generate=options.generate;this.#onState=options.onState??(()=>{});
    this.#work=options.work;
    const accounts=options.accounts??qqBindings();
    this.#conversation=readJson<Conversation>(this.#conversationPath,{...accounts,history:[],feeling:{emotion:'calm'},lastInteractionAt:null});
    if(this.#conversation.owner!==accounts.owner||this.#conversation.role!==accounts.role)throw Error('qq_account_changed');
    this.#workThread='qq:'+accounts.owner;
    this.inbox=new ProtocolInbox(join(this.#folder,'inbox.json'));this.outbox=new QqOutbox(join(this.#folder,'outbox-v2'));
    const waiting=this.outbox.rows().filter(r=>r.state==='prepared'&&(r.context.kind==='work-report'||r.context.kind==='initiative'&&!r.context.at));
    if(waiting.length){
      const notices=readJson<{notices:WorkNotice[]}>(join(root,'private/dsh-work/attention.json'),{notices:[]}).notices;
      for(const row of waiting){
        const notice=notices.find(n=>n.kind==='initiative'&&n.id===row.id);
        if(notice)this.outbox.restoreInitiative(row.id,initiativeContext(notice));
        else if(row.context.kind==='work-report'&&row.id.startsWith('attention-'))this.outbox.cancelPrepared(row.id);
      }
    }
    this.budget=new ModelBudget(join(root,'private/qq-chat/usage.json'));
    this.memory=characterMemory(root,'qq');
    this.memory.bootstrap(this.#conversation.history);
    this.learning=new LocalLearning(join(root,'private/emotion-dialog'),this.memory,key,this.budget,options.generate);
    this.core=new CharacterTurn(this.memory,this.learning,join(this.#folder,'model-streams'),join(root,'private/character'));
    const priorWake=this.receiveFrom?(id:string)=>['qq-protocol','qq-background/session'].some(f=>existsSync(join(root,'private',f,'outbox-v2',id+'.json'))):undefined;
    this.memoryWorker=new MemoryWorker(root,key,this.memory,this.outbox,signal,options.generate,this.learning,priorWake);
    runtime.setCharacterMemory(this.memory);
    runtime.setApprovalNotifier(a=>this.outbox.enqueue('approval-'+a.id,approvalText(a),'task_report',{kind:'approval',approvalId:a.id}));
    this.#recoverTurns();
    const jobs=join(root,'private/qq-tools/jobs');
    if(existsSync(jobs))for(const id of readdirSync(jobs).filter(n=>/^[a-f0-9-]{36}$/.test(n))){
      const completed=readJson<ToolCompletion|null>(join(jobs,id,'completion.json'),null);
      // Never import historical failed/replaced reports into the new outbox.
      if(completed?.deliveryVersion===2&&completed.request.channel!=='local'&&!existsSync(join(jobs,id,'transfer-held.json')))this.complete(completed);
    }
  }
  get busy(){return this.#busy;}
  #ownsRequest(request:{incomingIds?:string[];startedAt?:string;delegation?:{transport?:string;id:string}},jobId:string){
    const ids=request.incomingIds??[];
    if(ids.length)return ids.every(id=>!id.startsWith('qqbg-')&&!id.startsWith('client-')&&(!this.receiveFrom||this.inbox.has(id)));
    if(request.delegation?.transport==='qq-background')return false;
    if(!this.receiveFrom)return true;
    const started=request.startedAt??readJson<{startedAt?:string}>(join(this.#root,'private/qq-tools/jobs',jobId,'request.json'),{}).startedAt;
    return Date.parse(started??'')>=this.receiveFrom;
  }
  async receive(message:OwnerMessage,startedAt:number,read:(file:string)=>Promise<Buffer>){
    const previous=this.inbox.row(message.id);
    if(message.time<this.receiveFrom||previous&&(previous.state!=='awaiting_images'||(previous.retryAt??0)>Date.now()))return false;
    let stored=message;
    if(message.images?.length){
      this.inbox.deferImages(message);
      try{stored=await cacheOwnerImages(message,new PersonalWorkspace(join(this.#root,'private/character/workspace')),read,true,{
        known:previous?.storedImages,saved:(file,id)=>this.inbox.imageStored(message.id,file,id)
      });}
      catch(e){this.inbox.retryImagesLater(message.id);throw e;}
    }
    if(stored.replyIds?.length){
      const quotes=stored.replyIds.flatMap(id=>{
        const original=this.inbox.row(id)?.text??this.outbox.rows().find(row=>String(row.messageId)===id)?.text;
        return original?['引用 '+id+' 的原话：'+original.slice(0,500)]:[];
      });
      if(quotes.length)stored={...stored,text:stored.text+'\n'+quotes.join('\n')};
    }
    this.#signal.throwIfAborted();return this.accept(stored,startedAt);
  }
  accept(message:OwnerMessage,startedAt:number){
    if(message.id.startsWith('qqbg-')||message.id.startsWith('client-')||message.time<this.receiveFrom)return false;
    if(message.imageIds)imageIds(message.imageIds,Infinity);
    const accepted=this.inbox.accept(message,startedAt);
    if(accepted){this.#captureAccepted();this.memoryWorker.interrupt();this.memory.record('qq-'+message.id,'owner',message.text,new Date(message.time).toISOString(),undefined,undefined,this.memory.channel,message.imageIds);}
    return accepted;
  }
  #captureAccepted(){
    // QQ has accepted the reply even when its readback is slow. Carry its actual
    // text and committed memory into the next turn without resending or starting tools.
    for(const row of this.outbox.rows().filter(r=>!r.settled&&['accepted','observed'].includes(r.state))){
      let output:(Feeling&{reply:string;memory?:MemoryOp[]})|undefined,focus:number|undefined;
      if(row.context.kind==='turn'){const saved=readJson<any>(join(this.#folder,'turns',row.context.turn+'.json'),null);output=saved?.result?.output;if(saved?.workTool&&output)output={...output,reply:(saved.workTool.name.startsWith('space.')?'[个人工作区] ':'[DSH工作] ')+(saved.workTool.title??'已回应工作请求，具体内容留在独立工作记录。')};focus=saved?.memorySnapshot?.focus;}
      else if(row.context.kind==='report'){const c=readJson<ToolCompletion|null>(join(this.#root,'private/qq-tools/jobs',row.context.jobId,'completion.json'),null);if(c?.raw){output=c.output;focus=c.feelingFocus;}}
      else if(row.context.kind==='reminder'){const w=this.memory.wakes().find(w=>w.id===row.id);output=w?.output;focus=w?.focus;}
      if(output){this.memory.record('sent-'+row.id,'assistant',output.reply,new Date(row.acceptedAt!).toISOString(),replyFeeling(output),output.memory);
        this.#savePerspective(row);}
    }
  }
  async maintain(now=Date.now(),available=true){this.memoryWorker.residentMaintenance=!!this.#work?.character;await Promise.all([this.memoryWorker.tick(now,available&&!this.#busy&&!this.inbox.pending().length),this.#maintainWork(now)]);}
  async #maintainWork(now:number){
    if(!this.#work||this.#workBusy||now-this.#workAt<750)return;this.#workAt=now;this.#workBusy=true;
    try{
      await this.#work.refresh?.();
      const folder=join(this.#folder,'work-links');
      if(existsSync(folder))for(const name of readdirSync(folder).filter(n=>/^qq-native-[a-f0-9-]+\.json$/.test(n))){
        const file=join(folder,name),link=readJson<any>(file,null);if(link?.state!=='queued')continue;
        try{
          const receipt:any=await this.#work.act(link.tool,link.turn,link.input,this.#workThread);
          saveJson(file,{...link,state:'dispatched',receipt});
          recordWorkReceipt(this.memory,link.turn,link.tool,receipt);
          for(const id of link.incomingIds)this.memory.externalizeWorkInput('qq-'+id,receipt.id,link.tool.title??'接续原工作',link.tool.name==='apps.start'?'applications':'dsh');
        }catch(e){
          // A lost reply is uncertain. Keep the same origin for a later retry;
          // the shared coordinator's origin receipt prevents duplicate work.
          const reason=e instanceof Error?e.message:'';
          if(['dsh_disabled','dsh_busy','dsh_job_unknown','application_use_new_request'].includes(reason)){
            saveJson(file,{...link,state:'blocked',error:reason});this.notice('work-blocked-'+link.turn,'【工作提示】这次工作尚未交出：'+(reason==='dsh_busy'?'前一项仍在进行，可以追加原任务或稍后再开新任务。':'请检查工作连接或所指任务。'));
          }else return;
        }
      }
      const followups=join(this.#folder,'followup-links');
      if(this.#work.completedApplication&&existsSync(followups))for(const name of readdirSync(followups).filter(n=>/^[a-f0-9-]{36}\.json$/.test(n))){
        const file=join(followups,name),link=readJson<any>(file,null);if(link?.state!=='queued')continue;
        await this.#work.completedApplication(link.id);saveJson(file,{...link,state:'registered'});
      }
      for(const notice of this.#work.notices(this.#workThread)){
        if(notice.observedAt||(this.receiveFrom&&!(Date.parse(notice.at)>=this.receiveFrom)))continue;
        const row=this.outbox.get(notice.id);
        if(row?.state==='observed'){this.#work.observe([notice.id]);continue;}
        if(row)continue;
        const context=notice.kind==='initiative'?initiativeContext(notice):{kind:'work-report'};
        const image=notice.output.images?.[0];
        const pages=notice.output.report?reportPages(notice.output.reply,notice.output.report):[notice.output.reply];
        let page=0;
        // One acknowledged page at a time. A retry resumes from the same delivery IDs.
        while(page<pages.length-1&&this.outbox.get(notice.id+'-page-'+page)?.state==='observed')page++;
        if(page<pages.length-1){
          const id=notice.id+'-page-'+page;
          if(!this.outbox.get(id))this.outbox.enqueue(id,pages[page]!,'task_report',{kind:'work-page',noticeId:notice.id});
          continue;
        }
        this.outbox.enqueue(notice.id,pages[page]!,'task_report',{...context,noticeId:notice.id,output:notice.output,...(notice.output.stickerId?{stickerId:notice.output.stickerId}:{}),...(image?{workspaceImageId:image.id}:{})});
      }
    }finally{this.#workBusy=false;}
  }
  async close(){this.memoryWorker.interrupt();await this.memoryWorker.idle();this.learning.close();this.memory.close();}
  complete=(completion:ToolCompletion)=>{
    if(completion.request.channel==='local'||!this.#ownsRequest(completion.request,completion.jobId))return;
    if(this.#work?.completedApplication){const file=join(this.#folder,'followup-links',completion.jobId+'.json');if(!existsSync(file))saveJson(file,{id:completion.jobId,state:'queued'});}
    const row=this.outbox.enqueue('report-'+completion.jobId,completion.output.reply,'task_report',{kind:'report',jobId:completion.jobId});
    if(completion.request.verificationOf&&row.state==='observed'&&row.settled){
      const receipt=readJson<any>(join(this.#root,'private/qq-tools/jobs',completion.jobId,'qq-report.json'),null);
      if(receipt?.messageId===row.messageId&&receipt.state==='observed')this.#linkVerification(completion,row.messageId!,receipt.at);
    }
  };
  #linkVerification(completion:ToolCompletion,messageId:number,at:string){
    const parent=completion.request.verificationOf;if(!parent||!/^[a-f0-9-]{36}$/.test(parent))return;
    const folder=join(this.#root,'private/qq-tools'),path=join(folder,'jobs',parent,'latest-readback-report.json');
    const previous=readJson<any>(path,null);if(previous&&Date.parse(previous.at)>Date.parse(at))return;
    const followup={jobId:completion.jobId,parent,state:completion.state,delivery:'observed',messageId,at};
    if(previous?.messageId!==messageId)saveJson(path,followup);
    const queuePath=join(folder,'delegated-request.json'),original=readJson<any>(queuePath,null);
    if(original?.jobId===parent&&original.readback?.messageId!==messageId)saveJson(queuePath,{...original,readback:followup});
  }
  notice(id:string,text:string,context:Record<string,any>={}){return this.outbox.enqueue(id,text,'chat',{kind:'notice',...context});}
  async deliver(connection:OwnerDelivery,now=Date.now()){
    if(connection.transportId&&connection.transportId!=='onebot-native')return;
    this.memoryWorker.sync();await this.outbox.pump(connection,now,row=>{
      if(row.context.kind==='initiative'||row.context.careId){
        const contact=this.memory.initiativeStatus({...row.context,id:row.id,at:row.context.at??new Date(row.createdAt).toISOString()},now);
        if(contact==='stale')this.outbox.cancelPrepared(row.id);
        if(contact!=='ready'||this.#busy||this.inbox.pending().length||this.inbox.unresolved().length)return false;
      }
      return !(row.context.kind==='reminder'&&(this.#busy||this.inbox.pending().length))&&this.memoryWorker.canSend(row);
    });this.memoryWorker.sync();
    for(const row of this.outbox.rows())if(row.state==='observed'&&!row.settled)this.#settle(row);
  }
  #recoverTurns(){
    for(const turn of new Set(this.inbox.unresolved().map(r=>r.turn!))){
      const file=join(this.#folder,'turns',turn+'.json'),saved=readJson<any>(file,null);
      if(saved?.workAction)recordWorkReceipt(this.memory,turn,saved.workAction.tool,saved.workAction.receipt);
      if(saved?.deliveryVersion===2&&saved.state==='work_applied'){
        // The action succeeded before the channel stopped. Never regenerate its
        // proposal or recover it as an unexecuted inbox message.
        saveJson(file,{...saved,state:'model_failed',error:'work_reply_interrupted'});
        this.notice('failed-'+turn,'【连接提示】操作回执已保存，但回答被中断了；不会重新执行。',{turn});this.inbox.failed(turn);continue;
      }
      if(saved?.deliveryVersion===2&&saved.result){this.#enqueueTurn(saved);continue;}
      if(saved?.deliveryVersion===2&&saved.state==='model_failed'){
        this.notice('failed-'+turn,'【连接提示】这次回答生成未成功，聊天连接仍在，可以继续发消息。',{turn});this.inbox.failed(turn);continue;
      }
      if(!saved||saved.state==='claimed'){this.inbox.recover(turn);continue;}
      // Legacy uncertain writes have no recoverable receipt contract.
      // Isolate them instead of stopping or resending old account messages.
      saveJson(join(this.#folder,'recovery',turn+'.json'),{state:'legacy_unconfirmed',previousState:saved.state,at:new Date().toISOString()});
      this.inbox.failed(turn);
    }
  }
  #enqueueTurn(saved:any){
    const out=saved.result.output;
    if(saved.memorySnapshot){
      const inputs=saved.incomingIds.map((id:string)=>'qq-'+id);
      // A pre-upgrade prepared reply did not commit contact until QQ acknowledged its text.
      const legacy=out.ownerContact===undefined&&readContact(out.perspective?.contact);
      if(legacy)this.memory.commitOwnerContact(legacy,inputs);
      this.core.commitOperations(saved.turn,{snapshot:saved.memorySnapshot,ops:out.memory??[],learning:out.learning},inputs.at(-1)!);
    }
    const stickerId=replySticker(out);
    const context={kind:'turn',turn:saved.turn,...(stickerId?{stickerId}:{})};
    if(saved.workAction?.tool.name==='space.show_image'){
      const {tool,receipt}=saved.workAction;
      if(receipt?.channel!=='qq'||receipt.delivery!=='attach_to_owner_reply'||receipt.images?.length!==1||receipt.images[0].id!==tool.id)throw Error('qq_workspace_image_receipt_invalid');
      return this.outbox.enqueue(saved.turn,out.reply,'chat',{...context,workspaceImageId:tool.id});
    }
    return this.outbox.enqueue(saved.turn,out.reply,'chat',context);
  }
  #control(text:string):string|undefined{
    const permissions=new CommentPermissions(this.#root);
    if(text==='/评论权限')return '评论权限：'+(permissions.mode==='autonomous'?'自主发布':'逐条批准')+'。用 /评论权限 自主 或 /评论权限 批准 切换；也可在本地小设置选择。';
    const mode=/^\/评论权限\s+(自主|批准)$/.exec(text);
    if(mode){permissions.setMode(mode[1]==='自主'?'autonomous':'approval','qq-owner');return '评论权限已改为'+(mode[1]==='自主'?'自主发布，明确说只读时仍不发。':'逐条批准，每条先展示目标和原文。');}
    const review=/^\/(批准|拒绝)(?:操作|评论)\s+([a-f0-9-]{8,36})$/.exec(text);
    if(review){try{permissions.decide(review[2]!,review[1]==='批准','qq-owner');return review[1]==='批准'?'已批准，实际结果会另外汇报。':'已拒绝这项申请。';}catch{return '这个批准编号不存在或已经处理，请核对待批准消息。';}}
    const commands:Record<string,()=>string>={
      '/记忆':()=>{const s=this.memory.status();return `本鱼的记忆：经历${s.counts.experience}条，待办${s.counts.important}条，普通记忆${s.counts.ordinary}条。本周期经历已写${s.experienceWrites}/2。提醒${s.settings.reminders?'开':'关'}，压缩${s.settings.compression?'开':'关'}。用 /记忆清单 查看，用 /忘记 ID 删除。`;},
      '/记忆清单':()=>this.memory.entries().slice(-6).map(e=>`${e.id} ${e.zone} ${e.text.slice(0,20)}`).join('\n').slice(0,390)||'本鱼还没有单独记下的经历或事项。',
      '/关闭提醒':()=>{this.memory.setting({reminders:false});return '好，本鱼把时间提醒关掉了。约定还留着，用 /开启提醒 可以恢复。';},
      '/开启提醒':()=>{this.memory.setting({reminders:true,paused:false});return '时间提醒开好啦，本鱼会检查还没完成的约定。';},
      '/关闭压缩':()=>{this.memory.setting({compression:false});return '记忆压缩已关闭；已有记忆保留，接近上下文容量时会提示你恢复整理。';},
      '/开启压缩':()=>{this.memory.setting({compression:true});return '记忆压缩恢复啦，固定人格和未完成约定都会保留。';}
    };
    if(commands[text])return commands[text]();
    if(/^\/忘记 (?:m-|c-|archive-)[a-z0-9-]+$/.test(text)){try{this.memory.forget(text.slice(4));return '好，本鱼已撤回这条记忆及相关摘要。';}catch{return '没有找到这个记忆编号，用 /记忆清单 看看吧。';}}
  }
  async processNext(now=Date.now()){
    if(this.#busy||this.#signal.aborted)return;
    const pending=this.inbox.pending();if(!pending.length||now-pending.at(-1)!.receivedAt<160)return;
    this.#busy=true;
    let imageCount=0;
    const batch=pending.slice(0,10).filter((m,i)=>{imageCount+=(m.imageIds?.length??0);return i===0||imageCount<=4;}),turn='qq-native-'+randomUUID(),file=join(this.#folder,'turns',turn+'.json'),beganAt=Date.now();
    const base={deliveryVersion:2,turn,incomingIds:batch.map(m=>m.id),incomingAt:batch.map(m=>m.time),receivedAt:batch[0]!.receivedAt,ownerText:batch.map(m=>m.text).join('\n')};
    let workAction:{tool:WorkTool;receipt:unknown}|undefined;
    try{
      this.inbox.claim(base.incomingIds,turn);saveJson(file,{...base,state:'claimed'});
      for(const msg of batch)this.memory.record('qq-'+msg.id,'owner',msg.text,new Date(msg.time).toISOString(),undefined,undefined,this.memory.channel,msg.imageIds);
      const newLines=batch.filter(m=>!this.#conversation.appliedInputs?.includes(m.id)).map(m=>({role:'user' as const,content:m.text,at:new Date(m.time).toISOString(),images:m.imageIds}));
      this.#conversation.history=appendHistory(this.#conversation.history,newLines);
      const previousInteraction=this.#conversation.lastInteractionAt;
      this.#conversation.appliedInputs=[...(this.#conversation.appliedInputs??[]),...base.incomingIds].slice(-4000);
      this.#conversation.lastInteractionAt=new Date(batch.at(-1)!.time).toISOString();saveJson(this.#conversationPath,this.#conversation);
      const control=this.#control(base.ownerText);
      if(!control&&this.#work)await this.#work.refresh?.().catch(()=>{});
      const inputIds=base.incomingIds.map(id=>'qq-'+id);
      const snapshot=this.memory.snapshot(base.ownerText,inputIds,this.learning.historyAfter,this.learning.enabled);
      if(control){const output={...snapshot.feeling,reply:control,tool:null};const result={output,raw:'',attempts:0,firstContentMs:0,stateMs:0,modelMs:0};
        const saved={...base,result,state:'prepared',beganAt,memorySnapshot:snapshot};saveJson(file,saved);this.#enqueueTurn(saved);return;}
      const legacyMessages=this.#work?undefined:toolMessages(snapshot.history,snapshot.feeling,previousInteraction);
      if(legacyMessages)legacyMessages[0]!.content+=memoryContext(snapshot,true,'qq');
      const prepared=this.core.prepare(turn,base.ownerText,new Date(batch.at(-1)!.time).toISOString(),this.#work,{inputIds,snapshot,messages:legacyMessages,
        validateTool:v=>validateChatDecision({emotion:v.emotion,reply:v.reply,tool:v.tool},400,true).tool as any});
      let messages=prepared.messages;
      messages[0]!.content+=new CommentPermissions(this.#root).context()+'\n评论权限命令：/评论权限 自主 或 /评论权限 批准；具体批准使用待批准消息的命令。';
      if(tokenBound(JSON.stringify(messages))+4000>MODEL_CONTEXT_TOKENS){
        this.lastError='memory_context_full';this.notice('capacity-'+turn,'【记忆提示】当前上下文已到容量边界，请开启记忆压缩，整理后可继续聊天。');this.inbox.failed(turn);saveJson(file,{...base,state:'model_failed',error:this.lastError});return;
      }
      if(!this.#work)messages[0]!.content+='\n宿主当前后台状态：'+JSON.stringify(this.#runtime.status)+'。已有任务运行时普通闲聊照常回复；询问进度依据这个状态回答，tool=null；停止任务用task.cancel。reply最多400字符，允许合理换行。';
      let result;
      try{
        const generated=await generateCharacter({key:this.#key,prepared,text:base.ownerText,signal:this.#signal,id:turn,folder:join(this.#folder,'model-streams'),budget:this.budget,generate:this.#generate,
          onState:f=>{if(this.memory.status().focus===snapshot.focus)this.#onState(f);}});
        result=generated.result;
        messages=generated.messages;
      }catch(e){
        this.lastError=e instanceof Error?e.message:'model_failed';saveJson(file,{...base,state:'model_failed',error:this.lastError});
        if(!this.#signal.aborted)this.notice('failed-'+turn,'【连接提示】这次回答生成未成功，聊天连接仍在，可以继续发消息。',{turn});
        this.inbox.failed(turn);return;
      }
      const tool=result.output.tool as WorkTool|null;
      if(tool&&(this.#work||tool.name==='memory.recall')&&immediateWorkReceipt(tool,base.ownerText)){
        const origin=tool.name==='usage.status'?inputIds.at(-1)!:turn;
        const receipt=tool.name==='memory.recall'?await this.memory.recallForTurn(tool.query,turn,base.ownerText,this.#signal,this.memory.event(prepared.snapshot.inputIds[0]!)?.seq):await this.#work!.act(tool,origin,base.ownerText,this.#workThread,false,tool.name==='space.note'||tool.name==='usage.status'?this.#signal:undefined);
        workAction={tool,receipt};saveJson(file,{...base,state:'work_applied',workAction});recordWorkReceipt(this.memory,turn,tool,receipt);
        result=await answerWorkReceipt({key:this.#key,messages,proposal:result.output,receipt,identity:snapshot.identity,input:base.ownerText,signal:this.#signal,id:turn+'-work-receipt',folder:join(this.#folder,'model-streams'),budget:this.budget,generate:this.#generate,reinforce:prepared.reinforce});
        const ref=this.#work?.references()[turn];if(ref)for(const id of base.incomingIds)this.memory.externalizeWorkInput('qq-'+id,ref.id,ref.label,ref.engine);
      }
      const saved={...base,result,state:'prepared',beganAt,memorySnapshot:snapshot,workAction,...(/^(?:dsh|apps|work|space|life|codex|usage)\./.test(tool?.name??'')?{workTool:tool}:{})};saveJson(file,saved);this.#enqueueTurn(saved);this.lastError=null;
    }catch(e){
      this.lastError=e instanceof Error?e.message:'model_failed';saveJson(file,{...base,state:'model_failed',error:this.lastError,workAction});this.inbox.failed(turn);
      if(!this.#signal.aborted)this.notice('failed-'+turn,workAction?'【连接提示】操作回执已保存，但这次回答没有生成成功；不会因此重复执行。':'【连接提示】这次请求未完成，聊天连接仍在，可以继续发消息。',{turn});
    }finally{this.#busy=false;}
  }
  #settle(row:Delivery){
    const context=row.context;
    if(context.kind==='turn'){
      const file=join(this.#folder,'turns',context.turn+'.json'),saved=readJson<any>(file,null);
      if(!saved?.result)throw Error('qq_delivery_turn_missing');
      const result=saved.result,metrics={firstContentMs:result.firstContentMs,stateMs:result.stateMs,modelMs:result.modelMs,
        modelAttempts:result.attempts,receivedToAcceptedMs:row.acceptedAt!-saved.receivedAt,readbackMs:Date.now()-row.acceptedAt!};
      if(result.output.processingIssue){
        const inputId='qq-'+saved.incomingIds.at(-1);
        this.memory.recordActivity('activity-delivery-'+inputId,JSON.stringify({channel:'qq',inputId,delivery:'limited',processing:'not_completed',error:result.output.processingIssue,faultNotice:row.text}),new Date(row.acceptedAt!).toISOString());
      }else this.#recordConversation(row,saved.workTool?{...result.output,reply:(saved.workTool.name.startsWith('space.')?'[个人工作区] ':'[DSH工作] ')+(saved.workTool.title??'已回应工作请求，具体内容留在独立工作记录。')}:result.output,saved.memorySnapshot?.focus);
      saveJson(file,{...saved,state:'observed',messageId:row.messageId,sentAt:row.acceptedAt,metrics});this.inbox.sent(context.turn,saved.incomingIds);
      const link=join(this.#folder,'task-links',context.turn+'.json'),tool=result.output.tool;
      if(!existsSync(link)){
        if(tool?.name==='dsh.start'||tool?.name==='apps.start'||tool?.name==='dsh.continue'||tool?.name==='work.continue'){
          const workLink=join(this.#folder,'work-links',context.turn+'.json');
          if(!existsSync(workLink))saveJson(workLink,{state:'queued',turn:context.turn,tool,input:saved.ownerText,incomingIds:saved.incomingIds});
          saveJson(link,{state:'work',turn:context.turn});
        }
        else if(tool?.name==='task.cancel'){this.#runtime.cancel();saveJson(link,{state:'cancelled',turn:context.turn});}
        else if(tool&&tool.name!=='task.status'){
          if(this.#runtime.status.stage==='idle')saveJson(link,{state:'queued',turn:context.turn,jobId:randomUUID(),request:{turn:context.turn,incomingIds:saved.incomingIds,ownerText:saved.ownerText,decision:result.output,raw:result.raw,feelingFocus:saved.memorySnapshot?.focus}});
          else{this.notice('busy-'+context.turn,'【连接提示】前一个后台任务仍在执行，这次没有新建任务。可以继续聊天、询问进度或让我停止。');saveJson(link,{state:'busy',turn:context.turn});}
        }
      }
      this.lastMetrics=metrics;this.turns++;
    }else if(context.kind==='report'){
      const folder=join(this.#root,'private/qq-tools/jobs',context.jobId),completion=readJson<ToolCompletion>(join(folder,'completion.json'),null as any);
      if(!completion)throw Error('qq_delivery_report_missing');
      saveJson(join(folder,'qq-report.json'),{state:'observed',messageId:row.messageId,text:row.text,modelOutput:completion.raw,jobId:completion.jobId,elapsedMs:completion.elapsedMs,at:new Date().toISOString()});
      this.#linkVerification(completion,row.messageId!,new Date().toISOString());
      for(const name of ['delegated-request.json','recheck-request.json']){
        const file=join(this.#root,'private/qq-tools',name),queue=readJson<any>(file,null);
        if(queue?.jobId===completion.jobId||queue?.childId===completion.jobId)saveJson(file,{...queue,state:completion.state==='completed'?'completed':completion.state==='partial'?'partial':'failed',reportId:row.messageId,finishedAt:new Date().toISOString()});
      }
      if(completion.raw)this.#recordConversation(row,completion.output,completion.feelingFocus);
    }else if(context.kind==='work-report'||context.kind==='initiative'){
      this.#recordConversation(row,context.output);
      this.#work?.observe([context.noticeId]);
    }else if(context.kind==='reminder'){
      const wake=this.memory.wakes().find(w=>w.id===row.id);
      if(wake?.output)this.#recordConversation(row,wake.output,wake.focus);
      this.memory.settleWake(row.id,'observed');
    }
    this.outbox.settled(row.id);
    const speech=context.kind==='work-report'?context.output?.reply:row.text;
    if(speech&&context.kind!=='work-page')characterSpeech(this.#root,row.id,speech,'qq',context.opening===true);
  }
  #savePerspective(row:Delivery){
    if(row.context.kind!=='turn')return;
    const saved=readJson<any>(join(this.#folder,'turns',row.context.turn+'.json'),null);
    if(saved?.memorySnapshot)this.memory.commitPerspective(saved.result?.output?.perspective as Perspective|null,
      saved.incomingIds.map((id:string)=>'qq-'+id),saved.memorySnapshot.focus,new Date(row.acceptedAt!).toISOString());
  }
  #recordConversation(row:Delivery,output:Feeling&{reply:string;memory?:MemoryOp[]},focus?:number){
    // The attention service observes the same notice; both channels use one event ID.
    const reference=workNoticeReference(row.id);
    if(reference)output={emotion:this.memory.feeling().emotion,reply:reference};
    const images=row.context.workspaceImageId?[row.context.workspaceImageId as string]:undefined;
    this.memory.record(row.context.kind==='initiative'?row.id:'sent-'+row.id,'assistant',output.reply,new Date(row.acceptedAt!).toISOString(),replyFeeling(output),output.memory,'qq',images);
    this.#savePerspective(row);
    if(this.#conversation.appliedDeliveries?.includes(row.id))return;
    this.#conversation.history=appendHistory(this.#conversation.history,[{role:'assistant',content:output.reply,at:new Date(row.acceptedAt!).toISOString(),feeling:replyFeeling(output),...(images?{images}:{})}]);
    this.#conversation.feeling=this.memory.status().feeling;
    this.#conversation.appliedDeliveries=[...(this.#conversation.appliedDeliveries??[]),row.id];saveJson(this.#conversationPath,this.#conversation);
  }
  startQueuedTask(){
    if(this.#signal.aborted||this.#runtime.status.stage!=='idle')return;
    const recovering=this.#runtime.recoverableJobs().find(id=>this.#ownsRequest(readJson(join(this.#root,'private/qq-tools/jobs',id,'request.json'),{}),id));
    if(recovering){this.#runtime.resume(recovering,this.#signal,this.complete);return;}
    const folder=join(this.#folder,'task-links');if(!existsSync(folder))return;
    for(const name of readdirSync(folder).filter(n=>/^qq-native-[a-f0-9-]+\.json$/.test(n))){
      const path=join(folder,name),link=readJson<any>(path,null);if(link?.state!=='queued')continue;
      if(!existsSync(join(this.#root,'private/qq-tools/jobs',link.jobId,'request.json')))this.#runtime.start(link.request,this.#signal,this.complete,link.jobId);
      saveJson(path,{...link,state:'running'});return;
    }
  }
}
