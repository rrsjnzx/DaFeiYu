import {createHash,randomUUID} from 'node:crypto';
import {readFile,lstat,unlink} from 'node:fs/promises';
import {join} from 'node:path';
import type {QqHost,QqMessage} from './qq-desktop.ts';
import {imageExt} from '../work/personal-workspace.ts';

export type QqMediaRow=Pick<QqMessage,'localId'|'direction'|'mediaScope'|'mediaIds'>;

// Accept only the randomly named export of this verified row. QQ never supplies a filesystem path.
export async function exportQqRowMedia(root:string,host:QqHost,signal:AbortSignal,accounts:{role:string;owner:string},row:QqMediaRow,mediaId:string){
  if(!row.mediaScope||!row.mediaIds?.includes(mediaId))throw Error('qq_client_media_unavailable');
  const exportId=randomUUID();
  const reply=await host({action:'export-row-media',ownerAccount:accounts.owner,direction:row.direction,
    rowId:row.localId,mediaScope:row.mediaScope,mediaId,exportId},signal) as Record<string,unknown>;
  if(reply?.role!==accounts.role||reply.owner!==accounts.owner)throw Error('qq_protocol_account_changed');
  if(reply.source==='qq_client_visible'&&reply.status==='media_unavailable'&&reply.reason==='original_command_unavailable')
    throw Error('qq_original_command_unavailable');
  if(reply.source!=='qq_client_visible'||reply.status!=='media_saved'||reply.rowId!==row.localId||
    reply.direction!==row.direction||reply.mediaScope!==row.mediaScope||reply.mediaId!==mediaId||reply.exportId!==exportId||
    typeof reply.sha256!=='string'||!/^[\da-f]{64}$/.test(reply.sha256))throw Error('qq_client_media_unavailable');
  const file=join(root,'private/qq-client/media-export',exportId+'.bin');
  try{
    const stat=await lstat(file);
    if(!stat.isFile()||stat.size!==reply.bytes||stat.size<20||stat.size>10_000_000)throw Error('qq_client_media_unavailable');
    const bytes=await readFile(file),sha256=createHash('sha256').update(bytes).digest('hex');
    if(bytes.length!==stat.size||sha256!==reply.sha256)throw Error('qq_client_media_unavailable');
    imageExt(bytes);
    signal.throwIfAborted();
    return {bytes,sha256};
  }finally{await unlink(file).catch(()=>{});}
}
