import type {OwnerMessage} from '../connections/qq-owner-channel.ts';
import type {PersonalWorkspace} from '../work/personal-workspace.ts';

// Keep the native message ID and ordering. The receipt describes storage only,
// never pretends an image was visually understood. Plain text has no extra I/O.
export async function cacheOwnerImages(message:OwnerMessage,space:PersonalWorkspace,read:(file:string)=>Promise<Buffer>,requireAll=false,
  progress?:{known?:Record<string,string>;saved:(file:string,id:string)=>void}):Promise<OwnerMessage>{
  if(!message.images?.length)return message;
  let failure:unknown;
  const capture=async(file:string)=>{
    try{
      let id=progress?.known&&Object.hasOwn(progress.known,file)?progress.known[file]:undefined;
      if(id){try{space.image(id);}catch{id=undefined;}}
      if(!id){id=space.capture(await read(file),'qq-owner-message:'+message.id).id;progress?.saved(file,id);}
      return {id,text:`[收到图片：${id}]`};
    }catch(error){failure=error;return {id:null,text:'[图片接收失败，不能声称已保存或看懂]'};}
  };
  const files=message.images;
  const receipts=[];
  for(let i=0;i<files.length;i+=4)receipts.push(...await Promise.all(files.slice(i,i+4).map(capture)));
  if(requireAll&&receipts.some(r=>!r.id))throw Error('qq_attachment_not_saved',{cause:failure});
  return {...message,images:undefined,imageIds:[...new Set(receipts.flatMap(r=>r.id?[r.id]:[]))],text:message.text+'\n'+receipts.map(r=>r.text).join('\n')};
}
