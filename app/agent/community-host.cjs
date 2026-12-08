// Private IPC transport for the existing encrypted THS session. No windows,
// HTTP control port or generic network actions. Trading uses only the fixed
// simulated exchange adapter and the existing durable order ledger.
const {app,session,safeStorage,net}=require('electron');
const path=require('node:path'),{pathToFileURL}=require('node:url');
const code=path.resolve(__dirname,'../..'),root=path.resolve(process.env.DAFEIYU_HOME||code);
app.setPath('userData',path.join(root,'private/electron'));app.disableHardwareAcceleration();
app.on('window-all-closed',()=>{});
process.on('disconnect',()=>app.quit());
app.whenReady().then(async()=>{
  const {TonghuashunCommunity}=await import(pathToFileURL(path.join(code,'build/connections/tonghuashun-community.js')).href);
  const ths=session.fromPartition('qq-community');
  ths.setPermissionRequestHandler((_webContents,_permission,reply)=>reply(false));
  ths.setPermissionCheckHandler(()=>false);
  const sessions=require('../connections/ths-session.cjs');
  sessions.upgradeOfficialRequests(ths);
  const reload=()=>sessions.restoreCookies(root,ths,safeStorage);
  const binding=require('../connections/ths-binding.cjs');
  const boundCommunity=()=>{
    const expectedUser=binding.expected(root);
    if(!expectedUser)throw Error('ths_login_required');
    return new TonghuashunCommunity({fetcher:(...args)=>ths.fetch(...args),expectedUser,identity:async()=>{
      const actual=await require('./ths-identity.cjs')(ths,net.request);
      return binding.confirm(root,actual);
    }});
  };
  let busy=false;
  process.on('message',async m=>{
    if(!m||typeof m.id!=='string')return;
    if(busy){process.send?.({id:m.id,error:'ths_ipc_busy',submitted:false});return;}
    busy=true;
    try{
      let result;
      const community=m.action==='role-avatar'&&m.platform!=='tonghuashun'?null:boundCommunity();
      if(m.action!=='role-avatar')try{await reload();}catch{throw Object.assign(Error('ths_session_unavailable'),{submitted:false});}
      if(m.action==='role-avatar')result=await require('./role-avatar.cjs')(root,m,ths,community,reload);
      else if(m.action==='account')result=await community.identity();
      else if(['paper-account','paper-quote','paper-place','paper-cancel','paper-verify'].includes(m.action)){
        const {TonghuashunPaperConnection,PaperLedger}=await import(pathToFileURL(path.join(code,'build/connections/tonghuashun-paper.js')).href);
        const seat=await binding.paperAccount(root,binding.expected(root),async()=>{
          await community.identity();
          return require('./paper-session.cjs')(ths,async({identity,snapshot})=>{
            await community.identity();
            return {account:String(snapshot.result.qryzijin.result.data.zjzh),markets:identity.markets};
          });
        }).catch(error=>{throw Object.assign(error,{submitted:false});});
        const markets=seat.markets.flatMap(m=>{const match=/^(沪A|深A)\s+([A-Z0-9]+)$/.exec(m.label);return match?[{market:match[1]==='沪A'?'SH':'SZ',code:m.value,shareholder:match[2]}]:[];});
        const sessionStamp=async()=>JSON.stringify((await ths.cookies.get({url:'https://mncg.10jqka.com.cn/'})).map(c=>[c.name,c.value]).sort());
        let acceptedSession=await sessionStamp();
        const paper=new TonghuashunPaperConnection({account:seat.account,markets,ledger:new PaperLedger(path.join(root,'private/paper-ledger')),fetcher:ths.fetch.bind(ths),maxWrites:m.action==='paper-place'||m.action==='paper-cancel'?1:0,assertSession:async()=>{if(await sessionStamp()!==acceptedSession)throw Error('paper_session_changed');}});
        try{
        try{result=await paper.snapshot();}catch(e){
          // The community SSO can outlive the virtual exchange session. Restore
          // that specific session, then verify its bound account from funds.
          if(!['paper_query_failed','paper_rejected_-1','paper_transport_failed','paper_http_failed','invalid_json'].includes(e.code))throw e;
          try {await require('./paper-session.cjs')(ths);}catch(entryError){
            if(['paper_session_entry_missing','paper_session_entry_mismatch'].includes(entryError.message))await community.identity();
            throw entryError;
          }
          acceptedSession=await sessionStamp();result=await paper.snapshot();
        }
        if(m.action==='paper-quote')result=await paper.quote(m.market,m.stock,m.side);
        else if(m.action==='paper-place')result=await paper.place(m.operationId,m.input,m.grantId,m.ownerText);
        else if(m.action==='paper-cancel')result=await paper.cancel(m.operationId,m.target);
        else if(m.action==='paper-verify')result=await paper.verify(m.operationId,m.confirmedOrderId);
        }
        finally{paper.stop();}
      }
      else if(m.action==='target')result=await community.target(m.stock,m.postId,m.feedPage??1);
      else if(m.action==='comments')result=await community.comments(m.target,m.page,m.queryType??1,m.rootId);
      else if(m.action==='publish')result=await community.publishComment(m.target,m.text,m.thread);
      else if(m.action==='observe')result=await community.observe(m.target,m.commentId,m.text,m.thread);
      else throw Error('ths_ipc_action_invalid');
      process.send?.({id:m.id,result});
    }catch(e){process.send?.({id:m.id,error:/^[a-z0-9_-]+$/.test(e.message)?e.message:'ths_ipc_failed',...(e.submitted===false?{submitted:false}:{})});}
    finally{busy=false;}
  });
  process.send?.({ready:true});
}).catch(()=>{process.send?.({error:'ths_session_unavailable'});app.exit(1);});
