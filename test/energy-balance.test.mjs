import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {initialLife,advanceLife,settleEnergy,observedEnergy,energyUseFor,lifeContext} from '../src/chat/character-life.ts';
import {PersonaMemory} from '../src/chat/memory-store.ts';

const hour=3600000,minute=60000;
const bed={roomId:'bedroom',zone:'bedroom',label:'卧室',supportId:null,activity:'resting',moving:false,atDesktop:false};
const chair={...bed,label:'桌边',supportId:'desktop-chair',activity:'chat',atDesktop:true};
const start=Date.parse('2026-12-04T07:00:00+08:00');

test('an observed day spends different amounts on work, walking, reading and games and recovers overnight',()=>{
  const schedule=[
    ['explore','studying',2],['work','working',3],['leisure','seated',1],
    ['work','working',2],['leisure','walking',1],['leisure','seated',1.5],
    ['leisure','playing',1],['quiet','idle',1],['leisure','seated',1],
    ['explore','studying',1],['leisure','seated',1.5],['rest','sleeping',8]
  ];
  const memory=new PersonaMemory(':memory:');
  let t=start;
  try{
    const rows=[];
    for(const [activity,use,hours] of schedule){
      const before=memory.life(t).energy;
      memory.syncLife(activity,t,use==='sleeping',hours*60,use);
      const until=t+hours*hour;
      while(t<until){t+=minute;memory.syncLife(activity,t,use==='sleeping',hours*60,use);}
      const after=memory.life(t).energy;
      rows.push({activity:use,hours,before,after});
      assert.ok(after>=0&&after<=1);
      assert.ok(use==='seated'||use==='sleeping'?after>before:after<before);
    }
    assert.equal(t-start,24*hour);
    assert.ok(rows.at(-1).after>=.9&&rows.at(-1).after<1);
    assert.ok(Math.min(...rows.map(r=>r.after))>.05);
    const proof=process.env.DAFEIYU_ENERGY_DAY_RESULT;
    if(proof)writeFileSync(proof,JSON.stringify({scenario:'隔离的正常生活数据库，每个在线分钟记一次实际活动采样，日程用于验算收支；独立的无人决策另测。',from:new Date(start).toISOString(),to:new Date(t).toISOString(),rows},null,2)+'\n');
  }finally{memory.close();}
});

test('recovery tapers, idle sitting cannot fill the meter and missing observation never counts as work',()=>{
  const base=initialLife(start,null);
  assert.ok(settleEnergy(.1,'sleeping',1)-.1>settleEnergy(.8,'sleeping',1)-.8);
  assert.ok(settleEnergy(.1,'seated',1)<settleEnergy(.1,'sleeping',1));
  assert.ok(settleEnergy(.1,'seated',24)<=.75);
  assert.equal(settleEnergy(.92,'seated',2),.92);
  assert.ok(settleEnergy(.3,'working',1)<settleEnergy(.3,'playing',1));
  assert.ok(settleEnergy(.3,'playing',1)<settleEnergy(.3,'studying',1));
  for(const use of ['seated','sleeping','working','walking','playing','studying','idle']){
    assert.ok(Math.abs(settleEnergy(settleEnergy(.55,use,.25),use,.5)-settleEnergy(.55,use,.75))<1e-12);
  }
  assert.equal(advanceLife({...base,activity:'work'},start+5*hour).energy,base.energy);
  assert.equal(lifeContext(base,start-1).energyUse,'idle');
  assert.equal(observedEnergy([{state:'running',station:{site:'entertainment',state:'arrived',startedAt:'now'}}],'work','working'),'playing');
  assert.equal(observedEnergy([{state:'running',awaitingTool:true}],'work','sitting'),'seated');
  assert.equal(energyUseFor('quiet','resting'),'seated');assert.equal(energyUseFor('explore','reading'),'studying');
});

test('house sleep earns only the reached bed interval, survives restart and stops on departure',()=>{
  const path=join(mkdtempSync(join(tmpdir(),'benyu-rest-balance-')),'memory.sqlite');
  let memory=new PersonaMemory(path);
  try{
    memory.observeHouse(chair,'desktop',undefined,undefined,start);
    memory.goRoom('bed','nap',start+1,undefined,{basis:memory.room(start).id,autonomous:true,sleepMinutes:30});
    const arrive=start+5*minute,back=arrive+2*hour;
    memory.observeHouse(bed,'bed',{id:'nap'},undefined,arrive);
    const before=memory.life(arrive).energy;
    memory.close();memory=new PersonaMemory(path);memory.tickRoom(back);
    const expected=+settleEnergy(before,'sleeping',.5).toFixed(2);
    assert.equal(memory.life(back).energy,expected);
    memory.close();memory=new PersonaMemory(path);memory.tickRoom(back+hour);
    assert.equal(memory.life(back+hour).energy,expected);
    memory.observeHouse(bed,'bed',undefined,'fresh-start',back+hour);
    memory.goRoom('bed','later',back+hour+1,undefined,{basis:memory.room().id});
    const arrival=back+hour+minute;
    memory.observeHouse(bed,'bed',{id:'later'},undefined,arrival);
    assert.ok(memory.room(arrival).sleepUntil>arrival);
    memory.observeHouse({...chair,moving:true},null,undefined,undefined,arrival+10*minute);
    const woke=memory.life(arrival+10*minute);
    assert.equal(woke.activity,'quiet');assert.equal(woke.energyUse,'idle');
    assert.equal(memory.life(arrival+3*hour).energy,woke.energy);
  }finally{memory.close();}
});

test('returning to actual work cuts a sleeping desktop pose short and later samples spend energy',()=>{
  const memory=new PersonaMemory(':memory:');
  try{
    memory.syncLife('rest',start,true,90);
    const resume=start+15*minute;
    const atWork=memory.syncLife('work',resume,true,undefined,'working');
    assert.equal(atWork,start);
    const first=memory.life(resume);
    assert.equal(first.sleep.ended,resume);
    assert.equal(first.activity,'work');
    for(let t=resume+minute;t<=resume+hour;t+=minute)memory.syncLife('work',t,false,undefined,'working');
    assert.ok(memory.life(resume+hour).energy<=first.energy-.11);
  }finally{memory.close();}
});

test('the resident meter credits a sofa after arrival and supports an awake visit to the bedside',()=>{
  const memory=new PersonaMemory(':memory:');
  try{
    const seated={roomId:'hall',zone:'hall.living',label:'沙发',supportId:'living.sofa',atDesktop:false,moving:false,activity:'sitting'};
    memory.observeHouse(chair,'desktop',undefined,undefined,start);
    memory.syncObservedLife([],null,undefined,start);
    assert.equal(memory.life(start).energyUse,'seated');
    memory.syncObservedLife([],{mode:'outside',pose:'outside',contact:'none'},undefined,start+50);
    assert.equal(memory.life(start+50).energyUse,'idle');
    memory.goRoom('sofa','sofa-visit',start+500,undefined,{basis:memory.room(start).id,autonomous:true});
    memory.observeHouse({...seated,supportId:null,moving:true,activity:'walking'},null,undefined,undefined,start+1000);
    memory.syncObservedLife([],null,undefined,start+1000);
    assert.equal(memory.life(start+1000).energyUse,'walking');
    memory.observeHouse(seated,'sofa',{id:'sofa-visit'},undefined,start+2500);
    memory.syncObservedLife([],null,undefined,start+2500);
    assert.equal(memory.life(start+2500).energyUse,'seated');
    memory.goRoom('bed','awake',start+3000,undefined,{basis:'sofa-visit',autonomous:true,sleepMinutes:0});
    memory.observeHouse(bed,'bed',{id:'awake'},undefined,start+3500);
    memory.syncObservedLife([],null,undefined,start+3500);
    assert.equal(memory.life(start+3500).energyUse,'seated');
    assert.equal(memory.room(start+3500).sleepUntil,0);
  }finally{memory.close();}
});
