// A question inside quoted speech or a face belongs to the surrounding sentence.
export function speechLines(text){
 const clauses=String(text).trim().match(/(?:“[^”\n]*”|「[^」\n]*」|（[^）\n]*）|\([^()\n]*\)|[^。！？!?\r\n])+(?:[。！？!?]+[…～~]*)?|[。！？!?]+/gu)??[];
 const rows=[];
 for(const clause of clauses){
   const words=clause.trim();
   if(!words)continue;
   const previous=rows.at(-1);
   if(previous&&/^[（(][^（）()\p{Script=Han}]+[）)]$/u.test(words)&&Array.from(previous+words).length<=64){
     rows[rows.length-1]+=words;
     continue;
   }
   const chars=Array.from(words);
   while(chars.length>64){
     const pause=chars.slice(0,64).findLastIndex(c=>/[，、；：,;:\s]/u.test(c));
     rows.push(chars.splice(0,pause>=24?pause+1:64).join(''));
   }
   rows.push(chars.join(''));
 }
 return rows;
}
export function createSpeech(show,schedule=setTimeout,clear=clearTimeout){
 let timer,lines=[];
 const next=()=>{const line=lines.shift();show(line??'');if(line)timer=schedule(next,Math.min(6500,Math.max(2800,Array.from(line).length*110)));};
 return {say(text,opening=false){
   clear(timer);
   const words=String(text).trim();
   lines=opening&&words&&Array.from(words).length<=64?[words]:speechLines(words);
   next();
 },stop(){clear(timer);lines=[];show('');}};
}
