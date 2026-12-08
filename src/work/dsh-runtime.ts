import {loadImage,type ImageInput} from '../chat/image-input.ts';
import {spawn} from 'node:child_process';
import {createRequire} from 'node:module';
import {appendFileSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {join,resolve,dirname,delimiter} from 'node:path';
import {pathToFileURL} from 'node:url';
import {readJson,saveJson} from '../chat/state.ts';
import {processIdentities,matchesProcess} from '../runtime/process-owner.ts';
import {setTimeout as delay} from 'node:timers/promises';
import {VOICE_TEXT} from '../chat/persona.ts';
import {assertModelAvailable,setModelAvailability} from '../chat/model-availability.ts';
import type {ContinuousContext} from './continuous-work.ts';
import {parseHandoffObject} from './handoff-format.ts';
import type {WorkMemoryEffects} from '../chat/work-character.ts';
import type {WorkSite} from '../character/home-sites.ts';
import {pluginSessionDenial,type DshPlugins} from './dsh-plugins.ts';
import {desktopPluginSession} from './desktop-plugin-client.ts';

export type WorkEvent = {type:string;data:any;seq?:number};
export type WorkRun = {id:string;paperWindow?:import('../connections/paper-timing.ts').PaperWindow;desktopSessionId?:string;pluginVersion?:string;gameOnly?:boolean;plugins?:string[];revision?:string;workspace?:string;channel?:'local'|'qq';request:string;input?:string;images?:ImageInput[];goal?:string;access?:'read-only'|'actions';continuous?:ContinuousContext;evidenceSince?:string;sharedEffects?:()=>WorkMemoryEffects;worksite?:(site:WorkSite)=>Promise<void>;resume?:boolean;signal:AbortSignal;event:(event:WorkEvent)=>void;accepted:(messageId:string)=>void};
export type WorkRunner = (run:WorkRun)=>Promise<void>;
export type WorkProgress={canFinish:boolean;success:boolean;canYield?:boolean;pending:unknown[];blocked:unknown[];waiting?:any[];criteria?:string[]};
export const handoffCorrection=(progress:WorkProgress|undefined)=>'原委托已经核实完成。本轮只校正交付状态和文案。直接给主人交代成果，无关的资料、内部修正和执行者自行追加的条件从汇报中去掉。沿用实物和回执，按原JSON格式提交，status 只取 completed、partial、blocked。'+JSON.stringify(progress);
export function acceptedWorkProgress(progress:WorkProgress|undefined,continuous:ContinuousContext|undefined,status?:string){
  if(progress?.waiting?.length)return true;
  // An overall checklist may already be satisfied while exploration is still
  // running. It cannot stand in for this stage's new evidence.
  if(continuous?.phase==='explore')return progress?.canYield===true;
  return !progress||progress.canFinish&&(progress.success||status==='blocked'||status==='partial');
}
export type WorkToolSession={description:string;names:readonly string[];call:(p:any)=>Promise<any>;event?:(event:WorkEvent)=>void;progress:()=>WorkProgress|undefined;review?:(finalText:string)=>Promise<WorkProgress>;close:()=>Promise<void>};
export type DshOptions = {harness:string;home:string;workspace:string;patch:string;key:string;plugins?:DshPlugins;tools?:(run:WorkRun)=>Promise<WorkToolSession>};

// Use installed DSH public APIs. One owned process per work turn makes
// cancellation independent of the user's existing DSH desktop and sessions.
export function dshRunner(options:DshOptions):WorkRunner {
  return async run=>{
    const {harness,home,patch,key}=options,workspace=run.workspace??options.workspace;
    assertModelAvailable(key);
    mkdirSync(home,{recursive:true});mkdirSync(workspace,{recursive:true});
    const workerFile=join(home,'workers',run.id+'.json'),previous=readJson<any>(workerFile,null);
    if(previous?.pid){
      for(let attempt=0;attempt<12;attempt++){
        const p=(await processIdentities([previous.pid]))[0];
        if(!matchesProcess(p,resolve(harness,'../runtime/node.exe'),'@deepseek-ai/dsh/lib/bin.js',previous.createdAt))break;
        if(attempt===11)throw Error('dsh_previous_worker_alive');
        await delay(500,undefined,{signal:run.signal});
      }
    }
    const require=createRequire(join(harness,'package.json'));
    const {JsonRpcLineTransport}=await import(pathToFileURL(require.resolve('@deepseek-ai/dsh-sdk-protocol')).href);
    const sessionPatch=join(home,'workers',run.id+'.patch.yml');mkdirSync(dirname(sessionPatch),{recursive:true});
    const sandbox=run.gameOnly||run.access==='read-only'?'read-only':'workspace-write';
    writeFileSync(sessionPatch,readFileSync(patch,'utf8').replaceAll('workspace-write',sandbox).replace('__COMPANION_PERSONA_JSON__',JSON.stringify(VOICE_TEXT))+'\n- id: sdk-jsonrpc-server\n  disabled: true\n- insert:\n    - id: companion-session-server\n      name: '+JSON.stringify(resolve(patch,'../dsh-session-server.mjs'))+'\n      inject: [sdkAppStartup, loader]\n');
    run.signal.throwIfAborted();
    const selected=run.plugins??[];
    if(selected.length&&(!options.plugins||run.gameOnly))throw Error('dsh_requested_plugin_unavailable');
    const {profile,binding,entryIds,readOnlyTools}=selected.length?await options.plugins!.prepareWorker(selected,home,run.pluginVersion):{profile:'sdk',binding:undefined,entryIds:undefined,readOnlyTools:undefined};
    const tools=await options.tools?.(run);
    const live=binding&&await desktopPluginSession(dirname(home),binding.manifest,run.id,selected,options.plugins!.selectionVersion(selected)!,sandbox==='read-only',run.signal,run.desktopSessionId).catch(async error=>{await tools?.close();throw error;});
    if(live?.remoteEntries.length)appendFileSync(sessionPatch,live.remoteEntries.map(id=>'- id: '+JSON.stringify(id)+'\n  disabled: true\n').join(''));
    const child=spawn(resolve(harness,'../runtime/node.exe'),[join(harness,'node_modules/@deepseek-ai/dsh/lib/bin.js'),'--profile',profile,'--patch',sessionPatch],{
      cwd:workspace,windowsHide:true,stdio:['pipe','pipe','pipe'],env:{...process.env,PATH:dirname(resolve(harness,'../runtime/node.exe'))+delimiter+(process.env.PATH??''),DSH_HOME:home,
        DSH_COMPANION_HARNESS:harness,DSH_PERMISSION_MODE:sandbox,DSH_MAX_TOKENS_AS_SUCCESS:'false',DEEPSEEK_API_KEY:key,DEEPSEEK_BASE_URL:'https://api.deepseek.com'}});
    saveJson(workerFile,{pid:child.pid});
    // Birth time prevents an old PID from blocking an unrelated future process.
    void processIdentities(child.pid?[child.pid]:[]).then(rows=>{if(rows[0])saveJson(workerFile,{pid:child.pid,createdAt:rows[0].createdAt});}).catch(()=>{});
    const rpc=new JsonRpcLineTransport(child.stdout,child.stdin);
    rpc.onRequest(async(method:string,p:any)=>{
      if(method==='companion/live-tool'&&live&&binding&&!pluginSessionDenial(binding))return live.call(p.name,p.args,p.id);
      if(method==='companion/tool'&&tools)return tools.call(p);
      throw Error('character_tool_unavailable');
    });
    let ended=false,armed=false,turn:number|undefined,diagnostics='',finalText='',settle!:(value?:unknown)=>void,reject!:(error:Error)=>void;
    const pendingTurn=()=>{const p=new Promise((yes,no)=>{settle=yes;reject=no;});void p.catch(()=>{});return p;};
    let done=pendingTurn();
    child.stdin.on('error',()=>reject(Error('dsh_transport_closed')));
    child.stderr.setEncoding('utf8');child.stderr.on('data',s=>{diagnostics=(diagnostics+s).slice(-4000);});
    const exited=new Promise<void>(res=>child.once('exit',()=>{rpc.close();if(!ended)reject(Error('dsh_process_exited'));res();}));
    child.once('error',()=>reject(Error('dsh_process_start_failed')));
    rpc.onNotification((method:string,p:any)=>{
      if(method==='companion/ready'&&p?.sessionId===run.id){
        armed=true;
        const registration={type:'dsh/plugins',data:{selected,tools:p.visibleTools??[],skills:p.skills??[],entries:p.entries??[],...(p.liveTools?.length?{desktopTools:p.liveTools}:{})}};
        tools?.event?.(registration);if(selected.length)run.event(registration);
        return;
      }
      if(!armed||method!=='session.event'||p?.sessionId!==run.id||!p.event)return;
      const {type,data,seq}=p.event;
      if(type==='turn/start')turn=data.turn;
      if(turn===undefined||data?.turn!==turn)return;
      tools?.event?.({type,data,seq});
      // No hidden reasoning, system prompts or request headers cross the bridge.
      // Full SDK records stay in the separate DSH home.
      if(type==='assistant/message')finalText=(data.message?.content??[]).filter((b:any)=>b.type==='text').map((b:any)=>b.text).join('');
      if(type==='assistant/message')run.event({type,seq,data:{turn:data.turn,step:data.step,
        message:{id:data.message?.id,content:data.message?.content?.filter((b:any)=>b.type==='text'||b.type==='tool-call')},usage:data.usage,interrupted:data.interrupted}});
      else if(['turn/start','turn/end','step/start','tool/call','tool/result','assistant/attempt'].includes(type))run.event({type,seq,data:type==='assistant/attempt'?{turn:data.turn,step:data.step}:data});
      if(type==='turn/end'){
        ended=true;
        if(data.reason?.kind==='error'){
          if(data.reason.error?.status===402)setModelAvailability(key,false);
          reject(Error(data.reason.error?.status===402?'model_http_402':data.reason.error?.status===401?'model_http_401':'dsh_provider_failed'));
        }
        else settle();
      }
    });
    rpc.start();
    const abort=()=>reject(Error('dsh_cancelled'));run.signal.addEventListener('abort',abort,{once:true});
    // Services and event hooks need revocation even if the worker never calls
    // a tool again. Tool submissions also check the lease synchronously.
    const leaseWatch=binding?setInterval(()=>{if(pluginSessionDenial(binding))reject(Error('dsh_plugin_session_changed'));},500).unref():undefined;
    let stage:'initialize'|'prompt'|'turn'='initialize';
    try{
      await Promise.race([done.then(()=>{throw Error('dsh_ended_before_initialize');}),rpc.request('initialize',{
        cwd:workspace,gameOnly:run.gameOnly===true,provider:'deepseek-official',model:'deepseek-flash',reasoningEffort:'off',maxTokens:32768,
        companionTools:tools?{description:tools.description,names:tools.names}:undefined,
        selectedPlugins:binding,pluginEntryIds:entryIds,pluginReadOnlyTools:readOnlyTools,liveTools:live?.tools,desktopEntries:live?.remoteEntries,readOnlyWork:sandbox==='read-only'
      },AbortSignal.any([run.signal,AbortSignal.timeout(45000)]))]);
      run.signal.throwIfAborted();
      stage='prompt';
      const receipt:any=await rpc.request('session/prompt',{sessionId:run.id,resume:run.resume??false,contentBlocks:[{type:'text',text:run.request},...(run.images??[]).flatMap(ref=>{const image=loadImage(ref);return [{type:'text',text:'工作附件 '+ref.id},{type:'image',mimeType:image.mime,data:image.bytes.toString('base64')}];})]},AbortSignal.any([run.signal,AbortSignal.timeout(30000)]));
      if(typeof receipt?.messageId!=='string')throw Error('dsh_receipt_missing');run.accepted(receipt.messageId);
      stage='turn';
      for(let correction=0;;correction++){
        await done;
        const progress=tools?.review?await tools.review(finalText):tools?.progress();
        run.event({type:'character/progress',data:progress??{}});
        let status:string|undefined;try{status=parseHandoffObject(finalText).status;}catch{}
        if(acceptedWorkProgress(progress,run.continuous,status))break;
        if(correction>=2)throw Error('character_work_obligations_pending');
        // Continue the same agent and its actual receipts; do not create an
        // outer application model or replay completed actions to fix delivery.
        done=pendingTurn();ended=false;turn=undefined;
        run.event({type:'character/correction',data:{attempt:correction+1,progress}});
        const handoffOnly=!!progress?.pending.length&&progress.pending.every(item=>(item as {handoffOnly?:boolean})?.handoffOnly===true);
        await rpc.request('session/prompt',{sessionId:run.id,resume:true,handoffOnly,contentBlocks:[{type:'text',text:handoffOnly?handoffCorrection(progress):(run.continuous?.phase==='explore'?'当前仍在探索阶段，尚无有效阶段交接。需要新的实际发现及partial交接，不能用全局清单已满足或重复旧总结代替。整体pending不必在本阶段全部完成。':'宿主完成核对发现尚未落实的原任务义务：')+JSON.stringify(progress)+'。这是工具回执检查，不是新任务或额外授权。'+(run.continuous?.phase==='finalize'?'到期整理阶段允许并需要通过companion_app调用task.status和task.check，把已有回执对应到条件并提交最终汇报状态；仅在台词里承诺修正不会更新记录。禁止新增外部读取或写入；证据确实不足的条件如实标为blocked。':'沿本会话已有证据补齐。若缺口只在对主人说的话，修改交付并重新提交即可，保留已有回执和通过的工具核对，不复做操作。真实受阻请尝试对应只读检查并按实际结果说明。')+'最终仍用原来的JSON交付格式。'}]},AbortSignal.any([run.signal,AbortSignal.timeout(30000)]));
      }
    }catch(error){
      const scrub=(s:string)=>s.replaceAll(key,'<redacted>').replace(/(?:Bearer\s+|sk-)[A-Za-z0-9_.-]{12,}/gi,'<redacted>');
      const cause=error instanceof Error?error.message:'dsh_work_failed';
      saveJson(join(home,'workers',run.id+'.error.json'),{at:new Date().toISOString(),stage,cause:scrub(cause).slice(0,320),diagnostics:scrub(diagnostics)});
      // Delayed boot diagnostics explain failures otherwise surfaced by Cordis
      // as an inactive context. Never return environment credentials to callers.
      if(diagnostics.includes('composed sandbox and approval defaults match no preset'))throw Error('dsh_permission_config_invalid');
      if(error instanceof Error&&error.name==='TimeoutError')throw Error('dsh_'+stage+'_timeout');
      throw error;
    }finally{
      clearInterval(leaseWatch);await live?.close();await tools?.close();
      run.signal.removeEventListener('abort',abort);
      if(child.exitCode===null){try{await rpc.request('shutdown',{},AbortSignal.timeout(4000));}catch{/* shutdown may race EOF */}}
      child.stdin.end();rpc.close();
      let timeout:ReturnType<typeof setTimeout>|undefined;
      await Promise.race([exited,new Promise<void>(r=>{timeout=setTimeout(r,1500);})]);clearTimeout(timeout);
      if(child.exitCode===null){
        if(process.platform==='win32'&&child.pid){const killer=spawn('taskkill',['/PID',String(child.pid),'/T','/F'],{windowsHide:true,stdio:'ignore'});await new Promise<void>(r=>{killer.once('exit',()=>r());killer.once('error',()=>{child.kill();r();});});}
        else child.kill();
      }
    }
  };
}
