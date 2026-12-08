import {existsSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

const installed=fileURLToPath(new URL('../..',import.meta.url));
export function qqBindings(root=process.env.DAFEIYU_HOME||installed){
  const configured=join(root,'private/connections/qq-bindings.json');
  try{
    const record=JSON.parse(readFileSync(configured,'utf8').replace(/^\uFEFF/,''));
    if(typeof record.role==='string'&&typeof record.owner==='string'&&/^[1-9]\d{4,13}$/.test(record.role)&&/^[1-9]\d{4,13}$/.test(record.owner)&&record.role!==record.owner)return {role:record.role as string,owner:record.owner as string};
  }catch{/* An unreadable binding cannot authorize private messages. */}
  return {role:'',owner:''};
}
export const {owner:OWNER_QQ,role:ROLE_QQ}=qqBindings();

export type QqTransportKind='desktop-client'|'onebot-native'|'qq-background';
export function savedQqTransport(root:string):QqTransportKind {
  const file=join(root,'private/connections/qq-bindings.json');
  if(!existsSync(file))return 'onebot-native';
  let mode:unknown;
  try{mode=JSON.parse(readFileSync(file,'utf8').replace(/^\uFEFF/,'')).transport;}catch{throw Error('qq_binding_invalid');}
  if(mode===undefined||mode==='onebot-native')return 'onebot-native'; // Profiles written before transport choice.
  if(mode==='desktop-client'||mode==='qq-background')return mode;
  throw Error('qq_transport_invalid');
}
// Old profiles retain both account numbers. Only the login provider changed.
export function qqTransportKind(root:string):QqTransportKind {
  savedQqTransport(root); // Reject malformed or unknown bindings before opening an account.
  return 'onebot-native';
}
export function workspaceImageDestination(root:string,channel:'local'|'qq'){
  if(channel==='local')return 'local' as const;
  return qqTransportKind(root)==='desktop-client'?'text-only' as const:'qq' as const;
}
export function qqNativeResumeAt(root:string){
  const file=join(root,'private/connections/qq-bindings.json');
  const transferred=join(root,'private/qq-protocol/after-preview/transfer-start.json');
  const binding=existsSync(file)?JSON.parse(readFileSync(file,'utf8').replace(/^\uFEFF/,'')):{};
  const boundaries=[binding.nativeResumeAt??0,existsSync(transferred)?JSON.parse(readFileSync(transferred,'utf8')).since:0];
  if(boundaries.some(since=>!Number.isSafeInteger(since)||since<0))throw Error('qq_binding_invalid');
  return Math.max(...boundaries);
}
export function qqProtocolFolder(root:string){
  return qqNativeResumeAt(root)?join(root,'private/qq-protocol/after-preview'):join(root,'private/qq-protocol');
}
