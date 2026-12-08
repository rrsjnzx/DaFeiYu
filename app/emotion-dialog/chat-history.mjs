import {replyStickerUrl,faceName} from '../../build/chat/expression.js';
import {failureText} from './failure-view.mjs';
import {workReportCard} from '../../life-room-fixed-v3.2/work-report.mjs';

const PAGE_SIZE=60;
const senders={user:'你',assistant:'大肥鱼',reminder:'大肥鱼 · 提醒',work:'大肥鱼 · 工作回信',failed:'试聊提示',touch:'你'};

// Pages and markers use the bubbles the reader actually sees, including a separate sticker.
function bubbles(turns,notices){
 const rows=[];
 function add(id,kind,text,images=[],stickerId,noticeId,report){
  const parts=kind==='assistant'?(text??'').trim().split(/\r?\n[ \t]*\r?\n+/):[text];
  const sticker=replyStickerUrl(stickerId);
  parts.forEach((part,i)=>{
   const last=i===parts.length-1,pictures=last?images:[];
   if(part?.trim()||pictures.length||last&&report)rows.push({key:id+':'+i,kind,text:part,images:pictures,report:last?report:undefined,withSticker:last&&!!sticker,noticeId});
  });
  if(sticker)rows.push({key:id+':sticker',kind,stickerId,noticeId});
 }
 const timeline=[...turns.map(turn=>({turn,at:turn.at})),...notices.map(notice=>({notice,at:notice.at}))];
 timeline.sort((a,b)=>(a.at??'').localeCompare(b.at??''));
 for(const {turn,notice} of timeline){
  if(notice){
   const kind=notice.kind==='work'?'work':notice.kind==='initiative'?'assistant':'reminder';
   add('notice:'+notice.id,kind,notice.output.reply,notice.output.images,notice.output.stickerId,notice.id,notice.output.report);
  }else{
   if(turn.touch)add(turn.id+':in','touch',turn.input.replace(/^主人/,'你'));
   else add(turn.id+':in','user',turn.input,turn.images?.map(id=>({id,label:'你发来的图片'})));
   if(turn.output)add(turn.id+':out','assistant',turn.output.reply,turn.output.images,turn.output.stickerId,undefined,turn.output.report);
   else if(turn.state!=='generating')add(turn.id+':out','failed',turn.deliveryNote??failureText(turn));
  }
 }
 return rows;
}

export function createChatHistory($,api,doc=document,frame=requestAnimationFrame){
 const log=$('chat-log'),list=$('chat-messages'),rail=$('history-rail'),select=$('history-page'),peek=$('history-peek');
 let session=null,known=new Map(),loading=false,pending=null,current=null,items=[],page=0,visible=[],pinned=null;
 let selection=-1,markerScrollTop=null,layout='',lastTimeline='',unseen=new Set(),framePending=false;
 const pages=()=>Math.max(1,Math.ceil(items.length/PAGE_SIZE));
 const atBottom=()=>log.scrollHeight-log.clientHeight-log.scrollTop<=1;
 const following=()=>atBottom()||(pinned!==null&&Math.abs(log.scrollTop-pinned)<1);
 function bottom(){log.scrollTop=log.scrollHeight;pinned=log.scrollTop;}
 function range(i){return list.children[i]?.getBoundingClientRect?.();}
 function position(){
  const bounds=log.getBoundingClientRect?.();
  if(!bounds)return 0;
  const i=visible.findIndex((_,i)=>range(i)?.bottom>bounds.top+8);
  return i<0?0:i;
 }
 function mark(index){
  if(index===selection)return;
  rail.children[selection]?.setAttribute('aria-current','false');
  rail.children[index]?.setAttribute('aria-current','location');
  selection=index;
 }
 function observe(){
  if(!unseen.size||framePending||!api.observed)return;
  framePending=true;
  frame(()=>{
   framePending=false;
   if(doc.visibilityState!=='visible')return;
   const bounds=log.getBoundingClientRect?.();
   const ids=visible.filter((r,i)=>{
    if(!unseen.has(r.noticeId))return false;
    const rect=range(i);
    return !bounds||!!rect&&rect.bottom>bounds.top&&rect.top<bounds.bottom;
   }).map(r=>r.noticeId);
   if(ids.length)void api.observed([...new Set(ids)]).catch(()=>{});
  });
 }
 function node(row){
  const el=doc.createElement(row.kind==='touch'?'p':'article');
  if(row.kind==='touch'){el.className='touch-note';el.textContent=row.text;return el;}
  el.className='message '+row.kind;
  if(row.stickerId){
   el.className+=' sticker-only';el.setAttribute('aria-label',senders[row.kind]+'发来的表情包');
   const img=doc.createElement('img');img.className='message-sticker';img.width=112;img.height=112;img.loading='lazy';
   img.alt=faceName(row.stickerId);img.src=replyStickerUrl(row.stickerId).href;el.append(img);return el;
  }
  if(row.withSticker)el.className+=' with-sticker';
  const who=doc.createElement('div');who.className='who';who.textContent=senders[row.kind];el.append(who);
  if(row.text?.trim()){const body=doc.createElement('div');body.className='body';body.textContent=row.text;el.append(body);}
  const card=workReportCard(row.report,doc);if(card){card.dataset.key=row.key;el.append(card);}
  for(const asset of row.images){
   const img=doc.createElement('img');img.className='message-image';img.alt=asset.label||'大肥鱼发来的图片';el.append(img);
   api.image(asset.id).then(src=>{img.src=src;}).catch(()=>{img.alt='这张图片暂时无法读取';});
  }
  return el;
 }
 function marker(row,index){
  const button=doc.createElement('button');button.type='button';button.className=row.kind;
  const excerpt=row.stickerId?'表情包 · '+faceName(row.stickerId):(row.text||row.report?.title||'图片').replace(/\s+/g,' ').slice(0,42);
  const label=senders[row.kind]+' · '+excerpt;
  button.setAttribute('aria-label','第 '+(page*PAGE_SIZE+index+1)+' 条，'+label);
  button.setAttribute('aria-controls','chat-log');
  button.onpointerenter=button.onfocus=()=>{
   const bounds=rail.getBoundingClientRect(),rect=button.getBoundingClientRect();
   peek.textContent=label;peek.style.top=Math.max(13,Math.min(bounds.height-13,rect.top-bounds.top+rect.height/2))+'px';peek.hidden=false;
  };
  button.onpointerleave=button.onblur=()=>{peek.hidden=true;};
  button.onclick=()=>{
   const rect=range(index),bounds=log.getBoundingClientRect?.();
   if(rect&&bounds)log.scrollTop+=rect.top-bounds.top-4;
   // Several final bubbles can share the same clamped scroll position.
   markerScrollTop=log.scrollTop;
   pinned=null;mark(index);observe();
  };
  return button;
 }
 function paint(){
  const count=pages(),start=page*PAGE_SIZE;
  visible=items.slice(start,start+PAGE_SIZE);
  $('history-pager').hidden=count===1;$('history-prev').disabled=page===0;$('history-next').disabled=page===count-1;
  $('history-latest').hidden=page===count-1;
  if(select.children.length!==count){
   select.replaceChildren(...Array.from({length:count},(_,i)=>{
    const opt=doc.createElement('option');opt.value=String(i);opt.textContent=(i+1)+' / '+count;return opt;
   }));
  }
  select.value=String(page);select.title='第 '+(page+1)+' 页，共 '+count+' 页';
  $('chat-empty').hidden=!!items.length;rail.hidden=visible.length<2;
  const signature=JSON.stringify([page,visible]);
  if(layout===signature)return;
  layout=signature;selection=-1;markerScrollTop=null;peek.hidden=true;
  const expanded=new Set(Array.from(list.querySelectorAll?.('details.work-report[open]')??[],card=>card.dataset.key));
  list.replaceChildren(...visible.map(node));rail.replaceChildren(...visible.map(marker));
  for(const card of list.querySelectorAll?.('details.work-report')??[])if(expanded.has(card.dataset.key))card.open=true;
 }
 function showPage(next,alignEnd=false){
  page=Math.max(0,Math.min(pages()-1,next));
  paint();pinned=null;
  if(alignEnd)bottom();else log.scrollTop=0;
  mark(position());observe();
 }
 function rebuild(forceEnd=false){
  if(!current)return;
  const follow=forceEnd||(page===pages()-1&&following());
  const anchor=visible[position()]?.key;
  const oldTop=log.scrollTop,anchorTop=range(position())?.top;
  const turns=[...known.values()];
  if(pending&&!known.has(pending.id))turns.push(pending);
  items=bubbles(turns,current.notices??[]);
  const index=!follow&&anchor?items.findIndex(r=>r.key===anchor):-1;
  if(follow)page=pages()-1;else if(index>=0)page=Math.floor(index/PAGE_SIZE);else page=Math.min(page,pages()-1);
  paint();
  if(follow)bottom();
  else{
   pinned=null;
   const rect=index>=0&&range(index%PAGE_SIZE);
   if(rect&&anchorTop!=null)log.scrollTop+=rect.top-anchorTop;
   else log.scrollTop=oldTop;
  }
  mark(position());observe();
 }
 async function hydrate(){
  if(!current||known.size>=(current.turnCount??current.turns.length)||loading||!api.earlierTurns)return;
  const id=session,before=current.turns[0]?.id;
  if(!before)return;
  loading=true;$('history-retry').hidden=true;
  try{
   const older=await api.earlierTurns(id,before);
   if(id!==session)return;
   known=new Map([...older.map(t=>[t.id,t]),...known]);rebuild();
  }catch{if(id===session)$('history-retry').hidden=false;}
  finally{if(id===session)loading=false;}
 }
 $('history-retry').onclick=hydrate;
 $('history-prev').onclick=()=>showPage(page-1);
 $('history-next').onclick=()=>showPage(page+1);
 $('history-latest').onclick=()=>showPage(pages()-1,true);
 select.onchange=()=>showPage(Number(select.value));
 log.addEventListener('scroll',()=>{
  if(atBottom())pinned=log.scrollTop;else if(!following())pinned=null;
  if(markerScrollTop===null||Math.abs(log.scrollTop-markerScrollTop)>1){
   markerScrollTop=null;mark(position());
  }
  observe();
 });
 log.addEventListener('load',e=>{if(e.target.matches('.message-sticker,.message-image')&&page===pages()-1&&following())bottom();},true);
 doc.addEventListener('visibilitychange',observe);
 return {
  update(state){
   const fresh=session!==state.id;
   if(fresh){session=state.id;known.clear();pending=null;loading=false;lastTimeline='';$('history-retry').hidden=true;}
   current=state;
   unseen=new Set((state.notices??[]).filter(n=>!n.observedAt).map(n=>n.id));
   const signature=JSON.stringify([state.turns,(state.notices??[]).map(({observedAt,...n})=>n)]);
   if(signature!==lastTimeline){
    lastTimeline=signature;
    for(const turn of state.turns)known.set(turn.id,turn);
    if(pending&&known.has(pending.id))pending=null;
    rebuild(fresh);
    if($('history-retry').hidden)void hydrate();
   }else observe();
  },
  submitted(id,input,attachments){
   pending={id,at:new Date().toISOString(),input,images:attachments.map(a=>a.id),state:'generating'};
   rebuild(true);
  },
  discardDraft(id){if(pending?.id===id){pending=null;rebuild();}},
  unconfirmed(id,note){if(pending?.id===id){pending.state='failed';pending.deliveryNote=note;rebuild();}}
 };
}
