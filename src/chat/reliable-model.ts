import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {generateStructured,currentModelOutput,type Feeling,type GenerateOptions} from './model.ts';
import {ModelBudget,saveJson} from './state.ts';
import {MODEL_CONTEXT_TOKENS,tokenBound,EMOTIONS} from './persona.ts';

import {ModelValidationError} from './model-validation.ts';
export {ModelValidationError} from './model-validation.ts';

// A retry repairs a model response before any tool or message is dispatched.
// Each attempt keeps its original output and charge. The only local display
// normalization supplies an omitted face; it cannot alter an operation or fact.
export async function reliableModel<T extends Feeling>(options:GenerateOptions & {
  validate:(v:unknown)=>T;maxTokens:number;id:string;folder:string;budget:ModelBudget;
  generate?:typeof generateStructured;wait?:(ms:number,signal:AbortSignal)=>Promise<void>;
  maxAttempts?:1|2|3;
}) {
  let previous: {error:string;output:string;validation:string;issues?:ModelValidationError['issues']}|undefined;
  const maxAttempts=options.maxAttempts??3;
  // The caller owns effect idempotency. A resumed inference is a new billed
  // request, not a duplicate charge or a reason to replay an old draft against
  // changed facts. Preserve every prior attempt and its original usage.
  const generationId=options.budget.hasCharge(options.id)?options.id+'-resume-'+randomUUID():options.id;
  for(let attempt=0;attempt<maxAttempts;attempt++) {
    options.signal.throwIfAborted();
    const id=generationId+(attempt?'-retry-'+attempt:''),messages=options.messages.map(m=>({...m}));
    const system=messages.find(m=>m.role==='system');
    if(system)system.content+='\n宿主统一状态格式：emotion只能用1至12个汉字描述你自主判断的情绪，或以下英文值：'+EMOTIONS.join(',')+'。这个格式也适用于检查/后台调用；不要因例子固定情绪，不输出隐藏思维链。';
    if(previous) messages.push({role:'user',content:JSON.stringify({source:'host_model_validation',...previous,
      ...(previous.validation==='model_method_use_invalid'?{field:'methodUse',requirement:'必须是本轮可用方法ID的数组。实际没有应用填[]；使用了方法就列真实ID。不省略，不用名称、对象、null或其他轮次的ID。'}:{}),
      ...(previous.validation==='model_review_reason_too_long'?{field:'reason',requirement:'仅压缩检查理由到200字符左右，保留原判定及真实依据。不要改变操作、执行器、目标ID或结束条件来缩短解释。'}:{}),
      ...(previous.validation==='model_operation_mapping_invalid'?{field:'requestedChanges/constraints',requirement:'requestedChanges只列本轮现在应执行的合法操作，action用本轮候选的真实操作名；房间移动为room域的room.go，target为目的地ID。保持现状、禁止项、尚待用户触发的未来动作放进constraints:[{quote,pass,reason}]，不放进requestedChanges或missing。不要为它们制造noop、preserve或虚构工具名；不要改写正确候选操作，只修复检查结果的表达。'}:{}),
      ...(previous.validation==='dsh_title_invalid'?{field:'tool.title',requirement:'标题必须为1至30个字符，英文字母、数字和标点也各算一个字符。用简短工作名称；完整文件名、路径和要求保留在intent，不能截断或改变实际目标。'}:{}),
      ...(previous.validation==='model_emotion_invalid'?{field:'emotion',requirement:'情绪语义自行判断，但必须用1至12个汉字，或上述明确列出的英文值；不要使用未列出的英文同义词。'}:{}),
      ...(previous.validation==='model_body_action_required'?{field:'body',requirement:'你承诺现在执行身体动作，但没有提交动作。依据原请求和当前身体状态自主选合法body.action及需要的steps；保持其他字段完整。不虚构完成，也不只口头答应。'}:{}),
      ...(previous.validation==='model_body_missing'?{field:'body',requirement:'缺少必填body字段。无动作改变填null；身体活动填对象{action:合法活动名}，只有walk/sneak可加steps。身体活动属于body，不把活动名放进tool；tool只放工作工具对象或null。选择最终活动，宿主会自动完成回窗/出窗/收道具的中间衔接；不要只做第一步就承诺后续已开始。'}:{}),
      ...(previous.validation==='memory_completion_invalid'?{field:'memory',requirement:'complete/cancel仅用于important区且status=pending的已有事项。ordinary中的已完成/已取消归档是历史事实，不能再次complete/cancel。删除对已结束记录的重复操作，依据当前这条主人输入处理新事项；不要声称重新取消了旧记录。'}:{}),
      ...(/^memory_(?:time_invalid|time_in_past|requested_time_missing)$/.test(previous.validation)?{field:'memory.dueAt',requirement:'每项文字提醒独立使用所属原始消息的接收时间和relativeTimeCandidates，不从纠错时刻重新起算，不依据台词的先后描述重排主人要求。只有原话明确接续间隔才累加。实际工作预约用life.schedule，但同轮其他合法memory操作必须保留。保留Z或原时区，不只替换时区后缀。未提交的草稿没有产生提醒或工作。'}:{}),
      ...(previous.validation==='model_work_cancel_requires_tool'?{field:'tool',requirement:'该ID属于常驻工作，不属于四区记忆。用对应工作取消工具及真实ID替换这一个错误操作，保留同轮其他合法记忆/提醒变更。不能只删操作再口头声称已撤销，完成以宿主回执为准。'}:{}),
      ...(previous.validation==='model_task_unfinished_leads'?{field:'task.leads',requirement:'仍有你自己判定值得在本次授权内追踪的follow线索，不能宣布done或让主人决定是否继续。选择对应读取工具；只有证据充分或具体说明不再有价值/超出范围/不可取得时才能结束。'}:{}),
      ...(previous.validation==='model_task_lead_invalid'?{field:'task.leads',requirement:'task-progress-v2使用对象数组，每项含question、decision、reason。decision只允许follow/covered/low-value/outside-scope/unavailable。没有线索填[]。'}:{}),
      instruction:'上一份输出未被执行或发送。依据原始请求和回执重新输出合法JSON，修复指出的字段、长度或格式；不可重复已完成操作，不编造结果。'})});
    // Check the complete request, including repair feedback, before charging or sending.
    if(tokenBound(JSON.stringify(messages))+messages.reduce((n,m)=>n+(m.images?.length??0)*1024,0)+options.maxTokens>MODEL_CONTEXT_TOKENS)throw Error('model_context_capacity');
    let diagnostic:Parameters<NonNullable<GenerateOptions['onComplete']>>[0]|undefined,validation='',issues:ModelValidationError['issues']|undefined;
    options.budget.reserve(id,Buffer.byteLength(JSON.stringify(messages))+messages.reduce((n,m)=>n+(m.images?.length??0)*1024,0)+options.maxTokens,options.key);
    try {
      const result=await (options.generate??generateStructured)({...options,messages,
        validate:v=>{try{return options.validate(currentModelOutput(v));}catch(e){validation=e instanceof Error&&/^[a-z0-9_]+$/.test(e.message)?e.message:'invalid_schema';if(e instanceof ModelValidationError)issues=e.issues;throw e;}},
        onComplete:d=>{diagnostic=d;saveJson(join(options.folder,id+'.json'),d);options.onComplete?.(d);}});
      if(!diagnostic?.output)throw Error('model_missing_diagnostic');
      return {...result,raw:diagnostic.output,attempts:attempt+1};
    } catch(e) {
      const error=validation|| (e instanceof Error&&/^(?:model_|chat_|memory_)[a-z0-9_]+$/.test(e.message)?e.message:
        e instanceof Error&&['TypeError','TimeoutError'].includes(e.name)?'model_transport_error':'model_generation_failed');
      saveJson(join(options.folder,id+'.rejected.json'),{error,validation,issues,attempt:attempt+1,toolExecuted:false,at:new Date().toISOString()});
      const recoverable=/^model_(?:output_invalid|kaomoji_required|incomplete_output|empty_output|empty_stream|stream_error|transport_error|http_(?:408|429|5\d\d))$/.test(error);
      // Every validator failure is a rejected, undispatched draft. Repair that
      // draft through the same bounded path instead of maintaining a second,
      // inevitably incomplete allowlist of schema error names. Transport and
      // host exceptions still require their explicit recovery classification.
      if(options.signal.aborted||attempt===maxAttempts-1||(!validation&&!recoverable&&error!=='model_space_completion_requires_tool_receipt'))throw Error(error);
      previous={error,output:diagnostic?.output??'',validation,issues};
      if(/transport|http_|stream/.test(error))await (options.wait??((ms,s)=>delay(ms,undefined,{signal:s})))(500*(attempt+1),options.signal);
    } finally { options.budget.settle(id,diagnostic?.usage); }
  }
  throw Error('model_recovery_exhausted');
}
