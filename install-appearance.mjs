import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';

// Import the two files the user obtained from their respective rights holders.
// Only extracts the known model archive and executes the pinned Cubism SDK.
const [archive,core]=process.argv.slice(2);
const root=process.env.DAFEIYU_HOME;
if(!root||!archive||!core)throw Error('请选择作者的模型 ZIP 和 Cubism Core 文件。');
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const sources=JSON.parse(await fs.readFile(new URL('./assets/live2d/sources.json',import.meta.url),'utf8'));
if(hash(await fs.readFile(archive))!==sources.model.sha256)throw Error('模型压缩包校验不符，请选择说明中链接的原始版本。');
const engine=await fs.readFile(core);
if(hash(engine)!=='25ae938cb4fe282ce189b357bcc97e603d1e1f7ec78bf04150d401c23cdc792f')throw Error('该 Cubism Core 版本与此模型不匹配。');
const target=path.join(root,'appearance');
await fs.mkdir(root,{recursive:true});
const staging=await fs.mkdtemp(path.join(root,'.appearance-'));
try{
  execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',
    "Add-Type -AssemblyName System.IO.Compression.FileSystem; [IO.Compression.ZipFile]::ExtractToDirectory($env:DAFEIYU_MODEL_ARCHIVE,$env:DAFEIYU_MODEL_STAGE,[Text.Encoding]::UTF8)"],
    {windowsHide:true,stdio:'pipe',env:{...process.env,DAFEIYU_MODEL_ARCHIVE:path.resolve(archive),DAFEIYU_MODEL_STAGE:staging}});
  const modelDir=path.join(staging,'DeepSeek-chan');
  for(const item of sources.model.files){
    if(hash(await fs.readFile(path.join(modelDir,item.file)))!==item.sha256)throw Error('解包后的模型资料不完整。');
  }
  await fs.writeFile(path.join(staging,'live2dcubismcore.min.js'),engine);
  if(await fs.stat(target).catch(()=>null)){
    // Reimporting the same supported version only repairs its verified files.
    await fs.cp(modelDir,path.join(target,'DeepSeek-chan'),{recursive:true});
    await fs.copyFile(path.join(staging,'live2dcubismcore.min.js'),path.join(target,'live2dcubismcore.min.js'));
  }else await fs.rename(staging,target);
  console.log('已在本机启用 DeepSeek-chan Live2D。');
}finally{
  if(path.dirname(staging)===root&&path.basename(staging).startsWith('.appearance-'))await fs.rm(staging,{recursive:true,force:true});
}
