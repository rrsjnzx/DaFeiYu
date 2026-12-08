import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {readJson} from '../chat/state.ts';
import {launch,tryProcessGate} from './process-owner.ts';
import {applicationRoot,assertLiveProfile} from './layout.ts';
import {createHash} from 'node:crypto';

export type RuntimeService='work'|'qq';
export function runtimeNode(root:string){
  return process.env.DAFEIYU_NODE_EXE||process.execPath;
}
export function runtimeGeneration(root:string){
  if(!process.env.DAFEIYU_HOME)return undefined;
  return createHash('sha256').update(JSON.stringify([applicationRoot,process.env.DAFEIYU_DEEPSEEK_API_KEY??process.env.DEEPSEEK_API_KEY??'',readJson(join(root,'private/dsh-link.json'),null)])).digest('hex');
}
export async function runtimeRequest(root:string,action='status',args:unknown={}){
  const endpoint=readJson<any>(join(root,'private/runtime/service.json'),null);
  if(!endpoint||!Number.isInteger(endpoint.port)||endpoint.port<1||endpoint.port>65535||!/^[a-f0-9]{64}$/.test(endpoint.token))throw Error('runtime_offline');
  const response=await fetch(`http://127.0.0.1:${endpoint.port}/runtime`,{method:'POST',headers:{Authorization:'Bearer '+endpoint.token,'Content-Type':'application/json'},body:JSON.stringify({action,args}),signal:AbortSignal.timeout(5000)});
  if(!response.ok)throw Error('runtime_request_failed');return response.json() as Promise<any>;
}
const starting=new Map<string,Promise<void>>();
export async function ensureRuntime(root:string,service:RuntimeService,enable=false){
  assertLiveProfile(root);
  const generation=runtimeGeneration(root);
  const ready=async()=>{
    const live=await runtimeRequest(root,enable?'enable':'ensure',{service,generation});
    if(live.retiring||generation&&live.generation!==generation)throw Error('runtime_update_pending');
  };
  let state=await runtimeRequest(root).catch(()=>null);
  if(state&&generation&&(state.generation!==generation||state.retiring)){
    if(!state.retiring)await runtimeRequest(root,'retire',{instanceId:state.instanceId});
    for(let n=0;n<40&&state;n++){await delay(250);state=await runtimeRequest(root).catch(()=>null);if(state?.generation===generation&&!state.retiring)break;}
    if(state&&(state.generation!==generation||state.retiring))throw Error('runtime_update_pending');
  }
  if(state){await ready();return;}
  if(!starting.has(root))starting.set(root,(async()=>{
    let gate;
    try{
      for(let n=0;n<80;n++){
        if(!gate){
          gate=await tryProcessGate(join(root,'private/runtime/start'));
          if(gate){
            // Another desktop or background client may have finished starting
            // the resident between our first probe and acquiring the gate.
            if(await runtimeRequest(root).catch(()=>null))return;
            const launcher=process.platform==='win32'&&!process.env.DAFEIYU_HOME;
            launch(launcher?join(applicationRoot,'build/native/runtime-launcher/runtime-launcher.exe'):runtimeNode(root),launcher?['resident']:[join(applicationRoot,'build/runtime/resident.js'),'serve'],applicationRoot,join(root,'private/runtime/process.log'));
          }
        }
        await delay(250);
        if(await runtimeRequest(root).catch(()=>null))return;
      }
      throw Error('runtime_start_failed');
    }finally{gate?.release();}
  })().finally(()=>{starting.delete(root);}));
  await starting.get(root);await ready();
}
