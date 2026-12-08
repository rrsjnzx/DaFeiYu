const path = require('node:path');
const fs = require('node:fs/promises');
const {randomUUID, randomBytes,createHash} = require('node:crypto');
const {pathToFileURL} = require('node:url');

// This window is another view of the existing local character and conversation.
// It is kept alive while the desktop is open so walking continues when hidden.
module.exports = function registerRoom({BrowserWindow,ipcMain,root,profile=root,store,trial,work,importImage,accountStatus,CommunityIpc,game,openExternal=url=>require('electron').shell.openExternal(url)}) {
  const sceneDir=path.join(root,'life-room-fixed-v3.2');
  const portraits=require('../emotion-dialog/portrait-assets.cjs')();
  const home={roomId:'bedroom',zone:'bedroom',label:'卧室',supportId:'desktop-chair',activity:'chat',atDesktop:true,moving:false};
  const previous=store.room(),openedAt=Date.now();
  let current=previous.scene?.presence??home,target=previous.scene?previous.target:'desktop',site=target;
  let latestRoom=previous,describeActivity,reachOpenFridge;
  let server,win,url,starting,closed=false,affectTargets,failureText,leg,lastFrameKey='',lastObserved=0,lastView='';
  let wantsVisible=false,frameSeen=false,lastClock=0,chat,dismissals=0;
  let windowTurn=null,deskRead=null,manualRequest=null,supersededManual=null;
  function observeWindowTalk(s){
    const turn=s.turns.at(-1);
    if(!turn||!turn.input)return;
    if(s.busy&&turn.state==='generating'){
      windowTurn={id:turn.id,phase:s.provisional?'replying':'listening',until:Infinity};
    }else if(windowTurn?.id===turn.id&&windowTurn.until===Infinity){
      windowTurn=turn.state==='completed'&&turn.output?.reply?{id:turn.id,phase:'answered',until:Date.now()+2400}:null;
    }
  }
  const presence=()=>{
    const observed=frameSeen&&describeActivity?describeActivity(latestRoom,current,site,(work??trial.work)?.view().active??[]):{...current,target};
    const p={...observed,routeId:latestRoom.id,routePending:!!latestRoom.scene?.pending,routeFailed:!!latestRoom.scene?.error};
    if(game&&p.roomId==='entertainment'){
      p.gameMode=game.mode();
      if(!p.moving&&p.supportId==='sofa')p.gameTable=game.table();
    }
    if(deskRead?.until>Date.now()&&p.roomId===deskRead.room&&p.supportId===deskRead.seat&&!p.moving&&p.activity!=='working')
      return {...p,activity:'viewing-screen',activityDetail:deskRead.detail};
    return p.atDesktop&&p.supportId==='desktop-chair'&&!p.moving&&windowTurn?.until>Date.now()
      ?{...p,activity:'chatting',chatPhase:windowTurn.phase,chatTurnId:windowTurn.id,activityDetail:windowTurn.phase==='listening'?'在窗口听你说话':'在窗口回话'}:p;
  };
  function availableReads(){
    if(current.moving)return [];
    if (site==='fridge')return [{target:'fridge',label:'查看额度'}];
    if (current.roomId==='study'&&current.supportId==='desk-chair')return [{target:'computer',label:'查看 B 站账号'}];
    if (current.roomId==='dsh_office'&&current.supportId==='desk-stool')return [
      {target:'office',label:'查看工作'},{target:'computer',label:'查看 B 站账号'}];
    if (current.roomId==='stock_research'&&current.supportId==='desk-chair')return [{target:'market',label:'查看模拟账户'}];
    return [];
  }
  const validWindow=()=>win&&!win.isDestroyed();
  const trusted=event=>validWindow()&&event.sender===win.webContents&&event.senderFrame===win.webContents.mainFrame&&event.senderFrame?.url===url;
  const handlers=[];
  const handle=(name,fn)=>{handlers.push('home:'+name);ipcMain.handle('home:'+name,(event,...args)=>{
    if(!trusted(event))throw Error('room_sender_invalid');
    return fn(...args);
  });};
  handle('emotional-history',stamp=>store.feelingJournalUpdate(stamp));
  function claimKnock(notices){
    if(!frameSeen||!current.atDesktop||!Array.isArray(notices))return null;
    const now=Date.now(),n=notices.find(item=>item.id===latestRoom.id&&item.kind==='initiative'&&item.company&&
      !item.conversation.startsWith('qq:')&&Date.parse(item.at)>=Math.max(openedAt,now-180000));
    return n&&store.claimHouseKnock(n.id,n.focus,now)?n.id:null;
  }
  const chatTurn=t=>({id:t.id,at:t.at,input:t.input,reply:t.output?.reply,images:t.output?.images,report:t.output?.report,stickerId:t.output?.stickerId,state:t.state,error:t.error,
    errorLabel:!t.output?.reply&&['failed','interrupted','cancelled','limited'].includes(t.state)?failureText(t):undefined});
  const state=(s)=>{
    if(s||!chat){
      s??=trial.snapshot();
      const turns=s.turns.map(chatTurn);
      for(const n of s.notices??[])if(n.output?.reply||n.output?.report)turns.push({...chatTurn({...n,state:'completed'}),notice:true});
      turns.sort((a,b)=>String(a.at).localeCompare(String(b.at)));
      chat={sessionId:s.id,revision:s.revision,turnCount:s.turnCount??s.turns.length,turns,busy:s.busy,provisional:s.provisional};
    }
    const feeling=chat.provisional?.affect?chat.provisional:s?.feeling??store.feeling(),reads=availableReads();
    return {sessionId:chat.sessionId,revision:chat.revision,presence:presence(),feeling,display:affectTargets(feeling),turns:chat.turns,turnCount:chat.turnCount,busy:chat.busy,
      visible:!!win?.isVisible()&&!win.isMinimized(),availableReads:reads,availableRead:reads[0]??null};
  };
  function publish(snapshot) {
    if(snapshot)observeWindowTalk(snapshot);
    if(!validWindow()||!affectTargets||!frameSeen)return;
    if(!wantsVisible){chat=undefined;return;}
    const view=state(snapshot);
    const key=JSON.stringify([view.sessionId,view.presence,view.feeling.face,view.feeling.emotion,view.feeling.affect?.p?.toFixed(1),
      view.feeling.affect?.a?.toFixed(1),view.feeling.affect?.d?.toFixed(1),view.display.expressionId,view.busy,view.turns.at(-1)]);
    if(lastView===key)return;
    lastView=key;win.webContents.send('home:change',view);
  }
  const unsubscribe=trial.subscribe(publish);
  handle('state',()=>state(trial.snapshot()));
  handle('game-open',()=>openExternal('steam://rungameid/2868840'));
  handle('game-mode',mode=>{
    const selected=game.setMode(mode);
    publish();
    return selected;
  });
  handle('sofa-read',()=>{
    const r=store.room();
    if(r.target==='sofaRead'&&!r.scene?.error&&(r.scene?.pending||
      r.scene?.presence.activity==='playing-with-pet'||r.pages<store.surroundings().bookLength))return r.id;
    return store.goRoom('sofaRead','sofa-'+randomUUID()).id;
  });
  handle('restore',()=>store.houseCheckpoint()??null);
  handle('save',pose=>{
    if(!pose||typeof pose!=='object'||JSON.stringify(pose).length>24000)throw Error('room_pose_invalid');
    store.saveHouseCheckpoint(pose);
  });
  handle('archive-source',selection=>{
    const source=store.archiveSource(server.archiveRef(selection));
    if(!source)throw Error('archive_source_unavailable');
    return source;
  });
  handle('archive-page',requestId=>server.archivePage(requestId,(query,cursor)=>store.archiveHistory(query,cursor)));
  handle('earlier',(session,before)=>trial.earlierTurns(session,before,60).map(chatTurn));
  handle('draft',(session,draft)=>trial.roomDraft(session,draft));
  handle('import-image',()=>importImage(win));
  handle('say',async(id,text,selection,images=[])=>{
    const ref=selection==null?undefined:server.archiveRef(selection);
    if(ref&&!store.archiveSource(ref))throw Error('archive_source_unavailable');
    return state(await trial.send(id,text,undefined,images,undefined,ref));
  });
  handle('cancel',()=>trial.cancel());
  handle('observe',ids=>{if(win.isVisible()&&Array.isArray(ids))trial.observe(ids);});
  handle('read',async target=>{
    const site=target==='fridge'?{target,label:'查看额度'}:availableReads().find(item=>item.target===target);
    if(!site)throw Error('room_not_at_object');
    let lines;
    if(target==='fridge'){
      if(!frameSeen||!await reachOpenFridge(store,randomUUID(),true))throw Error('room_fridge_unavailable');
      const {usageText}=await import(pathToFileURL(path.join(root,'app/emotion-dialog/usage-view.mjs')).href);
      const usage=(await trial.refreshUsage()).work?.usage;
      if(!usage)throw Error('usage_service_unavailable');
      lines=usageText(usage).split('\n');
    }else if(target==='office'){
      if(!work)throw Error('work_unavailable');
      await work.refresh();const jobs=work.view().recentJobs??[];
      lines=jobs.length?jobs.slice(0,5).map(j=>j.title+' · '+(j.phase??j.state)):['目前没有工作记录。'];
    }else if(target==='computer'){
      const account=await accountStatus(profile,'bilibili');
      lines=[account.state==='online'?'已连接 · '+(account.displayName||account.accountId||'角色账号'):
        ({login_required:'等待本人登录',account_mismatch:'登录账号与角色账号不符'})[account.state]??'连接暂不可用'];
    }else{
      const connection=new CommunityIpc(profile);
      try{const a=await connection.paperAccount();
        lines=['可用资金 '+(a.available??'暂缺')+' 元','持仓 '+((a.positions??[]).map(p=>(p.name??p.stock)+' '+p.quantity+' 股').join('、')||'无'),
          '当日委托 '+(a.orders?.length??0)+' 笔',...(a.orders??[]).slice(0,5).map(o=>o.stock+' '+o.side+' '+o.quantity+' 股 · '+o.status)];
      }finally{connection.close();}
    }
    return {title:site.label,lines};
  });
  handle('portrait',async (id,variant)=>{
    const file=typeof id==='string'&&Object.hasOwn(portraits,id)&&portraits[id].file;
    if(!file||!/^[-a-z0-9]+\.png$/i.test(file))return null;
    const data=await fs.readFile(path.join(root,'app/emotion-dialog',variant==='sticker'?'stickers-square':'stickers-full',file));
    return 'data:image/png;base64,'+data.toString('base64');
  });
  let pictureSpace;
  handle('picture',async (turnId,id)=>{
    if(!trial.attachmentInTurn(turnId,id))return null;
    const {PersonalWorkspace}=await import(pathToFileURL(path.join(root,'build/work/personal-workspace.js')).href);
    pictureSpace??=new PersonalWorkspace(path.join(path.dirname(store.file),'workspace'));
    const image=pictureSpace.image(id);
    return 'data:'+image.mime+';base64,'+image.bytes.toString('base64');
  });
  async function launch() {
    const [{createRoomServer},{nextLeg,physicalState,perceivedPet},{visibleHouseActivity,readingBook:roomBook},driver,failure,stations,{lastObservedPetNeed},{SpireGame}]=await Promise.all([
      import(pathToFileURL(path.join(sceneDir,'server.mjs')).href),
      import(pathToFileURL(path.join(sceneDir,'house-presence.mjs')).href),
      import(pathToFileURL(path.join(root,'build/character/room.js')).href),
      import(pathToFileURL(path.join(root,'app/emotion-dialog/live2d/affect-driver.mjs')).href),
      import(pathToFileURL(path.join(root,'app/emotion-dialog/failure-view.mjs')).href),
      import(pathToFileURL(path.join(root,'build/work/worksite.js')).href),
      import(pathToFileURL(path.join(root,'build/character/pet-observation.js')).href),
      import(pathToFileURL(path.join(root,'build/work/spire-game.js')).href)
    ]);
    if(closed)throw Error('room_closed');
    game??=new SpireGame(profile);
    affectTargets=driver.affectTargets;failureText=failure.failureText;describeActivity=visibleHouseActivity;reachOpenFridge=stations.reachOpenFridge;
    const token=randomBytes(32).toString('hex');
    const describeBook=(visit)=>{
      const r=latestRoom;
      if(r?.target!=='sofaRead'||r.id!==visit)return null;
      const book=roomBook(r),life=store.life(),available=!chat?.busy&&!r.scene?.worksite&&life.activity!=='work'&&life.energy>=.23;
      return {title:book.title,page:Math.min(book.pages.length,r.pages+1),total:book.pages.length,available};
    };
    server=createRoomServer({root:sceneDir,port:0,sessionToken:token,sofaBook:describeBook,
      pet:{
        read:()=>store.pet(),
        previous:id=>store.petReceipt(id),
        beginCheck:(requestId,visitId)=>{
          if(leg)return false;
          const r=visitId?store.room():store.goRoom('petCheck',requestId);
          if(r.target!=='petCheck'||r.id!==(visitId??requestId))return false;
          leg={requestId,intent:r.id,checkPet:true};return true;
        },
        completePlay:(id,visit)=>store.finishPetCare(id,'play',Date.now(),visit),
        begin:(requestId,action,visitId)=>{
          const destination=action==='pet'?'petBed':'petBowl';
          if(leg)return null;
          const room=visitId?store.room():store.goRoom(destination,requestId);
          if(room.id!==(visitId??requestId)||room.target!==destination)return null;
          leg={requestId,intent:room.id,care:true};return room.id;
        },
        complete:(visit,action)=>{
          const result=store.finishPetCare(visit,action);
          if(leg?.intent===visit)leg.contacted=true;
          return result;
        }
      },
      provider:({query,requestId})=>{
        const ownerVisit=leg?.requestId===requestId&&leg.cabinet;
        const result=store.recall(query,'room-'+requestId,ownerVisit?store.room().scene?.cabinet?.beforeSeq:undefined);
        if(ownerVisit)store.recordCabinetResult(leg.intent,query,result);
        return result;
      }});
    await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
    url='http://127.0.0.1:'+server.address().port+'/';
    win=new BrowserWindow({show:false,width:1100,height:760,minWidth:620,minHeight:460,
      title:'大肥鱼 · 潮窗小屋',icon:path.join(root,'app/emotion-dialog/skin/dsh.ico'),autoHideMenuBar:true,
      webPreferences:{backgroundThrottling:false,preload:path.join(__dirname,'preload.cjs'),contextIsolation:true,
        sandbox:true,nodeIntegration:false,webSecurity:true,partition:'companion-house'}});
    const wc=win.webContents;
    if(win.localNavigationOnly)win.authorizeRoom(url,token);
    else{
    const session=wc.session;
    session.webRequest.onBeforeSendHeaders({urls:[url+'*']},(details,done)=>{
      if(details.webContentsId!==wc.id)return done({cancel:true});
      done({requestHeaders:{...details.requestHeaders,'x-room-session':token}});
    });
    wc.setWindowOpenHandler(()=>({action:'deny'}));
    wc.on('will-navigate',(e,next)=>{if(next!==url)e.preventDefault();});
    wc.on('will-attach-webview',e=>e.preventDefault());
    session.setPermissionRequestHandler((_wc,_p,cb)=>cb(false));
    }
    win.on('close',event=>{if(!closed){event.preventDefault();dismissals++;win.hide();wantsVisible=false;}});
    win.on('minimize',()=>{dismissals++;});
    for(const event of ['show','hide','restore','minimize'])win.on(event,()=>{
      const visible=win.isVisible()&&!win.isMinimized();
      wantsVisible=visible;wc.send('home:visible',visible);
    });
    wc.on('render-process-gone',()=>{
      leg=null;frameSeen=false;lastFrameKey='';lastView='';
      if(!closed&&validWindow())void win.loadURL(url).catch(()=>{});
    });
    server.on('scene-receipt',receipt=>{
      if(leg?.requestId===receipt.request_id&&!['running','queued'].includes(receipt.status))leg.receipt=receipt;
    });
    let lastPetSign=null;
    server.on('scene-frame',(s,confirmPetCheck)=>{
      if(!s.ready||!s.actor?.worldPoint||closed)return;
      const now=Date.now(),room=store.room(now);
      target=room.target;
      const oldComputer=room.scene?.worksite?.phase==='working'&&room.scene.worksite.site==='computer'&&room.scene.presence.roomId==='dsh_office';
      let observed=physicalState(s,room.target,oldComputer),manualId,receipt;
      const ownRequest=leg?.requestId===s.activeRequest;
      if(leg?.inspect&&ownRequest&&s.interaction?.kind==='inspect'&&s.interaction.phase==='inspect'&&!room.scene?.fridgeScan?.openedAt)store.openedFridge(leg.intent,now);
      if(ownRequest&&leg&&leg.intent!==room.id&&!leg.contacted&&!leg.stopRequested){
        const stopped=server.dispatch({type:'stop',request_id:'house-stop-'+randomUUID()});
        if(!stopped.error)leg.stopRequested=true;
      }
      manualRequest=s.activeRequest&&!ownRequest&&!String(s.activeRequest).startsWith('house-')?s.activeRequest:null;
      if(supersededManual!==manualRequest)supersededManual=null;
      if(manualRequest&&manualRequest!==supersededManual&&(observed.presence.moving||s.interaction?.kind==='recall'))manualId=manualRequest;
      if(leg?.receipt){
        if(leg.intent===room.id&&(leg.cabinet||leg.stroll||leg.care||leg.checkPet||leg.dine||leg.inspect||leg.receipt.status!=='completed')){
          const ate=leg.dine&&leg.receipt.meal?.eaten===true;
          const error=leg.receipt.status!=='completed'?(leg.receipt.error??leg.receipt.status):leg.dine&&!ate?'meal_not_finished':null;
          receipt={id:room.id,...(ate?{meal:true}:{}),...(error?{error}:{})};
        }
        leg=null;
      }
      if(leg?.care&&ownRequest&&room.scene?.pending&&room.scene.petContact!==room.id&&s.interaction?.together&&observed.target===room.target)
        receipt={id:room.id,petContact:true};
      if(!receipt&&!manualId&&room.scene?.pending&&!leg&&!s.activeRequest){
        const needsCare=room.target==='petBowl'||room.target==='petBed';
        const sawCollapse=needsCare&&lastObservedPetNeed(store.surroundings(now).pet??{})?.condition==='fainted';
        if(room.target==='petBed'&&sawCollapse){
          store.goRoom('petBowl','rescue-'+createHash('sha256').update(room.id).digest('hex').slice(0,32),now,undefined,{basis:room.id});
          return;
        }
        const search=room.target==='attic'&&room.scene.cabinet;
        const cabinet=search&&!search.result&&s.roomId==='hall';
        const inspect=room.target==='fridge'&&room.scene.fridgeScan&&s.roomId==='hall';
        const command=needsCare?{type:'care',action:sawCollapse?'revive':room.target==='petBed'?'pet':'feed'}:
          cabinet?{type:'recall',target:'attic.archive',query:search.query}:inspect?{type:'inspect',target:'kitchen.fridge'}:nextLeg(s,room.target,room.scene.stroll);
        if(!command)receipt={id:room.id};
        else {
          const requestId=cabinet?'house-archive-'+createHash('sha256').update(room.id).digest('hex').slice(0,32):'house-'+randomUUID();
          if(command.activity==='reading'){
            command.readingVisit=room.id;const b=roomBook(room);
            command.book={title:b.title,page:Math.min(b.pages.length,room.pages+1),total:b.pages.length};
          }
          const managedPet=needsCare||command.type==='check-pet';
          const sent=server.dispatch({...command,request_id:requestId},managedPet?room.id:undefined);
          if(!sent.error&&!managedPet)leg={requestId,intent:room.id,cabinet,dine:command.type==='dine',inspect:!!inspect,stroll:!!command.via,receipt:!['running','queued'].includes(sent.status)?sent:undefined};
          if(managedPet&&sent.error&&sent.error!=='busy')receipt={id:room.id,error:sent.error};
        }
      }
      if(!leg&&!s.activeRequest&&room.target==='bed'&&s.roomId==='bedroom'&&observed.target==='bed'&&!room.scene?.pending&&!room.scene?.error){
        const lying=s.interaction?.target==='bed'&&s.interaction.phase==='asleep';
        const wanted=room.sleepUntil>now;
        if(lying!==wanted){
          const requestId='house-'+randomUUID();
          const sent=server.dispatch({type:wanted?'sleep':'wake',request_id:requestId});
          if(!sent.error)leg={requestId,intent:room.id};
        }
      }
      current=observed.presence;site=observed.target;latestRoom=room;
      const key=JSON.stringify([current,manualId,room.id]);
      if(receipt||key!==lastFrameKey||now-lastObserved>=5000){
        target=store.observeHouse(observed.presence,observed.target,receipt,manualId,now).target;
        store.tickRoom(now);
        latestRoom=store.room(now);
        lastObserved=now;lastFrameKey=key;
      }
      const event=perceivedPet(s);
      if(ownRequest&&leg?.checkPet&&event?.kind.startsWith('inspect-')){
        if(store.recordPetObservation({...event,visitId:leg.intent},now))confirmPetCheck?.();
      }else if(event&&!event.kind.startsWith('inspect-')){
        const key=event.kind+'/'+(event.evidenceId??s.pet.life.lastFedAt);
        if(key!==lastPetSign&&store.recordPetObservation(event,now))lastPetSign=key;
      }
      frameSeen=true;
      // The front end can be closed without stopping its physical simulation.
      // Publishing only to a visible chat avoids copying its transcript while idle.
      if(wantsVisible&&(lastObserved===now||now-lastClock>=1500)){lastClock=now;publish();}
    });
    const ready=new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>{server.off('scene-frame',onReady);reject(Error('room_scene_timeout'));},45000);
      function onReady(s){if(s.ready){clearTimeout(timer);server.off('scene-frame',onReady);resolve();}}
      server.on('scene-frame',onReady);
    });
    await Promise.all([win.loadURL(url),ready]);
    return win;
  }
  function start(){
    if(closed)return Promise.reject(Error('room_closed'));
    if(!starting)starting=launch().catch(e=>{
      if(validWindow())win.destroy();
      server?.closeAllConnections();server?.close();
      starting=undefined;throw e;
    });
    return starting;
  }
  async function open(show=true){
    const requestedAt=dismissals,w=await start();
    if(show&&requestedAt===dismissals&&validWindow()){
      if(w.isMinimized())w.restore();
      w.show();
      // Windows can acknowledge the first show before applying the launcher's display flag.
      if(process.platform==='win32'){
        await new Promise(resolve=>setTimeout(resolve,60));
        if(validWindow()&&dismissals===requestedAt&&!w.isVisible()&&!w.isMinimized()){w.hide();w.show();}
      }
      if(validWindow()&&dismissals===requestedAt&&w.isVisible()&&!w.isMinimized()){
        wantsVisible=true;w.webContents.send('home:visible',true);w.focus();lastView='';publish();
      }
    }
    return w;
  }
  async function summon(){
    await start();
    const now=Date.now(),r=store.room(now),scene=r.scene;
    if(!frameSeen||!scene||now-scene.observedAt>12000)return {status:'unavailable'};
    const p=scene.presence,fromHouse=manualRequest&&manualRequest!==supersededManual;
    const sameTrip=r.target==='desktop'&&!scene.error&&!fromHouse;
    const here=sameTrip&&!scene.pending&&p.atDesktop&&p.supportId==='desktop-chair'&&!p.moving;
    let visit=r;
    if(!here&&!(sameTrip&&scene.pending)){
      // A previous click in the house may still be walking. Its last frames must not reclaim the visit.
      if(fromHouse){
        const stopped=server.dispatch({type:'stop',request_id:'house-stop-'+randomUUID()});
        if(stopped.error)return {status:'unavailable'};
        supersededManual=manualRequest;
      }
      visit=store.goRoom('desktop','bell-'+randomUUID(),now,undefined,{basis:r.id});
      if(visit.target!=='desktop'||!visit.scene?.pending||visit.scene.error)return {status:'unavailable'};
    }
    store.hearOwnerBell(visit.id,now);
    return here?{status:'here'}:{status:'returning',routeId:visit.id};
  }
  function close(){
    closed=true;unsubscribe();if(validWindow())win.destroy();server?.closeAllConnections();server?.close();
    for(const name of handlers)ipcMain.removeHandler(name);
  }
  return {start,open,summon,presence,claimKnock,close};
};
