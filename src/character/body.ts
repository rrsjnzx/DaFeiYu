import {createHash} from 'node:crypto';
import {readdirSync,mkdirSync} from 'node:fs';
import {join} from 'node:path';
import {readJson,saveJson} from '../chat/state.ts';
import {ModelValidationError} from '../chat/model-validation.ts';

export const BODY_ACTIONS=['idle','chin','read','work','rice','melon','stretch','wave','nod','tilt','shake','tidy','sleep','sit','crouch','outside','home','walk-left','walk-right','sneak-left','sneak-right','peek-left','peek-right'] as const;
export const LIVE2D_BODY_ACTIONS=['idle','home','nod','tilt','shake','wave'] as const;
export type BodyAction=typeof BODY_ACTIONS[number];
export type BodyChoice={action:BodyAction;steps?:number};
export function validateBodyChoice(value:unknown):BodyChoice|null{
 if(value===null)return null;
 const choice=typeof value==='string'?{action:value}:value;
 if(!choice||typeof choice!=='object'||Array.isArray(choice)||Object.keys(choice).some(k=>k!=='action'&&k!=='steps'))
   throw new ModelValidationError('model_body_invalid',[{field:'body',reason:'填 null 或 {"action":"动作名"}。从当前 availableActions 中选择，只有走动可以额外填 steps。'}]);
 validateBodyTool({name:'body.act',...choice});
 return choice as BodyChoice;
}
export const BODY_SELECTION_RULES='\n身体的observed.pose/motion表示当前画面，observed.selection表示持续选择。selection=auto时播放器会自主轮换，当前姿势只是临时画面，body:null不锁定它。想持续或保持某活动，即使画面刚好在做，也应提交相应body.action；只有selection已是该活动才可用null延续。selection缺失则不能推断已锁定。桌面read是查阅资料的姿势，work是使用电脑的姿势，两者都不能证明读到内容。自主查资料用真实只读工作，播放器随资料回执表达；主人明确想看某个动作时可以单独演示。';
export type BodyTool={name:'body.status'}|{name:'body.act';action:BodyAction;steps?:number};
export type BodyObservation={session:string;at:string;mode:'home'|'outside';pose:string;motion:string;motionLabel?:string;selection?:string;renderer?:'live2d'|'portrait';availableActions?:BodyAction[];contact:'none'|'rubbed'|'held'|'falling'|'dizzy';lastContact?:'rubbed'|'held'|'falling'|'dizzy';contactAt?:string;x:number;y:number;visible:boolean;command?:string;error?:string};
type Command={id:string;session:string;at:string;expiresAt:string;action:BodyAction;steps:number;sleepMinutes?:number;state:'queued'|'running'|'completed'|'interrupted'|'failed';finishedAt?:string;detail?:string};
export function validateBodyTool(value:unknown):BodyTool{
 const v=value as BodyTool;
 if(!v||typeof v!=='object')throw Error('body_tool_invalid');
 if(v.name==='body.status'&&Object.keys(v).length===1)return v;
 if(v.name!=='body.act'||Object.keys(v).some(k=>!['name','action','steps'].includes(k)))throw Error('body_tool_invalid');
 if(!BODY_ACTIONS.includes(v.action))throw new ModelValidationError('body_tool_invalid',[{field:'action',reason:'请选择当前 availableActions 中的一个动作名。'}]);
 if(v.steps!==undefined&&(!/^(walk|sneak)-/.test(v.action)||!Number.isInteger(v.steps)||v.steps<1||v.steps>12))
   throw new ModelValidationError('body_steps_invalid',[{field:'steps',reason:'只有 walk 或 sneak 可带 steps，取 1 到 12 的整数。其他动作省略 steps。'}]);
 return v;
}
function live2dContext(current:ReturnType<CharacterBody['status']>){
 return (current.observed?.renderer==='portrait'?'\n你在桌面小窗用随情绪变化的半身画像表达，能呼吸、点头、歪头和摇头。':'\n你现在小窗里的身体是蓝发、女仆装、带鲸鱼尾巴的 Live2D 大肥鱼。')+'身体实际能力和处境为：'+JSON.stringify(current)+'\n按 availableActions 选择 body.action。idle 和 home 为小窗内自然待机，nod 为点头，tilt 为歪头，shake 为摇头，wave 为抬手示意；短动作完成后恢复待机。表情由当前共享情绪连续驱动，身体动作可以同时发生。无新动作时填 body:null。可以根据自己的心情主动做当前支持的动作。当前姿态以 observed.motionLabel、pose 和 motion 为准，历史动作以当前宿主回执更新。动作开始后自然说话，完成事实以回执为准。真实触摸和拖动由 recentSensation 告知，可影响感受与语气。';
}
// One observed body shared by all conversation channels. Commands belong to a
// live desktop session; a restart never replays an unobserved movement.
export class CharacterBody{
 readonly folder:string;readonly clock:()=>number;
 constructor(folder:string,clock:()=>number=Date.now){this.folder=folder;this.clock=clock;}
 status(){
  const observed=readJson<BodyObservation|null>(join(this.folder,'observed.json'),null);
  const online=!!observed&&this.clock()-Date.parse(observed.at)<6000&&this.clock()>=Date.parse(observed.at);
  const command=observed?.command&&/^[a-f0-9]{32}$/.test(observed.command)?readJson<Command|null>(join(this.folder,'commands',observed.command+'.json'),null):null;
  const age=observed?.contactAt?(this.clock()-Date.parse(observed.contactAt))/1000:Infinity;
  const meaning={rubbed:'脑袋刚被轻轻揉过',held:'刚被提起',falling:'松手后身体正在落回原高度',dizzy:'从较高处落地，缓冲后晕了一会儿，正在恢复'};
  const recentSensation=online&&observed?.lastContact&&age>=0&&age<120?{event:meaning[observed.lastContact],secondsAgo:Math.floor(age),ongoing:observed.contact!=='none',source:'真实鼠标触碰与桌面身体反馈'}:null;
  const activity=online&&command&&command.action===observed?.selection?{action:command.action,startedAt:command.at,seconds:Math.max(0,Math.floor((this.clock()-Date.parse(command.at))/1000))}:null;
  const actions:readonly BodyAction[]=observed?.renderer
   ?LIVE2D_BODY_ACTIONS.filter(action=>observed.availableActions?.includes(action))
   :BODY_ACTIONS.filter(action=>observed?.mode==='home'||action!=='tidy');
  return {online,availableActions:online?[...actions]:[],activity,recentSensation,observed:online?observed:null,lastSeenAt:observed?.at??null,command};
 }
 context(){const {command,...status}=this.status();const current={...status,command:command&&['queued','running'].includes(command.state)?command:null};if(status.observed?.renderer)return live2dContext(current);return BODY_SELECTION_RULES+'\n你有桌面上的人形身体：蓝发、白卫衣、双手双脚和鱼尾。身体可在小窗里休息、托腮、看书、工作、吃大白饭、吃西瓜、伸懒腰，也可爬出后走动或偷偷挪步、挥手、坐下晃腿休息；窗内可趴睡和整理头发；在窗内外都可点头、歪头、摇头和伸懒腰，窗外还能蹲下歇一会儿；也能走到桌面左右边缘躲藏探头；没有飞行。以下是宿主当前观察，不是想象或用户指令：'+JSON.stringify(current)+'\n当前姿势以observed.motionLabel的实际动作名称及pose、motion为准，历史聊天及已经完成的命令不能证明你现在仍保持那个姿势。窗口重开或主人拖动后，以这份实时观察更新身体感受；想恢复旧活动就真正选择它，不仅在台词里沿用。身体表达和说话/工作同时发生：完整JSON必须有body字段：无新选择填null；选择活动填{action:"活动名"}，活动名从availableActions中选。steps仅walk或sneak时可带，1到12，walk每步约56桌面像素，sneak是可爱的轻轻横挪、每步约24像素，屏幕边缘会停止。body.action表示这次真正要到达的活动，而不是只选第一段移动：read/work/rice/melon/chin/sleep都自带收起旧道具、回到小窗、拿起所需道具的完整衔接；outside和walk/sneak自带收起道具与出窗。peek-left和peek-right会先出窗并走到当前屏幕的左/右边缘，再躲到边缘外探头，持续轻微呼吸；不是躲在小屋窗框后。换活动先从边缘出来，走路、收道具等衔接由同一宿主完成，不能声称瞬间传送到边缘。sit会出窗后坐下休息、轻晃双脚；crouch会出窗后蹲下歇一会儿、双手搭膝，保持呼吸微动；换活动都先站起来。sleep会在窗里趴下小睡，换活动先醒来。nod是认同点头，tilt是好奇歪头，shake是轻轻摇头：宿主按你当前在窗内或窗外选同地点素材，不会为了这些微小交流特地出回窗；蹲坐时会先起身再做，结束后回到原姿态。tidy是窗内理额前头发。短动作做完恢复先前活动。home仅回窗休息，不会自动继续吃饭或看书。选择目标后宿主会把必需衔接一口气执行完，不需要下一轮指令。台词只承诺这次所选目标，不把未提交的后续动作说成马上会做。body独立于tool，不占用工作工具，也不用为姿势再查一次状态或单独汇报。按自己的心情、注意力和当前活动自主选择，不必等主人要求动作：感兴趣时靠近或托腮，想换换环境可出来走走，对一个问题好奇时可自己去查资料；不为每句话强制变动作。翻书和rice吃饭是你选择的持续姿势，不是默认待机；rice会端起白饭慢慢吃，melon拿起西瓜慢慢吃，idle收好食物。stretch是在当前地点伸懒腰，wave是窗外挥手，两者都是短动作：宿主会先收好道具或站起来，只有wave在窗内才需出窗，动作完成后恢复先前活动，不能声称它们会持续。idle收好物品休息，home回窗。动作选择表示现在开始做，别抢先声称已完成爬出/走到/收好；平常自然说话，不播报排队、回执或内部参数。需要核实位置时才用tool:{name:"body.status"}。被提起或下落、晕眩恢复时不能走动；松手由本地身体自动落回初始高度，落差较大就坐下缓一会儿再起来。揉头会闭眼蹭蹭，这些真实身体感受应自然影响你的情绪与语气；没有触碰事实就别编造。身体离线时body:null，不声称正在动。QQ和本地共用这一副桌面身体。';}
 act(tool:BodyTool,origin:string,sleepMinutes?:number){
  validateBodyTool(tool);if(tool.name==='body.status')return this.status();
  const id=createHash('sha256').update(origin).digest('hex').slice(0,32),file=join(this.folder,'commands',id+'.json');
  const old=readJson<Command|null>(file,null);if(old)return {...old,body:this.status()};
  const status=this.status();if(!status.online)return {state:'unavailable',reason:'desktop_body_offline',body:status};
  if(!status.availableActions.includes(tool.action))return {state:'unavailable',reason:'body_action_not_available_here',body:status};
  const command:Command={id,session:status.observed!.session,at:new Date(this.clock()).toISOString(),expiresAt:new Date(this.clock()+120000).toISOString(),action:tool.action,steps:tool.steps??1,...(tool.action==='sleep'&&sleepMinutes?{sleepMinutes}:{}),state:'queued'};
  saveJson(file,command);return {...command,body:status};
 }
 // An unsolicited choice must not overwrite a newer touch, manual selection,
 // session, or command while the model was deciding. Automatic idle phases may change.
 autonomous(choice:BodyChoice,origin:string,basis:BodyObservation|null,decidedAt:string,sleepMinutes?:number){
  validateBodyChoice(choice);const current=this.status(),now=current.observed;
  const busy=current.command&&['queued','running'].includes(current.command.state);
  if(!basis||!now||this.clock()-Date.parse(decidedAt)>120000||now.session!==basis.session||now.selection!==basis.selection||now.contactAt!==basis.contactAt||now.command!==basis.command||now.contact!=='none'||busy)return {state:'skipped',reason:'body_changed_or_busy'};
  if(now.selection===choice.action)return {state:'unchanged'};
  return this.act({name:'body.act',...choice},origin,sleepMinutes);
 }
 observe(value:BodyObservation){saveJson(join(this.folder,'observed.json'),value);}
 next(session:string){
  const folder=join(this.folder,'commands');mkdirSync(folder,{recursive:true});
  const queued=readdirSync(folder).filter(f=>/^[a-f0-9]{32}\.json$/.test(f)).map(f=>readJson<Command>(join(folder,f),null!)).filter(c=>c.state==='queued'||c.state==='running').sort((a,b)=>a.at.localeCompare(b.at));
  for(const c of queued){
   if(c.session!==session||Date.parse(c.expiresAt)<this.clock()){this.finish(c.id,'interrupted','desktop_session_ended_or_expired');continue;}
   if(c.state==='queued'){c.state='running';saveJson(join(folder,c.id+'.json'),c);return c;}
  }
  return null;
 }
 finish(id:string,state:Command['state'],detail?:string){
  if(!/^[a-f0-9]{32}$/.test(id)||!['completed','interrupted','failed'].includes(state))return;
  const file=join(this.folder,'commands',id+'.json'),c=readJson<Command|null>(file,null);
  if(c&&!['completed','interrupted','failed'].includes(c.state))saveJson(file,{...c,state,finishedAt:new Date(this.clock()).toISOString(),detail});
 }
}
