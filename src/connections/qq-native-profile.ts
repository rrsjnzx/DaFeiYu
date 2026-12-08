import {isAbsolute,join} from 'node:path';
import {saveJson} from '../chat/state.ts';
import {ROLE_QQ} from './qq-bindings.ts';

type LoginRecord={uin:string;isQuickLogin:boolean};
type NativeLogin={setRemerberPwd:(remember:boolean)=>unknown;getLoginList:()=>Promise<{LocalLoginInfoList:LoginRecord[]}>;addKernelLoginListener:(listener:object)=>unknown};

// Runs inside the existing native QQ process, before login. No message or model API.
// The profile is dedicated to the role; never change the owner's desktop QQ settings.
export async function attach(login:NativeLogin,profile=process.env.DAFEIYU_QQ_DATA_PATH){
  if(!profile||!isAbsolute(profile))throw Error('qq_role_profile_required');
  if(typeof login.setRemerberPwd!=='function')throw Error('qq_remember_login_unsupported');
  login.setRemerberPwd(true);
  let reading=false;
  const refresh=async()=>{
    if(reading)return;reading=true;
    try{
      const rows=(await login.getLoginList()).LocalLoginInfoList;
      if(!Array.isArray(rows))throw Error('qq_login_records_invalid');
      const role=rows.find(row=>String(row.uin)===ROLE_QQ);
      saveJson(join(profile,'login-health.json'),{pid:process.pid,updatedAt:new Date().toISOString(),profilePath:profile,rememberLogin:true,roleRecordPresent:!!role,roleQuickAvailable:!!role?.isQuickLogin,otherAccountCount:rows.length-(role?1:0)});
    }finally{reading=false;}
  };
  const update=()=>{void refresh().catch(()=>{});};
  const listener=new Proxy({onLoginRecordUpdate:update,onQRCodeLoginSucceed:update},{get:(target,key)=>Reflect.get(target,key)??(()=>{})});
  login.addKernelLoginListener(listener);
  await refresh();
  const timer=setInterval(update,30000);timer.unref();
  return {refresh,close:()=>clearInterval(timer)};
}
