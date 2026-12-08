import type {ToolCall} from './tool-model.ts';

// Completion checks describe requested reads, not every noun in a permission
// restriction. The same interpretation is used by QQ and local application work.
export function requestedReads(ownerText:string):ToolCall['name'][] {
  // A reference or title can sit between the noun and the thing being asked
  // about. Keep parenthetical instructions as their own clauses.
  const asides:string[]=[];
  const main=ownerText.replace(/《[^》]*》|[（(]([^（）()]*)[）)]/gu,(_match,aside:string|undefined)=>{
    if(aside)asides.push(aside);
    return '';
  });
  const positive=[main,...asides].join('。').split(/[，,。！？；;\n]/).map(s=>s.trim())
    .filter(s=>! /^(?:先|暂时|暂且)?(?:不要|不用|无需|不必|别|不许|不|禁止)/.test(s)).join('。');
  const reads:ToolCall['name'][]=[];
  const thread=/视频\s*(?:底下|下[面方]?|里(?:面)?|中)?\s*的?\s*(?:置顶|热门|最新)?(?:评论|留言|回复)/gu;
  const target=positive.replace(thread,'讨论');
  const watch=/(?:观看|看|读|浏览|理解)[^。]{0,45}视频(?!\s*的)/.test(target)||/(?:看|读|理解|浏览)[^。]{0,45}视频(?:的)?(?:画面|内容|字幕|声音|口播)/.test(target);
  if(watch)reads.push('bili.watch');
  if(/视频|[Bb]站|哔哩|BV[a-zA-Z0-9]{10}/.test(positive)&&(target!==positive||/评论/.test(positive))&&/看|读/.test(positive))reads.push('bili.comments');
  if(/B站|b站|哔哩/.test(positive)&&/搜索|搜一下|搜个|搜一|搜B|搜b/.test(positive))reads.push('bili.search');
  if(/同花顺/.test(positive)&&/帖子|评论/.test(positive)&&/看|读/.test(positive))reads.push('ths.comments');
  if(/行情/.test(positive)&&/查|核对/.test(positive))reads.push('ths.quote');
  if(/模拟/.test(positive)&&/资金|余额|持仓|委托|账户/.test(positive)&&/查|看|读|核对|检查/.test(positive))reads.push('paper.account');
  if(/B站|b站|哔哩/.test(positive)&&/消息|未读|私信/.test(positive)&&/查|看|读|核对/.test(positive))reads.push('bili.inbox');
  return reads;
}

export function requestedAccounts(text:string):('bilibili'|'tonghuashun')[]{
 // A hard completion gate needs an explicit request about our session. An
 // account mentioned as a research subject is not a request to authenticate.
 // Keep clauses separate so an unrelated login request cannot capture a site
 // named elsewhere. Tools remain available even without this minimum gate.
 const site='(?:B站|b站|哔哩哔哩|哔哩|同花顺)';
 const sites=`${site}(?:(?:与|和|、|及|以及|或)${site})*`;
 const owner='(?:(?:你|我|我们|咱们|角色)的?)?';
 const inspect='(?:核对|检查|查看|确认|查询|查|看看|看)(?:一下|一眼|下)?';
 const identity=new RegExp(`${inspect}${owner}${sites}(?:的)?(?:账号|账户)(?:身份|信息|状态)?(?:[吗呢呀啊吧了\\s]|$)*$`);
 const session=new RegExp(`(?:${inspect}${owner}${sites}|${owner}${sites})(?:的)?(?:账号|账户)?(?:的)?(?:现在|目前|是否|能否|能不能|还能不能|有没有|已经|还|已|能|正常|成功|保持|恢复|处于|是|在|\\s)*(?:登录|登陆|连接|在线|掉线)(?:状态|正常|成功|失效|了吗|了没|是否正常|是否成功|着|中|吗|呢|呀|啊|吧|了|\\s)*$`);
 const connect=new RegExp(`(?:登录|登陆|连接|连上|恢复连接)(?:一下)?${owner}${sites}(?:的)?(?:账号|账户)?(?:[吗呢呀啊吧了\\s]|$)*$`);
 const platforms=new Set<'bilibili'|'tonghuashun'>();
 const unquoted=text.replace(/“[^”]*”|「[^」]*」|"[^"\n]*"/g,'');
 for(const clause of unquoted.split(/[，,。！？?；;\n]/).map(s=>s.trim())){
   if(/(?:不要|不用|无需|别|不必|禁止)/.test(clause))continue;
   if(!identity.test(clause)&&!session.test(clause)&&!connect.test(clause))continue;
   if(/B站|b站|哔哩/.test(clause))platforms.add('bilibili');
   if(/同花顺/.test(clause))platforms.add('tonghuashun');
 }
 return [...platforms];
}
