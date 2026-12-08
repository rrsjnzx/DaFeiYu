import {spatialDescription} from './spatial-description.mjs';
import {findDoor} from './room-doors.mjs';
import {previewPet} from './pet-provider.mjs';
import {createArchiveProvider,validRequestId,validArchiveQuery,archiveError,isRecallResult} from './archive-provider.mjs';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const moduleRoot=path.dirname(fileURLToPath(import.meta.url));
const mime={'.html':'text/html; charset=utf-8','.mjs':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.png':'image/png','.webp':'image/webp','.jpg':'image/jpeg','.jpeg':'image/jpeg','.json':'application/json; charset=utf-8','.md':'text/plain; charset=utf-8','.mp4':'video/mp4','.webm':'video/webm'};
const json=(res,status,data)=>{
  if(res.destroyed||res.writableEnded)return;
  res.writeHead(status,{'content-type':'application/json; charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff'});res.end(JSON.stringify(data));
};
async function payload(req){let body='';for await(const chunk of req){body+=chunk;if(Buffer.byteLength(body)>300000)throw Error('invalid_request');}return JSON.parse(body);}
const object=value=>!!value&&typeof value==='object'&&!Array.isArray(value);
const careCommand=c=>c?.type==='care'&&['feed','pet','revive'].includes(c.action)&&Object.keys(c).every(k=>['type','action','request_id'].includes(k));
const recallCommand=command=>command?.type==='recall'&&command.target==='attic.archive'&&validArchiveQuery(command.query)&&Object.keys(command).every(key=>['type','target','query','request_id'].includes(key));

export function createRoomServer({port=Number(process.env.FISH_ROOM_PORT??19512),root=moduleRoot,provider=createArchiveProvider(),pet=previewPet(),sofaBook,sessionToken}={}){
  if(!Number.isInteger(port)||port<0||port>65535)throw Error('invalid_port');
  const staticRoot=fs.realpathSync(root),clients=new Set(),receipts=new Map(),commands=new Map(),recalls=new Map();
  let snapshot=null,lastSeen=0,lastPlayed=null;
  const sceneOnline=()=>clients.size===1&&Date.now()-lastSeen<3000;
  const careVisits=new Map(),checkVisits=new Set();
  const dispatch=(command,visitId)=>{
    if(receipts.has(command.request_id))return receipts.get(command.request_id);
    if(careCommand(command)){
      const previous=pet.previous?.(visitId??command.request_id);
      if(previous){
        if(previous.action!==command.action)return {error:'pet_request_conflict'};
        const result={request_id:command.request_id,status:'completed',care:previous};
        commands.set(command.request_id,command);receipts.set(command.request_id,result);return result;
      }
    }
    if(!sceneOnline())return {error:clients.size>1?'multiple_scene_instances':'scene_offline'};
    if(command.type==='care'||command.type==='check-pet'){
      // Frames arrive less often than receipts. An older frame may still show
      // the visit that just finished, while a fresh visit can be queued already.
      const activeId=snapshot?.activeRequest,active=receipts.get(activeId);
      const unfinished=result=>!result||['running','queued'].includes(result.status);
      if(activeId&&unfinished(active)||[...careVisits.keys(),...checkVisits].some(id=>unfinished(receipts.get(id))))return {error:'busy'};
    }
    if(command.type==='check-pet'){
      if(pet.beginCheck&&!pet.beginCheck(command.request_id,visitId))return {error:'pet_visit_unavailable'};
      checkVisits.add(command.request_id);
    }
    if(command.type==='care'){
      if(!careCommand(command))return {error:'invalid_pet_action'};
      const visit=pet.begin(command.request_id,command.action,visitId);
      if(!visit)return {error:'pet_visit_unavailable'};
      careVisits.set(command.request_id,{visit,request:command.request_id});
    }
    const queued={request_id:command.request_id,status:'queued'};
    commands.set(command.request_id,command);receipts.set(command.request_id,queued);
    for(const client of clients)client.write(`data: ${JSON.stringify({command})}\n\n`);
    return queued;
  };
  const beginRecall=command=>{
    const previous=recalls.get(command.request_id);if(previous)return previous;
    const controller=new AbortController();
    const job={controller,settled:false,result:null,promise:null};
    recalls.set(command.request_id,job);
    job.promise=(async()=>{
      let cancelled;
      const abort=new Promise(resolve=>{cancelled=()=>resolve(archiveError('archive_cancelled'));controller.signal.addEventListener('abort',cancelled,{once:true});});
      try{
        const pending=Promise.resolve().then(()=>controller.signal.aborted?archiveError('archive_cancelled'):provider({requestId:command.request_id,query:command.query,signal:controller.signal}));
        const result=await Promise.race([pending,abort]);
        job.result=controller.signal.aborted?archiveError('archive_cancelled'):isRecallResult(result)?result:archiveError(result?.error==='archive_cancelled'?'archive_cancelled':'archive_unavailable');
      }catch{job.result=archiveError(controller.signal.aborted?'archive_cancelled':'archive_unavailable');}
      finally{controller.signal.removeEventListener('abort',cancelled);job.settled=true;}
      return job.result;
    })();
    return job;
  };
  const server=http.createServer(async(req,res)=>{
    try{
      const actualPort=server.address()?.port??port;
      const hosts=new Set([`127.0.0.1:${actualPort}`,`localhost:${actualPort}`,`[::1]:${actualPort}`]);
      if(sessionToken&&req.headers['x-room-session']!==sessionToken)return json(res,403,{error:'room_session_required'});
      if(!hosts.has(req.headers.host)||req.headers.origin&&!hosts.has(String(req.headers.origin).replace(/^http:\/\//,''))||req.headers.origin&&!String(req.headers.origin).startsWith('http://'))return json(res,403,{error:'local_origin_only'});
      if(typeof req.url!=='string'||!req.url.startsWith('/')||req.url.startsWith('//'))return json(res,400,{error:'invalid_request'});
      const url=new URL(req.url,`http://127.0.0.1:${actualPort}`);
      if(req.method==='GET'&&url.pathname==='/api/events'){
        res.writeHead(200,{'content-type':'text/event-stream','cache-control':'no-store','connection':'keep-alive','x-content-type-options':'nosniff'});res.write('data: {"connected":true}\n\n');clients.add(res);
        req.on('close',()=>{
          clients.delete(res);
          if(clients.size)return;
          lastSeen=0;
          for(const id of checkVisits){
            const result={request_id:id,status:'interrupted',error:'scene_disconnected'};
            receipts.set(id,result);server.emit('scene-receipt',result);
          }
          checkVisits.clear();
          for(const [id,visit] of careVisits){
            if(!['queued','running'].includes(receipts.get(id)?.status))continue;
            const result={request_id:id,status:visit.result?'completed':'interrupted',...(visit.result?{}:{error:'scene_disconnected'})};
            receipts.set(id,result);server.emit('scene-receipt',result);
          }
        });return;
      }
      if(req.method==='GET'&&url.pathname==='/api/space')return json(res,200,spatialDescription());
      if(req.method==='GET'&&url.pathname==='/api/pet')return json(res,200,pet.read());
      if(req.method==='GET'&&url.pathname==='/api/state')return json(res,200,{online:sceneOnline(),snapshot});
      if(req.method==='GET'&&url.pathname==='/api/receipt')return json(res,200,receipts.get(url.searchParams.get('id'))??{status:'unknown'});
      if(req.method==='POST'&&url.pathname==='/api/state'){
        const value=await payload(req);if(!object(value))return json(res,400,{error:'invalid_request'});
        snapshot=value;lastSeen=Date.now();
        let petChecked=false;
        server.emit('scene-frame',value,()=>{petChecked=true;});
        const story=value.sofaReading,play=value.pet?.play;
        if(value.roomId==='hall'&&story&&validRequestId(story.visit)){
          if(play?.id===story.visit&&play.phase==='complete'&&play.ownerTouches>=2&&play.petTouches>=2&&lastPlayed!==play.id){
            const id='game-'+play.id;
            if(pet.previous?.(id))lastPlayed=play.id;
            else try{
              if(sofaBook)pet.completePlay(id,story.visit);else pet.complete(id,'play');
              lastPlayed=play.id;
            }catch(error){if(error.message!=='pet_not_at_site')throw error;}
          }
          if(sofaBook)return json(res,200,{ok:true,book:sofaBook(story.visit),visit:story.visit});
        }
        if(value.interaction?.kind==='check-pet')return json(res,200,{ok:true,petChecked:pet.beginCheck?petChecked:
          checkVisits.has(value.activeRequest)&&value.roomId==='hall'&&value.actor?.floor==='ground'&&value.interaction.together===true});
        return json(res,200,{ok:true});
      }
      if(req.method==='POST'&&url.pathname==='/api/receipt'){
        const result=await payload(req);
        if(!object(result)||!validRequestId(result.request_id)||!['running','completed','rejected','failed','cancelled','interrupted'].includes(result.status))return json(res,400,{error:'invalid_receipt'});
        const command=commands.get(result.request_id),job=recalls.get(result.request_id);
        if(command?.type==='care'&&result.status==='completed'&&!careVisits.get(result.request_id)?.result)return json(res,409,{error:'pet_care_pending'});
        if(command?.type==='recall'&&result.status==='completed'&&!isRecallResult(job?.result))return json(res,409,{error:'archive_result_pending'});
        // A final receipt can reach us before the earlier animation's running
        // receipt, especially when the document is closed during a room walk.
        const previous=receipts.get(result.request_id);
        if(previous&&!['queued','running'].includes(previous.status))return json(res,200,{ok:true});
        if(!['running','queued'].includes(result.status))checkVisits.delete(result.request_id);
        receipts.set(result.request_id,result);server.emit('scene-receipt',result);return json(res,200,{ok:true});
      }
      if(req.method==='POST'&&url.pathname==='/api/command'){
        const command=await payload(req);
        if(!object(command)||!validRequestId(command.request_id)||!['walk','enter','leave','stop','inspect','sit','stand','look','smile','recall','care','check-pet','call','sleep','wake','dine'].includes(command.type)||command.type==='dine'&&command.target!=='dining.table'||command.type==='care'&&!careCommand(command)||command.type==='recall'&&!recallCommand(command)||command.type==='enter'&&!findDoor(command.target))return json(res,400,{error:'invalid_command'});
        if(command.type==='smile'&&(!Number.isFinite(command.intensity)||command.intensity<0||command.intensity>1))return json(res,400,{error:'invalid_intensity'});
        const previous=commands.get(command.request_id);
        if(previous?.type==='care'&&previous.action!==command.action)return json(res,409,{error:'pet_request_conflict'});
        if(previous&&command.type==='smile'&&previous.intensity!==command.intensity)return json(res,409,{error:'expression_request_conflict'});
        if(previous&&command.type==='enter'&&findDoor(previous.target)?.roomId!==findDoor(command.target).roomId)return json(res,409,{error:'room_request_conflict'});
        if(previous&&['sit','look'].includes(command.type)&&(previous.target!==command.target||previous.floor!==command.floor))return json(res,409,{error:'seat_request_conflict'});
        if(previous&&command.type==='sit'&&previous.activity!==command.activity)return json(res,409,{error:'seat_request_conflict'});
        if(previous&&(previous.type!==command.type||command.type==='recall'&&(previous.target!==command.target||previous.query!==command.query)))return json(res,409,{error:'archive_request_conflict'});
        if(receipts.has(command.request_id))return json(res,200,receipts.get(command.request_id));
        const queued=dispatch(command);
        return json(res,queued.error?409:queued.status==='completed'?200:202,queued);
      }
      if(req.method==='POST'&&url.pathname==='/api/pet/complete'){
        const {request_id:id}=await payload(req);
        const care=careVisits.get(id),c=commands.get(id);
        if(!care||!careCommand(c))return json(res,409,{error:'pet_request_unknown'});
        if(care.result)return json(res,200,care.result);
        const s=snapshot,p=s?.interaction;
        if(!sceneOnline()||receipts.get(id)?.status!=='running'||s?.roomId!=='hall'||s.actor.floor!=='ground'||s.activeRequest!==id||
            p?.kind!=='care'||p.action!==c.action||p.phase!=='contact'||!p.together)return json(res,409,{error:'pet_contact_required'});
        try{care.result=pet.complete(care.visit,c.action);return json(res,200,care.result);}
        catch(error){return json(res,409,{error:error.message});}
      }
      if(req.method==='POST'&&url.pathname==='/api/recall'){
        const input=await payload(req);
        if(!object(input)||!validRequestId(input.request_id)||!validArchiveQuery(input.query)||Object.keys(input).some(key=>!['request_id','query'].includes(key)))return json(res,400,archiveError('archive_invalid_request'));
        const command=commands.get(input.request_id);
        if(!recallCommand(command)||command.query!==input.query)return json(res,409,archiveError('archive_request_conflict'));
        const existing=recalls.get(input.request_id);
        if(!existing&&!sceneOnline())return json(res,409,archiveError('archive_unavailable'));
        if(!existing&&(snapshot?.activeRequest!==input.request_id||snapshot?.roomId!=='hall'||snapshot?.actor?.floor!=='attic'||
          snapshot.interaction?.kind!=='recall'||snapshot.interaction?.target!=='attic.archive'))return json(res,409,archiveError('archive_not_at_cabinet'));
        return json(res,200,await (existing??beginRecall(command)).promise);
      }
      if(req.method==='POST'&&url.pathname==='/api/recall/cancel'){
        const input=await payload(req);
        if(!object(input)||!validRequestId(input.request_id)||Object.keys(input).some(key=>key!=='request_id'))return json(res,400,archiveError('archive_invalid_request'));
        const command=commands.get(input.request_id);
        if(!recallCommand(command))return json(res,409,archiveError('archive_request_conflict'));
        const job=recalls.get(input.request_id);
        if(!job){const result=archiveError('archive_cancelled');recalls.set(input.request_id,{controller:null,settled:true,result,promise:Promise.resolve(result)});return json(res,200,{ok:true,cancelled:true});}
        if(!job.settled)job.controller.abort();
        return json(res,200,{ok:true,cancelled:!job.settled||job.result?.error==='archive_cancelled'});
      }
      if(req.method!=='GET')return json(res,404,{error:'not_found'});
      const relative=decodeURIComponent(url.pathname==='/'?'/index.html':url.pathname);
      if(relative.includes('\0')||relative.split(/[\\/]/).some(part=>part.startsWith('.')))return json(res,404,{error:'not_found'});
      const file=path.resolve(staticRoot,'.'+relative),type=mime[path.extname(file).toLowerCase()];
      if(!type||!file.startsWith(staticRoot+path.sep)||!fs.existsSync(file)||!fs.statSync(file).isFile())return json(res,404,{error:'not_found'});
      const realFile=fs.realpathSync(file);if(!realFile.startsWith(staticRoot+path.sep))return json(res,404,{error:'not_found'});
      res.writeHead(200,{'content-type':type,'cache-control':'no-cache','x-content-type-options':'nosniff'});fs.createReadStream(realFile).pipe(res);
    }catch{return json(res,400,{error:'invalid_request'});}
  });
  server.on('close',()=>{for(const job of recalls.values())if(!job.settled)job.controller.abort();});
  // The untrusted renderer selects IDs only. Authority comes from records this
  // server actually returned for that search, including explicitly fetched pages.
  function archiveJob(id){
    const job=recalls.get(id);
    if(!job?.settled||job.result?.state!=='found'||!['running','completed'].includes(receipts.get(id)?.status))throw Error('archive_source_unavailable');
    return job;
  }
  function archiveRef(selection){
    const job=archiveJob(selection?.requestId),id=selection?.sourceId;
    const entry=job.result.entries.find(e=>e.id===id);
    if(entry)return {id,revision:entry.revision};
    if(job.result.history.some(e=>e.id===id)||job.result.entries.some(e=>e.sourceHistory?.some(s=>s.id===id))||job.pagedIds?.has(id))return {id};
    throw Error('archive_source_unavailable');
  }
  function archivePage(id,load){
    const job=archiveJob(id);
    const cursor=job.pagedIds?job.nextHistory:job.result.nextHistory;
    if(!cursor)return {history:[]};
    const page=load(commands.get(id).query,cursor);
    job.pagedIds??=new Set();
    for(const item of page.history)job.pagedIds.add(item.id);
    job.nextHistory=page.nextHistory;
    return page;
  }
  return Object.assign(server,{dispatch,archiveRef,archivePage});
}

if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const port=Number(process.env.FISH_ROOM_PORT??19512),server=createRoomServer({port,pet:previewPet(path.join(moduleRoot,'../private/room-preview/pet.json'))});
  server.listen(port,'127.0.0.1',()=>console.log(`Fixed room: http://127.0.0.1:${server.address().port}`));
}
