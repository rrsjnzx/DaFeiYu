import {existsSync,readFileSync,writeFileSync,statSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {join} from 'node:path';
import {qqServiceState} from './qq-service-state.ts';
import {readJson} from '../chat/state.ts';
import {ensureRuntime,runtimeNode} from '../runtime/client.ts';
import {qqBindings,savedQqTransport} from './qq-bindings.ts';
import type {LoginFacts,LoginRecovery} from '../runtime/recovery-policy.ts';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {applicationRoot} from '../runtime/layout.ts';

// Source-tree updates can reach the account card without running the Windows installer.
export async function restoreQqConnection(root:string){
  if(savedQqTransport(root)==='onebot-native')return;
  const {role,owner}=qqBindings(root);
  if(!role||!owner)throw Error('qq_binding_invalid');
  await promisify(execFile)(runtimeNode(root),[join(applicationRoot,'scripts/configure-qq.ts'),role,owner],{
    env:{...process.env,DAFEIYU_HOME:root},windowsHide:true
  });
}

export function needsQqVerification(message:unknown){return typeof message==='string'&&/需要.*(?:手Q|手机|扫码|设备|身份|安全).*验证|登录.*(?:失效|过期)|请.*(?:手机|手Q).*确认|need.*(?:verify|verification)|session.*expired/i.test(message);}

export async function qqLoginControl(root:string){
  const config=readJson<any>(join(root,'private/napcat-v4.18.41/connection.json'),null);
  const pair=qqBindings(root);
  if(!pair.role||config?.role!==pair.role||config.owner!==pair.owner)throw Error('qq_login_binding_required');
  if(!Number.isInteger(config?.webPort)||config.webPort<1||config.webPort>65535||typeof config.webToken!=='string')throw Error('qq_login_config');
  const post=async(path:string,data:unknown,credential?:string)=>{
    const response=await fetch(`http://127.0.0.1:${config.webPort}/api${path}`,{method:'POST',redirect:'error',signal:AbortSignal.timeout(10000),headers:{'Content-Type':'application/json',...(credential?{Authorization:'Bearer '+credential}:{})},body:JSON.stringify(data)});
    const value=await response.json() as any;
    if(value.code!==0)throw Error(needsQqVerification(value.message??value.msg)?'qq_login_verification_required':'qq_login_control_failed');
    return value.data;
  };
  const auth=await post('/auth/login',{hash:createHash('sha256').update(config.webToken+'.napcat').digest('hex')});
  if(!auth.Credential)throw Error('qq_login_control_auth');
  return {state:()=>post('/QQLogin/CheckLoginStatus',{},auth.Credential),
    quickList:()=>post('/QQLogin/GetQuickLoginList',{},auth.Credential),
    quick:()=>post('/QQLogin/SetQuickLogin',{uin:pair.role},auth.Credential),
    refresh:()=>post('/QQLogin/RefreshQRcode',{},auth.Credential)};
}
export async function qqLoginFacts(root:string):Promise<LoginFacts>{
  const api=await qqLoginControl(root),state=await api.state();
  const {role}=qqBindings(root);
  const list=state.isLogin?[]:await api.quickList();
  const folder=join(root,'private/napcat-v4.18.41'),profile=readJson<any>(join(folder,'profile/login-health.json'),{}),process=readJson<any>(join(folder,'process.json'),{});
  // The native WebUI caches its quick list at startup, before a new QR login.
  // The same native process also publishes fresh credential-free record facts.
  const currentProfile=profile.pid===process.pid&&Number.isInteger(profile.pid)&&Date.now()-Date.parse(profile.updatedAt)>=0&&Date.now()-Date.parse(profile.updatedAt)<60000;
  return {isLogin:!!state.isLogin,isOffline:!!state.isOffline,coreReady:!!state.coreReady,loginPhase:String(state.loginPhase),qrLoginAccepted:!!state.qrLoginAccepted,qrExpired:/过期|expired/i.test(state.loginError??''),verificationRequired:needsQqVerification(state.loginError),hasQr:!!state.qrcodeurl,quickAvailable:currentProfile?profile.roleQuickAvailable===true:Array.isArray(list)&&list.some(v=>String(v)===role)};
}

// Private local login control. Tokens never leave this module. No sending API.
export async function qqLogin(root:string,refresh=false,inMemory=false){
  const folder=join(root,'private/napcat-v4.18.41'),api=await qqLoginControl(root);
  const original=join(folder,'state/cache/qrcode.png');let qrPath=original,refreshed=false,snapshot:Buffer|undefined;
  if(refresh){
    const previous=await api.state();
    // Explicit refresh is allowed after a failed scan. Native QQ may leave
    // loginPhase=qrcode_scanned even though no login was accepted.
    if(!previous.isLogin&&!previous.qrLoginAccepted){
      let before='';try{before=createHash('sha256').update(readFileSync(original)).digest('hex');}catch{}
      const started=Date.now(),fresh=await api.refresh();
      if(!fresh.qrcodeurl||fresh.qrcodeurl===previous.qrcodeurl)throw Error('qq_qrcode_not_refreshed');
      let settled='';
      for(let n=0;n<50;n++){
        await new Promise(ok=>setTimeout(ok,100));let bytes:Buffer,modified:number;
        try{bytes=readFileSync(original);modified=statSync(original).mtimeMs;}catch{continue;}
        const hash=createHash('sha256').update(bytes).digest('hex');
        if(hash===before||modified<started-1000||bytes.length<100)continue;
        if(hash!==settled){settled=hash;continue;}
        const current=await api.state();
        if(current.qrcodeurl!==fresh.qrcodeurl)throw Error('qq_qrcode_changed_during_snapshot');
        if(inMemory)snapshot=bytes;
        else{qrPath=join(folder,`state/cache/qrcode-${started}.png`);writeFileSync(qrPath,bytes,{flag:'wx'});}
        refreshed=true;break;
      }
      if(!refreshed)throw Error('qq_qrcode_png_not_updated');
    }
  }
  const state=await api.state();
  return {isLogin:!!state.isLogin,isOffline:!!state.isOffline,coreReady:!!state.coreReady,loginPhase:String(state.loginPhase),qrLoginAccepted:!!state.qrLoginAccepted,hasQr:!!state.qrcodeurl,qrExpired:/过期|expired/i.test(state.loginError||''),hasLoginError:!!state.loginError,refreshed,qrPath,snapshot,at:new Date().toISOString()};
}
export async function qqConnection(root:string,action:'status'|'connect'|'refresh'='status',startService=true){
  if(!['status','connect','refresh'].includes(action))throw Error('qq_connection_action');
  const pair=qqBindings(root);
  if(!pair.role)return {state:'binding_required',label:'请先填写角色 QQ 和接收私聊的主人 QQ',at:new Date().toISOString(),qr:null};
  if(startService&&action!=='status')await restoreQqConnection(root);
  if(!existsSync(join(root,'private/napcat-v4.18.41/runtime/node.exe')))return {state:'component_required',label:'需要先安装 QQ 连接组件',at:new Date().toISOString(),qr:null};
  if(startService&&action!=='status'){
    await ensureRuntime(root,'qq',true);
  }
  const status=qqServiceState(root),live=status.live;
  if(status.connected)return {state:'online',label:'QQ 已连接 · 只与主人私聊',at:status.lastStatusAt,qr:null};
  const recovery=readJson<{login?:LoginRecovery;updatedAt?:string;settings?:{qq:boolean}}>(join(root,'private/runtime/status.json'),{});
  if(recovery.settings?.qq===false&&Date.now()-Date.parse(recovery.updatedAt??'')<30000)return {state:'offline',label:'QQ 已暂停，点连接可恢复',at:recovery.updatedAt,qr:null};
  if(!recovery.updatedAt||Date.now()-Date.parse(recovery.updatedAt)>30000||recovery.login?.phase==='fault')return {state:'offline',label:'QQ 恢复状态尚未确认，点连接重查',at:recovery.updatedAt,qr:null};
  // A lost socket, stale QR or startup delay is not evidence that the owner must scan.
  if(recovery.login?.phase!=='verification'||Date.now()-Date.parse(recovery.updatedAt??'')>30000){
    return {state:'connecting',label:'QQ 正在自动恢复连接，暂不需要扫码',at:new Date().toISOString(),qr:null};
  }
  try{
    const login=await qqLogin(root,action==='refresh',true);let qr:string|null=null;
    if(login.isLogin||login.qrLoginAccepted)return {state:'connecting',label:login.isLogin?'QQ 已登录，等待监听连接':'QQ 已扫码，等待登录确认',at:login.at,qr:null};
    if(login.hasQr&&!login.qrExpired&&!login.hasLoginError){
      const bytes=login.snapshot??readFileSync(login.qrPath),age=Date.now()-statSync(login.qrPath).mtimeMs;
      if(age>=0&&age<120000&&bytes.length<1000000&&bytes.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex')))qr='data:image/png;base64,'+bytes.toString('base64');
    }
    return {state:qr?'scan':'expired',label:qr?`请用角色 QQ ${pair.role} 扫码确认`:'QQ 等待扫码，请获取新的登录码',at:login.at,qr};
  }catch{return {state:'offline',label:live?'QQ 正在连接，稍后可刷新':'QQ 后台未连接，点连接即可启动',at:new Date().toISOString(),qr:null};}
}
