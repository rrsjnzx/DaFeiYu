import {join,resolve} from 'node:path';
import {mkdirSync,readFileSync} from 'node:fs';
import {createInterface} from 'node:readline/promises';
import {randomUUID} from 'node:crypto';
import {openConversation,profileMemory} from './session.mjs';
import {MemoryVault} from './src/chat/memory-vault.ts';
import {existingDeepSeekKey} from './src/chat/model.ts';

const userHome = process.env.DAFEIYU_HOME;
if (!userHome) throw Error('请通过安装后的 DaFeiYu.cmd 启动，或指定 DAFEIYU_HOME。');
const root = resolve(userHome);
const profile = join(root,'private');
const command = process.argv[2] || 'chat';
if(command!=='migrate')mkdirSync(profile,{recursive:true});
if (!['chat','desktop','status','backup','restore','migrate','dsh','background'].includes(command)) throw Error('支持 chat、desktop、status、backup、restore、migrate、dsh、background。');

async function run() {
  if(command==='background'){
    const {ensureRuntime}=await import('./build/runtime/client.js');
    await ensureRuntime(root,'work');return;
  }
  if(command==='dsh'){
    const {manage}=await import('./dsh.mjs');
    console.log(JSON.stringify(await manage(root,process.argv.slice(3)),null,2));return;
  }
  const vault=new MemoryVault(root);
  if(command==='migrate'){
    const [copiedVault,id,destination]=process.argv.slice(3);
    if(!copiedVault||!id||!destination)throw Error('用法：migrate 备份库目录 完整备份编号 新资料目录');
    const source=MemoryVault.open(copiedVault);
    console.log('换机资料已准备 '+source.restore(id,resolve(destination),'migration').destination);
    return;
  }
  if (command==='backup') {
    const saved=await vault.capture('manual');
    console.log('备份编号 '+saved.id);
    return;
  }
  if (command==='restore') {
    if (!process.argv[3] || !process.argv[4]) throw Error('用法：restore 备份编号 新目录');
    const output=vault.restore(process.argv[3],resolve(process.argv[4]));
    console.log('独立恢复副本 '+output.destination);
    return;
  }
  const key=command==='chat'||command==='desktop' ? existingDeepSeekKey(root) : undefined;
  const memory = profileMemory(root);
  if (command==='status') {
    const edition=JSON.parse(readFileSync(new URL('./package.json',import.meta.url),'utf8')).version;
    console.log(JSON.stringify({edition,profile:root,memories:memory.entries().length,backups:vault.snapshotFiles().length}));
    memory.close();
    return;
  }
  const trial=await openConversation(root,key,memory);
  const terminal=createInterface({input:process.stdin,output:command==='desktop'?undefined:process.stdout});
  let ticking;
  const timer=setInterval(()=>{
    ticking??=trial.tick().catch(error=>console.error(error.message)).finally(()=>{ticking=undefined;});
  },1000);
  try {
    if(command==='desktop'){
      const {desktopSession}=await import('./desktop-session.mjs');
      await desktopSession(trial,terminal);
      return;
    }
    await textSession(trial,terminal);
  } finally {clearInterval(timer);terminal.close();await ticking;await trial.close();}
}

async function textSession(trial,terminal) {
  let seen=new Set();
  function printNotices(snapshot) {
    const fresh=snapshot.notices.filter(n=>!n.observedAt&&!seen.has(n.id));
    if (!fresh.length) return;
    for(const n of fresh) {seen.add(n.id);console.log('\n大肥鱼　'+n.output.reply);}
    trial.observe(fresh.map(n=>n.id));
  }
  const stop=trial.subscribe(printNotices);
  console.log('大肥鱼在这里。输入 /退出 结束本次聊天。');
  try {
    printNotices(trial.snapshot());
    for await (const line of terminal) {
      const text=line.trim();
      if (!text) continue;
      if (text==='/退出') break;
      const snapshot=await trial.send(randomUUID(),text);
      const turn=snapshot.turns.at(-1);
      if (turn?.output?.reply) console.log('大肥鱼　'+turn.output.reply);
      else console.error('这次对话没有完成。'+(turn?.error || '未收到回复'));
    }
  } finally {stop();}
}
try {await run();} catch(error) {console.error(error.message);process.exitCode=1;}
