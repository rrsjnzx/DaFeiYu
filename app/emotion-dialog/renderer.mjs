import {setupSettings} from './settings.mjs';
import {usageText} from './usage-view.mjs';
import {createKaomojiStage,KAOMOJI_ENTRIES} from './kaomoji-stage.mjs';
import {createAffectDrawer} from './affect-drawer.mjs';
import {validAxes} from '../../build/chat/expression.js';
import {createChatHistory} from './chat-history.mjs';
const $=id=>document.getElementById(id),api=window.emotionDialog;
const faceStage=createKaomojiStage($('chat-face'));
const drawAffect=createAffectDrawer($('affect-drawer'));
const isolated=new URLSearchParams(globalThis.location?.search).has('emotion-trial');
const accounts=setupSettings(api,$,isolated);
if(isolated){
 $('connected-tools').hidden=true;
 $('attach-image').hidden=true;
}
let state=null,busy=false,preview=false,composing=false,memorySignature='',attachments=[],runtimeDirty=false;
const history=createChatHistory($,api,document,requestAnimationFrame);
// Only a message submitted by this renderer can open a sign-in card.
let currentSubmission=null;
const saveDraft=()=>{try{window.localStorage?.setItem('companion-draft',$('chat-input').value);window.localStorage?.setItem('companion-draft-images',JSON.stringify(attachments));}catch{}};
try{$('chat-input').value=window.localStorage?.getItem('companion-draft')??'';}catch{}
try{const saved=JSON.parse(window.localStorage?.getItem('companion-draft-images')??'[]');if(Array.isArray(saved))attachments=saved.filter(a=>/^img-[a-f0-9]{32}$/.test(a.id)).slice(0,4);}catch{}
function attachmentView(){const box=$('input-images');if(!box)return;box.replaceChildren();for(const asset of attachments){const item=document.createElement('button');item.type='button';item.title='移除这张待发送图片';item.textContent='图片 ×';const img=document.createElement('img');img.alt='待发送图片';item.prepend(img);api.image(asset.id).then(src=>img.src=src).catch(()=>item.title='图片不可读取，请移除后重新选择');item.onclick=()=>{attachments=attachments.filter(a=>a.id!==asset.id);saveDraft();attachmentView();controls();};box.append(item);}box.hidden=!attachments.length;}
function controls(){const enabled=!!state&&!busy;$('chat-input').disabled=!state;$('chat-send').disabled=!enabled||state.modelConfigured===false||!($('chat-input').value.trim()||attachments.length);$('chat-send').hidden=busy;$('chat-stop').hidden=!busy;$('new-chat').disabled=!enabled;}
function currentFeeling(){return validAxes(state.provisional?.affect)?state.provisional:state.feeling;}
function liveFace(){
 const face=faceStage.show(currentFeeling());
 $('chat-caption').textContent=[face.caption,face.tendency].filter(Boolean).join(' · ');
}
function memoryView(){
 if(!state.memory)return;const m=state.memory;$('local-reminders').checked=m.settings.reminders;$('local-compression').checked=m.settings.compression;
 $('local-learning').checked=m.learning?.enabled??false;
 $('retry-learning').hidden=!m.learning?.failed;$('retry-learning').disabled=!m.learning?.enabled||busy;
 $('learning-status').textContent=m.learning?`已保存 ${m.learning.methods.length} 条方法${m.learning.pending?' · 正在复盘 '+m.learning.pending+' 条反馈':''}${m.learning.failed?' · '+m.learning.failed+' 条复盘未完成':''}。来源审查不等于已证明有效。`:'';
 const signature=JSON.stringify([m.currentPersona,m.fixedPersona,m.entries,m.experienceWrites]);if(signature===memorySignature)return;memorySignature=signature;
 const view=$('memory-view');view.replaceChildren();
 for(const [zone,label] of [['fixed',m.currentPersona?'当前人格稿 · 只读':'固定人格 · 只读'],['experience',`成长经历 · 本周期 ${m.experienceWrites} / 2 次写入`],['important','重要事项'],['ordinary','普通记忆']]){
  const group=document.createElement('section'),title=document.createElement('strong');title.textContent=label;group.append(title);
  const rows=zone==='fixed'?[{text:m.currentPersona??m.fixedPersona}]:m.entries.filter(e=>e.zone===zone);
  for(const row of rows.length?rows:[{text:'暂时没有'}]){const p=document.createElement('p');p.className=zone==='fixed'?'fixed-persona':'';
   const status={pending:'待办',completed:'已完成',cancelled:'已取消'}[row.status];
   p.textContent=row.text+(row.kind==='method'?`\n学到的方法 · 第 ${row.revision} 版 · ${(row.sources??row.sourceIds??[]).length} 条来源`:'')+(row.impact?'\n表达影响：'+row.impact:'')+(status?' · '+status:'')+(row.dueAt?'\n'+new Date(row.dueAt).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai'}):'')+(row.reminded?' · 已提醒':'');group.append(p);}
  if(zone==='fixed'&&m.currentPersona){
   const archive=document.createElement('details'),label=document.createElement('summary'),body=document.createElement('p');
   label.textContent='查看最初的人格存档';body.className='fixed-persona';body.textContent=m.fixedPersona;archive.append(label,body);group.append(archive);
  }
  view.append(group);
 }
}
function render(next){
 if(state&&next.revision<state.revision)return;
 if(state&&state.id!==next.id)accounts?.close();
 state=next;busy=state.busy;
 history.update(state);
 if(!preview)liveFace();memoryView();$('usage').textContent=`${state.personaVersion} · 今日 ${state.usage.calls} 次调用 / ${state.usage.reportedTokens.toLocaleString()} tokens${state.usage.unknownReservedTokens?' · 含用量未确认调用':''}`;
 drawAffect(currentFeeling()?.affect);
 const last=state.turns.at(-1);
 $('chat-status').textContent=busy?(state.provisional?'她正在回应…':'她想一想…'):state.memory?.backgroundError?'本地提醒或整理未完成，可在设置中查看':last&&last.state!=='completed'?'这次未完成，可以继续说。':'';
 if(state.work){const w=state.work,active=w.active[0];$('dsh-enabled').checked=w.enabled;$('dsh-cancel').hidden=!active;
  if($('model-usage'))$('model-usage').textContent=usageText(w.usage);
  if($('runtime-mode')&&!runtimeDirty){
   const cap=w.runtimePolicy?.maxSeconds;$('runtime-mode').value=cap?'limit':'intelligent';$('runtime-limit-field').hidden=!cap;if(cap)$('runtime-minutes').value=cap/60;
  }
  $('dsh-status').textContent=(active?`${active.title} · ${active.phase}`:'工作细节独立保存，她只看简报。')+`\n工作 ${w.calls} 次调用 / ${w.reportedTokens.toLocaleString()} tokens`+(w.unknownCalls?' · 部分用量未确认':'')+(w.reportError?' · 工作回信尚未完成':'');
  const a=w.agency;if($('agency-enabled')){$('agency-enabled').disabled=!a;$('agency-enabled').checked=!!a?.enabled;}
  if($('agency-status'))$('agency-status').textContent=a?`常驻后台 · 待跟进 ${a.followups.length} 项`+(a.followups[0]?` · ${a.followups[0].title}（${new Date(a.followups[0].nextAt).toLocaleString()}）`:'')+`\n后台今日 ${a.usage.calls} 次调用 / ${a.usage.reportedTokens.toLocaleString()} tokens`+(a.usage.unknownReservedTokens?' · 部分用量未确认':'')+`\nCodex 求助：${a.peer.connected?'已连接，异步收取':'未连接'} · 待回执 ${a.peer.pending.length}`+(a.attention?.nextAt?' · 下次留意 '+new Date(a.attention.nextAt).toLocaleTimeString():'')+(a.lastError||a.attention?.error?' · 跟进暂未完成，会退避重试':''):'常驻后台暂未连接';
  if(active&&!busy)$('chat-status').textContent=`${active.engine==='applications'?'应用':'DSH'} · ${active.phase}，她可以继续陪聊`;
 }
 controls();
 if(state.modelConfigured===false)$('chat-status').textContent='先打开连接设置，填入你的 DeepSeek API Key。';
 const submitted=currentSubmission&&state.turns.find(turn=>turn.id===currentSubmission);
 if(submitted&&submitted.state!=='generating'){
  currentSubmission=null;
  if(submitted.state==='completed'&&submitted.output?.localLogin)accounts?.open(submitted.output.localLogin);
 }
}
api.onSnapshot(render);
for(const entry of KAOMOJI_ENTRIES){
 const option=document.createElement('option');option.value=entry.code;option.textContent=entry.label+' '+entry.glyph;$('preview-emotion').append(option);
}
$('preview-emotion').onchange=e=>{
 preview=!!e.target.value;
 if(preview)faceStage.preview(e.target.value);
 else if(state)liveFace();
};
$('open-room').onclick=async()=>{try{await api.room();$('chat-menu').open=false;}catch{$('chat-status').textContent='小屋暂时没有打开，可再试一次。';}};
$('return-live').onclick=()=>{preview=false;$('preview-emotion').value='';if(state)liveFace();};
$('new-chat').onclick=async()=>{if(busy)return;preview=false;render(await api.newConversation());$('chat-menu').open=false;$('chat-status').textContent='新话题 · 四区记忆保留';};
 $('retry-learning').onclick=async()=>{try{render(await api.retryLearning());}catch{$('chat-status').textContent='复盘未重启，请稍后再试。';}};
for(const [id,key] of [['local-reminders','reminders'],['local-compression','compression'],['local-learning','learning']])$(id).addEventListener('change',async()=>{try{render(await api.setting({[key]:$(id).checked}));}catch{$('chat-status').textContent='设置未保存，请重新打开核对。';}});
$('chat-input').addEventListener('input',()=>{saveDraft();controls();});$('chat-input').addEventListener('compositionstart',()=>composing=true);$('chat-input').addEventListener('compositionend',()=>composing=false);
$('chat-input').addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing&&!composing){e.preventDefault();if(!busy&&(e.target.value.trim()||attachments.length))$('chat-form').requestSubmit();}});
function stopReply(){if(!busy)return;$('chat-status').textContent='正在停止…';api.cancel().catch(()=>{$('chat-status').textContent='停止请求未确认，请重新打开核对。';});}
$('chat-stop').onclick=stopReply;
if($('dsh-enabled'))$('dsh-enabled').onchange=async()=>{try{render(await api.workSetting($('dsh-enabled').checked));}catch{$('chat-status').textContent='工作连接设置未保存。';}};
if($('usage-refresh'))$('usage-refresh').onclick=async()=>{const button=$('usage-refresh');button.disabled=true;try{render(await api.refreshUsage());}catch{$('model-usage').textContent='查询未完成，请稍后刷新。';}finally{button.disabled=false;}};
if($('runtime-mode'))$('runtime-mode').onchange=()=>{runtimeDirty=true;$('runtime-limit-field').hidden=$('runtime-mode').value!=='limit';};
if($('runtime-minutes'))$('runtime-minutes').oninput=()=>{runtimeDirty=true;};
if($('runtime-save'))$('runtime-save').onclick=async()=>{const minutes=Number($('runtime-minutes').value),seconds=$('runtime-mode').value==='intelligent'?null:minutes*60;try{if(seconds!==null&&!Number.isInteger(minutes))throw Error('invalid');const next=await api.runtimeSetting(seconds);runtimeDirty=false;render(next);$('runtime-note').textContent='已保存，只影响新工作；智能模式按目标和进展判断，上限允许提前完成。';}catch{$('runtime-note').textContent='未保存：请输入 1—1440 的整数分钟数。';}};
if($('agency-enabled'))$('agency-enabled').onchange=async()=>{try{render(await api.agencySetting($('agency-enabled').checked));}catch{$('chat-status').textContent='主动跟进设置未保存。';}};
if($('dsh-cancel'))$('dsh-cancel').onclick=async()=>{const job=state?.work?.active[0];if(job)try{render(await api.cancelWork(job.id));}catch{$('chat-status').textContent='停止工作尚未确认。';}};
if($('personal-folder'))$('personal-folder').onclick=()=>api.personalFolder();
if($('attach-image'))$('attach-image').onclick=async()=>{try{if(attachments.length>=4){$('chat-status').textContent='每条消息最多附四张图。';return;}const image=await api.importImage();if(!image)return;if(!attachments.some(a=>a.id===image.id))attachments.push(image);saveDraft();attachmentView();controls();$('chat-status').textContent='图片已附上，发送后她就能看见。';$('chat-input').focus();}catch{$('chat-status').textContent='图片未导入，请选择 10MB 内的 PNG、JPG、GIF 或 WebP。';}};
if($('dsh-folder'))$('dsh-folder').onclick=()=>api.workFolder();
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!e.isComposing&&!composing&&busy){e.preventDefault();stopReply();}});
$('chat-form').addEventListener('submit',async e=>{e.preventDefault();const text=$('chat-input').value.trim()||(attachments.length?'看看这张图片。':'');if(busy||!text||state?.modelConfigured===false)return;
 accounts?.close();
 const sentImages=attachments;attachments=[];busy=true;preview=false;const requestId=crypto.randomUUID();$('chat-input').value='';saveDraft();attachmentView();$('chat-menu').open=false;controls();history.submitted(requestId,text,sentImages);$('chat-status').textContent='她想一想…';
 currentSubmission=requestId;
 try{render(await api.send(requestId,text,sentImages.map(a=>a.id)));}
 catch{try{render(await api.snapshot());if(!state.turns.some(t=>t.id===requestId)){history.discardDraft(requestId);const draft=$('chat-input').value;$('chat-input').value=text+(draft?'\n'+draft:'');attachments=[...new Map([...sentImages,...attachments].map(a=>[a.id,a])).values()].slice(0,4);attachmentView();$('chat-status').textContent='这句未被接收，已放回输入框。';}}
 catch{busy=true;history.unconfirmed(requestId,'连接中断，尚未确认是否接收：'+text);$('chat-status').textContent='请重新打开窗口核对记录；本句不会自动重发。';}}
 finally{saveDraft();controls();$('chat-input').focus();}
});
attachmentView();
try{
 render(await api.snapshot());$('chat-input').focus();
 if(state.modelConfigured===false&&api.installationSettings)accounts?.open('choose');
}catch{$('chat-status').textContent='试聊服务未连接，请重新打开窗口。';}
