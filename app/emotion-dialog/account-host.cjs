const {join}=require('node:path');
const {pathToFileURL}=require('node:url');
const {execFile}=require('node:child_process');
const {promisify}=require('node:util');

module.exports=async function accountHost(root,{isolated=false}={}){
 const load=name=>import(pathToFileURL(join(__dirname,'../../build/connections',name+'.js')).href);
 const [{accountStatus,connectAccount,pollAccountLogin},{qqConnection}]=await Promise.all([load('accounts'),load('qq-login')]);
 return async(platform,action,input)=>{
  if(platform==='qq'&&['options','configure'].includes(action)){
   const {qqBindings}=await load('qq-bindings');
   if(action==='options')return {...qqBindings(root),mode:'onebot-native'};
   const v=input??{};
   if(v.mode!==undefined&&v.mode!=='onebot-native')throw Error('qq_transport_invalid');
   if(![v.role,v.owner].every(n=>typeof n==='string'&&/^[1-9]\d{4,13}$/.test(n))||v.role===v.owner)throw Error('qq_pair_invalid');
   const {runtimeNode}=await import(pathToFileURL(join(__dirname,'../../build/runtime/client.js')).href);
   try{await promisify(execFile)(runtimeNode(root),[join(__dirname,'../../scripts/configure-qq.ts'),v.role,v.owner],{windowsHide:true,env:{...process.env,DAFEIYU_HOME:root}});}
   catch(error){throw Error(error.stderr?.match(/^qq_[a-z_]+\r?$/m)?.[0].trim()||'qq_setup_failed');}
   return {state:'configured'};
  }
  if(!['qq','bilibili','tonghuashun'].includes(platform)||!['status','login','poll','refresh'].includes(action))throw Error('login_card_action_invalid');
  if(platform==='qq'){
   const verb=action==='refresh'?'refresh':action==='login'?'connect':'status';
   let result=await qqConnection(root,verb,!isolated);
   if(action==='login'&&result.state==='expired')result=await qqConnection(root,'refresh',false);
   return {...result,qr:action==='status'?null:result.qr,
    ...(isolated&&result.state==='offline'?{label:'QQ 后台未就绪，尚未取得登录码'}:{})};
  }
  if(action==='poll')return pollAccountLogin(root,platform);
  if(action==='status')return accountStatus(root,platform);
  const result=await connectAccount(root,platform);
  if(result.state==='waiting_login')return pollAccountLogin(root,platform);
  return result;
 };
};
