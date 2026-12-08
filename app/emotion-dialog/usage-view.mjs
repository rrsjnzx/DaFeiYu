export function usageText(v){
 if(!v)return '模型额度暂未读取';
 const b=v.balance,t=v.today,amount=n=>n.toFixed(4),wallet=b.wallets.map(w=>`${w.currency} ${w.total}`).join(' / ');
 const cost=t.estimatedCny,range=amount(cost.min)===amount(cost.max)?amount(cost.min):`${amount(cost.min)}—${amount(cost.max)}`;
 return `API账户余额：${wallet||'未知'}${b.stale?'（上次记录，待刷新）':''}${b.available===false?' · 余额不足':''}\n`+
  (b.checkedAt?`查于 ${new Date(b.checkedAt).toLocaleString('zh-CN')}\n`:'')+(b.error?'查询暂未成功，未将余额记为零。\n':'')+
  `本程序今日 ${t.calls} 次 / ${t.tokens.toLocaleString()} tokens\n累计 ${v.total.calls} 次 / ${v.total.tokens.toLocaleString()} tokens\n`+
  `今日可计价部分估算 ¥${range}${t.unpricedCalls?'；'+t.unpricedCalls+' 次旧记录缺计价信息':''}${t.unknownCalls?'；'+t.unknownCalls+' 次用量未回报':''}。\n账户余额含其他共用程序消费，估算不是账单，不含 Search/Fetch 等工具费。`+(v.readErrors.length?'\n部分账本暂不可读，统计不完整。':'');
}
