const path=require('node:path'),fs=require('node:fs');
const {pathToFileURL}=require('node:url');
function startDesktop(platform){
const {app,BrowserWindow,ipcMain,screen,powerMonitor,shell,dialog,Tray,Menu}=platform;
const code=path.resolve(__dirname,'../..'),root=path.resolve(process.env.DAFEIYU_HOME||code),folder=path.join(root,'private/emotion-dialog');
// Installed Electron has install-wide settings and a DSH window. The preview
// is a separate character profile, including when run beside an installation.
const installed=Boolean(process.env.DAFEIYU_HOME)&&!platform.native;
fs.mkdirSync(folder,{recursive:true});
if(!platform.native)app.setPath('userData',path.join(folder,'electron'));
const {identify,privateDesktop}=require('./windows-identity.cjs');
if(!platform.native)identify(app);
let window,desktop,trial,timer,bodyLink,room,tray,quitting=false,closed=false,exitCode=0;
const load=name=>import(pathToFileURL(path.join(code,'build',name+'.js')).href);
if(!platform.native&&!app.requestSingleInstanceLock()){app.quit();}else{
 app.on('second-instance',(_event,args)=>{
  if(!args.includes('--room'))desktop?.show();
  if(args.includes('--room')||args.includes('--open-companion'))void room?.open().catch(e=>console.error(e.message));
 });
 app.on('window-all-closed',()=>app.quit());app.on('before-quit',event=>{
  if(closed)return;event.preventDefault();if(quitting)return;quitting=true;clearInterval(timer);bodyLink?.close();room?.close();tray?.destroy();
  Promise.resolve(trial?.close()).then(async()=>{
   if(!platform.native||!fs.existsSync(path.join(root,'private/runtime/service.json')))return;
   const {runtimeRequest}=await load('runtime/client');
   const resident=await runtimeRequest(root);
   if(resident.instanceId)await runtimeRequest(root,'retire',{instanceId:resident.instanceId});
  }).catch(error=>console.error('desktop_close',error.message)).finally(()=>{closed=true;if(exitCode)app.exit(exitCode);else app.quit();});
 });
 app.whenReady().then(async()=>{
  const {EmotionTrial}=await load('chat/emotion-trial');
  const {existingDeepSeekKey}=await load('chat/model');
  const {characterMemory}=await load('chat/character-memory');
  const {characterSpeech}=await load('chat/character-speech');
  const {WorkClient}=await load('work/work-client');
  const {PersonalWorkspace}=await load('work/personal-workspace');
  const {MemoryVault}=await load('chat/memory-vault');
  const vault=new MemoryVault(root);
  const personal=new PersonalWorkspace(path.join(root,'private/character/workspace'));
  const {qqConnection}=await load('connections/qq-login');
  const {accountStatus,connectAccount,accountFacts}=await load('connections/accounts');
  const {CommentPermissions}=await load('chat/comment-permissions');
  const commentPermissions=new CommentPermissions(root);
  const key=(installed||platform.native)&&!process.env.DAFEIYU_DEEPSEEK_API_KEY&&!process.env.DEEPSEEK_API_KEY?'':existingDeepSeekKey(root);
  const store=characterMemory(root,'local'),work=new WorkClient(root,'local');
  if(key){
    if(installed)await (await load('runtime/client')).ensureRuntime(root,'work').catch(()=>{});
    await work.refresh().catch(()=>{});
  }
  trial=new EmotionTrial(path.join(folder,'sessions'),key,undefined,{memoryFolder:folder,store,workConnection:work});
  const appearance=installed||(platform.native&&fs.existsSync(path.join(root,'appearance')))?path.join(root,'appearance'):null;
  desktop=require('./desktop-windows.cjs').createDesktop({BrowserWindow,screen,ipcMain,app,folder,installed,appearance,copyImage:platform.copyImage,openRoom:()=>room.open(),summon:()=>room.summon()});
  const {CharacterBody}=await load('character/body');
  bodyLink=require('./body-host.cjs').bodyHost({body:new CharacterBody(path.join(root,'private/character/body')),desktop,ipcMain,trial});
  window=desktop.window;
  const hideFace=()=>{if(!quitting)store.dismissVisibleExpression();};
  window.on('hide',hideFace);window.on('minimize',hideFace);
  const trusted=desktop.trusted;
  const handle=(channel,fn)=>ipcMain.handle(channel,(event,...args)=>{if(!trusted(event))throw Error('dialog_sender_invalid');return fn(...args);});
  const geometry=await load('character/room');
  const {CommunityIpc}=await load('connections/community-ipc');
  async function importImage(parent){
    const result=await dialog.showOpenDialog(parent,{title:'给大肥鱼一张图片',properties:['openFile'],filters:[{name:'图片与表情包',extensions:['png','jpg','jpeg','gif','webp']}]});
    if(result.canceled)return null;
    const file=result.filePaths[0];if(fs.statSync(file).size>10_000_000)throw Error('space_image_size');
    const asset=personal.capture(fs.readFileSync(file),'local-owner-selected');
    await work.refresh();return {id:asset.id};
  }
  room=require('../life-room/host.cjs')({BrowserWindow,ipcMain,importImage,root:code,profile:root,store,trial,work,accountFacts,accountStatus,geometry,CommunityIpc,openExternal:url=>shell.openExternal(url)});
  handle('emotion:room',async()=>{await room.open();return true;});
  const decorate=s=>(installed||platform.native)?{...s,modelConfigured:!!key}:s;
  handle('emotion:snapshot',()=>decorate(trial.snapshot()));
  if(installed)handle('emotion:installation-settings',async()=>{
    if(trial.snapshot().busy)return;
    if(await require(path.join(code,'installation-settings.cjs')).open(root,window)){exitCode=42;app.quit();}
  });
  if(installed)handle('emotion:installed-work-window',()=>require(path.join(code,'work-window.cjs')).open(root));
  handle('emotion:earlier-turns',(session,before)=>trial.earlierTurns(session,before));
  handle('emotion:journal',stamp=>store.feelingJournalUpdate(stamp));
  handle('emotion:portraits',require('./portrait-assets.cjs'));
  handle('emotion:new',()=>trial.newConversation());
  handle('emotion:cancel',()=>trial.cancel());
  handle('emotion:send',(id,text,images)=>{if(!key)throw Error('model_credential_missing');return trial.send(id,text,()=>{},images);});
  handle('emotion:setting',patch=>trial.setting(patch));
  handle('emotion:retry-learning',()=>trial.retryLearning());
  handle('emotion:work-setting',enabled=>trial.workSetting(enabled));
  handle('emotion:usage-refresh',()=>trial.refreshUsage());
  handle('emotion:runtime-setting',seconds=>trial.runtimeSetting(seconds));
  handle('emotion:agency-setting',enabled=>trial.agencySetting(enabled));
  handle('emotion:work-cancel',id=>trial.cancelWork(id));
  handle('emotion:personal-folder',()=>shell.openPath(path.join(root,'private/character/workspace')));
  handle('emotion:memory-backup',async action=>{
    if(action==='create')await vault.capture('owner-manual');
    else if(action==='open'){fs.mkdirSync(vault.folder,{recursive:true});await shell.openPath(vault.folder);}
    else if(action!=='status')throw Error('memory_backup_action_invalid');
    return vault.status();
  });
  handle('emotion:image',id=>{const image=personal.image(id);return 'data:'+image.mime+';base64,'+image.bytes.toString('base64');});
  handle('emotion:import-image',()=>importImage(window));
  handle('emotion:work-folder',()=>shell.openPath(trial.work.workspace));
  handle('emotion:qq',action=>qqConnection(root,action));
  handle('emotion:login-card',await require('./account-host.cjs')(root));
  handle('emotion:comment-permissions',(action,value)=>{
    if(action==='view')return commentPermissions.view();
    if(action==='mode')return commentPermissions.setMode(value,'local-owner');
    if(action==='decide')return commentPermissions.decide(value?.id,value?.allow,'local-owner');
    throw Error('comment_permission_action');
  });
  handle('emotion:account',(platform,action)=>{
    if(action==='cached')return accountFacts(root);
    if(action==='check')return accountStatus(root,platform);
    if(action==='connect')return connectAccount(root,platform);
    throw Error('account_action_invalid');
  });
  handle('emotion:observed',ids=>{if(window.isVisible()&&!window.isMinimized()&&!trial.memory.suspended)trial.observe(ids);});
  for(const event of ['suspend','lock-screen'])powerMonitor.on(event,()=>{trial.memory.suspended=true;trial.memory.interrupt();});
  for(const event of ['resume','unlock-screen'])powerMonitor.on(event,()=>{trial.memory.suspended=false;});
  const initial=trial.snapshot(),spoken=new Set([...initial.turns.map(t=>t.id),...initial.notices.map(n=>n.id)]);
  const showActivity=s=>{
    desktop.activity(s.work?.active??[],s.busy,s.provisional??s.feeling,room.presence());
    if(!trial.memory?.suspended)desktop.knock(room.claimKnock,s.notices);
  };
  showActivity(initial);
  const faceStamp=({feeling,provisional})=>{
    const f=provisional?.affect?provisional:feeling;
    return [f.affect?.p?.toFixed(1),f.affect?.a?.toFixed(1),f.affect?.d?.toFixed(1),
      f.face,f.presentation?.baseId,f.presentation?.shownId,f.presentation?.reason].join('/');
  };
  let speechStamp=0,shownFace=faceStamp(initial);
  function emit(snapshot){
    shownFace=faceStamp(snapshot);
    if(window&&!window.isDestroyed())window.webContents.send('emotion:snapshot-updated',decorate(snapshot));
  }
  const speechFile=path.join(root,'private/character/speech.json');
  try{speechStamp=fs.statSync(speechFile).mtimeMs;}catch{}
  timer=setInterval(()=>{
    if(key)void trial.tick().catch(()=>{});
    const state=trial.snapshot();if(faceStamp(state)!==shownFace)emit(state);showActivity(state);
    try{const stamp=fs.statSync(speechFile).mtimeMs;if(stamp!==speechStamp){speechStamp=stamp;const speech=JSON.parse(fs.readFileSync(speechFile,'utf8'));if(!desktop.pet.isDestroyed())desktop.pet.webContents.send('pet:speech',speech);}}catch{}
  },750);
  trial.subscribe(snapshot=>{
    showActivity(snapshot);
    emit(snapshot);
    for(const item of [...snapshot.turns.filter(t=>t.state==='completed'),...snapshot.notices])if(item.output?.reply&&!spoken.has(item.id)){
      spoken.add(item.id);characterSpeech(root,item.id,item.output.reply,'local',item.opening);
    }
  });
  handle('emotion:window',action=>{if(action==='close')window.close();else if(action==='minimize')window.minimize();else throw Error('dialog_action_invalid');});
  if(platform.native){
   app.on('native-tray',action=>{
    if(action==='show')desktop.show();
    else if(action==='room')void room.open().catch(error=>console.error('room_open_failed',error.message));
    else if(action==='quit')app.quit();
   });
  }else if(!privateDesktop){
   tray=new Tray(path.join(__dirname,'skin/dsh.ico'));
   tray.setToolTip('大肥鱼');
   tray.on('double-click',()=>desktop.show());
   tray.setContextMenu(Menu.buildFromTemplate([
     {label:'打开大肥鱼',click:()=>desktop.show()},
     {label:'进小屋',click:()=>void room.open().catch(error=>console.error('room_open_failed',error.message))},
     {type:'separator'},{label:'退出桌面与小屋',click:()=>app.quit()}
   ]));
  }
  await desktop.load({showRoom:true});
  require('./game-window.cjs').watchGameWindow({executable:path.join(code,'build/native/game-window/game-window.exe'),window,screen,onChange:desktop.gameView});
  const {version,companionRevision:revision}=require('../../package.json');
  const {VOICE_VERSION:voiceVersion}=await load('chat/persona');
  fs.writeFileSync(path.join(folder,'window.json'),JSON.stringify({pid:platform.native?app.hostPid:process.pid,...(platform.native?{host:'windows-webview2',backendPid:process.pid}:{}),version,revision,voiceVersion,startedAt:new Date().toISOString(),title:'大肥鱼 · 本地陪聊',mode:'local-four-zone-chat',qqOperations:false}));
 }).catch(error=>{exitCode=1;console.error(error&&/^[a-z_]+$/.test(error.message)?error.message:'emotion_dialog_start_failed');app.quit();});
}
}
module.exports=startDesktop;
if(process.versions.electron)startDesktop(require('electron'));
