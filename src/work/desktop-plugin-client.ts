import {readFileSync} from 'node:fs';
import {dirname,join,resolve} from 'node:path';
import {AsyncLocalStorage} from 'node:async_hooks';

const desktopSelection=new AsyncLocalStorage<string|undefined>();
export const selectedDesktopSession=()=>desktopSelection.getStore();
export function withDesktopSession<T>(id:unknown,operation:()=>T):T{
  if(id!=null&&(typeof id!=='string'||!/^[\w-]{1,100}$/.test(id)))throw Error('dsh_desktop_session_invalid');
  return desktopSelection.run(typeof id==='string'?id:undefined,operation);
}

type LiveTool={name:string;description:string;parameters:object;readOnly:boolean};
type DesktopLease={id:string;tools:LiveTool[];remoteEntries:string[]};
export async function desktopPluginSession(folder:string,manifest:string,job:string,packages:readonly string[],version:string,readonly:boolean,signal:AbortSignal,sessionId?:string){
  let host:{pid:number;home:string;port:number;token:string};
  try{host=JSON.parse(readFileSync(join(folder,'desktop-host.json'),'utf8'));}
  catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')return;throw error;}
  const expectedHome=dirname(dirname(dirname(manifest)));
  if(resolve(host.home).toLowerCase()!==resolve(expectedHome).toLowerCase())return;
  if(!Number.isInteger(host.port)||host.port<1||host.port>65535||!Number.isInteger(host.pid)||host.pid<1||!/^[a-f0-9]{64}$/.test(host.token))throw Error('dsh_desktop_endpoint_invalid');
  try{process.kill(host.pid,0);}catch(error){if((error as NodeJS.ErrnoException).code==='ESRCH')return;throw error;}
  const request=async(payload:object,cancel:AbortSignal)=>{
    const res=await fetch('http://127.0.0.1:'+host.port+'/plugin',{method:'POST',redirect:'error',signal:cancel,
      headers:{'Content-Type':'application/json',Authorization:'Bearer '+host.token},body:JSON.stringify(payload)});
    if(!res.ok)throw Error('dsh_desktop_plugin_unavailable');
    return (await res.json() as {value:any}).value;
  };
  const lease:DesktopLease=await request({method:'open',job,packages,version,readonly,sessionId},AbortSignal.any([signal,AbortSignal.timeout(15000)]));
  if(!lease.tools.length)return;
  const names=new Set(lease.tools.map(tool=>tool.name));
  const heartbeat=setInterval(()=>void request({method:'keep',id:lease.id},AbortSignal.timeout(4000)).catch(()=>{}),60000).unref();
  const close=()=>{clearInterval(heartbeat);return request({method:'close',id:lease.id},AbortSignal.timeout(4000)).catch(()=>{});};
  return {tools:lease.tools,remoteEntries:lease.remoteEntries??[],call:(name:string,args:object,callId:string)=>{
    if(!names.has(name))throw Error('dsh_live_tool_unavailable');
    return request({method:'call',id:lease.id,name,args,callId},signal);
  },close};
}
