import {replyStickerUrl} from '../chat/expression.ts';
import { EventEmitter } from 'node:events';
import { createHash, randomUUID } from 'node:crypto';
import {readFile,stat} from 'node:fs/promises';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {validateOwnerText,type OwnerDelivery,type OwnerMessage} from './qq-owner-channel.ts';
import {PersonalWorkspace} from '../work/personal-workspace.ts';

import {OWNER_QQ,ROLE_QQ,qqBindings,qqTransportKind} from './qq-bindings.ts';
export {OWNER_QQ,ROLE_QQ};
export {validateOwnerText,type OwnerMessage};
type Accounts=ReturnType<typeof qqBindings>;
type Config=Accounts & {host:string;port:number;token:string};
const imageId=(value:unknown):value is string=>typeof value==='string'&&/^[a-zA-Z0-9_.{}-]{1,160}$/.test(value)&&!value.includes('..');
type Packet = Record<string, any>;
function matchesImage(segment:Packet,expected:Buffer){
  const file=segment.data?.file;
  if(typeof file!=='string')return false;
  if(file.startsWith('base64://'))return Buffer.from(file.slice(9),'base64').equals(expected);
  const digest=/^([a-f0-9]{32})(?:\.(?:png|jpe?g|webp|gif))?$/i.exec(file)?.[1];
  return digest?.toLowerCase()===createHash('md5').update(expected).digest('hex');
}
export function openQqTransport(root:string){
  let config:Config;
  try{config=JSON.parse(readFileSync(join(root,'private/napcat-v4.18.41/connection.json'),'utf8').replace(/^\uFEFF/,''));}
  catch{throw Error('qq_protocol_config');}
  return new QqOneBot(config,qqBindings(root),()=>qqTransportKind(root)==='onebot-native'?qqBindings(root):{owner:'',role:''},new PersonalWorkspace(join(root,'private/character/workspace')));
}

export function ownerMessage(event: Packet, receivedAt = Date.now(), accounts:Accounts={role:ROLE_QQ,owner:OWNER_QQ}): OwnerMessage | null {
  if (event.post_type !== 'message' || event.message_type !== 'private' || event.sub_type !== 'friend' ||
    String(event.self_id) !== accounts.role || String(event.user_id) !== accounts.owner || String(event.sender?.user_id) !== accounts.owner || event.group_id) return null;
  if (!Number.isSafeInteger(event.message_id) || !event.message_id || !Number.isSafeInteger(event.time) || event.time < 1 || !Array.isArray(event.message)) return null;
  const replyIds:string[]=[];
  const text = event.message.map((s: Packet) => {
    if (s.type === 'text' && typeof s.data?.text === 'string') return s.data.text;
    if (s.type === 'reply') {
      const id=String(s.data?.id??'');
      if(!/^-?\d{1,20}$/.test(id))return '[引用了先前消息]';
      replyIds.push(id);return '[引用消息 '+id+']';
    }
    if (s.type === 'face') {
      const id=String(s.data?.id??''),name=String(s.data?.text??s.data?.summary??'').replace(/[\r\n\[\]]/g,' ').slice(0,50).trim();
      return '[QQ表情'+(name?' '+name:'')+(/^\d{1,8}$/.test(id)?' #'+id:'')+']';
    }
    if (s.type === 'image') return imageId(s.data?.file)?'[图片附件]':'[图片接收失败：缺少可用的附件标识，无法查看]';
    if (s.type === 'record') return '[语音，当前未读取语音内容]';
    return '[非文字消息，当前未读取内容]';
  }).join('').trim();
  if (!text || text.length > 6000) return null;
  const images=event.message.filter((s:Packet)=>s.type==='image'&&imageId(s.data?.file)).map((s:Packet)=>s.data.file);
  return { id: String(event.message_id), text, time: event.time * 1000, receivedAt,...(images.length?{images}: {}),...(replyIds.length?{replyIds}: {}) };
}

// Outgoing media can only reference a bundled sticker or the character's catalog.
// The model never receives access to raw actions, tokens, or arbitrary recipients.
export class QqOneBot extends EventEmitter implements OwnerDelivery {
  readonly transportId='onebot-native' as const;
  readonly accounts:Readonly<Accounts>;
  readonly #readAccounts?:()=>Accounts;
  readonly #workspace?:PersonalWorkspace;
  get supportsWorkspaceImages(){return this.#workspace!==undefined;}
  #url: string; #socket?: WebSocket; #ready = false;
  #ownerImages=new Set<string>();
  #pending = new Map<string, { action:string;resolve: (v: Packet) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }>();
  lastPacketAt = 0;
  constructor(config:Config|null,accounts:Accounts={role:ROLE_QQ,owner:OWNER_QQ},readAccounts?:()=>Accounts,workspace?:PersonalWorkspace) {
    super();
    if (!accounts.role || !accounts.owner || config?.host !== '127.0.0.1' || !Number.isInteger(config.port) || config.port<1 || config.port>65535 || config.role !== accounts.role || config.owner !== accounts.owner || !/^[a-f0-9]{64}$/.test(config.token)) throw Error('qq_protocol_config');
    this.accounts=Object.freeze({...accounts});
    this.#readAccounts=readAccounts;
    this.#workspace=workspace;
    this.#url = `ws://127.0.0.1:${config.port}/?access_token=${encodeURIComponent(config.token)}`;
  }
  get ready() { return this.#ready; }
  #isBound(){
    const current=this.#readAccounts?.()??this.accounts;
    return this.accounts.role===current.role&&this.accounts.owner===current.owner;
  }
  async connect(recover?:()=>Promise<void>) {
    if(!this.#isBound())throw Error('qq_protocol_account_changed');
    if (this.#socket) throw Error('qq_protocol_already_connected');
    const socket = this.#socket = new WebSocket(this.#url);
    const early: Packet[] = [];let accepting=false;
    socket.addEventListener('message', e => {
      if (typeof e.data !== 'string' || e.data.length > 15_000_000) { this.close(); return; }
      let packet: Packet; try { packet = JSON.parse(e.data); } catch { this.close(); return; }
      if (!packet || typeof packet !== 'object') { this.close(); return; }
      // NapCat may echo the full image in an attachment or sent-message receipt.
      if(e.data.length>2_000_000){
        const pendingAction=this.#pending.get(packet.echo)?.action;
        if(!['get_image','get_msg','get_friend_msg_history'].includes(pendingAction??'')){this.close();return;}
      }
      this.lastPacketAt = Date.now();
      if (typeof packet.echo === 'string') {
        const pending = this.#pending.get(packet.echo); if (!pending) return;
        clearTimeout(pending.timer); this.#pending.delete(packet.echo);
        if (packet.status === 'ok' && packet.retcode === 0) pending.resolve(packet.data);
        else pending.reject(Error('qq_protocol_action_failed'));
      } else if (accepting) this.#event(packet);
      else if(packet.post_type==='message'||packet.meta_event_type==='heartbeat')early.push(packet);
    });
    socket.addEventListener('close', () => {
      this.#ready = false; if (this.#socket === socket) this.#socket = undefined;
      for (const p of this.#pending.values()) { clearTimeout(p.timer); p.reject(Error('qq_protocol_disconnected')); }
      this.#pending.clear(); this.emit('offline');
    });
    // Do not leak the authenticated WebSocket URL in runtime errors.
    socket.addEventListener('error', () => {});
    try {
      await new Promise<void>((ok, fail) => {
        const timer = setTimeout(() => fail(Error('qq_protocol_connect_timeout')), 5000);
        socket.addEventListener('open', () => { clearTimeout(timer); ok(); }, { once: true });
        socket.addEventListener('error', () => { clearTimeout(timer); fail(Error('qq_protocol_connect_failed')); }, { once: true });
      });
      const identity = await this.#call('get_login_info', {});
      if (String(identity.user_id) !== this.accounts.role) throw Error('qq_protocol_account_changed');
      const status = await this.#call('get_status', {});
      if (status?.online !== true || status?.good !== true) throw Error('qq_protocol_offline');
      this.#ready = true;
      await recover?.();
      if(!this.ready)throw Error('qq_protocol_disconnected');
      accepting=true;this.emit('ready');
      for (const event of early) this.#event(event);
      return { user_id: identity.user_id, nickname: identity.nickname };
    } catch (e) { this.close(); throw e; }
  }
  #event(packet: Packet) {
    if (!this.#isBound() || (packet.self_id !== undefined && String(packet.self_id) !== this.accounts.role)) { this.close(); return; }
    if (packet.meta_event_type === 'heartbeat' && packet.status?.online === false) { this.close(); return; }
    const message = ownerMessage(packet,Date.now(),this.accounts); if (message) {this.#rememberImages(message);this.emit('owner', message);}
  }
  #rememberImages(message:OwnerMessage){
    for(const id of message.images??[]){this.#ownerImages.delete(id);this.#ownerImages.add(id);}
    const limit=Math.max(200,message.images?.length??0);
    while(this.#ownerImages.size>limit)this.#ownerImages.delete(this.#ownerImages.values().next().value!);
  }
  async recoverOwnerMessage(id:string){
    const row=await this.#call('get_msg',{message_id:Number(id)});
    if(String(row?.message_id)!==id||row.target_id!=null&&String(row.target_id)!==this.accounts.role)return null;
    const message=ownerMessage({post_type:'message',self_id:this.accounts.role,sub_type:'friend',user_id:row.sender?.user_id,...row},Date.now(),this.accounts);
    if(message)this.#rememberImages(message);
    return message;
  }
  async recoverOwnerHistory(since:number,receive:(message:OwnerMessage)=>Promise<void>){
    if(!this.ready)throw Error('qq_protocol_offline');
    const pages:OwnerMessage[][]=[],visited=new Set<string>();
    let cursor:string|undefined;
    try{for(;;){
      const response=await this.#call('get_friend_msg_history',{user_id:Number(this.accounts.owner),count:50,...(cursor?{message_seq:cursor}:{})});
      if(!Array.isArray(response?.messages))throw Error('qq_history_invalid');
      const rows:Packet[]=response.messages;
      if(!rows.length)break;
      const dated=rows.filter(r=>Number.isSafeInteger(r.time)&&r.time>0&&Number.isSafeInteger(r.message_id));
      if(!dated.length)throw Error('qq_history_invalid');
      const ordered=dated.toSorted((a,b)=>a.time-b.time);
      const page=ordered.filter(r=>r.time*1000>=since).flatMap(r=>{
        const m=ownerMessage({post_type:'message',self_id:this.accounts.role,sub_type:'friend',user_id:r.sender?.user_id,...r},Date.now(),this.accounts);
        return m?[m]:[];
      });
      pages.push(page);
      if(ordered[0]!.time*1000<since||rows.length<50)break;
      const next=String(ordered[0]!.message_id);
      if(visited.has(next))throw Error('qq_history_cursor_stalled');
      visited.add(next);cursor=next;
    }}finally{
      // Newer pages are valid even if an older page is temporarily unreachable.
      // A failed traversal still rejects, so the persistent coverage cursor stays put.
      for(const page of pages.reverse())for(const message of page){this.#rememberImages(message);await receive(message);}
    }
    return 'complete' as const;
  }
  #call(action: string, params: Packet, timeout = 10000): Promise<Packet> {
    if(!this.#isBound()){this.close();return Promise.reject(Error('qq_protocol_account_changed'));}
    const socket = this.#socket;
    if (!socket || socket.readyState !== WebSocket.OPEN) return Promise.reject(Error('qq_protocol_not_sent'));
    const echo = randomUUID();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.#pending.delete(echo); reject(Error('qq_protocol_action_timeout')); }, timeout);
      this.#pending.set(echo, { action,resolve, reject, timer });
      try { socket.send(JSON.stringify({ action, params, echo })); }
      catch { clearTimeout(timer); this.#pending.delete(echo); reject(Error('qq_protocol_write_failed')); }
    });
  }
  async #media(stickerId?:string,workspaceImageId?:string){
    try{
      if(workspaceImageId!==undefined){
        if(stickerId!==undefined||!this.#workspace)throw Error();
        return this.#workspace.image(workspaceImageId,{forSharing:true}).bytes;
      }
      if(stickerId===undefined)return undefined;
      const file=replyStickerUrl(stickerId);
      if(file)return await readFile(file);
    }catch{/* Convert local catalog/path errors to a definite pre-send failure. */}
    throw Error('qq_protocol_send_invalid');
  }
  async sendOwner(text: string, purpose:'chat'|'task_report'='chat',stickerId?:string,workspaceImageId?:string) {
    if(stickerId===undefined)validateOwnerText(text,purpose);
    else if(text!=='')throw Error('qq_protocol_send_invalid');
    const bytes=await this.#media(stickerId,workspaceImageId);
    if (!this.#ready) throw Error('qq_protocol_not_sent');
    const message:Packet[]=text?[{type:'text',data:{text}}]:[];
    if(bytes)message.push({type:'image',data:{file:'base64://'+bytes.toString('base64')}});
    const result = await this.#call('send_private_msg', { user_id: Number(this.accounts.owner),message });
    if (!Number.isSafeInteger(result?.message_id) || !result.message_id) throw Error('qq_protocol_send_unknown');
    return result.message_id as number;
  }
  async readOwnerImage(file:string){
    if(!imageId(file)||!this.#ownerImages.has(file))throw Error('qq_image_not_received');
    const result=await this.#call('get_image',{file},10000);
    if(typeof result?.file==='string'){
      const info=await stat(result.file).catch(()=>null);
      if(info?.isFile()&&info.size>=20&&info.size<=10_000_000){
        const bytes=await readFile(result.file).catch(()=>null);
        if(bytes&&bytes.length>=20&&bytes.length<=10_000_000)return bytes;
      }
    }
    if(typeof result?.base64==='string'&&result.base64.length<=13_333_336){
      const bytes=Buffer.from(result.base64,'base64');
      if(bytes.length>=20&&bytes.length<=10_000_000&&bytes.toString('base64')===result.base64)return bytes;
    }
    throw Error('qq_image_unavailable');
  }
  async observeSent(id: number, text: string,stickerId?:string,workspaceImageId?:string) {
    // This verifies the sender's stored record, not receipt on the owner's device.
    // Never resend merely because recipient confirmation is unavailable.
    let message = await this.#call('get_msg', { message_id: id });
    if(message?.message_id!==id||message.message_type!=='private'||message.group_id||String(message.sender?.user_id)!==this.accounts.role)return false;
    if(message.self_id!=null&&String(message.self_id)!==this.accounts.role)return false;
    if(message.target_id!=null){
      if(String(message.target_id)!==this.accounts.owner)return false;
    }else{
      // Some native versions omit the peer from get_msg. Check the ID in the
      // bound owner's conversation before accepting these older receipts.
      const history=await this.#call('get_friend_msg_history',{user_id:Number(this.accounts.owner),message_seq:String(id),count:20});
      const ownerRow=Array.isArray(history?.messages)&&history.messages.find((row:Packet)=>row.message_id===id&&row.message_type==='private'&&!row.group_id&&
        String(row.sender?.user_id)===this.accounts.role&&(row.target_id==null||String(row.target_id)===this.accounts.owner)&&
        (row.self_id==null||String(row.self_id)===this.accounts.role));
      if(!ownerRow)return false;
      message=ownerRow;
    }
    const segments:Packet[]=message.message;
    if(!Array.isArray(segments))return false;
    const content=segments.filter(s=>s.type==='text').map(s=>s.data?.text).join('');
    // Previously accepted combined messages still have a single stored receipt.
    if(content!==text)return false;
    if(stickerId===undefined&&workspaceImageId===undefined)return segments.every(s=>s.type==='text');
    const images=segments.filter(s=>s.type==='image');
    if(images.length!==1||segments.some(s=>s.type!=='image'&&(text===''||s.type!=='text')))return false;
    const expected=await this.#media(stickerId,workspaceImageId);
    return !!expected&&matchesImage(images[0]!,expected);
  }
  async setRoleAvatar(png: Uint8Array) {
    if (!this.#ready || png.length < 100 || png.length > 2_000_000 || Buffer.from(png.subarray(0,8)).toString('hex') !== '89504e470d0a1a0a') throw Error('qq_avatar_invalid');
    await this.#call('set_qq_avatar', { file: 'base64://' + Buffer.from(png).toString('base64') }, 18000);
    return { accepted: true, role: this.accounts.role };
  }
  close() { this.#ready = false; this.#socket?.close(); }
}
