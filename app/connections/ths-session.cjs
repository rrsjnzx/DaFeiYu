const fs=require('node:fs');
const path=require('node:path');
const allowed=domain=>domain==='10jqka.com.cn'||domain.endsWith('.10jqka.com.cn');
const cookieFile=root=>path.join(root,'private/ths-session.encrypted');

async function restoreCookies(root,session,safeStorage){
  const cookies=JSON.parse(safeStorage.decryptString(fs.readFileSync(cookieFile(root))));
  for(const c of cookies){
    const domain=c.domain.replace(/^\./,'');
    if(!allowed(domain)||(c.expirationDate&&c.expirationDate<Date.now()/1000))continue;
    await session.cookies.set({url:'https://'+domain+(c.path||'/'),name:c.name,value:c.value,domain:c.domain,path:c.path,
      secure:c.secure,httpOnly:c.httpOnly,sameSite:c.sameSite,...(c.expirationDate&&{expirationDate:c.expirationDate})});
  }
}
// Legacy links and scripts on the official pages still contain HTTP URLs.
function upgradeOfficialRequests(session){
  session.webRequest.onBeforeRequest({urls:['http://*/*']},(details,callback)=>{
    const url=new URL(details.url);
    if(details.method==='GET'&&(allowed(url.hostname)||url.hostname==='s.thsi.cn')){
      url.protocol='https:';callback({redirectURL:url.href});
    }else callback({cancel:true});
  });
}
module.exports={allowed,cookieFile,restoreCookies,upgradeOfficialRequests};
