import {existsSync,mkdirSync,writeFileSync} from 'node:fs';
import {resolve,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {qqBindings,qqProtocolFolder,qqTransportKind} from '../src/connections/qq-bindings.ts';
import {nativeQqWaitingForVerification} from '../src/connections/qq-service-state.ts';
import {openQqTransport} from '../src/connections/qq-onebot.ts';
import {restoreQqConnection} from '../src/connections/qq-login.ts';
import type {OwnerMessage} from '../src/connections/qq-owner-channel.ts';
import {existingDeepSeekKey,MODEL} from '../src/chat/model.ts';
import {ModelBudget,readJson,saveJson} from '../src/chat/state.ts';
import {ApplicationTaskRuntime,type DelegatedTask} from '../src/chat/tool-runtime.ts';
import {QqSession} from '../src/chat/qq-session.ts';
import {WorkClient} from '../src/work/work-client.ts';
import {SessionAvailability} from '../src/chat/session-availability.ts';
import {assertLiveProfile} from '../src/runtime/layout.ts';
import {acquireServiceLock,reloadRequest,consumeReload} from '../src/runtime/process-owner.ts';

const root=resolve(process.env.DAFEIYU_HOME||resolve(dirname(fileURLToPath(import.meta.url)),'..'));
if(process.argv[2]==='run'){
  assertLiveProfile(root);
  await restoreQqConnection(root);
}
const shared=resolve(root,'private/qq-chat'),folder=qqProtocolFolder(root);
mkdirSync(shared,{recursive:true});mkdirSync(folder,{recursive:true});
const lockPath=resolve(shared,'service.lock'),stopPath=resolve(shared,'stop'),statusPath=resolve(shared,'status.json');
const safeError=(e:unknown)=>e instanceof Error&&/^(?:qq_|model_|chat_|memory_)[a-z0-9_]+$/.test(e.message)?e.message:'qq_service_failed';
if(process.argv[2]==='status'){
  const state=readJson<any>(statusPath,{});let processAlive:boolean|null=false;
  try{process.kill(Number(state.pid),0);processAlive=true;}catch(e){if((e as NodeJS.ErrnoException).code==='EPERM')processAlive=null;}
  console.log(JSON.stringify({...state,processAlive,usage:new ModelBudget(resolve(shared,'usage.json')).summary()},null,2));
}else if(process.argv[2]==='stop'){writeFileSync(stopPath,'stop');console.log('已请求停止 QQ 自动回复。');}
else if(process.argv[2]==='run'){try{await run();}catch(e){console.error(safeError(e));process.exitCode=1;}}
else{console.error('usage: qq-protocol-chat.ts run|status|stop');process.exitCode=1;}

async function run(){
  const runId=randomUUID(),startedAt=Date.now();
  const lease=await acquireServiceLock(lockPath);if(!lease)return;
  if(existsSync(stopPath)){lease.release();return;}
  const controller=new AbortController(),stop=()=>controller.abort();process.once('SIGINT',stop);process.once('SIGTERM',stop);
  const accounts=qqBindings(root),transport=qqTransportKind(root);
  let connection:ReturnType<typeof openQqTransport>|undefined,runtime:ApplicationTaskRuntime|undefined,session:QqSession|undefined;
  let stage='starting',lastError:string|null=null,reconnects=0,events=0,lastReceivedAt:string|null=null,statusWriteFailures=0;
  let delivery:Promise<void>|undefined,chat:Promise<void>|undefined,maintenance:Promise<void>|undefined,lastQueueScan=0;
  let receiving=Promise.resolve(),historyScan:Promise<void>|undefined,nextHistoryAt=0,lastHistoryReadAt=0;
  let lastOwnerActivity=0;
  const availability=new SessionAvailability();
  const publish=()=>{try{saveJson(statusPath,{pid:process.pid,runId,transport,media:'text_and_images',stage,model:MODEL,thinking:false,
    ...accounts,startedAt:new Date(startedAt).toISOString(),expiresAt:null,updatedAt:new Date().toISOString(),
    connected:Boolean(connection?.ready),turns:session?.turns??0,events,reconnects,lastReceivedAt,lastPacketAt:connection?.lastPacketAt?new Date(connection.lastPacketAt).toISOString():null,
    lastHistoryReadAt:lastHistoryReadAt?new Date(lastHistoryReadAt).toISOString():null,
    lastMetrics:session?.lastMetrics??null,lastError:lastError??session?.lastError??null,usage:session?.budget.summary()??null,
    tools:runtime?.status??null,toolUsage:runtime?.usage??null,delivery:session?.outbox.summary()??null,statusWriteFailures,
    memory:session?.memory.status()??null,memoryUsage:session?.memoryWorker.budget.summary()??null,memoryError:session?.memoryWorker.lastError??null,
    remindersSuspended:availability.locked,desktopStateError:availability.lastError,
    capabilities:['benyu_persona','four_zone_memory','memory_compression','time_reminders','video_frames_and_subtitles','bili_comments','ths_comments','owner_scoped_comment_publication','durable_delivery','same_job_recovery','shared_dsh_work']});statusWriteFailures=0;
  }catch{statusWriteFailures++;}};
  const watch=setInterval(()=>{if(existsSync(stopPath))stop();},200);
  let transportChanged=false;
  const pulse=setInterval(()=>{try{transportChanged=qqTransportKind(root)!==transport;}catch{transportChanged=true;}
    if(connection?.ready&&Date.now()-connection.lastPacketAt>35000)connection.close();publish();},2000);
  try{
    connection=openQqTransport(root);
    runtime=new ApplicationTaskRuntime(root,f=>saveJson(resolve(folder,'early-tool-state.json'),{...f,at:new Date().toISOString()}));
    session=new QqSession(root,existingDeepSeekKey(root),runtime,controller.signal,{accounts:connection.accounts,work:new WorkClient(root,'qq'),onState:f=>saveJson(resolve(folder,'early-state.json'),{...f,provisional:true,at:new Date().toISOString()})});
    await availability.poll();session.memoryWorker.suspended=availability.locked;
    session.inbox.historySince(session.receiveFrom||startedAt);
    const receive=async(message:OwnerMessage)=>{
        controller.signal.throwIfAborted();
        try{if(!await session!.receive(message,startedAt,file=>connection!.readOwnerImage(file)))return;}
        catch(e){if(safeError(e)!=='qq_attachment_not_saved')throw e;lastError=safeError(e);return;}
        events++;lastOwnerActivity=Date.now();lastReceivedAt=new Date(message.receivedAt).toISOString();
        nextHistoryAt=Math.min(nextHistoryAt,lastOwnerActivity+4000);
        if(message.text==='/停止'){writeFileSync(stopPath,'owner-stop');stop();}publish();
    };
    const queueReceipt=(message:OwnerMessage)=>{
      const next=receiving.then(()=>receive(message));
      receiving=next.catch(e=>{nextHistoryAt=0;lastError=safeError(e);publish();});
      return next;
    };
    connection.on('owner',(message:OwnerMessage)=>{void queueReceipt(message).catch(()=>{});});
    connection.on('offline',()=>{stage='offline';publish();});
    const catchUp=()=>historyScan??=(async()=>{
      const began=Date.now();
      try{
        await receiving;
        for(const row of session!.inbox.awaitingImages().slice(0,12)){
          try{
            const message=await connection!.recoverOwnerMessage(row.id);
            if(message)await queueReceipt(message);else session!.inbox.retryImagesLater(row.id);
          }catch(e){session!.inbox.retryImagesLater(row.id);lastError=safeError(e);}
        }
        const coverage=await connection!.recoverOwnerHistory(Math.max(session!.inbox.historySince(startedAt),session!.receiveFrom),queueReceipt);
        await receiving;
        if(coverage==='complete')session!.inbox.caughtUp(began);
        lastHistoryReadAt=began;
        const now=Date.now();
        nextHistoryAt=now+(now-lastOwnerActivity<120_000?4000:12_000);
      }catch(e){lastError=safeError(e);nextHistoryAt=Date.now()+30_000;}
    })().finally(()=>{historyScan=undefined;});
    while(!controller.signal.aborted){
      if(transportChanged&&!session.busy&&!chat&&!delivery&&!maintenance)break;
      const reload=reloadRequest(resolve(shared,'reload.json'));
      if(reload&&!session.busy&&runtime.status.stage==='idle'&&!delivery&&!chat&&!maintenance){
        await historyScan;await receiving;consumeReload(resolve(shared,'reload.json'),reload.id);break;
      }
      if(!connection.ready){
        if(transport==='onebot-native'&&lastError==='qq_protocol_connect_failed'&&nativeQqWaitingForVerification(root)){
          stage='awaiting_verification';
          await delay(2000,undefined,{signal:controller.signal}).catch(()=>{});
          continue;
        }
        stage='connecting';publish();
        try{lastError=null;const identity=await connection.connect(catchUp);saveJson(resolve(folder,'identity.json'),{...identity,runId,at:new Date().toISOString()});stage='listening';console.log('QQ_PROTOCOL_READY');}
        catch(e){lastError=safeError(e);stage='offline';reconnects++;publish();if(lastError==='qq_protocol_account_changed')throw e;
          await delay(Math.min(1000*reconnects,15000),undefined,{signal:controller.signal}).catch(()=>{});continue;}
      }
      if(controller.signal.aborted)break; // The first history read may have delivered /停止.
      // A heartbeat proves that the socket lives, not that every private message arrived.
      // Move the durable cursor only after reconciling native history.
      if(Date.now()>=nextHistoryAt)void catchUp();
      if(!delivery)delivery=session.deliver(connection).catch(e=>{lastError=safeError(e);}).finally(()=>{delivery=undefined;});
      if(!chat)chat=session.processNext().catch(e=>{lastError=safeError(e);}).finally(()=>{chat=undefined;});
      void availability.poll().then(()=>{if(session)session.memoryWorker.suspended=availability.locked;});
      if(!maintenance)maintenance=session.maintain(Date.now(),!availability.locked).catch(e=>{lastError=safeError(e);}).finally(()=>{maintenance=undefined;});
      session.startQueuedTask();
      if(runtime.status.stage==='idle'&&Date.now()-lastQueueScan>1000){lastQueueScan=Date.now();await startDelegation(session,runtime,controller.signal,runId,transport);}
      stage=session.busy?'generating':'listening';
      await delay(50,undefined,{signal:controller.signal}).catch(()=>{});
    }
    stage='stopped';
  }catch(e){lastError=safeError(e);stage='error';process.exitCode=1;}
  finally{
    controller.abort();clearInterval(watch);clearInterval(pulse);
    await Promise.allSettled([chat,delivery,maintenance,runtime?.close()]);connection?.close();
    await historyScan;await receiving;publish();await session?.close();
    lease.release();
    process.off('SIGINT',stop);process.off('SIGTERM',stop);if(lastError)console.error(lastError);
  }
}

async function startDelegation(session:QqSession,runtime:ApplicationTaskRuntime,signal:AbortSignal,runId:string,transport:ReturnType<typeof qqTransportKind>){
  const path=resolve(root,'private/qq-tools/delegated-request.json');
  const task=readJson<(DelegatedTask&{state:string;queuedAt?:string;jobId?:string;transport?:ReturnType<typeof qqTransportKind>})|null>(path,null);
  if(!task||task.source!=='owner_authorized_codex'||!['queued','claimed'].includes(task.state))return;
  if((task.transport==='qq-background')!==(transport==='qq-background'))return;
  if(session.receiveFrom&&!(Date.parse(task.queuedAt??'')>=session.receiveFrom))return;
  const existing=runtime.delegatedJob(task.id);
  if(existing){
    const report=readJson<any>(resolve(root,'private/qq-tools/jobs',existing,'qq-report.json'),null);
    const completion=readJson<any>(resolve(root,'private/qq-tools/jobs',existing,'completion.json'),null);
    saveJson(path,{...task,jobId:existing,state:report?.state==='observed'?(completion.state==='completed'?'completed':completion.state==='partial'?'partial':'failed'):'running',...(report?{reportId:report.messageId}:{})});
    if(completion)session.complete(completion);
    return;
  }
  const noticeId='delegation-'+task.id;
  const text=task.resumeParentId?'【任务通知】正在恢复主人授权的原任务；已提交的评论和动态不会重复发送。':'【任务通知】已收到主人授权转交的任务，完成后会在这里汇报。';
  session.notice(noticeId,text,{delegationId:task.id});saveJson(path,{...task,state:'claimed',runId});
  try{const jobId=await runtime.startDelegated(task,signal,session.complete);saveJson(path,{...task,state:'running',runId,jobId,startedAt:new Date().toISOString()});}
  catch(e){saveJson(path,{...task,state:'failed',runId,error:safeError(e)});}
}
