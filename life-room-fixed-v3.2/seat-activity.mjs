import {paintPaper} from './desk-paper.mjs';
import {loadLoungeArt,loungeSeat} from './lounge-activities.mjs';
let image, loading;
export function loadSeatActivityArt(){
  if(loading)return loading;
  const candidate=new Image();
  candidate.src=new URL('./assets/interactions/seated-occupations.png',import.meta.url).href;
  loading=Promise.all([candidate.decode(),loadLoungeArt()]).then(()=>image=candidate).catch(error=>{loading=undefined;throw error;});
  return loading;
}

const runs=new WeakMap();
export function drawDeskSketch(ctx,roomId,presence){
  if(roomId!=='dsh_office'||!presence?.deskDrawing)return;
  ctx.save();
  ctx.translate(705,572);
  ctx.transform(.94,.15,-.28,1,0,0);
  paintPaper(ctx,0,0,26,18,presence.deskDrawing);
  ctx.restore();
}
const stations={
  'study/reading-bench':['book',0], 'study/desk-chair':['keys',10],
  'dsh_office/desk-stool':['keys',5], 'stock_research/desk-chair':['keys',15],
  'dsh_office/drawing-stool':['pencil',20],
  'bedroom/desktop-chair':['window'], 'entertainment/sofa':['tv'],
};
function intention(kind,p){
  if(kind==='book'){
    if(p.activity==='reading'||(p.activity==='working'&&p.worksite?.site==='library'))return 'active';
    if(p.activity==='finished-reading')return 'finish';
  }
  if(kind==='pencil'){
    if(p.activity==='painting'||(p.activity==='working'&&p.worksite?.site==='studio'))return 'active';
    if(p.activity==='finished-painting')return 'finish';
  }
  if(kind==='keys'){
    if(p.activity==='working'&&p.worksite?.phase==='working')return p.worksite.awaitingTool?'wait':'active';
    if(p.activity==='viewing-screen')return 'view';
    if(['at-desk','computer','market'].includes(p.activity))return 'observe';
  }
  return '';
}
export function seatedOccupation(body,{roomId,seat,phase,t,seconds,presence,programme}){
  if(!body||!image)return null;
  const key=roomId+'/'+seat.id,station=stations[key];
  if(!station||!['seated','stand'].includes(phase)){
    runs.delete(body);return null;
  }
  const [kind,first]=station;
  if(kind==='window'||kind==='tv'){
    const track=loungeSeat(body,{kind,phase,seconds,t,presence,programme});
    return track?{texture:image,sx:track.cel%8*288,sy:Math.floor(track.cel/8)*288,state:track.state,programme:track.programme}:null;
  }
  const same=presence?.roomId===roomId&&presence.supportId===seat.id&&!presence.moving;
  let mode=same?intention(kind,presence):'';
  let run=runs.get(body);
  if(run?.key!==key){run=null;runs.delete(body);}
  if(!run){
    if(phase!=='seated'||!['active','view','wait'].includes(mode))return null;
    run={key,mode,start:seconds,change:seconds,turn:-Infinity,page:presence.page};
    runs.set(body,run);
  }
  if(phase==='stand'&&t<.92){runs.delete(body);return null;}
  // A call which returns between keystrokes needn't trigger a second pose.
  if(run.mode==='active'&&mode==='wait'&&phase==='seated'){
    run.waitSince??=seconds;
    if(seconds-run.waitSince<.35)mode='active';
  }else delete run.waitSince;
  const desired=phase==='stand'?'finish':mode||'finish';
  if(desired!==run.mode){
    run.previous=run.mode;run.mode=desired;run.change=seconds;
    if(desired==='active'){run.start=seconds;run.page=presence.page;}
  }
  if(kind==='book'&&same&&Number.isFinite(presence.page)){
    if(Number.isFinite(run.page)&&presence.page>run.page)run.turn=seconds;
    run.page=presence.page;
  }
  const age=seconds-run.start,elapsed=seconds-run.change;
  let index,state,gaze,absolute;
  const screenRest=roomId==='dsh_office'?26:36;
  const turn=seconds-run.turn;
  const lastPage=kind==='book'&&run.mode==='finish'&&phase==='seated'&&run.turn>=run.change;
  if(lastPage&&turn<.90){
    index=turn<.16||turn>.73?4:3;state='turn-page';gaze=[0,1.85];
  }else if(run.mode==='wait'){
    if(run.previous==='active'&&elapsed<.32){
      index=elapsed<.15?1:0;state='release-keys';
    }else{
      absolute=screenRest+(elapsed<.45?0:elapsed<.72?1:2);
      gaze=[roomId==='dsh_office'?.7:-.7,-.45];
      state='await-tool';
    }
  }else if(run.previous==='wait'&&run.mode==='active'&&elapsed<.62){
    if(elapsed<.28)absolute=screenRest+(elapsed<.14?1:0);
    else index=elapsed<.45?0:1;
    state='return-to-keys';
  }else if(run.mode==='view'){
    if(run.previous==='active'&&elapsed<.28)index=elapsed<.12?1:0;
    else absolute=screenRest+(elapsed<.12?0:elapsed<.44||elapsed%6.2>4.2?1:2);
    state='read-screen';
  }else if(['view','wait'].includes(run.previous)&&['observe','finish'].includes(run.mode)){
    if(elapsed>.36)return null;
    absolute=screenRest+(elapsed<.22?1:0);state='rest';
  }else if(run.mode==='finish'){
    const lowering=lastPage?turn-.90:elapsed;
    if(lowering>.70)return null;
    index=lowering<.35?1:0;
    state='lower';
  }else if(kind==='book'){
    const scan=(age%5.8)/5.8;
    gaze=[Math.sin(scan*Math.PI*2-.8)*1.30,1.85];
    if(age<.14)return null;
    if(age<.82){index=age<.38?0:1;state='open';}
    else if(turn>=0&&turn<.90){index=turn<.16||turn>.73?4:3;state='turn-page';}
    else{index=2;state='read';}
  }else if(run.mode==='observe'){
    if(elapsed>.60)return null;
    index=elapsed<.28?1:0;state='rest';
  }else if(age<.62){
    if(age<.13)return null;
    index=age<.37?0:1;state='reach';
  }else if(kind==='keys'){
    const beat=(age-.62)%5.65;
    if(beat<2.40||(beat>3.30&&beat<4.32)){
      index=[2,3,2,4,3,2,4][Math.floor(beat*8)%7];state='type';
    }else{index=1;state='read-screen';}
  }else{
    const beat=(age-.62)%4.35;
    if(beat<3.17){index=[2,3,4,5,2,3,4,5][Math.floor(beat*4)%8];state='draw';}
    else{index=1;state='inspect';}
  }
  const cel=absolute??(first+index);
  return {texture:image,sx:cel%8*288,sy:Math.floor(cel/8)*288,state,gaze};
}
