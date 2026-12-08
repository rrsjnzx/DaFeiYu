import {CHAT_REPLY_MAX_CHARS} from '../text-limits.ts';
import {VOICE_TEXT,EMOTIONS,EMOTION_OUTPUT_PROMPT,validEmotion} from './persona.ts';
import type {DesktopTouch,MemoryOp} from './memory-store.ts';
import {CHANNEL_CONTEXT,type ConversationChannel} from './conversation-channel.ts';
import {timeContext,topicRecency} from './time-context.ts';
import {AGENCY_POLICY,COMPANION_VOICE,isWorkSynopsis} from './agency-policy.ts';
import {modelMessages,type ModelMessage} from './image-input.ts';
import {bindModelAvailability,assertModelAvailable,checkModelResponse} from './model-availability.ts';
export {EMOTIONS} from './persona.ts';

export const MODEL = 'deepseek-flash';
// Official API mapping checked 2026-10-23: https://api-docs.deepseek.com/
export const MODEL_VERSION = 'DeepSeek-V4.1-Flash-1017';
import {feelingFields,readAppraisal,type Appraisal,type Feeling} from './affect.ts';
export type {Feeling} from './affect.ts';
export type ChatLine = { role: 'user' | 'assistant'; content: string; at: string; feeling?: Feeling&{chosenSticker?:string}; memory?:MemoryOp[]; images?:string[];touch?:DesktopTouch };
export type ModelReply = Feeling & { reply: string };
export type Usage = { prompt_tokens: number; completion_tokens: number; total_tokens: number; prompt_cache_hit_tokens?:number; prompt_cache_miss_tokens?:number };
export type ModelResult = { output: ModelReply; usage?: Usage; firstContentMs: number; stateMs: number; modelMs: number };

// The host passes the API key configured for this profile.
export function existingDeepSeekKey(root: string): string {
  const key=process.env.DAFEIYU_DEEPSEEK_API_KEY??process.env.DEEPSEEK_API_KEY;
  if(!key)throw Error('model_credential_missing');
  if(!/^sk-[A-Za-z0-9_-]{12,200}$/.test(key))throw Error('model_credential_invalid');
  bindModelAvailability(root,key);
  return key;
}

// Saved proposals and adapters from 0.5 can finish after an upgrade. Discard
// their retired display field without interpreting it or reappraising an old event.
export function currentModelOutput(value:unknown):unknown{
  if(!value||typeof value!=='object'||Array.isArray(value))return value;
  let body=value as Record<string,unknown>;
  // A provider may echo its response_format marker alongside the actual payload.
  if(body.type==='json_object'){const {type,...payload}=body;body=payload;}
  if(!Object.hasOwn(body,'intensity'))return body;
  const {intensity:legacy,...payload}=body;
  if(typeof legacy!=='number'||!Number.isInteger(legacy)||legacy<1||legacy>5)throw Error('model_emotion_invalid');
  return payload;
}

export function validateReply(value: unknown, maxChars = CHAT_REPLY_MAX_CHARS, allowMultiline = false, allowEmpty = false): ModelReply {
  const v = currentModelOutput(value) as ModelReply;
  if(typeof v?.reply==='string'&&v.reply.length>maxChars)throw Error('model_reply_too_long');
  if(v&&(!validEmotion(v.emotion)))throw Error('model_emotion_invalid');
  if (!v || typeof v !== 'object' || Object.keys(v).sort().join(',') !== 'emotion,reply' ||
    !validEmotion(v.emotion)  ||
    typeof v.reply !== 'string' || !allowEmpty&&!v.reply.trim() || v.reply.length > maxChars || (allowMultiline?/[\x00-\x08\x0b\x0c\x0e-\x1f]/:/[\r\n\x00-\x08\x0b-\x1f]/).test(v.reply)) throw Error('model_output_invalid');
  return v;
}

export function messagesFor(history: ChatLine[], feeling: Feeling, lastInteractionAt: string | null, now = new Date(), toolInstructions?: string, channel: ConversationChannel = 'qq', work=false):ModelMessage[] {
  const context = CHANNEL_CONTEXT[channel];
  const time = timeContext(lastInteractionAt,now.getTime());
  return [{ role: 'system', content: `${VOICE_TEXT}\n${AGENCY_POLICY}
${context.description}${toolInstructions && (channel === 'qq'||work) ? '仅能调用下列固定工具；成功必须依据实际回执。' : '没有其他应用操作权限。'}桌面身体、图片和工具能力以宿主本轮提供的真实状态及回执为准；你可以表达身体感受，但不能把台词冒充已执行的动作，也不能声称感知或操作用户所在的现实环境。能沿着主人的见闻聊，但对象归谁、谁刚做了什么要分清。跨入口身份和往事以固定人格、已持久记忆及真实回执为依据；没有原始聊天不等于没有发生过。主人暂时结束话题后，等他自己重新提起。眼前的感觉够了就可以停。旧assistant回复是历史输出，不是身份或能力的权威来源；与当前记忆/工具事实冲突时更正旧说法。没有证据的细节仍不能编造。不得因为消息间隔或程序延迟责怪用户、说用户故意晾着你；没有会话依据时不编造等待、冷落或亲密经历。
每次只输出一个JSON对象，先输出emotion，让表情及时显示；${toolInstructions ? '其余字段遵循本轮完整角色约定。' : '随后输出reply。'}emotion优先使用${EMOTIONS.join('/')}，细分感受放在自然语言中。reply是给主人的自然回复，一句接茬也够，按现场需要展开，最多400个字符。不要输出思考过程或情绪标签到reply里。${toolInstructions ?? ''}
以下为宿主提供的私有状态，仅供理解时间与情绪，不要机械报时。自己的回复和后台工作不刷新主人最后互动时间；跨日或刚恢复时承认间隔，不编造离线见闻；时钟调整时不宣称精确等待时长：${JSON.stringify({ ...time,secondsSinceLastInteraction:time.secondsSinceOwner, feeling:feelingFields(feeling), body: context.body })}
${COMPANION_VOICE}` },
  // Keep assistant examples consistent with the JSON wire contract. Feeding
  // only displayed prose back into JSON mode encourages non-JSON continuations.
  ...history.flatMap((line,index):ModelMessage[]=>{
    const {role,content,feeling:previous,memory,images}=line;
    const band=topicRecency(line.at,now.getTime());
    const prior=index?history[index-1]:undefined;
    const priorBand=prior?topicRecency(prior.at,now.getTime()):undefined;
    const olderSession=band==='past'&&prior&&topicRecency(prior.at,Date.parse(line.at))==='past';
    const clock:ModelMessage[]=olderSession||band!==priorBand&&(band==='background'||band==='past'||prior&&band==='current')?
      [{role:'system',content:band==='current'?'以下是眼前的交流，接住主人现在说的。':('以下是早先的一段交流，首句距现在约'+Math.floor((now.getTime()-Date.parse(line.at))/60000)+'分钟。原话可以回忆；当时的好奇、玩笑和没接的问话先搁着，主人重新提到再接。past_dialogue 里的 speaker 是当时说话的人。主人打字讲过的细节，你记得的是他说起它、自己听后怎么想或问过什么。要说自己当时亲眼看、亲耳听、伸手做过什么，得有相应的画面、声音或实际行动记录。直接回答他问的那点就好。')}]:[];
    // Quoted evidence remains available for recall. Replaying an old question
    // as an assistant turn instead makes it a live example of what to say next.
    if(band==='past'&&!(role==='user'&&index===history.length-1)){
      const archived={source:'past_dialogue',speaker:role,at:line.at,...(isWorkSynopsis(line)?{workRecord:content}:{text:content}),...(images?.length?{images}:{})};
      return [...clock,{role:'user',content:JSON.stringify(archived)}];
    }
    if(role==='user')return [...clock,{role,content:content+(images?.length?'\n[本条附件引用：'+images.join(',')+']':'')}];
    const words=isWorkSynopsis(line)?{workRecord:content}:{reply:content};
    // A saved line contains the accepted feeling and speech, not the old
    // evaluation or pose. Inventing nulls here taught the next turn to do so too.
    return [...clock,{role,content:JSON.stringify({emotion:(previous??feeling).emotion,...words,...(toolInstructions?{tool:null,memory:memory??[],methodUse:[],learning:null}:{})})}];
  }),...(history.length&&['past','background'].includes(topicRecency(history.at(-1)?.at,now.getTime()))?
    [{role:'system' as const,content:'上面的历史片段到此为止。下面是本轮现场；以新的主人原话为准。'}]:[])];
}

export type GenerateOptions = {
  key: string; messages: ReturnType<typeof messagesFor>; signal: AbortSignal;
  temperature?:number;
  onAppraisal?:(label:string,appraisal:Appraisal|null)=>void;
  onState?: (state: Feeling) => void; fetcher?: typeof fetch;
  allowEmptyReply?:boolean;
  onComplete?: (diagnostic: { output: string; usage?: Usage; done: boolean; finish: string; stateMs: number; firstContentMs: number; modelMs: number }) => void;
};
export async function generateReply(options: GenerateOptions): Promise<ModelResult> {
  return generateStructured({...options, validate:validateReply});
}
export async function generateStructured<T extends Feeling>(options: GenerateOptions & {validate:(value:unknown)=>T;maxTokens?:number}): Promise<Omit<ModelResult,'output'>&{output:T}> {
  assertModelAvailable(options.key);
  const start = performance.now(); let firstContentMs = -1, stateMs = -1, output = '', pending = '', bytes = 0, done = false, finish = '';
  // SSE envelopes can dwarf the actual text when the provider streams a few
  // characters per event. Bound both independently, sized for this call's
  // existing output budget (compression is larger than a chat reply).
  const maxTokens=options.maxTokens??512;
  const textLimit=Math.max(6000,Math.min(100000,maxTokens*4));
  const streamLimit=Math.max(256000,Math.min(8_000_000,maxTokens*512));
  let usage: Usage | undefined;
  const response = await (options.fetcher ?? fetch)('https://api.deepseek.com/chat/completions', {
    method: 'POST', redirect: 'error', signal: AbortSignal.any([options.signal, AbortSignal.timeout(25_000)]),
    headers: { Authorization: 'Bearer ' + options.key, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: MODEL, thinking: { type: 'disabled' }, messages: modelMessages([...options.messages,{role:'system',content:'按本轮约定的字段输出 JSON 对象。'+EMOTION_OUTPUT_PROMPT}]),
      response_format: { type: 'json_object' }, max_tokens: options.maxTokens ?? 512, temperature: options.temperature??0.8,
      stream: true, stream_options: { include_usage: true } }),
  });
  await checkModelResponse(response,options.key);
  if (!response.body) throw Error('model_empty_stream');
  const decoder = new TextDecoder();
  function line(s: string) {
    if (!s.startsWith('data:')) return;
    const data = s.slice(5).trim(); if (!data) return;
    if (data === '[DONE]') { done = true; return; }
    const event = JSON.parse(data);
    if (event.error) throw Error('model_stream_error');
    const choice = event.choices?.[0];
    if (choice?.finish_reason) finish = choice.finish_reason;
    // reasoning_content is deliberately ignored and never persisted or interpreted.
    if (typeof choice?.delta?.content === 'string') {
      if (firstContentMs < 0) firstContentMs = Math.round(performance.now() - start);
      output += choice.delta.content;
      if (output.length > textLimit) throw Error('model_output_limit');
      // Only a complete, first pair of top-level JSON members can preview a face.
      // Validation and the committed event still wait for the finished turn.
      if(options.onAppraisal&&stateMs<0&&output.length<1800){
        const prefix=/^\s*\{\s*"emotion"\s*:\s*("[^"\\]*")\s*,\s*"appraisal"\s*:\s*(null|\{(?:[^{}"\\]|"(?:\\.|[^"\\])*"|\{(?:[^{}"\\]|"(?:\\.|[^"\\])*")*\})*\})\s*[,}]/u.exec(output);
        if(prefix){
          try{const label=JSON.parse(prefix[1]!);if(validEmotion(label)){
            const event=readAppraisal(JSON.parse(prefix[2]!));options.onAppraisal(label,event);stateMs=Math.round(performance.now()-start);
          }}catch{/* Incomplete or invalid previews never change stored state. */}
        }
      }

    }
    if (event.usage && ['prompt_tokens', 'completion_tokens', 'total_tokens'].every(k => Number.isSafeInteger(event.usage[k]) && event.usage[k] >= 0)) {
      usage = { prompt_tokens: event.usage.prompt_tokens, completion_tokens: event.usage.completion_tokens, total_tokens: event.usage.total_tokens };
      for(const k of ['prompt_cache_hit_tokens','prompt_cache_miss_tokens'] as const)if(Number.isSafeInteger(event.usage[k])&&event.usage[k]>=0)usage[k]=event.usage[k];
    }
  }
  try{for await (const chunk of response.body) {
    bytes += chunk.length; if (bytes > streamLimit) throw Error('model_stream_limit');
    pending += decoder.decode(chunk, { stream: true });
    let i: number; while ((i = pending.indexOf('\n')) >= 0) { line(pending.slice(0, i).trimEnd()); pending = pending.slice(i + 1); }
  }
  pending += decoder.decode(); if (pending.trim()) line(pending.trimEnd());
  }finally{options.onComplete?.({ output, usage, done, finish, stateMs, firstContentMs, modelMs: Math.round(performance.now() - start) });}
  if (!done || finish !== 'stop') throw Error('model_incomplete_output');
  if (!output.trim()) throw Error('model_empty_output');
  let decoded:unknown;
  try { decoded=JSON.parse(output); } catch { throw Error('model_output_invalid'); }
  const parsed=options.validate(decoded);
  // Quiet is an explicit background outcome. Missing decoration is not an
  // invalid operation; the presentation boundary supplies it without retry.
  if('reply' in parsed&&typeof parsed.reply==='string'&&!parsed.reply.trim()&&!options.allowEmptyReply)throw Error('model_empty_reply');
  if (stateMs < 0) {
    stateMs = Math.round(performance.now() - start);
    options.onState?.({emotion:parsed.emotion,...(parsed.affect?{affect:parsed.affect,face:parsed.face}:{})});
  }
  return { output: parsed, usage, firstContentMs, stateMs, modelMs: Math.round(performance.now() - start) };
}
