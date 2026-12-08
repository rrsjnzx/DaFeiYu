// Show the official identity provider. The simulated exchange belongs to the paper adapter.
// No plugin host, model access, remote debugging or arbitrary renderer IPC.
const { app, BrowserWindow, session, safeStorage, net } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(process.env.DAFEIYU_HOME||path.resolve(__dirname, '../..'));
const privateRoot = path.join(root, 'private');
fs.mkdirSync(privateRoot, { recursive: true });
app.setPath('userData', path.join(privateRoot, 'electron'));
const {identify}=require('../emotion-dialog/windows-identity.cjs');
identify(app);
if (!app.requestSingleInstanceLock()) { app.quit(); return; }
fs.mkdirSync(path.join(privateRoot,'connections'),{recursive:true});
const seen=require('./login-qr.cjs').recordLoginProcess(path.join(privateRoot,'connections','tonghuashun-login.json'));
let window, timer, showLogin;
let running = false;
app.on('second-instance',()=>showLogin?.());
const write = (name, value) => fs.writeFileSync(path.join(privateRoot, name), JSON.stringify(value, null, 2));
const official = value => {
  try { const u = new URL(value); return u.protocol === 'https:' && (u.hostname === '10jqka.com.cn' || u.hostname.endsWith('.10jqka.com.cn')); }
  catch { return false; }
};

app.whenReady().then(async () => {
  const accountSession = session.fromPartition('persist:ths-paper');
  const ths=require('./ths-session.cjs'),cookieFile=ths.cookieFile(root);
  if (!safeStorage.isEncryptionAvailable()) throw Error('credential_encryption_unavailable');
  if(fs.existsSync(cookieFile))await ths.restoreCookies(root,accountSession,safeStorage);
  let verified=false;
  const saveCookies=async()=>{
    const cookies=(await accountSession.cookies.get({})).filter(c=>ths.allowed(c.domain.replace(/^\./,'')));
    const temp=cookieFile+'.'+process.pid+'.tmp';
    try{
      fs.writeFileSync(temp,safeStorage.encryptString(JSON.stringify(cookies)),{mode:0o600});
      fs.renameSync(temp,cookieFile);
    }finally{fs.rmSync(temp,{force:true});}
  };
  ths.upgradeOfficialRequests(accountSession);
  accountSession.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
  accountSession.setPermissionCheckHandler(() => false);
  window = new BrowserWindow({ width: 1120, height: 800, title: '大肥鱼 · 同花顺账号登录', show: false, autoHideMenuBar: true,
    webPreferences: { session: accountSession, nodeIntegration: false, contextIsolation: true, sandbox: true, webSecurity: true } });
  let loginState='waiting_login';
  window.once('show',seen);
  showLogin=require('./login-qr.cjs')(window,'https://upass.10jqka.com.cn',()=>loginState);
  window.webContents.on('did-fail-load', (_event, code, _description, _url, mainFrame) => {
    if (!mainFrame || code === -3 || window.isDestroyed()) return;
    write('ths-connection-status.json', { state: 'page_load_failed', code, at: new Date().toISOString() });
    const html = '<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'"><title>同花顺登录页面加载失败</title><body style="font:18px sans-serif;background:#f3f7ff;color:#253653;padding:56px"><h2>同花顺登录页面暂时没有加载出来</h2><p>请检查网络后点击下方链接重试。账号资料仍保留。</p><a href="https://upass.10jqka.com.cn/login?redir=https%3A%2F%2Ft.10jqka.com.cn%2Fnewcircle%2Fuser%2FuserPersonal%2F">重新打开官方登录页面</a></body>';
    void window.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html)).then(showLogin).catch(()=>{});
  });
  window.webContents.on('will-navigate', (event, url) => {
    if (!official(url)) {
      event.preventDefault();
      const upgraded=url.replace(/^http:\/\//,'https://');
      if (official(upgraded)) window.loadURL(upgraded);
    }
  });
  window.webContents.setWindowOpenHandler(({ url }) => {
    const target = url.replace(/^http:\/\//, 'https://');
    if (official(target)) window.loadURL(target);
    return { action: 'deny' };
  });
  window.on('closed', () => { clearInterval(timer); app.quit(); });
  const signIn='https://upass.10jqka.com.cn/login?redir=https%3A%2F%2Ft.10jqka.com.cn%2Fnewcircle%2Fuser%2FuserPersonal%2F';
  const profileOrigin='https://t.10jqka.com.cn';
  const verify=async()=>{
    if(running||window.isDestroyed())return;
    running=true;
    try{
      const accountId=await require('../agent/ths-identity.cjs')(accountSession,net.request);
      require('./ths-binding.cjs').confirm(root,accountId);
      await saveCookies();
      verified=true;
      clearInterval(timer);
      const status={platform:'tonghuashun',state:'online',authenticated:true,accountId,checkedAt:new Date().toISOString()};
      write('connections/tonghuashun-status.json',status);
      write('ths-connection-status.json',{state:'online',at:status.checkedAt});
      window.close();
    }catch(error){
      const code=error.message;
      loginState=code==='ths_comment_account_changed'?'account_mismatch':code==='ths_login_required'?'waiting_login':'unavailable';
      write('ths-connection-status.json',{state:loginState,code,at:new Date().toISOString()});
      if((loginState==='waiting_login'||loginState==='account_mismatch')&&!window.isDestroyed()&&new URL(window.webContents.getURL()||'about:blank').origin===profileOrigin){
        await window.loadURL(signIn).catch(()=>{});
      }
    }finally{running=false;}
  };
  await verify();
  if(verified||window.isDestroyed())return;
  await window.loadURL(signIn).catch(()=>{});
  timer=setInterval(verify,5000);
}).catch(error=>{
  write('ths-connection-status.json',{state:'login_window_failed',code:error.code??'setup_failed',at:new Date().toISOString()});
  app.quit();
});
app.on('window-all-closed', () => app.quit());
