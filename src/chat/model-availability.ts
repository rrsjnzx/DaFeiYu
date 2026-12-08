import {join} from 'node:path';
import {readJson,saveJson} from './state.ts';

// All model paths share one provider state. A 402 is a resource condition,
// not a malformed response to repair with another paid generation.
const locations=new Map<string,string>();
export type ModelReserve='empty'|'low'|'ready';
type ProviderState={available:boolean;at:string;since?:string;reserve?:ModelReserve};
export function bindModelAvailability(root:string,key:string){locations.set(key,join(root,'private/character/model-availability.json'));}
export function providerState(key:string){
  const file=locations.get(key);if(!file)return null;
  const wallet=readJson<ProviderState|null>(file,null),denial=readJson<ProviderState|null>(file+'.denial',null);
  // Wallet polling has one writer; model calls can fail simultaneously in other
  // processes. Keep their evidence independent even across a crash or restart.
  if(denial&&(!wallet||Date.parse(denial.at)>=Date.parse(wallet.since??wallet.at)))return denial;
  return wallet;
}
export function modelAvailable(key:string){return providerState(key)?.available!==false;}
export function setModelAvailability(key:string,available:boolean,wallet?:{reserve:ModelReserve|'margin';since:string;at:string}){
  const file=locations.get(key);
  if(!file)return;
  if(!wallet&&!available){saveJson(file+'.denial',{available:false,at:new Date().toISOString(),reserve:'empty',reason:'model_http_402'});return;}
  const previous=providerState(key);
  const reserve=!available?'empty':wallet?.reserve==='margin'?(previous?.reserve==='low'||previous?.available===false?'low':'ready'):wallet?.reserve??'ready';
  saveJson(file,{available,at:wallet?.at??new Date().toISOString(),since:wallet?.since,reserve,reason:available?null:'wallet_unavailable'});
}
export function assertModelAvailable(key:string){if(!modelAvailable(key))throw Error('model_http_402');}
export async function checkModelResponse(response:Response,key:string,source='model'){
  if(response.ok)return;
  if(response.status===402)setModelAvailability(key,false);
  await response.body?.cancel().catch(()=>{});
  throw Error(source+'_http_'+response.status);
}
