// Only receipt-backed references leave this view. The archive remains in the shared memory store.
const channelNames = {local:'本地',qq:'QQ 私聊',legacy:'渠道未记录'};
const zoneNames = {ordinary:'普通记忆',experience:'经历记忆',important:'重要事项'};
function date(value) {
  const time = new Date(value);
  return value && Number.isFinite(time.getTime()) ? time.toLocaleString('zh-CN',{hour12:false}) : '';
}

export function createArchiveView(openChat, home=window.fishHome) {
  const panel=document.querySelector('#archive-panel'), form=document.querySelector('#archive-form');
  const query=document.querySelector('#archive-query'), status=document.querySelector('#archive-status');
  const cards=document.querySelector('#archive-results'), submit=form.querySelector('button');
  let active, submitted;
  function report(state,text) { status.dataset.state=state; status.textContent=text; }
  function open() { panel.hidden=false; query.focus(); }
  function card(record,label,isEntry) {
    const ref={requestId:active.id,sourceId:record.id};
    const item=document.createElement('article'), title=document.createElement('strong');
    const body=document.createElement('p'), source=document.createElement('small'), actions=document.createElement('footer');
    const channels=isEntry?(record.sourceHistory??[]).map(s=>s.channel):[record.channel];
    const sources=[...new Set(channels.map(channel=>channelNames[channel]??'渠道未记录'))];
    const metadata=[date(record.at),isEntry&&zoneNames[record.zone],...sources].filter(Boolean).join(' · ');
    title.textContent=label; body.textContent=record.text; source.textContent=metadata;
    item.append(title,body,source,actions);
    if (home?.archiveSource && record.truncated) {
      const expand=document.createElement('button');
      expand.type='button'; expand.textContent='展开完整原话'; expand.setAttribute('aria-expanded','false');
      let fullText;
      expand.onclick=async()=>{
        const show=expand.getAttribute('aria-expanded')!=='true';
        expand.disabled=true;
        try {
          if(show && fullText===undefined)fullText=(await home.archiveSource(ref)).text;
          body.textContent=show?fullText:record.text;
          body.classList.toggle('full-source',show); body.scrollTop=0;
          expand.setAttribute('aria-expanded',String(show));
          expand.textContent=show?'收起原话':'展开完整原话';
        } catch { expand.textContent='重新读取原话'; }
        finally { expand.disabled=false; }
      };
      actions.append(expand);
    }
    if(home?.say) {
      const talk=document.createElement('button');
      talk.type='button'; talk.dataset.sourceId=record.id; talk.textContent='和她聊这条';
      talk.onclick=()=>openChat(ref,[label,metadata,record.text.slice(0,48)].filter(Boolean).join(' · '));
      actions.append(talk);
    }
    if(!actions.childNodes.length)actions.remove();
    cards.append(item);
  }
  function display(result) {
    cards.replaceChildren();
    if(result.state==='error') { report('error',result.error==='archive_cancelled'?'已停止翻查。':'旧档暂时读不到，可以重新翻找。'); return; }
    if(result.state==='not_found') { report('not_found','这次没有找到匹配的记录，可以换个线索。'); return; }
    report('found','找到了这些记录。');
    const seen=new Set();
    function original(source) {
      if(seen.has(source.id))return;
      seen.add(source.id);
      card(source,source.kind==='owner'?'你当时说':source.kind==='assistant'?'大肥鱼当时说':'当时的记录',false);
    }
    for(const entry of result.entries??[]) {
      card(entry,'当前记忆',true);
      for(const source of entry.sourceHistory??[])original(source);
    }
    for(const source of result.history??[])original(source);
    if(home?.archivePage && result.nextHistory) {
      const operation=active, more=document.createElement('button');
      more.type='button'; more.id='archive-more'; more.textContent='更多原始记录';
      more.onclick=async()=>{
        more.disabled=true;
        try {
          const page=await home.archivePage(operation.id);
          if(active!==operation||operation.state!=='found')return;
          more.remove();
          for(const source of page.history)original(source);
          if(page.nextHistory){more.textContent='更多原始记录';cards.append(more);}
        } catch { more.textContent='重新读取更多记录'; }
        finally { more.disabled=false; }
      };
      cards.append(more);
    }
  }
  function prepare(id,text) {
    active={id,query:text,state:'walking',result:null}; submitted=id;
    panel.hidden=false; query.value=text; query.readOnly=true; cards.replaceChildren(); submit.disabled=true;
    report('walking','她正去阁楼的档案箱。');
  }
  async function start(id,reportArrival) {
    const operation=active;
    if(operation?.id!==id || operation.state!=='walking')return;
    operation.state='pending'; report('pending','她到了阁楼，正在翻找这条线索。');
    let result;
    try {
      if(!(await reportArrival()).ok)throw Error('archive_arrival_unconfirmed');
      if(active!==operation || operation.state==='cancelled')return operation;
      const response=await fetch('/api/recall',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({request_id:id,query:operation.query})});
      result=await response.json();
      if(!['found','not_found','error'].includes(result?.state))throw Error('archive_unavailable');
    } catch { result={state:'error',error:'archive_unavailable'}; }
    if(active===operation && operation.state!=='cancelled') {
      operation.state=result.state; operation.result=result; display(result);
    }
    return operation;
  }
  function cancel(id) {
    if(active?.id!==id)return;
    active.state='cancelled'; active.result=null; cards.replaceChildren();
    report('cancelled','已停止翻查。');
    void fetch('/api/recall/cancel',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({request_id:id})}).catch(()=>{});
  }
  function summary(id) {
    if(active?.id!==id)return null;
    const r=active.result;
    return {state:active.state,entryCount:r?.entries?.length??0,historyCount:r?.history?.length??0,
      sourceIds:[...new Set([...(r?.entries??[]).flatMap(e=>(e.sourceHistory??[]).map(s=>s.id)),...(r?.history??[]).map(e=>e.id)])],error:r?.error};
  }
  function complete(id,outcome,error) {
    if(submitted!==id)return;
    submitted=null; submit.disabled=false; query.readOnly=false;
    if(outcome==='cancelled')report('cancelled','已停止翻查。');
    else if(outcome==='failed' && active?.state!=='error') {
      if(active?.id===id){active.state='error';active.result={state:'error',error};}
      report('error','她没有完成这次翻找，可以重新尝试。');
    } else if(outcome==='rejected')report('error',error==='busy'?'她正在完成手头的动作，请稍后再查。':'暂时无法开始翻查。');
  }
  document.querySelector('#archive').onclick=()=>{if(panel.hidden)open();else panel.hidden=true;};
  document.querySelector('#archive-close').onclick=()=>{panel.hidden=true;};
  form.onsubmit=async event=>{
    event.preventDefault();
    const text=query.value.trim(); if(!text||submitted)return;
    const id=crypto.randomUUID(); submitted=id; submit.disabled=true;
    try {
      const response=await fetch('/api/command',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({request_id:id,type:'recall',target:'attic.archive',query:text})});
      const result=await response.json();
      if(!response.ok||result.status==='rejected')complete(id,'rejected',result.error);
    } catch { complete(id,'rejected','offline'); }
  };
  return {open,prepare,start,cancel,summary,complete};
}
