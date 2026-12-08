import {readFileSync,writeFileSync,existsSync} from 'node:fs';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

// Narrow, version-checked integration of the bundled native adapter. Preserve
// earlier compatibility changes; abort on an unknown source instead of guessing.
export function integrateQqProfile(source){
  const changes=[
    ['let e = this.context.wrapper.NodeQQNTWrapperUtil.getNTUserDataInfoConfig();','let e = process.env.DAFEIYU_QQ_DATA_PATH || this.context.wrapper.NodeQQNTWrapperUtil.getNTUserDataInfoConfig();'],
    ['let e = t.NodeQQNTWrapperUtil.getNTUserDataInfoConfig();','let e = process.env.DAFEIYU_QQ_DATA_PATH || t.NodeQQNTWrapperUtil.getNTUserDataInfoConfig();'],
    ['const g = (await l.getLoginList()).LocalLoginInfoList, v =','if (process.env.DAFEIYU_QQ_PROFILE_HELPER) await (await import(process.env.DAFEIYU_QQ_PROFILE_HELPER)).attach(l);\n  const g = (await l.getLoginList()).LocalLoginInfoList, v =']
  ];
  for(const [before,after] of changes){
    if(source.includes(after))continue;
    if(source.split(before).length!==2)throw Error('qq_native_profile_version_mismatch');
    source=source.replace(before,after);
  }
  return source;
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const file=resolve('private/napcat-v4.18.41/runtime/napcat/napcat.mjs');
  const before=readFileSync(file,'utf8'),after=integrateQqProfile(before);
  if(before!==after){
    const backup=file+'.before-role-profile';if(!existsSync(backup))writeFileSync(backup,before,{flag:'wx'});
    writeFileSync(file,after);
  }
  console.log(JSON.stringify({updated:before!==after}));
}
