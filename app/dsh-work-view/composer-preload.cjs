const {contextBridge,ipcRenderer} = require('electron');

// Capture only a deliberate submission. DSH's draft registry owns the original
// file objects and the editor for each tab, even when another tab is visible.
if (process.isMainFrame && location.protocol === 'http:' && ['localhost','127.0.0.1','[::1]'].includes(location.hostname)) {
  const name='大肥鱼';
  const summons=new RegExp('(?:^|[，,。！？!?…；;\\n])\\s*(?:[喂嗨嘿诶哎唉]\\s*)?@?'+name+'(?=[，,。！!?？…～~、\\s]|$|在吗|在不在|来一下|陪我|帮我|你|本人|听我|能不能)','u');
  let adapter;
  const inFlight=new Set();
  contextBridge.exposeInMainWorld('fishComposer',{
    bind(read,settle){adapter={read,settle};}
  });
  async function submit(event) {
    if (!event.isTrusted || event.defaultPrevented || event.isComposing || !(event.target instanceof Element)) return;
    const card=event.target.closest('[data-composer-card]');
    const editor=card?.querySelector('[data-composer-input]');
    if (!editor) return;
    if(event.type==='keydown'){
      if(event.key!=='Enter'||event.shiftKey||event.altKey||event.ctrlKey||event.metaKey||event.keyCode===229||!editor.contains(event.target))return;
    }else if(!/发送|排队|加入队列|send|queue/i.test(event.target.closest('button')?.getAttribute('aria-label')||''))return;
    const text=editor.innerText.trim(),sid=document.documentElement.dataset.fishDshSession;
    if(!text||!summons.test(text))return;
    event.preventDefault();event.stopImmediatePropagation();
    if(text.length>4000||!sid||!adapter){
      await ipcRenderer.invoke('fish-work:composer-error',text.length>4000?'text_limit':'draft_changed');return;
    }
    if(inFlight.has(sid))return;
    inFlight.add(sid);
    const bridge=adapter,id=crypto.randomUUID();
    let admitted=false;
    try {
      const draft=await bridge.read(id,sid,text);
      admitted=await ipcRenderer.invoke('fish-work:composer',id,text,draft);
      if(!admitted)await ipcRenderer.invoke('fish-work:composer-error','draft_changed');
    }catch(error){
      await ipcRenderer.invoke('fish-work:composer-error',String(error.message));
    }finally{
      try{await bridge.settle(id,admitted);}finally{inFlight.delete(sid);}
    }
  }
  window.addEventListener('keydown',submit,true);
  window.addEventListener('click',submit,true);
}
