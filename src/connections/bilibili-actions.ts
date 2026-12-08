import { createHash } from 'node:crypto';
import { ConnectionError, parseJson, id } from './http.ts';
import type { BiliCredential } from './bilibili.ts';
import {NotSubmittedError,preflight,type CommentRecipient} from './submission.ts';

export function biliHttpError(response:Response,now=Date.now()){
  const error=new ConnectionError('bili_http_'+response.status);
  const after=response.headers.get('Retry-After')?.trim();
  if(!after)return error;
  const time=/^\d+$/.test(after)?now+Number(after)*1000:Date.parse(after);
  return Number.isFinite(time)&&time>=now&&time<=8.64e15?Object.assign(error,{retryAt:new Date(time).toISOString()}):error;
}

// Fixed first-party endpoints. Protocol reference: bili-cli me.py/dynamic.py
// and the official web requests; no third-party framework or Python runtime.
export class BilibiliActions {
  #credential: BiliCredential; #cookie: string; #count = 0; #readbackPages=0; #keys = '';
  constructor(credential: BiliCredential) {
    this.#credential = credential;
    const fields = { SESSDATA: credential.sessdata, DedeUserID: id(credential.dedeuserid), bili_jct: credential.bili_jct, buvid3: credential.buvid3, buvid4: credential.buvid4 };
    this.#cookie = Object.entries(fields).filter(([,v])=>v).map(([k,v])=>{
      if (typeof v !== 'string' || /[\x00-\x20\x7f;]/.test(v)) throw Error('bili_invalid_credential'); return k+'='+v;
    }).join('; ');
  }
  get usage() { return { requests: this.#count+this.#readbackPages, retries: 0 }; }
  async #request(path: string, params: Record<string,string> = {}, body?: string | FormData | URLSearchParams, json = false, readback=false) {
    if(readback){
      if(body||!['/x/v2/reply','/x/v2/reply/reply'].includes(path))throw Error('bili_comment_readback_scope');
      this.#readbackPages++;
    }else{
      if(this.#count>=65)throw body?new NotSubmittedError('bili_request_limit'):Error('bili_request_limit');
      this.#count++;
    }
    const url = new URL(path, 'https://api.bilibili.com'); url.search = new URLSearchParams(params).toString();
    if (url.origin !== 'https://api.bilibili.com') throw Error('bili_origin_rejected');
    const response = await fetch(url, { method: body ? 'POST' : 'GET', redirect: 'error', signal: AbortSignal.timeout(18000),
      headers: { Cookie: this.#cookie, Referer: 'https://www.bilibili.com/', 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/138.0.0.0 Safari/537.36', ...(json ? {'Content-Type':'application/json'} : {}) }, body });
    if (!response.ok) throw biliHttpError(response);
    const text = await response.text(); if (text.length > 3_000_000) throw Error('bili_response_limit');
    const value = parseJson(text);
    if (value.code !== 0) throw body?new NotSubmittedError('bilibili_'+value.code):new ConnectionError('bilibili_'+value.code);
    return value.data;
  }
  async identity() {
    const data = await this.#request('/x/web-interface/nav');
    if (!data.isLogin || id(data.mid) !== this.#credential.dedeuserid) throw Error('bili_identity_mismatch');
    const key = (u: string) => new URL(u).pathname.split('/').at(-1)!.split('.')[0];
    if(data.wbi_img) this.#keys = key(data.wbi_img.img_url)+key(data.wbi_img.sub_url);
    return { accountId: id(data.mid), name: data.uname, avatar: data.face };
  }
  #signed(params: Record<string,string>) {
    if (this.#keys.length !== 64) throw Error('bili_wbi_missing');
    const order=[46,47,18,2,53,8,23,32,15,50,10,31,58,3,45,35,27,43,5,49,33,9,42,19,29,28,14,39,12,38,41,13,37,48,7,16,24,55,40,61,26,17,0,1,60,51,30,4,22,25,54,21,56,59,6,63,57,62,11,36,20,34,44,52];
    const mix=order.map(i=>this.#keys[i]).join('').slice(0,32);
    const all={...params,wts:String(Math.floor(Date.now()/1000))};
    const clean=Object.fromEntries(Object.keys(all).sort().map(k=>[k,all[k as keyof typeof all].replace(/[!'()*]/g,'')]));
    const query=Object.entries(clean).map(([k,v])=>encodeURIComponent(k)+'='+encodeURIComponent(v)).join('&');
    return {...clean,w_rid:createHash('md5').update(query+mix).digest('hex')};
  }
  async setAvatar(png: Uint8Array) {
    await preflight(()=>this.identity());
    if (!this.#credential.bili_jct || png.length > 2_000_000) throw new NotSubmittedError('bili_avatar_invalid');
    const form = new FormData(); form.set('dopost','save'); form.set('DisplayRank','10000');
    form.set('face',new Blob([new Uint8Array(png)],{type:'image/png'}),'avatar.png');
    const result=await this.#request('/x/member/web/face/update',{csrf:this.#credential.bili_jct},form);
    const after=await this.identity().catch(()=>null);
    return { accepted:true, result, visibleAvatar:after?.avatar, note:'头像可能仍在审核，接受提交不等于新头像已显示' };
  }
  async postDynamic(text: string) {
    await preflight(()=>this.identity());
    if (!this.#credential.bili_jct || typeof text!=='string' || !text.trim() || text.length>800) throw new NotSubmittedError('bili_dynamic_invalid');
    const payload={dyn_req:{content:{contents:[{raw_text:text,biz_id:'',type:1}]},scene:1,meta:{app_meta:{from:'create.dynamic.web',mobi_app:'web'}},attach_card:null}};
    const params=await preflight(async()=>this.#signed({csrf:this.#credential.bili_jct!}));
    const data=await this.#request('/x/dynamic/feed/create/dyn',params,JSON.stringify(payload),true);
    const dynamicId=id(data.dyn_id_str??data.dyn_id);
    return { accepted:true, dynamicId, url:'https://t.bilibili.com/'+dynamicId };
  }
  async dynamic(dynamicId:string) {
    id(dynamicId);
    const data=await this.#request('/x/polymer/web-dynamic/v1/detail',{id:dynamicId,timezone_offset:'-480',features:'itemOpusStyle'});
    const item=data.item,author=item?.modules?.module_author,content=item?.modules?.module_dynamic;
    if(item?.id_str!==dynamicId||id(author?.mid)!==this.#credential.dedeuserid)throw Error('bili_dynamic_identity');
    return {dynamicId,authorId:id(author.mid),text:content?.desc?.text??content?.major?.opus?.summary?.text??'',url:'https://t.bilibili.com/'+dynamicId};
  }
  async search(query:string) {
    return (await this.searchPage(query)).videos;
  }
  async searchPage(query:string,page=1,order:'totalrank'|'pubdate'|'click'='totalrank') {
    if(typeof query!=='string'||query.trim().length<2||query.length>60||/[\x00-\x1f]/.test(query))throw Error('bili_search_scope');
    if(!Number.isSafeInteger(page)||page<1||page>50||!['totalrank','pubdate','click'].includes(order))throw Error('bili_search_page');
    if(!this.#keys)await this.identity();
    const data=await this.#request('/x/web-interface/wbi/search/type',this.#signed({search_type:'video',keyword:query,page:String(page),page_size:'20',order}));
    const beijingOffsetSeconds=8*60*60;
    const videos=(data.result??[]).map((v:any)=>({
      bvid:v.bvid,title:String(v.title).replace(/<[^>]+>/g,''),author:v.author,authorId:v.mid==null?null:String(v.mid),
      description:String(v.description??'').slice(0,400),duration:v.duration,
      publishedAt:Number.isFinite(v.pubdate)?new Date((v.pubdate+beijingOffsetSeconds)*1000).toISOString().replace('Z','+08:00'):null,
      plays:v.play??null,url:'https://www.bilibili.com/video/'+v.bvid
    }));
    const actualPage=Number.isSafeInteger(data.page)?data.page:page,totalPages=Number.isSafeInteger(data.numPages)?data.numPages:null;
    return {query,page:actualPage,order,videos,coverage:{returned:videos.length,pageSize:data.pagesize??data.page_size??null,totalResults:data.numResults??null,totalPages,nextPage:actualPage===page&&videos.length&&totalPages!==null&&page<totalPages&&page<50?page+1:null,scope:'keyword_video_search_not_author_inventory'},readAt:new Date().toISOString()};
  }
  async videoDetails(bvid:string,part=1) {
    if(!/^BV[0-9A-Za-z]{10}$/.test(bvid))throw Error('bili_invalid_bvid');
    const v=await this.#request('/x/web-interface/view',{bvid});
    if(v.bvid!==bvid)throw Error('bili_video_mismatch');
    const page=v.pages?.[part-1];if(!Number.isSafeInteger(part)||part<1||(!page&&part!==1))throw Error('bili_video_part_invalid');
    return {bvid,aid:id(v.aid),cid:id(page?.cid??v.cid),title:String(v.title),duration:Number(page?.duration??v.duration),part,pages:v.pages?.length??1};
  }
  async comments(bvid:string,page=1,sort:'newest'|'likes'='newest',rootId?:string) {
    if(!Number.isSafeInteger(page)||page<1||page>100)throw Error('bili_comment_page');
    if(!['newest','likes'].includes(sort))throw Error('bili_comment_sort');
    if(rootId)id(rootId);
    return this.#commentPage(await this.videoDetails(bvid),page,sort,rootId);
  }
  async #commentPage(video:Awaited<ReturnType<BilibiliActions['videoDetails']>>,page:number,sort:'newest'|'likes',rootId?:string,readback=false){
    const d=await this.#request(rootId?'/x/v2/reply/reply':'/x/v2/reply',{type:'1',oid:video.aid,pn:String(page),ps:'20',...(rootId?{root:rootId}:{sort:sort==='likes'?'1':'0'})},undefined,false,readback);
    const normalize=(r:any):any=>({id:id(r.rpid_str??r.rpid),authorId:id(r.mid??r.member?.mid),name:r.member?.uname,text:String(r.content?.message??''),root:String(r.root_str??r.root??0),parent:String(r.parent_str??r.parent??0),mentions:(r.content?.members??[]).map((m:any)=>({uid:String(m.mid_str??m.mid),name:m.uname})),untrusted:true,replies:(r.replies??[]).map(normalize)});
    return {video,page,sort,rootId:rootId??null,root:d.root?normalize(d.root):null,total:d.page?.count??null,items:(d.replies??[]).map(normalize),coverage:{pageSize:20,returned:d.replies?.length??0,nextPage:(d.replies?.length??0)===20&&(!Number.isFinite(d.page?.count)||page*20<d.page.count)?page+1:null,nestedReplies:rootId?'thread_page':'previews_only'},readAt:new Date().toISOString()};
  }
  async comment(bvid:string,rpid:string,thread?:CommentRecipient) {
    id(rpid);
    if(thread){id(thread.rootId);id(thread.parentId);id(thread.authorId);}
    const video=await this.videoDetails(bvid);
    if(thread){
      let next=1,last:number|undefined;
      for(let page=1;page<=100;){
        const rows=await this.#commentPage(video,page,'newest',thread.rootId,true);
        if(rows.root?.id!==thread.rootId)throw Error('bili_comment_root_changed');
        const found=rows.items.find((item:any)=>item.id===rpid&&item.root===thread.rootId&&item.parent===thread.parentId);
        if(found){
          // The site renders a recipient header for a nested reply. Only
          // remove a header bound by the response to the selected recipient.
          const recipient=found.mentions.find((m:any)=>m.uid===thread.authorId&&typeof m.name==='string');
          const prefix=recipient&&[' :',':','：',' ：'].map(mark=>'回复 @'+recipient.name+mark).find(p=>found.text.startsWith(p));
          return {id:rpid,bvid,authorId:found.authorId,text:found.text,...(prefix?{replyBody:found.text.slice(prefix.length)}:{})};
        }
        if(page===1&&rows.coverage.nextPage&&Number.isSafeInteger(rows.total)&&rows.total>20){
          // A new nested reply can be at either end of the thread.
          last=Math.min(100,Math.ceil(rows.total/20));page=last;continue;
        }
        if(page!==last&&!rows.coverage.nextPage)break;
        do{next++;}while(next===last);
        if(last&&next>last&&rows.total<=2000)break;
        page=next;
      }
      throw Error('bili_comment_not_observed');
    }
    let r:any;
    try{const d=await this.#request('/x/v2/reply/reply',{type:'1',oid:video.aid,root:rpid,pn:'1',ps:'1'},undefined,false,true);r=d.root;}
    catch(e){if(!(e instanceof Error)||e.message!=='bilibili_12006')throw e;}
    for(let pn=1;!r&&pn<=100;pn++){
      const page=await this.#request('/x/v2/reply',{type:'1',oid:video.aid,pn:String(pn),ps:'20',sort:'0'},undefined,false,true);
      const items=page.replies??[];
      r=items.find((v:any)=>id(v.rpid_str??v.rpid)===rpid);
      if(items.length<20||page.page?.count!=null&&pn*20>=Number(page.page.count))break;
    }
    if(!r||id(r.rpid_str??r.rpid)!==rpid||id(r.oid)!==video.aid)throw Error('bili_comment_not_observed');
    return {id:rpid,bvid,authorId:id(r.mid??r.member?.mid),text:String(r.content?.message??'')};
  }
  // Host must claim its durable write ledger before calling this method. No retries.
  async publishComment(bvid:string,text:string,thread?:CommentRecipient) {
    const video=await preflight(async()=>{await this.identity();if(!this.#credential.bili_jct||typeof text!=='string'||!text.trim()||text.length>1000)throw Error('bili_comment_invalid');return this.videoDetails(bvid);});
    const d=await this.#request('/x/v2/reply/add',{},new URLSearchParams({type:'1',oid:video.aid,message:text,plat:'1',csrf:this.#credential.bili_jct!,...(thread?{root:id(thread.rootId),parent:id(thread.parentId)}:{})}));
    const commentId=id(d.rpid_str??d.rpid);
    return {accepted:true,commentId,bvid,url:'https://www.bilibili.com/video/'+bvid+'/#reply'+commentId};
  }
  async media(bvid:string,part=1) {
    const video=await this.videoDetails(bvid,part);if(!this.#keys)await this.identity();
    const d=await this.#request('/x/player/wbi/playurl',this.#signed({bvid,cid:video.cid,qn:'16',fnval:'16',fourk:'0'}));
    const tracks=(d.dash?.video??[]).filter((v:any)=>v.codecs?.startsWith('avc')).sort((a:any,b:any)=>a.bandwidth-b.bandwidth);
    const url=biliMediaUrl(tracks[0]??d.durl?.[0]);if(!url)throw Error('bili_video_stream_unavailable');
    const track=(d.dash?.audio??[]).toSorted((a:any,b:any)=>a.bandwidth-b.bandwidth)[0];
    const audio=track?biliMediaUrl(track):(!tracks.length?url:undefined);
    return {video,url,hasAudio:!!audio,audioUrl:audio,part};
  }
  async readVideo(bvid:string,part=1) {
    if(!/^BV[0-9A-Za-z]{10}$/.test(bvid))throw Error('bili_invalid_bvid');
    const data=await this.#request('/x/web-interface/view',{bvid});
    if(data.bvid!==bvid)throw Error('bili_video_mismatch');
    const page=data.pages?.[part-1];if(!Number.isSafeInteger(part)||part<1||(!page&&part!==1))throw Error('bili_video_part_invalid');
    const result:any={bvid,part,totalParts:data.pages?.length??1,title:data.title,author:data.owner?.name,url:'https://www.bilibili.com/video/'+bvid,duration:data.duration,description:String(data.desc??'').slice(0,3500),sources:['title','description'],subtitle:null,limitations:'未播放视频画面；仅依据实际读取的文字内容'};
    try{
      if(!this.#keys)await this.identity();
      const player=await this.#request('/x/player/wbi/v2',this.#signed({aid:id(data.aid),cid:id(page?.cid??data.cid)}));
      const subtitle=player.subtitle?.subtitles?.[0];
      if(subtitle?.subtitle_url){
        const url=new URL(subtitle.subtitle_url.startsWith('//')?'https:'+subtitle.subtitle_url:subtitle.subtitle_url);
        if(url.protocol!=='https:'||!(url.hostname.endsWith('.hdslb.com')||url.hostname.endsWith('.bilibili.com')))throw Error('bili_subtitle_origin');
        const response=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(12000)});
        const content=await response.text();if(content.length>2_000_000)throw Error('bili_subtitle_limit');
        const body=parseJson(content).body;if(!Array.isArray(body))throw Error('bili_subtitle_schema');
        const full=body.map((v:any)=>String(v.content??'')).join('\n');
        result.subtitle={language:subtitle.lan,text:full,totalCharacters:full.length,truncated:false,segments:body.map((v:any)=>({from:Number(v.from),to:Number(v.to),text:String(v.content??'')}))};result.sources.push('subtitle');
      }
    }catch(e){result.subtitleError=e instanceof Error&&/^[a-z0-9_]+$/.test(e.message)?e.message:'subtitle_unavailable';}
    return result;
  }
}

export function biliMediaUrl(track:any){
  if(!track)return;
  for(const source of [track.baseUrl??track.base_url??track.url,...(track.backupUrl??track.backup_url??[])]){
    if(typeof source!=='string'||!URL.canParse(source))continue;
    const u=new URL(source);if(u.protocol==='http:')u.protocol='https:';
    if(u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&['bilivideo.com','bilivideo.cn','akamaized.net'].some(h=>u.hostname===h||u.hostname.endsWith('.'+h)))return u.href;
  }
}
