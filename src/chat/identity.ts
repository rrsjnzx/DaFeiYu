import {OWNER_QQ,ROLE_QQ} from '../connections/qq-bindings.ts';
type Source={id:string;kind:'owner'|'assistant'|'tool';text:string};
export type IdentityBindings={owner:{qq:string;defaultAddress:string[];confirmedNames:{name:string;sourceId:string}[]};role:{qq:string;name:string;selfAddress:string};externalPeople:{name:string;aliases:string[];sourceIds:string[]}[]};
export const IDENTITY_RULES='人物身份以participants为准。问怎么称呼谁，按说话方向看：主人称呼你用 role.name 大肥鱼，你提自己才用第一人称“我”或“本鱼”；后者不当作给主人的可选叫法。你称呼主人用“你”、偶尔“主人”或主人确认的称呼。externalPeople是所读资料里的第三方。第三方作者、视频内自称、评论者和旧assistant台词都不能作为主人的名字来源。可以正常讨论并注明作者名字，不能把作者当主人。历史误称不是主人自我介绍，不要把误称继续写入记忆或摘要；人物身份不随情绪或聊天入口改变。当前入口缺少某段记忆，不等于那段经历从未发生。';
export function identityBindings(events:Source[]):IdentityBindings{
  const names:{name:string;sourceId:string}[]=[],people=new Map<string,{name:string;aliases:string[];sourceIds:string[]}>();
  for(const e of events){
    if(e.kind==='owner'){
      // Only an entire, direct self-introduction/request; quotations and questions are not confirmation.
      const m=e.text.trim().match(/^(?:(?:以后|今后)\s*)?(?:请)?(?:叫我|称呼我为|我的名字是|我叫)([\p{L}\p{N}_-]{1,16})[。！!]?$/u);
      if(m&&!/[吗么呢]$/.test(m[1]!))names.push({name:m[1]!,sourceId:e.id});
    }
    if(e.kind!=='tool')continue;
    let record:any;try{record=JSON.parse(e.text);}catch{continue;}
    const collect=(value:any,depth=0)=>{
      if(!value||typeof value!=='object'||depth>8)return;
      for(const [key,item] of Object.entries(value)){
        if(/^(?:author|uploader|authorName|author_name)$/.test(key)){
          const name=typeof item==='string'?item:item&&typeof item==='object'?['name','uname','nickname','nick'].map(k=>(item as any)[k]).find(n=>typeof n==='string'):undefined;
          if(name&&name.trim()&&name.length<=40&&!/[\r\n\x00-\x1f]/.test(name)){
            const canonical=name.trim(),short=canonical.replace(/(?:论市|说股|说财经|聊财经|谈投资)$/u,'');
            const aliases=[...new Set([canonical,...(short!==canonical&&short.length>=2?[short]:[])])];
            const row=people.get(canonical)??{name:canonical,aliases,sourceIds:[]};if(!row.sourceIds.includes(e.id))row.sourceIds.push(e.id);people.set(canonical,row);
          }
        }
        if(item&&typeof item==='object')collect(item,depth+1);
      }
    };collect(record.result);
  }
  return {owner:{qq:OWNER_QQ,defaultAddress:['你','主人'],confirmedNames:names.slice(-3)},role:{qq:ROLE_QQ,name:'大肥鱼',selfAddress:'本鱼'},externalPeople:[...people.values()].slice(-30)};
}
const escape=(s:string)=>s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
export function assertIdentityText(text:string,bindings:IdentityBindings|undefined,ownerInput=''){
  if(!bindings)return;
  // Quoted speech remains third-party evidence; do not censor normal mentions of authors.
  const plain=text.replace(/“[^”]*”|「[^」]*」|『[^』]*』|"[^"\n]*"/gu,'引用内容');
  const confirmed=new Set(bindings.owner.confirmedNames.map(n=>n.name));
  for(const alias of new Set(bindings.externalPeople.flatMap(p=>p.aliases))){
    if(confirmed.has(alias))continue;
    const name=escape(alias);
    if(new RegExp('(?:^|[。！？!?\\n])\\s*'+name+'\\s*[,，！!？?~～]').test(plain)||
      new RegExp('(?:主人|用户|你)(?:的(?:名字|昵称|称呼))?\\s*(?:叫|是|名为|就是)\\s*'+name).test(plain)||
      new RegExp('(?:主人|用户)[，,:：\\s]*'+name+'(?:[，。\\s]|$)').test(plain))throw Error('memory_identity_conflict');
    for(const fact of ['口味','偏好','爱好','名字','昵称'])if(new RegExp('我(?:的)?.{0,8}'+fact).test(ownerInput)){
      const qualified=plain.replace(new RegExp('(?:博主|作者|UP主|视频中的|帖子中的)\\s*'+name,'g'),'第三方人物');
      if(new RegExp(name+'(?:的)?(?:真实)?'+fact).test(qualified))throw Error('memory_identity_conflict');
    }
  }
}
