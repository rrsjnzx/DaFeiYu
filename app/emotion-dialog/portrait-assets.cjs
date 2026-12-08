const {readFileSync}=require('node:fs');
const {join}=require('node:path');
module.exports=function portraitAssets(){
 try{
  const manifest=JSON.parse(readFileSync(join(__dirname,'expressions-h2','manifest.json'),'utf8'));
  return manifest.schemaVersion===1&&manifest.kind==='portrait'?manifest.assets:{};
 }catch{return {};}
};
