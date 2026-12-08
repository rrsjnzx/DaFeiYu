// Host-owned channel facts. Sharing character logic never shares a transport
// or grants permission to execute application tools.
export type ConversationChannel = 'qq' | 'local';
export const CHANNEL_CONTEXT = {
  qq: {
    description: '当前是QQ文字聊天。',
    body: 'QQ conversation; desktop body state is provided separately by the shared host',
    tools: 'tool仍用于已有应用任务',
    reminder: '到期只发给唯一主人',
    management: '主人可发 /记忆、/记忆清单、/关闭提醒、/开启提醒、/关闭压缩、/开启压缩、/忘记 ID；这些是本地管理入口。',
  },
  local: {
    description: '当前是本机情绪对话框中的陪聊。',
    body: 'local conversation; desktop body state is provided separately by the shared host',
    tools: '本窗口能直接查询个人原档，使用memory.recall。无需查档时tool必须为null；外部应用由接入的工作后台处理',
    reminder: '到期只在本地对话框显示',
    management: '设置小入口可查看四区记忆、开启或关闭提醒和压缩。',
  },
} as const;

const digit:Record<string,number>={零:0,〇:0,一:1,二:2,两:2,三:3,四:4,五:5,六:6,七:7,八:8,九:9};
const secondsByUnit:Record<string,number>={秒:1,秒钟:1,分:60,分钟:60,刻钟:900,小时:3600,天:86400};
const quantity=/(\d+(?:\.\d+)?|[零〇一二两三四五六七八九十百]+|半)\s*(?:个\s*)?(半)?\s*(小时|分钟|刻钟|秒钟|秒|分|天)(半钟?)?/g;
const duration=new RegExp('(?:'+quantity.source+'\\s*)+','g');
export function readTimeQuantity(value:string){
  if(value==='半')return 0.5;
  if(/^\d/.test(value))return Number(value);
  let sum=0,ones=0;
  for(const ch of value){
    if(ch==='十'||ch==='百'){sum+=(ones||1)*(ch==='十'?10:100);ones=0;}
    else ones=digit[ch]!;
  }
  return sum+ones;
}
export function relativeTimeHints(text:string,at:string){
  const start=Date.parse(at);
  if(!Number.isFinite(start))return [];
  return [...text.matchAll(duration)].flatMap(match=>{
    const before=text.slice(0,match.index),after=text.slice(match.index+match[0].length);
    const suffix=after.match(/^(?:之|以)?后/),prefix=before.match(/(?:再过|(?:^|[\s，。！？、])过)\s*$/);
    if((!suffix&&!prefix)||/[点时:：]\s*$/.test(before)||/^[以之]?前/.test(after))return [];
    const seconds=[...match[0].matchAll(quantity)].reduce((sum,part)=>
      sum+(readTimeQuantity(part[1]!)+(part[2]||part[4]?0.5:0))*secondsByUnit[part[3]!]!,0);
    if(!Number.isSafeInteger(seconds)||seconds<=0||seconds>31536000)return [];
    const phrase=(prefix?.[0].replace(/^[\s，。！？、]+/,'')??'')+match[0].trimEnd()+(suffix?.[0]??'');
    return [{phrase,seconds,dueAt:new Date(start+seconds*1000).toISOString()}];
  });
}

export function relativeTimeContext(text: string, at: string, sourceId: string) {
  return '\n宿主按这条消息接收时间精确计算的相对时间候选如下。仅当主人在约定该时间时使用对应dueAt原值；这是时间计算结果，不自动代表安排提醒，不使用其他消息的时间或自行猜秒数：'
    + JSON.stringify({currentInputSource:sourceId,currentMessageAt:at,relativeTimeCandidates:relativeTimeHints(text,at)});
}
