// Official authentication only. This is not the companion's application UI.
const {app,BrowserWindow,session}=require('electron');
const fs=require('node:fs'),path=require('node:path');
const installed=path.resolve(__dirname,'../..'),root=path.resolve(process.env.DAFEIYU_HOME||installed),dir=path.join(root,'private/connections');
const profile=require('./bili-profile.cjs');
const {identify}=require('../emotion-dialog/windows-identity.cjs');
identify(app);
fs.mkdirSync(dir,{recursive:true});app.setPath('userData',path.join(dir,'bilibili-browser'));
if(!app.requestSingleInstanceLock()){app.quit();return;}
const seen=require('./login-qr.cjs').recordLoginProcess(path.join(dir,'bilibili-login.json'));
let w,timer,showLogin,busy=false;
app.on('second-instance',()=>showLogin?.());
app.on('window-all-closed',()=>{clearInterval(timer);app.quit();});
let loginState='waiting_login';
const status=value=>{
  loginState=value.state;
  fs.writeFileSync(path.join(dir,'bilibili-status.json'),JSON.stringify({platform:'bilibili',...value,checkedAt:new Date().toISOString()}));
};
app.whenReady().then(async()=>{
  const original=profile.read(root);
  const s=session.fromPartition('persist:role-bilibili');s.setPermissionRequestHandler((_w,_p,cb)=>cb(false));
  s.setPermissionCheckHandler(()=>false);
  w=new BrowserWindow({width:760,height:700,title:'大肥鱼 · B站官方登录',show:false,autoHideMenuBar:true,webPreferences:{session:s,nodeIntegration:false,contextIsolation:true,sandbox:true}});
  w.once('show',seen);
  showLogin=require('./login-qr.cjs')(w,'https://passport.bilibili.com',()=>loginState);
  const allowed=url=>{try{const u=new URL(url);return u.protocol==='https:'&&(u.hostname==='bilibili.com'||u.hostname.endsWith('.bilibili.com'));}catch{return false;}};
  w.webContents.on('will-navigate',(e,url)=>{if(!allowed(url))e.preventDefault();});
  w.webContents.setWindowOpenHandler(({url})=>{if(allowed(url))void w.loadURL(url);return {action:'deny'};});
  await w.loadURL('https://passport.bilibili.com/login');
  timer=setInterval(async()=>{
    if(busy)return;busy=true;
    try{
      const response=await s.fetch('https://api.bilibili.com/x/web-interface/nav',{signal:AbortSignal.timeout(10000)}),v=await response.json();
      if(v.code!==0||!v.data?.isLogin){loginState='waiting_login';return;}
      if(original && String(v.data.mid)!==original.dedeuserid){
        if(loginState!=='account_mismatch'&&!w.webContents.getURL().startsWith('https://passport.bilibili.com/'))await w.loadURL('https://passport.bilibili.com/login');
        status({state:'account_mismatch'});w.setTitle('请登录已绑定的 B站账号，当前账号不匹配');return;
      }
      const cookies=await s.cookies.get({url:'https://www.bilibili.com/'}),get=n=>cookies.find(c=>c.name===n)?.value;
      const credential={sessdata:get('SESSDATA'),dedeuserid:get('DedeUserID'),bili_jct:get('bili_jct'),buvid3:get('buvid3'),buvid4:get('buvid4')};
      if(!credential.sessdata||credential.dedeuserid!==String(v.data.mid))return;
      profile.save(root,v.data,credential,original);
      status({state:'online',accountId:String(v.data.mid),displayName:v.data.uname});clearInterval(timer);w.close();
    }catch{status({state:'unavailable',error:'login_check_failed'});}finally{busy=false;}
  },2000);
}).catch(()=>{status({state:'unavailable',error:'login_window_failed'});app.quit();});
