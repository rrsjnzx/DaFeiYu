import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {readJson} from '../chat/state.ts';
import {validateWorkTool,type DshWork,type ClientWorkIndex,type WorkIndex,type WorkTool} from './dsh-work.ts';
import {ensureRuntime} from '../runtime/client.ts';
import {workspaceImageDestination} from '../connections/qq-bindings.ts';
import type {CharacterTransport} from '../chat/character-service.ts';

export type WorkConnection=Pick<DshWork,'workspace'|'folder'|'context'|'references'|'view'|'validate'|'act'|'notices'|'observe'|'tick'|'setting'|'cancel'|'close'|'plugins'>&Partial<Pick<DshWork,'previousSharePassage'>>&{character?:CharacterTransport;refresh?:()=>Promise<void>;onChanged?:(fn:()=>void)=>void;completedApplication?:(id:string)=>Promise<void>};
type SnapshotBase={instanceId?:string;revision:number;view:ReturnType<DshWork['view']>;context:string};
type Snapshot=SnapshotBase&({index:ClientWorkIndex;notices:ReturnType<DshWork['notices']>}|{index:WorkIndex;notices?:undefined});
// A thin transport, not a second executor. Start/continue use the owner's turn
// ID; a lost response can be retried without creating another job or revision.
export class WorkClient implements WorkConnection{
  readonly workspace:string;readonly folder:string;
  #root:string;#channel:'local'|'qq';#changed:()=>void=()=>{};#snapshot?:Snapshot;#pending?:Promise<void>;#last=0;#closed=false;
  constructor(root:string,channel:'local'|'qq'){
    this.#root=root;this.#channel=channel;this.folder=join(root,'private/dsh-work');this.workspace=join(this.folder,'workspace');
  }
  onChanged(fn:()=>void){this.#changed=fn;}
  character:CharacterTransport=async(request,signal,onState)=>{
    const target=readJson<any>(join(this.folder,'service.json'),null);if(!target)throw Error('work_service_offline');
    const response=await fetch('http://127.0.0.1:'+target.port+'/work',{method:'POST',headers:{Authorization:'Bearer '+target.token,'Content-Type':'application/json'},body:JSON.stringify({channel:this.#channel,action:'character',args:[request]}),signal});
    if(!response.ok||!response.body)throw Error('character_service_failed');
    const decoder=new TextDecoder();let buffer='';
    for await(const chunk of response.body){buffer+=decoder.decode(chunk,{stream:true});let end;
      while((end=buffer.indexOf('\n'))>=0){const line=buffer.slice(0,end);buffer=buffer.slice(end+1);if(!line)continue;const event=JSON.parse(line);
        if(event.type==='state')onState?.(event.value);else if(event.type==='result')return event.value;else if(event.type==='error')throw Error(event.error);
      }
    }
    throw Error('character_response_interrupted');
  };
  async #request(action:string,args:unknown[]=[],signal?:AbortSignal,timeoutMs=action==='snapshot'?1500:45000){
    const target=readJson<any>(join(this.folder,'service.json'),null);
    if(!target||!Number.isInteger(target.port)||target.port<1||target.port>65535||!/^[a-f0-9]{64}$/.test(target.token))throw Error('work_service_offline');
    const timeout=AbortSignal.timeout(timeoutMs);
    const response=await fetch('http://127.0.0.1:'+target.port+'/work',{method:'POST',headers:{Authorization:'Bearer '+target.token,'Content-Type':'application/json'},body:JSON.stringify({channel:this.#channel,action,args}),signal:signal?AbortSignal.any([signal,timeout]):timeout});
    const value=await response.json() as any;if(!response.ok)throw Error(value.error??'work_service_failed');
    const changed=this.#snapshot?.instanceId!==value.snapshot.instanceId||this.#snapshot?.revision!==value.snapshot.revision;this.#snapshot=value.snapshot;this.#last=Date.now();if(changed)this.#changed();return value.result;
  }
  async refresh(){
    if(this.#closed)throw Error('work_client_closed');if(this.#pending)return this.#pending;
    this.#pending=(async()=>{
      try{await this.#request('snapshot');return;}catch{}
      // Clear stale capabilities immediately, including when supervisor recovery
      // itself fails. Chat must never describe an old snapshot as a live service.
      if(this.#snapshot){this.#snapshot=undefined;this.#changed();}
      try{
        await ensureRuntime(this.#root,'work');
        for(let attempt=0;attempt<24;attempt++){await delay(250);try{await this.#request('snapshot');return;}catch{}}
      }catch{}
      throw Error('work_service_offline');
    })().finally(()=>{this.#pending=undefined;});return this.#pending;
  }
  context(){return this.#snapshot?.context??'\nDSH工作后台暂未连接；不能声称已委托成功。';}
  references(){return structuredClone(this.#snapshot?.index.references??{});}
  view(){return this.#snapshot?.view??{unified:false,usage:undefined,runtimePolicy:{maxSeconds:null},recentJobs:[],enabled:false,agency:undefined,workspace:this.workspace,active:[],calls:0,reportedTokens:0,unknownCalls:0,reportError:'work_service_offline'};}
  validate(value:unknown){
    if(value===null)return null;
    if(!this.#snapshot)throw Error('work_service_offline');
    const tool=validateWorkTool(value,this.#snapshot.index,true,this.#closed);
    if(tool?.name==='space.show_image'&&workspaceImageDestination(this.#root,this.#channel)==='text-only')throw Error('qq_client_media_unavailable');
    return tool;
  }
  async act(tool:WorkTool,origin:string,input:string,conversation:string,_personal?:unknown,signal?:AbortSignal){
    // A visible fridge visit can take 70 seconds before the 10-second wallet read.
    return this.#request('act',[tool,origin,input,conversation],signal,tool.name==='usage.status'?90000:undefined);
  }
  notices(conversation:string){
    const snapshot=this.#snapshot;if(!snapshot)return [];
    const notices=snapshot.notices??snapshot.index.jobs.flatMap(j=>[...(j.reportHistory??[]),...(j.report?[j.report]:[])]);
    return structuredClone(notices.filter(n=>n.conversation.startsWith('qq:')===(this.#channel==='qq')&&(conversation===''||n.conversation===conversation||!n.observedAt)));
  }
  // Observe failures remain unobserved and are retried by the channel, never resend.
  observe(ids:string[]){void this.#request('observe',[ids]).catch(()=>{});}
  async tick(){if(Date.now()-this.#last>700)await this.refresh();}
  async setting(enabled:boolean){await this.#request('setting',[enabled]);}
  async completedApplication(id:string){await this.#request('application-complete',[id]);}
  correctReviewedReport(id:string,origin:string,previousReportId:string,sourceUtc=false){return this.#request('correct-reviewed-report',[id,origin,previousReportId,sourceUtc]);}
  async cancel(id:string){return this.#request('cancel',[id]);}
  async close(){this.#closed=true;await this.#pending;}
}
