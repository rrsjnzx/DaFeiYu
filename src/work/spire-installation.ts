import {execFile,spawn} from 'node:child_process';
import {join} from 'node:path';
import {promisify} from 'node:util';
import {readJson,saveJson} from '../chat/state.ts';

export type SpireConnection={port?:number;token?:string;soloProfile?:{file:string;id:number}};

// Read the game's own modded profile selector before handing a choice to the game.
// The in-game module checks its active slot again at execution.
export function soloProfileSelected(profile:SpireConnection['soloProfile']){
  if(!profile||!Number.isInteger(profile.id)||profile.id<1||profile.id>3)return false;
  try{return readJson<{last_profile_id?:number}>(profile.file,{}).last_profile_id===profile.id;}
  catch{return false;}
}

export async function launchSpire(folder:string){
  const receipt=join(folder,'steam-launch.json'),now=Date.now();
  if(now-readJson(receipt,{requestedAt:0}).requestedAt<60_000)
    return {ok:true,state:'launch_pending',detail:'已经请 Steam 打开游戏，请等待主菜单。'};
  if(process.platform!=='win32'||!process.env.SystemRoot)return {ok:false,error:'game_launcher_unavailable'};
  const image='SlayTheSpire2.exe';
  const list=await promisify(execFile)(join(process.env.SystemRoot,'System32','tasklist.exe'),['/FI','IMAGENAME eq '+image,'/FO','CSV','/NH'],{windowsHide:true,timeout:4000});
  if(list.stdout.toLowerCase().includes('"'+image.toLowerCase()+'"'))return {ok:false,error:'game_bridge_unavailable',detail:'游戏已打开，正在等它的牌桌接口。'};
  const launcher=spawn(join(process.env.SystemRoot,'explorer.exe'),['steam://rungameid/2868840'],{stdio:'ignore',windowsHide:true});
  await new Promise<void>((resolve,reject)=>{launcher.once('spawn',resolve);launcher.once('error',reject);});
  launcher.unref();
  saveJson(receipt,{requestedAt:now});
  return {ok:true,state:'launch_requested',detail:'已请 Steam 打开杀戮尖塔 2，请读取牌桌核实加载结果。'};
}
