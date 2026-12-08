// Recover omitted separators between complete object members, including a
// missing opening quote on a known top-level handoff key (name":value).
// No values, key names or closing brackets are invented; truncation fails.
// Keeping every original scalar avoids a model paraphrasing execution facts.
export function parseHandoffObject(text:string){
  const start=text.indexOf('{'),end=text.lastIndexOf('}');
  if(start<0||end<start||/\[\s*$/.test(text.slice(0,start))||text.slice(end+1).includes('{')||/^\s*\]/.test(text.slice(end+1)))
    throw Error('dsh_handoff_invalid');
  let source=text.slice(start,end+1),at=0,repairs=0;
  const fail=():never=>{throw Error('dsh_handoff_invalid');};
  const space=()=>{while(/\s/.test(source[at]??'')&&at<source.length)at++;};
  const string=(allowRawLayout=false)=>{
    const begin=at;
    if(source[at++]!=='"')return fail();
    let hasRawLayout=false;
    while(at<source.length){
      const c=source[at++];
      if(c==='\\'){
        if(/[\n\r\t]/.test(source[at]??''))return fail();
        at++;
        continue;
      }
      if(c==='"'){
        let token=source.slice(begin,at);
        if(hasRawLayout){
          // JSON needs escaped layout characters on the wire. The decoded report keeps them verbatim.
          token=token.replace(/[\n\r\t]/g,char=>JSON.stringify(char).slice(1,-1));
          source=source.slice(0,begin)+token+source.slice(at);
          at=begin+token.length;
        }
        try{return JSON.parse(token) as string;}catch{return fail();}
      }
      if(allowRawLayout&&(c==='\n'||c==='\r'||c==='\t'))hasRawLayout=true;
    }
    return fail();
  };
  const value=(depth=0):void=>{
    if(depth>64)fail();space();const c=source[at];
    if(c==='"'){string(true);return;}
    if(c==='{'){
      at++;space();const keys=new Set<string>();if(source[at]==='}'){at++;return;}
      while(at<source.length){
        space();
        // With the comma present, a producer can still omit a known key's
        // opening quote. Repair only at the member boundary, never in its value.
        if(depth===0&&repairs<4&&/^(?:emotion|reply|status|summary|details|delivery|artifacts)"\s*:/.test(source.slice(at))){
          source=source.slice(0,at)+'"'+source.slice(at);repairs++;
        }
        const key=string();if(keys.has(key))fail();keys.add(key);space();if(source[at++]!==':')fail();
        value(depth+1);space();if(source[at]==='}'){at++;return;}
        if(source[at]===','){at++;continue;}
        if(repairs<4){
          const bare=/^([A-Za-z_][A-Za-z_0-9]*)"\s*:/.exec(source.slice(at));
          const knownKey=depth===0&&bare&&['emotion','reply','status','summary','details','delivery','artifacts'].includes(bare[1]!);
          const separator=source[at]==='"'?',':knownKey?',"':null;
          if(separator){source=source.slice(0,at)+separator+source.slice(at);repairs++;at++;continue;}
        }
        fail();
      }return fail();
    }
    if(c==='['){
      at++;space();if(source[at]===']'){at++;return;}
      while(at<source.length){value(depth+1);space();if(source[at]===']'){at++;return;}if(source[at++]!==',')fail();}
      return fail();
    }
    const literal=/^(?:true|false|null|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?)/.exec(source.slice(at));
    if(!literal)fail();at+=literal![0].length;
  };
  value();space();if(at!==source.length)fail();
  try{return JSON.parse(source);}catch{return fail();}
}
