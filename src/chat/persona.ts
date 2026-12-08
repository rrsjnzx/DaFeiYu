import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';

// The shared memory identity is also opened by older installed frontends.
// A speech revision changes the narrator, never the stored identity hash.
export const PERSONA_VERSION='benyu-v2.4';
export const PERSONA_TEXT=readFileSync(new URL('../../assets/benyu-persona-v2.4.md',import.meta.url),'utf8');
export const VOICE_VERSION='benyu-v2.5.7';
export const VOICE_TEXT=readFileSync(new URL('../../assets/benyu-persona-v2.5.md',import.meta.url),'utf8');
// Published 0.5 text and the 0.6 preview with its older heading. Each migration
// verifies the actual stored text against its hash before appending a revision.
export const PREVIOUS_PERSONA_HASHES=[
  'bea1b670bf60f5a62ea16cfd83ef6d0745fd42b184b38d0272c11227c7e72fd4',
  'fc6d4991b0e772b136a78dec6919aa1fc8efa4d14245c29f3703f9cf80622819',
  '9e8e3ff37969b462e8a1debec6dd252cfa92240d863d93eb6648d8552ddc2830',
  'acada4f6596e77f6b0a2019a2d82e0dad5ae6500d539c7598b7c601aea759e88'
];
export const PERSONA_SHA=createHash('sha256').update(PERSONA_TEXT).digest('hex');
// Official context length checked 2026-10-24. This is capacity, not a spending quota.
// https://api-docs.deepseek.com/quick_start/pricing/
export const MODEL_CONTEXT_TOKENS=1_000_000;
export const EMOTIONS=['relaxed','cheerful','playful','peaceful','calm','happy','excited','content','affectionate','tender','curious','hopeful','surprised',
  'relieved','proud','moved','shy','embarrassed','irritated','angry','disgusted','jealous','hurt','disappointed',
  'sad','lonely','afraid','worried','anxious','ashamed','guilty','regretful','helpless','bored','numb'] as const;
export const EMOTION_OUTPUT_PROMPT='生成接口约定：emotion从'+EMOTIONS.join('/')+'中自主选择最贴近当下的基础情绪，作为你对此刻感受的解释；实际表情由生效后的连续状态和有依据的经历选择。不指定你必须开心或每轮换情绪，负面情绪同样允许。细分、复合感受写进自然语言或本轮已有perspective字段，不把动作、态度短句或新造词放进emotion，不新增字段。历史中文情绪记录仅供理解，不是本轮输出格式。';
export function validEmotion(v:unknown):v is string {
  // A bounded emotion label is presentation data, not an executable command.
  // Accept English inflections as we already do Chinese nuances: an unfamiliar
  // label must not discard a valid answer, memory operation or review verdict.
  return typeof v==='string'&&(/^[a-z]{2,24}(?:-[a-z]{2,20})?$/.test(v)||/^[\p{Script=Han}]{1,12}$/u.test(v));
}
export function hasKaomoji(text:string):boolean {
  const faces=text.match(/[（(][^\r\n()（）]{1,28}[)）]/gu)??[];
  return faces.some(face=>(face.match(/[<>＜＞￣¯‾＾^˘˙ˊˋ˃˂ᵕᵔ˶〃•・●○◡◠◝◟°；;´｀′｡﹏︿▽△皿ωдД益へヘᴗ‿≧≦╬¬ಠಥノﾉ]/gu)?.length??0)>=2||/[（(](?:T_T|Q_Q|QAQ)[)）]/u.test(face))||
    /(?:^|\s|[。！？])(?:T_T|Q_Q|QAQ|>_<|\^_\^)(?:$|\s|[。！？])/u.test(text);
}
// UTF-8 bytes are a conservative upper bound, not reported or billed tokens.
export const tokenBound=(text:string)=>Buffer.byteLength(text,'utf8');
