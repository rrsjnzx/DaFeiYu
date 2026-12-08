// The official “我的” link replaces the removed profile endpoint. Inspect
// redirects before following them: a login redirect is not a server outage.
module.exports=function communityIdentity(accountSession,requestFactory){
 return new Promise((resolve,reject)=>{
  const request=requestFactory({url:'https://t.10jqka.com.cn/newcircle/user/userPersonal/?from=circle',session:accountSession,useSessionCookies:true,redirect:'manual'});
  let settled=false,redirects=0;
  const finish=(error,value)=>{if(settled)return;settled=true;clearTimeout(timer);error?reject(Error(error)):resolve(value);};
  const fail=error=>{finish(error);request.abort();};
  const timer=setTimeout(()=>fail('ths_identity_timeout'),15000);
  request.on('error',()=>finish('ths_identity_transport'));
  request.on('redirect',(_status,_method,target)=>{
   let u;try{u=new URL(target);}catch{return fail('ths_identity_redirect');}
   if(u.hostname==='upass.10jqka.com.cn'&&u.pathname==='/login')return fail('ths_login_required');
   if(u.origin!=='https://t.10jqka.com.cn'||++redirects>3)return fail('ths_identity_redirect');
   request.followRedirect();
  });
  request.on('response',response=>{
   if(response.statusCode===401)return fail('ths_login_required');
   if(response.statusCode<200||response.statusCode>=300)return fail('ths_profile_http_'+response.statusCode);
   let body='';response.on('data',chunk=>{body+=chunk;if(body.length>2000000)fail('ths_identity_response_size');});
   response.on('error',()=>finish('ths_identity_transport'));
   response.on('end',()=>{const uid=body.match(/\buserid\s*=\s*['"]?(\d+)/)?.[1];finish(uid&&uid!=='0'?null:'ths_identity_schema',uid);});
  });
  request.end();
 });
};
