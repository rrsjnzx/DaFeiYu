import {join} from 'node:path';
import {readdirSync,existsSync} from 'node:fs';
import {randomUUID,createHash} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {BilibiliActions} from '../connections/bilibili-actions.ts';
import {BilibiliConnection} from '../connections/bilibili.ts';
import {accountStatus,connectAccount,biliCredential} from '../connections/accounts.ts';
import {TonghuashunConnection} from '../connections/tonghuashun.ts';
import type {CommunityIpc} from '../connections/community-ipc.ts';
import {AgentComments,type CommentDraft,type CommentTarget} from '../agent/comments.ts';
import {understandVideo} from '../agent/video-understanding.ts';
import type {generateStructured} from './model.ts';
import {readJson,saveJson} from './state.ts';
import {publicationAuthority,type ToolCall} from './tool-model.ts';
import {readOnlyFor} from './application-scope.ts';
import {validQuote,needsPaperPlan,researchProgress,makePaperPlan,type QuoteEvidence,type PaperPlan,type ReadbackProgress} from './task-completion.ts';
import {publicationClaims,recordPublicationReadback,resumePublications,readbackInScope,resumeResearchState,priorPublicReads,restorePlan,taskGoalText,continuationEvidence,continuousVideoReads,videoPartKey,searchRefusalAfter,toolError,delegatedTools,readOnlyToolAllowed,discussionRoutes,caughtUpWithDiscussion,type Request,type RecordStep,type SearchRefusal} from './task-recovery.ts';
import {requestedReads,requestedAccounts} from './read-obligations.ts';
import {CommentPermissions,type CommentApproval} from './comment-permissions.ts';
import {paperTradingTask,paperTradeGoals} from './paper-trading.ts';
import {accountPublications} from './account-publications.ts';

export type ResearchDependencies={key?:string;bili?:()=>BilibiliActions;account?:typeof accountStatus;connect?:typeof connectAccount;inbox?:()=>BilibiliConnection;community?:CommunityIpc;posts?:TonghuashunConnection['community'];quote?:TonghuashunConnection['quote'];watch?:typeof understandVideo;generate?:typeof generateStructured;wait?:(ms:number,signal:AbortSignal)=>Promise<void>};
const readbackWaitMs=[0,2000,5000,10000,20000,30000];
// One owner's task: tool scope, evidence, publication claims and plan state.
// Model scheduling and QQ delivery belong to QqToolRuntime.
export function createResearchTask(options:{root:string;taskFolder:string;folder:string;jobId:string;request:Request;signal:AbortSignal;community:CommunityIpc;dependencies:ResearchDependencies;status:()=>unknown;onApproval?:(a:CommentApproval)=>void}){
  const {root,taskFolder,folder,jobId,request,signal,community,dependencies,status}=options;
    // Lazy initialization lets account.connect work even without credentials.
    let actions:BilibiliActions|undefined;
    const bili=()=>actions??=dependencies.bili?.()??new BilibiliActions(biliCredential(root));
    const comments=new AgentComments(join(taskFolder,'drafts'),bili,community);
    const receipts:RecordStep[]=[],targets=new Map<string,CommentTarget>(),drafts=new Map<string,CommentDraft>();
    const published=new Set<string>(),authority=publicationAuthority(request.ownerText);
    const permissions=new CommentPermissions(root);
    const continued=request.continuationOf?continuationEvidence(taskFolder,request.continuationOf,request):null;
    const previousVideos=continuousVideoReads(taskFolder,request);
    if(continued)saveJson(join(folder,'continuation-evidence.json'),continued);
    const recovering=!!request.delegation?.resumeParentId;
    const previousPublications=recovering?resumePublications(taskFolder,request.delegation!.resumeParentId!):[];
    for(const p of previousPublications)if(readbackInScope(p.platform,request.ownerText))drafts.set(p.draftId,p.draft);
    const restored=resumeResearchState(taskFolder,request.delegation);
    const quotes:QuoteEvidence[]=[...restored.quotes],verificationAttempts=new Map<string,number>();
    const readOnly=request.access==='read-only'||request.delegation?.access==='read-only'||readOnlyFor(request.ownerText);
    const delegationScope=request.delegation&&delegatedTools(request.delegation);
    const goalText=taskGoalText(request);
    const requirePlan=!readOnly&&!readOnlyFor(request.ownerText,'tonghuashun')&&needsPaperPlan(goalText)&&!paperTradeGoals(goalText).includes('paper.place');
    let plan:PaperPlan|undefined=requirePlan?restored.plan:undefined,planNeedsRevision=restored.planNeedsRevision;
    if(plan&&!existsSync(join(folder,'paper-plan.json')))saveJson(join(folder,'paper-plan.json'),{...plan,inheritedFrom:restored.sourceJobId});
    if(restored.sourceJobId)saveJson(join(folder,'restored-research.json'),restored);
    const trading=paperTradingTask({root,folder,jobId,request,community,receipts});
    const profile=accountPublications({root,taskFolder,jobId,channel:request.channel??'qq',signal,bili,community});
    const readbackStates=():ReadbackProgress[]=>[...drafts.values()].flatMap(d=>{
      const ledger=readJson<any>(join(taskFolder,'drafts',d.id+'.write.json'),null);
      if(!ledger)return [];
      return [{draftId:d.id,commentId:ledger.accepted?.commentId??'',platform:d.target.platform,state:ledger.state,attempts:verificationAttempts.get(d.id)??0,maxAttempts:ledger.accepted?.commentId?readbackWaitMs.length:0}];
    });
    const progress=()=>{
      const p=researchProgress(readbackStates(),quotes,plan,requirePlan&&request.qualityVersion!==3);
      if(!readOnly&&!recovering&&!request.verificationOf)for(const item of trading.progress())if(item)(item.blocked?p.blocked:p.pending).push(item);
      if(request.qualityVersion!==3&&!recovering&&!request.verificationOf){
        const wanted=requestedReads(goalText);
        for(const name of wanted){
          if([...receipts,...(continued?.reads??[])].some(r=>r.tool.name===name&&r.result?.ok!==false))continue;
          const failures=receipts.filter(r=>r.tool.name===name&&r.result?.ok===false).length;
          (failures>=3?p.blocked:p.pending).push({goal:'read_required_source',nextTool:name,failures});
        }
        for(const platform of requestedAccounts(goalText)){
          const checks=receipts.filter(r=>['account.status','account.connect'].includes(r.tool.name)&&r.tool.args.platform===platform);
          if(checks.at(-1)?.result?.state==='online')continue;
          const last=checks.at(-1)?.result;
          (last?p.blocked:p.pending).push({goal:'verify_account',platform,nextTool:'account.status',state:last?.state??last?.error??'unchecked'});
        }
      }
      if(request.qualityVersion!==3&&!readOnly&&!recovering&&!request.verificationOf&&authority.allowed){
        for(const platform of ['bilibili','tonghuashun'] as const){
          if(!publicationAuthority(request.ownerText,platform).allowed)continue;
          const wanted=(platform==='bilibili'?/B站|b站|哔哩|视频|BV[0-9A-Za-z]{10}/.test(request.ownerText):/同花顺|股吧|社区/.test(request.ownerText))||[...drafts.values()].some(d=>d.target.platform===platform);
          if(wanted&&!readdirSync(folder).some(n=>n.startsWith('publication-'+platform)&&n.endsWith('.json'))){
            const declined=receipts.some(r=>r.tool.name==='comment.publish'&&r.result?.state==='approval_rejected'&&r.result?.platform===platform);
            (declined?p.blocked:p.pending).push({goal:declined?'approval_rejected':'publish_once',platform,nextTool:declined?'none':'read_target_then_comment.draft_then_comment.publish'});
          }
        }
      }
      return {...p,canFinish:p.pending.length===0,success:p.pending.length===0&&p.blocked.length===0};
    };
    // Continue only an already accepted receipt or an already selected read.
    // The host has no authority to invent a target or repeat a write.
    function nextPendingRead():ToolCall|undefined{
      const {pending}=progress();
      const receipt=pending.filter(p=>p.goal==='comment_readback'&&p.commentId)
        .sort((a,b)=>a.attempts-b.attempts)[0];
      if(receipt)return {name:'comment.verify',args:{draftId:receipt.draftId}};
      const paper=pending.find(p=>p.goal==='paper_readback'&&p.operationId);
      if(paper)return {name:'paper.verify',args:{operationId:paper.operationId}};
      if(pending.some(p=>p.goal==='post_trade_account'))return {name:'paper.account',args:{}};
      const quote=pending.find(p=>p.goal==='simulated_trade'&&p.nextTool==='paper.quote'&&p.args);
      if(quote)return {name:'paper.quote',args:quote.args};
      for(const item of pending.filter(p=>p.goal==='read_required_source')){
        const last=receipts.findLast(r=>r.tool.name===item.nextTool);
        if(last?.result?.ok===false&&/(?:timeout|network|http_5\d\d|observation_ungrounded|model_incomplete)$/.test(last.result.error))return last.tool;
      }
    }
    const readsParent=request.verificationOf??request.delegation?.resumeParentId;
    const earlierSameTaskReads=continued?.reads??(readsParent?priorPublicReads(taskFolder,readsParent):[]);
    if(request.verificationOf){
      for(const write of publicationClaims(join(taskFolder,'jobs',request.verificationOf))){
        if(write?.draftId){const d=readJson<CommentDraft|null>(join(taskFolder,'drafts',write.draftId+'.json'),null);if(d)drafts.set(d.id,d);}
      }
    }
    const channel=request.channel??'qq',latestPath=join(taskFolder,'latest-draft-'+channel+'.json');
    const recentDraft=()=>{
      const current=readJson<{jobId:string;draft:CommentDraft}|null>(latestPath,null);if(current)return current;
      // Import the former shared pointer only for its originating channel. A
      // newer local test must never replace the draft referred to from QQ.
      const candidates:{jobId:string;draft:CommentDraft}[]=[];
      const legacy=readJson<{jobId:string;draft:CommentDraft}|null>(join(taskFolder,'latest-draft.json'),null);
      if(legacy&&(readJson<any>(join(taskFolder,'jobs',legacy.jobId,'request.json'),{}).channel??'qq')===channel)candidates.push(legacy);
      for(const id of readdirSync(join(taskFolder,'jobs'))){
        if(!/^[a-f0-9-]{36}$/.test(id)||(readJson<any>(join(taskFolder,'jobs',id,'request.json'),{}).channel??'qq')!==channel)continue;
        for(const file of readdirSync(join(taskFolder,'jobs',id)).filter(n=>/^step-\d+\.json$/.test(n))){
          const step=readJson<any>(join(taskFolder,'jobs',id,file),null);if(step?.tool?.name!=='comment.draft'||!step.result?.draftId)continue;
          const draft=readJson<CommentDraft|null>(join(taskFolder,'drafts',step.result.draftId+'.json'),null);if(draft)candidates.push({jobId:id,draft});
        }
      }
      const last=candidates.sort((a,b)=>Date.parse(b.draft.at)-Date.parse(a.draft.at))[0]??null;
      if(last)saveJson(latestPath,last);return last;
    };
    const targetKey=(t:CommentTarget)=>(t.platform==='bilibili'?'bili:'+t.bvid:'ths:'+t.post.stock.market+t.post.stock.code+':'+t.post.postId)+(t.replyTo?':reply:'+t.replyTo.parentId:'');
    function seenComment(target:CommentTarget,parentId:unknown){
      if(typeof parentId!=='string'||!(/^[1-9]\d*$/.test(parentId)))throw Error('comment_reply_target_invalid');
      for(const r of [...receipts,...continued?.reads??[]]){
        if(r.result?.ok===false)continue;
        const a=r.tool.args;
        if(target.platform==='bilibili' ? r.tool.name!=='bili.comments'||a.bvid!==target.bvid :
          r.tool.name!=='ths.comments'||a.postId!==target.post.postId||a.code!==target.post.stock.code||a.market!==target.post.stock.market)continue;
        const rows=Array.isArray(r.result.items)?r.result.items:[];
        const match=[...rows,...rows.flatMap((item:any)=>item.replies??[]),r.result.root].find(c=>c?.id===parentId);
        if(match&&/^[1-9]\d*$/.test(match.authorId))return {rootId:match.root&&String(match.root)!=='0'?String(match.root):parentId,parentId,authorId:String(match.authorId)};
      }
      throw Error('comment_reply_target_unobserved');
    }
    for(const r of continued?.reads??[]){
      const target:CommentTarget|undefined=r.tool.name==='bili.comments'?{platform:'bilibili',bvid:r.tool.args.bvid}:r.tool.name==='ths.comments'&&r.result.post?{platform:'tonghuashun',post:r.result.post}:undefined;
      if(target)targets.set(targetKey(target),target);
    }
    // Rebuild only this job's durable receipts. Public write claims are never
    // cleared, even when the process died before recording the tool result.
    for(const name of readdirSync(folder).filter(n=>/^step-\d+\.json$/.test(n)).sort((a,b)=>Number(a.match(/\d+/)![0])-Number(b.match(/\d+/)![0]))){
      const r=readJson<RecordStep>(join(folder,name),null as any);receipts.push(r);
      if(r.tool.name==='comment.verify')verificationAttempts.set(r.tool.args.draftId,(verificationAttempts.get(r.tool.args.draftId)??0)+1);
      if(r.result?.ok===false)continue;
      if(request.continuous&&r.tool.name==='bili.watch'&&r.result?.bvid===r.tool.args.bvid&&Array.isArray(r.result.batches))
        previousVideos.set(videoPartKey(r.result.bvid,r.tool.args.part),{result:r.result,at:r.result.observedAt??r.at,jobId:r.result.sourceJobId??jobId});
      if(r.tool.name==='ths.quote'&&validQuote(r.result))quotes.push(r.result);
      if(r.tool.name==='bili.comments'){const t:CommentTarget={platform:'bilibili',bvid:r.tool.args.bvid};targets.set(targetKey(t),t);}
      if(r.tool.name==='ths.comments'&&r.result.post){const t:CommentTarget={platform:'tonghuashun',post:r.result.post};targets.set(targetKey(t),t);}
      if(['comment.draft','comment.latest'].includes(r.tool.name)&&r.result.draftId){const d=readJson<CommentDraft|null>(join(taskFolder,'drafts',r.result.draftId+'.json'),null);if(d)drafts.set(d.id,d);}
    }
    const savedPlan=readJson<PaperPlan|null>(join(folder,'paper-plan.json'),null);
    if(savedPlan){
      ({plan,planNeedsRevision}=restorePlan(savedPlan,quotes,request.delegation?.calendar));
      if(planNeedsRevision){
        const archive=join(folder,'plan-incompatible-'+createHash('sha256').update(JSON.stringify(savedPlan)).digest('hex').slice(0,24)+'.json');
        if(!existsSync(archive))saveJson(archive,{...planNeedsRevision,checkedAt:new Date().toISOString()});
      }
    }
    const stock=(a:any)=>{if(!['SH','SZ'].includes(a.market)||!/^\d{6}$/.test(a.code))throw Error('invalid_stock');return {market:a.market as 'SH'|'SZ',code:a.code};};
    const execute=async(tool:ToolCall,raw:string):Promise<any>=>{
      signal.throwIfAborted();const a=tool.args;
      const replyBudget=request.delegation?.replyBudget;
      if(delegationScope&&!delegationScope.includes(tool.name))throw Error(recovering?'chat_resume_readonly_scope':readOnly?'task_readonly_scope':'comment_task_scope');
      // A scheduled buy may have included a read-only preparation phase. Its
      // sole later write is checked against the original mandate at the exchange.
      if(readOnly&&!readOnlyToolAllowed(tool.name)&&!(tool.name==='paper.place'&&request.paperWindow))throw Error('task_readonly_scope');
      if(request.verificationOf&&tool.name!=='comment.verify')throw Error('comment_recheck_readonly');
      if(authority.blocked&&tool.name==='comment.publish')throw Error('task_readonly_scope');
      let result:any;
      switch(tool.name){
        case 'bili.post':case 'account.avatar':{
          if(request.qualityVersion!==3||request.delegation)throw Error('account_profile_requires_owner_work');
          if(Object.keys(a).sort().join(',')!==(tool.name==='bili.post'?'text':'imageId,platform'))throw Error('account_action_args_invalid');
          if(readOnlyFor(request.ownerText,tool.name==='bili.post'?'bilibili':a.platform))throw Error('task_readonly_scope');
          if(tool.name==='bili.post')result=await profile.submit({platform:'bilibili',action:'dynamic'},a.text);
          else{
            if(!['bilibili','qq','tonghuashun'].includes(a.platform))throw Error('avatar_target_invalid');
            result=await profile.submit({action:'avatar',platform:a.platform,imageId:a.imageId},'使用主人工作区中的图片 '+a.imageId);
          }
          break;
        }
        case 'account.verify':{
          if(Object.keys(a).join(',')!=='draftId')throw Error('account_action_args_invalid');
          result=await profile.verify(a.draftId);break;
        }
        case 'account.status':result=await (dependencies.account??accountStatus)(root,a.platform,community);break;
        case 'account.connect':{
          if(!/登录|登陆|连接|接入|恢复|上线/.test(request.ownerText))throw Error('account_connect_owner_request_required');
          result=await (dependencies.connect??connectAccount)(root,a.platform,community);actions=undefined;break;
        }
        case 'paper.account':result={...await community.paperAccount(),checkedAt:new Date().toISOString()};break;
        case 'paper.verify':{
          const attempts=receipts.filter(r=>r.tool.name===tool.name&&r.tool.args.operationId===a.operationId&&r.tool.args.orderId===a.orderId&&r.tool.args.date===a.date).length;
          if(attempts>=3)throw Error('paper_readback_exhausted');
          if(attempts)await (dependencies.wait??((ms,s)=>delay(ms,undefined,{signal:s})))(readbackWaitMs[attempts]!,signal);
          result=await trading.execute(tool.name,a);break;
        }
        case 'paper.quote':case 'paper.place':case 'paper.cancel':result=await trading.execute(tool.name,a);break;
        case 'bili.inbox':{
          const c=dependencies.inbox?.()??new BilibiliConnection(biliCredential(root));
          try{
            const identity=await c.identity(),count=a.count??5;
            if(!Number.isSafeInteger(count)||count<1||count>10)throw Error('bili_inbox_count');
            let data;
            if(a.kind==='unread')data=await c.unread();
            else if(a.kind==='sessions')data=await c.conversations(count);
            else if(a.kind==='messages'){
              const peers=receipts.filter(r=>r.tool.name==='bili.inbox'&&r.tool.args.kind==='sessions').flatMap(r=>r.result?.data??[]);
              if(!peers.some((p:any)=>p.peerId===a.peerId))throw Error('bili_inbox_peer_unobserved');
              data=await c.messages(a.peerId,count);
            }else if(['reply','at','like'].includes(a.kind))data=await c.notices(a.kind,count);
            else if(a.kind==='system')data=await c.systemNotices(count);
            else throw Error('bili_inbox_kind');
            result={...identity,kind:a.kind,data,checkedAt:new Date().toISOString()};
          }finally{c.stop();}break;
        }
        case 'bili.search':{
          const denied=(refusal:SearchRefusal,alreadyObserved:boolean)=>({ok:false,error:refusal.error,searchRefusal:refusal,alreadyObserved,
            next:refusal.retryAt?'平台给出了可重试时间。等待期间可读已取得的视频、讨论或其他已获准来源。':'该搜索入口暂不可用。本次工作可直接读已取得的视频、讨论或其他已获准来源。'});
          const prior=receipts.reduce<SearchRefusal|undefined>(searchRefusalAfter,request.continuous?continued?.searchRefusal:undefined);
          if(prior&&(!prior.retryAt||Date.parse(prior.retryAt)>Date.now()))return denied(prior,true);
          let found;
          try{found=await bili().searchPage(a.query,a.page??1,a.order??'totalrank');}
          catch(error){
            const code=toolError(error),at=new Date().toISOString();
            const refusal=searchRefusalAfter(undefined,{tool,result:{ok:false,error:code},at});if(!refusal)throw error;
            const retryAt=error instanceof Error&&'retryAt' in error?error.retryAt:undefined;
            if(typeof retryAt==='string'&&Number.isFinite(Date.parse(retryAt)))refusal.retryAt=retryAt;
            return denied(refusal,false);
          }
          const videos=found.videos.filter((v:any)=>!request.delegation?.excludedVideos.includes(v.bvid));
          result={...found,videos,coverage:{...found.coverage,excluded:found.videos.length-videos.length}};break;
        }
        case 'bili.watch':{
          if(request.delegation?.excludedVideos.includes(a.bvid))throw Error('task_old_video_excluded');
          const previous=previousVideos.get(videoPartKey(a.bvid,a.part));
          if(previous){result={...previous.result,cachedThisTask:true,sourceJobId:previous.jobId,observedAt:previous.at};break;}
          const video=await (dependencies.watch??understandVideo)(root,bili(),a.bvid,signal,a.part??1,jobId);
          result={runId:video.runId,sourceKinds:['video_frame_observations',...(video.subtitleRead?['video_subtitles']:[]),...(video.speechRead?['video_speech_transcript']:[])],title:video.title,bvid:video.bvid,part:a.part??1,totalParts:video.totalParts,url:video.url,duration:video.duration,frameCount:video.frames.length,batches:video.batches,limitations:video.limitations};
          previousVideos.set(videoPartKey(a.bvid,a.part),{result,at:video.readAt??new Date().toISOString(),jobId});
          break;
        }
        case 'bili.comments':{
          if(a.rootId&&![...receipts,...earlierSameTaskReads].some(r=>r.tool.name==='bili.comments'&&r.tool.args.bvid===a.bvid&&
            (r.result.root?.id===a.rootId||r.result.items?.some((c:any)=>c.id===a.rootId&&(!c.root||String(c.root)==='0'||String(c.root)===a.rootId)))))
            throw Error('bili_comment_root_unobserved');
          const r=await bili().comments(a.bvid,a.page??1,a.sort??'newest',a.rootId);const target:CommentTarget={platform:'bilibili',bvid:a.bvid};targets.set(targetKey(target),target);
          result={sourceKinds:['video_comments'],title:r.video.title,bvid:a.bvid,page:r.page,sort:r.sort,rootId:r.rootId,root:r.root,coverage:r.coverage,observedAt:r.readAt,total:r.total,items:r.items};break;
        }
        case 'ths.quote':{
          result={...await (dependencies.quote??(s=>new TonghuashunConnection().quote(s)))(stock(a)),quoteId:randomUUID()};
          if(validQuote(result))quotes.push(result);break;
        }
        case 'paper.plan':{
          if(readOnlyFor(request.ownerText,'tonghuashun'))throw Error('task_readonly_scope');
          if(request.qualityVersion!==3&&!requirePlan&&!request.paperTrading)throw Error('paper_plan_not_in_task');
          plan=makePaperPlan(a,quotes,request.delegation?.calendar);planNeedsRevision=undefined;saveJson(join(folder,'paper-plan.json'),{...plan,decisionSha256:createHash('sha256').update(raw).digest('hex'),at:new Date().toISOString()});result=plan;break;
        }
        case 'ths.posts':{
          const posts=dependencies.posts??((s,count,page)=>new TonghuashunConnection().community(s,count,page));
          result={sourceKinds:['stock_post_text'],...await posts(stock(a),15,a.page??1)};
          result.items=result.items.filter((p:any)=>!request.delegation?.excludedPosts.includes(p.postId));break;
        }
        case 'ths.comments':{
          if(request.delegation?.excludedPosts.includes(a.postId))throw Error('task_old_post_excluded');
          if(a.sort!==undefined&&!['default','newest'].includes(a.sort))throw Error('ths_comment_sort');
          const feed=[...earlierSameTaskReads,...receipts].findLast(r=>r.tool.name==='ths.posts'&&r.tool.args.code===a.code&&r.tool.args.market===a.market&&r.result.items?.some((p:any)=>p.postId===a.postId));
          const post=await community.target(stock(a),a.postId,feed?.tool.args.page??1);
          if(a.rootId!==undefined&&seenComment({platform:'tonghuashun',post},a.rootId).rootId!==a.rootId)throw Error('comment_reply_root_invalid');
          const r=await community.comments(post,a.page??1,a.sort==='newest'?2:1,a.rootId);
          const target:CommentTarget={platform:'tonghuashun',post};targets.set(targetKey(target),target);
          result={sourceKinds:['stock_post_text','stock_post_comments'],post,page:r.page,sort:a.sort??'default',observedAt:r.at,coverage:{returned:r.items.length,pageSize:10,nextPage:r.items.length===10&&(!Number.isFinite(r.count)||(a.page??1)*10<r.count)?(a.page??1)+1:null},items:r.items,count:r.count};break;
        }
        case 'comment.draft':{
          const k=a.platform==='bilibili'?'bili:'+a.bvid:a.platform==='tonghuashun'?'ths:'+stock(a).market+a.code+':'+a.postId:'';
          const base=targets.get(k);if(!base)throw Error('comment_read_target_first');
          if(base.platform==='bilibili'&&requestedReads(goalText).includes('bili.watch')){
            const attempts=[...earlierSameTaskReads,...receipts].filter(r=>r.tool.name==='bili.watch'&&r.tool.args.bvid===base.bvid);
            if(!attempts.some(r=>r.result?.bvid===base.bvid&&r.result.ok!==false))
              throw Error('comment_requested_video_not_read');
          }
          const target=a.replyToId===undefined?base:{...base,replyTo:seenComment(base,a.replyToId)};
          if(continued?.publications.some(p=>p.target&&targetKey(p.target)===targetKey(target)))throw Error('comment_target_already_attempted_in_work');
          if(request.delegation&&(request.delegation.excludedTexts.includes(String(a.text).trim())||(target.platform==='bilibili'?request.delegation.excludedVideos.includes(target.bvid):request.delegation.excludedPosts.includes(target.post.postId))))throw Error('task_previous_comment_excluded');
          const draft=comments.prepare(target,a.text,raw);drafts.set(draft.id,draft);
          saveJson(latestPath,{jobId,draft});result={draftId:draft.id,target:draft.target,text:draft.text,published:false};break;
        }
        case 'comment.latest':{
          if(request.delegation)throw Error('task_new_targets_only');
          const last=recentDraft();
          if(!last||!readOnly&&Date.now()-Date.parse(last.draft.at)>86400000)throw Error('comment_recent_draft_missing');
          const d=last.draft;drafts.set(d.id,d);
          result={draftId:d.id,target:d.target,text:d.text,publication:readJson(join(taskFolder,'drafts',d.id+'.write.json'),{state:'not_sent'}),historicalReceipt:true};break;
        }
        case 'comment.publish':{
          const draft=drafts.get(a.draftId);if(!draft)throw Error('comment_draft_not_current');
          if(publicationAuthority(request.ownerText,draft.target.platform).blocked)throw Error('task_readonly_scope');
          if(replyBudget){
            const limit=replyBudget[draft.target.platform]??0;
            if(!draft.target.replyTo||!Number.isSafeInteger(limit)||limit<1)throw Error('comment_reply_scope');
            const used=publicationClaims(folder).filter(p=>p.platform===draft.target.platform&&p.result?.state!=='not_sent'&&p.draftId!==draft.id);
            if(used.length>=limit)throw Error('comment_reply_budget_spent');
          }
          if(receipts.some(r=>{const old=drafts.get(r.result?.draftId);return r.tool.name==='comment.publish'&&r.result?.state==='approval_rejected'&&old&&targetKey(old.target)===targetKey(draft.target);}))return {state:'approval_rejected',platform:draft.target.platform,draftId:draft.id,published:false};
          // Claims bind a target within this owner task, not an entire platform.
          // Changing the draft cannot bypass an uncertain send to that target.
          const identity=targetKey(draft.target);
          const ledgerPath=join(folder,'publication-'+draft.target.platform+'-'+createHash('sha256').update(identity).digest('hex').slice(0,24)+'.json');
          const legacy=readJson<any>(join(folder,'publication-'+draft.target.platform+'.json'),null);
          if(legacy){const old=readJson<CommentDraft|null>(join(taskFolder,'drafts',legacy.draftId+'.json'),null);if(!old)throw Error('comment_legacy_claim_unresolved');if(targetKey(old.target)===identity){if(old.id===draft.id&&legacy.result)return legacy.result;throw Error('comment_target_already_attempted');}}
          const prior=readJson<any>(ledgerPath,null);
          if(prior){
            if(prior.draftId===draft.id&&prior.result)return prior.result;
            if(prior.result?.state!=='not_sent')throw Error('comment_already_attempted');
            saveJson(ledgerPath+'.attempt-'+prior.draftId+'.json',prior);published.delete(identity);
          }
          if(published.has(identity))throw Error('comment_target_already_attempted');
          const bScope=/B站|b站|哔哩|视频|BV[0-9A-Za-z]{10}/.test(request.ownerText),tScope=/同花顺|股吧|股票.{0,8}(?:帖|评)|社区/.test(request.ownerText);
          const latest=readJson<any>(latestPath,null);
          const explicitRecent=latest?.draft.id===draft.id&&(authority.allowed||/刚才|这条|发出去|发布它/.test(request.ownerText));
          if(!(draft.target.platform==='bilibili'?bScope:tScope)&&!explicitRecent&&!targets.has(targetKey({...draft.target,replyTo:undefined})))throw Error('comment_platform_scope');
          const specifiedVideos:string[]=request.ownerText.match(/BV[0-9A-Za-z]{10}/g)??[];
          if(draft.target.platform==='bilibili'&&specifiedVideos.length&&!specifiedVideos.includes(draft.target.bvid))throw Error('comment_owner_target_mismatch');
          const specifiedStocks:string[]=request.ownerText.match(/\b\d{6}\b/g)??[];
          if(draft.target.platform==='tonghuashun'&&specifiedStocks.length&&!specifiedStocks.includes(draft.target.post.stock.code))throw Error('comment_owner_target_mismatch');
          const permission=request.qualityVersion===3?permissions.request(draft,jobId,request.channel??'qq'):await permissions.authorize(draft,jobId,request.channel??'qq',signal,options.onApproval);
          signal.throwIfAborted();
          if('state'in permission&&permission.state==='pending')return {state:'approval_pending',approvalId:permission.approvalId,platform:draft.target.platform,draftId:draft.id,published:false};
          if(!permission.allowed)return {state:'approval_rejected',platform:draft.target.platform,draftId:draft.id,published:false};
          saveJson(ledgerPath,{draftId:draft.id,target:draft.target,state:'claimed',ownerMessageIds:request.incomingIds});published.add(identity);
          const r:any=await comments.publish(draft.id,new Set([draft.id]));
          if(!r)throw Error('comment_receipt_missing');
          result={state:r.state,visibility:r.state==='observed'?'role_account_readback':'unconfirmed',commentId:r.accepted?.commentId??null,url:r.accepted?.url??(draft.target.platform==='tonghuashun'?draft.target.post.url:null),text:draft.text,error:r.error??null};
          saveJson(ledgerPath,{draftId:draft.id,target:draft.target,result});break;
        }
        case 'comment.verify':{
          if(!drafts.has(a.draftId))throw Error('comment_draft_not_current');
          const attempts=verificationAttempts.get(a.draftId)??0;
          const ms=readbackWaitMs[attempts];
          if(ms===undefined)throw Error('comment_readback_exhausted');
          verificationAttempts.set(a.draftId,attempts+1);
          if(ms)await (dependencies.wait??((ms,s)=>delay(ms,undefined,{signal:s})))(ms,signal);
          const r=await comments.verify(a.draftId);
          result={draftId:a.draftId,state:r.state,visibility:r.state==='observed'?'role_account_readback':'unconfirmed',checkedAt:r.checkedAt,previouslyObserved:r.previouslyObserved,commentId:r.accepted.commentId,url:r.accepted.url??r.draft.target.post?.url??null,text:r.draft.text,error:r.error??null};
          recordPublicationReadback(readsParent?join(taskFolder,'jobs',readsParent):folder,result);break;
        }
        case 'task.status':result=status();break;
        case 'task.cancel':throw Error('chat_task_cancelled');
        default:throw Error('chat_tool_unavailable');
      }
      return result;
    };
  return {receipts,drafts,quotes,readOnly,recovering,requirePlan,authority,previousPublications,earlierSameTaskReads,
    discussionRoutes:()=>discussionRoutes([...earlierSameTaskReads,...receipts],continued?.visitedPages??[]),
    caughtUpWithDiscussion:()=>caughtUpWithDiscussion([...earlierSameTaskReads,...receipts],continued?.visitedPages??[]),
    progress,readbackStates,nextPendingRead,execute,get plan(){return plan;},get planNeedsRevision(){return requirePlan?planNeedsRevision:undefined;}};
}
