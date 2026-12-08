// Both rooms read the same local journal on demand. All source text is data.
const tracks = {
  energy: {name:'精力', horizon:'内圈 · 当下', radius:63, start:76},
  trust: {name:'信任', horizon:'中圈 · 中期', radius:78, start:46},
  affection: {name:'爱慕', horizon:'外圈 · 长期', radius:93, start:16},
};
const terms = {pressure:'压力', anticipation:'期待', grievance:'介意'};
const energyUse = {idle:'安静待着',seated:'坐着歇脚',walking:'走动',studying:'专注用脑',playing:'玩耍',working:'工作',sleeping:'睡觉'};
const channels = {local:'本地',qq:'QQ'};
const axisNames = {p:'愉悦',a:'唤醒',d:'掌控'};
const number = value => Number.isFinite(value) ? String(Math.round(value*100)) : '—';
const when = iso => {
  const date = new Date(iso);
  return iso && Number.isFinite(+date) ? date.toLocaleString('zh-CN',{year:'numeric',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false}) : '';
};
function node(tag, cls, text) {
  const el=document.createElement(tag);
  if(cls)el.className=cls;
  if(text!==undefined)el.textContent=text;
  return el;
}
// The open ends rotate from one circle to the next. All three surround
// the same centre even when the desktop drawer has little space.
const sweep=283;
function point({radius,start},level){
  const angle=(start+sweep*level)*Math.PI/180;
  return [100+radius*Math.cos(angle),100+radius*Math.sin(angle)];
}
export function orbitArt(){
  const arcs=Object.entries(tracks).map(([key,t])=>{
    const path='M '+point(t,0).join(' ')+' A '+t.radius+' '+t.radius+' 0 1 1 '+point(t,1).join(' ');
    return '<g class="orbit-'+key+'"><path class="orbit-guide" d="'+path+'"/><path class="orbit-ink" pathLength="100" d="'+path+'"/><circle class="orbit-point" r="3.1"/></g>';
  });
  return '<svg class="feeling-orbits" viewBox="0 0 200 200" role="img" aria-label="心绪尚未同步">'+arcs.join('')+'</svg>';
}
export function paintOrbits(wrapper, axes){
  const readings=[];
  for(const [key,t] of Object.entries(tracks)){
    const g=wrapper.querySelector('.orbit-'+key);
    const value=axes?.[key];
    readings.push(t.name+' '+number(value));
    g.classList.toggle('measured',Number.isFinite(value));
    if(!Number.isFinite(value))continue;
    const level=Math.max(0,Math.min(1,value));
    const [x,y]=point(t,level), dot=g.querySelector('.orbit-point');
    g.querySelector('.orbit-ink').setAttribute('stroke-dasharray',level*100+' 101');
    dot.setAttribute('cx',x);dot.setAttribute('cy',y);
  }
  wrapper.querySelector('.feeling-orbits').setAttribute('aria-label',readings.join('，'));
}

export function createFeelingJournal(read,onUpdate) {
  const dialog=node('dialog','feeling-journal');
  dialog.setAttribute('aria-label','大肥鱼的心绪手记');
  dialog.innerHTML='<header><h2>心绪手记</h2><button class="journal-close" type="button" aria-label="收起心绪手记">×</button></header>'+
   '<div class="journal-body"><p class="journal-status" role="status"></p><section class="journal-now"><div class="journal-sky">'+orbitArt()+
   '<div class="journal-pad"></div></div><div class="journal-relationships"></div></section><section><h3>挂心的事</h3><div class="journal-items"></div></section>'+
   '<section><h3 class="journal-heading">变化来由</h3><div class="journal-records"></div></section></div>';
  document.body.append(dialog);
  const find=sel=>dialog.querySelector(sel);
  const pad=find('.journal-pad'), relationships=find('.journal-relationships'), items=find('.journal-items'), records=find('.journal-records');
  let data,liveAffect,selection=null,drawerOpen=false,loading=false,timer;
  const close=find('.journal-close'); close.onclick=()=>dialog.close();
  const heading=find('.journal-heading');heading.tabIndex=-1;
  function select(value) {selection=value;render();heading.focus({preventScroll:true});heading.scrollIntoView({block:'nearest'});}
  function choose(key, text, value, handler) {
    const el=node('button','journal-chip',text);
    el.type='button';el.dataset.kind=key;el.setAttribute('aria-pressed',String(selection?.id===value?.id&&selection?.kind===value?.kind));
    el.onclick=handler;return el;
  }
  function render(){
    if(!data)return;
    paintOrbits(dialog,data.axes);
    updateAxes(liveAffect);
    relationships.replaceChildren();items.replaceChildren();records.replaceChildren();
    renderRecords();
  }
  function updateAxes(affect){
    if(!affect)return;
    liveAffect=affect;
    if(!dialog.open||!data)return;
    for(const [key,name] of Object.entries(axisNames)){
      let el=pad.querySelector('[data-axis="'+key+'"]');
      if(!el){
        el=node('div','journal-axis');el.dataset.axis=key;
        el.innerHTML='<div class="journal-bar"><i></i></div><span></span><b></b>';
        el.querySelector('span').textContent=name;pad.append(el);
      }
      const value=affect[key], signed=key!=='a', bar=el.querySelector('i');
      el.querySelector('b').textContent=Number.isFinite(value)?String(Math.round(value)):'—';
      bar.style.bottom=((signed?50:0)+(Math.min(0,value||0)/(signed?2:1)))+'%';
      bar.style.height=(Math.abs(value||0)/(signed?2:1))+'%';
    }
  }
  function renderRecords(){
    for(const [key,t] of Object.entries(tracks)){
      const el=choose(key,'',{kind:key},()=>select({kind:key}));
      el.append(node('span','journal-axis-name',t.name),node('small','',t.horizon),node('b','',number(data.axes?.[key])));
      relationships.append(el);
    }
    const entries=data.items??[];
    for(const entry of entries){
      const target={kind:entry.kind,id:entry.id,subject:entry.subject};
      const el=choose(entry.kind,terms[entry.kind]+' · '+entry.subject,target,()=>select(target));
      el.append(node('small','',entry.open?number(entry.level):'已放下'));items.append(el);
    }
    if(!entries.length)items.append(node('p','journal-empty','眼下没有记下挂心的事。'));
    const title=selection?.kind==='energy'?'精力与活动':selection?(selection.subject??tracks[selection.kind]?.name)+'的来由':'变化来由';
    heading.replaceChildren(document.createTextNode(title));
    if(selection){
      const all=node('button','journal-all','查看全部');all.type='button';all.onclick=()=>select(null);heading.append(all);
    }
    if(selection?.kind==='energy'){
      records.append(node('p','journal-empty','当前精力 '+number(data.axes.energy)+' / 100 · '+energyUse[data.energyUse]));
      return;
    }
    let count=0;
    for(const event of data.history??[]){
      const changes=event.changes.filter(c=>!selection||(c.kind===selection.kind&&(!selection.id||selection.id===c.id)));
      if(!changes.length)continue;count++;
      const entry=node('article','journal-event');
      const time=node('time','',when(event.at));time.dateTime=event.at;
      entry.append(time);
      if(event.source?.channel)entry.append(node('small','journal-channel',channels[event.source.channel]??event.source.channel));
      for(const change of changes){
        const label=tracks[change.kind]?.name??terms[change.kind];
        entry.append(node('b','',label+(change.subject?' · '+change.subject:'')+'　'+number(change.before)+' → '+number(change.after)));
        if(change.reason)entry.append(node('p','',change.reason));
      }
      if(event.source?.excerpt)entry.append(node('blockquote','',event.source.excerpt));
      records.append(entry);
    }
    if(!count)records.append(node('p','journal-empty',data.baseline?.inherited?'原有数值已保留，这一项还没有带来源的变化。':'还没有带来源的变化。'));
  }
  const visible=()=>!document.hidden&&(drawerOpen||dialog.open);
  async function refresh(){
    clearTimeout(timer);
    if(!visible()||loading)return;
    loading=true;
    try{
      const next=await read(data?.stamp);
      if(!visible())return;
      if(next){
        data=next;liveAffect=next.affect;onUpdate?.(data);
        if(selection?.id&&!data.items.some(item=>item.id===selection.id)&&!data.history.some(e=>e.changes.some(c=>c.id===selection.id)))selection=null;
      }
      if(dialog.open&&data&&(next||find('.journal-status').textContent)){
        find('.journal-now').hidden=false;find('.journal-status').textContent='';render();
      }
    }catch{if(dialog.open)find('.journal-status').textContent='暂时没有读到最新记录。';}
    finally{
      loading=false;if(visible())timer=setTimeout(refresh,1500);
    }
  }
  function open(){
    selection=null;
    for(const box of [pad,relationships,items,records])box.replaceChildren();
    find('.journal-now').hidden=true;find('.journal-status').textContent='正在翻开心绪手记…';
    if(!dialog.open)dialog.showModal();
    void refresh();
  }
  dialog.addEventListener('close',refresh);
  document.addEventListener('visibilitychange',refresh);
  return {open,updateAxes,watchDrawer(shown){drawerOpen=shown;void refresh();}};
}
