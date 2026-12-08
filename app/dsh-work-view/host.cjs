const path = require('node:path');
const {pathToFileURL} = require('node:url');
const {View, WebContentsView, ipcMain, dialog} = require('electron');
const {createLedger} = require('./ledger.cjs');
const {createPluginManager} = require('./plugin-manager.cjs');
const {prepareCordisEntry} = require('./cordis-entry.cjs');
const fs = require('node:fs');

// Keep the original DSH renderer alive underneath the local mode selector.
function attach(window, folder = path.resolve(__dirname,'../../private/dsh-work'), desktopConfig) {
  const body = window.contentView;
  const container = new View();
  const panel = new WebContentsView({webPreferences:{
    preload:path.join(__dirname,'preload.cjs'), contextIsolation:true, sandbox:true, nodeIntegration:false,
    partition:'fish-work-view'
  }});
  window.setContentView(container);
  container.addChildView(body);
  container.addChildView(panel);
  const page = path.join(__dirname,'index.html');
  const url = pathToFileURL(page).href;
  const read = createLedger(folder);
  let mode = 'dsh', summonOpen=false, manager, cordisCompatibility;
  function config() {
    if (!desktopConfig) {
      const packaged = path.join(path.dirname(process.execPath),'desktop.config.json');
      const configFile = process.env.DSH_DESKTOP_CONFIG || packaged;
      desktopConfig = JSON.parse(fs.readFileSync(configFile,'utf8').replace(/^\uFEFF/,''));
    }
    return desktopConfig;
  }
  // The desktop attaches its selector before starting the bundled DSH web client.
  try { if(!config().skipCordisPatch)prepareCordisEntry(config().dshRoot); } catch (error) { cordisCompatibility = error.message; }
  function plugins() { return manager ??= createPluginManager(config()); }
  function layout() {
    const [width,height] = window.getContentSize();
    const bar = Math.min(48+(summonOpen?Math.min(235,Math.floor(height*.38)):0),height);
    body.setBounds({x:0,y:bar,width,height:height-bar});
    body.setVisible(mode === 'dsh');
    panel.setBounds({x:0,y:0,width,height:mode === 'dsh' ? bar : height});
  }
  const native = panel.webContents;
  const trusted = event => event.sender === native && event.senderFrame === native.mainFrame && event.senderFrame.url === url;
  const unmountSummon=require('./summon.cjs').mountSummon(window,native,folder,trusted,on=>{
    summonOpen=on;layout();return on;
  });
  const select = 'fish-work:select', snapshot = 'fish-work:snapshot';
  ipcMain.handle(select,(event,value) => {
    const next = typeof value === 'boolean' ? (value ? 'fish' : 'dsh') : value;
    if (!trusted(event) || !['dsh','fish','plugins'].includes(next)) throw Error('Invalid view request');
    mode = next;
    layout();
    if (mode === 'dsh') window.webContents.focus();
    return typeof value === 'boolean' ? mode==='fish' : mode;
  });
  ipcMain.handle(snapshot,(event,id) => {
    if (!trusted(event) || mode !== 'fish' || !(id == null || typeof id === 'string' && id.length <= 100)) throw Error('Invalid view request');
    return read(id);
  });
  ipcMain.handle('fish-work:plugins',async (event,action,kind,id,op) => {
    if (!trusted(event) || mode !== 'plugins') throw Error('Invalid plugin request');
    if (action === 'list') return plugins().list();
    if (action === 'cordis') {
      const endpoint = new URL(window.webContents.getURL());
      if (!['http:','https:'].includes(endpoint.protocol) || !['localhost','127.0.0.1','[::1]'].includes(endpoint.hostname)) throw Error('等待 DSH 工作页就绪');
      const ok = await window.webContents.executeJavaScript("(() => { if (document.querySelector('[data-cordis-panel]')) return true; const button=document.querySelector('button[data-cordis-badge]'); if (button) {button.click(); return true;} return !document.dispatchEvent(new Event('fish:open-cordis', {cancelable:true})); })()");
      if (!ok) throw Error(cordisCompatibility || '当前 DSH 页面尚未加载会话插件面板');
      return true;
    }
    if (action !== 'change' || typeof id !== 'string' || id.length > 220 || !['preset','package'].includes(kind)) throw Error('Invalid plugin request');
    if (op === 'remove') {
      const {response} = await dialog.showMessageBox(window,{type:'question',message:'卸载 '+id+'？',
        detail:kind === 'preset' ? '从可选会话预设中移除此项。' : 'DSH 将从桌面配置中移除此包。',
        buttons:['取消','卸载'],defaultId:0,cancelId:0,noLink:true});
      if (response !== 1 || mode !== 'plugins') return false;
    }
    await plugins().change(kind,id,op);
    return true;
  });
  native.setWindowOpenHandler(() => ({action:'deny'}));
  native.on('will-navigate',event => event.preventDefault());
  native.session.setPermissionRequestHandler((_web,_permission,done) => done(false));
  window.on('resize',layout);
  window.once('closed',() => {
    unmountSummon();
    ipcMain.removeHandler(select);
    ipcMain.removeHandler(snapshot);
    ipcMain.removeHandler('fish-work:plugins');
    if (!native.isDestroyed()) native.close();
  });
  layout();
  void native.loadFile(page).catch(error => console.error('大肥鱼工作视图加载失败',error.message));
  return panel;
}
module.exports = {attach};
