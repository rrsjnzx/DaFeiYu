import {paintPaper} from '../../life-room-fixed-v3.2/desk-paper.mjs';
import {roomPose,presentFurniture,furnishings,isInterior,readingBook} from '../../build/character/room.js';
import {faceFor} from '../emotion-dialog/emotion-map.mjs';
import {usageText} from '../emotion-dialog/usage-view.mjs';
import {groundShadow,houseLayers,onFurniture} from './house.mjs';
import {createOccupant} from './occupant.mjs';
const $=id=>document.getElementById(id), api=window.fishRoom,canvas=$('scene'),ctx=canvas.getContext('2d');
const names={home:'客厅',sofa:'鲸鱼沙发',fridge:'冰箱',computer:'B 站电脑',bed:'卧室',studio:'画架',library:'书房',office:'DSH 办公室',market:'模拟股票室'};
const decor={lamp:'鲸鱼落地灯',rug:'鲸鱼地毯',tea:'茶几',artdesk:'画桌',dining:'餐桌',plant:'盆栽',shelf:'卧室书柜'};
const label=id=>names[id]??decor[id]??'';
const acts={walking:'走在路上',idle:'在屋里歇着',sitting:'坐在鲸鱼沙发上',resting:'在床边休息',sleeping:'睡着了',painting:'坐在画架前',reading:'在书房翻书',market:'在看模拟账户','at-desk':'在办公室','finished-reading':'翻到手记的末页','finished-painting':'在画桌收了笔',checking:'在冰箱前',computer:'在电脑前'};
const backgrounds=['shell','library','office','market'],props=Object.keys(furnishings);
const images=Object.fromEntries([...backgrounds,...props,'character','side','poses'].map(n=>{
 const img=new Image();img.src='art/'+n+'.webp';return [n,img];
}));
let state,pose,scale=1,ox=0,oy=0,hits=[],arrange=false,picked=null,messageUntil=0,openingTarget=null,detail=null,pendingRead=0,refreshing=false,live=true,seen='';
const doorSpots={library:[391,270],office:[483,268],market:[561,297]};
const interiorSpots={library:[[127,375,150,165],[631,365,250,128],[424,276,254,232]],
 office:[[416,250,162,142],[425,406,286,159]],market:[[430,244,340,153],[411,357,365,92]]};
for(const [key,label] of Object.entries(names))$('where').add(new Option(label,key));
function toast(text){$('status').textContent=text;messageUntil=Date.now()+2800;}
function markHit(id,x,y,w,h,sprite){hits.push({id,x:x-w/2,y:y-h,w,h,sprite});}
function draw(name,x,y,w,h){
 const im=images[name];if(im?.complete&&im.naturalWidth)ctx.drawImage(im,x-w/2,y-h,w,h);
}
const drawOccupant=createOccupant(ctx,images,markHit);
function actor(p){drawOccupant(p,state.room);}
function drawFrame(){
 if(!live)return;
 if(state){
  const b=canvas.getBoundingClientRect(),ratio=Math.min(devicePixelRatio||1,2),w=Math.round(b.width*ratio),h=Math.round(b.height*ratio);
  if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h;}
  pose=roomPose(state.room,Date.now());const inside=isInterior(pose.floor);
  scale=(inside?Math.max:Math.min)(w/830,h/554);ox=(w-830*scale)/2;oy=(h-554*scale)/2;
  ctx.setTransform(1,0,0,1,0,0);ctx.fillStyle='#182d3e';ctx.fillRect(0,0,w,h);
  ctx.setTransform(scale,0,0,scale,ox,oy);ctx.imageSmoothingEnabled=false;
  hits=[];draw(inside?pose.floor:'shell',415,554,830,554);
  if(!inside){
   for(const [id,[x,y]] of Object.entries(doorSpots))markHit(id,x,y+44,48,83);
   const stack=[],layout=state.room.layout,structure=houseLayers(images.shell);
   for(const id of props){
     const f=furnishings[id],p=presentFurniture(layout,id),level=p.floor==='upper'?0:600;
     if(id!=='rug')stack.push({z:level+1,draw:()=>groundShadow(ctx,images[id],p,f)});
     stack.push({z:level+(id==='rug'?0:p.y),draw:()=>{
       draw(id,p.x,p.y,f.w,f.h);
       markHit(id,p.x,p.y,f.w,f.h,images[id]);
       if(id==='studio')paintPaper(ctx,p.x-f.w*.19,p.y-f.h*.62,f.w*.29,f.h*.15,state.room.sketch);
     }});
   }
   const occupied={sitting:'sofa',sleeping:'bed',resting:'bed',computer:'computer'}[pose.activity];
   const actorDepth=occupied?presentFurniture(layout,occupied).y+.1:pose.y;
   stack.push({z:(pose.floor==='upper'?0:600)+actorDepth,draw:()=>actor(pose)});
   if(structure){
     for(const [layer,z] of [[structure.balcony,550],[structure.stairs,1046],[structure.pillar,1069]]){
       stack.push({z,draw:()=>ctx.drawImage(layer,0,0,830,554)});
     }
   }
   stack.sort((a,b)=>a.z-b.z).forEach(s=>s.draw());
   if(arrange&&picked){const f=furnishings[picked],p=presentFurniture(state.room.layout,picked);ctx.strokeStyle='#fff0a9';ctx.lineWidth=2;ctx.setLineDash([3,3]);ctx.strokeRect(p.x-f.w/2-3,p.y-f.h-2,f.w+6,f.h+4);ctx.setLineDash([]);}
  }else{
   for(const spot of interiorSpots[pose.floor])markHit(pose.floor,...spot);
   actor(pose);
  }
  $('location').textContent=inside?names[pose.floor]:'潮窗小屋';
  $('back').hidden=!inside;$('arrange').hidden=inside;$('time').textContent=new Date().toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit'});
  if(Date.now()>messageUntil)$('status').textContent='大肥鱼'+(acts[pose.activity]??'在屋里');
  $('use').hidden=pose.moving||state.room.target==='home';$('use').textContent='查看'+(names[state.room.target]??'');
  if(openingTarget&&!pose.moving&&state.room.target===openingTarget){openingTarget=null;openPanel();}
 }
 requestAnimationFrame(drawFrame);
}
function pointAt(e){
 const rect=canvas.getBoundingClientRect();return {x:((e.clientX-rect.left)*canvas.width/rect.width-ox)/scale,y:((e.clientY-rect.top)*canvas.height/rect.height-oy)/scale};
}
function hit(p){return hits.findLast(h=>{const u=(p.x-h.x)/h.w,v=(p.y-h.y)/h.h;
 return u>=0&&v>=0&&u<1&&v<1&&(!h.sprite||onFurniture(h.sprite,u,v));})?.id;}
function renderChat(){
 const list=$('lines');const items=state.notes.flatMap(n=>[{owner:true,text:n.input},{text:n.reply??(n.state==='generating'?'…':'')}]).concat(state.notices.map(n=>({text:n.reply})));
 const sig=JSON.stringify(items);if(sig!==seen){seen=sig;list.replaceChildren();for(const it of items.filter(x=>x.text).slice(-8)){
 const p=document.createElement('p');if(it.owner)p.className='owner';p.textContent=it.text;list.append(p);}list.scrollTop=list.scrollHeight;}
 $('mood').textContent=faceFor(state.feeling)?.label??state.feeling.emotion;
 $('send').hidden=state.busy;$('stop').hidden=!state.busy;
}
function update(s){if(!s||state&&s.now<state.now)return;state=s;renderChat();if(detail&&!$('panel').hidden){
 if(detail!==state.room.target)closePanel();
 else if(['studio','library','bed','office'].includes(detail))refreshLocalPanel();
}}
function closePanel(){detail=null;pendingRead++;$('panel').hidden=true;}
function showChat(show){$('dialog').hidden=!show;$('talk').setAttribute('aria-expanded',String(show));if(show){closePanel();$('input').focus();}}
function accountLabel(s){
 if(s?.state==='online')return '已连接 · '+(s.displayName||s.accountId||'角色账号');
 return ({login_required:'等待本人登录',account_mismatch:'登录账号与角色账号不符',unavailable:'连接暂不可用'})[s?.state]??'还未核对账号';
}
function panelText(){
 const r=state.room;
 if(detail==='library')return r.pages?readingBook(r).pages[r.pages-1]:'她刚翻开《'+readingBook(r).title+'》。';
 if(detail==='studio')return r.sketch?'《'+r.sketch.title+'》 · '+r.sketch.strokes.length+' 笔'+(r.sketch.finished?'，已收笔。':'。'):'这张纸上还没有新笔迹。';
 if(detail==='bed')return r.sleepUntil?'预计 '+new Date(r.sleepUntil).toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit'})+' 醒来。':'她在床边歇着。';
 if(detail==='fridge')return state.usage?usageText(state.usage):'还没有额度回执。';
 if(detail==='office')return state.jobs.map(j=>j.title+' · '+(j.phase??j.state)).join('\n')||'目前没有工作记录。';
 if(detail==='computer'){const s=state.accounts.bilibili;return (s?.checkedAt?'上次核对 '+new Date(s.checkedAt).toLocaleString('zh-CN')+' · ':'')+accountLabel(s);}
 if(detail==='market')return '可读取同花顺模拟账户的最新资金和持仓。';
 return '她坐在鲸鱼沙发上。';
}
function refreshLocalPanel(){
 $('panel-text').textContent=panelText();const painting=$('painting');painting.hidden=detail!=='studio';
 if(!painting.hidden)paintPaper(painting.getContext('2d'),0,0,28,14,state.room.sketch);
}
function openPanel(){if(!state||pose?.moving)return;showChat(false);detail=state.room.target;$('panel-title').textContent=names[detail];refreshLocalPanel();$('panel').hidden=false;
 const actions={library:'请她查资料',office:'和她谈工作',market:'和她看行情',computer:'和她逛 B 站'};
 $('ask').hidden=!actions[detail];$('ask').textContent=actions[detail]??'';
 $('refresh').hidden=!['fridge','office','computer','market'].includes(detail);$('refresh').textContent=detail==='market'?'查看模拟账户':'刷新';}
async function go(t){
 closePanel();openingTarget=t==='home'?null:t;try{update(await api.go(t));}catch{openingTarget=null;toast('这个位置暂时走不到。');}
}
canvas.addEventListener('pointermove',e=>{const p=pointAt(e),id=hit(p),hint=$('hover');hint.hidden=!id;if(!id)return;hint.textContent=id==='talk'?'大肥鱼':label(id);const b=$('stage').getBoundingClientRect();hint.style.left=e.clientX-b.left+'px';hint.style.top=e.clientY-b.top+'px';});
canvas.addEventListener('pointerleave',()=>$('hover').hidden=true);
canvas.addEventListener('click',async e=>{
 if(!state)return;const p=pointAt(e),id=hit(p);
 if(arrange){
   if(!picked){if(props.includes(id)){picked=id;toast('再点同层地板，摆放'+label(id));}return;}
   try{update(await api.place(picked,{...p,floor:furnishings[picked].at.floor}));picked=null;toast('家具已挪好');}catch{toast('这里需要留出走路的位置');}return;
 }
 if(id==='talk'){showChat(true);return;}if(id&&decor[id]){toast(label(id));return;}if(id){$('where').value=id;await go(id);return;}
 closePanel();openingTarget=null;try{update(await api.walk({...p,floor:pose.floor}));}catch{toast('这里没有可以落脚的地面');}
});
$('back').onclick=()=>{$('where').value='home';go('home');};
$('ask').onclick=()=>{showChat(true);$('input').focus();};
$('go').onclick=()=>go($('where').value);$('use').onclick=openPanel;$('dismiss').onclick=closePanel;
$('talk').onclick=()=>showChat($('dialog').hidden);$('hide-chat').onclick=()=>showChat(false);
$('arrange').onclick=()=>{arrange=!arrange;picked=null;closePanel();$('arrange').setAttribute('aria-pressed',String(arrange));toast(arrange?'点一件家具，再点放置的位置':'家具已摆好');};
$('refresh').onclick=async()=>{const id=++pendingRead,t=detail;$('panel-text').textContent='读取中…';
 try{const r=await api.read(t);if(id!==pendingRead)return;
 $('panel-text').textContent=r.kind==='usage'?(r.value?usageText(r.value):'暂时没有余额数据'):
 r.kind==='work'?(r.value.map(j=>j.title+' · '+(j.phase??j.state)).join('\n')||'目前没有工作记录。'):
 r.kind==='account'?accountLabel(r.value):
 ['可用资金 '+(r.value.available??'暂缺')+' 元',
  '持仓 '+(r.value.positions??[]).map(p=>(p.name??p.stock)+' '+p.quantity+' 股').join('、'),
  '当日委托 '+(r.value.orders?.length??0)+' 笔',...(r.value.orders??[]).slice(0,5).map(o=>o.stock+' '+o.side+' '+o.quantity+' 股 · '+o.status)].join('\n');
 }catch{if(id===pendingRead)$('panel-text').textContent='这次没有取得最新数据，可以稍后再试。';}};
$('say').onsubmit=async e=>{e.preventDefault();const text=$('input').value.trim();if(!text||state.busy)return;$('input').value='';
 try{update(await api.say(crypto.randomUUID(),text));}catch{toast('消息尚未送达');$('input').value=text;}};
$('stop').onclick=()=>api.stop();document.addEventListener('keydown',e=>{if(e.key==='Escape'){showChat(false);closePanel();arrange=false;picked=null;$('arrange').setAttribute('aria-pressed','false');}});
async function poll(){if(refreshing)return;refreshing=true;try{update(await api.state());if(!document.hidden&&!$('dialog').hidden){const ids=state.notices.filter(n=>!n.observedAt).map(n=>n.id);if(ids.length)void api.observed(ids);}}
 catch{toast('正在连接本地小屋…');}finally{refreshing=false;}}
const timer=setInterval(poll,800);addEventListener('pagehide',()=>{live=false;clearInterval(timer);});await poll();drawFrame();

