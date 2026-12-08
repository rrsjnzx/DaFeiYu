const names={qq:'QQ',bilibili:'B站',tonghuashun:'同花顺'};
const labels={online:'已登录',login_required:'需要登录',waiting_login:'等待本人登录',account_mismatch:'登录账号与绑定账号不符',unavailable:'当前连接未能核实'};

function statusText(platform,result){
 if(result.label)return result.label;
 const identity=result.state==='online'&&(result.displayName||result.accountId);
 return names[platform]+' · '+(labels[result.state]||'尚未核对')+(identity?' · '+identity:'');
}

export function setupAccountPanel(api,$){
 const card=$('login-card'),menu=$('chat-menu'),image=$('login-code'),retry=$('login-retry'),options=$('installation-options');
 const qqOptions=$('qq-transport-options'),qqForm=$('qq-transport-form');
 let generation=0,pollTimer,expiryTimer,active=null;
 function clearImage(){
  clearTimeout(expiryTimer);image.removeAttribute('src');image.hidden=true;
 }
 function close(){
  generation++;active=null;clearTimeout(pollTimer);clearImage();card.hidden=true;
 }
 function scroll(){
  const log=$('chat-log');log.scrollTop=log.scrollHeight;
 }
 function showSummary(platform,result){
  const el=$(platform+'-status');
  el.textContent=statusText(platform,result);
  const at=result.checkedAt??result.at;
  el.title=at?'核对时间 '+new Date(at).toLocaleString():'';
 }
 async function refresh(){
  const button=$('account-refresh');
  if(button.disabled)return;
  button.disabled=true;
  try{await Promise.all(Object.keys(names).map(async platform=>{
   $(platform+'-status').textContent=names[platform]+' · 正在核对…';
   const result=await api.loginCard(platform,'status').catch(()=>({state:'unavailable'}));
   showSummary(platform,result);
  }));}finally{button.disabled=false;}
 }
 async function read(platform,action,id){
  const result=await api.loginCard(platform,action).catch(()=>({state:'unavailable'}));
  if(id!==generation)return;
  clearImage();showSummary(platform,result);
  options.hidden=!api.installationSettings||!['binding_required','component_required'].includes(result.state);
  const form=['waiting_login','login_required'].includes(result.state);
  $('login-state').textContent=result.qr?'请用'+names[platform]+'手机端扫码确认。':
   form?(platform==='tonghuashun'?'请在同花顺官方窗口使用短信或密码登录。':'请在官方登录窗口完成验证。'):statusText(platform,result);
  const waiting=result.loginWindow||result.state==='waiting_login'||result.state==='scan'||result.state==='connecting'||(platform==='qq'&&form);
  if(result.qr){
   image.onload=action==='poll'?null:scroll;image.src=result.qr;image.hidden=false;
   // Also clear a previous code if a provider stops responding mid-request.
   expiryTimer=setTimeout(()=>{if(id===generation){clearImage();$('login-state').textContent='登录码已隐藏，可重新获取。';}},30000);
  }
  retry.hidden=!options.hidden||result.state==='online'||(result.state==='account_mismatch'&&!result.loginWindow);
  retry.disabled=false;
  if(action!=='poll')scroll();
  if(waiting)pollTimer=setTimeout(()=>void read(platform,'poll',id),platform==='qq'?4000:8000);
 }
 function open(platform,action='login'){
  close();menu.open=false;active=platform;
  qqOptions.hidden=platform!=='qq';qqOptions.open=false;
  card.hidden=false;$('login-choices').hidden=platform!=='choose';retry.hidden=true;
  options.hidden=!api.installationSettings||platform!=='choose';
  $('login-title').textContent=platform==='choose'?(api.installationSettings?'连接设置':'账号登录'):names[platform]+'登录';
  $('login-state').textContent=platform==='choose'?(api.installationSettings?'填入自己的模型密钥即可聊天。需要哪个应用，再登录哪个账号。':'请选择要连接的账号。'):'正在核对账号…';
  scroll();
  if(platform!=='choose')void read(platform,action,generation);
 }
 $('account-refresh').onclick=refresh;
 qqOptions.ontoggle=async()=>{
  if(!qqOptions.open||active!=='qq')return;
  const values=await api.loginCard('qq','options').catch(()=>null);
  if(!values||!qqOptions.open||active!=='qq')return;
  for(const n of ['role','owner'])qqForm.elements[n].value=values[n]??'';
 };
 qqForm.onsubmit=async event=>{
  event.preventDefault();const submit=qqForm.querySelector('button');if(submit.disabled)return;
  clearTimeout(pollTimer);const id=++generation;submit.disabled=true;
  try{await api.loginCard('qq','configure',Object.fromEntries(new FormData(qqForm)));if(id===generation){qqOptions.open=false;await read('qq','login',id);}}
  catch{if(id===generation)$('login-state').textContent='QQ 绑定未保存。请核对角色号和主人号，并确认安装包内有 QQ 后台组件。';}
  finally{submit.disabled=false;}
 };
 options.onclick=async()=>{options.disabled=true;try{await api.installationSettings();}catch{$('login-state').textContent='连接设置暂时打不开，可以稍后重试。';}finally{options.disabled=false;}};
 menu.addEventListener('toggle',()=>{if(menu.open)void refresh();});
 for(const button of document.querySelectorAll('[data-login]'))button.onclick=()=>open(button.dataset.login);
 retry.onclick=()=>{if(active)open(active,'refresh');};
 $('login-close').onclick=close;
 document.addEventListener('visibilitychange',()=>{if(document.hidden)close();});
 window.addEventListener('beforeunload',close,{once:true});
 return {close,open(platform){if(platform==='choose'||Object.hasOwn(names,platform))open(platform);}};
}
