// Current implementation support shared by plans and simulated execution.
export const PAPER_CAPABILITIES = Object.freeze({
  id:'ths-paper-sh60-sz00-balance-v2', simulationOnly:true,
  stockPrefixes:Object.freeze({SH:Object.freeze(['60']),SZ:Object.freeze(['00'])}),
  lotSize:100, maxQuantity:Number.MAX_SAFE_INTEGER, maxNotional:null, priceDecimals:2,
});
export function supportsPaperStock(market:string,code:string):boolean {
  if(typeof code!=='string'||!/^\d{6}$/.test(code))return false;
  return (market==='SH'||market==='SZ') && PAPER_CAPABILITIES.stockPrefixes[market].some(prefix=>code.startsWith(prefix));
}
export function paperOrderIssue(
  market:string,code:string,quantity:number,price:number,maxNotional:number|null=PAPER_CAPABILITIES.maxNotional,
):'paper_stock_not_supported'|'paper_order_limit'|null {
  if(!supportsPaperStock(market,code))return 'paper_stock_not_supported';
  const scale=10**PAPER_CAPABILITIES.priceDecimals;
  if((maxNotional!==null&&(!Number.isFinite(maxNotional)||maxNotional<=0))||
    !Number.isSafeInteger(quantity)||quantity<PAPER_CAPABILITIES.lotSize||quantity>PAPER_CAPABILITIES.maxQuantity||quantity%PAPER_CAPABILITIES.lotSize||
    !Number.isFinite(price)||price<=0||Math.abs(price*scale-Math.round(price*scale))>1e-7||
    !Number.isSafeInteger(Math.round(price*scale)*quantity)||(maxNotional!==null&&price*quantity>maxNotional))return 'paper_order_limit';
  return null;
}
export function paperCapabilitiesContext() {
  return '\n当前模拟执行能力由宿主提供：'+JSON.stringify(PAPER_CAPABILITIES)
    +'。只读行情可研究其他股票，模拟执行目前支持沪深主板60/00股票。maxNotional:null表示没有额外测试金额上限，数量受真实模拟余额/可卖持仓及平台规则约束。可以自主选股，不要求主人点名。计划本身仍不下单；实际交易用paper.quote/place/cancel，重新检查当前价格、账号和资金；不自动重跑旧计划。';
}
