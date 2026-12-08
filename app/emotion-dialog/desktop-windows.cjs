const fs=require('node:fs'),path=require('node:path');
const {pathToFileURL}=require('node:url');
const chatWindowAppearance=Object.freeze({frame:false,transparent:true,backgroundColor:'#00000000'});

function fitBounds(saved,fallback,areas){
 const raw={...fallback,...saved};
 if(!['x','y','width','height'].every(k=>Number.isFinite(raw[k])))return fitBounds(null,fallback,areas);
 const area=areas.find(a=>raw.x<a.x+a.width&&raw.x+raw.width>a.x&&raw.y<a.y+a.height&&raw.y+raw.height>a.y)??areas[0];
 const width=Math.min(Math.max(raw.width,240),area.width),height=Math.min(Math.max(raw.height,300),area.height);
 return {x:Math.round(Math.max(area.x,Math.min(raw.x,area.x+area.width-width))),y:Math.round(Math.max(area.y,Math.min(raw.y,area.y+area.height-height))),width:Math.round(width),height:Math.round(height)};
}
const rectangle = value => value && ['x','y','width','height'].every(key=>Number.isFinite(value[key])) && value.width>0 && value.height>0;
function keepHeaderVisible(bounds, header, areas) {
 const left=bounds.x+header.x, top=bounds.y+header.y;
 const cx=left+header.width/2, cy=top+header.height/2;
 const distance=area=>Math.hypot(Math.max(area.x-cx,0,cx-area.x-area.width),Math.max(area.y-cy,0,cy-area.y-area.height));
 const area=areas.reduce((best,next)=>distance(next)<distance(best)?next:best);
 const x=Math.max(area.x,Math.min(left,area.x+area.width-header.width));
 const y=Math.max(area.y,Math.min(top,area.y+area.height-header.height));
 return {...bounds,x:Math.round(x-header.x),y:Math.round(y-header.y)};
}
function createDesktop({BrowserWindow,screen,ipcMain,app,folder,dialogQuery={},showOnLoad=true,openRoom,summon,installed=false,appearance,copyImage}){
 const file=path.join(folder,'desktop.json');let saved={};try{saved=JSON.parse(fs.readFileSync(file,'utf8'));}catch{}
 const areas=screen.getAllDisplays().map(d=>d.workArea),area=screen.getPrimaryDisplay().workArea;
 let enlarged=saved.enlarged===true,knockSound=saved.knockSound!==false,readyBellVisit=null,petActivity={working:false},saveTimer,ending=false;
 app.on('before-quit',()=>{ending=true;});
 const cornerBounds=()=>{
  const a=screen.getPrimaryDisplay().workArea;
  const width=Math.min(enlarged?640:276,a.width),height=Math.min(enlarged?850:372,a.height);
  return {x:a.x+a.width-width,y:a.y+a.height-height,width,height};
 };
 const dialogDefault={x:cornerBounds().x-612,y:area.y+35,width:600,height:Math.min(800,area.height-50)};
 let header=rectangle(saved.dialogHeader)?saved.dialogHeader:null;
 let fullSize=rectangle(saved.fullSize?.bounds)?saved.fullSize:null;
 const dialogBounds=rectangle(saved.dialog)&&header?keepHeaderVisible(saved.dialog,header,areas):fitBounds(saved.dialog,dialogDefault,areas);
 if(saved.dialog && saved.layoutVersion!==3){
  const pet=cornerBounds(),left=pet.x-dialogBounds.width-12;
  const overlaps=dialogBounds.x<pet.x+pet.width && dialogBounds.x+dialogBounds.width>pet.x &&
   dialogBounds.y<pet.y+pet.height && dialogBounds.y+dialogBounds.height>pet.y;
  if(overlaps && left>=area.x)dialogBounds.x=left;
 }
 const windows={};
 let game=null,gameBounds=null;
 const persist=()=>{
  if(windows.dialog.isDestroyed())return;
  const next={layoutVersion:3,enlarged,knockSound,dialog:game?.bounds??windows.dialog.getNormalBounds(),dialogHeader:game?game.header:header,fullSize};
  fs.writeFileSync(file+'.tmp',JSON.stringify(next,null,2));fs.renameSync(file+'.tmp',file);
 };
 const secure=(w,url)=>{
  if(w.localNavigationOnly)return; // The Windows host restricts navigation at WebView creation.
  w.webContents.setWindowOpenHandler(()=>({action:'deny'}));
  w.webContents.on('will-navigate',(e,next)=>{if(next!==url)e.preventDefault();});
  w.webContents.on('will-attach-webview',e=>e.preventDefault());
  w.webContents.session.setPermissionRequestHandler((_wc,_p,cb)=>cb(false));w.webContents.session.setPermissionCheckHandler(()=>false);
 };
 for(const name of ['dialog','pet']){
  const target=pathToFileURL(path.join(__dirname,name==='dialog'?'index.html':'pet.html'));
  if(name==='dialog')for(const [key,value] of Object.entries(dialogQuery))target.searchParams.set(key,value);
  if(name==='pet'&&appearance){
   const entry=path.join(appearance,'DeepSeek-chan','大肥鱼.model3.json'),core=path.join(appearance,'live2dcubismcore.min.js');
   if(fs.existsSync(entry)&&fs.existsSync(core)){
    target.searchParams.set('model',pathToFileURL(entry).href);
    target.searchParams.set('core',pathToFileURL(core).href);
   }else target.searchParams.set('body','portrait');
  }
  const url=target.href;
  const w=new BrowserWindow({...(name==='pet'?cornerBounds():dialogBounds),minWidth:name==='dialog'?Math.min(360,area.width):0,minHeight:name==='dialog'?Math.min(400,area.height):0,
   title:name==='dialog'?'大肥鱼 · 本地陪聊':'大肥鱼 · 小窗',icon:path.join(__dirname,'skin/dsh.ico'),...chatWindowAppearance,show:false,autoHideMenuBar:true,
   resizable:name==='dialog',movable:name==='dialog',webPreferences:{preload:path.join(__dirname,name==='dialog'?'preload.cjs':'pet-preload.cjs'),...(installed&&name==='dialog'?{additionalArguments:['--installed-companion']}:{}),...(name==='pet'?{autoplayPolicy:'no-user-gesture-required'}:{}),backgroundThrottling:name!=='pet',contextIsolation:true,nodeIntegration:false,sandbox:true,webSecurity:true,webviewTag:false,partition:'emotion-dialog',offscreen:!showOnLoad}});
  windows[name]=w;secure(w,url);
  if(name==='dialog')for(const event of ['move','resize'])w.on(event,()=>{clearTimeout(saveTimer);saveTimer=setTimeout(persist,200);});
  w.on('close',event=>{
   clearTimeout(saveTimer);persist();
   if(ending)return;
   if(openRoom){event.preventDefault();w.hide();}else app.quit();
  });
  w._companionUrl=url;
 }
 const trusted=(event,name)=>{const w=windows[name];return w&&!w.isDestroyed()&&event.sender===w.webContents&&event.senderFrame===w.webContents.mainFrame&&event.senderFrame.url===w._companionUrl;};
 const alignPet=()=>{if(!windows.pet.isDestroyed())windows.pet.setBounds(cornerBounds());};
 const displayEvents=['display-metrics-changed','display-added','display-removed'];
 for(const name of displayEvents)screen.on(name,alignPet);
 const pet=windows.pet;
 pet.webContents.on('did-start-loading',()=>{readyBellVisit=null;});
 let cursorTimer=null,cursorUntil=0;
 const stopCursor=()=>{clearInterval(cursorTimer);cursorTimer=null;};
 const sendCursor=()=>{
  if(performance.now()>=cursorUntil){
   stopCursor();
   pet.webContents.send('pet:cursor',null);
   return;
  }
  const point=screen.getCursorScreenPoint(),bounds=pet.getContentBounds();
  pet.webContents.send('pet:cursor',{x:point.x-bounds.x,y:point.y-bounds.y});
 };
 const followCursor=(event,gesture)=>{
  if(gesture?.kind!=='tap'||!trusted(event,'pet'))return;
  cursorUntil=performance.now()+60_000;
  if(!cursorTimer)cursorTimer=setInterval(sendCursor,50);
  sendCursor();
 };
 ipcMain.on('desktop:stroke',followCursor);
 pet.webContents.on('did-start-loading',stopCursor);
 pet.webContents.on('render-process-gone',stopCursor);
 pet.webContents.once('destroyed',stopCursor);
 pet.once('closed',()=>{
  stopCursor();
  ipcMain.off('desktop:stroke',followCursor);
  for(const name of displayEvents)screen.off(name,alignPet);
 });
 const setPetZoom=value=>{enlarged=value;alignPet();persist();return {enlarged};};
 function gameView(gameRect){
  const w=windows.dialog;
  if(ending||w.isDestroyed())return;
  if(gameRect){
   const displays=screen.getAllDisplays().map(d=>d.workArea),primary=screen.getDisplayMatching(gameRect).workArea;
   const a=primary.x+286<=gameRect.x?primary:displays.filter(d=>d.x+d.width<=gameRect.x&&d.y<gameRect.y+gameRect.height&&d.y+d.height>gameRect.y).sort((l,r)=>r.x-l.x)[0]??primary;
   const pocket=game?.pocket??(gameRect.x-a.x<286);
   const width=Math.min(pocket?44:286,a.width),height=Math.min(pocket?84:374,a.height);
   const x=Math.max(a.x,Math.min(a.x+a.width-width,gameRect.x-width-8));
   const bounds={x:Math.round(x),y:Math.round(Math.min(a.y+a.height-height,Math.max(a.y,gameRect.y+(gameRect.height-height)*.5))),width,height};
   if(game&&JSON.stringify(bounds)===gameBounds){
    game.rect=gameRect;
    if(w.isAlwaysOnTop()!==gameRect.foreground)w.setAlwaysOnTop(gameRect.foreground,'floating');
    return;
   }
   gameBounds=JSON.stringify(bounds);
   if(!game){
    game={bounds:w.getNormalBounds(),header,visible:w.isVisible(),minimized:w.isMinimized(),top:w.isAlwaysOnTop(),minimum:w.getMinimumSize()};
    header=null;
    w.setMinimumSize(40,68);
    w.setAlwaysOnTop(gameRect.foreground,'floating');
    w.webContents.send('desktop:game',true);
    if(game.minimized||!game.visible)w.showInactive();
   }
   game.rect=gameRect;
   if(w.isAlwaysOnTop()!==gameRect.foreground)w.setAlwaysOnTop(gameRect.foreground,'floating');
   w.webContents.send('desktop:game-pocket',pocket);
   w.setBounds(bounds);
  }else if(game){
   const previous=game;game=null;gameBounds=null;header=previous.header;
   w.webContents.send('desktop:game',false);
   w.setAlwaysOnTop(previous.top);
   w.setMinimumSize(...previous.minimum);
   w.setBounds(previous.bounds);
   if(!previous.visible)w.hide();else if(previous.minimized)w.minimize();
  }
 }
 ipcMain.handle('desktop:compact',(event,action)=>{
  if(!trusted(event,'dialog'))throw Error('dialog_sender_invalid');
  if(action==='state')return !!fullSize;
  if(action==='game')return !!game;
  if(action==='game-pocket')return game?windows.dialog.getBounds().width<=44:false;
  if(action==='game-toggle'&&game){game.pocket=windows.dialog.getBounds().width>44;gameView(game.rect);return game.pocket;}
  if(action!=='toggle')throw Error('dialog_action_invalid');
  if(game)return !!fullSize;
  const w=windows.dialog, b=w.getBounds(), displays=screen.getAllDisplays().map(d=>d.workArea);
  if(fullSize){
   header=rectangle(fullSize.header)?fullSize.header:null;
   const restored=header?keepHeaderVisible(fullSize.bounds,header,displays):fitBounds(fullSize.bounds,dialogDefault,displays);
   w.setBounds(restored); fullSize=null;
  }else{
   fullSize={bounds:b,header};header=null;
   const width=Math.min(b.width,420,Math.max(360,Math.round(b.width*.75)));
   const height=Math.min(b.height,510,Math.max(400,Math.round(b.height*.75)));
   w.setBounds(fitBounds({...b,width,height},dialogDefault,displays));
  }
  persist();return !!fullSize;
 });
 let dialogDrag=null;
 ipcMain.on('desktop:drag',(event,phase,point)=>{
  if(!trusted(event,'dialog'))return;
  if(phase==='end'){
   if(dialogDrag?.mode==='start' && header){
    const b=windows.dialog.getBounds();
    const inside=keepHeaderVisible(b,header,screen.getAllDisplays().map(d=>d.workArea));
    if(inside.x!==b.x||inside.y!==b.y)windows.dialog.setPosition(inside.x,inside.y);
   }
   dialogDrag=null;persist();return;
  }
  if(!point||!['x','y'].every(k=>Number.isFinite(point[k])&&Math.abs(point[k])<50000))return;
  const w=windows.dialog;
  if(phase==='start'||phase==='resize-start'){
   header=rectangle(point.header)?point.header:null;
   dialogDrag={mode:phase,point,bounds:w.getBounds()};
  }else if(phase==='move'&&dialogDrag){
   const b=dialogDrag.bounds, dx=Math.round(point.x-dialogDrag.point.x),dy=Math.round(point.y-dialogDrag.point.y);
   if(dialogDrag.mode==='start')w.setPosition(b.x+dx,b.y+dy);
   else{
    const area=screen.getDisplayMatching(b).workArea;
    header=null;
    w.setBounds({...b,width:Math.min(area.width,Math.max(360,b.width+dx)),height:Math.min(area.height,Math.max(400,b.height+dy))});
   }
  }
 });
 const showDialog=()=>{const w=windows.dialog;if(w.isMinimized())w.restore();w.show();w.focus();};
 ipcMain.handle('pet:action',async(e,action,value)=>{
  if(!trusted(e,'pet'))throw Error('pet_sender_invalid');
  if(action==='state')return {mode:'home',enlarged,knockSound,hasRoom:!!openRoom,canSummon:!!summon,...petActivity};
  if(action==='knock-ready'&&(value===null||typeof value==='string')){readyBellVisit=value;return true;}
  if(action==='knock-sound'&&typeof value==='boolean'){knockSound=value;persist();return knockSound;}
  if(action==='room'&&openRoom){await openRoom();return true;}
  if(action==='summon'&&summon)return summon();
  if(action==='zoom')return setPetZoom(!enlarged);
  if(action==='stickers')return require('./portrait-assets.cjs')();
  if(action==='copy-sticker'){
   const assets=require('./portrait-assets.cjs')();
   const {id,group}=typeof value==='string'?{id:value,group:'portrait'}:value??{};
   if(!['square','full','portrait'].includes(group))throw Error('pet_sticker_invalid');
   const asset=typeof id==='string'&&Object.hasOwn(assets,id)?assets[id]:null;
   if(!asset||typeof asset.file!=='string'||!/^[-a-z0-9]+\.png$/i.test(asset.file)||path.basename(asset.file)!==asset.file)throw Error('pet_sticker_invalid');
   const dir={square:'stickers-square',full:'stickers-full',portrait:'expressions-h2'}[group];
   const file=path.join(__dirname,dir,asset.file);
   if(copyImage)await copyImage(file);
   else{
    const {clipboard,ClipboardItem}=require('electron');
    const bytes=await fs.promises.readFile(file);
    await clipboard.write([new ClipboardItem({'image/png':new Blob([bytes],{type:'image/png'})})]);
   }
   return {copied:true,id,group};
  }
  if(action==='chat'){showDialog();return {mode:'home'};}
  throw Error('pet_action_invalid');
 });
 const activity=(jobs,listening=false,feeling={},presence)=>{
  const active=jobs.filter(job=>job.state==='running');
  const current=active.find(job=>!job.personal)??active[0];
  const state={working:!!current,reading:current?.material==='reference',listening,
   emotion:feeling.emotion,bright:feeling.affect?.p>24&&feeling.affect?.a>35,feeling,presence};
  if(JSON.stringify(petActivity)===JSON.stringify(state))return;
  petActivity=state;
  if(!windows.pet.isDestroyed())windows.pet.webContents.send('pet:activity',state);
 };
 async function load({showRoom=false}={}){
  await Promise.all(Object.values(windows).map(w=>w.loadURL(w._companionUrl)));
  if(showOnLoad){
   windows.pet.show();showDialog();
   if(showRoom&&openRoom)await openRoom().catch(error=>console.error('room_open_failed',error.message));
  }
 }
 function knock(claim,notices){
  if(!readyBellVisit||readyBellVisit!==petActivity.presence?.routeId||ending||pet.isDestroyed()||!pet.isVisible()||pet.isMinimized())return;
  const matching=notices?.filter(notice=>notice.id===readyBellVisit);
  if(!matching?.length)return;
  const id=claim(matching);
  if(id)pet.webContents.send('pet:knock',{id,sound:knockSound});
 }
 return {window:windows.dialog,pet:windows.pet,setPetZoom,activity,knock,gameView,trustedPet:e=>trusted(e,'pet'),trusted:e=>trusted(e,'dialog'),show:()=>{showDialog();windows.pet.show();},load};
}
module.exports={createDesktop,fitBounds,chatWindowAppearance};
