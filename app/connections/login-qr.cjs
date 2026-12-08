// The local chat may read only the QR image in an official sign-in form.
// Never copy the page, the sign-in URL, or credentials to the chat renderer.
async function readOfficialLoginQr(win,origin){
  if(win.isDestroyed())return null;
  const page=new URL(win.webContents.getURL());
  if(page.origin!==origin||!/^\/login\/?$/.test(page.pathname))return null;
  const result=await win.webContents.executeJavaScript(`(() => {
   const selector=location.origin==='https://passport.bilibili.com'?'img[alt="Scan me!"]':'.login-qrcode img,.login-qrcode canvas';
   for(const el of document.querySelectorAll(selector)){
    if(!el.checkVisibility()||el.closest('[class*="download"],[id*="download"]'))continue;
    const rect=el.getBoundingClientRect();
    if(document.elementFromPoint(rect.x+rect.width/2,rect.y+rect.height/2)!==el)continue;
    const width=el.naturalWidth||el.width,height=el.naturalHeight||el.height;
    if(width<64||width>1024||width!==height)continue;
    const canvas=document.createElement('canvas');canvas.width=canvas.height=width;
    try{
     const ctx=canvas.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,width,width);
     ctx.drawImage(el,0,0,width,width);return canvas.toDataURL('image/png');
    }catch{}
   }
   return null;
  })()`);
  return !win.isDestroyed()&&win.webContents.getURL()===page.href&&typeof result==='string'&&result.length<500000?result:null;
}
module.exports=function shareLoginQr(win,origin,state=()=>'waiting_login'){
 const privateDesktop=require('../emotion-dialog/windows-identity.cjs').privateDesktop;
 const isForm=url=>typeof url==='string'&&(url.startsWith(origin+'/')||url.startsWith('data:text/html;charset=utf-8,'));
 const show=()=>{
  if(privateDesktop||win.isDestroyed()||!isForm(win.webContents.getURL()))return;
  if(win.isMinimized())win.restore();win.show();win.focus();
 };
 win.webContents.on('did-start-navigation',(event,url,_inPlace,isMainFrame)=>{
  if((event.isMainFrame??isMainFrame)&&!isForm(event.url??url))win.hide();
 });
 win.webContents.on('did-finish-load',()=>{if(!win.isVisible()&&!win.isMinimized())show();});
 if(!process.send)return show;
 const onMessage=async m=>{
  if(m?.type==='show-login'){show();return;}
  if(m?.type!=='read-login-qr'||typeof m.id!=='string')return;
  const qr=await readOfficialLoginQr(win,origin).catch(()=>null);
  if(process.connected)process.send({type:'login-qr',id:m.id,qr,state:state()},()=>{});
 };
 process.on('message',onMessage);
 win.once('closed',()=>process.off('message',onMessage));
 return show;
};
module.exports.readOfficialLoginQr=readOfficialLoginQr;

// The Windows consent dialog belongs to the OS. These local timestamps let its
// executable path be compared with the sign-in window the user actually saw.
module.exports.recordLoginProcess=function(file){
 const fs=require('node:fs');
 let previous;
 try{previous=JSON.parse(fs.readFileSync(file,'utf8'));}catch(error){if(error.code!=='ENOENT'&&!(error instanceof SyntaxError))throw error;}
 const recent=Array.isArray(previous?.recent)?previous.recent.slice(-7):[];
 if(previous?.pid&&previous.startedAt)recent.push({pid:previous.pid,startedAt:previous.startedAt,executable:previous.executable,shownAt:previous.shownAt});
 const current={pid:process.pid,startedAt:new Date().toISOString(),executable:process.execPath,recent};
 const save=()=>{const temp=file+'.'+process.pid+'.tmp';fs.writeFileSync(temp,JSON.stringify(current));fs.renameSync(temp,file);};
 save();
 return ()=>{current.shownAt=new Date().toISOString();save();};
};
