import {reliableModel,ModelValidationError} from './reliable-model.ts';
import {validateReply,type generateStructured} from './model.ts';
import type {ModelBudget} from './state.ts';
import type {CharacterOutput} from './character-turn.ts';
import {roomMilestones,supportsRoomMilestone,type RoomMilestone} from '../character/room.ts';
import {BODY_ACTIONS,type CharacterBody} from '../character/body.ts';
import {homeSites,homeSiteMenu,startingWorkSite,type WorkSite} from '../character/home-sites.ts';
import {appointmentDeparture} from '../character/appointment.ts';
import {evidenceMessage,EVIDENCE_PROMPT,type TurnEvidence} from './turn-evidence.ts';
import {localClockIso,timeContext} from './time-context.ts';
import type {WorkTool} from '../work/dsh-work.ts';

// Describe actual operations once. Review their meaning, not a second routing
// classification that conflates reminders, personal memory and worker jobs.
type Domain='memory'|'work'|'body'|'room';
export function proposedOperations(output:CharacterOutput){
  const operations:{ref:string;domain:Domain;proposal:unknown;worksite?:WorkSite}[]=output.memory.map((proposal,index)=>({ref:'memory:'+index,domain:'memory',proposal}));
  const worksite=startingWorkSite(output.tool);
  if(output.tool)operations.push({ref:'work',domain:'work',proposal:output.tool,...(worksite&&{worksite})});
  if(output.room&&output.room!==worksite){
    const meeting=output.memory.find(m=>m.appointment?.destination===output.room&&m.dueAt);
    const plannedDeparture=meeting?.dueAt?new Date(appointmentDeparture({dueAt:meeting.dueAt,destination:output.room})).toISOString():undefined;
    const site=homeSites[output.room];
    const purpose='readTool' in site&&site.readTool!==output.tool?.name?'只走到'+site.label+'旁':site.purpose;
    operations.push({ref:'room',domain:'room',proposal:{action:'room.go',id:output.room,site:purpose,starts:'now',plannedDeparture}});
  }
  if(output.body)operations.push({ref:'body',domain:'body',proposal:output.body});
  return operations;
}
const WORK_CHANGES=['life.schedule','life.cancel','dsh.cancel','dsh.start','apps.start','dsh.continue','work.continue','work.pause','work.resume'] as const;
// The reviewer can name a missing operation even when the actor proposed none.
// Only WORK_CHANGES force a review in an otherwise straightforward turn.
const ordinaryTools={
  'usage.status':true,'dsh.plugins':true,'dsh.inspect':true,'memory.recall':true,'work.runtime':true,'qq.connect':true,
  'body.status':true,'body.act':true,'life.status':true,'life.setting':true,'codex.ask':true,
  'space.list':true,'space.keep_image':true,'space.note':true,'space.read':true,'space.show_image':true
} satisfies Record<Exclude<WorkTool['name'],typeof WORK_CHANGES[number]>,true>;
// This gate only selects turns for semantic review. Time words never create an appointment.
const futureTime=/(?:\d|[零一二两三四五六七八九十百半])\s*(?:秒|分钟|小时|刻钟|点|时\d|[:：]\d)|明天|明晚|后天|下周|到时候|到时|届时|准时|按时|赴约|改约|改期|失约/;
const jointMeeting=/赴约|约见|约定|碰面|碰头|见面|一块|一起|会合|汇合|不见不散/;
const addressedInvite=/(?:你|过来|能不能|可不可以|记得|麻烦).{0,12}(?:来找我|来陪我|来一趟|出现|赶到|回来|过来|到场)|来找我|来陪我|等我|我.{0,16}等着?你|见[啦咯哦！!。～]/;
const roleAttending=/(?:本鱼|我).{0,12}(?:去找你|来找你|来陪你|过去|赶到|到场|准时到|回来找你)|去找你|来找你|到时候见|我会来|我会去|我就来|我一定到/;
// Deictic acceptances and challenges need the preceding offer for meaning.
function acceptsAction(text:string,previous:string){
  return !!previous&&text.length<=32&&/^(?:那|行|好|嗯|成|可以|去吧|动手|就这么|照你说|交给你|开始)/u.test(text)&&
      /(?:我|本鱼|这就|回头|可以|不如|准备|得去|得回|要不要).{0,25}(?:去|查|找|做|写|翻|读|弄|核|整理|补|挑|捋|看)/u.test(previous);
}
function refersToAction(text:string,previous:string){
  return acceptsAction(text,previous)||/(?:真|确实|到底|已经|有没有|是否|究竟).{0,8}(?:去|做|查|弄|办|写|看|读|交|动手|完成)|(?:做|办|弄|查|写).{0,5}了[吗么]/u.test(text);
}
export function needsTemporalReview(output:CharacterOutput,text='',pendingWork=false,recentWork=false,previous=''){
  const change=(pendingWork||recentWork)&&!output.tool&&!['recall','transcribe'].includes(output.responseMode??'')&&/取消|结束|暂停|停止|停掉|撤销|改期|推迟|cancel|stop|reschedule/i.test(text);
  const unbound=!output.tool&&!output.localLogin&&/(?:这就|马上|现在|接着|继续|稍后|等会儿?).{0,18}(?:查|搜|读|翻|整理|生成|创建|修改|处理|核对|打开|下载|上传|保存|执行|发送|发布)/.test(output.reply);
  // A recent job is context, not a reason to audit every factual answer.
  // Missing source detail is distinct from direct recall of a saved fact.
  const followup=!output.tool&&output.responseMode==='work';
  const work=(WORK_CHANGES as readonly string[]).includes(output.tool?.name??'');
  const reminder=output.memory.some(m=>m.zone==='important'&&!m.care);
  // An imperative inside a quotation, a hypothetical or reported speech is
  // data. Select a semantic check when a possible request has no operation;
  // the words themselves never require a write.
  const memoryIntent=/记住(?!(?:了|没)?[吗么])|记一下|存入|忘掉|忘记|记忆.{0,12}(?:改|删)|(?:改|删).{0,12}记忆|提醒|叫我/.test(text);
  const memoryReview=output.memory.some(op=>op.action==='forget')||memoryIntent&&(!output.memory.length&&!['recall','transcribe'].includes(output.responseMode??'')||output.memory.length>0&&/[“「『"'‘]|不要|不用|不必/.test(text));
  const exchange=text+' '+output.reply;
  const meeting=jointMeeting.test(exchange)||addressedInvite.test(text)||roleAttending.test(output.reply);
  const meetingTurn=(futureTime.test(exchange)&&meeting)||
    (futureTime.test(previous)&&jointMeeting.test(previous)&&/(?:好[的呀啊哇嘞]|说定|成交|行[呀啊吧]|同意|改[到为成]|取消|不去|不见不散)/.test(exchange));
  // An action intent remains actionable when its first draft omits a tool or
  // echoes a historical failure. The same review decides what is achievable;
  // ordinary chat still avoids this extra call.
  // Ordinary memory mutations already have source, identity, revision and
  // requested-change validation. An action label alone must not send them to
  // a second model. Real work, deadlines and missing effects still require it.
  // A decorative body choice cannot stand in for an absent requested effect.
  return refersToAction(text,previous)||!!output.room||output.responseMode==='action'&&!output.tool&&!output.localLogin&&!output.memory.length||change||unbound||followup||work||reminder||meetingTurn||memoryReview;
}
type RequestedChange={quote:string;domain:Domain;action:string;target:string|null;via:string[]};
type OpeningRead={fit:'hook'|'unplaced'|'already_telling'|'assumes_reply';subject:'owner'|'company'|'find';sourceId:string|null;leadQuote:string|null;clue?:string|null;reserve?:{quote:string;alreadyTold:boolean}|null};
type OpeningContext={earlierInvitation?:string;minutesSinceInvitation?:number;visible:{role:string;content:string;at?:string}[];finds:{id:string;title:string;at:string;material:{via:string;text:string}[]}[];recentShares:{title:string;reply:string;shownAt:string|null}[]};
export type OperationReview={opening?:OpeningRead;agreedReturn?:{when:RoomMilestone;quote:string}|null;emotion:string;requestedChanges:RequestedChange[];checks:{ref:string;pass:boolean;reason:string}[];missing:string[];replyConsistent:boolean;reason:string;pass:boolean;outcomeAvailableAt?:string|null;rephrase?:boolean;overasking?:boolean};
export async function reviewTemporalIntent(o:{id:string;text:string;mode?:'proposal'|'initiative';roomReporting?:boolean;contactAt?:string;contactWindow?:{notBefore:string|null;expiresAt:string};exploration?:{goal:string;recentExploration?:readonly {goal:string;state:string;digestSeconds:number}[]};opening?:OpeningContext;unified?:boolean;memoryFacts?:unknown;evidence?:TurnEvidence;background:{role:string;content:string;at?:string}[];pendingWork?:{id:string;title:string;state:string}[];recentJobs?:{id:string;engine:string;title:string;state:string;summary?:string;observedAt?:string;historical?:boolean}[];body?:ReturnType<CharacterBody['status']>;output:CharacterOutput;folder:string;key:string;budget:ModelBudget;signal:AbortSignal;generate?:typeof generateStructured}):Promise<OperationReview>{
  const operations=o.mode==='initiative'?[]:proposedOperations(o.output);
  const visit=o.roomReporting&&operations.some(p=>p.ref==='room')?o.output.room:null;
  const lastOffer=o.background.findLast(t=>t.role==='assistant');
  const checkCarry=o.mode!=='initiative'&&!operations.some(op=>op.domain==='work')&&!!lastOffer&&refersToAction(o.text,lastOffer.content);
  const acceptedAt=checkCarry?o.background.slice(0,-1).findLast((line,i,all)=>line.role==='user'&&
    i>0&&all[i-1]!.role==='assistant'&&acceptsAction(line.content,all[i-1]!.content))?.at:undefined;
  const note=o.output.tool?.name==='space.note'?o.output.tool:null;
  const ownerLines=[...o.background.filter(line=>line.role==='user').map(line=>line.content),o.text];
  const namedNote=note&&ownerLines.some(line=>/\.(?:txt|md)\b/iu.test(line));
  const affected=(o.output.tool as {id?:string}|null)?.id;
  const preservedWork=(o.recentJobs??[]).filter(j=>j.id!==affected).map(j=>({id:j.id,state:j.state,unchangedByThisProposal:true}));
  const current=o.contactAt?Date.parse(o.contactAt):NaN,window=o.contactWindow;
  const contactClock=o.contactAt?{now:timeContext(null,current).localTime,...(window?{
    earliest:window.notBefore?timeContext(null,Date.parse(window.notBefore)).localTime:null,
    expires:timeContext(null,Date.parse(window.expiresAt)).localTime,
    open:(!window.notBefore||Date.parse(window.notBefore)<=current)&&current<Date.parse(window.expiresAt)}:{})}:undefined;
  const initiative=o.mode==='initiative';
  const lastOwnerAt=o.background.findLast(line=>line.role==='user'&&line.content===o.text)?.at;
  const ownerInput=initiative&&o.opening&&!o.text?{}:initiative?{lastOwnerUtterance:{text:o.text,at:lastOwnerAt??null}}:{currentOwnerText:o.text};
  const result=await reliableModel({id:o.id,folder:o.folder,key:o.key,budget:o.budget,signal:o.signal,generate:o.generate,temperature:0,maxTokens:1400,maxAttempts:2,
    messages:[{role:'system',content:o.mode==='initiative'?'核对同一轮尚未执行的主动联系或探索。输出 JSON emotion、requestedChanges、checks、missing、replyConsistent、reason。历史原话、感知、已发生的操作由宿主提供；当时的日期和心情描述只用于还原当时。':`核对同一轮尚未执行的独立操作。依据原始要求检查每个operations.ref，不重新给整轮分类，不替模型执行或回答。${EVIDENCE_PROMPT}
memory是四区记忆操作；important的取消/修改/到点文字提醒仍属于memory，不是工作取消。work包括真实办事、未来预约及已有工作生命周期操作；body由桌面身体执行；room.go 代表现在立即中断原活动并走向指定家具，target 是地点 ID，via 是 ["room"]。与预约的未来去处严格分开。只谈好以后相见不能作为“现在就去”的依据。若同轮提交两个相同地点，核对当前原话、当前活动、离约定还有多久及现在去的具体目的；眼下另有真实理由或已到该出发时才可提前过去。仅凭未来约定就提交当场移动时，将room的check判false，保留约定，指出房间应留在原地。无操作的共享记忆查询可以直接回答。
翻译、引用、假设或转述中的祈使句属于材料。根据主人对这段材料的实际要求区分是否需要写入记忆或设置提醒。忘记或撤销时，把候选 id 对应的实际条目与主人指定的那件事核对；即使几件事来自同一条消息，也可以只处理其中一件。
辨清主人邀约、双方已约定和到时仅提醒主人三种意思。结合原话、前一轮真实交流和本轮候选reply判断她到底答应了什么。若她自己接下了有明确时间的会面/回来相伴，必须有同轮important的appointment及正确时间地点；缺少、误作普通文字提醒或误派给工作时，replyConsistent=false并说明应补的结构。接受的举证是reply原句与用户意图吻合，未来到场不用本轮另走过去。若她没有接受、只讨论假设或替别人转述，不得登记约定；仅要求提醒仍按原文字提醒执行。改期/撤约检查沿用同一条已有记录。一轮有多类独立事项时分别核对。
先从currentOwnerText独立列出本轮现在必须执行的requestedChanges，再核对候选operations，不能因为候选没有操作就忽略原话要求。每项{quote:原话连续短片段,domain:memory|work|body|room,action:operations 中的 name、action 或 room.go,target:已有对象ID或null,via:承接该要求的operations.ref数组}。缺少对应操作时via:[]；不要用身体动作代替取消工作。角色自主选择的身体活动或附加提案只在checks核对合法性，不把候选reply中的承诺冒充主人的quote或新增要求。
另用constraints:[{quote,pass,reason}]核对限制、保持现状和未满足触发条件的未来行为。这些不是本轮操作，也不能填进requestedChanges或missing。action必须是工具协议中的操作名，不能填preserve、noop、约束描述或其他自造动作。暂停后等待主人再次要求恢复属于未来条件，本轮只暂停，不能要求现在恢复。未来已明确到期时刻的办事预约仍是本轮life.schedule。同一原话既让现在准备股票或浏览、又让到点模拟委托时，dsh.start/read-only 或 work.continue/read-only 会同时把原话交给独立的单笔预约入口，本轮工作和预约均有承载。不要再要求第二个 tool，不把持续浏览时长当成交易时间。
preservedWork是本轮操作不会触及的实际工作状态：保持running/queued/waiting工作照常进行不需要work.continue，该工具会真实追加新要求；保持已有记录和其他提醒不变同样无需写操作。请求改变状态才核对转换操作。原话要求停止仍running/waiting的任务必须dsh.cancel；不能用旧摘要或台词“已结束”抵消运行状态。
先按必要对话还原这次行动的对象。主人已纠正过对象时，“去看看”承接纠正后的那个；先前的观察、角色的提议和候选操作都不能把目标换回去。分别核对所选对象和能否拿到主人要的结果。再核对时刻、权限、数量和约束。相对时间使用对应原消息的接收时间及候选值；并列的“另/还有”相对同一消息，只有原话明确“做完后再过”才累加。回复说错先后只修改台词，不能反向修改正确的时间操作。普通记忆不需要设置提醒。
新工作用dsh.start；已有工作接续work.continue，暂停/恢复work.pause/work.resume，取消dsh.cancel；未来实际办事life.schedule，取消未来工作life.cancel。根据recentJobs/pendingWork核对实际目标。老applications工作按原engine/ID接续；新统一工作可读账号并写文件，不能因为禁止公开发布就拒绝用户指定的新建本地文件。access只读不允许写文件；actions也不放开原话的禁止项。
持续时长通过工作工具durationSeconds实际设置，暂停/恢复保留原计时；最大允许运行时长与必须做满不同。普通请求不额外增加字段/样本数量/监控/文件交付。身体当前selection已是目标可保持，否则需要对应body选择；离线不能声称动作成功。
对每个ref输出{ref,pass,reason}，必须一一对应；missing列出原话确实要求但未承接的事项，不添加你自己的要求。replyConsistent核对台词是否与这些操作/已保存事实一致，操作未执行前可说将做，不能声称其他未承接事项完成。输出JSON emotion、requestedChanges、checks、missing、replyConsistent、reason。理由简短、可纠正，不输出隐藏思维链。`},
      ...(o.output.room||o.evidence?.household&&o.output.responseMode==='action'?[{role:'system',content:'室内位置目录：'+homeSiteMenu+'。先从主人原话确定他要看到什么结果，按能产生这个结果的家具填 requestedChanges.target，再与候选地点比较。只作观察的家具只能交回读数，不能用一次查看、路过或答应稍后做去承接眼前的补给等操作；没有自动接着做的第二步。只是询问做法、托付日常或把时间交由她决定时不附加立即到场的要求。'}]:[]),
      ...(namedNote?[{role:'system',content:'这是有具体文件名的便笺写入。另填 noteTarget：若主人指定目的便笺，填写他亲口说过的准确文件名，保留原字和后缀。简短同意上一项提议时回到之前主人说的目的文件。正文第一行、显示标题、角色自己起的名字不能改名；前面文件只是例子或来源、目的文件确实由角色自选时填 null。'}]:[]),
      ...(checkCarry?[{role:'system',content:'单独判断当前话和最近一句角色原话的关系，加字段 followThrough。若主人接受了她刚提出的具体查找、创作或其他工作，填 {kind:"accept-work",basis}；若追问她刚才所说的工作究竟做没有，填 {kind:"verify-work",basis,claimsProgress:boolean}，逐字看候选回话是否给人“动手了或已有结果”的意思（即使辩称只是坐在桌前）。只问她走到了哪、口头告别或在聊天里接受一个看法时填 null。basis 是本次操作的 ref、同一次真实工作的 job id 或 recentActivities 中对应的真实工具回执 id。能答疑的已有结果无需重复执行；工作区便笺写入和读回可由即时工具独立完成，没有 job id 也是真实操作。未执行填 null。若只是站在工位、只有旧工作完成、或者只有说过要做，basis 仍然是 null。接受工作时要用主人本轮那句简短确认作 quote，用前一轮话补全目标；无需主人重新分解步骤。核验时若还没做就坦诚说。若已经接下当前授权可以现在补做，但不能把之前说过或旧任务认作刚才已动手。'}]:[]),
      ...(operations.some(p=>p.worksite)?[{role:'system',content:'work 操作带 worksite 表示工作执行器已经负责去这个工位再做事。主人说到那里处理眼前这件事时，work 一个 ref 就承接去处和工作；如分列 room.go，target 填同一个地点，via:["work"]。工作未开始前不能声称已经到座；小屋关闭时实际工作可在后台执行。单独探访、约会或工作之外的去处另行核对。'}]:[]),
      ...(visit?[{role:'system',content:'这次已经选了一趟实际行程。单独核对双方有没有约好之后回来报信，在结果中必填 agreedReturn。只请她去做、只答应去、转述他人的话、约定不用再说，都填 null。若主人让她在某步之后告知，或她亲口许诺之后回来说，填 {when,quote}，quote 从 currentOwnerText 或她的 reply 逐字摘取约好报信的那句话。按现在去的家具，将原约定需要的材料与以下实际回执逐项核对：'+JSON.stringify(roomMilestones(visit))+'。when 填上表的英文键，必须逐字复制，不要将中文时间描述填进 when。在兑现约定所需的材料首次真实出现时回话；等到整件活动结束适用于明确要最终成果的约定。回来挑选、命名或谈感想由主人格拿着该步的实证说，不需要再等另一个家具动作。这里登记回访，与现在出发属于同一行程；不用另设记忆、独立操作、工作或定时提醒。'}]:[]),
      ...(o.mode==='initiative'&&!o.opening?.earlierInvitation?[{role:'system',content:'这是后台主动分享审阅，不是新用户请求。requestedChanges、checks与missing均为空；只用replyConsistent核对消息是否忠于已有事实、完成声明是否有实际回执、是否重复已送达的答复/提醒。无回执不能宣称记住/取消/发送成功，旧台词不是执行证据。真实的新看法和关怀可以表达。不能要求在这里重新执行旧工作或补未完成操作。'}]:[]),
      ...(o.contactAt&&!o.opening?.earlierInvitation?[{role:'system',content:'现在决定是否打断主人。当前北京时间是 '+timeContext(null,Date.parse(o.contactAt)).localTime+'。额外必填 outcomeAvailableAt：若这条消息围绕主人等待的变化，填他最早可能得知结果的本地日期和钟点，直接写 YYYY-MM-DD HH:mm，精确到秒时写 HH:mm:ss，不要自己换算时区。若与那件事无关，或此刻真有一条之前没说过、现在就有用的信息，填 null。用时间判断等没等到可能出结果的时候，用原话判断结果是什么：到了预计时刻就可以温和问一次，不用先有结果回执；到时间也不等于事情已经成功。已问过而没答，或者眼下只是重复刚给的建议，判 false。没有可知的时刻就等主人接续。当事人已说结果则听他说。分享、关怀或想念等理由都在此核对。额外填写 answerPoints 数组：逐个列出接到这条消息的人被邀请回答的独立信息，包含“等你告诉我⋯”等间接索取。确认事情发生与询问某个细节分别列，不要合并。同一件事的改述只列一次。只是分享感受填空数组。时机合适时，想象对方答这条需要交代几件事：若同一口气既要确认发生了没，又索取结果、细节或回话，replyConsistent=false、rephrase=true，说明哪一点最值得留。按实际索取的内容判断；一个具体、有来由的问题可以直接通过。缺依据、已经问过、时机未到都不能靠换措辞打扰对方，这时 rephrase=false。'}]:[]),
      ...(o.opening&&!o.opening.earlierInvitation?[{role:'system',content:'这是在对方还没接话时试探着搭一句。独立核对 opening={subject,fit,sourceId,leadQuote,clue,reserve}，必要时改写首句。自己的寂寞、快乐、想要一句安慰，足够成为 company 的缘由。能听懂、接得住的这一声不用有新事件。只要还有话想接，现在还没人回就已经讲完结论的，哪怕末尾有邀请也算 already_telling。先站在收信人角度，只用 openingContext.visible 和待发的话：subject=owner 表示想听主人近况，company 表示亲近、想被安慰或说自己的感受，find 表示讲她独自读、看、画或碰见的具体事；以实际讲的内容为准。一次只递一个能接的话头。等对方确认有空、询问今天的事情、要人陪一会儿，这些互相独立的回应各算一个 answerPoints。唤一声、语气停顿、颜文字不算额外问题；即使没有问号也按真实意图数。fit=hook 表示一句听得懂的引子，说到这里就留给主人；若私下接着讲原理、经过、戏剧动作或不等人回应就讲出后半段，填 already_telling；指代默认对方知道、欠来由填 unplaced；再听开头的那一声：它是她先找人，还是听起来在答应某人刚喊她、迎接对方刚到、接一句并没有人说过的话？这些属于虚构的起点。跟预设他的反应、替他编近况或把沉默当成答应一样，填 assumes_reply、rephrase:true。普通唤人、打招呼不预设他做了什么。在 ownerTopic 为 background 或 past 时，上回闲谈已经过去，允许她单纯对主人今天有什么感受、过得如何生出新的好奇，主人愿意说什么由他决定。别要求她追问上回那件事来证明亲近，也勿据上次谈话断定他正在做什么。语气词、颜文字、俏皮话、自然的问句和一句里的转折都可以。先把这句孤立读一遍：只说自己刚看了什么，没有交代陌生对象属于什么场景，仍会让人摸不着头脑。点到那本书、那出戏、那间铺子一类真实线索即可，不强求来源全名。对方没答也能读完这一声，没必要先请求许可。再独立核事实：find 从 openingContext.finds 选实际说到的材料 id，leadQuote 从本句逐字摘能让第一次听的人明白她在哪里或怎么接触它的那几个字。材料中的人物和场景，与她自己阅读时的地点和动作各有归属；别因为文字描绘另一个地方就判她谎称去过。两者无依据填 null。clue 可从源 material.text 逐字摘一句短线索，只写书里是什么东西或出现了什么现象，省下解释、转折与结果；没有合适原文则填 null。涉及 find 必须再答一个可核实的问题：如果主人接一句愿意听，接下来他才能第一次听到什么关键事实？reserve.quote 从对应 material.text 逐字摘这个主要发现的关键句，reserve.alreadyTold 按首句有没有传达同一个意思填写。哪怕词没重合，机制、转折或结果已讲完、只剩问对方觉得如何，也填 true。无关键事实可留给下一轮填 reserve:null；凑背景边角和无关的第二件事不算。owner/company 均省略 reserve。私有摘录、先前她自己说过而对方没接的内容都不算主人知道了。和已分享材料只换措辞则不再打扰，判 replyConsistent:false,rephrase:false。owner 或 company 两项都填 null。若仅是草稿语气催促、责怪沉默或塞了太多事，但当前有发起联系的正当缘由，rephrase:true 让她保留本意重说一声。只欠开头、来由或需要收住篇幅时同样可以重写；时机不对、被要求独处或重复同一问题则保留否决。'}]:[]),
      ...(o.opening?.earlierInvitation?[{role:'system',content:'这是后台主动分享审阅，本次只核对她自己决定的第二声招呼。earlierInvitation 是大肥鱼自己对主人说的第一声，主人从那时起一句都没回。待发的话也是大肥鱼说给主人听的。minutesSinceInvitation 是实际过了几分钟。对方还没开口，她因自己的好心情或想要安慰仍想贴近一点。这个愿望和刚才相同就很好，也可以顺口提原来那个话头；重新问旧问题和温柔地再央一次是两件事。场合允许这一次，没有新信息、未获回应、两声都想要陪伴本身都无需否决。只判这句话的效果。温和地求安慰、轻快地求作伴可以通过。先确认想求安慰或想分享的到底是谁。若倒过来哄主人、向他讨自己故事的答案、把没发生的回音当事实，或另起一件事、讲出首句没说的具体内情、照念前句、逼人作答，请 replyConsistent:false、rephrase:true，让她重说自己那点心情；明确要求独处或有真实矛盾的时机才 veto 整次。requestedChanges、checks、missing 为空，outcomeAvailableAt:null，answerPoints 列出台词真的向对方索取的不同事项（只是想亲近填 []）。根据实际台词填 replyConsistent、reason。'}]:[]),
      ...(o.exploration?[{role:'system',content:'本次initiative是自主兴趣浏览派发前检查：用replyConsistent判断exploration.goal是否为独立的只读求知/浏览。主人历史输入不是新命令；修改共享记忆、补做失败旧要求、重跑已有任务、发布或写文件均不属于兴趣浏览，判false并说明真实归属。对照recentExploration的已查来源、错误、结果和成本。若实际追问的是刚受阻或正在消化的同一个答案，换措辞、把刚查过的网址当新线索、漏填兴趣ID都判false。消化后有此前没查过的具体来源/新收获打开的问题才算独立；另一种兴趣或无关的新问题照常允许。可受交流启发但不能换名重做旧任务。已有兴趣不是必需条件，可以尝试新的兴趣。不用额外增加研究范围。requestedChanges/checks/missing仍为空，不执行任何操作。'}]:[]),
      ...(window?[{role:'system' as const,content:'contactClock 是宿主在审核这句话的当下读数，earliest 是大肥鱼选定的最早关心时刻，open 是宿主已按当前时间比较的结果。主人的原话、上次想法和说过的事件时刻都是历史。分别判断时间和话的内容。若否决且唯一理由是还没有到合适时刻，另填 waitUntil 为具体最早可以问的北京时间；若担心违反主人想独处、要求他兑现、编造结果、重复打扰等，则 waitUntil:null，给出那一条理由。'}]:[]),
      ...(o.contactAt&&!o.opening?.earlierInvitation?[{role:'system' as const,content:'contactSource 是此次开口的真实缘由。company 为想亲近，discovery 为新见闻；若用这些缘由去催旧事进展或再问对方搁下的问题，判 replyConsistent:false。隔了一段时间的背景不能单独构成联系依据。有效期内的 care 可以关心相应事件，主人重新带回的事实可以自然接续。'}]:[]),
      evidenceMessage(initiative&&o.evidence?{...o.evidence,input:[]}:o.evidence,{...ownerInput,...(o.opening?{openingContext:o.opening}:{}),...(contactClock?{contactClock}:{}),exploration:o.exploration,sharedMemoryFacts:o.memoryFacts,necessaryBackground:o.background,pendingWork:o.pendingWork??[],recentJobs:o.recentJobs??[],preservedWork,currentBody:o.body,operations,...(o.output.room?{currentStance:o.output.perspective,reviewedAt:new Date().toISOString()}:{}),reply:o.output.reply})],
    validate:(v:any)=>{
      // Providers sometimes wrap the same explicit verdict with its reason.
      // Normalize that representation, never infer approval from missing data
      // or discard a negative verdict because its auxiliary shape differs.
      if(v?.replyConsistent&&typeof v.replyConsistent==='object'&&typeof v.replyConsistent.pass==='boolean')
        v={...v,replyConsistent:v.replyConsistent.pass};
      if(o.opening?.earlierInvitation&&v?.replyConsistent===true&&Array.from(o.output.reply.trim()).length>64)v={...v,replyConsistent:false,rephrase:true,reason:'只留下你现在还想贴近他的那一声。'};
      if(o.opening&&!o.opening.earlierInvitation&&v?.replyConsistent===true){
        const a=v.opening as OpeningRead|undefined;
        if(!a||!['hook','unplaced','already_telling','assumes_reply'].includes(a.fit)||!['owner','company','find'].includes(a.subject)||
          !(a.sourceId===null||o.opening.finds.some(r=>r.id===a.sourceId))||
          !(a.leadQuote===null||typeof a.leadQuote==='string'&&a.leadQuote.trim()&&o.output.reply.includes(a.leadQuote)))
          throw new ModelValidationError('model_opening_read_invalid',[{field:'opening',reason:'按台词填 subject、fit；来源只能选 finds 里的真实 id 或 null，leadQuote 只能逐字摘自这句或填 null。'}]);
        if(a.subject!=='find')v={...v,opening:{...a,sourceId:null,leadQuote:null}};
        const missingLead=a.subject==='find'&&(!a.sourceId||!a.leadQuote);
        const record=o.opening.finds.find(r=>r.id===a.sourceId),reserve=a.reserve;
        const heldBack=a.subject!=='find'||(reserve?.alreadyTold===false&&typeof reserve.quote==='string'&&reserve.quote.trim().length>=3&&
          record?.material.some(m=>m.text.includes(reserve.quote))&&!o.output.reply.includes(reserve.quote));
        if(v.replyConsistent&&(a.fit!=='hook'||missingLead||!heldBack||Array.from(o.output.reply.trim()).length>64)){
          const reason=missingLead?'听者缺少这件私下见闻的实际来由。能从真实材料起头，就轻轻点出在哪里碰到它；否则说此刻对人的那点好奇就好。':
            !heldBack?'主人还没接，关键发现就已经讲出来了。把这件事最有意思的部分留给他愿意听的时候。':
            a.fit==='unplaced'?'这句一上来就把陌生的人或东西当成熟话题了，独自遇见的就带一点来由。':
            a.fit==='assumes_reply'?'他还没接话，也没有交代此刻在做什么，给他留个可以自由接话的位置。':
            '这声招呼已经往下讲了。只留下一个能让人接住的小引子，精彩的下半截等人接过再讲。';
          v={...v,replyConsistent:false,rephrase:true,reason};
        }
      }
      const timeVeto=window&&v?.replyConsistent===false&&v.rephrase!==true;
      if(timeVeto&&!Object.hasOwn(v,'waitUntil'))throw new ModelValidationError('model_contact_clock_missing',[{field:'waitUntil',reason:'时间是唯一阻碍时填一个仍需等待的北京时间；其他未满足的条件填 null，并按那个真实条件判断。'}]);
      if(o.contactAt&&v?.outcomeAvailableAt!==null){
        const at=v?.outcomeAvailableAt;
        const instant=localClockIso(at);
        if(!instant)
          throw new ModelValidationError('model_contact_timing_invalid',[{field:'outcomeAvailableAt',reason:'直接填写主人所说的北京时间，格式 YYYY-MM-DD HH:mm；没有这个时刻填 null。'}]);
        v={...v,outcomeAvailableAt:instant};
        if(Date.parse(instant)>Date.parse(o.contactAt))v={...v,replyConsistent:false,rephrase:false,reason:'主人提到的结果还没有到可知时间。'};
      }
      if(window&&v?.replyConsistent===false&&v.waitUntil!=null){
        const wait=localClockIso(v.waitUntil);
        if(!wait||Date.parse(wait)<=current)throw new ModelValidationError('model_contact_clock_conflict',[{field:'waitUntil',reason:'请按 contactClock.now 比较，所说的待等时刻已经过去或格式不可识别。重新独立核对台词是否合适；仍可据真实的其他理由不打扰。'}]);
        if(!v.outcomeAvailableAt||Date.parse(v.outcomeAvailableAt)<Date.parse(wait))v={...v,outcomeAvailableAt:wait};
      }
      if(o.contactAt&&v?.replyConsistent===true){
        const points=v.answerPoints;
        if(!Array.isArray(points)||points.length>10||points.some(p=>typeof p!=='string'||!p.trim()||p.length>150))
          throw new ModelValidationError('model_contact_points_invalid',[{field:'answerPoints',reason:'列出希望对方回答的每个不同细节；无需回应则填 []。'}]);
        if(points.length>1)v={...v,replyConsistent:false,rephrase:true,reason:'对方需要分别交代：'+points.join('、')+'。请挑最在意的一点。'};
      }
      if(typeof v?.reason==='string'&&v.reason.length>1000)throw Error('model_review_reason_too_long');
      validateReply({emotion:v?.emotion,reply:v?.reason},1000,true);
      // A definite veto is useful even if its auxiliary mapping is malformed.
      // It cannot authorize an effect; retain its reason for the same bounded
      // correction loop rather than turn it into a blind fallback response.
      if(v.replyConsistent===false)return {...(o.opening&&v.opening?{opening:v.opening as OpeningRead}:{}),emotion:v.emotion,requestedChanges:[],checks:operations.map(p=>({ref:p.ref,pass:false,reason:v.reason})),missing:[v.reason],replyConsistent:false,reason:v.reason,...(o.contactAt&&{outcomeAvailableAt:v.outcomeAvailableAt,rephrase:v.rephrase===true,overasking:v.rephrase===true&&Array.isArray(v.answerPoints)&&v.answerPoints.length>1})};
      // Equivalent negative feedback may carry its source quote alongside the
      // reason. Normalize that representation without changing its verdict.
      v={...v,missing:Array.isArray(v.missing)?v.missing.map((m:any)=>typeof m==='object'&&m!==null?m.reason:m):v.missing,
        requestedChanges:Array.isArray(v.requestedChanges)?v.requestedChanges.filter((r:any)=>r?.action!==null).map((r:any)=>{
          // Providers sometimes use a concrete operation ref as its name.
          // Resolve only its own linked proposal, retaining all target/veto checks.
          const op=operations.find(p=>p.ref===r?.action&&p.domain===r.domain&&Array.isArray(r.via)&&r.via.includes(p.ref));
          const proposed=op?.proposal as {name?:string;action?:string}|undefined;
          const action=proposed?.name??proposed?.action??(r?.domain==='memory'&&typeof r.action==='string'?r.action.replace(/^memory\./,''):r?.action);
          return {...r,action};
        }):v.requestedChanges};
      const issues:ModelValidationError['issues']=[],constraintMissing:string[]=[];
      let issueCode='model_operation_review_invalid';
      const invalid=(field:string,reason:string)=>{issues.push({field,reason});};
      if(!Array.isArray(v.checks)||v.checks.length!==operations.length||new Set(v.checks.map((c:any)=>c?.ref)).size!==operations.length||v.checks.some((c:any)=>!c||!operations.some(p=>p.ref===c.ref)||typeof c.pass!=='boolean'||typeof c.reason!=='string'||c.reason.length>600))
        invalid('checks','必须与operations.ref一一对应，本轮恰好是'+JSON.stringify(operations.map(p=>p.ref))+'。每项{ref,pass:boolean,reason:600字内}；不要用quote替代ref，不按原话的每个限制拆成额外checks。限制放constraints，核对结果仍由你判断。');
      if(!Array.isArray(v.missing)||v.missing.length>12||v.missing.some((m:any)=>typeof m!=='string'||!m.trim()||m.length>500))
        invalid('missing','使用最多12个非空短字符串，每项500字内；只列主人原话中的真实遗漏，无遗漏填[]。');
      if(typeof v.replyConsistent!=='boolean')invalid('replyConsistent','使用boolean，表示候选台词是否与实际操作和事实一致。');
      const requestShape=Array.isArray(v.requestedChanges)&&v.requestedChanges.length<=12&&!v.requestedChanges.some((r:any)=>!r||typeof r.quote!=='string'||!r.quote.trim()||!['memory','work','body','room'].includes(r.domain)||typeof r.action!=='string'||!r.action||r.action.length>80||r.target!==null&&typeof r.target!=='string'||!Array.isArray(r.via)||r.via.some((ref:unknown)=>typeof ref!=='string'));
      if(!requestShape)
        invalid('requestedChanges','使用最多12项数组，每项{quote:主人原话连续片段,domain:memory|work|body|room,action:真实操作名（房间移动为room.go）,target:真实ID或null,via:operations.ref字符串数组}；没有要求变更填[]。');
      else v.requestedChanges.forEach((r:RequestedChange,index:number)=>{
        if(!o.text.includes(r.quote)){issueCode='model_operation_source_invalid';invalid(`requestedChanges[${index}].quote`,'该片段不在currentOwnerText。只从主人本轮原话提取要求；若来自角色候选reply或自主身体选择，应从requestedChanges移除，仅在checks核对该操作，不删除合法候选动作或改写主人原话。');}
      });
      // Invalid operation vocabulary belongs to the reviewer's protocol repair,
      // not to the main agent's action correction. Never invent an executable
      // operation for a preserved state, prohibition or deferred condition.
      if(requestShape&&v.requestedChanges.some((r:RequestedChange)=>!(r.domain==='memory'?['remember','update','forget','complete','cancel'].includes(r.action):r.domain==='room'?r.action==='room.go':r.domain==='body'?(BODY_ACTIONS as readonly string[]).includes(r.action):(WORK_CHANGES as readonly string[]).includes(r.action)||Object.hasOwn(ordinaryTools,r.action)))){issueCode='model_operation_mapping_invalid';invalid('requestedChanges.action','使用真实操作名，缺少的操作可填 via:[]；房间移动为 room.go、target 为地点 ID。保持现状和禁止项移入constraints，不创建虚构动作。');}
      if(v.constraints!==undefined){
        // Constraints are supplementary assessments, never executable requests
        // or authorization. They may paraphrase a restriction in the proposal;
        // only requestedChanges must quote the owner and bind real operations.
        // Preserve every explicit veto, irrespective of exact quote wording.
        if(!Array.isArray(v.constraints)||v.constraints.length>12||v.constraints.some((c:any)=>!c||typeof c.quote!=='string'||!c.quote.trim()||c.quote.length>500||typeof c.pass!=='boolean'||typeof c.reason!=='string'||c.reason.length>500))invalid('constraints','使用最多12项数组，每项{quote:限制的简短说明,pass:boolean,reason:500字内}；无约束可省略或填[]。这不是新增授权或待执行操作。');
        else constraintMissing.push(...v.constraints.filter((c:any)=>!c.pass).map((c:any)=>c.reason));
      }
      if(namedNote&&v.noteTarget!==null){
        if(typeof v.noteTarget!=='string'||!v.noteTarget.trim()||!ownerLines.some(line=>line.includes(v.noteTarget)))
          invalid('noteTarget','填主人指定的原文件名或 null。只凭主人原话确认目的文件，正文标题不是文件名。');
        else if(v.noteTarget!==note.file)constraintMissing.push('写入提案指向 '+note.file+'，主人指定的目的文件是 '+v.noteTarget+'；保留原文件名。');
      }
      if(checkCarry&&v.followThrough!==null){
        const follow=v.followThrough;
        if(!follow||!['accept-work','verify-work'].includes(follow.kind)||!(follow.basis===null||typeof follow.basis==='string'))
          invalid('followThrough','填 null 或 {kind:"accept-work"|"verify-work",basis:当前工作操作 ref、同一次真实工作 id 或 null}。');
        else{
          const operation=operations.some(op=>op.ref===follow.basis&&op.domain==='work');
          const job=o.recentJobs?.find(j=>j.id===follow.basis);
          const events=(o.evidence?.receipts as {recentActivities?:{id:string;text:string;at:string}[]}|undefined)?.recentActivities??[];
          const actual=events.some(e=>{
            if(!e.id.startsWith('activity-work-')||e.id.startsWith('activity-work-review-')||acceptedAt&&Date.parse(e.at)<Date.parse(acceptedAt))return false;
            try{
              const fact=JSON.parse(e.text);
              return (e.id===follow.basis||fact.id===follow.basis)&&(fact.received===true||fact.state==='completed')&&
                fact.saved!==false&&fact.verified!==false&&!['failed','cancelled','blocked'].includes(fact.state);
            }catch{return false;}
          });
          if(follow.kind==='accept-work'&&!operation&&(!job||job.historical||['completed','partial','failed','cancelled','blocked','interrupted'].includes(job.state)))
            constraintMissing.push('主人已接下所提工作；这次没有对应的活动执行或提交。承接前一句的具体目的并执行，不能以在工位或旧成果代替。');
          if(follow.kind==='verify-work'){
            if(typeof follow.claimsProgress!=='boolean')invalid('followThrough.claimsProgress','核查进度时给出布尔值，候选台词是否给人已经动手的印象。');
            if(follow.claimsProgress&&!operation&&!actual&&(!job||acceptedAt&&job.historical&&job.observedAt&&Date.parse(job.observedAt)<Date.parse(acceptedAt)))
              constraintMissing.push('这轮回复暗示已实际动手，但没有本次同意之后对应的执行记录。直说实际进度，别用所在工位或先前工作代替。');
          }
          if(follow.basis&&!operation&&!job&&!actual)constraintMissing.push('这次工作进度没有对应的执行记录。请依据可核对的状态回应。');
        }
      }
      if(visit&&v.agreedReturn!==null){
        const back=v.agreedReturn;
        if(!back||!supportsRoomMilestone(visit,back.when)||typeof back.quote!=='string'||!back.quote.trim()||
          !(o.text.includes(back.quote)||o.output.reply.includes(back.quote)))
          invalid('agreedReturn','填 null 或 {when,quote}。when 只能取 '+Object.keys(roomMilestones(visit)).join('、')+' 中一个英文键，quote 则从主人本轮原话或她的候选台词截取承诺回信的连续原文。');
      }
      if(issues.length)throw new ModelValidationError(issueCode,issues);
      v.missing.push(...constraintMissing);
      return v as Omit<OperationReview,'pass'>;
    }});
  const missing=[...result.output.missing];
  for(const requirement of result.output.requestedChanges){
    const matched=requirement.via.some(ref=>{
      const op=operations.find(p=>p.ref===ref),p=op?.proposal as any;
      if(op?.worksite&&requirement.domain==='room'&&requirement.action==='room.go'&&op.worksite===requirement.target)return true;
      return op?.domain===requirement.domain&&(op.domain==='work'?p.name:p.action)===requirement.action&&(requirement.target===null||p.id===requirement.target||p.name==='space.note'&&p.file===requirement.target);
    });
    if(!matched)missing.push(`“${requirement.quote}”未由${requirement.domain}/${requirement.action}${requirement.target?' '+requirement.target:''}承接。`);
  }
  return {...result.output,missing,pass:result.output.replyConsistent&&!missing.length&&result.output.checks.every(c=>c.pass)};
}
