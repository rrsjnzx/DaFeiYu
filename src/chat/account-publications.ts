import {createHash} from 'node:crypto';
import {closeSync,fsyncSync,mkdirSync,openSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {PersonalWorkspace} from '../work/personal-workspace.ts';
import {NotSubmittedError,preflight} from '../connections/submission.ts';
import type {BilibiliActions} from '../connections/bilibili-actions.ts';
import type {CommunityIpc} from '../connections/community-ipc.ts';
import {CommentPermissions,type ProfileTarget,type ReviewDraft} from './comment-permissions.ts';
import {readJson,saveJson} from './state.ts';

// Account changes reuse the owner's existing exact-target review. The comments
// preference never grants permission to change an avatar or broadcast a post.
export function accountPublications(options:{root:string;taskFolder:string;jobId:string;channel:'local'|'qq';signal:AbortSignal;bili:()=>BilibiliActions;community:Pick<CommunityIpc,'roleAvatar'>}){
  const {root,jobId,channel,signal,bili,community}=options;
  const folder=join(options.taskFolder,'drafts','profile'),permissions=new CommentPermissions(root);
  const image=(id:string)=>new PersonalWorkspace(join(root,'private/character/workspace')).image(id);
  const verify=async(id:string)=>{
    if(!/^[a-f0-9-]{36}$/.test(id))throw Error('account_action_id_invalid');
    const approval=permissions.approval(id),prior=readJson<any>(join(folder,id+'.json'),null);
    if(!approval||approval.state!=='approved'||!('action' in approval.draft.target)||!prior)throw Error('account_action_not_submitted');
    const target=approval.draft.target;
    if(!prior.submission?.accepted)return prior;
    let observed=false,error;
    try{
      if(target.action==='dynamic'){
        const client=bili();await client.identity();const actual=await client.dynamic(prior.submission.dynamicId);
        observed=actual.text===approval.draft.text;
      }else observed=(await community.roleAvatar(target.platform,target.imageId,false)).observed===true;
    }catch(e){error=e instanceof Error&&/^[a-z0-9_-]+$/.test(e.message)?e.message:'profile_readback_unavailable';}
    const checkedAt=new Date().toISOString();
    const result={...prior,state:observed?'observed':'accepted_unverified',checkedAt,error:error??null,...(observed?{lastObservedAt:checkedAt}:{})};
    saveJson(join(folder,id+'.json'),result);return result;
  };
  const submit=async(target:ProfileTarget,text:string)=>{
    if(target.action==='avatar')image(target.imageId);
    if(target.action==='dynamic'&&(typeof text!=='string'||!text.trim()||text.length>800))throw Error('bili_dynamic_invalid');
    const hex=createHash('sha256').update(JSON.stringify([jobId,target.platform,target.action])).digest('hex');
    const id=[hex.slice(0,8),hex.slice(8,12),hex.slice(12,16),hex.slice(16,20),hex.slice(20,32)].join('-');
    const draft:ReviewDraft={id,target,text,at:new Date().toISOString()};
    const permission=permissions.request(draft,jobId,channel);
    if(!('state' in permission)||permission.state!=='approved')return {state:permission.state==='pending'?'approval_pending':'approval_rejected',approvalId:id,draftId:id,platform:target.platform};
    signal.throwIfAborted();mkdirSync(folder,{recursive:true});const file=join(folder,id+'.json');
    const previous=readJson<any>(file,null);if(previous)return previous;
    const base={draftId:id,platform:target.platform,action:target.action,at:new Date().toISOString()};
    const fd=openSync(file,'wx');try{writeFileSync(fd,JSON.stringify({...base,state:'sending'}));fsyncSync(fd);}finally{closeSync(fd);}
    let submission;
    try{
      if(target.action==='dynamic'){const client=await preflight(async()=>bili());signal.throwIfAborted();submission=await client.postDynamic(text);}
      else submission=await community.roleAvatar(target.platform,target.imageId,true);
    }catch(e){
      const result={...base,state:e instanceof NotSubmittedError?'not_sent':'unknown',error:e instanceof Error&&/^[a-z0-9_-]+$/.test(e.message)?e.message:'account_submission_uncertain'};
      saveJson(file,result);return result;
    }
    saveJson(file,{...base,state:'accepted',submission});return verify(id);
  };
  return {verify,submit};
}
