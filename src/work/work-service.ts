import {createServer} from 'node:http';
import {randomBytes} from 'node:crypto';
import {existsSync,unlinkSync,mkdirSync} from 'node:fs';
import {join,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {DshWork} from './dsh-work.ts';
import {DshPlugins} from './dsh-plugins.ts';
import {ModelBudget,readJson,saveJson} from '../chat/state.ts';
import {characterMemory} from '../chat/character-memory.ts';
import {existingDeepSeekKey} from '../chat/model.ts';
import {applicationDriver} from './application-driver.ts';
import {Agency} from './agency.ts';
import {SessionAvailability} from '../chat/session-availability.ts';
import {acquireServiceLock,reloadRequest,consumeReload} from '../runtime/process-owner.ts';
import {recordWorkOutcome,workCharacter,workMemoryEffects} from '../chat/work-character.ts';
import {ModelUsage} from './model-usage.ts';
import {validateWorkCall,workConversation} from './work-channel.ts';
import {MemoryVault} from '../chat/memory-vault.ts';
import {characterTools} from './character-tools.ts';
import {CharacterService} from '../chat/character-service.ts';
import {DshCompanionChat} from './dsh-companion-chat.ts';
import {withDesktopSession} from './desktop-plugin-client.ts';
import {DshRoleActivity} from '../chat/dsh-role-activity.ts';
import {applicationRoot,assertLiveProfile,profileRoot} from '../runtime/layout.ts';
import {modelAvailable} from '../chat/model-availability.ts';

// One owner of the work index and DSH sessions. Channels only hold snapshots.
// No account credentials or work details are included in normal snapshots.
export async function serveWork(root:string,roleActivity?:DshRoleActivity){
  assertLiveProfile(root);
  const folder=join(root,'private/dsh-work'),lock=join(folder,'service.lock'),endpoint=join(folder,'service.json');
  mkdirSync(folder,{recursive:true});
  const lease=await acquireServiceLock(lock);if(!lease)return;
  const token=randomBytes(32).toString('hex'),key=existingDeepSeekKey(root),memory=characterMemory(root,'local');
  let revision=0,closing=false,agencyTickPending=false;
  let lastTickError:{area:'work'|'life';code:string;at:string}|undefined;
  const recordTickError=(area:'work'|'life',error:unknown)=>{
    const code=error instanceof Error&&/^[a-z_0-9]{1,80}$/.test(error.message)?error.message:'tick_failed';
    lastTickError={area,code,at:new Date().toISOString()};
  };
  const link=readJson<{harness:string;pluginHome?:string}|null>(join(root,'private/dsh-link.json'),null);
  const harness=roleActivity?.harness??link?.harness??join(root,'private/dsh-unlinked');
  const pluginHome=roleActivity?.home??link?.pluginHome??join(root,'private/dsh-plugins');
  roleActivity??=new DshRoleActivity(harness,pluginHome);
  const work=new DshWork({plugins:new DshPlugins(harness,pluginHome),folder,stationMemory:memory,home:join(folder,'home'),workspace:join(folder,'workspace'),harness,patch:join(applicationRoot,'src/work/dsh.patch.yml'),key,tools:characterTools(root,{key}),character:goal=>workCharacter(memory,goal),memoryEffects:origins=>workMemoryEffects(memory,origins),characterResult:outcome=>recordWorkOutcome(memory,outcome),
  recall:(query,origin)=>memory.recall(query,origin),applications:applicationDriver(root,memory,{key})},key,new ModelBudget(join(folder,'usage.json')),()=>revision++);
  work.agency=new Agency(root,work,memory,key,()=>revision++);
  work.usage=new ModelUsage(root,key,()=>revision++,{onReserve:(reserve,at)=>memory.observeModelReserve(reserve,at)});
  const character=new CharacterService(root,key,work,undefined,roleActivity);
  const sideChat=new DshCompanionChat(root,key,work);
  const availability=new SessionAvailability();
  work.agency.setDesktopAvailable(!availability.locked);
  const vault=new MemoryVault(root);
  const instanceId=randomBytes(12).toString('hex');
  const snapshot=(channel:'local'|'qq')=>({instanceId,revision,index:work.clientIndex(),notices:work.notices(workConversation(channel,'')),view:work.view(),context:work.context(true,channel)});
  const server=createServer(async(req,res)=>{
    res.setHeader('Content-Type','application/json');res.setHeader('Cache-Control','no-store');
    if(req.method!=='POST'||req.url!=='/work'||req.headers.authorization!=='Bearer '+token||req.headers.origin){res.writeHead(403);res.end('{}');return;}
    try{
      let body='';for await(const chunk of req){body+=chunk;if(body.length>24000)throw Error('work_request_too_large');}
      const {channel,action,args=[]}=JSON.parse(body);
      if(!['local','qq'].includes(channel)||!Array.isArray(args))throw Error('work_request_invalid');
      let result:unknown;
      if(action==='character'){
        if(!modelAvailable(key))await work.usage!.refresh(true);
        work.agency!.interruptAttention();
        const controller=new AbortController();res.on('close',()=>{if(!res.writableEnded)controller.abort();});
        res.setHeader('Content-Type','application/x-ndjson');res.flushHeaders();
        const emit=(event:unknown)=>{if(!res.destroyed)res.write(JSON.stringify(event)+'\n');};
        try{const value=await character.run(channel,args[0],controller.signal,value=>emit({type:'state',value}));emit({type:'result',value});}
        catch(e){if(!controller.signal.aborted)emit({type:'error',error:e instanceof Error&&/^[a-z0-9_]+$/.test(e.message)?e.message:'character_generation_failed'});}
        res.end();return;
      }
      if(channel==='local'&&['summon','summon-history','summon-notices'].includes(action)){
        // A work-window caller receives only this conversation, never the full index or character snapshot.
        if(action==='summon'&&!key)throw Error('model_credential_missing');
        if(action==='summon'&&args[2]!=null)work.validate({name:'dsh.inspect',id:args[2],section:'result'});
        if(action==='summon-notices'&&args[0]!==undefined&&(!Array.isArray(args[0])||args[0].length>100||args[0].some((v:unknown)=>typeof v!=='string')))throw Error('work_request_invalid');
        result=action==='summon'?await withDesktopSession(args[4],()=>sideChat.receive(args[0],args[1],args[2],args[3])):action==='summon-notices'?await sideChat.notices(args[0]):sideChat.history();
        res.end(JSON.stringify({result}));return;
      }
      if(action==='snapshot')result=null;
      else if(action==='act'){
        const [tool,origin,input,conversation]=args;
        validateWorkCall(channel,args);
        const controller=new AbortController();
        res.on('close',()=>{if(!res.writableEnded)controller.abort();});
        result=await work.act(tool,origin,input,conversation,false,controller.signal);
      }else if(action==='observe'){
        const ids=args[0];if(!Array.isArray(ids)||ids.length>100||ids.some(id=>typeof id!=='string'))throw Error('work_request_invalid');
        const allowed=new Set(work.notices(workConversation(channel,'')).map(n=>n.id));work.observe(ids.filter(id=>allowed.has(id)));
      }else if(action==='application-complete'&&channel==='qq')work.agency!.acceptApplication(args[0]);
      else if(action==='correct-reviewed-report'&&channel==='local')result=await work.correctReviewedReport(args[0],args[1],args[2],args[3]);
      else if(action==='cancel')result=await work.cancel(args[0]);
      else if(action==='setting')result=await work.setting(args[0]);
      else throw Error('work_action_invalid');
      res.end(JSON.stringify({result,snapshot:snapshot(channel)}));
    }catch(e){res.statusCode=400;res.end(JSON.stringify({error:e instanceof Error&&/^[a-z_]+$/.test(e.message)?e.message:'work_request_failed'}));}
  });
  await new Promise<void>((yes,no)=>{server.once('error',no);server.listen(0,'127.0.0.1',yes);});
  const port=(server.address() as {port:number}).port;
  saveJson(endpoint,{pid:process.pid,port,token,startedAt:new Date().toISOString()});
  const health=()=>saveJson(join(folder,'health.json'),{pid:process.pid,instanceId,updatedAt:new Date().toISOString(),closing,lastTickError});
  const pulse=setInterval(health,2000);health();
  const stop=async()=>{if(closing)return;closing=true;clearInterval(timer);clearInterval(pulse);server.close();await sideChat.close();await character.close();await work.close();await vault.idle();memory.close();if(readJson<any>(endpoint,{}).pid===process.pid)unlinkSync(endpoint);lease.release();};
  const timer=setInterval(()=>{
    if(existsSync(join(folder,'service.stop'))){void stop();return;}
    // Administrative code reload waits for owned work and its report to finish.
    // The resident and native QQ session remain alive and adopt the new worker.
    const reload=reloadRequest(join(folder,'reload.json'));
    if(reload&&!agencyTickPending&&work.idle&&character.idle){consumeReload(join(folder,'reload.json'),reload.id);void stop();return;}
    void availability.poll();
    memory.tickRoom();
    const body=work.body.status(),now=Date.now(),observed=body.online?body.observed:null;
    const wake=memory.syncObservedLife(work.view().active,observed,body.command?.action==='sleep'?body.command.sleepMinutes:undefined,now);
    if(wake!==undefined&&observed)work.body.autonomous({action:'idle'},'wake-'+wake,observed,new Date(now).toISOString());
    work.usage!.poll();
    vault.poll();
    const canInfer=modelAvailable(key);
    if(!canInfer)work.agency!.observeRoomHobbyOffline(now);
    work.agency!.setDesktopAvailable(!availability.locked);
    work.agency!.pulseAppointments(now,canInfer);
    if(!availability.locked&&canInfer)character.tick();
    void work.tick(memory.status().feeling).catch(e=>recordTickError('work',e));
    if(!agencyTickPending&&character.idle&&canInfer){
      agencyTickPending=true;
      void Promise.resolve().then(()=>work.agency!.tick(now,!availability.locked)).catch(e=>recordTickError('life',e)).finally(()=>{agencyTickPending=false;});
    }
  },750);
  process.once('SIGINT',()=>void stop());process.once('SIGTERM',()=>void stop());
  return {work,stop,port};
}
if(process.argv[2]==='serve'){
  const root=profileRoot();
  await serveWork(root).catch(()=>{console.error('work_service_start_failed');process.exitCode=1;});
}
