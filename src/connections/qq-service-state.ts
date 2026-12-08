import {join} from 'node:path';
import {readJson} from '../chat/state.ts';
import {qqBindings,qqTransportKind} from './qq-bindings.ts';

// Only defer a failed socket dial while the supervisor is observing this same native login.
export function nativeQqWaitingForVerification(root:string,now=Date.now()){
  const state=readJson<{
    updatedAt:string;settings?:{qq:boolean};login?:{phase:string;nativeSession?:string};
    children?:{native?:{pid?:number;createdAt?:string;launchedAt?:number;state:string}}
  }|null>(join(root,'private/runtime/status.json'),null);
  if(!state?.settings?.qq||state.login?.phase!=='verification')return false;
  const age=now-Date.parse(state.updatedAt),native=state.children?.native;
  if(!(age>=0&&age<15000)||native?.state!=='running'||!native.pid)return false;
  const birth=native.createdAt??native.launchedAt;
  return birth!==undefined&&state.login.nativeSession===native.pid+':'+birth;
}

// One freshness rule for the model's capabilities and the settings UI.
export function qqServiceState(root:string,now=Date.now()){
  const status=readJson<any>(join(root,'private/qq-chat/status.json'),null);
  let live=false;
  const age=now-Date.parse(status?.updatedAt);
  try{if(Number.isSafeInteger(status?.pid)&&status.pid>0){process.kill(status.pid,0);live=age>=0&&age<10000;}}catch{}
  const packetAge=now-Date.parse(status?.lastPacketAt);
  const pair=qqBindings(root);
  const matches=Boolean(pair.role&&pair.owner&&status?.role===pair.role&&status?.owner===pair.owner&&(status.transport??'onebot-native')===qqTransportKind(root));
  return {live,connected:live&&matches&&status?.connected===true&&packetAge>=0&&packetAge<=35000,lastStatusAt:status?.updatedAt??null};
}
