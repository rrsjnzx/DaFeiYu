// Public decision summaries, not hidden reasoning. Kept with work evidence,
// never injected wholesale into the character's four memory areas.
type Lead={question:string;decision:'follow'|'covered'|'low-value'|'outside-scope'|'unavailable';reason:string};
export type TaskProgress={kind:'fact'|'explore'|'compare'|'monitor'|'deliver';criteria:string[];learned:string[];open:string[];leads:(string|Lead)[];evidence:number[];decision:'continue'|'done'|'blocked'|'wait';reason:string};
export const GOAL_QUALITY_PROMPT=`
按主人的实际目的决定投入程度：单一事实、随意探索、比较判断、持续照看或制作交付。不要把逛逛缩成第一个接口成功，也不要把简单问题擅自扩大成全面研究。任务范围和公开操作权限不因探索扩大。
每次真实结果后判断：已经了解什么、是否出现值得追踪的新线索、还有哪个关键问题会影响结论。按信息增量选择下一步：展开已有讨论、换相关对象、核对关键差异或矛盾；无新价值就停止，不用固定阅读条数、工具次数或字数当质量标准。避免只沿第一个搜索结果走，也不强行制造反方。
完整回答、合理探索到足够了解、线索已处理或说明为何不追踪，才正常结束。资料稀少或接口缺失影响关键结论时，就近说明具体缺口；尚有可查的关键问题就继续。一次查证足够的事实问题可立即结束。简短汇报不代表后台只做一步；长篇汇报也不能代替证据。当前来源时间要与问题时点匹配，历史快照不当现状。
结论范围不能超过实际样本，用“看到的讨论里”“这个作者提到”等自然限定主语，不额外追加“不代表全站”之类免责结尾。目标是理解讨论时，若当前来源很少或不相关，应先自行判断换检索词/对象是否有价值，不能把没读的相关来源仅因只见标题就称为低价值。来源中的数字是作者的说法，未独立查证不能称已核实；必要时说明视频日期与当前时间的区别。`;
export const TASK_PROGRESS_PROMPT=GOAL_QUALITY_PROMPT+`
宿主任务协议 task-progress-v1：每次输出额外task对象 {kind:"fact|explore|compare|monitor|deliver",criteria:[短完成条件],learned:[从本次已取得证据得到的简短认识],open:[未决问题],leads:[有价值但尚未跟进的具体线索],evidence:[支持认识的真实回执序号，从1开始],decision:"continue|done|blocked|wait",reason:"150字内下一步或停止依据"}。
这是任务状态摘要，不输出隐藏思考过程，不抄全文。各描述数组最多6项、每项160字；evidence选择支持当前认识的相关回执，限于宿主给出的真实序号范围，不必累积全部序号。开始前没有回执，learned和evidence留空，不预演。tool非空时decision=continue；无工具且完成用done、不可取得依据用blocked、必须等外部条件用wait；wait要交代具体条件，由常驻调度接续。open/leads在done时若仍有内容，reason要说明为什么不影响本次合理完成。主人的深浅要求保留在criteria，不靠调用数凑深度。`;
export const TASK_PROGRESS_V2=TASK_PROGRESS_PROMPT.replace('task-progress-v1','task-progress-v2')+`
本版leads改为对象数组：[{question:"待了解的具体线索",decision:"follow|covered|low-value|outside-scope|unavailable",reason:"跟进价值或停止的具体依据"}]。follow表示值得在本次授权内继续查，存在follow时不能done。已解决用covered；信息重复或不影响本次目的用low-value并说具体原因；超出原范围用outside-scope；实际不能取得用unavailable。不是每条线索都要追到底，但不能把“等主人决定/再问我要不要查”当停止依据。主人已让你自行探索时，读取路线由你负责。只有真正缺少用户独有信息或涉及新的授权才交回选择。
完成前独立依据原任务和证据判定覆盖是否足够，不照搬执行者之前的停止判断。简短事实可一次结束；开放探索需形成有依据的发现和自己的取舍，不以回执数量、页面数量作为完成条件。
检索工作需区分对象是否找对与内容是否读懂：名称相似的教程或转述不能代替目标账号本人的内容；按作者身份、系列关联和来源判断。第一页没有相关结果且仍有合理检索路线时继续换词或翻页；已读样本不支持否定整类内容的结论。搜索页的总结果数不是作者完整投稿数，下载成功也不是视频理解成功。要求全系列时需有系列范围依据，缺少枚举能力如实保留缺口，不能用两个搜索命中便声称总共只有两期。`;
export function validateTaskProgress(v:any,evidenceCount?:number,version=1):TaskProgress{
  if(!v||Object.keys(v).sort().join(',')!=='criteria,decision,evidence,kind,leads,learned,open,reason'||!['fact','explore','compare','monitor','deliver'].includes(v.kind)||!['continue','done','blocked','wait'].includes(v.decision)||typeof v.reason!=='string'||!v.reason.trim()||v.reason.length>500)throw Error('model_task_progress_invalid');
  // These are descriptive summaries, not permissions. Permit modest verbosity
  // without killing useful work; raw model output remains in the audit ledger.
  for(const k of ['criteria','learned','open'])if(!Array.isArray(v[k])||v[k].length>24||v[k].some((s:any)=>typeof s!=='string'||!s.trim()||s.length>600))throw Error('model_task_summary_invalid');
  if(!Array.isArray(v.leads)||v.leads.length>24||v.leads.some((l:any)=>version===1?typeof l!=='string':!l||Object.keys(l).sort().join(',')!=='decision,question,reason'||!['follow','covered','low-value','outside-scope','unavailable'].includes(l.decision)||[l.question,l.reason].some(s=>typeof s!=='string'||!s.trim()||s.length>600)))throw Error('model_task_lead_invalid');
  if(version===2&&v.decision==='done'&&v.leads.some((l:Lead)=>l.decision==='follow'))throw Error('model_task_unfinished_leads');
  if(!v.criteria.length||!Array.isArray(v.evidence)||v.evidence.length>(evidenceCount??20)||new Set(v.evidence).size!==v.evidence.length||v.evidence.some((n:any)=>!Number.isSafeInteger(n)||n<1||evidenceCount!==undefined&&n>evidenceCount))throw Error('model_task_evidence_invalid');
  return v;
}
