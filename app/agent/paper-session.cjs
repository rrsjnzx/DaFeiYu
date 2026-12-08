const {BrowserWindow}=require('electron');
// Re-enter the existing user's default simulated exchange through its SSO link.
// This only loads the official login/market pages; it never submits an order.
module.exports=async function restorePaperEntry(accountSession,inspect){
  const w=new BrowserWindow({show:false,webPreferences:{session:accountSession,nodeIntegration:false,contextIsolation:true,sandbox:true}});
  try{
    await w.loadURL('https://moni.10jqka.com.cn/');
    let target;
    for(let i=0;i<10;i++){
      const links=await w.webContents.executeJavaScript(`(()=>{document.querySelector('a.xzjrjyq[title="进入交易区"]')?.click();return Array.from(document.querySelectorAll('a')).filter(a=>a.textContent.trim()==='同花顺交易区').map(a=>a.href);})()`);
      const entries=[...new Set(links.filter(s=>{try{const u=new URL(s);return ['https:','http:'].includes(u.protocol)&&u.hostname==='moni.10jqka.com.cn'&&u.pathname==='/trade.php';}catch{return false;}}))];
      if(entries.length>1)throw Error('paper_session_entry_ambiguous');
      target=entries[0];
      if(target)break;await new Promise(r=>setTimeout(r,700));
    }
    if(!target)throw Error('paper_session_entry_missing');
    await w.loadURL(target.replace(/^http:\/\//,'https://'));
    let navigation=new URL(w.webContents.getURL());
    if(navigation.protocol==='http:'&&navigation.hostname==='mncg.10jqka.com.cn'){
      navigation.protocol='https:';await w.loadURL(navigation.href);navigation=new URL(w.webContents.getURL());
    }
    // The first enrollment needs the market options from the virtual exchange itself.
    if(inspect){
      if(!['moni.10jqka.com.cn','mncg.10jqka.com.cn'].includes(navigation.hostname))throw Error('paper_session_entry_mismatch');
      const exchange='https://mncg.10jqka.com.cn/cgiwt/index/index';
      await w.loadURL(exchange);
      const page=new URL(w.webContents.getURL());
      if(page.origin+page.pathname!==exchange)throw Error('paper_session_entry_mismatch');
      const identity=await w.webContents.executeJavaScript(`new Promise(resolve=>{
        const read=()=>({title:document.title,user:document.querySelector('#topUser')?.textContent?.trim()||'',
          markets:Array.from(document.querySelectorAll('#buydiv select[name="gddm"] option'),o=>({value:o.value,label:o.textContent.trim()}))});
        const finish=value=>{observer.disconnect();clearTimeout(timeout);resolve(value);};
        const check=()=>{const value=read();if(value.user&&value.markets.length)finish(value);};
        const observer=new MutationObserver(check),timeout=setTimeout(()=>finish(read()),12000);
        observer.observe(document.documentElement,{subtree:true,childList:true,characterData:true});check();
      })`);
      if(!identity.title.includes('虚拟交易所'))throw Error('paper_session_entry_mismatch');
      if(!identity.user)throw Error('paper_user_unavailable');
      if(!identity.markets.length)throw Error('paper_markets_unavailable');
      const origin=page.origin;
      const response=await accountSession.fetch(origin+'/cgiwt/delegate/updateclass/',{method:'POST',credentials:'include',redirect:'error',signal:AbortSignal.timeout(15000),
        headers:{'Content-Type':'application/x-www-form-urlencoded',Referer:exchange,Origin:origin},
        body:new URLSearchParams({type:'cmd_qu_chedan',updateClass:'qryzijin|'}).toString()});
      const text=await response.text();
      if(!response.ok||text.length>1000000)throw Error('paper_query_failed');
      const snapshot=JSON.parse(text);
      if(!/^\d+$/.test(String(snapshot?.result?.qryzijin?.result?.data?.zjzh??'')))throw Error('paper_funds_identity_unavailable');
      return await inspect({window:w,accountSession,identity,snapshot});
    }
    // SSO may finish on its own landing page; the subsequent funds response,
    // from the fixed simulation origin, remains the account identity check.
    if(['moni.10jqka.com.cn','mncg.10jqka.com.cn'].includes(navigation.hostname))return {url:navigation.origin+navigation.pathname,title:w.webContents.getTitle(),accountVerificationRequired:true};
    for(let i=0;i<20;i++){
      const u=new URL(w.webContents.getURL());
      if(u.origin==='https://mncg.10jqka.com.cn'&&u.pathname==='/cgiwt/index/index')return {url:u.origin+u.pathname,title:w.webContents.getTitle()};
      if(u.origin==='https://moni.10jqka.com.cn'&&u.pathname==='/trade.php'){
        const frames=await w.webContents.executeJavaScript(`Array.from(document.querySelectorAll('iframe,frame')).map(f=>f.src)`);
        if(frames.some(s=>{try{const f=new URL(s);return ['https:','http:'].includes(f.protocol)&&f.hostname==='mncg.10jqka.com.cn'&&f.pathname==='/cgiwt/index/index';}catch{return false;}}))return {url:u.origin+u.pathname,embeddedPaperFrame:true,title:w.webContents.getTitle()};
      }
      await new Promise(r=>setTimeout(r,500));
    }
    throw Error('paper_session_entry_mismatch');
  }finally{w.destroy();}
};
