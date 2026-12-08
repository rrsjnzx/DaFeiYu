export type RecallStrength={id:string;importance:number;stabilityDays:number;lastUsedAt:string;uses:number};
export function validateRecallTool(value:{name:'memory.recall';query:string}){
  if(Object.keys(value).some(k=>!['name','query'].includes(k))||typeof value.query!=='string'||!value.query.trim()||value.query.length>200||/[\x00-\x1f\x7f]/.test(value.query))throw Error('memory_recall_query_invalid');
  return value;
}
export function recallTerms(query:string){
  const words=query.toLowerCase().match(/[a-z0-9_]{2,}|[\p{Script=Han}]+/gu)??[];
  return [...new Set(words.flatMap(word=>{
    const chars=[...word];
    return /\p{Script=Han}/u.test(word)&&chars.length>1?chars.slice(1).map((next,i)=>chars[i]+next):[word];
  }))];
}
export function memoryRelevance(query:string,text:string){
  const grams=recallTerms(query);
  const hay=text.toLowerCase();return grams.length?grams.filter(g=>hay.includes(g)).length/Math.sqrt(grams.length):0;
}
export function memoryStrength(entry:{id:string;zone:string;at:string;kind?:string},saved?:RecallStrength):RecallStrength{
  return saved??{id:entry.id,importance:entry.zone==='experience'?.95:entry.kind==='interest'?.65:.45,stabilityDays:entry.zone==='experience'?90:entry.kind==='interest'?30:7,lastUsedAt:entry.at,uses:0};
}
export function retrievability(state:RecallStrength,now=Date.now()){
  const days=Math.max(0,now-Date.parse(state.lastUsedAt))/86400000;
  return (1+days/Math.max(.1,state.stabilityDays))**-.8;
}
export function recallScore(query:string,entry:{text:string},state:RecallStrength,now=Date.now()){
  return 3*memoryRelevance(query,entry.text)+state.importance+retrievability(state,now);
}
export function strengthen(state:RecallStrength,at:string):RecallStrength{
  if(Date.parse(at)<=Date.parse(state.lastUsedAt))return state;
  return {...state,lastUsedAt:at,uses:state.uses+1,stabilityDays:Math.min(3650,state.stabilityDays*(1+.35*(1-retrievability(state,Date.parse(at))))+1)};
}

// Long originals remain available in the cabinet. The prompt receives exact
// slices with offsets, including the passage closest to the current question.
export function archiveExcerpt(text:string,query:string,budget=4000){
  if(text.length<=budget)return {text,truncated:false};
  const head=Math.floor(budget/4),tail=text.length-head,width=budget-2*head,span=tail-head-width,stride=Math.max(1,Math.floor(width/4));
  let best=head+Math.floor(span/2),bestScore=0;
  const terms=recallTerms(query),middle=(head+tail)/2;
  for(let n=head;n<=tail-width+stride;n+=stride){
    const start=Math.min(n,tail-width),sample=text.slice(start,start+width).toLowerCase();
    const score=terms.reduce((total,word)=>total+Number(sample.includes(word)),0);
    if(score>bestScore||score===bestScore&&Math.abs(start+width/2-middle)<Math.abs(best+width/2-middle)){best=start;bestScore=score;}
  }
  return {text:text.slice(0,head),passage:{offset:best,text:text.slice(best,best+width)},ending:text.slice(tail),endingOffset:tail,length:text.length,truncated:true};
}
