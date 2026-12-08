import {constants,copyFileSync,existsSync,mkdirSync,readFileSync,realpathSync} from 'node:fs';
import {basename,dirname,join,relative,sep} from 'node:path';

type Attachment={kind:'image'|'file';label:string;file:string;path:string};
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

// Only the submitted turn can supply files. No paths from the model or a later
// tab enter either the worker's directory or the companion's visual input.
export function submittedFiles(workFolder:string,id:string):Attachment[]{
  if(!uuid.test(id))return [];
  const submission=join(workFolder,'companion-dialog','submissions',id);
  const manifest=join(submission,'origin.json');
  if(!existsSync(manifest))return [];
  const meta=JSON.parse(readFileSync(manifest,'utf8'));
  const source=meta.sourceId??id;
  if(meta.id!==id||!uuid.test(source)||!Array.isArray(meta.files)||meta.files.length>4)throw Error('dsh_attachment_receipt_invalid');
  const root=join(dirname(submission),source,'files');
  return meta.files.map((f:Attachment)=>{
    if(!f||!['image','file'].includes(f.kind)||typeof f.label!=='string'||typeof f.file!=='string'||
        !/^[1-4]-/.test(f.file)||basename(f.file)!==f.file||/[\\/:\u0000]/.test(f.file))throw Error('dsh_attachment_receipt_invalid');
    const path=realpathSync(join(root,f.file));
    if(relative(realpathSync(root),path)!==f.file)throw Error('dsh_attachment_receipt_invalid');
    return {kind:f.kind,label:f.label,file:f.file,path};
  });
}
export function fileDescriptions(files:Attachment[]){
  return files.filter(f=>f.kind==='file').map(f=>{
    const text=/\.(txt|md|csv|json|yaml|yml|tsv|log)$/i.test(f.label);
    if(!text)return {name:f.label};
    const bytes=readFileSync(f.path),data=bytes.subarray(0,8000).toString('utf8').replace(/\u0000/g,'');
    return {name:f.label,excerpt:data.slice(0,2000),complete:bytes.length<=8000&&data.length<=2000};
  });
}
export function copySubmittedFiles(workFolder:string,id:string,workspace:string){
  const files=submittedFiles(workFolder,id).filter(f=>f.kind==='file');
  if(!files.length)return [];
  const folder=join(workspace,'attachments',id);
  mkdirSync(folder,{recursive:true});
  if(relative(realpathSync(workspace),realpathSync(folder))!==['attachments',id].join(sep))throw Error('dsh_attachment_workspace_invalid');
  return files.map(f=>{
    const target=join(folder,f.file);
    if(existsSync(target)&&realpathSync(target)!==join(realpathSync(folder),f.file))throw Error('dsh_attachment_workspace_invalid');
    if(!existsSync(target))copyFileSync(f.path,target,constants.COPYFILE_EXCL);
    return relative(workspace,target);
  });
}
