export type LoginFacts={isLogin:boolean;isOffline:boolean;coreReady:boolean;loginPhase:string;qrLoginAccepted:boolean;qrExpired:boolean;verificationRequired:boolean;hasQr:boolean;quickAvailable:boolean};
export type LoginRecovery={phase:'online'|'recovering'|'verification'|'fault';reason:string;attempts:number;nextAttemptAt:number;nativeSession?:string;verificationReason?:string;nativePhase?:string;progressSince?:number};
// A phone-verification result belongs to the native session which produced it.
// Supervisor restarts keep it; replacing the native process rechecks fresh facts.
export function bindLoginSession(state:LoginRecovery,nativeSession:string):LoginRecovery{
  if(state.nativeSession===nativeSession)return state;
  return {phase:'recovering',reason:'native_session_changed',attempts:0,nextAttemptAt:0,nativeSession};
}
export function loginDecision(f:LoginFacts,state:LoginRecovery,now:number,startedAt:number){
  if(f.isLogin&&f.coreReady&&!f.isOffline)return {phase:'online' as const,reason:'native_online',quick:false};
  const nativePhase=f.loginPhase+':'+f.qrLoginAccepted;
  const progressSince=state.nativePhase===nativePhase?state.progressSince??now:now;
  if(f.qrLoginAccepted||f.isLogin&&f.isOffline||['qrcode_scanned','initializing','reconnecting'].includes(f.loginPhase)){
    const stalled=now-progressSince>=120000;
    return {phase:stalled?'fault' as const:'recovering' as const,reason:stalled?'native_login_stalled':'native_reconnecting',quick:stalled&&f.quickAvailable&&!f.qrLoginAccepted&&now>=state.nextAttemptAt,nativePhase,progressSince};
  }
  if(f.verificationRequired||state.verificationReason)return {phase:'verification' as const,reason:state.verificationReason??'mobile_verification_required',quick:false};
  if(now-startedAt<20000)return {phase:'recovering' as const,reason:'native_starting',quick:false};
  if(!f.quickAvailable&&f.hasQr)return {phase:'verification' as const,reason:'no_reusable_login',quick:false};
  return {phase:'recovering' as const,reason:f.quickAvailable?'reuse_saved_login':'waiting_for_login_service',quick:f.quickAvailable&&now>=state.nextAttemptAt};
}
export function retryDelay(attempt:number){return Math.min(15*60_000,15_000*2**Math.min(Math.max(0,attempt-1),6));}
