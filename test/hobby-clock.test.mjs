import test from 'node:test';
import assert from 'node:assert/strict';
import {tmpdir} from 'node:os';
import {mkdtempSync} from 'node:fs';
import {join} from 'node:path';
import {PersonaMemory} from '../src/chat/memory-store.ts';
import {advanceLife,initialLife,observedActivity,sleepOptions} from '../src/chat/character-life.ts';
import {createBodyLife} from '../app/emotion-dialog/body-life.mjs';

test('the same late-night bed honors a short nap, a full sleep, or a waking visit only after arrival',()=>{
  const now=Date.parse('2026-11-20T00:15:00+08:00'),arrived=now+14500;
  const options=sleepOptions(now,.12);
  assert.equal(options.nap.wakeLocal,'2026-11-20 00:45:00');assert.equal(options.full.wakeLocal,'2026-11-20 08:45:00');
  for(const minutes of [options.nap.minutes,options.full.minutes,0]){
    const file=join(mkdtempSync(join(tmpdir(),'sleep-choice-')),'case.sqlite');
    let m=new PersonaMemory(file);
    const chair={roomId:'bedroom',zone:'bedroom',label:'卧室',atDesktop:true,moving:false,activity:'chat',supportId:'desktop-chair'};
    const bed={...chair,atDesktop:false,activity:'resting',supportId:null};
    try{
      m.observeHouse(chair,'desktop',undefined,undefined,now);
      m.goRoom('bed','my-choice',now,m.status().focus,{basis:m.room(now).id,autonomous:true,sleepMinutes:minutes});
      assert.equal(m.room(now).sleepUntil,0);
      m.close();m=new PersonaMemory(file);
      m.observeHouse(bed,'bed',{id:'my-choice'},undefined,arrived);
      const due=minutes?arrived+minutes*60000:0;
      assert.equal(m.room(arrived).sleepUntil,due);
      m.observeHouse(bed,'bed',{id:'my-choice'},undefined,arrived+1000);
      assert.equal(m.room(arrived+1000).sleepUntil,due);
    }finally{m.close();}
  }
});

test('a pose, work queue, sustained reading, and wake-up never award enjoyment by elapsed time',()=>{
  const start=Date.now(),initial=initialLife(start,null);
  for(const activity of ['quiet','waiting','leisure','work','explore','rest']){
    let state=advanceLife(initial,start,activity);
    for(let minute=1;minute<=60;minute++)state=advanceLife(state,start+minute*60000,activity);
    assert.ok(state.fulfilment<=initial.fulfilment,activity);
    assert.deepEqual(advanceLife(state,start-1000,'quiet'),state,'clock rewind');
  }
  const body=createBodyLife({now:()=>start,random:()=>0});
  assert.equal(observedActivity([{state:'queued',personal:true}]),'waiting');
  body.update({working:true});assert.equal(body.target(),'work');
  body.update({working:true,reading:true});assert.equal(body.target(),'read');
  body.update({working:false});assert.equal(body.target(),'home');
});

test('a private sleep choice without a desktop persists; replay after waking cannot make her sleep again',()=>{
  const file=join(mkdtempSync(join(tmpdir(),'fish-sleep-offscreen-')),'life.sqlite');
  const t=Date.parse('2026-11-07T22:45:00+08:00');
  let m=new PersonaMemory(file);
  try{
    m.record('me','owner','明天见',new Date(t).toISOString());
    const focus=m.status().focus;
    m.restAlone('decision',focus,t+60000);
    const sleep=m.life(t+60000).sleep;
    assert.ok(sleep.until>t+6*3600000);m.close();m=new PersonaMemory(file);
    m.syncLife('quiet',sleep.started+120000);
    assert.equal(m.life(sleep.started+120000).activity,'rest');
    m.syncLife('quiet',sleep.until+1000);
    m.restAlone('decision',focus,sleep.until+2000);
    assert.equal(m.life(sleep.until+2000).activity,'quiet');
    assert.equal(m.life(sleep.until+2000).sleep.ended,sleep.until);
  }finally{m.close();}
});

test('resting in a leisure pose and waiting quietly produce the same valence; no model is constructed',()=>{
  const start=Date.now(),folder=mkdtempSync(join(tmpdir(),'fish-clock-'));
  function run(activity){
    const file=join(folder,activity+'.sqlite');
    let m=new PersonaMemory(file);
    m.record('start','owner','晚点回来',new Date(start).toISOString());m.syncLife(activity,start);
    const baseline=m.feeling(start).affect;
    for(let minute=1;minute<=100;minute++)m.syncLife(activity,start+minute*60000);
    const end=m.feeling(start+6000000).affect;
    assert.ok(end.p<baseline.p&&end.eventAt===baseline.eventAt);
    m.close();m=new PersonaMemory(file);
    try{assert.deepEqual(m.feeling(start+6000000).affect,end);return end.p;}finally{m.close();}
  }
  assert.equal(run('quiet'),run('leisure'));
});

test('actual desktop sleep survives a closed window, ends at its deadline once, and owner input wakes it',()=>{
  const day=Date.parse('2026-11-06T14:00:00+08:00');
  const m=new PersonaMemory(join(mkdtempSync(join(tmpdir(),'fish-sleep-')),'life.sqlite'));
  try{
    m.syncLife('quiet',day,false);assert.equal(m.life(day).sleep,undefined);
    m.syncLife('quiet',day+1000,true);
    const nap=m.life(day+1000).sleep;
    assert.equal(nap.until-nap.started,20*60000);
    m.syncLife('quiet',nap.started+4000);assert.equal(m.life(nap.started+4000).activity,'rest');
    assert.equal(m.syncLife('quiet',nap.until+60000,true),nap.started);
    assert.equal(m.life(nap.until+60000).sleep.ended,nap.until);
    m.syncLife('quiet',nap.until+63000,true);
    assert.equal(m.life(nap.until+63000).sleep.started,nap.started);
    m.syncLife('quiet',nap.until+64000,false);
    const night=Date.parse('2026-11-06T23:00:00+08:00');
    m.syncLife('quiet',night,true);const overnight=m.life(night).sleep;
    assert.ok(overnight.until-night>=6.5*3600000 && overnight.until-night<=8.5*3600000);
    m.record('wake','owner','还醒着吗？',new Date(night+120000).toISOString());
    assert.equal(m.life(night+120000).sleep.ended,night+120000);
    assert.equal(m.life(night+120000).activity,'quiet');
  }finally{m.close();}
});
