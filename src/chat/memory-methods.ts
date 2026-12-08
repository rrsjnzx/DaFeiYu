// Structured procedural knowledge remains ordinary memory, with source/version
// management delegated to PersonaMemory just like facts and reminders.
export type MethodContent={title:string;when:string;steps:string[];exceptions:string[]};
export type MethodProposal=MethodContent&{sourceIds:string[];replaceId:string|null};
export type LearnedMethod=MethodProposal&{id:string;zone:'ordinary';kind:'method';revision:number;at:string;jobId:string;status:'available'|'retired'};
const short=(x:unknown,n:number):x is string=>typeof x==='string'&&!!x.trim()&&x.length<=n&&!/[\x00-\x08\x0b-\x1f]/.test(x);
export function validMethod(m:unknown):m is MethodContent {
  const x=m as MethodContent;
  return !!x&&short(x.title,80)&&short(x.when,200)&&Array.isArray(x.steps)&&x.steps.length>0&&x.steps.length<=6&&x.steps.every(s=>short(s,180))&&Array.isArray(x.exceptions)&&x.exceptions.length<=4&&x.exceptions.every(s=>short(s,180));
}
export function methodText(m:MethodContent){return m.title+'：'+m.when+'；'+m.steps.join('；')+(m.exceptions.length?'。例外：'+m.exceptions.join('；'):'');}
export function methodScore(query:string,m:MethodContent){
  const chars=[...query.toLowerCase()],terms=new Set(chars.slice(0,-1).map((c,i)=>c+chars[i+1]).filter(g=>/[\p{L}\p{N}]/u.test(g)));
  const text=methodText(m).toLowerCase();return [...terms].reduce((n,t)=>n+Number(text.includes(t)),0);
}
