import {roomZone} from './room-location.mjs';
import {renderDialogueText} from './dialogue-text.mjs';
import {createFeelingJournal} from './feeling-journal.mjs';
import {workReportCard} from './work-report.mjs';

const byId = id => document.getElementById(id);

export function createRoomDialog(getPlace, openArchiveSearch, home = window.fishHome) {
  const panel = byId('room-dialog'), stage = byId('room-scenery'), portrait = byId('room-portrait');
  const input = byId('room-input'), feedback = byId('room-feedback');
  const archiveContext = byId('room-archive-context');
  const gameMode = byId('spire-mode');
  let changingMode=false;
  gameMode.onchange=async()=>{
    changingMode=true;gameMode.disabled=true;gameMode.setCustomValidity('');
    try{gameMode.value=await home.setGameMode(gameMode.value);}
    catch{
      gameMode.value=snapshot?.presence?.gameMode??'coach';
      gameMode.setCustomValidity('牌桌操作权没有保存，请再试一次。');gameMode.reportValidity();
    }finally{changingMode=false;gameMode.disabled=false;}
  };
  const journalButton=panel.querySelector('.room-feelings');
  journalButton.hidden=!home?.emotionalHistory;
  const journal=journalButton.hidden?null:createFeelingJournal(home.emotionalHistory);
  if(journal)journalButton.onclick=journal.open;
  let archiveSelection;
  function attachArchive(selection) {
    archiveSelection = selection;
    archiveContext.hidden = !selection;
    archiveContext.querySelector('span').textContent = selection ? '引用旧档 · '+selection.label : '';
  }
  let snapshot, selected, pendingId, preferredFace, loadedFace, subscribed, visibilityListener;
  let readSequence = 0, receivedSequence = 0;
  let visibleAnswer = '', revealTimer;
  let readMenu = '', readId = 0;
  const observed = new Set(), earlier=new Map();
  let images=[],draftVersion=0,loadingEarlier=false;
  const composeImages=()=>{
    const box=byId('room-attachments');box.replaceChildren();box.hidden=!images.length;
    for(const [i,id] of images.entries()){
      const b=document.createElement('button');b.type='button';b.textContent='图片 '+(i+1)+' ×';b.title='移除这张图片';
      b.onclick=()=>{images=images.filter(x=>x!==id);saveDraft();composeImages();};box.append(b);
    }
  };
  function saveDraft(sending){
    draftVersion++;if(!home?.draft||!snapshot)return;
    void home.draft(snapshot.sessionId,{text:input.value,images,sending}).catch(()=>{feedback.textContent='草稿未能保存。';});
  }
  input.addEventListener('input',()=>saveDraft());
  byId('room-add-image').onclick=async()=>{
    if(images.length>=4){feedback.textContent='这一条最多选四张图。';return;}
    const session=snapshot?.sessionId;
    try{const picked=await home?.importImage();if(picked&&snapshot?.sessionId===session&&!images.includes(picked.id)){images=[...images,picked.id];saveDraft();composeImages();}}
    catch{feedback.textContent='图片未能载入。';}
  };
  const allTurns=()=>[...new Map([...earlier,...(snapshot?.turns??[]).map(t=>[t.id,t])]).values()].sort((a,b)=>String(a.at).localeCompare(String(b.at)));

  function scenery() {
    const {roomId, actor} = getPlace();
    const zone = roomZone(roomId, actor);
    if(stage.dataset.zone===zone.id)return;
    stage.dataset.zone = zone.id;
    byId('room-place').textContent = zone.label;
    byId('room-background').src = 'assets/dialogue/'+zone.id+'.webp';
  }

  async function face(id) {
    if (!home || !id || id === preferredFace) return;
    preferredFace = id;
    try {
      const url = await home.portrait(id);
      if (!url) throw Error('portrait_unavailable');
      const image = new Image(); image.src = url; await image.decode();
      if (preferredFace !== id) return;
      portrait.src = url; portrait.hidden = false;
      loadedFace = id; portrait.dataset.face = id;
    } catch {
      if (preferredFace === id) preferredFace = loadedFace;
    }
  }

  function showReply(turn) {
    const text = turn?.reply ?? turn?.output?.reply ?? '';
    const images=turn?.images??[];
    const stickerId=turn?.stickerId;
    const report=turn?.report??turn?.output?.report;
    const signature = JSON.stringify([turn?.id,text,images.map(i=>i.id),stickerId,report]);
    if (visibleAnswer === signature) return;
    visibleAnswer = signature;
    clearTimeout(revealTimer);
    const answer = byId('room-answer'); answer.replaceChildren();
    const parts = text.trim().split(/\n\s*\n/).filter(Boolean);
    function add(index) {
      const part = document.createElement('p');
      renderDialogueText(part, parts[index]); answer.append(part);
    }
    function addPictures(){
      const card=workReportCard(report);if(card)answer.append(card);
      for(const {id,label} of images){
        const img=document.createElement('img');
        img.alt=label||'大肥鱼拿给你看的图片';img.dataset.assetId=id;answer.append(img);
        void home.picture(turn.id,id).then(url=>{if(url&&img.isConnected)img.src=url;}).catch(()=>{});
      }
      if(stickerId){
        const img=document.createElement('img');img.alt='大肥鱼发的心情贴纸';img.dataset.sticker=stickerId;
        void home.portrait(stickerId,'sticker').then(url=>{
          if(!url||visibleAnswer!==signature)return;
          img.src=url;answer.append(img);
        }).catch(()=>{});
      }
    }
    if (!parts.length){addPictures();return;}
    if (turn.id !== pendingId) { parts.forEach((_,i)=>add(i));addPictures();return; }
    let index = 0;
    const reveal = ()=>{
      add(index++);
      if (index < parts.length) revealTimer = setTimeout(reveal,420);
      else addPictures();
    };
    reveal();
  }

  function paint() {
    if (!panel.open) return;
    scenery();
    const axes = snapshot?.feeling?.affect;
    journal?.updateAxes(axes);
    const actions = [...(snapshot?.availableReads ?? (snapshot?.availableRead ? [snapshot.availableRead] : []))];
    if(stage.dataset.zone==='hall.attic')actions.push({target:'attic.archive',label:'翻查旧档'});
    const menu = JSON.stringify(actions);
    if (readMenu !== menu) {
      readMenu = menu; readId++; byId('room-reading-page').hidden = true;
      const list = byId('room-read-actions'); list.replaceChildren();
      for (const action of actions) {
        const button = document.createElement('button'); button.type='button';
        button.dataset.target=action.target; button.textContent=action.label;
        button.onclick=action.target==='attic.archive'?()=>{panel.close();openArchiveSearch();}:()=>readAtSeat(action);
        list.append(button);
      }
    }
    byId('room-reading').hidden = !actions.length;
    for (const key of ['p','a','d']) {
      byId('room-'+key).textContent = Number.isFinite(axes?.[key]) ? String(Math.round(axes[key])) : '—';
    }
    const turns = allTurns();
    const index = selected ? turns.findIndex(turn=>turn.id===selected) : -1;
    const shown = index < 0 ? turns.length-1 : index;
    const turn = turns[shown];
    const asked = byId('room-asked');
    asked.hidden = !turn?.input;
    renderDialogueText(asked,turn?.input ? '你 · '+turn.input : '');
    showReply(turn);
    if (turn?.notice && home?.observe && document.visibilityState === 'visible' && !observed.has(turn.id)) {
      observed.add(turn.id);
      void home.observe([turn.id]).catch(()=>observed.delete(turn.id));
    }
    byId('room-prev').disabled = shown<=0&&turns.filter(t=>!t.notice).length>=(snapshot?.turnCount??turns.length);
    byId('room-next').disabled = shown < 0 || shown >= turns.length-1;
    const busy = !!(pendingId || snapshot?.busy);
    byId('room-send').hidden = busy;
    byId('room-cancel').hidden = !busy;
    input.disabled = !home;
    byId('room-send').disabled = !home;
    if (!home) feedback.textContent = '请从大肥鱼桌面入口打开小屋进行对话。';
    else if (busy) feedback.textContent = '正在回应…';
    else if (turn && turn.state && !turn.reply && !turn.output?.reply && !['completed','generating'].includes(turn.state)) {
      feedback.textContent = turn.errorLabel || (turn.state === 'cancelled' ? '已停止。' : '这句没有完成。');
    } else feedback.textContent = '';
    void face(snapshot?.display?.expressionId ?? snapshot?.feeling?.presentation?.shownId);
  }

  function receive(next) {
    if (!next || (snapshot?.sessionId===next.sessionId && snapshot?.revision!=null && next.revision<snapshot.revision)) return;
    if(snapshot?.sessionId!==next.sessionId){
      earlier.clear();input.value='';images=[];composeImages();const version=++draftVersion;
      home?.draft?.(next.sessionId).then(saved=>{
        if(saved&&draftVersion===version&&snapshot?.sessionId===next.sessionId){input.value=saved.text;images=saved.images??[];composeImages();}
      }).catch(()=>{});
    }else if(selected){for(const t of snapshot.turns)earlier.set(t.id,t);}
    if(snapshot && snapshot.sessionId!==next.sessionId){selected=null;visibleAnswer='';observed.clear();attachArchive(null);}
    if(typeof next.visible==='boolean' && next.visible!==snapshot?.visible) visibilityListener?.(next.visible);
    snapshot = next; receivedSequence++;
    if(!changingMode&&next.presence?.gameMode){gameMode.value=next.presence.gameMode;gameMode.disabled=false;}
    paint();
  }
  async function refresh() {
    const serial = ++readSequence, received = receivedSequence;
    try {
      const next = await home?.state();
      if (serial === readSequence && received === receivedSequence) receive(next);
    } catch {
      if (panel.open && !snapshot) feedback.textContent = '暂时没连上对话。';
    }
  }
  async function browse(offset) {
    let turns=allTurns(),current=turns.findIndex(turn=>turn.id===selected);
    if(current<0)current=turns.length-1;
    if(offset<0&&current===0&&home?.earlier&&!loadingEarlier){
      const first=turns.find(t=>!t.notice),shown=turns[current]?.id,session=snapshot.sessionId;
      if(first&&turns.filter(t=>!t.notice).length<snapshot.turnCount){
        loadingEarlier=true;
        try{
          const rows=await home.earlier(session,first.id);if(snapshot?.sessionId!==session)return;
          for(const t of rows)earlier.set(t.id,t);turns=allTurns();current=turns.findIndex(t=>t.id===shown);
        }catch{feedback.textContent='较早的对话暂时未能读取。';return;}finally{loadingEarlier=false;}
      }
    }
    const next = Math.max(0,Math.min(turns.length-1,(current<0?turns.length-1:current)+offset));
    selected = next === turns.length-1 ? null : turns[next]?.id;
    paint();
  }
  function open() {
    if (panel.open) return;
    selected = null; visibleAnswer = ''; panel.showModal(); paint(); input.focus(); return refresh();
  }
  byId('room-prev').onclick = ()=>browse(-1);
  byId('room-next').onclick = ()=>browse(1);
  byId('room-close').onclick = ()=>panel.close();
  byId('room-clear-archive').onclick = ()=>{attachArchive(null);input.focus();};
  panel.addEventListener('close',()=>{
    readId++; byId('room-reading-page').hidden = true; attachArchive(null);
  });
  byId('room-fold-reading').onclick = ()=>{byId('room-reading-page').hidden=true;};
  function showReading(result){
    byId('room-reading-page').hidden=false;
    byId('room-reading-title').textContent=result.title;
    byId('room-reading-text').textContent=result.lines.join('\n');
  }
  async function readAtSeat(action) {
    if (!home?.read) return;
    const id = ++readId;
    byId('room-reading-page').hidden = false;
    byId('room-reading-title').textContent = action.label;
    byId('room-reading-text').textContent = '读取中…';
    try {
      const result = await home.read(action.target);
      if (id !== readId) return;
      showReading(result);
    } catch(error) {
      if (id === readId) byId('room-reading-text').textContent = error.message || '读取失败。';
    }
  }
  byId('room-cancel').onclick = async ()=>{
    try { await home.cancel(); await refresh(); }
    catch { feedback.textContent = '停止请求未送达。'; }
  };
  input.onkeydown = event=>{
    if(event.key==='Enter'&&!event.shiftKey&&!event.isComposing&&event.keyCode!==229){
      event.preventDefault(); byId('room-compose').requestSubmit();
    }
  };
  byId('room-compose').onsubmit = async event=>{
    event.preventDefault();
    const text = input.value.trim()||(images.length?'给你看看这张图。':'');
    if (!home || !text || pendingId || snapshot?.busy) return;
    const id = crypto.randomUUID(), archive = archiveSelection, session = snapshot?.sessionId;
    const sentImages=images;saveDraft(id);images=[];composeImages();
    pendingId = id; selected = null; input.value = ''; attachArchive(null); paint();
    let failed = false;
    try { receive(await home.say(id,text,archive?.ref,sentImages)); }
    catch {
      await refresh();
      failed = !snapshot?.turns?.some(turn=>turn.id===id);
      if (failed && session===snapshot?.sessionId) {
        images=[...new Set([...sentImages,...images])].slice(0,4);composeImages();
        input.value = text+(input.value?'\n'+input.value:'');
        if (panel.open && archive && !archiveSelection) attachArchive(archive);
      }
    } finally {
      pendingId = null; if(session===snapshot?.sessionId)saveDraft();paint();
      if (failed) feedback.textContent = '消息未送达，已放回输入框。';
      if (panel.open) input.focus();
    }
  };
  document.addEventListener('visibilitychange',paint);
  if (home) { subscribed = home.onChange(receive); void refresh(); }
  window.addEventListener('pagehide',()=>{ subscribed?.(); },{once:true});
  return {open,async showReading(result){await open();if(panel.open)showReading(result);},openArchive(ref,label){open();attachArchive({ref,label});input.focus();},
    get display(){return snapshot?.display;}, get visible(){return snapshot?.visible;}, get presence(){return snapshot?.presence;},
    onVisibility(fn){visibilityListener=fn;}, followPlace:scenery};
}
