import {createServer} from 'node:http';
import {randomBytes} from 'node:crypto';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {appendFileSync,existsSync,mkdirSync,renameSync,statSync,unlinkSync,writeFileSync} from 'node:fs';
import {readJson,saveJson} from '../chat/state.ts';
import {qqLoginControl,qqLoginFacts,restoreQqConnection} from '../connections/qq-login.ts';
import {qqServiceState} from '../connections/qq-service-state.ts';
import {acquireServiceLock,launch,processIdentities,findOwnedProcess,readProcessRecord} from './process-owner.ts';
import {runtimeNode,ensureRuntime,runtimeGeneration,type RuntimeService} from './client.ts';
import {applicationRoot,assertLiveProfile,profileRoot} from './layout.ts';
import {qqBindings,qqTransportKind} from '../connections/qq-bindings.ts';
import {bindLoginSession,loginDecision,retryDelay,type LoginRecovery} from './recovery-policy.ts';

type Service='work'|'qq'|'native';
type Settings={version:1;work:boolean;qq:boolean};
type Child={pid?:number;createdAt?:string;launchedAt?:number;healthyAt?:number;failures:number;nextAt:number;starts:number;state:string};
const root=profileRoot();
const errorName=(e:unknown)=>e instanceof Error&&/^[a-z_]+$/.test(e.message)?e.message:'runtime_check_failed';

// Process ownership only. This service never submits jobs, reads old messages,
// calls the character model, or changes any memory/operation ledger.
export async function serveResident(base:string){
  assertLiveProfile(base);
  const folder=join(base,'private/runtime');mkdirSync(folder,{recursive:true});
  const lease=await acquireServiceLock(join(folder,'service.lock'));if(!lease)return;
  const settingsFile=join(folder,'settings.json'),childrenFile=join(folder,'children.json');
  let settings=readJson<Settings>(settingsFile,{version:1,work:true,qq:false});saveJson(settingsFile,settings);
  const children=readJson<Partial<Record<Service,Child>>>(childrenFile,{});
  for(const child of Object.values(children))if(child)child.state='checking';
  let login=readJson<LoginRecovery>(join(folder,'login.json'),{phase:'recovering',reason:'starting',attempts:0,nextAttemptAt:0});
  let checking=false,closing=false,lastCheck=0,lastLoginCheck=0,lastNativeResponseAt=0,lastError:string|null=null;
  let qqSetupRetryAt=0;
  const nativeFolder=join(base,'private/napcat-v4.18.41'),node=runtimeNode(base);
  const spec=(name:Service)=>name==='native'?{exe:join(nativeFolder,'runtime/node.exe'),arg:'index.js',args:['index.js','-q',qqBindings(base).role],cwd:join(nativeFolder,'runtime'),pidFile:join(nativeFolder,'process.json')}:
    name==='qq'?{exe:node,arg:join(applicationRoot,'scripts/qq-protocol-chat.ts'),args:[join(applicationRoot,'scripts/qq-protocol-chat.ts'),'run'],cwd:applicationRoot,pidFile:join(base,'private/qq-chat/service.lock')}:
      {exe:node,arg:join(applicationRoot,'build/work/work-service.js'),args:[join(applicationRoot,'build/work/work-service.js'),'serve'],cwd:applicationRoot,pidFile:join(base,'private/dsh-work/service.lock')};
  const generation=runtimeGeneration(base);
  let retiring=false;
  const status=()=>({pid:process.pid,instanceId:lease.instanceId,generation,retiring,updatedAt:new Date().toISOString(),lastCheckAt:lastCheck?new Date(lastCheck).toISOString():null,settings,children,login,lastError});
  let previousEvent='';
  const record=(event:string,data:unknown)=>{
    const body=JSON.stringify({event,data});if(body===previousEvent)return;previousEvent=body;
    const file=join(folder,'events.jsonl');if(existsSync(file)&&statSync(file).size>2_000_000){const old=file+'.previous';if(existsSync(old))unlinkSync(old);renameSync(file,old);}
    appendFileSync(file,JSON.stringify({at:new Date().toISOString(),event,data})+'\n');
  };
  const persist=()=>{saveJson(childrenFile,children);saveJson(join(folder,'login.json'),login);saveJson(join(folder,'status.json'),status());};
  const stopFile=(service:RuntimeService)=>join(base,service==='qq'?'private/qq-chat/stop':'private/dsh-work/service.stop');
  async function check(){
    if(checking||closing)return;checking=true;
    try{
      const now=Date.now();
      if(lastCheck&&now-lastCheck>30000){record('clock_gap',{elapsedMs:now-lastCheck});for(const c of Object.values(children))if(c)c.healthyAt=now;}
      lastCheck=now;
      for(const service of ['qq','work'] as const)if(existsSync(stopFile(service))&&settings[service]){settings[service]=false;saveJson(settingsFile,settings);record('paused',{service});}
      const ids=(['native','work','qq'] as Service[]).flatMap(name=>[children[name]?.pid,readProcessRecord(spec(name).pidFile).pid]).filter((id):id is number=>typeof id==='number');
      const processes=await processIdentities(ids);
      if(retiring){
        let draining=false;
        for(const name of ['work','qq'] as const){
          const s=spec(name),saved=readProcessRecord(s.pidFile);
          const actual=findOwnedProcess(processes,[saved,children[name]??{}],s.exe,s.arg,name==='qq');
          if(!actual){
            const child=children[name];
            if(child){delete child.pid;delete child.createdAt;child.state='stopped';child.nextAt=0;}
            continue;
          }
          draining=true;
          const request=join(base,name==='work'?'private/dsh-work/reload.json':'private/qq-chat/reload.json');
          const prior=readJson<any>(request,null);
          if(prior?.pid!==actual.pid||prior.expiresAt<=now)saveJson(request,{id:randomBytes(16).toString('hex'),pid:actual.pid,expiresAt:now+120000});
        }
        if(!draining){persist();shutdown();}
        return;
      }
      let qqKind=null;
      if(settings.qq&&now>=qqSetupRetryAt){
        // A failed QQ migration must leave the other resident services available.
        try{await restoreQqConnection(base);qqKind=qqTransportKind(base);}
        catch(e){qqSetupRetryAt=now+60_000;record('qq_setup_failed',{error:errorName(e)});}
      }
      for(const name of ['native','work','qq'] as const){
        const s=spec(name),child=children[name]??={failures:0,nextAt:0,starts:0,state:'stopped'};
        const saved=readProcessRecord(s.pidFile);
        // A stale/reused supervisor PID must not hide a valid lock-file owner.
        const actual=findOwnedProcess(processes,[child,saved],s.exe,s.arg,name==='qq');
        const candidate=actual??processes.find(p=>p.pid===child.pid)??processes.find(p=>p.pid===saved.pid),owned=!!actual;
        const wanted=name==='work'?settings.work:qqKind==='onebot-native';
        if(owned){
          child.pid=candidate!.pid;child.createdAt=candidate!.createdAt;child.launchedAt??=now;
          if(saved.pid===child.pid&&!saved.createdAt)saveJson(s.pidFile,{...saved,createdAt:child.createdAt});
          if(!wanted){child.state='paused';continue;}
          let healthy=true;
          if(name==='qq'){const state=readJson<any>(join(base,'private/qq-chat/status.json'),{});healthy=state.pid===child.pid&&now-Date.parse(state.updatedAt)<15000;}
          if(name==='work'){
            const state=readJson<any>(join(base,'private/dsh-work/health.json'),{});healthy=state.pid===child.pid&&now-Date.parse(state.updatedAt)<15000;
            if(!healthy){const endpoint=readJson<any>(join(base,'private/dsh-work/service.json'),{});if(endpoint.pid===child.pid&&Number.isInteger(endpoint.port))try{const response=await fetch(`http://127.0.0.1:${endpoint.port}/work`,{method:'POST',headers:{Authorization:'Bearer '+endpoint.token,'Content-Type':'application/json'},body:JSON.stringify({channel:'local',action:'snapshot'}),signal:AbortSignal.timeout(2000)});healthy=response.ok;await response.body?.cancel();}catch{}}
          }
          if(name==='native')healthy=qqServiceState(base).connected||now-lastNativeResponseAt<15000;
          if(healthy){child.healthyAt=now;child.state='running';if(now-child.launchedAt>60000)child.failures=0;}
          else if(now-(child.healthyAt??child.launchedAt)>120000){
            // Re-check birth time immediately before termination; never act on a reused PID.
            const current=(await processIdentities([child.pid!]))[0];
            if(current?.createdAt===child.createdAt&&current.executable===candidate!.executable){process.kill(child.pid!);record('unresponsive_process_stopped',{service:name,pid:child.pid});child.state='recovering';}
          }else child.state='starting';
          continue;
        }
        if(candidate&&child.pid===candidate.pid&&child.createdAt===candidate.createdAt){child.state='identity_conflict';record('identity_conflict',{service:name,pid:candidate.pid});continue;}
        if(!wanted){child.state='paused';continue;}
        if(now<child.nextAt){child.state='backoff';continue;}
        if(name==='native'||name==='qq'){
          if(!qqBindings(base).role){child.state='binding_required';continue;}
          const component=existsSync(join(nativeFolder,'runtime/node.exe'))&&existsSync(join(nativeFolder,'connection.json'));
          if(!component){child.state='component_required';continue;}
        }
        if(name==='native')mkdirSync(join(nativeFolder,'profile'),{recursive:true});
        const pid=launch(s.exe,s.args,s.cwd,join(folder,`${name}.log`),name==='native'?{...process.env,NAPCAT_WORKDIR:join(nativeFolder,'state'),NAPCAT_DISABLE_MULTI_PROCESS:'1',DAFEIYU_QQ_DATA_PATH:join(nativeFolder,'profile'),DAFEIYU_QQ_PROFILE_HELPER:pathToFileURL(join(applicationRoot,'build/connections/qq-native-profile.js')).href}:process.env);
        child.pid=pid;delete child.createdAt;child.launchedAt=now;child.healthyAt=now;child.failures++;child.starts++;child.nextAt=now+retryDelay(child.failures);child.state='starting';
        if(name==='native'&&pid){saveJson(s.pidFile,{pid,startUtc:new Date(now).toISOString(),executable:s.exe});lastLoginCheck=0;}
        record('process_started',{service:name,pid,attempt:child.failures});saveJson(childrenFile,children);
      }
      if(qqKind&&now-lastLoginCheck>=10000){
        lastLoginCheck=now;
        const nativeSession=`${children.native?.pid}:${children.native?.createdAt??children.native?.launchedAt}`;
        login=bindLoginSession(login,nativeSession);
        if(qqServiceState(base).connected){login={phase:'online',reason:'owner_transport_verified',attempts:0,nextAttemptAt:0,nativeSession};}
        else try{
          const facts=await qqLoginFacts(base),decision=loginDecision(facts,login,now,children.native?.launchedAt??now),before=login.phase+':'+login.reason;
          lastNativeResponseAt=now;
          login={...login,phase:decision.phase,reason:decision.reason,nativePhase:decision.nativePhase,progressSince:decision.progressSince};
          if(facts.verificationRequired)login.verificationReason='mobile_verification_required';
          if(decision.phase==='online')login={phase:'online',reason:decision.reason,attempts:0,nextAttemptAt:0,nativeSession};
          if(decision.quick){
            login.attempts++;login.nextAttemptAt=now+retryDelay(login.attempts);persist();
            try{await (await qqLoginControl(base)).quick();record('quick_login_requested',{attempt:login.attempts});}
            catch(e){if(errorName(e)==='qq_login_verification_required'){login.phase='verification';login.reason='mobile_verification_required';login.verificationReason=login.reason;}else login.reason=errorName(e);}
          }
          if(before!==login.phase+':'+login.reason)record('login_state',{phase:login.phase,reason:login.reason});
        }catch(e){login={...login,phase:'fault',reason:errorName(e)};}
      }
      lastError=null;persist();
    }catch(e){lastError=errorName(e);record('check_failed',{error:lastError});saveJson(join(folder,'status.json'),status());}
    finally{checking=false;}
  }
  const token=randomBytes(32).toString('hex');
  const server=createServer(async(req,res)=>{
    res.setHeader('Content-Type','application/json');res.setHeader('Cache-Control','no-store');
    if(req.method!=='POST'||req.url!=='/runtime'||req.headers.origin||req.headers.authorization!=='Bearer '+token){res.writeHead(403);res.end('{}');return;}
    try{
      let body='';for await(const part of req){body+=part;if(body.length>2048)throw Error('runtime_request_invalid');}
      const {action,args={}}=JSON.parse(body);
      if(action==='retire'&&generation){
        if(!args.instanceId||args.instanceId===lease.instanceId)retiring=true;
      }else if(action!=='status'){
        if(retiring||args.generation&&args.generation!==generation)throw Error('runtime_update_pending');
        const service=args.service as RuntimeService;if(!['work','qq'].includes(service)||!['enable','ensure','disable'].includes(action))throw Error('runtime_request_invalid');
        if(action==='enable'){settings[service]=true;if(existsSync(stopFile(service)))unlinkSync(stopFile(service));if(service==='qq')settings.work=true;}
        else if(action==='disable'){settings[service]=false;writeFileSync(stopFile(service),'stop');}
        // Ensure reconnects a client but never revokes a user's explicit pause.
        saveJson(settingsFile,settings);void check();
      }
      res.end(JSON.stringify(status()));
    }catch{res.writeHead(400);res.end('{"error":"runtime_request_invalid"}');}
  });
  await new Promise<void>((ok,no)=>{server.once('error',no);server.listen(0,'127.0.0.1',ok);});
  const endpoint=join(folder,'service.json');saveJson(endpoint,{pid:process.pid,port:(server.address() as any).port,token});
  const timer=setInterval(()=>void check(),3000);
  const shutdown=()=>{if(closing)return;closing=true;clearInterval(timer);server.close();if(readJson<any>(endpoint,{}).pid===process.pid)unlinkSync(endpoint);lease.release();};
  process.once('SIGINT',shutdown);process.once('SIGTERM',shutdown);
  await check();return {status,check,close:shutdown};
}
if(process.argv[2]==='serve')await serveResident(root).catch(()=>{console.error('runtime_start_failed');process.exitCode=1;});
else if(process.argv[2]==='enable'&&['qq','work'].includes(process.argv[3]))await ensureRuntime(root,process.argv[3] as RuntimeService,true);
