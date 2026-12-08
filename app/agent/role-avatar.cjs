const {nativeImage}=require('electron');
const path=require('node:path');
const {pathToFileURL}=require('node:url');

// The platform may recompress or apply a circular mask. Compare the visible
// centre of the served image; a successful upload alone is never a match.
function sameImage(a,b){
  const sample=image=>image.resize({width:48,height:48,quality:'best'}).toBitmap();
  const left=sample(a),right=sample(b);
  let total=0,channels=0;
  const tiles=Array.from({length:36},()=>({difference:0,count:0}));
  for(let y=0;y<48;y++)for(let x=0;x<48;x++){
    if((x-23.5)**2+(y-23.5)**2>21**2)continue;
    const tile=tiles[(y>>3)*6+(x>>3)];
    for(let c=0;c<3;c++){const i=(48*y+x)*4+c,delta=Math.abs(left[i]-right[i]);total+=delta;channels++;tile.difference+=delta;tile.count++;}
  }
  return total/channels<=9&&tiles.every(tile=>tile.count<60||tile.difference/tile.count<=22);
}
async function readFace(url,platform){
  const origins={qq:['q.qlogo.cn','thirdqq.qlogo.cn'],bilibili:['i0.hdslb.com','i1.hdslb.com','i2.hdslb.com'],tonghuashun:['u.thsi.cn']};
  let u=new URL(url);
  for(let redirects=0;redirects<=2;redirects++){
    if(u.protocol!=='https:'||u.port||u.username||u.password||!origins[platform].includes(u.hostname))throw Error('avatar_read_origin');
    const r=await fetch(u,{redirect:'manual',signal:AbortSignal.timeout(12000),headers:{'Cache-Control':'no-cache'}});
    if([301,302,303,307,308].includes(r.status)&&r.headers.get('location')){u=new URL(r.headers.get('location'),u);continue;}
    if(!r.ok||!r.body||Number(r.headers.get('content-length'))>3000000)throw Error('avatar_read_failed');
    let size=0;const chunks=[];
    for await(const bytes of r.body){size+=bytes.byteLength;if(size>3000000)throw Error('avatar_read_size');chunks.push(bytes);}
    const image=nativeImage.createFromBuffer(Buffer.concat(chunks));if(image.isEmpty())throw Error('avatar_read_image');return image;
  }
  throw Error('avatar_read_redirects');
}
module.exports=async function roleAvatar(root,m,ths,community,loadThs){
  const load=file=>import(pathToFileURL(path.join(__dirname,'../../build',file+'.js')).href);
  const {preflight,NotSubmittedError}=await load('connections/submission');
  const platform=m.platform;
  const square=await preflight(async()=>{
    if(!['qq','bilibili','tonghuashun'].includes(platform)||typeof m.submit!=='boolean')throw Error('avatar_target_invalid');
    const {PersonalWorkspace}=await load('work/personal-workspace');
    const asset=new PersonalWorkspace(path.join(root,'private/character/workspace')).image(m.imageId);
    const image=nativeImage.createFromBuffer(asset.bytes),{width,height}=image.getSize(),side=Math.min(width,height);
    if(!side||width*height>24000000)throw Error('avatar_source_invalid');
    return image.crop({x:Math.floor((width-side)/2),y:0,width:side,height:side}).resize({width:512,height:512,quality:'best'});
  });
  let url,qq;
  try{
    if(platform==='bilibili'){
      const client=await preflight(async()=>{const {BilibiliActions}=await load('connections/bilibili-actions'),{biliCredential}=await load('connections/accounts');return new BilibiliActions(biliCredential(root));});
      if(m.submit){await client.setAvatar(square.toPNG());return {accepted:true};}
      url=(await client.identity()).avatar;
    }else if(platform==='qq'){
      const {openQqTransport}=await load('connections/qq-onebot');
      await preflight(async()=>{qq=openQqTransport(root);await qq.connect();});
      if(m.submit)return await qq.setRoleAvatar(square.toPNG());
      url='https://q.qlogo.cn/headimg_dl?dst_uin='+qq.accounts.role+'&spec=0&img_type=jpg';
    }else{
      const {accountId}=await preflight(async()=>{await loadThs();return community.identity();});
      const profileUrl='https://t.10jqka.com.cn/newcircle/user/userPersonal/?from=circle';
      if(m.submit){
        const jpeg=square.toJPEG(86),body=new FormData();
        for(const [k,v] of Object.entries({userId:accountId,x:'0',y:'0',width:'512',height:'512'}))body.set(k,v);
        body.set('file',new Blob([jpeg],{type:'image/jpeg'}),'avatar.jpg');
        const r=await ths.fetch('https://t.10jqka.com.cn/avatar_upload/avatar/upload',{method:'POST',credentials:'include',redirect:'error',signal:AbortSignal.timeout(20000),headers:{Referer:profileUrl},body});
        const raw=await r.text(),result=JSON.parse(raw.match(/<pre[^>]*>([\s\S]*?)<\/pre>/i)?.[1]??raw);
        if(!r.ok||result.errorCode==null)throw Error('ths_avatar_response_unknown');
        if(Number(result.errorCode)!==0)throw new NotSubmittedError('ths_avatar_rejected');
        return {accepted:true};
      }
      const profile=await ths.fetch(profileUrl,{credentials:'include',redirect:'follow',signal:AbortSignal.timeout(15000)});
      if(!profile.ok||new URL(profile.url).origin!=='https://t.10jqka.com.cn')throw Error('ths_avatar_profile_unavailable');
      const html=await profile.text();
      if(html.match(/\buserid\s*=\s*['"]?(\d+)/)?.[1]!==accountId)throw Error('ths_avatar_identity_mismatch');
      const tag=(html.match(/<img\b[^>]*>/gi)??[]).find(s=>/\bclass=['"][^'"]*homepage-avatar/.test(s));
      url=new URL(tag?.match(/\bsrc=['"]([^'"]+)/)?.[1]??'',profile.url).href;
    }
    return {observed:sameImage(square,await readFace(url,platform)),comparison:'visible_avatar_pixels'};
  }finally{qq?.close();}
};
