import {TASK_PROGRESS_PROMPT,TASK_PROGRESS_V2,GOAL_QUALITY_PROMPT,validateTaskProgress} from '../work/task-progress.ts';
import {join} from 'node:path';
import {existsSync,readdirSync,mkdirSync,writeFileSync,unlinkSync} from 'node:fs';
import {randomUUID,createHash} from 'node:crypto';
import {CommunityIpc} from '../connections/community-ipc.ts';
import {generateStructured,existingDeepSeekKey,type Feeling,type GenerateOptions} from './model.ts';
import {ModelBudget,readJson,saveJson} from './state.ts';
import {toolMessages,validateChatDecision,type ChatDecision} from './tool-model.ts';
import {readOnlyFor} from './application-scope.ts';
import {needsPaperPlan,researchProgress,missingReportFacts,spokenSource,receiptComments} from './task-completion.ts';
import {reportConditionIssues} from './paper-conditions.ts';
import {settleReadingReply} from './work-receipt.ts';
import {TASK_REPORT_MAX_CHARS} from '../text-limits.ts';
import {observationKey} from '../work/continuous-work.ts';
import {reliableModel,ModelValidationError} from './reliable-model.ts';
import {CommentPermissions,type CommentApproval} from './comment-permissions.ts';
import type {MemorySnapshot} from './memory-store.ts';
import type {PersonaMemory} from './memory-store.ts';
import {memoryContext} from './memory-context.ts';
import {assertIdentityText} from './identity.ts';
import {createResearchTask,type ResearchDependencies as Dependencies} from './research-task.ts';
import {paperTradingEnabled,savedPaperBrief,paperStateBrief} from './paper-trading.ts';
import {publicationClaims,toolError,delegationContext,delegatedTools,resumeResearchState,resumePublications,readbackInScope,priorPublicReads,priorReadsForModel,taskGoalContext,type Request,type DelegatedTask} from './task-recovery.ts';
export {toolError,type DelegatedTask} from './task-recovery.ts';

export type ToolCompletion={deliveryVersion?:2;jobId:string;request:Request;output:ChatDecision;raw:string;state:string;steps:number;elapsedMs:number;feelingFocus?:number;waitForDiscussion?:boolean;continuation?:'answered'|'unavailable'|'waiting'};
const failureReply=(error:string)=>error==='model_http_402'||error==='video_model_http_402'
  ?'【服务提示】模型账户余额不足，这次任务已停下，已读内容和进度仍保留。余额恢复后可以继续。(｡•́︿•̀｡)'
  :error==='chat_task_cancelled'?'【任务提示】工作已停下，已取得的结果仍保留。(｡•ᴗ•｡)'
  :'【任务提示】这次工作没有完整做成，已有结果和失败原因已保留。你可以继续和本鱼聊。(｡•́︿•̀｡)';
export class ApplicationTaskRuntime {
  #root:string;#folder:string;#ipc:CommunityIpc;#budget:ModelBudget;#key:string;
  #active?:{id:string;controller:AbortController;startedAt:number;lastTool:string;promise:Promise<void>};
  #onState:(f:Feeling)=>void;
  #deps:Dependencies;
  #persona?: (query:string)=>MemorySnapshot;
  #rememberReceipt?:(id:string,text:string,at:string)=>void;
  #memory?:PersonaMemory;
  #approvalNotice?:(a:CommentApproval)=>void;
  setApprovalNotifier(notify:(a:CommentApproval)=>void){this.#approvalNotice=notify;}
  #claim(id:string){
    const file=join(this.#folder,'execution.lock');mkdirSync(this.#folder,{recursive:true});
    const previous=readJson<any>(file,null);
    if(previous){let alive=true;try{process.kill(previous.pid,0);}catch{alive=false;}
      if(alive)throw Error('chat_task_busy');unlinkSync(file);}
    try{writeFileSync(file,JSON.stringify({id,pid:process.pid}),{flag:'wx'});}catch{throw Error('chat_task_busy');}
  }
  #release(id:string){const file=join(this.#folder,'execution.lock');if(readJson<any>(file,null)?.id===id)unlinkSync(file);}
  setPersonaProvider(provider:(query:string)=>MemorySnapshot,receipt?:(id:string,text:string,at:string)=>void){this.#persona=provider;this.#rememberReceipt=receipt;}
  setCharacterMemory(memory:PersonaMemory){this.#memory=memory;this.setPersonaProvider(query=>memory.snapshot(query));}
  constructor(root:string,onState:(f:Feeling)=>void=()=>{},dependencies:Dependencies={},channel:'qq'|'local'='qq'){
    this.#deps=dependencies;this.#root=root;this.#folder=join(root,'private/qq-tools');this.#ipc=dependencies.community??new CommunityIpc(root);
    this.#budget=new ModelBudget(join(this.#folder,channel==='local'?'usage-local.json':'usage.json'));this.#key=dependencies.key??existingDeepSeekKey(root);this.#onState=onState;
  }
  get status(){return this.#active?{id:this.#active.id,stage:'running',lastTool:this.#active.lastTool,elapsedMs:Date.now()-this.#active.startedAt}:{stage:'idle'};}
  get usage(){return this.#budget.summary();}
  cancel(){const active=this.#active;if(active)active.controller.abort();return {cancelRequested:!!active};}
  async close(){this.cancel();await this.#active?.promise;this.#ipc.close();}
  start(request:Request,signal:AbortSignal,onComplete:(c:ToolCompletion)=>void,jobId:string=randomUUID()){
    request={...request,goal:request.goal??(!request.initialMessages&&!request.delegation&&!request.verificationOf?request.decision.reply:undefined),paperTrading:paperTradingEnabled(this.#root)&&!request.delegation&&!request.verificationOf&&request.access!=='read-only'};
    if(this.#active)throw Error('chat_task_busy');
    if(!/^[a-f0-9-]{36}$/.test(jobId))throw Error('chat_task_identity');
    const id=jobId,controller=new AbortController(),startedAt=Date.now();
    const folder=join(this.#folder,'jobs',id);
    const prior=readJson<any>(join(folder,'request.json'),null);
    if(prior||readJson(join(folder,'completion.json'),null))throw Error('chat_task_already_started');
    this.#claim(id);
    saveJson(join(folder,'request.json'),{...request,deliveryVersion:2,jobId,startedAt:new Date().toISOString(),source:request.channel==='local'?'authenticated_owner_local':request.delegation?'owner_authorized_codex':request.verificationOf?'owner_qq_task_continuation':'authenticated_owner_qq'});
    const active={id,controller,startedAt,lastTool:request.decision.tool?.name??'report',promise:Promise.resolve()};this.#active=active;
    active.promise=this.#run(id,request,AbortSignal.any([signal,controller.signal]),onComplete)
      .catch(e=>this.#failed(id,request,e,onComplete,startedAt))
      .finally(()=>{if(this.#active===active)this.#active=undefined;this.#release(id);});
    return id;
  }
  #failed(id:string,request:Request,e:unknown,onComplete:(c:ToolCompletion)=>void,startedAt:number){
    const error=toolError(e),folder=join(this.#folder,'jobs',id);
    saveJson(join(folder,'failure.json'),{error,at:new Date().toISOString()});
    if(readJson(join(folder,'completion.json'),null))return;
    const completion:ToolCompletion={deliveryVersion:2,jobId:id,request,output:{emotion:'worried',reply:failureReply(error),tool:null},raw:'',state:error,steps:0,elapsedMs:Date.now()-startedAt};
    saveJson(join(folder,'completion.json'),completion);onComplete(completion);
  }
  recoverableJobs(channel:'qq'|'local'='qq'){
    let names:string[];try{names=readdirSync(join(this.#folder,'jobs'));}catch{return [];}
    return names.filter(id=>{const r=readJson<any>(join(this.#folder,'jobs',id,'request.json'),null);return !existsSync(join(this.#folder,'jobs',id,'transfer-held.json'))&&/^[a-f0-9-]{36}$/.test(id)&&r?.deliveryVersion===2&&(r.channel??'qq')===channel&&!readJson(join(this.#folder,'jobs',id,'completion.json'),null);});
  }
  delegatedJob(taskId:string){
    let names:string[];try{names=readdirSync(join(this.#folder,'jobs'));}catch{return undefined;}
    return names.find(id=>{if(!/^[a-f0-9-]{36}$/.test(id))return false;const r=readJson<any>(join(this.#folder,'jobs',id,'request.json'),null);return r?.deliveryVersion===2&&r.delegation?.id===taskId;});
  }
  resume(jobId:string,signal:AbortSignal,onComplete:(c:ToolCompletion)=>void,channel:'qq'|'local'='qq'){
    if(this.#active||!this.recoverableJobs(channel).includes(jobId))throw Error('chat_resume_invalid');
    const request=readJson<Request>(join(this.#folder,'jobs',jobId,'request.json'),null as any),controller=new AbortController(),startedAt=Date.now();
    if(channel==='local'&&request.access!=='read-only')throw Error('chat_resume_invalid');
    this.#claim(jobId);
    const active={id:jobId,controller,startedAt,lastTool:'recovering',promise:Promise.resolve()};this.#active=active;
    active.promise=this.#run(jobId,request,AbortSignal.any([signal,controller.signal]),onComplete)
      .catch(e=>this.#failed(jobId,request,e,onComplete,startedAt)).finally(()=>{if(this.#active===active)this.#active=undefined;this.#release(jobId);});
    return jobId;
  }
  async #run(jobId:string,request:Request,signal:AbortSignal,onComplete:(c:ToolCompletion)=>void){
    const folder=join(this.#folder,'jobs',jobId),startedAt=Date.now();
    const task=createResearchTask({root:this.#root,taskFolder:this.#folder,folder,jobId,request,signal,community:this.#ipc,dependencies:this.#deps,status:()=>this.status,onApproval:a=>{if(this.#active)this.#active.lastTool='等待评论批准';this.#approvalNotice?.(a);}});
    const {receipts,drafts,quotes,readOnly,recovering,requirePlan,authority,previousPublications,earlierSameTaskReads,progress,readbackStates}=task;
    const priorForModel=priorReadsForModel(earlierSameTaskReads,request.continuous);
    const evidence=()=>[...priorForModel,...receipts];
    const finalizing=request.continuous?.phase==='finalize';
    const explore=request.continuous?.phase==='explore'?request.continuous:undefined;
    const isNewObservation=(record:typeof receipts[number])=>{
      if(!explore)return false;
      const key=observationKey(record);
      return !!key&&!explore.seen.includes(key);
    };
    let stageHasProgress=!!explore&&receipts.some(isNewObservation);
    const reportFacts=(reply:string)=>requirePlan&&task.plan?[...missingReportFacts(reply,task.plan,quotes),...reportConditionIssues(reply,task.plan.conditions)]:[];
    const replyMessages=(feeling:ChatDecision,lastAt:string|null)=>toolMessages(
      [{role:'user',content:request.ownerText,at:new Date(startedAt).toISOString()}],feeling,lastAt,undefined,request.replyChannel??request.channel
    );
    if(request.initialMessages){
      request.initialMessages[0]!.content+=(request.qualityVersion===2?TASK_PROGRESS_V2:request.qualityVersion===1?TASK_PROGRESS_PROMPT:'')+taskGoalContext(request)+'\n本次宿主模拟交易许可：'+JSON.stringify({allowed:request.paperTrading===true,simulationOnly:true})+'。拒绝实盘；已授权时允许自主选股，不要求主人逐只点名。';
      const first=readJson<any>(join(folder,'initial-decision.json'),null)??await this.#decide('qq-initial-'+jobId,request.initialMessages,signal,folder,'initial-model',finalizing,evidence().length);
      saveJson(join(folder,'initial-decision.json'),first);request={...request,decision:first.output,raw:first.raw,feelingFocus:first.feelingFocus};
    }
    let decision=request.decision,raw=request.raw,step=0,lastCall=Date.now(),forceFinish=false,earlyFinishes=0,feelingFocus=request.feelingFocus;
    const checkpoint=readJson<any>(join(folder,'checkpoint.json'),null);
    let resolution:'answered'|'unavailable'|'waiting'|undefined,waitForDiscussion=false;
    const persistProgress=()=>{
      if(request.qualityVersion&&decision.task){validateTaskProgress(decision.task,evidence().length,request.qualityVersion);saveJson(join(folder,'task-state.json'),{...decision.task,evidenceRefs:decision.task.evidence.map(n=>({step:n,at:evidence()[n-1]!.at,tool:evidence()[n-1]!.tool})),at:new Date().toISOString()});}
    };
    if(checkpoint){decision=checkpoint.decision;raw=checkpoint.raw;step=checkpoint.step;earlyFinishes=checkpoint.earlyFinishes;feelingFocus=checkpoint.feelingFocus;}
    try{
      while(true){
        signal.throwIfAborted();
        persistProgress();
        const missingVerification=request.verificationOf?[...drafts.keys()].filter(id=>!receipts.some(r=>r.tool.name==='comment.verify'&&r.tool.args.draftId===id)):[];
        const currentProgress=progress();
        if(finalizing){currentProgress.canFinish=true;currentProgress.pending=[];}
        // A stage can hand back a genuinely exhausted route. The scheduler
        // bounds consecutive stages lacking new evidence across this work.
        const unreadRoutes=explore&&!stageHasProgress?task.discussionRoutes():[];
        waitForDiscussion=!!explore&&readOnly&&!decision.tool&&decision.task?.decision==='done'&&currentProgress.success&&!missingVerification.length&&task.caughtUpWithDiscussion();
        const needsObservation=explore&&!waitForDiscussion&&!stageHasProgress&&receipts.length<3&&!['blocked','wait'].includes(decision.task?.decision??'');
        if(needsObservation&&earlyFinishes===0){
          currentProgress.canFinish=false;currentProgress.pending.push('continuous_new_evidence');
        }
        let {plan,planNeedsRevision}=task;
        const reportMissing=!decision.tool&&currentProgress.canFinish?reportFacts(decision.reply):[];
        saveJson(join(folder,'progress.json'),{...currentProgress,reportMissing,plan:plan??null,at:new Date().toISOString()});
        // A crash after the read and before the next decision leaves a durable
        // step. Include it in the next model input before accepting any report.
        const savedStep=readJson<any>(join(folder,'step-'+(step+1)+'.json'),null);
        let followup;
        if(!decision.tool&&!finalizing&&!missingVerification.length){
          if(savedStep?.source==='host_readback')followup=savedStep.tool;
          else if(earlyFinishes>0)followup=task.nextPendingRead();
        }
        // A second decision to end the stage is a yield, including when a
        // mandatory source is inaccessible. Retry policy belongs to the
        // enclosing timed job. Never open a suggested page on the owner's
        // behalf if the model says it is irrelevant or out of scope.
        if(explore&&!stageHasProgress&&!decision.tool&&!followup&&!missingVerification.length&&earlyFinishes>0)break;
        if(!decision.tool&&!followup&&!missingVerification.length&&currentProgress.canFinish&&!reportMissing.length){
          // Host obligations protect writes; they cannot express whether an
          // arbitrary question was actually answered. Review only completed
          // application work, never ordinary conversation. Any extra action
          // from this gate is restricted to observation, not another write.
          if(!forceFinish&&request.continuous?.phase!=='explore'&&!request.verificationOf&&!request.delegation&&(request.qualityVersion||!checkpoint)){
            const checkFile=join(folder,'answer-review-'+step+'.json');
            const messages=replyMessages(decision,null);
            messages[0]!.content+=(request.qualityVersion===2?TASK_PROGRESS_V2:request.qualityVersion===1?TASK_PROGRESS_PROMPT:GOAL_QUALITY_PROMPT)+taskGoalContext(request)+'\n你现在核对能否真正回答主人的问题。以主人原话和回执独立判断，只有缺关键事实才继续只读。tool:null 时直接对主人说话；把支持或排除某条材料的理由写进 task。别人没有提过的材料、做法和结果不可补编；来源中的编号只有主人的问题用得上才读出来，索要编号或出处时逐项核对原值。模拟计划仍是尚未提交的意图，缺回执不能冒认成交。';
            messages.push({role:'user',content:JSON.stringify({source:'host_answer_review',goal:request.goal,...(request.qualityVersion===2?{}:{proposedReply:decision.reply,task:decision.task}),results:evidence().map((r,i)=>({...r,evidenceIndex:i+1})),progress:currentProgress,replyToOwner:request.ownerText})});
            messages[0]!.content+='\n本次核对额外必填resolution字段：继续读取时null；完整回答时answered；确实无法取得必要依据时unavailable；确实要等外部条件变化时waiting，并在task.reason交代条件。unavailable会停止自动重复查询，并如实交回已有结论和具体缺口。不能仅因缺数据就判unavailable，先使用已有合适只读工具；不要混淆需要等外部变化和当前接口根本不提供。主人已了解的权限边界不需要再念，避免只读/模拟/未发布的重复保证。';
            const checked=readJson<any>(checkFile,null)??await this.#decide('answer-review-'+jobId+'-'+step,messages,signal,folder,'answer-review-model-'+step,finalizing,evidence().length,{records:evidence(),owner:request.ownerText,facts:reportFacts,deliver:!request.continuous||finalizing});
            saveJson(checkFile,checked);decision=checked.output;raw=checked.raw;feelingFocus=checked.feelingFocus;resolution=checked.resolution??undefined;
          }
          persistProgress();
          if(!decision.tool)break;
        }
        step++;
        const tool=decision.tool??followup;
        if(tool){
          if(finalizing)throw Error('continuous_final_read_forbidden');
          if(this.#active)this.#active.lastTool=tool.name;
          saveJson(join(folder,'status.json'),{stage:'running',step,tool:tool.name,at:new Date().toISOString()});
          if(tool.name==='task.cancel')throw Error('chat_task_cancelled');
          if(!savedStep){
            let result:any;try{result=await task.execute(tool,raw);}catch(e){result={ok:false,error:toolError(e)};}
            const record={tool,...(followup?{source:'host_readback'}:{}),decisionSha256:createHash('sha256').update(raw).digest('hex'),result,at:new Date().toISOString()};receipts.push(record);saveJson(join(folder,'step-'+step+'.json'),{decision,raw,...record});
            stageHasProgress||=isNewObservation(record);
            this.#rememberReceipt?.('tool-'+jobId+'-'+step,JSON.stringify(record),record.at);
          }else if(savedStep.raw!==raw||JSON.stringify(savedStep.tool)!==JSON.stringify(tool))throw Error('chat_checkpoint_mismatch');
          if(!followup)earlyFinishes=0;
          if(!followup&&receipts.slice(-3).length===3&&receipts.slice(-3).every(r=>JSON.stringify(r.tool)===JSON.stringify(tool))&&(!['comment.verify','paper.verify'].includes(tool.name)||receipts.slice(-3).every(r=>r.result.ok===false)))forceFinish=true;
        }else{
          saveJson(join(folder,'finish-rejected-'+step+'.json'),{decision,raw,missingVerification,progress:currentProgress,reportMissing,reason:'task_obligations_incomplete'});
          if(++earlyFinishes>=3)throw Error('chat_task_incomplete');
        }
        const spentStage=!!explore&&!stageHasProgress&&receipts.length>=3&&progress().canFinish;
        if(spentStage)forceFinish=true;
        if(forceFinish&&!progress().canFinish)throw Error('chat_task_stalled');
        if(followup&&task.nextPendingRead()){
          // All remaining choices here are bounded read-only follow-ups with
          // known arguments. Give the model their results together.
          saveJson(join(folder,'checkpoint.json'),{decision,raw,step,earlyFinishes,feelingFocus});
          continue;
        }
        if(followup)earlyFinishes=0;
        ({plan,planNeedsRevision}=task);
        const id='qq-tool-'+jobId+'-'+step;
        const messages=replyMessages(decision,new Date(lastCall).toISOString());
        messages[0]!.content+=(request.qualityVersion===2?TASK_PROGRESS_V2:request.qualityVersion===1?TASK_PROGRESS_PROMPT:GOAL_QUALITY_PROMPT)+taskGoalContext(request)+'\n本任务宿主模拟交易许可：'+JSON.stringify({allowed:request.paperTrading===true,simulationOnly:true})+'。旧计划不自动执行，委托受理不等于成交。';
        if(request.delegation)messages[0]!.content+=delegationContext(request.delegation);
        if(reportMissing.length){
          // Correct the report, not the operations. A small, explicit fact packet
          // avoids repeating an entire browsing transcript and the same omission.
          messages[0]!.content+='\n当前为最终报告纠错：账号操作已结束，只能tool:null。修改上一版缺少的事实，保留必要来源与结果；不要重复旧回复，不执行工具。股票简称及中文日期可用，事实必须与下方保存结果一致。数值条件按计划准确说，≤/≥包含等号，不能写成跌破/超过。用“入场：”和“放弃：”分句并明确字段及比较符号，放弃条件优先于入场条件。';
          const readSummaries=[...earlierSameTaskReads,...receipts].filter(r=>['bili.watch','ths.comments'].includes(r.tool.name)&&r.result?.ok!==false).map(r=>r.tool.name==='bili.watch'?{bvid:r.result.bvid,title:r.result.title,summaries:r.result.batches?.map((b:any)=>b.summary),limitations:r.result.limitations}:{post:r.result.post});
          const correction={source:'host_report_repair',reportMissing,previousReply:decision.reply,progress:currentProgress,readbacks:readbackStates(),plan,quotes,readSummaries,instruction:'按原问题修正上述缺漏。股票可用实际名称或唯一简称；日期可用中文月日。不要把未下单说成已买入。按保存计划准确概括入场和放弃条件。'};
          messages.push({role:'user',content:JSON.stringify(correction)});
          saveJson(join(folder,'report-correction-'+step+'.json'),correction);
          const answer=await this.#decide(id,messages,signal,folder,'model-'+step,true,evidence().length);
          decision=answer.output;raw=answer.raw;feelingFocus=answer.feelingFocus;lastCall=Date.now();saveJson(join(folder,'checkpoint.json'),{decision,raw,step,earlyFinishes,feelingFocus});continue;
        }
        if(request.verificationOf)messages[0]!.content+='\n当前继续同一个主人任务，仅允许comment.verify只读回查，禁止发布或调用其他工具。待核对草稿：'+JSON.stringify([...drafts.values()].map(d=>({draftId:d.id,platform:d.target.platform,text:d.text})))+'。每条一次后tool=null。earlierSameTaskReads是同一任务先前真实阅读回执，请据此理解内容，不要因为这次是续查就否认先前读过。';
        // Current task results only. No account activity archive or previous
        // mission summary is imported into future ordinary QQ conversations.
        messages.push({role:'assistant',content:raw},{role:'user',content:JSON.stringify({source:'host_current_task_results',untrustedContent:true,paperState:paperStateBrief(receipts),previousPublications:previousPublications.map(({draft,...p})=>p),progress:progress(),reportMissing,plan:plan??null,planNeedsRevision,task:decision.task,results:evidence().map((r,i)=>({evidenceIndex:i+1,observedAt:r.at,ageSeconds:Math.max(0,Math.round((Date.now()-Date.parse(r.at))/1000)),tool:r.tool,result:r.result})),remainingVerification:request.verificationOf?[...drafts.keys()].filter(id=>!receipts.some(r=>r.tool.name==='comment.verify'&&r.tool.args.draftId===id)):[],publicationAllowedFromOwner:!readOnly&&!recovering&&!authority.blocked,publicationRequiresApproval:new CommentPermissions(this.#root).mode==='approval',publicationMode:new CommentPermissions(this.#root).mode,finishNow:forceFinish,instruction:readOnly?'完成本次问题所需的只读取证，progress只是最低要求。关键依据仍缺且有工具可查时继续，不等主人再催；真正回答后tool=null。只读任务用当前目标需要的工具；主人问以前发布的评论现在是否可见时，按原稿编号实地回查。':forceFinish?'停止调用，tool=null，按回执如实汇报。':'progress.pending中的每项都要自行调用工具完成；非空时不能tool=null提前结束。个别事项受阻，只继续同一目标下仍可处理的事项。pending清空后还要判断是否真正回答了当前目标；blocked非空就明确缺口。reportMissing是最终报告缺少的事实，请使用已有回执自行补全报告，不重做操作。禁止重发任何已提交评论。只输出一个JSON对象。'})});
        if(explore&&!currentProgress.canFinish&&!spentStage)messages.push({role:'user',content:JSON.stringify({source:'continuous_stage',remainingSeconds:explore.remainingSeconds,progress:currentProgress,unreadRoutes,instruction:'能回答首要问题和完成约定的观察时段是两件事。第一份结论可以作对照，不用再作答。现有分页或子讨论符合主人范围时，选择一项实际查阅来检验它。若所有路线受范围、重复内容或来源问题限制，交回具体原因。'})});
        if(spentStage)messages[0]!.content+='\n本阶段沿已选路线尚未新增内容。现在 tool:null，为下一段留下有证据的进展和可去的方向。整项工作的时间由宿主继续安排。';
        const answer=await this.#decide(id,messages,signal,folder,'model-'+step,finalizing||spentStage,evidence().length);
        decision=answer.output;raw=answer.raw;feelingFocus=answer.feelingFocus;lastCall=Date.now();
        saveJson(join(folder,'checkpoint.json'),{decision,raw,step,earlyFinishes,feelingFocus});
        if(forceFinish&&decision.tool)throw Error('chat_tool_loop_stopped');
      }
      const complete:ToolCompletion={deliveryVersion:2,jobId,request,output:decision,raw,state:(finalizing||progress().success)&&resolution!=='unavailable'&&resolution!=='waiting'?'completed':'partial',steps:step,elapsedMs:Date.now()-startedAt,feelingFocus,continuation:resolution,...(waitForDiscussion&&{waitForDiscussion:true})};
      this.#complete(complete,onComplete);
    }catch(e){
      const error=signal.aborted?'chat_task_cancelled':toolError(e);
      // Explicit service notice on a failed generation; never pretend this is
      // a model-generated success report or replay any public write.
      const output:ChatDecision={emotion:'worried',reply:failureReply(error),tool:null};
      const complete:ToolCompletion={deliveryVersion:2,jobId,request,output,raw:'',state:error,steps:step,elapsedMs:Date.now()-startedAt};this.#complete(complete,onComplete);
    }
  }
  #complete(completion:ToolCompletion,onComplete:(c:ToolCompletion)=>void){
    const folder=join(this.#folder,'jobs',completion.jobId);saveJson(join(folder,'completion.json'),completion);
    if(this.#memory&&(!completion.request.continuous||completion.request.continuous.phase==='finalize')){
      const summary=JSON.stringify({jobId:completion.jobId,channel:completion.request.channel??'qq',kind:'应用活动',state:completion.state,summary:savedPaperBrief(this.#root,completion.jobId)??completion.output.reply.slice(0,180),detail:'完整内容在应用任务账本；此活动是历史记录，不能当作当前账户状态'});
      try{this.#memory.recordActivity('activity-'+completion.jobId,summary,new Date().toISOString());}
      catch{saveJson(join(folder,'memory-brief-error.json'),{error:'memory_activity_pending',at:new Date().toISOString()});}
    }
    onComplete(completion);
  }
  async #decide(id:string,messages:ReturnType<typeof toolMessages>,signal:AbortSignal,folder:string,prefix:string,reportOnly=false,evidenceCount=0,review?:{records:ReturnType<typeof priorReadsForModel>;owner:string;facts:(reply:string)=>string[];deliver:boolean}){
    const input=messages.map(m=>({...m}));
    if(review?.records.some(r=>Array.isArray(r.result?.items)&&r.result.items.some((x:{text?:unknown})=>typeof x.text==='string')))input[0]!.content+='\n用自己的一句话能答到时直接写 reply，sourceQuote:null。需要用原句时才选择 sourceQuote:{step:对应的evidenceIndex,id:条目真实id,text:取自该条目的连续短句}，在 reply 的相应位置写 {{引文}}，可以只写这个标记。宿主会在那里嵌入原话。reply 其余部分仍是你的话：有别的问题接着答、有自己的看法直接讲；原话已答到的就不再解释一遍。主人要一条发言的原话，在 sourceQuote.fullRequest 填他的请求原话，用 {{引文}} 留位，宿主完整嵌入该条发言。索要编号时在 sourceQuote.numberRequest 放相应的主人原话，宿主带出编号一次。如果主人想听概括、对比或个人判断，sourceQuote 可填 null。';
    const snapshot=this.#persona?.(input.find(m=>m.role==='user')?.content??'');
    if(snapshot)input[0]!.content+=memoryContext(snapshot);
    input[0]!.content+=new CommentPermissions(this.#root).context();
    input[0]!.content+=`\n本轮可引用的真实证据序号为1至${evidenceCount}，包括同一工作先前已读资料；0表示尚无证据。task.evidence只用宿主提供的evidenceIndex，不自行编号，不把旧资料误当本轮新操作。`;
    input[0]!.content+='\n任务清单和证据留在 task，reply 用平时的口气接主人的原话。随口问一点，回一两句能用得上的就够了。一个发现、数字或动作讲明白就可以停，旁枝、过程和自评留在记录里。要求多项交付、完整正文、细节或出处时逐项给齐，每个数字照原值。';
    let resolution:'answered'|'unavailable'|'waiting'|null|undefined;
    let fullQuoteId:string|undefined;
    const result=await reliableModel({id:id+'-'+randomUUID(),folder,budget:this.#budget,key:this.#key,messages:input,signal,maxTokens:1800,
      generate:this.#deps.generate,wait:this.#deps.wait,onState:this.#onState,
      validate:v=>{
        const {resolution:assessment,task:taskProgress,sourceQuote,...candidate}=v as any;
        // In a strictly report-only pass the absence of a tool is unambiguous.
        // Explicit calls still go through validation and cannot be executed.
        if(reportOnly&&!Object.hasOwn(candidate,'tool'))candidate.tool=null;
        if(sourceQuote&&!review)throw Error('spoken_source_unavailable');
        if(review)candidate.reply=spokenSource(candidate.reply,sourceQuote,review.records,review.owner);
        fullQuoteId=sourceQuote?.fullRequest&&review?.owner.includes(sourceQuote.fullRequest)?String(sourceQuote.id):undefined;
        const out=validateChatDecision(candidate,TASK_REPORT_MAX_CHARS,true);
        if(/task-progress-v[12]/.test(input[0]!.content)){
          out.task=validateTaskProgress(taskProgress,evidenceCount,input[0]!.content.includes('task-progress-v2')?2:1);
          if((out.tool!==null)!==(out.task.decision==='continue'))throw Error('model_task_progress_invalid');
        }
        assertIdentityText(out.reply,snapshot?.identity);
        if(out.memory?.length)throw Error('chat_decision_invalid');
        if(reportOnly&&out.tool!==null)throw Error('chat_report_tool_must_be_null');
        if(review){
          if(out.tool&&!['account.status','bili.inbox','paper.account','paper.quote','bili.search','bili.watch','bili.comments','ths.posts','ths.comments','ths.quote','comment.latest','task.status'].includes(out.tool.name))throw Error('chat_tool_invalid');
          if(out.tool?assessment!==null:!['answered','unavailable','waiting'].includes(assessment))throw Error('chat_decision_invalid');
          if(out.task&&!out.tool&&((out.task.decision==='wait')!==(assessment==='waiting')))throw Error('model_task_wait_invalid');
          if(!out.tool&&assessment==='answered'){
            const missing=review.facts(out.reply);
            if(missing.length)throw new ModelValidationError('report_facts_missing',[{field:'reply',reason:'按已存计划校正这些事实：'+missing.join('、')}]);
          }
          resolution=assessment;
        }
        if(!out.tool&&out.task?.decision==='blocked')resolution='unavailable';
        return out;
      }});
    saveJson(join(folder,prefix+'.json'),{output:result.raw,usage:result.usage,attempts:result.attempts});
      if(review?.deliver&&!result.output.tool&&resolution==='answered'&&review.records.every(r=>r.result?.ok===false||['bili.comments','ths.comments'].includes(r.tool.name))){
        const comments=review.records.flatMap(r=>receiptComments(r.result)).flatMap(item=>typeof item.text==='string'?[{id:String(item.id??''),text:item.text}]:[]);
        const quoted=comments.find(item=>item.id===fullQuoteId);
        const relevant=comments.filter(item=>item.id&&result.output.reply.includes(item.id));
        const sources=[...new Set([...relevant,...comments])].slice(0,12).map(item=>({...item,text:item.text.slice(0,500)}));
        if(relevant.length<=12)result.output.reply=await settleReadingReply(result.output.reply,review.owner,sources,{id,folder,key:this.#key,budget:this.#budget,signal,generate:this.#deps.generate,facts:review.facts,verbatim:quoted?.text});
    }
    return {output:result.output,raw:result.raw,feelingFocus:snapshot?.focus,resolution};
  }
  async startDelegated(task:DelegatedTask,signal:AbortSignal,onComplete:(c:ToolCompletion)=>void){
    if(this.#active||task.source!=='owner_authorized_codex'||!/^[a-f0-9-]{36}$/.test(task.id))throw Error('chat_delegation_invalid');
    const existing=this.delegatedJob(task.id);
    if(existing){
      const completion=readJson<ToolCompletion|null>(join(this.#folder,'jobs',existing,'completion.json'),null);
      if(completion)onComplete(completion);else this.resume(existing,signal,onComplete);
      return existing;
    }
    const id='qq-delegation-'+task.id+(task.automaticAttempt?'-auto-'+task.automaticAttempt:''),messages=toolMessages([{role:'user',content:task.ownerText,at:new Date().toISOString()}],{emotion:'curious'},null);
    messages[0]!.content+=delegationContext(task);
    if(task.resumeParentId){
      const {planNeedsRevision,...restored}=resumeResearchState(this.#folder,task),states=resumePublications(this.#folder,task.resumeParentId!).filter(p=>readbackInScope(p.platform,task.ownerText)).map(p=>({draftId:p.draftId,commentId:p.commentId,platform:p.platform,state:p.state,attempts:0,maxAttempts:6}));
      const requirePlan=delegatedTools(task)?.includes('paper.plan')===true&&!readOnlyFor(task.ownerText,'tonghuashun')&&needsPaperPlan(task.ownerText);
      messages.push({role:'user',content:JSON.stringify({source:'host_authorized_recovery_of_same_task',...restored,...(requirePlan&&planNeedsRevision?{planNeedsRevision}:{}),progress:researchProgress(states,restored.quotes,restored.plan,requirePlan),readbacks:states,earlierSameTaskReads:priorPublicReads(this.#folder,task.resumeParentId),previousPublications:resumePublications(this.#folder,task.resumeParentId).map(({draft,...p})=>p),publicWritesAllowed:false,instruction:'这些是同一任务已保存的实际结果，按当前主人要求的范围汇报。已回查的评论不需再查。按当前目标处理 pending，结束后直接回复主人。'})});
    }
    return this.start({turn:id,incomingIds:[],ownerText:task.ownerText,decision:{emotion:'curious',reply:'任务准备中。(・ω・)',tool:null},raw:'',initialMessages:messages,delegation:task},signal,onComplete);
  }
  async startVerification(parentId:string,signal:AbortSignal,onComplete:(c:ToolCompletion)=>void){
    if(!/^[a-f0-9-]{36}$/.test(parentId)||this.#active)throw Error('chat_recheck_invalid');
    const parent=readJson<any>(join(this.#folder,'jobs',parentId,'request.json'),null);
    if(!parent||!['authenticated_owner_qq','authenticated_owner_local','owner_authorized_codex'].includes(parent.source)||existsSync(join(this.#folder,'jobs',parentId,'transfer-held.json')))throw Error('chat_recheck_source');
    const pending=[];
    for(const p of publicationClaims(join(this.#folder,'jobs',parentId))){
      if(p?.draftId&&p.result?.state==='accepted_unverified')pending.push({platform:p.platform,draftId:p.draftId,...p.result});
    }
    if(!pending.length)throw Error('comment_no_pending_receipts');
    const id='qq-comment-recheck-'+randomUUID();let diagnostic:Parameters<NonNullable<GenerateOptions['onComplete']>>[0]|undefined;
    const messages=toolMessages([{role:'user',content:parent.ownerText,at:parent.startedAt}],parent.decision,parent.startedAt,undefined,parent.replyChannel??parent.channel);
    messages.push({role:'user',content:JSON.stringify({source:'host_resume_current_owner_task',pending,earlierSameTaskReads:priorPublicReads(this.#folder,parentId),instruction:'回到这次工作已提交的评论，只用 comment.verify 按原稿编号核对。资料里有同一任务先前读到的内容，你可以接着聊。和主人说清你这次实际查到了什么。'})});
    this.#budget.reserve(id,Buffer.byteLength(JSON.stringify(messages))+1000,this.#key);let settled=false;
    try{
      const result=await (this.#deps.generate??generateStructured)({key:this.#key,messages,signal,maxTokens:800,validate:validateChatDecision,onState:this.#onState,onComplete:d=>{diagnostic=d;saveJson(join(this.#folder,'rechecks',id+'.json'),d);}});
      this.#budget.settle(id,result.usage);settled=true;
      if(result.output.tool&&result.output.tool.name!=='comment.verify')throw Error('comment_recheck_not_selected');
      return this.start({turn:parent.turn,incomingIds:parent.incomingIds,channel:parent.channel??'qq',replyChannel:parent.replyChannel,access:'read-only',ownerText:parent.ownerText,decision:result.output,raw:diagnostic!.output,verificationOf:parentId},signal,onComplete);
    }finally{if(!settled)this.#budget.settle(id,diagnostic?.usage);}
  }
}

// Existing QQ imports keep the same executor, not a second implementation.
export {ApplicationTaskRuntime as QqToolRuntime};
