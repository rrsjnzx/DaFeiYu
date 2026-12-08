import {execFile} from 'node:child_process';
import {randomBytes,randomUUID} from 'node:crypto';
import {existsSync} from 'node:fs';
import {mkdir,readFile,rename,rm,writeFile} from 'node:fs/promises';
import {createServer} from 'node:net';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';
import {qqBindings} from '../src/connections/qq-bindings.ts';
import {acquireProcessLock} from '../src/runtime/process-owner.ts';
import {readJson,saveJson} from '../src/chat/state.ts';
import {integrateQqProfile} from './prepare-qq-profile.mjs';

const code=resolve(fileURLToPath(new URL('..',import.meta.url)));
async function reservePort(){
  const server=createServer(socket=>socket.destroy());
  await new Promise<void>((done,fail)=>{server.once('error',fail);server.listen(0,'127.0.0.1',done);});
  return {port:(server.address() as {port:number}).port,close:()=>server.close()};
}
async function configure(){
  const [role,owner,option]=process.argv.slice(2);
  if(option?.startsWith('--')&&option!=='--onebot-native')throw Error('qq_transport_invalid');
  const archiveArg=option==='--onebot-native'?undefined:option;
  if(!process.env.DAFEIYU_HOME)throw Error('qq_setup_profile_required');
  if(!/^[1-9]\d{4,13}$/.test(role)||!/^[1-9]\d{4,13}$/.test(owner)||role===owner)throw Error('qq_pair_invalid');
  const root=resolve(process.env.DAFEIYU_HOME),folder=join(root,'private/napcat-v4.18.41');
  const settings=join(root,'private/connections');
  await mkdir(settings,{recursive:true});
  const lock=await acquireProcessLock(join(settings,'qq-setup.lock'));
  if(!lock)throw Error('qq_setup_in_progress');
  try{
    const existing=qqBindings(root),file=join(folder,'connection.json');
    const old=readJson<{owner:string;role:string;host:string}|null>(file,null);
    for(const pair of [existing,old])if(pair?.role&&(pair.role!==role||pair.owner!==owner))throw Error('qq_pair_belongs_to_another_profile');
    const binding=join(root,'private/connections/qq-bindings.json');
    const previous=readJson<{transport?:string}|null>(binding,null);
    const retiring=previous?.transport==='desktop-client'||previous?.transport==='qq-background';
    if(previous?.transport!==undefined&&!retiring&&previous.transport!=='onebot-native')throw Error('qq_transport_invalid');
    await mkdir(folder,{recursive:true});
    const runtime=join(folder,'runtime');
    if(!existsSync(join(runtime,'node.exe'))){
      const archives=archiveArg?[resolve(archiveArg)]:[
        join(code,'components/NapCatQQ-4.18.41/NapCat.Shell.Windows.Node.zip'),
        join(code,'releases/components/NapCatQQ-4.18.41/NapCat.Shell.Windows.Node.zip'),
        join(code,'components/qq-runtime-4.18.41.zip') // Frozen installers through 0.19.3.
      ];
      const archive=archives.find(file=>existsSync(file));
      if(!archive)throw Error('qq_component_required');
      const staged=join(folder,'stage-'+randomUUID());
      try{
        await promisify(execFile)('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',join(code,'scripts/install-qq-runtime.ps1'),'-Archive',archive,'-Destination',staged],{windowsHide:true});
        const module=join(staged,'napcat/napcat.mjs');
        await writeFile(module,integrateQqProfile(await readFile(module,'utf8')));
        await rename(staged,runtime);
      }finally{await rm(staged,{recursive:true,force:true});}
    }
    if(!old){
      const endpoint=await reservePort();
      try{
        const web=await reservePort();
        try{
          const token=randomBytes(32).toString('hex'),webToken=randomBytes(32).toString('hex'),host='127.0.0.1';
          const settings=join(folder,'state/config');
          saveJson(join(settings,'webui.json'),{host,port:web.port,token:webToken,autoLoginAccount:role,disableWebUI:false,accessControlMode:'whitelist',ipWhitelist:[host,'::1'],enableXForwardedFor:false});
          saveJson(join(settings,'onebot11_'+role+'.json'),{network:{httpServers:[],httpSseServers:[],httpClients:[],websocketServers:[{name:'companion-owner',enable:true,host,port:endpoint.port,token,messagePostFormat:'array',reportSelfMessage:false,enableForcePushEvent:true,debug:false,heartInterval:10000}],websocketClients:[],plugins:[]},enableLocalFile2Url:false});
          saveJson(file,{owner,role,host,port:endpoint.port,token,webPort:web.port,webToken});
        }finally{web.close();}
      }finally{endpoint.close();}
    }
    if(!previous||retiring)saveJson(binding,{...previous,role,owner,transport:'onebot-native',...(retiring&&{nativeResumeAt:Math.ceil(Date.now()/1000)*1000})});
    console.log(JSON.stringify({state:'configured',transport:'onebot-native',readyForLogin:true}));
  }finally{lock.release();}
}
configure().catch(error=>{console.error(/^qq_\w+$/.test(error.message)?error.message:'qq_setup_failed');process.exitCode=1;});
