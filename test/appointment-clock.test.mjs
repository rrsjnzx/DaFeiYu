import test from 'node:test';
import assert from 'node:assert/strict';
import {PersonaMemory} from '../src/chat/memory-store.ts';
import {attendAppointment,appointmentDeparture,appointmentReceiptId} from '../src/character/appointment.ts';

const chair={roomId:'bedroom',zone:'bedroom',label:'卧室',supportId:'desktop-chair',activity:'chat',moving:false,atDesktop:true};
const bed={...chair,supportId:null,activity:'resting',atDesktop:false};
const desk={roomId:'dsh_office',zone:'dsh_office',label:'办公室',supportId:'desk-stool',activity:'at-desk',moving:false,atDesktop:false};
const bench={roomId:'study',zone:'study',label:'书房',supportId:'reading-bench',activity:'reading',moving:false,atDesktop:false};
function arrange(t,due){
  const m=new PersonaMemory(':memory:',{channel:'local'});t.after(()=>m.close());
  const text='下回咱们去书房一起翻信封。',source='visit';
  m.record(source,'owner',text,new Date().toISOString());
  m.apply(source,[{zone:'important',action:'remember',text,dueAt:new Date(due).toISOString(),
    appointment:{destination:'library',acceptance:'说定啦，本鱼到书房等你。'},sourceIds:[source]}],m.snapshot(text,[source]));
  return m;
}
test('full sleep is bounded at actual bed arrival and the resident leaves a real running worksite at the departure time', async t=>{
  const now=Date.now(),due=now+180000,m=arrange(t,due),a=m.nextAppointment(),leave=appointmentDeparture(a);
  m.observeHouse(chair,'desktop',undefined,undefined,now);
  m.goRoom('bed','sleep',now,m.status().focus,{basis:m.room().id,autonomous:true,sleepMinutes:510});
  m.observeHouse(bed,'bed',{id:'sleep'},undefined,now+14000);
  assert.equal(m.room().sleepUntil,leave);
  m.restAlone('nap',m.status().focus,now+15000,510);
  assert.equal(m.life(now+15000).sleep.until,leave);
  m.goRoom('office','writing',leave-10000,undefined,{basis:m.room().id,worksite:{id:'in-flight',site:'office',phase:'going'}});
  m.observeHouse(desk,'office',{id:'writing'},undefined,leave-1000);assert.ok(m.startWorksite('in-flight','writing'));
  assert.equal(attendAppointment(m,leave-1),undefined);
  assert.equal(m.syncLife('quiet',leave,true),now+15000);
  assert.equal(attendAppointment(m,leave),'holding');assert.equal(m.room().target,'library');assert.equal(m.room().scene.worksite,undefined);
  const visit=m.room().id;
  const trip=m.goRoom('studio','new-job',leave+1000,undefined,{basis:visit,worksite:{id:'parallel',site:'studio',phase:'going'}});
  assert.equal(trip.id,visit);
  m.finishWorksite('in-flight');assert.equal(m.room().id,visit);
  assert.equal(m.nextWake(due),undefined);
  m.observeHouse(bench,'library',{id:visit},undefined,due-5000);
  assert.equal(attendAppointment(m,due-1),'holding');
  assert.equal(attendAppointment(m,due+510),'local');
  const receipt=JSON.parse(m.event(appointmentReceiptId(a.id,a.revision)).text);
  assert.equal(receipt.onTime,true);assert.equal(Date.parse(receipt.arrivalAt),due-5000);
  assert.equal(attendAppointment(m,due+1000),undefined);
  assert.equal(m.nextWake(due+1500).items.length,1);
});
test('a wrong seat or stale observation cannot prove attendance, and a real late arrival keeps its measured delay',t=>{
  const now=Date.now(),due=now+120000,m=arrange(t,due),a=m.nextAppointment();
  m.observeHouse(chair,'desktop',undefined,undefined,due-60000);attendAppointment(m,due-60000);
  const visit=m.room().id;m.observeHouse(chair,null,{id:visit},undefined,due);
  assert.equal(attendAppointment(m,due),'holding');assert.equal(m.nextWake(due),undefined);
  m.observeHouse(bench,'library',undefined,undefined,due+40000);
  assert.equal(attendAppointment(m,due+40650),'local');
  const receipt=JSON.parse(m.event(appointmentReceiptId(a.id,a.revision)).text);
  assert.equal(receipt.onTime,false);assert.equal(receipt.latenessMs,40000);
});

test('a pending trip does not block a concurrent conversation, and cancelling that trip stops its old legs',t=>{
  const now=Date.now(),due=now+120000,m=arrange(t,due),physical=m.nextAppointment();
  m.record('conversation','owner','到了时候也在这里碰个头。',new Date(now).toISOString());
  m.apply('conversation',[{zone:'important',action:'remember',text:'在对话里聚一聚',dueAt:new Date(due+500).toISOString(),
    appointment:{destination:null,acceptance:'本鱼会来的。'},sourceIds:['conversation']}],m.snapshot('',['conversation']));
  m.observeHouse(chair,'desktop',undefined,undefined,due-60000);
  attendAppointment(m,due-60000);const walking=m.room().id;
  assert.equal(m.room().scene.pending,true);
  assert.equal(attendAppointment(m,due+1500),'local');
  assert.equal(m.nextWake(due+1500).items.length,1);assert.equal(m.nextAppointment().id,physical.id);
  m.record('withdraw','owner','先别赶去书房了，今天不聚了。',new Date(due+1600).toISOString());
  m.apply('withdraw',[{zone:'important',action:'cancel',id:physical.id,sourceIds:['withdraw']}],m.snapshot('',['withdraw']));
  attendAppointment(m,due+2000);
  assert.notEqual(m.room().id,walking);assert.equal(m.room().scene.pending,false);
  assert.equal(m.event(appointmentReceiptId(physical.id,physical.revision)),undefined);
});
