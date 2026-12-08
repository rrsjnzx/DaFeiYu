import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {careForPet,newPet,petCare,petView} from '../src/character/room-pet.ts';
import {newPetNeed,petSupplyReview} from '../src/character/pet-observation.ts';
import {turnEvidence} from '../src/chat/turn-evidence.ts';
import {PersonaMemory} from '../src/chat/memory-store.ts';
import {Attention} from '../src/work/attention.ts';
import {ModelBudget} from '../src/chat/state.ts';
import {previewPet} from '../life-room-fixed-v3.2/pet-provider.mjs';
import {createRoomServer} from '../life-room-fixed-v3.2/server.mjs';

const hour=3600000;
const library={roomId:'study',zone:'study',label:'书房阅读凳',supportId:'reading-bench',atDesktop:false,moving:false,activity:'reading'};
const hall={roomId:'hall',zone:'hall.living',label:'客厅',supportId:null,atDesktop:false,moving:false,activity:'idle'};
const arrive=(m,id,site,now)=>m.observeHouse(hall,site,{id,petContact:true},undefined,now);

test('a promised house visit survives restart and may be redirected by the owner; arrival alone never settles a meal',()=>{
  const folder=mkdtempSync(join(tmpdir(),'fish-promised-visit-')),file=join(folder,'memory.sqlite'),now=Date.now();
  let m=new PersonaMemory(file,{channel:'local'});
  try{
    m.observeHouse(hall,'home',undefined,undefined,now);
    const source={basis:m.room().id,report:{when:'finish',conversation:'original-local-session'}};
    m.goRoom('dining','dinner',now,undefined,source);
    m.close();m=new PersonaMemory(file,{channel:'local'});
    const later=now+180000;
    m.goRoom('library','idle-book',later,undefined,{basis:'dinner',autonomous:true});
    assert.equal(m.room().id,'dinner');assert.equal(m.roomCallbacks()[0].fact,undefined);
    m.observeHouse({...hall,activity:'eating'},'dining',undefined,undefined,later);
    assert.equal(m.roomCallbacks()[0].fact,undefined);
    m.observeHouse(hall,'dining',{id:'dinner',meal:true},undefined,later+10);
    assert.match(m.roomCallbacks()[0].fact,/白米饭/);
    assert.equal(m.roomCallbacks()[0].conversation,source.report.conversation);
    m.releaseRoomCallback('dinner');assert.deepEqual(m.roomCallbacks(),[]);
    m.goRoom('library','book',later+20,undefined,{basis:'dinner',report:{when:'finish',conversation:'second-session'}});
    m.goRoom('home','owner-new-trip',later+30,undefined,{basis:'book'});
    assert.match(m.roomCallbacks()[0].fact,/换了去处/);
    m.releaseRoomCallback('book');assert.deepEqual(m.roomCallbacks(),[]);
  }finally{m.close();}
});

test('older QQ history cannot wake the character or rewind the relationship clock; a new message settles a promised wake',()=>{
  const file=join(mkdtempSync(join(tmpdir(),'fish-house-wake-')),'memory.sqlite'),now=Date.now();
  const m=new PersonaMemory(file,{channel:'local'}),qq=new PersonaMemory(file,{channel:'qq'});
  try{
    const at=t=>new Date(now+t).toISOString();
    m.observeHouse(hall,'home',undefined,undefined,now);
    m.record('before-nap','owner','先睡会儿，醒了跟我说一声。',at(100));
    m.goRoom('bed','nap',now+200,undefined,{basis:m.room().id,report:{when:'finish',conversation:'from-the-house'}});
    const bed={...hall,roomId:'bedroom',zone:'bedroom',supportId:'bed',activity:'resting'};
    m.observeHouse(bed,'bed',{id:'nap'},undefined,now+300);
    const deadline=m.room().sleepUntil;assert.ok(deadline>now+300);
    qq.record('offline-new-to-us','owner','刚才路过画廊。',at(-1000));
    assert.ok(qq.event('offline-new-to-us'));assert.equal(m.status().lastOwnerAt,at(100));
    assert.equal(m.room().sleepUntil,deadline);assert.equal(m.roomCallbacks()[0].fact,undefined);
    qq.record('while-en-route','owner','你先走，不用等我。',at(250));
    assert.equal(m.room().sleepUntil,deadline);assert.equal(m.roomCallbacks()[0].fact,undefined);
    qq.record('hello','owner','咦，楼下是什么声音？',at(2000));
    assert.equal(m.room().sleepUntil,0);const callback=m.roomCallbacks()[0];
    assert.match(callback.fact,/醒/);assert.equal(callback.at,at(2000));assert.equal(callback.conversation,'from-the-house');
    m.goRoom('sofa','her-next-idea',now+120000,undefined,{basis:'nap',autonomous:true});assert.equal(m.room().id,'her-next-idea');
  }finally{m.close();qq.close();}
});

test('care know-how is shared before the first house visit; supplies can be revisited after restart without seeing through walls',()=>{
  const file=join(mkdtempSync(join(tmpdir(),'fish-pantry-')),'memory.sqlite'),now=Date.now();
  let m=new PersonaMemory(file,{channel:'qq'});
  try{
    const before=m.surroundings(now);
    assert.equal(before.petCare,petCare);assert.equal(before.pet,undefined);
    assert.deepEqual(turnEvidence(m,m.snapshot('',[]),[],before).household,{petCare,observed:null});
    const pet=m.pet(now);
    assert.equal(pet.capacity,petCare.bowlCapacity);
    for(const [hours,stage] of [[petCare.mealEveryHours,'hungry'],[petCare.weakAfterHours,'weak'],[petCare.faintsAfterHours,'fainted']]){
      assert.equal(petView(pet,now+hours*hour).stage,stage);
    }
    m.observeHouse(hall,'home',undefined,undefined,now);
    const unseen=m.surroundings(now).pet;
    assert.deepEqual(unseen,{lastCare:null});
    assert.match(petSupplyReview(unseen,now).basis,/没有亲自查看/);
    assert.equal(petSupplyReview(unseen,now+100,now),undefined);
    m.goRoom('petCheck','check-before-stock',now+1000);
    m.observeHouse(hall,'petCheck',undefined,undefined,now+1500);
    const checked=m.recordPetObservation({kind:'inspect-bowl',visitId:'check-before-stock',place:'厨房食盆旁',actorWorld:[10,0,8],bowlWorld:[10.6,0,8]},now+1500);
    assert.equal(checked.bowl,0);assert.match(petSupplyReview(m.surroundings(now+1500).pet,now+1500).basis,/上次亲眼看到/);
    m.goRoom('petBowl','supply',now+2000);arrive(m,'supply','petBowl',now+4000);
    assert.equal(m.finishPetCare('supply','feed',now+4500).receipt.result,'stocked');
    m.goRoom('petBed','touch-after-supply',now+5000);arrive(m,'touch-after-supply','petBed',now+5500);
    assert.equal(m.finishPetCare('touch-after-supply','pet',now+5600).receipt.result,'nuzzled');
    m.close();
    const legacy=new DatabaseSync(file);
    legacy.prepare("UPDATE meta SET body=json_remove(body,'$.lastStockedAt') WHERE id='room.pet-observations.v1'").run();
    legacy.close();m=new PersonaMemory(file,{channel:'local'});
    const later=now+4500+petCare.mealEveryHours*hour;
    m.observeHouse(library,'library',undefined,undefined,later);
    assert.equal(m.pet(later).bowl,0); // Real stock settled; she is upstairs.
    const known=m.surroundings(later).pet;
    assert.equal(known.lastStockedAt,new Date(now+4500).toISOString());
    assert.equal(known.lastBodyCheck,undefined);assert.equal(known.lastSeenEatingAt,undefined);
    assert.equal(petSupplyReview(known,later-1),undefined);
    const review=petSupplyReview(known,later);
    assert.equal(review.at,new Date(now+4500).toISOString());assert.match(review.basis,/再去看看|去看看/);
    assert.equal(petSupplyReview(known,later+1000,later),undefined);
    assert.equal(newPetNeed(known,later),undefined);
  }finally{m.close();}
});

test('a new inspection can confirm the same need without summoning another decision',()=>{
  const start=Date.now(),stamp=(seconds)=>new Date(start+seconds*1000).toISOString();
  const last={sourceId:'begging-1',at:stamp(0),condition:'hungry'};
  const checked={kind:'inspect-pet',sourceId:'look-1',at:stamp(12),place:'客厅',stage:'hungry',hunger:66,fullness:34};
  assert.equal(newPetNeed({lastBodyCheck:checked},start+13000,last),undefined);
  assert.equal(newPetNeed({lastBodyCheck:checked},start+3600000),undefined);
  assert.equal(newPetNeed({lastBodyCheck:checked},start+13000,checked.sourceId),undefined);
  const worse={...checked,sourceId:'saw-collapse',stage:'fainted',at:stamp(20)};
  assert.equal(newPetNeed({lastBodyCheck:worse},start+21000,last).condition,'fainted');
  assert.equal(newPetNeed({lastBodyCheck:worse,lastSeenEatingAt:stamp(22)},start+23000,last),undefined);
  const later={...checked,sourceId:'next-visit',at:stamp(960)};
  assert.equal(newPetNeed({lastBodyCheck:later},start+961000,last).observation.sourceId,'next-visit');
});

test('the sofa book keeps its page during ball play, and the same visit earns one experience after reopen',()=>{
  const file=join(mkdtempSync(join(tmpdir(),'fish-sofa-book-')),'memory.sqlite'),now=Date.now();
  let m=new PersonaMemory(file);
  const visit='read-on-sofa',read={...hall,supportId:'living.sofa',activity:'reading'};
  const playing={...hall,activity:'playing-with-pet'},id='game-'+visit;
  try{
    m.observeHouse(hall,'home',undefined,undefined,now);
    m.goRoom('sofaRead',visit,now+100);
    m.observeHouse(read,'sofaRead',{id:visit},undefined,now+1000);
    for(const seconds of [6,11,16,21]){
      const t=now+seconds*1000;m.observeHouse(read,'sofaRead',undefined,undefined,t);m.tickRoom(t);
    }
    assert.equal(m.room().pages,1);
    assert.throws(()=>m.finishPetCare(id,'play',now+21500,visit),/pet_not_at_site/);
    for(const seconds of [22,28,34,40,46]){
      const t=now+seconds*1000;m.observeHouse(playing,'sofaRead',undefined,undefined,t);m.tickRoom(t);
    }
    assert.equal(m.room().pages,1);
    const fed=m.pet(now+46000).lastFedAt;
    assert.throws(()=>m.finishPetCare('different-id','play',now+46000,visit),/pet_not_at_site/);
    const first=m.finishPetCare(id,'play',now+46000,visit).receipt;
    assert.equal(first.result,'played');assert.equal(m.pet(now+46000).lastFedAt,fed);
    m.close();m=new PersonaMemory(file);
    assert.deepEqual(m.finishPetCare(id,'play',now+46100,visit).receipt,first);
    for(const seconds of [47,53,59,65]){
      const t=now+seconds*1000;m.observeHouse(read,'sofaRead',undefined,undefined,t);m.tickRoom(t);
    }
    assert.equal(m.room().pages,2);
  }finally{m.close();}
});

test('an unavailable reader keeps her open book when she declines the seal',async()=>{
  const {createSofaReading}=await import('../life-room-fixed-v3.2/sofa-reading.mjs');
  const reader=createSofaReading(),answers=[];
  const pet={snapshot:()=>({play:{id:'reading',phase:answers.length?'skipped':'invite'}}),
    answerPlay(id,answer){answers.push([id,answer]);return true;}};
  const book={title:'潮窗手记',page:2,total:3,available:false};
  reader.start('reading',book);reader.updateBook('reading',book);
  const phases=new Set();
  for(let n=0;n<180;n++){reader.step(1/30,pet);phases.add(reader.current.phase);}
  assert.deepEqual(answers,[['reading',false]]);
  assert.ok(phases.has('pin-page'));assert.ok(!phases.has('stand'));
  assert.equal(reader.current.phase,'read');assert.equal(reader.current.page,2);
});

test('chat remembers only first-hand pet signs and separate readings, including after restart and across channels',()=>{
  const file=join(mkdtempSync(join(tmpdir(),'fish-pet-observations-')),'memory.sqlite'),now=Date.now();
  let m=new PersonaMemory(file);
  const a=[10,0,8],near=[10.8,0,8],far=[14,0,8];
  const observe=(kind,extra={},time=now)=>m.recordPetObservation({kind,place:'厨房地面',actorWorld:a,petWorld:near,bowlWorld:near,...extra},time);
  try{
    m.pet(now-16*hour);
    m.observeHouse(library,'library',undefined,undefined,now);
    assert.equal(observe('begging',{evidenceId:'ask1'}),null);
    assert.deepEqual(m.surroundings(now).pet,{lastCare:null});
    m.observeHouse(hall,'home',undefined,undefined,now);
    assert.equal(observe('begging',{evidenceId:'ask1',petWorld:far}),null);
    assert.equal(observe('begging',{evidenceId:'ask1',actorWorld:[10,3,8]}),null);
    const sign=observe('begging',{evidenceId:'ask1'});
    assert.deepEqual(Object.keys(sign).sort(),['sourceId','at','place','kind','detail'].sort());
    assert.deepEqual(observe('begging',{evidenceId:'ask1'},now+100),sign);
    assert.equal(observe('fainted'),null);
    const visitId='read-two-places',check={visitId},walk={...hall,moving:true};
    m.goRoom('petCheck',visitId,now+1000);
    m.observeHouse(walk,null,undefined,undefined,now+1300);
    assert.equal(observe('inspect-bowl',check,now+1300),null);
    m.observeHouse(hall,'petCheck',undefined,undefined,now+2000);
    const bowl=observe('inspect-bowl',check,now+2200);
    assert.deepEqual([bowl.bowl,bowl.capacity],[0,3]);
    assert.equal(m.surroundings(now+2200).pet.lastBodyCheck,undefined);
    assert.equal(observe('inspect-pet',{...check,petWorld:far},now+2200),null);
    assert.equal(observe('inspect-pet',{visitId:'another-visit'},now+2200),null);
    const body=observe('inspect-pet',check,now+6000);
    assert.deepEqual([body.stage,body.hunger,body.fullness],['hungry',64,36]);
    assert.equal(body.bowl,undefined);
    assert.notEqual(body.sourceId,bowl.sourceId);
    assert.deepEqual(observe('inspect-pet',check,now+9000),body);
    assert.equal(m.pet(now+9000).lastCare,null);
    const knowledge=m.surroundings(now+9000).pet;
    m.close();m=new PersonaMemory(file,{channel:'qq'});
    assert.equal(m.pet(now+12*hour).stage,'fainted');
    assert.deepEqual(m.surroundings(now+12*hour).pet,knowledge);
    assert.equal(observe('fainted',{},now+12*hour),null);
    m.observeHouse({...hall,zone:'hall.upper'},'upper',undefined,undefined,now+12*hour);
    assert.equal(observe('fainted',{},now+12*hour),null);
  }finally{m.close();}
});

test('the next pet visit can start after a final receipt even if the previous frame is still in flight',async()=>{
  const app=createRoomServer({port:0}),connection=new AbortController();
  await new Promise(resolve=>app.listen(0,'127.0.0.1',resolve));
  const url='http://127.0.0.1:'+app.address().port+'/api/';
  const post=async(path,data)=>(await fetch(url+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(data)})).json();
  let events;
  try{
    const response=await fetch(url+'events',{signal:connection.signal});
    events=response.body.getReader();
    const hello=await events.read();
    assert.match(new TextDecoder().decode(hello.value),/"connected":true/);
    await post('state',{activeRequest:null});
    const pat={type:'care',action:'pet',request_id:'pat-before-meal'};
    const meal={type:'care',action:'feed',request_id:'next-meal'};
    assert.equal((await post('command',pat)).status,'queued');
    const contact={activeRequest:pat.request_id,roomId:'hall',actor:{floor:'ground'},interaction:{kind:'care',phase:'contact',action:'pet',together:true}};
    await post('state',contact);
    await post('receipt',{request_id:pat.request_id,status:'running'});
    assert.equal((await post('command',meal)).error,'busy');
    assert.ok((await post('pet/complete',{request_id:pat.request_id})).receipt);
    await post('receipt',{request_id:pat.request_id,status:'completed'});
    await post('state',contact);
    assert.equal((await post('command',meal)).status,'queued');
    assert.equal((await post('command',{...meal,request_id:'extra-meal'})).error,'busy');
  }finally{
    await events?.cancel().catch(()=>{});connection.abort();
    app.closeAllConnections();await new Promise(resolve=>app.close(resolve));
  }
});

test('the standalone room keeps previous care receipts across later actions and reopen',()=>{
  const file=join(mkdtempSync(join(tmpdir(),'fish-preview-reopen-')),'pet.json');
  const old=careForPet(newPet(Date.now()),'old-pat','pet',Date.now());
  writeFileSync(file,JSON.stringify(old));
  const first=previewPet(file);
  first.complete('meal','feed');
  const second=previewPet(file);
  assert.deepEqual(second.previous('old-pat'),old.lastCare);
  assert.equal(second.complete('old-pat','pet').pet.lastCare.id,'meal');
  assert.throws(()=>second.complete('old-pat','feed'),/conflict/);
});

test('a legacy one-portion save keeps its meal and follows the original hunger clock',()=>{
  const birth=100000,at=h=>birth+h*hour,pet=newPet(birth);
  assert.deepEqual([14.99,15,20.99,21,24.99,25,168].map(h=>petView(pet,at(h)).stage),
    ['full','hungry','hungry','weak','weak','fainted','fainted']);
  const stocked=careForPet(pet,'early','feed',at(1));
  assert.equal(stocked.bowl,1);assert.equal(stocked.lastCare.result,'stocked');
  assert.equal(petView(stocked,at(26)).lastFedAt,at(15));
  assert.equal(petView(stocked,at(26)).stage,'full');
  assert.equal(petView(stocked,at(40)).stage,'fainted');
  assert.equal(careForPet(stocked,'pat','pet',at(40)).lastCare.result,'unresponsive');
  assert.equal(careForPet(stocked,'rescue','revive',at(40)).lastFedAt,at(40));
});

test('three stock visits fill the bowl once each, and independent meals are dated when due',()=>{
  const birth=100000,at=h=>birth+h*hour;
  let pet=newPet(birth);
  for(let n=1;n<=3;n++){
    pet=careForPet(pet,'stock-'+n,'feed',at(n));
    assert.equal(pet.lastCare.result,'stocked');assert.equal(pet.bowl,n);
    assert.deepEqual(careForPet(pet,'stock-'+n,'feed',at(n)),pet);
  }
  const full=careForPet(pet,'one-too-many','feed',at(4));
  assert.equal(full.lastCare.result,'full-bowl');assert.equal(full.bowl,3);
  for(const [age,meal,remaining,stage,hunger] of [
    [0,0,3,'full',0],[15,15,2,'full',0],[30,30,1,'full',0],[45,45,0,'full',0],
    [60,45,0,'hungry',60],[66,45,0,'weak',84],[70,45,0,'fainted',100],[150,45,0,'fainted',100]]){
    const v=petView(full,at(age));
    assert.deepEqual([v.lastFedAt,v.bowl,v.capacity,v.stage,v.hunger,v.fullness],[at(meal),remaining,3,stage,hunger,100-hunger]);
  }
  const fed=careForPet(full,'feed-now','feed',at(61));
  assert.equal(fed.lastCare.result,'ate');assert.equal(fed.bowl,0);assert.equal(fed.lastFedAt,at(61));
  assert.equal(careForPet(fed,'pack-one','feed',at(61)).bowl,1);
});

test('preview persists clock-consumed stock, preserves receipts and cannot consume it again on reopen',()=>{
  const file=join(mkdtempSync(join(tmpdir(),'fish-stock-reopen-')),'pet.json'),now=Date.now();
  const birth=now-31*hour;
  writeFileSync(file,JSON.stringify({...newPet(birth),bowl:3}));
  const preview=previewPet(file),atOpen=preview.read();
  assert.equal(atOpen.bowl,1);assert.equal(atOpen.lastFedAt,birth+30*hour);
  assert.equal(JSON.parse(readFileSync(file,'utf8')).pet.bowl,1);
  preview.complete('fill-again','feed');
  const resumed=previewPet(file);assert.equal(resumed.read().bowl,2);
  assert.equal(resumed.complete('fill-again','feed').pet.bowl,2);
});

test('food and feelings require a fresh visit, and its original receipt survives replay and restart',()=>{
  const file=join(mkdtempSync(join(tmpdir(),'fish-pet-reopen-')),'memory.sqlite'),now=Date.now();
  let m=new PersonaMemory(file);
  try{
    m.pet(now-25*hour);m.observeHouse(library,'library',undefined,undefined,now);
    m.goRoom('petBowl','rescue',now);
    assert.throws(()=>m.finishPetCare('rescue','revive',now),/pet_not_at_site/);
    arrive(m,'rescue','petBowl',now+3000);
    m.saveHouseCheckpoint({pet:{place:'客厅宠物窝旁'}});
    assert.throws(()=>m.finishPetCare('rescue','revive',now+16000),/pet_not_at_site/);
    m.close();m=new PersonaMemory(file);
    assert.equal(m.room().scene.pending,true);
    assert.equal(m.pet(now+16000).stage,'fainted');
    arrive(m,'rescue','petBowl',now+17000);
    const actual=m.finishPetCare('rescue','revive',now+18000);
    assert.equal(actual.pet.stage,'full');assert.equal(actual.receipt.result,'revived');
    assert.equal(actual.receipt.place,'客厅宠物窝旁');assert.match(actual.receipt.summary,/在客厅宠物窝旁/);
    assert.equal(m.room().target,'library');assert.ok(m.room().scene.pending);
    m.close();m=new PersonaMemory(file);
    assert.deepEqual(m.finishPetCare('rescue','revive',now+20000).receipt,actual.receipt);
    assert.throws(()=>m.finishPetCare('rescue','pet',now+20000),/pet_receipt_conflict/);
    assert.equal(m.pendingPetExperience(now+4000),undefined);
    const fresh=m.pendingPetExperience(now+20000);
    m.goRoom('petBed','second-trip',now+21000);
    arrive(m,'second-trip','petBed',now+24000);
    const second=m.finishPetCare('second-trip','pet',now+25000);
    assert.equal(second.receipt.mayAppraise,false);
    assert.deepEqual(m.pendingPetExperience(now+25000),fresh);
    assert.deepEqual(m.finishPetCare('rescue','revive',now+26000).receipt,actual.receipt);
  }finally{m.close();}
});

test('a witnessed sign reaches the resident clock before choice and enjoyment only follows contact',async()=>{
  const folder=mkdtempSync(join(tmpdir(),'fish-pet-life-')),m=new PersonaMemory(join(folder,'memory.sqlite')),now=Date.now();
  const inputs=[];
  try{
    m.pet(now-21*hour+5000);
    m.observeHouse(library,'library',undefined,undefined,now);
    const sign={kind:'begging',evidenceId:'first-encounter',place:'客厅地毯',actorWorld:[10,0,8],petWorld:[11,0,8]};
    assert.equal(m.recordPetObservation(sign,now),null);
    assert.deepEqual(m.surroundings(now).pet,{lastCare:null});
    const generate=async o=>{
      const prompt=o.messages.flatMap(msg=>{try{return [JSON.parse(msg.content)];}catch{return [];}}).find(msg=>msg.source==='host_attention');
      inputs.push(prompt);
      const seen=prompt.discoveries[0];
      const goFeed=!seen&&prompt.context.room.pet.lastSign.kind==='weak';
      const v={emotion:seen?'happy':'concerned',room:goFeed?'petBowl':null,action:goFeed?'move':'quiet',work:null,
        appraisal:seen?{p:.7,a:.1,d:.2,weight:.55,turn:false,cause:'看见小家伙自己吃完了。'}:null,
        reply:'',reason:seen?'把书接着读。':'去看它。',nextSeconds:120};
      const usage={total_tokens:1};o.onComplete({output:JSON.stringify(v),usage,done:true,finish:'stop'});return {output:o.validate(v),usage};
    };
    const work={view:()=>({enabled:false,active:[]}),reviewPersonal:()=>{},personalResults:()=>[]};
    const make=()=>new Attention(folder,m,work,new ModelBudget(join(folder,'usage.json')),'test',()=>{},generate);
    const signal=new AbortController().signal;
    const a=make();await a.tick(now,true,true,signal);
    assert.equal(inputs.length,0,'a hungry animal in another room woke her without a sign');
    m.observeHouse(hall,'home',undefined,undefined,now);
    assert.equal(m.recordPetObservation(sign,now).kind,'begging');
    await a.tick(now,true,true,signal);assert.equal(a.view().error,undefined);
    assert.equal(inputs[0].context.room.pet.lastSign.kind,'begging');assert.equal(inputs[0].discoveries.length,0);
    assert.equal(inputs[0].context.room.pet.lastSign.fullness,undefined);
    m.recordPetObservation({...sign,evidenceId:'another-encounter'},now+1200);
    await make().tick(now+1300,true,true,signal);
    assert.equal(inputs.length,1,'the same need woke the resident again after restart');
    assert.equal(m.recordPetObservation({...sign,kind:'weak'},now+6000).kind,'weak');
    await make().tick(now+6100,true,true,signal);
    assert.equal(inputs.length,2);assert.equal(inputs[1].context.room.pet.lastSign.kind,'weak');
    const trip=m.room();assert.equal(trip.target,'petBowl');assert.ok(trip.scene.pending);
    const previous=m.feeling(now).affect.eventAt;
    arrive(m,trip.id,'petBowl',now+8000);
    assert.equal(m.pet(now+8000).stage,'weak');
    assert.equal(m.feeling(now+8000).affect.eventAt,previous);
    const {receipt}=m.finishPetCare(trip.id,'feed',now+8400);assert.equal(receipt.result,'ate');
    m.observeHouse(library,'library',{id:m.room().id},undefined,now+11000);
    const before=m.feeling(now+12000).affect.p;
    await make().tick(now+12000,true,true,signal);
    assert.match(inputs[2].discoveries[0].material[0].excerpt,/低头吃完/);
    assert.ok(m.feeling(now+12000).affect.p>before);
    assert.equal(m.pendingPetExperience(now+12000),undefined);
    await make().tick(now+13000,true,true,signal);
    assert.equal(inputs.length,3);assert.equal(a.notices('qq:any').length,0);
  }finally{m.close();}
});

test('pet care pauses the self-chosen hobby and resumes its original interest and page cursor',()=>{
  const folder=mkdtempSync(join(tmpdir(),'fish-pet-hobby-')),m=new PersonaMemory(join(folder,'memory.sqlite')),now=Date.now();
  try{
    m.observeHouse(library,'library',undefined,undefined,now);
    const original=m.room(),interest={id:'chosen-interest',revision:2};
    const file=join(folder,'attention.json');
    const pastime={visit:original.id,site:'library',start:0,chosen:interest.id,interests:[interest]};
    writeFileSync(file,JSON.stringify({ownerId:null,nextAt:null,focus:0,notices:[],pastime}));
    const watcher=new Attention(folder,m,{},new ModelBudget(join(folder,'budget.json')),'',()=>{});
    m.goRoom('petBowl','care',now);
    watcher.observeRoomHobby(now,false);
    assert.deepEqual(JSON.parse(readFileSync(file,'utf8')).pastime,pastime);
    arrive(m,'care','petBowl',now+2000);m.finishPetCare('care','feed',now+5000);
    watcher.observeRoomHobby(now+5000,false);
    const restored=JSON.parse(readFileSync(file,'utf8')).pastime;
    assert.deepEqual(restored,{...pastime,visit:m.room().id});
    m.goRoom('home','new-manual-trip',now+6000);
    watcher.observeRoomHobby(now+6000,false);
    assert.equal(JSON.parse(readFileSync(file,'utf8')).pastime,undefined);
  }finally{m.close();}
});
