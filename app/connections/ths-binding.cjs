const fs=require('node:fs');
const path=require('node:path');
function accountFile(root){return path.join(root,'private/connections/tonghuashun-binding.json');}
function read(file){
  try{return JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''));}
  catch(e){if(e.code==='ENOENT')return null;throw e;}
}
function pin(root,id){
  const target=accountFile(root);
  fs.mkdirSync(path.dirname(target),{recursive:true});
  try{fs.writeFileSync(target,JSON.stringify({accountId:id}),{flag:'wx',mode:0o600});}
  catch(e){if(e.code!=='EEXIST')throw e;if(read(target)?.accountId!==id)throw Error('ths_comment_account_changed');}
  return id;
}
function expected(root){
  const pinned=read(accountFile(root));
  if(pinned){
    if(!/^[1-9]\d*$/.test(pinned.accountId))throw Error('ths_binding_invalid');
    return pinned.accountId;
  }
  const old=read(path.join(root,'private/connections/tonghuashun-status.json'));
  return old?.authenticated===true&&old.state==='online'&&/^[1-9]\d*$/.test(old.accountId)?pin(root,String(old.accountId)):null;
}
function confirm(root,id){
  const prior=expected(root);
  if(typeof id!=='string'||!/^[1-9]\d*$/.test(id)||prior&&prior!==id)throw Error('ths_comment_account_changed');
  return prior??pin(root,id);
}
// Old profiles pinned the paper account in two readbacks. New profiles first
// bind it when the owner uses the simulated exchange, independently of login.
async function paperAccount(root,communityId,discover){
  const folder=path.join(root,'private/connections/tonghuashun-paper'),f=path.join(folder,'binding.json');
  const saved=read(f);
  if(saved){
    if(saved.communityId!==communityId)throw Error('ths_comment_account_changed');
    if(!/^\d+$/.test(saved.account)||!Array.isArray(saved.markets)||!saved.markets.length)throw Error('paper_account_unavailable');
    return saved;
  }
  const legacyFunds=read(path.join(root,'private/ths-paper-read.json'));
  const oldNumber=legacyFunds?.result?.qryzijin?.result?.data?.zjzh;
  const oldMarkets=read(path.join(root,'private/ths-paper-identity.json'))?.markets;
  if(oldNumber&&oldMarkets?.length)return {account:String(oldNumber),markets:oldMarkets};
  const {account,markets}=await discover();
  if(!/^\d+$/.test(account)||!Array.isArray(markets)||!markets.length)throw Error('paper_account_unavailable');
  if(oldNumber&&String(oldNumber)!==account)throw Error('paper_account_changed');
  const binding={communityId,account,markets};
  fs.mkdirSync(path.dirname(folder),{recursive:true});
  const stage=fs.mkdtempSync(folder+'-'),tmp=path.join(stage,'binding.json');
  try{
    fs.writeFileSync(tmp,JSON.stringify(binding),{flag:'wx',mode:0o600});
    // A completed nonempty directory cannot be overwritten by a competing enrollment.
    try{fs.renameSync(stage,folder);}catch(e){
      const winner=read(f);
      if(!winner)throw e;
      if(winner.communityId!==communityId||winner.account!==account)throw Error('paper_account_changed');
      return winner;
    }
  }finally{if(fs.existsSync(stage)){fs.rmSync(tmp,{force:true});fs.rmdirSync(stage);}}
  return binding;
}
module.exports={expected,confirm,paperAccount};
