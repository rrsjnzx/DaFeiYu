import {randomUUID} from 'node:crypto';

// The installed text client and desktop client use the same EmotionTrial.
// Only visible messages cross this private parent/child pipe.
export async function desktopSession(trial,input) {
  const write=packet=>process.stdout.write(JSON.stringify(packet)+'\n');
  let last='';
  function update(snapshot) {
    const rows=snapshot.turns.flatMap(turn=>[
      {id:turn.id,at:turn.at,who:'你',text:turn.input},
      ...(turn.output?.reply ? [{id:turn.id+'-reply',at:turn.finishedAt,who:'大肥鱼',text:turn.output.reply}]
        : ['cancelled','failed','interrupted'].includes(turn.state) ? [{id:turn.id+'-result',at:turn.finishedAt??turn.at,who:'',text:turn.state==='cancelled'?'这条已停止。':'这一句没有完成，可重新发送。'}] : [])
    ]);
    for(const notice of snapshot.notices)rows.push({id:notice.id,at:notice.at,who:'大肥鱼',text:notice.output.reply});
    rows.sort((a,b)=>a.at.localeCompare(b.at));
    const turn=snapshot.turns.at(-1);
    const problem=turn?.error?.includes('model_http_402')?'模型账户余额不足，补充余额后可以再发。':'';
    const packet={type:'chat',busy:snapshot.busy,problem,rows,notices:snapshot.notices.filter(item=>!item.observedAt).map(item=>item.id)};
    const encoded=JSON.stringify(packet);
    if(encoded!==last){last=encoded;process.stdout.write(encoded+'\n');}
  }
  const unsubscribe=trial.subscribe(update);
  let sending;
  try {
    update(trial.snapshot());
    for await(const line of input){
      try {
        const request=JSON.parse(line);
        if(request.type==='close')break;
        if(request.type==='cancel'){trial.cancel();continue;}
        if(request.type==='displayed'){trial.observe(request.ids);continue;}
        if(request.type!=='send'||typeof request.text!=='string'||!request.text.trim()||request.text.length>4000)throw Error('请输入 1 至 4000 字。');
        if(sending)throw Error('请等她答完，或点停止。');
        sending=trial.send(randomUUID(),request.text).catch(error=>write({type:'error',text:error.message})).finally(()=>{sending=undefined;});
      } catch(error){write({type:'error',text:error.message});}
    }
  } finally {unsubscribe();trial.cancel();await sending;}
}
