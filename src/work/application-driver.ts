import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {readdirSync} from 'node:fs';
import {observationKey} from './continuous-work.ts';
import {readOnlyFor} from '../chat/application-scope.ts';
import {materialFromReceipt} from './activity-material.ts';
import {accountFacts} from '../connections/accounts.ts';
import {ApplicationTaskRuntime} from '../chat/tool-runtime.ts';
import {toolMessages} from '../chat/tool-model.ts';
import {CommentPermissions} from '../chat/comment-permissions.ts';
import {paperTradingEnabled,savedPaperBrief} from '../chat/paper-trading.ts';
import {readJson,saveJson} from '../chat/state.ts';
import {continuationEvidence,priorReadsForModel,discussionRoutes} from '../chat/task-recovery.ts';
import type {PersonaMemory} from '../chat/memory-store.ts';
import type {ResearchDependencies} from '../chat/research-task.ts';
import type {WorkRunner} from './dsh-runtime.ts';
import {qqServiceState} from '../connections/qq-service-state.ts';
import {qqConnection} from '../connections/qq-login.ts';

// Adapter only: the same application executor, evidence ledger and publication
// checks serve both entry points. This driver has no QQ sending transport.
export function applicationDriver(root:string,memory:PersonaMemory,dependencies:ResearchDependencies={}){
  const runtime=new ApplicationTaskRuntime(root,()=>{},dependencies,'local');
  runtime.setCharacterMemory(memory);
  const pointer=(id:string)=>join(root,'private/dsh-work/jobs',id,'application-current.json');
  const current=(id:string)=>readJson<{id:string}>(pointer(id),{id}).id;
  const completion=(id:string)=>readJson<any>(join(root,'private/qq-tools/jobs',current(id),'completion.json'),null);
  const run:WorkRunner=async run=>{
    const revisionFile=join(root,'private/dsh-work/jobs',run.id,'revisions',run.revision??'initial','application.json');
    let revision=readJson<{id:string;parent?:string}>(revisionFile,null as any);
    if(!revision){revision={id:run.resume?randomUUID():run.id,...(run.resume?{parent:current(run.id)}:{})};saveJson(revisionFile,revision);}
    if(revision.parent&&!readJson(join(root,'private/qq-tools/jobs',revision.parent,'completion.json'),null))throw Error('application_parent_incomplete');
    saveJson(pointer(run.id),revision);
    const text=run.input!;
    const messages=toolMessages([{role:'user',content:text,at:new Date().toISOString()}],memory.status().feeling,null,undefined,run.channel??'local');
    messages[0]!.content+='\n本次任务由共用工作服务交接，最终结果由宿主送回原发起渠道；执行器不自行向QQ发信。你是同一位大肥鱼。只执行本次原文授权的应用工作。工作细节留在任务记录，四区记忆只共享既有事实，不写入操作日志。';
    if(revision.parent){
      const prior=continuationEvidence(join(root,'private/qq-tools'),revision.parent,{turn:'local-'+run.id,channel:'local'});
      const reads=priorReadsForModel(prior.reads,run.continuous).map((r,i)=>({...r,evidenceIndex:i+1}));
      const {visitedPages,...priorEvidence}=prior;
      const explore=run.continuous?.phase==='explore';
      messages.push({role:'user',content:JSON.stringify({source:'same_work_previous_receipts',...priorEvidence,reads,
        ...(explore&&{unreadRoutes:discussionRoutes(prior.reads,visitedPages??[])}),
        instruction:explore?'还有约定的观察时间。unreadRoutes 是原来源实际给出的下一页以及尚未打开的楼中楼；预览与完整讨论不同。比较哪一支能补充、检验或反驳已有印象，选一支使用工具，或选其他相关的真实材料。遇到主人指定的边界或证据确实耗尽时才提前结束。':
        '这些是原工作已保存的结果，不是新授权。本轮只落实主人的追加要求，已有内容按需利用，不从头重跑，不重发已发布的目标；过时数据需要当前值时才刷新。'})});
    }
    const access=run.access==='read-only'||readOnlyFor(text)?'read-only' as const:undefined;
    if(access)messages[0]!.content+='\n本次宿主权限只读：允许账号状态、登录恢复、账号消息、模拟账户读取和paper.quote，以及bili.search/watch/comments、ths.posts/comments/quote、comment.draft/latest和task.status；草稿只保存在本地，不得发布、准备计划或交易。';
    await new Promise<void>((resolve,reject)=>{
      try{
        const finish=(completion:import('../chat/tool-runtime.ts').ToolCompletion)=>{
          try{
            const prefixes=['qq-initial-','qq-tool-','answer-review-','video-'].map(p=>p+completion.jobId+'-');
            const charges=['qq-tools/usage-local.json','video-understanding/usage.json']
              .flatMap(file=>readJson<{id:string;usage?:{total_tokens:number}}[]>(join(root,'private',file),[]))
              .filter(c=>prefixes.some(prefix=>c.id.startsWith(prefix)));
            const ledger=join(root,'private/qq-tools/jobs',completion.jobId);
            const steps=readdirSync(ledger).filter(f=>/^step-\d+\.json$/.test(f)).sort((a,b)=>a.localeCompare(b,undefined,{numeric:true})).map(f=>({id:f,record:readJson<any>(join(ledger,f),null)}));
            const seen=steps.map(({record})=>observationKey(record)).filter(Boolean);
            const material=steps.flatMap(({id,record})=>{
              const r=record.result,source=materialFromReceipt({id:'app:'+id,at:record.at,tool:record.tool.name,target:r?.bvid??r?.post?.postId??record.tool.name,result:r});
              return source?[source]:[];
            }).slice(-4);
            const missedVideo=steps.some(({record})=>record.tool.name==='bili.watch'&&record.result?.ok===false);
            run.event({type:'application/complete',data:{jobId:completion.jobId,state:completion.state,seen,material,missedVideo,waitForDiscussion:completion.waitForDiscussion,usage:{calls:charges.length,tokens:charges.reduce((n,c)=>n+(c.usage?.total_tokens??0),0),unknownCalls:charges.filter(c=>!c.usage).length},steps:completion.steps}});
            const status=['completed','partial'].includes(completion.state)?completion.state:'blocked';
            const finalText=JSON.stringify({status,summary:savedPaperBrief(root,completion.jobId)??completion.output.reply,details:completion.output.reply,artifacts:[]});
            run.event({type:'assistant/message',data:{turn:0,step:0,message:{content:[{type:'text',text:finalText}]}}});
            run.event({type:'turn/end',data:{reason:{kind:'completed'}}});resolve();
          }catch(e){reject(e);}
        };
        const saved=readJson<any>(join(root,'private/qq-tools/jobs',revision.id,'completion.json'),null);
        let id=revision.id;
        if(saved)finish(saved);
        else if(access==='read-only'&&readJson(join(root,'private/qq-tools/jobs',id,'request.json'),null))runtime.resume(id,run.signal,finish,'local');
        else runtime.start({qualityVersion:2,continuous:run.continuous,turn:'local-'+run.id,incomingIds:[],ownerText:text,goal:run.goal,channel:'local',replyChannel:run.channel??'local',access,continuationOf:revision.parent,
          decision:{...memory.status().feeling,reply:'正在查看。(・ω・)',tool:null},raw:'',initialMessages:messages},run.signal,finish,id);
        run.accepted(id);
      }catch(e){reject(e);}
    });
  };
  return {run,close:()=>runtime.close(),completion,brief:(id:string)=>savedPaperBrief(root,current(id)),connectQq:async()=>{const {qr,...status}=await qqConnection(root,'connect');return {...status,scanInSettings:!!qr};},report:(id:string)=>{
    const saved=completion(id);
    if(saved?.request?.channel!=='local')throw Error('application_report_channel');
    const {emotion,reply}=saved.output;return {emotion,reply};
  },context:()=>{
    const status=qqServiceState(root),live=status.live;
    return {accounts:accountFacts(root),paperTrading:{simulationOnly:true,autonomous:paperTradingEnabled(root),extraNotionalLimit:null,tools:'paper.account/quote/place/cancel/verify',selection:'角色自主选择支持的股票和数量；没有主人点名要求'},commentPermissions:new CommentPermissions(root).context(),
      qq:{wired:true,service:live?(status.connected?'在线监听':'运行但未连接'):'当前未确认监听',lastStatusAt:status.lastStatusAt,ownerOnly:true},
      applicationUsage:runtime.usage};
  }};
}
