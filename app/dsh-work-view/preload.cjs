const {contextBridge,ipcRenderer} = require('electron');
contextBridge.exposeInMainWorld('fishWork',{
  select:open => ipcRenderer.invoke('fish-work:select',open),
  snapshot:id => ipcRenderer.invoke('fish-work:snapshot',id),
  plugins:() => ipcRenderer.invoke('fish-work:plugins','list'),
  changePlugin:(kind,id,op) => ipcRenderer.invoke('fish-work:plugins','change',kind,id,op),
  cordis:() => ipcRenderer.invoke('fish-work:plugins','cordis'),
  companion:(action,...args)=>ipcRenderer.invoke('fish-work:companion',action,...args),
  onAddressed:listener=>ipcRenderer.on('fish-work:addressed',(_event,message)=>listener(message)),
  onInputError:listener=>ipcRenderer.on('fish-work:input-error',(_event,message)=>listener(message))
});
