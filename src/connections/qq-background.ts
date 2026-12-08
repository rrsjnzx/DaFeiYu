import {EventEmitter} from 'node:events';
import {createInterface} from 'node:readline';
import {Readable} from 'node:stream';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {readJson,saveJson} from '../chat/state.ts';
import {replyStickerUrl} from '../chat/expression.ts';
import {PersonalWorkspace} from '../work/personal-workspace.ts';
import {qqBindings,savedQqTransport} from './qq-bindings.ts';
import {validateOwnerText,type OwnerMessage,type OwnerDelivery,type QqPurpose} from './qq-owner-channel.ts';

type Segment={type:string;data:Record<string,unknown>};
type Row={message_scene:string;peer_id:number;message_seq:number;sender_id:number;time:number;segments:Segment[]};
type Cursor={head:number;previous?:number;start?:number;delivered:number[];pending?:number[];gapAt?:number};
type Receiver=(message:OwnerMessage)=>Promise<void>;
type Settings={origin:string;token?:string};
type Accounts={role:string;owner:string};
type LoginInfo={uin:number;nickname:string};
type MetadataRequest=<T>(name:string,args?:Record<string,unknown>)=>Promise<T>;
const integer=(n:unknown):n is number=>typeof n==='number'&&Number.isSafeInteger(n)&&n>0;
const digest=(s:string)=>createHash('sha256').update(s).digest('hex');

async function bytes(response:Response,limit:number){
 if(!response.ok||!response.body||Number(response.headers.get('content-length'))>limit){await response.body?.cancel();throw Error('qq_response_invalid');}
 const parts:Uint8Array[]=[];let size=0;
 for await(const chunk of response.body){size+=chunk.length;if(size>limit)throw Error('qq_response_too_large');parts.push(chunk);}
 return Buffer.concat(parts,size);
}

export function backgroundSource(config:Settings|null){
 if(!config||typeof config.origin!=='string')throw Error('qq_background_source_missing');
 let base:URL;
 try{base=new URL(config.origin);}catch{throw Error('qq_background_source_invalid');}
 if(base.protocol!=='http:'||base.hostname!=='127.0.0.1'||!base.port||base.username||base.password||base.search||base.hash||
    (config.token!==undefined&&(typeof config.token!=='string'||config.token.length>4096||/[\r\n]/.test(config.token))))throw Error('qq_background_source_invalid');
 base.pathname=base.pathname.replace(/\/?$/,'/');
 return {origin:base.href,...(config.token&&{token:config.token})};
}
function checkImplementation(impl:{impl_name:string;milky_version:string}){
 if(typeof impl?.impl_name!=='string'||!impl.impl_name.trim()||/napcat|onebot/i.test(impl.impl_name)||!/^1(?:\.|$)/.test(impl.milky_version))throw Error('qq_background_source_not_independent');
}
async function sourceRequest(origin:string,token:string|undefined,name:string,args:Record<string,unknown>,signal:AbortSignal,limit=4_000_000){
 const response=await fetch(new URL('api/'+name,origin),{method:'POST',redirect:'error',
  headers:{'Content-Type':'application/json',...(token&&{Authorization:'Bearer '+token})},body:JSON.stringify(args),signal});
 return JSON.parse((await bytes(response,limit)).toString('utf8'));
}

async function readRole(request:MetadataRequest,role:string){
 const info=await request<LoginInfo>('get_login_info');
 if(!integer(info?.uin)||String(info.uin)!==role)throw Error('qq_protocol_account_changed');
 return info;
}

export async function readBackgroundPair(request:MetadataRequest,{role,owner}:Accounts){
 if(role===owner||!integer(Number(owner))||String(Number(owner))!==owner)throw Error('qq_binding_invalid');
 const login=await readRole(request,role);
 const entry=await request<{friend?:{user_id?:number}}>('get_friend_info',{user_id:Number(owner),no_cache:true});
 if(!integer(entry?.friend?.user_id)||String(entry.friend.user_id)!==owner)throw Error('qq_protocol_account_changed');
 return login;
}

// Registration verifies only the two specified accounts, before saving the source.
export async function verifyBackgroundPair(config:Settings,accounts:Accounts){
 const source=backgroundSource(config);
 const get=async(name:string,args:Record<string,unknown>={})=>{
  const body=await sourceRequest(source.origin,source.token,name,args,AbortSignal.timeout(5000),65536);
  if(body?.status!=='ok'||body.retcode!==0||!body.data)throw Error('qq_background_api_failed');
  return body.data;
 };
 checkImplementation(await get('get_impl_info'));
 await readBackgroundPair(get,accounts);
 return source;
}

// This adapter consumes a separately authenticated ordinary-account source.
// The candidate never launches a QQ client, imports a login, or contacts OneBot.
export class QqBackgroundTransport extends EventEmitter implements OwnerDelivery {
 readonly transportId='qq-background' as const;
 readonly supportsWorkspaceImages=true;readonly supportsStickers=true;
 readonly accounts;
 readonly #root:string;readonly #base:URL;readonly #token?:string;
 #cursorFile='';#cursor?:Cursor;#active?:AbortController;#receiver?:Receiver;
 #queue:Promise<unknown>=Promise.resolve();#impl?:string;
 ready=false;lastPacketAt=0;
 get implementation(){return this.#impl;}
 get historyGapAt(){return this.#cursor?.gapAt;}
 constructor(root:string){
  super();this.#root=root;this.accounts=Object.freeze(qqBindings(root));
  if(!this.accounts.role||!this.accounts.owner||savedQqTransport(root)!==this.transportId)throw Error('qq_binding_invalid');
  const config=backgroundSource(readJson<Settings|null>(join(root,'private/qq-background.json'),null));
  this.#base=new URL(config.origin);this.#token=config.token;
 }
 #check(){
  const now=qqBindings(this.#root);
  if(savedQqTransport(this.#root)!==this.transportId||now.role!==this.accounts.role||now.owner!==this.accounts.owner){this.close();throw Error('qq_protocol_account_changed');}
  const config=backgroundSource(readJson<Settings|null>(join(this.#root,'private/qq-background.json'),null));
  if(config.origin!==this.#base.href||config.token!==this.#token){this.close();throw Error('qq_protocol_account_changed');}
  if(!this.#active)throw Error('qq_protocol_not_sent');
  return this.#active;
 }
 #auth(){return this.#token?{Authorization:'Bearer '+this.#token}:{} as Record<string,string>;}
 async #api<T>(name:string,args:Record<string,unknown>={}):Promise<T>{
  const session=this.#check();
  const body=await sourceRequest(this.#base.href,this.#token,name,args,AbortSignal.any([session.signal,AbortSignal.timeout(12000)]));
  if(body.retcode===-403){
   if(this.#active===session)this.close();
   throw Error('qq_protocol_not_sent');
  }
  if(body.status!=='ok'||body.retcode!==0||body.data==null)throw Error('qq_background_api_failed');
  if(session!==this.#active)throw Error('qq_protocol_disconnected');
  this.#check();
  return body.data;
 }
 #conversation(){return {message_scene:'friend',peer_id:Number(this.accounts.owner)};}
 #valid(row:Row){
  return row?.message_scene==='friend'&&String(row.peer_id)===this.accounts.owner&&integer(row.message_seq)&&integer(row.time)&&
    [this.accounts.owner,this.accounts.role].includes(String(row.sender_id))&&Array.isArray(row.segments)&&row.segments.every(s=>s&&typeof s.type==='string'&&s.data&&typeof s.data==='object');
 }
 #history(start?:number,limit=30){
  return this.#api<{messages:Row[];next_message_seq?:number}>('get_history_messages',{...this.#conversation(),...(start!==undefined&&{start_message_seq:start}),limit});
 }
 #save(){saveJson(this.#cursorFile,this.#cursor);}
 #serial<T>(fn:()=>Promise<T>){
  const session=this.#check();
  const task=this.#queue.then(()=>{if(session!==this.#check())throw Error('qq_protocol_disconnected');return fn();});
  this.#queue=task.catch(()=>{});return task;
 }
 async connect(recover?:()=>Promise<void>){
  await this.#queue;
  if(this.#active)throw Error('qq_protocol_already_connected');
  const session=this.#active=new AbortController();
  try{
   const impl=await this.#api<{impl_name:string;milky_version:string}>('get_impl_info');
   checkImplementation(impl);
   const info=await this.#identity(true);
   this.#impl=impl.impl_name;
   const binding=digest(JSON.stringify([this.#base.href,impl.impl_name,this.accounts.role,this.accounts.owner]));
   this.#cursorFile=join(this.#root,'private/qq-background',binding,'cursor.json');
   this.#cursor=readJson<Cursor|undefined>(this.#cursorFile,undefined);
   if(!this.#cursor){
    // Snapshot the existing tail BEFORE subscribing. A message arriving during
    // the handshake is newer than this persisted boundary and can be recovered.
    const {messages}=await this.#history(undefined,1);
    if(!Array.isArray(messages)||messages.some(row=>!this.#valid(row)))throw Error('qq_history_invalid');
    const start=Math.max(0,...messages.map(row=>row.message_seq));
    this.#cursor={start,head:start,delivered:[]};this.#save();
   }
   this.#cursor.start??=this.#cursor.head;
   const timeout=setTimeout(()=>session.abort(),12000);
   let stream:Response;
   try{stream=await fetch(new URL('event',this.#base),{headers:{Accept:'text/event-stream',...this.#auth()},redirect:'error',signal:session.signal});}finally{clearTimeout(timeout);}
   if(!stream.ok||!stream.body||stream.headers.get('content-type')?.split(';')[0].trim()!=='text/event-stream')throw Error('qq_background_events_unavailable');
   this.ready=true;this.lastPacketAt=Date.now();
   // The HTTP stream buffers during recovery. Drain it after the durable
   // receiver is installed; pushes also found in history share the same ID.
   await recover?.();
   if(this.#check()!==session)throw Error('qq_protocol_disconnected');
   void this.#events(stream.body,session).catch(()=>{}).finally(()=>{if(session===this.#active)this.close();});
   return {user_id:info.uin,nickname:info.nickname,source:this.transportId,implementation:this.#impl};
  }catch(error){if(this.#active===session)this.close();throw error;}
 }
 async #identity(verifyFriend=false){
  const request=this.#api.bind(this);
  try{
   return verifyFriend?await readBackgroundPair(request,this.accounts):await readRole(request,this.accounts.role);
  }catch(error){
   if(error instanceof Error&&error.message==='qq_protocol_account_changed')this.close();
   throw error;
  }
 }
 async #events(body:NonNullable<Response['body']>,session:AbortController){
  const stream=Readable.fromWeb(body as Parameters<typeof Readable.fromWeb>[0]);
  const lines=createInterface({input:stream,crlfDelay:Infinity});
  let data='',type='';
  try{
   for await(const line of lines){
    if(this.#active!==session)break;
    this.lastPacketAt=Date.now();
    if(line.startsWith('event:'))type=line.slice(6).trim();
    else if(line.startsWith('data:')){data+=line.slice(5).replace(/^ /,'')+'\n';if(data.length>1_000_000)throw Error('qq_event_invalid');}
    else if(!line){
     if(data&&(type==='milky_event'||!type)){
      const event=JSON.parse(data);
      if(String(event.self_id)!==this.accounts.role)throw Error('qq_protocol_account_changed');
      if(event.event_type==='bot_offline')break;
      if(event.event_type==='message_receive'&&this.#valid(event.data)&&String(event.data.sender_id)===this.accounts.owner){
       await this.#serial(()=>this.#deliver(event.data,this.#receiver));
      }
     }
     data='';type='';
    }
   }
  }finally{lines.close();stream.destroy();}
 }
 #message(row:Row):OwnerMessage{
  const images:string[]=[];
  const text=row.segments.map((s,i)=>{
   if(s.type==='image'||s.type==='market_face'){
    images.push(row.message_seq+'.'+i);
    return s.type==='market_face'||s.data.sub_type==='sticker'?'[QQ贴纸]':'[图片附件]';
   }
   if(s.type==='text')return typeof s.data.text==='string'?s.data.text:'';
   if(s.type==='face')return '[QQ表情]';
   if(s.type==='reply')return '[引用了先前消息]';
   return '[非文字消息]';
  }).join('').trim();
  return {id:['qqbg',this.accounts.role,this.accounts.owner,row.message_seq].join('-'),text,time:row.time*1000,receivedAt:Date.now(),...(images.length?{images}:{})};
 }
 async #deliver(row:Row,receive?:Receiver){
  const c=this.#cursor!;
  if(String(row.sender_id)!==this.accounts.owner||row.message_seq<=c.start!||c.delivered.includes(row.message_seq))return;
  const message=this.#message(row);if(!message.text)return;
  if(!(c.pending??=[]).includes(row.message_seq)){c.pending.push(row.message_seq);this.#save();}
  if(!receive){this.emit('owner',message);return;}
  const session=this.#check();
  try{
   await receive(message);
  }catch(error){
   if(!(error instanceof Error)||error.message!=='qq_attachment_not_saved')throw error;
   // The next history scan retries the attachment. Other turns can still arrive.
   c.gapAt??=Date.now();this.#save();return;
  }
  if(this.#check()!==session)throw Error('qq_protocol_disconnected');
  c.delivered.push(row.message_seq);c.pending=c.pending.filter(seq=>seq!==row.message_seq);this.#save();
 }
 recoverOwnerHistory(_since:number,receive:Receiver):Promise<'gap'|'complete'>{
  this.#receiver=receive;
  return this.#serial(async()=>{
   await this.#identity();
   const cursor=this.#cursor!,messages=new Map<number,Row>();
   const overlap=cursor.previous??cursor.head;
   let next:number|undefined,anchored=false,newest=cursor.head;
   do{
    const page=await this.#history(next);
    if(!Array.isArray(page.messages)||page.messages.some(row=>!this.#valid(row)))throw Error('qq_history_invalid');
    const rows=page.messages.toSorted((a,b)=>a.message_seq-b.message_seq);
    if(rows.length)newest=Math.max(newest,rows.at(-1)!.message_seq);
    // History can expose a delayed message below a previously seen sequence.
    // Reconcile the overlap, using the same durable inbox ID as a live push.
    for(const row of rows)if(row.message_seq>cursor.start!)messages.set(row.message_seq,row);
    // Either of the two last confirmed rows establishes continuity, even
    // after a recall. Read down to their overlap to include late arrivals.
    if(rows.some(row=>row.message_seq===cursor.head||row.message_seq===overlap))anchored=true;
    if(rows.some(row=>row.message_seq<=overlap))break;
    if(page.next_message_seq==null){anchored ||= cursor.head===0;break;}
    if(!integer(page.next_message_seq)||(next!==undefined&&page.next_message_seq>=next))throw Error('qq_history_cursor_stalled');
    next=page.next_message_seq;
   }while(true);
   for(const seq of cursor.pending??[]){
    if(messages.has(seq))continue;
    try{messages.set(seq,await this.#row(seq));}
    catch{
     // A missing row stays pending while other messages can still be saved.
     this.#check();
    }
   }
   for(const row of [...messages.values()].sort((a,b)=>a.message_seq-b.message_seq))await this.#deliver(row,receive);
   if(!anchored||cursor.pending?.length){cursor.gapAt??=Date.now();this.#save();return 'gap';}
   let previous=overlap;
   if(cursor.head<newest)previous=cursor.head;
   for(const seq of messages.keys())if(seq<newest&&seq>previous)previous=seq;
   if(previous>0&&previous<newest)cursor.previous=previous;
   cursor.head=newest;
   const recent=cursor.delivered.filter(seq=>seq<=newest).sort((a,b)=>a-b).slice(-60);
   cursor.delivered=recent.concat(cursor.delivered.filter(seq=>seq>newest));
   delete cursor.gapAt;this.#save();
   this.lastPacketAt=Date.now();return 'complete';
  });
 }
 async #mediaBytes(s:Segment){
  let source:unknown;
  if(s.type==='market_face')source=s.data.url;
  else if(s.type==='image'&&typeof s.data.resource_id==='string'){
   source=(await this.#api<{url:string}>('get_resource_temp_url',{resource_id:s.data.resource_id})).url;
  }
  if(typeof source!=='string')throw Error('qq_image_unavailable');
  const address=new URL(source),session=this.#check();
  const local=address.origin===this.#base.origin&&address.pathname.startsWith(this.#base.pathname+'media/');
  const cdn=address.protocol==='https:'&&!address.port&&/(?:^|\.)(?:qpic\.cn|qq\.com(?:\.cn)?|gtimg\.cn|gtimg\.com)$/.test(address.hostname);
  if(address.username||address.password||!(local||cdn))throw Error('qq_image_source_invalid');
  const response=await fetch(address,{redirect:'error',signal:AbortSignal.any([session.signal,AbortSignal.timeout(12000)])});
  return bytes(response,10_000_000);
 }
 async #row(seq:number){
  if(!integer(seq))throw Error('qq_message_invalid');
  const {message}=await this.#api<{message:Row}>('get_message',{...this.#conversation(),message_seq:seq});
  if(!this.#valid(message)||message.message_seq!==seq)throw Error('qq_message_invalid');
  return message;
 }
 async readOwnerImage(handle:string){
  const match=/^([1-9]\d*)\.(\d+)$/.exec(handle);
  if(!match)throw Error('qq_image_not_received');
  const row=await this.#row(Number(match[1])),segment=row.segments[Number(match[2])];
  if(String(row.sender_id)!==this.accounts.owner||!segment)throw Error('qq_image_not_received');
  return this.#mediaBytes(segment);
 }
 async #attachment(sticker?:string,asset?:string){
  try{
   if(sticker!==undefined){const file=replyStickerUrl(sticker);if(!file)throw Error();return await readFile(file);}
   if(asset!==undefined)return new PersonalWorkspace(join(this.#root,'private/character/workspace')).image(asset,{forSharing:true}).bytes;
  }catch{throw Error('qq_protocol_send_invalid');}
 }
 async sendOwner(text:string,purpose:QqPurpose='chat',sticker?:string,asset?:string){
  if(sticker!==undefined){
   if(text!==''||asset!==undefined)throw Error('qq_protocol_send_invalid');
  }else if(text!==''||asset===undefined)validateOwnerText(text,purpose);
  if(!this.ready)throw Error('qq_protocol_not_sent');
  const segments:Segment[]=text?[{type:'text',data:{text}}]:[];
  const image=await this.#attachment(sticker,asset);
  if(image)segments.push({type:'image',data:{uri:'base64://'+image.toString('base64'),sub_type:sticker?'sticker':'normal'}});
  try{await this.#identity(true);}catch(error){
   if(error instanceof Error&&error.message==='qq_protocol_account_changed')throw error;
   throw Error('qq_protocol_not_sent',{cause:error});
  }
  const sent=await this.#api<{message_seq:number}>('send_private_message',{user_id:Number(this.accounts.owner),message:segments});
  if(!integer(sent.message_seq))throw Error('qq_protocol_send_unknown');
  return sent.message_seq;
 }
 async observeSent(seq:number,text:string,sticker?:string,asset?:string){
  await this.#identity();
  const row=await this.#row(seq);
  if(String(row.sender_id)!==this.accounts.role||row.segments.some(s=>!['text','image'].includes(s.type))||
     row.segments.filter(s=>s.type==='text').map(s=>s.data.text).join('')!==text)return false;
  const images=row.segments.filter(s=>s.type==='image');
  if(sticker===undefined&&asset===undefined)return images.length===0;
  if(images.length!==1||images[0]!.data.sub_type!==(sticker?'sticker':'normal'))return false;
  const image=await this.#attachment(sticker,asset);
  return !!image&&(await this.#mediaBytes(images[0]!)).equals(image);
 }
 close(){
  const connected=this.ready;this.ready=false;this.#active?.abort();this.#active=undefined;this.#receiver=undefined;
  if(connected)this.emit('offline');
 }
}
