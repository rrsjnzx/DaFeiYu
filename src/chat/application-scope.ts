export type ApplicationSite='bilibili'|'tonghuashun'|'qq';
const sites:Record<ApplicationSite,RegExp>={
  bilibili:/B\s*站|哔哩|BV[0-9A-Za-z]{10}/i,
  tonghuashun:/同花顺|股吧|模拟(?:仓|盘|账户|交易)/,
  qq:/QQ/i,
};
const sitesIn=(clause:string)=>(Object.keys(sites) as ApplicationSite[]).filter(site=>sites[site].test(clause));
const onlyReading=/(?:只|仅)(?:读|看看|阅读|浏览|查看|看一下)|仅供阅读/;

// Untargeted clauses (especially a final “都不要发”) apply to every site.
// Isolate only unambiguous, named platform clauses in a mixed request.
export function siteOwnerText(text:string,site:ApplicationSite){
  if(sitesIn(text).length<2)return text;
  return text.split(/[，,。！？；;\n]|(?:但是|然后|再去|另外|而在|但在)(?=\s*(?:B站|哔哩|同花顺|股吧|QQ))/i).filter(clause=>{
    const named=sitesIn(clause);
    return !named.length||named.includes(site)||/(?:两站|两边|所有平台|各平台|两个平台)/.test(clause);
  }).join('，');
}
export function readOnlyFor(text:string,site?:ApplicationSite):boolean{
  if(site)return onlyReading.test(siteOwnerText(text,site));
  const named=sitesIn(text);
  return named.length>1?named.every(s=>readOnlyFor(text,s)):onlyReading.test(text);
}
