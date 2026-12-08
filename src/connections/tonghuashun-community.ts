import {TonghuashunConnection,type Stock} from './tonghuashun.ts';
import {id,parseJson} from './http.ts';
import {NotSubmittedError,preflight,type CommentRecipient} from './submission.ts';

export type StockPost={stock:Stock;postId:string;url:string;text?:string;feedPage?:number};
// Official comment component: mbweb-lgt-comment/1.1.16/index.js. Protocol
// independently implemented here; no website markup/components copied.
export class TonghuashunCommunity {
  #fetch:typeof fetch;#identity:()=>Promise<string>;#expected:string;
  constructor(options:{fetcher?:typeof fetch;identity:()=>Promise<string>;expectedUser:string}){
    this.#fetch=options.fetcher??fetch;this.#identity=options.identity;this.#expected=id(options.expectedUser);
  }
  async identity(){
    const accountId=await this.#identity();
    if(!accountId)throw Error('ths_login_required');
    if(accountId!==this.#expected)throw Error('ths_comment_account_changed');
    return {accountId,authenticated:true as const};
  }
  async #request(path:string,params:Record<string,string>,body?:Record<string,unknown>){
    const u=new URL(path,'https://t.10jqka.com.cn');u.search=new URLSearchParams(params).toString();
    if(u.origin!=='https://t.10jqka.com.cn')throw Error('ths_comment_origin');
    const r=await this.#fetch(u.href,{method:body?'POST':'GET',redirect:'error',signal:AbortSignal.timeout(15000),headers:{Referer:'https://c.10jqka.com.cn/','User-Agent':'Mozilla/5.0','Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});
    if(!r.ok)throw Error('ths_comment_http_'+r.status);
    const text=await r.text();if(text.length>3000000)throw Error('ths_comment_response_size');
    const v=parseJson(text);if(v.status_code!==0)throw body?new NotSubmittedError('ths_comment_status_'+String(v.status_code)):Error('ths_comment_status_'+String(v.status_code));return v.data;
  }
  async target(stock:Stock,postId:string,feedPage=1):Promise<StockPost>{
    id(postId);
    const deadline=AbortSignal.timeout(25000);
    const source=new TonghuashunConnection({maxRequests:100,fetcher:(url,init)=>this.#fetch(url,{...init,signal:init?.signal?AbortSignal.any([init.signal,deadline]):deadline})});
    const read=(page:number)=>source.community(stock,15,page);
    const pages=[feedPage,...Array.from({length:100},(_,i)=>i+1).filter(p=>p!==feedPage)];
    let lastPage=100;
    for(const page of pages){
      if(page>lastPage)continue;
      const feed=await read(page);
      const post=feed.items.find(p=>p.postId===postId);
      if(post){
        const u=new URL(post.url);if(u.origin!=='https://c.10jqka.com.cn'||u.pathname!=='/m/post/discussDetail/'||!u.searchParams.get('contentId'))throw Error('ths_comment_target_url');
        return {stock,postId,url:u.href,text:post.text,...(feed.page!==1?{feedPage:feed.page}:{})};
      }
      if(!feed.coverage.nextPage)lastPage=page;
    }
    throw Error('ths_comment_stock_unbound');
  }
  async comments(target:StockPost,page=1,queryType:1|2=1,rootId?:string){
    id(target.postId);if(!Number.isSafeInteger(page)||page<1||page>100)throw Error('ths_comment_page');
    if(![1,2].includes(queryType))throw Error('ths_comment_sort');
    const d=await this.#request('/lgt/content/open/api/comment/v3/'+(rootId?'child_list':'list'),{pid:target.postId,resource_id:target.postId,biz_type:'1',...(rootId?{root_id:id(rootId)}:{query_type:String(queryType)}),page:String(page),limit:'10',cid:'0'});
    const values=(rootId?(d.child_comments??d.comments):d.comments)??(d.comment_area!=null?[]:undefined);
    if(!Array.isArray(values))throw Error('ths_comment_schema');
    const normalize=(c:any):any=>{
      if(id(c.source_id??c.pid)!==target.postId)throw Error('ths_comment_source_mismatch');
      return {id:id(c.id),sourceId:target.postId,authorId:id(c.uid??c.from_user?.uid),text:String(c.content??''),valid:c.valid,untrusted:true,
        root:id(c.root_id??0),parent:id(c.target_id??0),recipient:c.in_reply_to_uid==null?null:id(c.in_reply_to_uid),replies:(c.child_comments??[]).map(normalize)};
    };
    const items=values.map(normalize);
    if(rootId&&(d.root_comment?.id!=null&&id(d.root_comment.id)!==rootId||items.some((item:any)=>item.root!==rootId)))throw Error('ths_comment_root_changed');
    return {target,page,rootId,count:d.comment_count??d.child_comment_count,area:d.comment_area,items,at:new Date().toISOString()};
  }
  async publishComment(target:StockPost,text:string,thread?:CommentRecipient){
    await preflight(async()=>{
    await this.identity();
    const bound=await this.target(target.stock,target.postId,target.feedPage??1);if(bound.url!==target.url)throw Error('ths_comment_target_changed');
    if(typeof text!=='string'||!text.trim()||text.length>500)throw Error('ths_comment_text');
    await this.#request('/lgt/content/auth/api/comment/v3/publish_check',{resource_id:target.postId,biz_type:'1',from:'0'});
    });
    const d=await this.#request('/lgt/content/auth/api/comment/v3/publish',{}, {pid:target.postId,resource_id:target.postId,biz_type:1,content:text,in_reply_to_uid:thread?id(thread.authorId):0,root_id:thread?id(thread.rootId):0,target_id:thread?id(thread.parentId):0,from:3});
    const commentId=id(d.id);return {accepted:true,commentId,target};
  }
  async observe(target:StockPost,commentId:string,text:string,thread?:CommentRecipient){
    // Official component uses queryType=2 for 最新; recommended ordering may
    // omit a just-posted comment even when it is visible.
    id(commentId);await this.identity();
    for(let page=1;page<=100;page++){
      const rows=await this.comments(target,page,2,thread?.rootId);
      if(rows.items.some((c:{id:string;authorId:string;text:string;valid:unknown;parent:string;recipient:string|null})=>c.id===commentId&&c.authorId===this.#expected&&c.text===text&&c.valid===1&&(!thread||c.parent===thread.parentId&&(c.recipient===null||c.recipient===thread.authorId))))return true;
      if(rows.items.length<10||rows.count!=null&&page*10>=Number(rows.count))return false;
    }
    throw Error('ths_comment_readback_page_limit');
  }
}
