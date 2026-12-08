const path=require('node:path');
const {existsSync}=require('node:fs');
const icon=path.join(__dirname,'skin','dsh.ico');
const appId='local.benyu.companion';
const privateDesktop=/^DaFeiYu-test-[a-f0-9]{32}$/.test(process.env.DAFEIYU_VERIFICATION_DESKTOP||'');
function identify(app){
  app.setName('大肥鱼');
  if(process.platform!=='win32')return;
  app.setAppUserModelId(appId);
  app.on('browser-window-created',(_event,window)=>{
    if(existsSync(icon)){
      window.setIcon(icon);
      window.setAppDetails({appId,appIconPath:icon,appIconIndex:0});
    }
    if(privateDesktop)window.setSkipTaskbar(true);
  });
}
module.exports={identify,privateDesktop};
