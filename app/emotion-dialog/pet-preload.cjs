const {contextBridge,ipcRenderer}=require('electron');
const listen=(name,fn)=>{const handler=(_event,value)=>fn(value);ipcRenderer.on(name,handler);return ()=>ipcRenderer.removeListener(name,handler);};
contextBridge.exposeInMainWorld('companionPet',{
 stroke:gesture=>ipcRenderer.send('desktop:stroke',gesture),
 onCursor:fn=>listen('pet:cursor',fn),
 body:value=>ipcRenderer.send('pet:body',value),
 onCommand:fn=>listen('pet:command',fn),
 action:(name,value)=>ipcRenderer.invoke('pet:action',name,value),
 onSpeech:fn=>listen('pet:speech',fn),
 onKnock:fn=>listen('pet:knock',fn),
 onActivity:fn=>listen('pet:activity',fn)
});
