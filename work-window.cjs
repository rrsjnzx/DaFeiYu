const {BrowserWindow}=require('electron');
const fs=require('node:fs/promises');
const path=require('node:path');
const {attach}=require('./app/dsh-work-view/host.cjs');
let window,opening;

exports.open=async profile=>{
  if(opening)return opening;
  if(window&&!window.isDestroyed()){window.show();window.focus();return;}
  opening=(async()=>{
    const {binding}=await import('./dsh.mjs');
    const selected=await binding(profile);
    if(!selected)throw Error('先到连接设置选择 DSH。');
    const host=process.env.DAFEIYU_DSH_DESKTOP_HOST;
    if(!host||!path.isAbsolute(host))throw Error('要打开 DSH 工作窗口，请将 DAFEIYU_DSH_DESKTOP_HOST 指向已有桌面宿主的源码目录。');
    const {Service}=require(path.join(host,'service.cjs'));
    const work=path.join(profile,'private/dsh-work'),workspace=path.join(work,'workspace');
    const manager=path.resolve(profile,'../components/dsh-0.1.5-rc.1/harness/package-manager');
    const env={...process.env,DAFEIYU_NODE_EXE:process.env.DAFEIYU_NODE_EXE};
    env.PATH=manager+path.delimiter+(env.PATH||'');
    const config={dshRoot:selected.harness,dataDir:selected.pluginHome,workspace,nodePath:process.env.DAFEIYU_NODE_EXE,env,
      fishHost:path.join(__dirname,'app/dsh-work-view/live-host.cjs'),fishWorkDir:work,
      skipCordisPatch:!selected.source.startsWith(path.resolve(profile,'../components')+path.sep)};
    await fs.mkdir(workspace,{recursive:true});
    const service=new Service(config,host,path.join(work,'desktop-logs'));
    const win=new BrowserWindow({title:'大肥鱼 · DSH',width:1130,height:780,show:false,autoHideMenuBar:true,
      webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false,partition:'persist:installed-dsh'}});
    window=win;
    let origin;
    const contents=win.webContents;
    contents.session.setPermissionRequestHandler((_wc,_permission,callback)=>callback(false));
    contents.setWindowOpenHandler(()=>({action:'deny'}));
    for(const event of ['will-navigate','will-redirect'])contents.on(event,(e,url)=>{
      try{if(new URL(url).origin===origin)return;}catch{}
      e.preventDefault();
    });
    win.once('closed',()=>{window=null;void service.stop();});
    try{
      attach(win,work,config);
      const url=await service.start();
      if(win.isDestroyed())return;
      origin=new URL(url).origin;
      await win.loadURL(url);win.show();
    }catch(error){if(!win.isDestroyed())win.destroy();await service.stop();throw error;}
  })().finally(()=>{opening=null;});
  return opening;
};
