import {createWriteStream,readFileSync,existsSync,renameSync,rmSync} from 'node:fs';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {Readable,Transform} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {readJson,saveJson} from '../chat/state.ts';
import {applicationRoot} from '../runtime/layout.ts';
export type VideoFrame={file:string;seconds:number;sha256:string};
export async function streamVideo(response:Response,file:string,signal:AbortSignal,maxBytes=256*1024*1024){
  if(!response.ok||!response.body)throw Error('video_download_'+response.status);let size=0;
  const limit=new Transform({transform(chunk,_encoding,done){size+=chunk.length;done(size>maxBytes?Error('video_download_size'):null,chunk);}});
  await pipeline(Readable.fromWeb(response.body as any),limit,createWriteStream(file+'.partial'),{signal});renameSync(file+'.partial',file);return size;
}
export function validVideoBatch(value:any,frames:VideoFrame[]){
  if(!value||typeof value.summary!=='string'||!value.summary.trim()||!Array.isArray(value.observations)||!value.observations.length||!Array.isArray(value.uncertainties))throw Error('video_model_invalid');
  const observations=value.observations.map((o:any)=>{
    if(!o||typeof o.visual!=='string'||typeof o.subtitle!=='string'||(o.seconds!==undefined&&o.second!==undefined&&o.seconds!==o.second))throw Error('video_observation_ungrounded');
    const time=o.seconds??o.second;
    // New replies cite a displayed frame number. Old batches cited a timestamp.
    const frame=o.frame===undefined
      ? frames.find(f=>Number.isFinite(time)&&Math.abs(f.seconds-time)<0.05)
      : Number.isSafeInteger(o.frame) ? frames[o.frame-1] : undefined;
    if(!frame||(time!==undefined&&(!Number.isFinite(time)||Math.abs(frame.seconds-time)>=0.05)))throw Error('video_observation_ungrounded');
    return {...o,seconds:frame.seconds};
  });
  return {...value,observations};
}
export function videoFrameSpacing(duration:number){
  // Short cuts on a brief clip deserve a sample too. Long clips retain the
  // existing upper bound on the number of vision inputs.
  const minGap=Math.max(0.25,duration/600);
  return {minGap,maxGap:Math.max(15,minGap)};
}
export function frameManifestValid(folder:string,frames:VideoFrame[]){return frames.length>0&&frames.every(f=>existsSync(join(folder,f.file))&&createHash('sha256').update(readFileSync(join(folder,f.file))).digest('hex')===f.sha256);}
export function videoDecoder(root:string){
  const configured=readJson<{ffmpeg?:string}>(join(root,'private/runtime/toolchain.json'),{}).ffmpeg;
  const local=[root,applicationRoot].map(r=>join(r,'runtime-tools/ffmpeg.exe')).find(f=>existsSync(f));return configured??local??'ffmpeg';
}

type Transcript={language:string;segments:{from:number;to:number;text:string;confidence:number}[]};
export async function videoSpeech(folder:string,audioUrl:string,decoder:string,videoFile:string,muxed:boolean,duration:number,signal:AbortSignal){
  const cached=readJson<Transcript|null>(join(folder,'speech.json'),null);if(cached)return cached;
  if(process.platform!=='win32')throw Error('video_recognizer_unavailable');
  const audio=muxed?videoFile:join(folder,'voice.m4s'),wave=join(folder,'voice.wav'),run=promisify(execFile);
  try{
    if(!muxed){
      const response=await fetch(audioUrl,{headers:{Referer:'https://www.bilibili.com/video/','User-Agent':'Mozilla/5.0'},redirect:'error',signal:AbortSignal.any([signal,AbortSignal.timeout(90000)])});
      await streamVideo(response,audio,signal);
    }
    await run(decoder,['-nostdin','-loglevel','error','-y','-i',audio,'-vn','-map','0:a:0','-ar','16000','-ac','1','-c:a','pcm_s16le',wave],{windowsHide:true,signal,timeout:180000});
    const {stdout}=await run('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',join(applicationRoot,'scripts/transcribe-video.ps1'),wave],{windowsHide:true,signal,encoding:'utf8',timeout:Math.max(60000,duration*1000+30000),maxBuffer:8*1024*1024});
    const result:Transcript=JSON.parse(stdout.trim());
    if(typeof result.language!=='string'||!Array.isArray(result.segments)||result.segments.some(s=>!s.text||!Number.isFinite(s.from)||!Number.isFinite(s.to)||s.from<0||s.to<s.from||s.to>duration+2))throw Error('video_transcript_invalid');
    saveJson(join(folder,'speech.json'),result);return result;
  }finally{rmSync(wave,{force:true});if(!muxed){rmSync(audio,{force:true});rmSync(audio+'.partial',{force:true});}}
}
