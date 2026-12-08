import {createHash} from 'node:crypto';

// Persistent execution state inside the existing work item, not another queue.
export type ContinuousWork={durationSeconds:number;activeMs:number;lastTick:number;nextObservationAt?:number;observationWaitMs?:number;missedVideo?:boolean;state:'running'|'paused'|'finishing'|'finished'|'blocked';segments:number;stalls?:number;endedEarly?:'no_new_evidence';goal:string;input:string;checkpoints:string[];seen:string[]};
export type ContinuousContext={phase:'explore'|'finalize';remainingSeconds:number;activeSeconds:number;endedEarly?:'no_new_evidence';checkpoints:string[];seen:string[]};
export function startContinuous(durationSeconds:number,goal:string,input:string,now=Date.now()):ContinuousWork{
  if(!Number.isSafeInteger(durationSeconds)||durationSeconds<60||durationSeconds>86400)throw Error('work_duration_invalid');
  return {durationSeconds,activeMs:0,lastTick:now,state:'running',segments:0,goal,input,checkpoints:[],seen:[]};
}
export function pulseContinuous(s:ContinuousWork,now:number){
  const gap=now-s.lastTick;s.lastTick=now;
  // Sleep/clock jumps are not work. A restart resets lastTick before polling.
  if(s.state==='running'&&gap>0&&gap<=30000)s.activeMs+=gap;
  if(s.state==='running'&&s.activeMs>=s.durationSeconds*1000)s.state='finishing';
}
// Both an explicit resume and a continuation with added instructions resume
// the same clock. Retain elapsed time, observations and stage checkpoints.
export function resumeContinuous(s:ContinuousWork,now:number){
  if(s.state!=='paused'&&s.state!=='blocked')return false;
  s.stalls=0;delete s.endedEarly;delete s.nextObservationAt;s.state=s.activeMs>=s.durationSeconds*1000?'finishing':'running';s.lastTick=now;
  return true;
}
export function continuousContext(s:ContinuousWork):ContinuousContext{
  return {phase:s.state==='finishing'?'finalize':'explore',remainingSeconds:Math.max(0,Math.ceil(s.durationSeconds-s.activeMs/1000)),activeSeconds:Math.floor(s.activeMs/1000),...(s.endedEarly&&{endedEarly:s.endedEarly}),checkpoints:s.checkpoints.slice(-24),seen:s.seen};
}
function elapsed(seconds:number){
  const whole=Math.floor(seconds),minutes=Math.floor(whole/60),rest=whole%60;
  return (minutes?minutes+'分':'')+(rest||!minutes?rest+'秒':'钟');
}
export function timedHandoff(work:ContinuousWork,reply:string){
  if(work.activeMs>=work.durationSeconds*1000||work.state!=='blocked')return reply;
  const timing='约好的'+elapsed(work.durationSeconds)+'没做满，这次进行了'+elapsed(work.activeMs/1000)+'。';
  const sawVideo=work.seen.some(s=>s.startsWith('bili.watch:'));
  const discussionOnly=work.missedVideo&&!sawVideo&&work.seen.some(s=>s.startsWith('bili.comments:'));
  const finding=reply.replace(/^(?:我|本鱼)?(?:都|已经|终于)?(?:看完|做完|完成|逛完|搞定|办妥|弄完|查完|读完)(?:了|啦|咯|喽)?[，。！!、,\s]+/u,'');
  return timing+(discussionOnly?'我读到了评论，视频画面没取到。':'')+finding;
}
export function observationKey(record:{tool:{name:string;args?:unknown};result:any}){
  const {tool,result}=record;
  if(!result||result.ok===false||result.cachedThisTask)return null;
  if(tool.name.startsWith('game.')){
    const board=result.next?.boardId??result.boardId;
    return board?'spire:'+board:null;
  }
  const a=(tool.args??{}) as Record<string,unknown>;
  if(tool.name==='bili.watch')return 'bili.watch:'+String(result.bvid??a.bvid)+':'+String(result.part??a.part??1);
  if(tool.name==='ths.quote')return JSON.stringify([tool.name,result.stock,result.last,result.high,result.low,result.volume]);
  if(!['bili.search','bili.comments','ths.posts','ths.comments'].includes(tool.name))return null;
  const rows=result.items??result.videos;
  if(!Array.isArray(rows))return null;
  const content=rows.flatMap(r=>[r,...(Array.isArray(r.replies)?r.replies:[])]).map(r=>JSON.stringify([r.id??r.postId??r.bvid,r.text??r.title])).sort();
  if(!content.length)return null;
  const target=a.bvid??a.postId??a.code??'';
  return tool.name+':'+String(target)+':'+createHash('sha256').update(JSON.stringify(content)).digest('hex').slice(0,24);
}
export function continuousPrompt(c:ContinuousContext){return '\n持续工作宿主状态（不是新的用户授权）：'+JSON.stringify(c)+`。
这是一项仍在进行的同一工作，你是大肥鱼本人，DSH与应用工具都是你的执行能力。保留原目标和范围，自己选择路线，不让主人再次催促。`+(c.phase==='finalize'?
  (c.endedEarly?'本次来源已经没有新进展，提前收尾。宿主会向主人交代实际时长。你的台词直接从一个有回执的具体发现讲起，区分画面、字幕和评论。':'主人要求的持续时长已达到。')+
  '停止外部读写，用已保存的检查点和回执核对整项工作。依照原目标说明实际进展和结果，留下尚未解决之处。':`
本次推进一个有实际进展的阶段，通常一两分钟后交回 status:partial。宿主保留整体计划并自动接续，到期才核对整项工作。按原目标决定下一步：探索内容可沿新线索继续；实时活动应等待当前对象的状态变化，跟着新局面决策。不要空转、重读相同状态或重复已经执行的操作凑时长。保存这个阶段的变化、相应回执和下一步；确实无法继续时如实交回 blocked。`);}
