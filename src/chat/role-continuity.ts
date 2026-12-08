import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {join,resolve,relative,isAbsolute} from 'node:path';
type Fact={id:string;at:string;summary:string;sources:{path:string;sha256:string}[]};
// Verified, compact past events belong to the character across entry points.
// They do not grant live account access, import raw chats, or consume growth slots.
export function verifiedRoleHistory(root:string){
  let manifest:Fact[];try{manifest=JSON.parse(readFileSync(join(root,'assets/role-history.json'),'utf8'));}catch{return [];}
  return manifest.filter(f=>typeof f.id==='string'&&typeof f.summary==='string'&&f.summary.length<=240&&f.sources?.length&&f.sources.every(s=>{
    const path=resolve(root,s.path),rel=relative(root,path);
    if(rel.startsWith('..')||isAbsolute(rel))return false;
    try{return createHash('sha256').update(readFileSync(path)).digest('hex')===s.sha256;}catch{return false;}
  }));
}
