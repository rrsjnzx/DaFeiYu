const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('fishHome',{
  state:()=>ipcRenderer.invoke('home:state'),
  openSpire:()=>ipcRenderer.invoke('home:game-open'),
  setGameMode:mode=>ipcRenderer.invoke('home:game-mode',mode),
  emotionalHistory:stamp=>ipcRenderer.invoke('home:emotional-history',stamp),
  say:(id,text,archiveRef,images)=>ipcRenderer.invoke('home:say',id,text,archiveRef,images),
  earlier:(session,before)=>ipcRenderer.invoke('home:earlier',session,before),
  draft:(session,draft)=>ipcRenderer.invoke('home:draft',session,draft),
  importImage:()=>ipcRenderer.invoke('home:import-image'),
  archiveSource:ref=>ipcRenderer.invoke('home:archive-source',ref),
  archivePage:requestId=>ipcRenderer.invoke('home:archive-page',requestId),
  cancel:()=>ipcRenderer.invoke('home:cancel'),
  observe:ids=>ipcRenderer.invoke('home:observe',ids),
  restore:()=>ipcRenderer.invoke('home:restore'),
  save:pose=>ipcRenderer.invoke('home:save',pose),
  portrait:(id,variant)=>ipcRenderer.invoke('home:portrait',id,variant),
  picture:(turnId,id)=>ipcRenderer.invoke('home:picture',turnId,id),
  read:target=>ipcRenderer.invoke('home:read',target),
  readOnSofa:()=>ipcRenderer.invoke('home:sofa-read'),
  onVisibility:callback=>{
    const listener=(_event,visible)=>callback(visible);
    ipcRenderer.on('home:visible',listener);
    return ()=>ipcRenderer.removeListener('home:visible',listener);
  },
  onChange:callback=>{
    const listener=(_event,state)=>callback(state);
    ipcRenderer.on('home:change',listener);
    return ()=>ipcRenderer.removeListener('home:change',listener);
  }
});
