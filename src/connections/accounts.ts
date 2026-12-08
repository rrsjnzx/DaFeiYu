import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';
import {spawn,type ChildProcess} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {existsSync} from 'node:fs';
import {BilibiliConnection,type BiliCredential} from './bilibili.ts';
import {ConnectionError} from './http.ts';
import {CommunityIpc} from './community-ipc.ts';
import {readJson,saveJson} from '../chat/state.ts';
import {electronBinary} from '../runtime/layout.ts';

export type AccountPlatform='bilibili'|'tonghuashun';
const profiles=createRequire(import.meta.url)('../../app/connections/bili-profile.cjs');
const installed=resolve(fileURLToPath(new URL('../..',import.meta.url)));
export function biliCredential(root:string):BiliCredential{
  const value=profiles.read(root);
  if(!value)throw Error('bili_login_required');return value;
}
export function accountFacts(root:string,now=Date.now()){
  return Object.fromEntries(['bilibili','tonghuashun'].map(platform=>{
    const saved=readJson<{state:string;checkedAt?:string}|null>(join(root,'private/connections',platform+'-status.json'),null);
    if(!saved)return [platform,{state:'unchecked'}];
    const age=now-Date.parse(saved.checkedAt??'');
    if(age>=0&&age<5*60_000)return [platform,saved];
    return [platform,{state:'unchecked',lastKnownState:saved.state,checkedAt:saved.checkedAt}];
  }));
}
// Account state is operational data, never a permanent personality assertion.
// Only a successful authenticated request may produce state=online.
export async function accountStatus(root:string,platform:AccountPlatform,community?:CommunityIpc){
  if(!['bilibili','tonghuashun'].includes(platform))throw Error('account_platform_invalid');
  const own=!community,ipc=community??new CommunityIpc(root);
  let result:Record<string,unknown>&{state:string};
  try{
    if(platform==='bilibili'){
      const c=new BilibiliConnection(biliCredential(root));
      try{
        result={state:'online',...await c.identity()};
        try{result.unread=await c.unread();}
        catch(e){
          if(!(e instanceof ConnectionError)||e.code==='bilibili_-101')throw e;
          result.unreadError=e.code;
        }
      }finally{c.stop();}
    }else if(own&&!existsSync(join(root,'private/ths-session.encrypted'))){
      result={state:'login_required'};
    }else result={state:'online',...await ipc.account()};
  }catch(e:any){
    const code=String(e.code??e.message);
    result={state:/login_required|bilibili_-101|ths_session_unavailable/.test(code)?'login_required':/account_changed|account_mismatch/.test(code)?'account_mismatch':'unavailable',error:/^[a-z0-9_-]+$/.test(code)?code:'account_check_failed'};
  }finally{if(own)ipc.close();}
  const status={platform,...result,checkedAt:new Date().toISOString()};
  saveJson(join(root,'private/connections',platform+'-status.json'),status);return status;
}
const launching=new Map<string,Promise<unknown>>();
const loginWindows=new Map<string,ChildProcess>();
const windowKey=(root:string,platform:AccountPlatform)=>resolve(root)+'|'+platform;
async function readLoginWindow(child:ChildProcess):Promise<{state:string;loginWindow:true;qr:string|null}>{
  return new Promise(resolve=>{
    const id=randomUUID();
    const finish=(qr:string|null,state='waiting_login')=>{clearTimeout(timeout);child.off('message',receive);resolve({state,loginWindow:true,qr});};
    const receive=(m:any)=>{
      if(m?.type!=='login-qr'||m.id!==id)return;
      finish(typeof m.qr==='string'&&m.qr.length<500000&&/^data:image\/png;base64,[a-z\d+/=]+$/i.test(m.qr)?m.qr:null,
        m.state==='account_mismatch'||m.state==='unavailable'?m.state:'waiting_login');
    };
    const timeout=setTimeout(()=>finish(null),2500);
    child.on('message',receive);
    child.send({type:'read-login-qr',id},error=>{if(error)finish(null);});
  });
}
// SMS and password sign-in normally have no QR. While the official window is
// open, polling it must not start a second Electron just to ask if login is over.
export async function pollAccountLogin(root:string,platform:AccountPlatform){
  const child=loginWindows.get(windowKey(root,platform));
  if(child?.connected){
    const result=await readLoginWindow(child);
    if(child.connected)return result;
  }
  return accountStatus(root,platform);
}
export async function connectAccount(root:string,platform:AccountPlatform,community?:CommunityIpc){
  const key=windowKey(root,platform);
  const open=loginWindows.get(key);
  if(open?.connected){
    open.send({type:'show-login'},()=>{});
    return {state:'waiting_login',loginWindow:true};
  }
  const status=await accountStatus(root,platform,community);
  if(status.state==='online'||status.state==='account_mismatch')return status;
  // A transport failure isn't evidence of expired credentials. Let the caller
  // retry the check, without replacing a working session or demanding a scan.
  if(status.state!=='login_required')return status;
  const pending=launching.get(key);if(pending)return pending;
  if(loginWindows.get(key)?.connected)return {...status,state:'waiting_login',loginWindow:true};
  const run=(async()=>{
    // Another frontend may own the login window. Let Electron's single-instance
    // lock focus that window; an unrelated process can reuse yesterday's PID.
    const env={...process.env};delete env.ELECTRON_RUN_AS_NODE;
    if(resolve(root)!==installed)env.DAFEIYU_HOME=root;
    const child=spawn(electronBinary(),[platform==='bilibili'?'app/connections/bilibili-login.cjs':'app/connections/main.cjs','--account-card'],{cwd:installed,windowsHide:true,detached:true,stdio:['ignore','ignore','ignore','ipc'],env});
    await new Promise<void>((resolve,reject)=>{child.once('spawn',resolve);child.once('error',()=>reject(Error('account_login_start_failed')));});
    loginWindows.set(key,child);
    child.once('exit',()=>{if(loginWindows.get(key)===child)loginWindows.delete(key);});
    child.unref();child.channel?.unref();
    return {...status,state:'waiting_login',loginWindow:true};
  })().finally(()=>launching.delete(key));launching.set(key,run);return run;
}
