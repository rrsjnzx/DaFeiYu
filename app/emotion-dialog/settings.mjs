import {setupAccountPanel} from './account-panel.mjs';
export function setupSettings(api,$,isolated=false){
const accounts=api.loginCard&&!api.chatOnly?setupAccountPanel(api,$):null;
if(api.installationSettings){
 const button=document.createElement('button');
 button.type='button';button.textContent='⚙';button.setAttribute('aria-label','连接设置');button.title='连接设置 · 模型密钥、DSH 和账号';
 button.addEventListener('click',async()=>{try{if(accounts)accounts.open('choose');else await api.installationSettings();}catch{$('chat-status').textContent='设置未打开，请稍后再试。';}});
 document.querySelector('.window-actions').prepend(button);
 if(api.chatOnly)for(const control of document.querySelectorAll('.account-settings,#open-room,#connected-tools>.scope:first-of-type,label[for=comment-mode],#comment-mode,#comment-mode-note,.setting-toggle:has(#dsh-enabled),#dsh-status,#connected-tools>details:has(#runtime-mode),.setting-toggle:has(#agency-enabled),#agency-status,#dsh-cancel,#personal-folder,#dsh-folder,#attach-image'))control.hidden=true;
}
if(api.workWindow){
 const b=document.createElement('button');b.type='button';b.textContent='查看 DSH 工作与插件';
 $('dsh-folder').before(b);
 b.onclick=async()=>{b.disabled=true;try{await api.workWindow();}catch(error){$('chat-status').textContent=error.message;}finally{b.disabled=false;}};
}
if(isolated)return accounts;
async function backupStatus(action='status'){
 if(!api.memoryBackup)return;
 try{const s=await api.memoryBackup(action);$('backup-status').textContent=(s.lastBackupAt?'上次备份：'+new Date(s.lastBackupAt).toLocaleString()+' · '+s.files+' 份文件':'尚无备份')+(s.lastTransferSnapshot?'。最近的换机备份编号 '+s.lastTransferSnapshot:'')+(s.lastError?'；最近备份未完成，现用记忆保留。':'');}
 catch{$('backup-status').textContent='备份暂未完成，现用记忆保留，请稍后重试。';}
}
if(api.memoryBackup){
 $('memory-backup').onclick=async()=>{const b=$('memory-backup');b.disabled=true;try{await backupStatus('create');}finally{b.disabled=false;}};
 $('backup-folder').onclick=()=>backupStatus('open');
 $('chat-menu').addEventListener('toggle',()=>{if($('chat-menu').open)void backupStatus();});
}
let permissionBusy=false,permissionSignature='';
async function permissionsView(){
 if(!api.permissions||permissionBusy)return;permissionBusy=true;
 try{
  const p=await api.permissions('view'),pending=p.requests.filter(a=>a.state==='pending');
  if(document.activeElement!==$('comment-mode'))$('comment-mode').value=p.mode;
  const signature=JSON.stringify(pending);if(signature!==permissionSignature){
   permissionSignature=signature;const box=$('comment-approvals');box.replaceChildren();box.hidden=!pending.length;
   for(const a of pending){
    const card=document.createElement('article'),title=document.createElement('strong'),target=document.createElement('p'),body=document.createElement('p'),actions=document.createElement('div');
    const t=a.draft.target;
    title.textContent=(t.action==='avatar'?'更换头像':t.action==='dynamic'?'发布动态':'评论')+'待批准 · '+({bilibili:'B站',tonghuashun:'同花顺',qq:'QQ'}[t.platform]);
    target.textContent=t.action?(t.imageId??'角色账号的公开动态'):t.platform==='bilibili'?'https://www.bilibili.com/video/'+t.bvid:t.post.url;
    if(t.replyTo)target.textContent+=' · 回复评论 '+t.replyTo.parentId;
    if(t.action==='avatar'){const preview=document.createElement('img');preview.width=preview.height=64;preview.alt='待使用的头像原图';preview.style.objectFit='contain';api.image(t.imageId).then(src=>{preview.src=src;}).catch(()=>{});target.append(preview);}
    target.className='approval-target';body.textContent=a.draft.text;
    for(const [label,allow] of [['批准发布',true],['拒绝',false]]){const b=document.createElement('button');b.textContent=label;b.type='button';b.onclick=async()=>{b.disabled=true;try{await api.permissions('decide',{id:a.id,allow});permissionSignature='';await permissionsView();}catch{$('chat-status').textContent='该申请已处理或连接中断，请刷新核对。';}};actions.append(b);}
    card.append(title,target,body,actions);box.append(card);
   }
  }
 }catch{$('comment-mode-note').textContent='评论权限暂未读取，请稍后重试。';}finally{permissionBusy=false;}
}
if(api.permissions&&!api.chatOnly){
 $('comment-mode').onchange=async()=>{try{await api.permissions('mode',$('comment-mode').value);$('comment-mode-note').textContent=$('comment-mode').value==='autonomous'?'自主发布已生效，QQ共用；已有待批准评论仍需单独处理。':'逐条批准已生效，先展示目标和原文，批准后才发。';}catch{$('comment-mode-note').textContent='权限未保存，请重试。';}await permissionsView();};

}
if(api.permissions&&!api.chatOnly){
 void permissionsView();const timer=setInterval(()=>void permissionsView(),1000);
 window.addEventListener('beforeunload',()=>clearInterval(timer),{once:true});
}
return accounts;
}
