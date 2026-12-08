import {replyStickerUrl,faceName} from '../../build/chat/expression.js';
import {workReportCard} from '../../life-room-fixed-v3.2/work-report.mjs';
const $ = id => document.getElementById(id);
const states = {queued:'排队中',running:'工作中',waiting:'等待批准或外部条件',paused:'已暂停',interrupted:'已中断',completed:'已完成',partial:'部分完成',blocked:'受阻',failed:'失败',cancelled:'已取消'};
const outcomes = {pending:'已发起',succeeded:'已执行',not_executed:'未执行',waiting:'等待中',unavailable:'暂不可用',unknown:'未确认',failed:'失败'};
const tools = {read:'读取文件',write:'写入文件',edit:'修改文件',glob:'查找文件',grep:'检索文件',web_search:'搜索网页',web_fetch:'读取网页',read_image:'查看图片','bili.search':'搜索 B 站','bili.watch':'查看视频','bili.comments':'阅读评论','task.plan':'制定工作计划','task.check':'核对工作结果','task.status':'查看工作进展'};
const formatTime = new Intl.DateTimeFormat('zh-CN',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false});
const when = value => value && Number.isFinite(Date.parse(value)) ? formatTime.format(Date.parse(value)) : '';
function el(tag,text,cls) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (cls) node.className = cls;
  return node;
}
const muted = text => el('p',text,'muted');
const main = document.querySelector('main');
let open = false, selected = null, pinned = null, latest = null, generation = 0, timer = null;
let listStamp = '', detailStamp = '', shown = 35;
function list() {
  const jobs = $('jobs'), query = $('filter').value.trim().toLocaleLowerCase();
  const items = (latest?.jobs || []).filter(j => !query || (j.title+' '+j.id).toLocaleLowerCase().includes(query));
  const out = document.createDocumentFragment();
  let section = '';
  for (const item of items) {
    const heading = item.active ? '进行中与待接续' : '历史工作';
    if (heading !== section) { out.append(el('h3',heading)); section=heading; }
    const button = el('button',null,'job');
    button.dataset.id = item.id;
    button.setAttribute('aria-current',String(item.id === selected));
    button.append(el('strong',item.title || '未命名工作'),el('span',(states[item.state] || item.state)+' · '+when(item.at),'sub'));
    out.append(button);
  }
  if (!items.length) out.append(muted(query ? '没有匹配的工作。' : '还没有工作记录。'));
  jobs.replaceChildren(out);
}
function detail() {
  const d = latest?.detail, target = $('details');
  const paper = el('div',null,'paper');
  target.replaceChildren(paper);
  if (!d) { paper.append(muted(latest?.status === 'missing' ? '没有找到大肥鱼的工作账本。' : '选择一项工作查看记录。')); return; }
  const job = latest.jobs.find(j => j.id === d.id);
  paper.append(el('p',d.channel+' · '+(states[job.state] || job.state),'sub'),el('h2',job.title || '未命名工作'));
  if (d.goal) paper.append(el('p',d.goal));
  paper.append(muted([when(d.at)+' 开始',d.finishedAt && when(d.finishedAt)+' 结束',d.revisions > 1 && d.revisions+' 轮工作'].filter(Boolean).join('  ·  ')));
  const add = title => { const s = el('section'); s.append(el('h3',title)); paper.append(s); return s; };
  const place = add('工作区');
  place.append(el('code',d.workspace));
  if (d.sharedWorkspace) place.append(muted('早期工作沿用共享目录'));
  if (job.active && d.phase) place.append(el('p',d.phase));
  if (d.plan.length) {
    const plan = add('计划与核对');
    for (const p of d.plan) {
      const entry = el('p'), state = {satisfied:'已核对',pending:'待核对',blocked:'受阻'}[p.state] || p.state;
      entry.append(el('strong',p.description),el('span','　'+state,'muted'));
      plan.append(entry);
      if (p.reason) plan.append(muted(p.reason+(p.evidence ? ' · '+p.evidence+' 条依据' : '')));
    }
  }
  const activity = add('操作记录');
  if (!d.steps.length) activity.append(muted('这项工作尚无可展示的操作回执。'));
  const begin = Math.max(0,d.steps.length-shown);
  if (begin) {
    const more = el('button','查看更早的操作（'+begin+'）');
    more.addEventListener('click',()=>{shown+=60;detail();});
    activity.append(more);
  }
  for (const s of d.steps.slice(begin)) {
    const row = el('div',null,'row');
    row.append(el('time',when(s.at)),el('span',[tools[s.name] || s.name,s.target].filter(Boolean).join(' · ')),el('span',outcomes[s.outcome] || '',s.outcome==='succeeded' ? 'good' : s.outcome==='pending' ? 'old' : 'warn'));
    activity.append(row);
  }
  if (d.summary || d.artifacts.length) {
    const result = add('交付结果');
    if (d.summary) result.append(el('p',d.summary));
    if (d.artifacts.length) {
      const files = el('ul'); for (const a of d.artifacts) files.append(el('li',a)); result.append(files);
    }
  }
}
async function refresh() {
  const request = ++generation;
  clearTimeout(timer);
  try {
    const data = await window.fishWork.snapshot(pinned);
    if (!open || request !== generation) return;
    latest=data;
    if (selected!==data.detail?.id) {shown=35; $('details').scrollTop=0;}
    selected=data.detail?.id ?? null;
    if (pinned && pinned!==selected) pinned=null;
    $('follow').hidden=!pinned;
    const count=data.jobs.filter(j=>['queued','running'].includes(j.state)).length;
    $('status').textContent = data.status==='online' ? (count ? count+' 项工作正在处理' : '当前空闲') : data.status==='offline' ? '后台离线 · 上次保存的记录' : '尚无工作账本';
    const left = JSON.stringify([selected,data.jobs]);
    if (left !== listStamp) {listStamp=left;list();}
    const right = JSON.stringify([data.detail,data.jobs.find(j=>j.id===selected)?.state,data.status]);
    if (right!==detailStamp) {detailStamp=right;detail();}
  } catch {
    if (!open || generation!==request) return;
    $('status').textContent='暂时读不到工作记录';
    if (!latest) $('details').replaceChildren(muted('正在等待工作账本，稍后会自动重试。'));
  } finally {
    if (open && generation===request) timer=setTimeout(refresh,2500);
  }
}
async function select(mode) {
  const ticket=++generation;
  clearTimeout(timer);
  const next=await window.fishWork.select(mode);
  if (ticket!==generation) return;
  open=next==='fish';
  main.hidden=!open; $('status').hidden=!open;
  for (const id of ['dsh','fish','plugins']) $(id).setAttribute('aria-pressed',String(id === next));
  $('plugin-page').hidden=next!=='plugins';
  pinned=null; $('follow').hidden=true;
  if (open) void refresh();
  if (next==='plugins') void loadPlugins();
}
for (const id of ['dsh','fish','plugins']) $(id).onclick=()=>void select(id);

let sending=false,historyLoaded=false,draftLoaded=false,retry=null;
const addressed=[];
const turns=new Map(),waiting=new Set();
const history=$('summon-history'),chat=$('summon-text');
function line(speaker,text){
  const row=el('p');row.dataset.speaker=speaker;
  row.append(el('b',speaker==='fish'?'大肥鱼':speaker==='owner'?'你':''),document.createTextNode(text));
  history.append(row);history.scrollTop=history.scrollHeight;
  return row;
}
function showAttachments(after,report,id){
  const card=workReportCard(report);if(card){after.after(card);after=card;history.scrollTop=history.scrollHeight;}
  const url=replyStickerUrl(id);if(!url)return;
  const sticker=el('img',null,'reply-sticker');
  sticker.alt=faceName(id);sticker.src=url.href;sticker.dataset.sticker=id;
  after.after(sticker);history.scrollTop=history.scrollHeight;
}
async function showCompanion(on){
  await window.fishWork.companion('open',on);
  $('summon').hidden=!on;$('summon-toggle').setAttribute('aria-expanded',String(on));
  if(!on)return;
  chat.focus();
  if(!draftLoaded){
    draftLoaded=true;
    const draft=await window.fishWork.companion('draft').catch(()=>'');
    if(!chat.value&&draft){
      chat.value=draft;
      const origin=await window.fishWork.companion('draft-origin').catch(()=>null);
      if(origin?.text===chat.value)retry=origin;
    }
  }
  if(!historyLoaded){
    historyLoaded=true;
    try{await syncTurns();}catch{historyLoaded=false;}
  }
  void checkNotices();
}
function showTurn(r){
  let row=turns.get(r.id);
  if(!row){const owner=line('owner',r.text);owner.dataset.turn=r.id;row={owner};turns.set(r.id,row);}
  if((r.reply||r.report)&&!row.reply){
    row.reply=line('fish',r.reply??'');row.owner.after(row.reply);waiting.delete(r.id);
    showAttachments(row.reply,r.report,r.stickerId);
    if(retry?.id===r.id){if(chat.value===retry.text){chat.value='';saveDraft();}retry=null;}
  }else if(r.state==='generating')waiting.add(r.id);
  else if(r.state)waiting.delete(r.id);
}
async function syncTurns(){
  const rows=await window.fishWork.companion('history');
  rows.forEach(showTurn);return rows;
}
function saveDraft(){void window.fishWork.companion('draft',chat.value,retry).catch(()=>{});}
chat.addEventListener('input',()=>{if(retry&&chat.value.trim()!==retry.text)retry=null;saveDraft();});
let noticesBusy=false;
const delivered=new Set();
async function checkNotices(){
  if($('summon').hidden||document.hidden||noticesBusy)return;
  noticesBusy=true;
  try{
    if(waiting.size||!historyLoaded){await syncTurns();historyLoaded=true;}
    const rows=await window.fishWork.companion('notices');
    if($('summon').hidden||document.hidden)return;
    const read=[];
    for(const row of rows){
      if(!delivered.has(row.id)){
        const message=line('fish',row.reply??'');message.dataset.notice=row.id;delivered.add(row.id);showAttachments(message,row.report,row.stickerId);
      }
      if(!row.observed)read.push(row.id);
    }
    if(read.length)await window.fishWork.companion('notices',read);
  }catch{/* Unobserved work results remain available after reconnection. */}
  finally{noticesBusy=false;}
}
setInterval(checkNotices,1800);
async function talk(id,text,focus,previous){
  if(sending||!text.trim())return;
  sending=true;$('summon-send').disabled=true;
  showTurn({id,text});const pending=line('status','…');
  try{
    const value=await window.fishWork.companion('send',id,text,focus,previous);
    pending.remove();showTurn({id,text,...value});
  }catch(error){
    pending.remove();
    const saved=(await syncTurns().catch(()=>[])).find(t=>t.id===id);
    if(!saved?.reply&&saved?.state!=='generating'){
      const message=String(error.message);
      line('status',message.includes('402')?'模型额度不足，这句还没答上。':message.includes('credential')?'请在大肥鱼的连接设置里填入模型密钥。':'这句还没答上，你可以重新发送。');
      if(!chat.value){chat.value=text;retry=saved?{id:crypto.randomUUID(),text,previous:id}:{id,text,previous};saveDraft();}
    }
  }finally{
    sending=false;$('summon-send').disabled=false;
    admitted.delete(id);
    const next=addressed.shift();
    if(next)void talk(next.id,next.text,null);
  }
}
$('summon-toggle').onclick=()=>void showCompanion($('summon').hidden);
$('summon-form').onsubmit=event=>{
  event.preventDefault();if(sending||!chat.value.trim())return;
  const text=chat.value.trim(),again=retry?.text===text?retry:null,id=again?.id??crypto.randomUUID();
  chat.value='';retry=null;saveDraft();
  void talk(id,text,open?selected:null,again?.previous);
};
const admitted=new Set();
function acceptAddress({id,text}){
  if(admitted.has(id))return;
  admitted.add(id);
  void showCompanion(true);
  if(sending)addressed.push({id,text});
  else void talk(id,text,null);
}
window.fishWork.onAddressed(acceptAddress);
window.fishWork.onInputError(message=>{void showCompanion(true);line('status',message);});
void window.fishWork.companion('pending').then(rows=>rows.forEach(acceptAddress)).catch(()=>{});

const pluginStatus = $('plugin-status');
let changingPlugin=false;
async function loadPlugins(notice='') {
  try {
    const items = await window.fishWork.plugins();
    for (const [target,builtin] of [['user-plugins',false],['builtin-plugins',true]]) {
      const rows = items.filter(item => item.builtin===builtin);
      const container=$(target);
      container.replaceChildren();
      if (!rows.length) container.append(muted('暂无已安装的插件。'));
      for (const item of rows) {
        const row=el('div',null,'plugin-row');
        row.dataset.pluginId=item.id;
        const description=el('div'), controls=el('div',null,'plugin-controls');
        description.append(el('strong',item.name),el('span',item.description,'sub'));
        const state=item.enabled==null ? '依赖' : item.kind==='package' ? (item.enabled ? '配置启用' : '配置停用') : (item.enabled ? '已启用' : '已停用');
        controls.append(el('span',item.kind==='preset' ? '会话预设 · '+state : state,'sub'));
        if (!builtin) {
          const commands=item.enabled==null ? ['remove'] : [item.enabled ? 'disable' : 'enable','remove'];
          for (const op of commands) {
            const button=el('button',{disable:'停用',enable:'启用',remove:'卸载'}[op]);
            button.disabled=changingPlugin;
            button.dataset.op=op;
            button.onclick=()=>void changePlugin(item,op);
            controls.append(button);
          }
        }
        row.append(description,controls);container.append(row);
      }
    }
    pluginStatus.textContent=notice || '会话预设供新会话选择。桌面宿主插件的启停配置在 DSH 下次启动时载入。';
  } catch (error) {pluginStatus.textContent=error.message;}
}
async function changePlugin(item,op) {
  if (changingPlugin) return;
  changingPlugin=true;
  for (const button of $('user-plugins').querySelectorAll('button')) button.disabled=true;
  let notice='';
  try {
    const committed=await window.fishWork.changePlugin(item.kind,item.id,op);
    if (committed) notice=item.name+' · '+{enable:'已启用',disable:'已停用',remove:'已卸载'}[op]+
      (item.kind==='package' ? '。重启 DSH 后生效。' : '。新会话列表已更新，现有会话保留原有预设。');
  } catch (error) {notice=error.message;}
  finally {changingPlugin=false;}
  await loadPlugins(notice);
}
$('refresh-plugins').onclick=()=>void loadPlugins();
$('native-dynamic').onclick=async ()=>{
  try {await window.fishWork.cordis();await select('dsh');}
  catch (error) {pluginStatus.textContent=error.message;}
};
$('filter').oninput=list;
$('follow').onclick=()=>{pinned=null;void refresh();};
$('jobs').addEventListener('click',event=>{
  const button=event.target.closest('button[data-id]');
  if (!button || pinned===button.dataset.id) return;
  pinned=button.dataset.id; void refresh();
});
