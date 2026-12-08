window.__ModuleLoader__.load({
  id:'dafeiyu-dsh-selection',
  factory:()=>({
    inject:['sessions','uiSession','conversation'],
    apply(ctx){
      const list=ctx.sessions.list,pending=new Map();
      const update=()=>{
        const id=list.getSnapshot().current;
        if(id)document.documentElement.dataset.fishDshSession=id;
        else delete document.documentElement.dataset.fishDshSession;
      };
      async function read(id,tab,text){
        const binding=ctx.uiSession.adapter.resolve(tab);
        const input=binding?.hooks.input?.getSnapshot();
        if(!input||binding.key!==tab||input.draft.trim()!==text)throw Error('draft_changed');
        // Inline references may require the owning plugin's serialization.
        // Keep those drafts intact instead of turning a reference into plain text.
        if(document.querySelector('[data-composer-input] [data-composer-chip]'))throw Error('inline_reference');
        const files=ctx.conversation.resolveDraftAttachments(input.attachmentIds);
        if(files.length!==input.attachmentIds.length)throw Error('draft_changed');
        if(files.length>4||files.reduce((n,a)=>n+a.file.size,0)>10000000)throw Error('attachment_limit');
        const card=document.querySelector('[data-composer-card]');
        const label=document.querySelector('header nav [class*=crumbCurrent]');
        const last=Array.from(document.querySelectorAll('[data-conversation-scroll] [data-tool][data-state]')).at(-1);
        const step=last&&[last.dataset.tool,last.dataset.state].every(s=>/^[a-z0-9_.:-]{1,75}$/i.test(s))?{tool:last.dataset.tool,state:last.dataset.state}:undefined;
        const screen={id:tab,title:(label?.textContent||'').trim().slice(0,80),running:!!card&&[...card.querySelectorAll('button[aria-label]')].some(b=>/停止|中止|stop|interrupt/i.test(b.getAttribute('aria-label'))),publicStep:step};
        pending.set(id,{tab,input,files});
        const attachments=await Promise.all(files.map(async a=>({kind:a.kind,name:a.file.name||'image',bytes:new Uint8Array(await a.file.arrayBuffer())})));
        return {screen,attachments};
      }
      function settle(id,admitted){
        const row=pending.get(id);pending.delete(id);
        if(!admitted||!row)return;
        const binding=ctx.uiSession.adapter.resolve(row.tab);
        if(!binding||binding.key!==row.tab)return;
        const current=binding.hooks.input.getSnapshot(),actions=binding.props.inputActions;
        if(current.draftRev===row.input.draftRev&&current.draft===row.input.draft)actions.setDraft('');
        for(const file of row.files)if(current.attachmentIds.includes(file.id)){
          actions.removeAttachment(file.id);ctx.conversation.releaseDraftAttachment(file.id);
        }
      }
      ctx.effect(()=>{
        update();window.fishComposer?.bind(read,settle);
        const unsubscribe=list.subscribe(update);
        return ()=>{unsubscribe();pending.clear();delete document.documentElement.dataset.fishDshSession;};
      });
    }
  })
});
