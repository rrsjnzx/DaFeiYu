import {replySticker} from './expression.ts';
import {feelingFields,replyFeeling} from './affect.ts';
import {imageIds} from './image-input.ts';
import type {Perspective} from './character-perspective.ts';
import {generateCharacter,type LocalLogin} from './character-turn.ts';
import {answerWorkReceipt,recordWorkReceipt,immediateWorkReceipt} from './work-receipt.ts';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {messagesFor,validateReply,type Feeling,type ChatLine,type generateStructured} from './model.ts';
import {PERSONA_VERSION,PERSONA_SHA} from './persona.ts';
import {ModelBudget,readJson,saveJson} from './state.ts';
import {reliableModel} from './reliable-model.ts';
import {identityBindings,assertIdentityText,IDENTITY_RULES} from './identity.ts';
import {LocalMemory,type PreparedMemory} from './local-memory.ts';
import {DshWork,type WorkOptions,type WorkTool} from '../work/dsh-work.ts';
import type {WorkConnection} from '../work/work-client.ts';
import type {ArchiveRef,DesktopTouch,PersonaMemory} from './memory-store.ts';
import {workCharacter} from './work-character.ts';

type Turn={id:string;input:string;touch?:DesktopTouch;images?:string[];at:string;state:'generating'|'completed'|'limited'|'failed'|'cancelled'|'interrupted';cancelRequestedAt?:string;finishedAt?:string;output?:Feeling&{reply:string;stickerId?:string;localLogin?:LocalLogin;perspective?:Perspective|null;images?:{id:string;label:string}[]};prepared?:PreparedMemory;workAction?:{tool:WorkTool;receipt:unknown};error?:string;metrics?:Record<string,number>};
type Trial={id:string;feeling:Feeling;turns:Turn[];noticeIds?:string[]};
export class EmotionTrial {
  #folder:string;#key:string;#state:Trial;#controller?:AbortController;#generate?:typeof generateStructured;
  #revision=0;#provisional?:Feeling;#listeners=new Set<(snapshot:ReturnType<EmotionTrial['snapshot']>)=>void>();
  readonly budget:ModelBudget;
  readonly memory?:LocalMemory;
  readonly work?:WorkConnection;
  #closed=false;
  constructor(folder:string,key:string,generate?:typeof generateStructured,options:{memoryFolder?:string;work?:WorkOptions;workConnection?:WorkConnection;store?:PersonaMemory;dshSide?:boolean}={}){
    this.#folder=folder;this.#key=key;this.#generate=generate;this.budget=new ModelBudget(join(folder,'usage.json'));
    const active=readJson<{id:string}|null>(join(folder,'active.json'),null);
    this.#state=active?readJson<Trial>(join(folder,active.id+'.json'),null as any):null as any;
    if(!this.#state)this.#state={id:(options.dshSide?'dsh-side-':'')+randomUUID(),feeling:{emotion:'relaxed'},turns:[]};
    if(options.memoryFolder)this.memory=new LocalMemory(options.memoryFolder,key,this.budget,()=>this.#publish(),()=>this.#state.id,generate,options.store);
    if(options.work||options.workConnection){if(!this.memory)throw Error('work_requires_memory');this.work=options.workConnection??new DshWork({stationMemory:this.memory.store,...options.work!,character:options.work?.character??(goal=>workCharacter(this.memory!.store,goal))},key,this.budget,()=>this.#publish(),generate);this.work.onChanged?.(()=>this.#publish());this.memory.work=this.work;
      for(const [id,ref] of Object.entries(this.work.references()))this.memory.store.externalizeWorkInput(id,ref.id,ref.label,ref.engine);
    }
    for(const t of this.#state.turns){
      if(t.workAction&&this.memory)recordWorkReceipt(this.memory.store,t.id,t.workAction.tool,t.workAction.receipt);
      if(t.prepared&&t.output&&this.memory){this.memory.commit(t.id,t.output,t.prepared,t.finishedAt!);t.state='completed';delete t.prepared;delete t.error;}
      else if(t.state==='generating'){t.state='interrupted';t.error='window_closed_before_completion';}
      if(['limited','failed','interrupted','cancelled'].includes(t.state))this.#deliveryFailure(t);
    }
    if(this.memory)this.#state.feeling=this.memory.store.status().feeling;
    this.#save();
  }
  #save(){saveJson(join(this.#folder,this.#state.id+'.json'),this.#state);saveJson(join(this.#folder,'active.json'),{id:this.#state.id});}
  #deliveryFailure(t:Turn){if(this.memory?.store.event('activity-delivery-'+t.id))return;this.memory?.store.recordActivity('activity-delivery-'+t.id,JSON.stringify({channel:'local',inputId:t.id,delivery:t.state,error:t.error??null,...(t.state==='limited'?{processing:'not_completed',faultNotice:t.output?.reply}:{replyDelivered:false})}),t.finishedAt??t.at);}
  #workNotices(){
    const received=new Set(this.#state.noticeIds??[]);
    return this.work?.notices('').filter(n=>{
      const bound=n.kind==='work'&&n.conversation!=='local'||n.conversation.startsWith('dsh-side-')||this.#state.id.startsWith('dsh-side-')||
        n.id.startsWith('house-return-')&&n.conversation!=='local';
      if(bound&&n.conversation!==this.#state.id)return false;
      if(received.has(n.id))return true;
      if(n.observedAt)return n.conversation===this.#state.id;
      return n.kind!=='initiative'||this.memory?.store.initiativeStatus(n)==='ready';
    })??[];
  }
  roomDraft(session:string, draft?:{text:string;images:string[];sending?:string}){
    if(session!==this.#state.id)throw Error('chat_history_cursor_expired');
    const file=join(this.#folder,session+'.room-draft.json');
    if(draft){
      if(typeof draft.text!=='string'||draft.text.length>4000||
        (draft.sending!==undefined&&!/^[a-f0-9-]{36}$/.test(draft.sending)))throw Error('trial_input_invalid');
      saveJson(file,{text:draft.text,images:imageIds(draft.images),sending:draft.sending});
    }
    const current=readJson<typeof draft>(file,undefined);
    if(current?.sending&&this.#state.turns.some(t=>t.id===current.sending))return null;
    return current??null;
  }
  attachmentInTurn(turnId:string,imageId:string){
    return !!this.#state.turns.find(t=>t.id===turnId)?.output?.images?.some(img=>img.id===imageId)||
      !!this.#workNotices().find(n=>n.id===turnId)?.output.images?.some(img=>img.id===imageId);
  }
  earlierTurns(session:string,before:string,limit?:number){
    const index=this.#state.id===session?this.#state.turns.findIndex(t=>t.id===before):-1;
    if(index<0)throw Error('chat_history_cursor_expired');
    return this.#state.turns.slice(limit?Math.max(0,index-limit):0,index).map(({id,at,input,touch,images,state,error,output})=>({
      id,at,input,touch,images,state,error,output:output&&(state==='completed'||state==='limited')?{reply:output.reply,images:output.images,stickerId:output.stickerId}:undefined
    }));
  }
  snapshot(){return structuredClone({...this.#state,turnCount:this.#state.turns.length,feeling:this.memory?.store.status().feeling??this.#state.feeling,revision:this.#revision,provisional:this.#provisional,turns:this.#state.turns.slice(-80).map(({prepared,workAction,...t})=>({...t,output:t.state==='completed'||t.state==='limited'?t.output:undefined})),notices:[...(this.memory?.notices(this.#state.id)??[]),...this.#workNotices()],memory:this.memory?.view(),work:this.work?.view(),busy:!!this.#controller,usage:this.budget.summary(),personaVersion:PERSONA_VERSION,personaSha:PERSONA_SHA});}
  subscribe(listener:(snapshot:ReturnType<EmotionTrial['snapshot']>)=>void){this.#listeners.add(listener);return ()=>{this.#listeners.delete(listener);};}
  #publish(){this.#revision++;for(const listener of this.#listeners){try{listener(this.snapshot());}catch{/* A detached window must not abort or retry a model request. */}}}
  newConversation(){if(this.#controller)throw Error('trial_busy');if(this.#state.turns.some(t=>t.prepared))throw Error('trial_recovery_pending');this.memory?.startTopic();this.#state={id:randomUUID(),feeling:this.memory?.store.status().feeling??{emotion:'relaxed'},turns:[]};this.#save();this.#publish();return this.snapshot();}
  async tick(now=Date.now()){await Promise.all([this.memory?.tick(now,!this.#controller&&!this.#closed),!this.#closed&&this.work?.tick(this.memory?.store.status().feeling??this.#state.feeling)]);}
  async workSetting(enabled:boolean){await this.work?.setting(enabled);return this.snapshot();}
  async refreshUsage(){await this.work?.act({name:'usage.status'},randomUUID(),'查看额度与用量',this.#state.id);return this.snapshot();}
  async runtimeSetting(maxSeconds:number|null){await this.work?.act({name:'work.runtime',maxSeconds},randomUUID(),'主人在小设置选择允许运行时长',this.#state.id);return this.snapshot();}
  async agencySetting(enabled:boolean){if(typeof enabled!=='boolean')throw Error('agency_setting_invalid');await this.work?.act({name:'life.setting',enabled},randomUUID(),'主人在小设置切换主动跟进',this.#state.id);return this.snapshot();}
  async cancelWork(id:string){await this.work?.cancel(id);return this.snapshot();}
  setting(patch:unknown){this.memory?.setting(patch);return this.snapshot();}
  retryLearning(){this.memory?.learning.retryFailed();this.#publish();return this.snapshot();}
  observe(ids:unknown){this.memory?.observe(ids);if(Array.isArray(ids)){
    const received=this.#workNotices().filter(n=>ids.includes(n.id)&&!n.observedAt);
    // Persist only receipt references in this conversation before acknowledging.
    // Full background reports stay in their original store; acknowledgement must
    // not make a channel-wide reminder disappear from the receiving window.
    if(received.length){this.#state.noticeIds=[...new Set([...(this.#state.noticeIds??[]),...received.map(n=>n.id)])];this.#save();}
    for(const n of received){
      // The ledger ID preserves the link for a later question. Full
      // reports and tool logs continue to belong to the work service.
      this.memory?.store.record(n.id,'assistant',n.output.reply,n.at,replyFeeling(n.output),undefined,'local',n.output.images?.map(image=>image.id));
    }
    if(received.length)this.work?.observe(received.map(n=>n.id));
  }}
  async close(){this.#closed=true;this.cancel();this.memory?.interrupt();await this.work?.close();while(this.#controller)await new Promise(r=>setTimeout(r,10));await this.memory?.close();}
  cancel(){if(this.#controller&&!this.#controller.signal.aborted){const turn=this.#state.turns.at(-1);if(turn?.state==='generating')turn.cancelRequestedAt=new Date().toISOString();this.#controller.abort();}}
  get conversationId(){return this.#state.id;}
  get busy(){return !!this.#controller;}
  touch(id:string,touch:DesktopTouch){
    const surface={live2d:'桌面小人',kaomoji:'对话框里的颜文字',both:'桌面小人和对话框里的颜文字'}[touch.surface];
    const action={rub:'抚摸了',tap:'轻点了',hold:'按住了',mixed:'触碰了'}[touch.kind??'rub'];
    const text='主人'+action+surface+(touch.strokes>1?'，共'+touch.strokes+'下':'')+'。';
    return this.send(id,text,undefined,[],touch);
  }
  async send(id:string,text:string,onState:(f:Feeling)=>void=()=>{},images:string[]=[],touch?:DesktopTouch,archiveRef?:ArchiveRef){
    if(this.#closed)throw Error('trial_closed');
    if(this.#state.turns.some(t=>t.prepared))throw Error('trial_recovery_pending');
    if(!/^[a-f0-9-]{36}$/.test(id)||typeof text!=='string'||!text.trim()||text.length>4000)throw Error('trial_input_invalid');
    if(this.#state.turns.some(t=>t.id===id))return this.snapshot();
    if(this.#controller)throw Error('trial_busy');
    imageIds(images);
    const controller=new AbortController();this.#controller=controller;
    this.memory?.interrupt();
    const prior=this.#state.turns.filter(t=>t.state==='completed'),lastAt=this.#state.turns.at(-1)?.at??null,at=new Date().toISOString();
    const turn:Turn={id,input:text.trim(),at,state:'generating',...(touch?{touch}:{}),...(images.length?{images}:{})};this.#state.turns.push(turn);this.#save();this.#publish();
    const started=Date.now(),callsBefore=this.budget.summary().calls;
    try{
      if(this.memory)await this.memory.idle();if(this.work?.refresh)await this.work.refresh().catch(()=>{});controller.signal.throwIfAborted();
      const local=this.memory?.prepare(id,turn.input,at,turn.images,touch,archiveRef);
      const identity=local?.snapshot.identity??identityBindings([...prior.map(t=>({id:t.id,kind:'owner' as const,text:t.input})),{id,kind:'owner',text}]);
      let messages=local?.messages;
      if(!messages){
        const history:ChatLine[]=prior.slice(-20).flatMap(t=>[{role:'user' as const,content:t.input,at:t.at},{role:'assistant' as const,content:t.output!.reply,feeling:t.output!,at:t.at}]);
        history.push({role:'user',content:turn.input,at});
        messages=messagesFor(history,this.#state.feeling,lastAt,new Date(at),undefined,'local');
        messages[0]!.content+='\n'+IDENTITY_RULES+'\nparticipants='+JSON.stringify(identity)+'\n此隔离试聊不连接QQ、记忆、提醒或应用，不声称已执行这些操作。按情境自然表达感受。';
      }
      const generation={folder:join(this.#folder,'model'),key:this.#key,budget:this.budget,signal:controller.signal,maxTokens:900,generate:this.#generate,
        onState:(f:Feeling)=>{if(!controller.signal.aborted){this.#provisional=f;this.#publish();onState(f);}},validate:(v:unknown)=>{if(local)return local.validate(v);const out=validateReply(v,400,true);assertIdentityText(out.reply,identity,text);return {...out,tool:null as WorkTool|null,memory:[],learning:null,methodUse:[] as string[]};}};
      const generated=local?await generateCharacter({id:'trial-'+id,text:turn.input,prepared:local,...generation}):null;
      let result=generated?.result??await reliableModel({...generation,id:'trial-'+id,messages});
      const {methodReviews=0,methodCorrections=0,methodFallback=0,temporalReviews=0}=generated??{};
      messages=generated?.messages??messages;
      controller.signal.throwIfAborted();
      const tool=result.output.tool;let images:{id:string;label:string}[]|undefined;
      if(tool&&(this.work||tool.name==='memory.recall'&&this.memory)){
        // The same completed decision enters work; the worker must not capture
        // the previous turn's mood before the local reply has been persisted.
        if(local)this.memory!.core.commitState(result.output,local.snapshot,new Date().toISOString());
        const receipt=tool.name==='memory.recall'?await this.memory!.store.recallForTurn(tool.query,id,turn.input,controller.signal):await this.work!.act(tool,id,turn.input,this.#state.id,false,tool.name==='space.note'||tool.name==='usage.status'?controller.signal:undefined);
        turn.workAction={tool,receipt};this.#save();recordWorkReceipt(this.memory!.store,id,tool,receipt);
        if(tool.name==='space.show_image')images=(receipt as {images:{id:string;label:string}[]}).images;
        if(immediateWorkReceipt(tool,turn.input)){
          const after=await answerWorkReceipt({...generation,id:'trial-'+id+'-work-receipt',folder:join(this.work?.folder??this.#folder,'responses'),messages,proposal:result.output,receipt,identity,input:turn.input,reinforce:local?.reinforce});
          result=after;
        }
      }
      controller.signal.throwIfAborted();const stickerId=replySticker(result.output);turn.output={...feelingFields(result.output),reply:result.output.reply,...(stickerId?{stickerId}:{}),...(result.output.localLogin?{localLogin:result.output.localLogin}:{}),...(result.output.perspective?{perspective:result.output.perspective}:{}),...(images?{images}: {})};
      turn.metrics={stateMs:result.stateMs,firstContentMs:result.firstContentMs,modelMs:result.modelMs,elapsedMs:Date.now()-started,attempts:result.attempts,modelCalls:(generated?.modelCalls??0)+this.budget.summary().calls-callsBefore,methodReviews,methodCorrections,methodFallback,temporalReviews};
      const issue=generated?.result.output.processingIssue;
      if(issue){
        turn.state='limited';turn.error=issue;turn.finishedAt=new Date().toISOString();this.#deliveryFailure(turn);
      }else if(local){
        turn.prepared={snapshot:local.snapshot,ops:result.output.memory,learning:result.output.learning,work:this.work?.references()[id]};turn.finishedAt=new Date().toISOString();this.#save();
        this.memory!.commit(id,turn.output,turn.prepared,turn.finishedAt);delete turn.prepared;
      }
      if(!issue)turn.state='completed';
      this.#state.feeling=feelingFields(result.output);
    }catch(e){turn.state=controller.signal.aborted?'cancelled':'failed';if(!turn.prepared)delete turn.output;turn.error=e instanceof Error&&/^[a-z_0-9]+$/.test(e.message)?e.message:'trial_generation_failed';turn.finishedAt=new Date().toISOString();this.#deliveryFailure(turn);}
    finally{const ref=this.work?.references()[id];if(ref)this.memory?.store.externalizeWorkInput(id,ref.id,ref.label,ref.engine);turn.finishedAt=new Date().toISOString();if(turn.cancelRequestedAt)turn.metrics={...turn.metrics,elapsedMs:Date.now()-started,cancelMs:Date.now()-Date.parse(turn.cancelRequestedAt)};this.#controller=undefined;this.#provisional=undefined;this.#save();this.#publish();}
    return this.snapshot();
  }
}
