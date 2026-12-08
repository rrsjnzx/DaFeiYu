const {ipcMain} = require('electron');
const {randomUUID} = require('node:crypto');
const fs = require('node:fs/promises');
const disk = require('node:fs');
const path = require('node:path');

function mountSummon(window,panel,folder,isPanel,show) {
  const native=window.webContents,session=native.session;
  const preload=session.registerPreloadScript({type:'frame',filePath:path.join(__dirname,'composer-preload.cjs')});
  const liveBody=event=>{
    if(event.sender!==native||event.senderFrame!==native.mainFrame)return false;
    const u=new URL(event.senderFrame.url);
    return u.protocol==='http:'&&['127.0.0.1','localhost','[::1]'].includes(u.hostname);
  };
  async function endpoint(){
      const data=JSON.parse(await fs.readFile(path.join(folder,'service.json'),'utf8'));
      if(!Number.isInteger(data.port)||data.port<=0||data.port>65535||!/^[0-9a-f]{64}$/.test(data.token))throw Error('work_service_offline');
      return data;
  }
  async function call(action,args){
    const post=async()=>{
      const {token,port}=await endpoint();
      const response=await fetch('http://127.0.0.1:'+port+'/work',{method:'POST',redirect:'error',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
        body:JSON.stringify({channel:'local',action,args}),signal:AbortSignal.timeout(150000)});
      if(response.status===403)throw Error('work_service_replaced');
      return response;
    };
    let res;
    try{res=await post();}catch(e){
      if(e.name==='TimeoutError')throw e;
      const {ensureRuntime}=await import('../../build/runtime/client.js');
      await ensureRuntime(path.resolve(folder,'../..'),'work');
      res=await post();
    }
    const data=await res.json();
    if(!res.ok)throw Error(data.error||'character_response_interrupted');
    return data.result;
  }
  const dialog=path.join(folder,'companion-dialog'),queue=path.join(dialog,'queued');
  const uuid=id=>typeof id==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id);
  function submission(id){if(!uuid(id))throw Error('invalid_turn');return path.join(dialog,'submissions',id);}
  function readOrigin(id){try{return JSON.parse(disk.readFileSync(path.join(submission(id),'origin.json'),'utf8'));}catch(e){if(e.code==='ENOENT')return;throw e;}}
  function saveOrigin(id,origin,files=[]){
    const dir=submission(id);
    if(files.length>4)throw Error('attachment_limit');
    let total=0;
    const checked=files.map(({kind,name,bytes},i)=>{
      if(!['file','image'].includes(kind)||typeof name!=='string'||!ArrayBuffer.isView(bytes))throw Error('attachment_invalid');
      const data=Buffer.from(bytes.buffer,bytes.byteOffset,bytes.byteLength);
      if((total+=data.length)>10000000)throw Error('attachment_limit');
      const label=name.replace(/[<>:"/\\|?*\x00-\x1f]/g,'_').slice(0,120).replace(/[ .]+$/u,'')||'file';
      return {kind,label,file:(i+1)+'-'+label,data};
    });
    if(checked.length)disk.mkdirSync(path.join(dir,'files'),{recursive:true});
    else disk.mkdirSync(dir,{recursive:true});
    for(const f of checked)disk.writeFileSync(path.join(dir,'files',f.file),f.data,{flag:'wx'});
    const meta={...origin,files:checked.map(({data,...f})=>f)};
    disk.writeFileSync(path.join(dir,'origin.json'),JSON.stringify(meta),{flag:'wx'});
    return meta;
  }
  ipcMain.handle('fish-work:composer',(event,id,text,draft)=>{
    if(!liveBody(event)||panel.isDestroyed()||panel.isLoadingMainFrame()||!panel.getURL().startsWith('file:')||!uuid(id)||typeof text!=='string'||!text.trim()||text.length>4000)return false;
    if(!draft?.screen||typeof draft.screen.id!=='string'||!/^\w[\w-]{0,99}$/.test(draft.screen.id)||!Array.isArray(draft.attachments))throw Error('draft_changed');
    const {title,running,id:sessionId,publicStep}=draft.screen;
    if(typeof title!=='string'||title.length>80||typeof running!=='boolean'||publicStep&&![publicStep.tool,publicStep.state].every(v=>typeof v==='string'&&/^[a-z0-9_.:-]{1,75}$/i.test(v)))throw Error('draft_changed');
    saveOrigin(id,{id,text,at:Date.now(),focus:null,screen:{title,running,publicStep},sessionId},draft.attachments);
    disk.mkdirSync(queue,{recursive:true});
    disk.writeFileSync(path.join(queue,id+'.json'),JSON.stringify({id}),{flag:'wx'});
    show(true);
    panel.send('fish-work:addressed',{id,text});
    return true;
  });
  ipcMain.handle('fish-work:composer-error',(event,message)=>{
    if(!liveBody(event)||panel.isDestroyed())return;
    const hint=String(message);
    const errors={inline_reference:'请把要给大肥鱼看的引用改为附加文件。',attachment_limit:'一次最多四份附件，合计 10 MB。',text_limit:'这段文字超过 4000 字，可以把长材料作为文件附上。'};
    show(true);panel.send('fish-work:input-error',(Object.entries(errors).find(([key])=>hint.includes(key))?.[1]??'草稿或附件尚未就绪，请稍后再发。')+'原草稿还在。');
  });
  ipcMain.handle('fish-work:companion',async(event,action,...args)=>{
    if(!isPanel(event))throw Error('Invalid view request');
    if(action==='open')return show(args[0]===true);
    if(action==='draft-origin'){
      try{return JSON.parse(disk.readFileSync(path.join(dialog,'retry.json'),'utf8'));}
      catch(e){if(e.code==='ENOENT')return null;throw e;}
    }
    if(action==='draft'){
      const file=path.join(folder,'companion-dialog','unsent.txt');
      if(args.length){
        if(typeof args[0]!=='string'||args[0].length>4000)throw Error('Invalid draft');
        disk.mkdirSync(path.dirname(file),{recursive:true});
        if(args[0]){const swap=file+'.'+randomUUID()+'.tmp';disk.writeFileSync(swap,args[0],'utf8');disk.renameSync(swap,file);}
        else disk.rmSync(file,{force:true});
        const retry=args[1],retryFile=path.join(dialog,'retry.json');
        if(retry&&uuid(retry.id)&&(!retry.previous||uuid(retry.previous))&&retry.text===args[0]){
          const temp=retryFile+'.'+randomUUID()+'.tmp';disk.writeFileSync(temp,JSON.stringify(retry),{flag:'wx'});disk.renameSync(temp,retryFile);
        }else disk.rmSync(retryFile,{force:true});
        return;
      }
      try{return disk.readFileSync(file,'utf8').slice(0,4000);}catch(e){if(e.code==='ENOENT')return '';throw e;}
    }
    if(action==='history')return call('summon-history',[]);
    if(action==='notices')return call('summon-notices',args);
    if(action==='pending')return disk.existsSync(queue)?disk.readdirSync(queue).filter(n=>uuid(n.slice(0,-5))&&n.endsWith('.json')).map(n=>readOrigin(n.slice(0,-5))).filter(Boolean).sort((a,b)=>a.at-b.at).map(({id,text})=>({id,text})):[];
    if(action==='send'){
      const [id,text,focus,previous]=args,marker=path.join(queue,uuid(id)?id+'.json':'invalid');
      let origin=readOrigin(id);
      if(origin&&origin.text!==text)throw Error('character_request_identity_changed');
      if(typeof text!=='string'||!text.trim()||text.length>4000)throw Error('invalid_turn');
      if(!origin&&previous){
        const old=readOrigin(previous);
        if(!old||old.text!==text)throw Error('character_request_identity_changed');
        origin={...old,id,sourceId:old.sourceId??previous,at:Date.now()};
        disk.mkdirSync(submission(id),{recursive:true});
        disk.writeFileSync(path.join(submission(id),'origin.json'),JSON.stringify(origin),{flag:'wx'});
      }
      if(!origin){
      const endpoint=new URL(native.getURL());
      const local=endpoint.protocol==='http:'&&['localhost','127.0.0.1','[::1]'].includes(endpoint.hostname);
      const screen=!args[2]&&local?await native.executeJavaScriptInIsolatedWorld(141,[{code:`(()=>{
        const card=document.querySelector('[data-composer-card]');if(!card)return null;
        const label=document.querySelector('header nav [class*=crumbCurrent]');
        const id=document.documentElement.dataset.fishDshSession;
        const last=Array.from(document.querySelectorAll('[data-conversation-scroll] [data-tool][data-state]')).at(-1);
        const publicStep=last&&[last.dataset.tool,last.dataset.state].every(s=>/^[a-z0-9_.:-]{1,75}$/i.test(s))?{tool:last.dataset.tool,state:last.dataset.state}:undefined;
        return {id:id&&/^[a-z0-9_-]{1,100}$/i.test(id)?id:undefined,title:(label?.textContent||'').trim().slice(0,80),running:[...card.querySelectorAll('button[aria-label]')].some(b=>/停止|中止|stop|interrupt/i.test(b.getAttribute('aria-label'))),publicStep};
      })()`}]).catch(()=>null):null;
      origin=saveOrigin(id,{id,text,at:Date.now(),focus:focus??null,screen:screen&&{title:screen.title,running:screen.running,publicStep:screen.publicStep},sessionId:screen?.id??null});
      }
      try {return await call('summon',[id,text,origin.focus,origin.screen,origin.sessionId]);}
      finally {disk.rmSync(marker,{force:true});}
    }
    throw Error('Invalid conversation request');
  });
  return ()=>{
    session.unregisterPreloadScript(preload);
    ipcMain.removeHandler('fish-work:composer');ipcMain.removeHandler('fish-work:composer-error');ipcMain.removeHandler('fish-work:companion');
  };
}
module.exports={mountSummon};
