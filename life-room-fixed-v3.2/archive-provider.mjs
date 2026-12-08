import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const companionRoot=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
export const validRequestId=value=>typeof value==='string'&&/^[\x21-\x7e]{1,120}$/.test(value);
export const validArchiveQuery=value=>typeof value==='string'&&value.trim().length>0&&value.length<=200&&!/[\x00-\x1f\x7f]/.test(value);
export const archiveError=error=>({state:'error',error});
export const isRecallResult=value=>!!value&&['found','not_found'].includes(value.state)&&Array.isArray(value.entries)&&value.entries.length<=8&&Array.isArray(value.history)&&value.history.length<=6&&typeof value.interpretation==='string';

// Use only the already-running shared service. No memory constructor, runtime
// starter, model generation, or second database belongs to the room module.
export function createArchiveProvider({root=companionRoot,fetchImpl=fetch,readEndpoint,timeoutMs=10000}={}){
  const endpointFile=path.join(root,'private/dsh-work/service.json');
  const endpoint=readEndpoint??(()=>JSON.parse(readFileSync(endpointFile,'utf8').replace(/^\uFEFF/,'')));
  return async function recall({requestId,query,signal}={}){
    if(!validRequestId(requestId)||!validArchiveQuery(query))return archiveError('archive_invalid_request');
    if(signal?.aborted)return archiveError('archive_cancelled');
    try{
      const target=await endpoint();
      if(!target||!Number.isInteger(target.port)||target.port<1||target.port>65535||typeof target.token!=='string'||!/^[a-f0-9]{64}$/.test(target.token))return archiveError('archive_unavailable');
      const timeout=AbortSignal.timeout(timeoutMs),requestSignal=signal?AbortSignal.any([signal,timeout]):timeout;
      const origin='room-'+createHash('sha256').update(requestId).digest('hex').slice(0,40);
      const response=await fetchImpl(`http://127.0.0.1:${target.port}/work`,{
        method:'POST',redirect:'error',signal:requestSignal,
        headers:{Authorization:'Bearer '+target.token,'Content-Type':'application/json'},
        body:JSON.stringify({channel:'local',action:'act',args:[{name:'memory.recall',query},origin,query,'life-room-v3.2']})
      });
      if(!response.ok){await response.body?.cancel();return archiveError('archive_unavailable');}
      const value=await response.json();
      if(signal?.aborted)return archiveError('archive_cancelled');
      // /work also returns an unrelated snapshot. It never crosses this bridge.
      return isRecallResult(value?.result)?value.result:archiveError('archive_unavailable');
    }catch{
      return archiveError(signal?.aborted?'archive_cancelled':'archive_unavailable');
    }
  };
}
