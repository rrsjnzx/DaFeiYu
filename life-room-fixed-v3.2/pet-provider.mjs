import {readFileSync,writeFileSync,renameSync,mkdirSync} from 'node:fs';
import path from 'node:path';
import {newPet,petView,careForPet,settlePet} from '../build/character/room-pet.js';

// The standalone art viewer has its own save. Electron supplies the character's
// shared store instead. Both entry points use the same feeding and hunger rules.
export function previewPet(file){
  let state,receipts=new Map();
  if(file)try{
    const saved=JSON.parse(readFileSync(file,'utf8'));
    state=saved.pet??saved;
    receipts=new Map(saved.receipts??[]);
    if(state.lastCare)receipts.set(state.lastCare.id,state.lastCare);
  }catch(error){if(error.code!=='ENOENT')throw error;}
  function save(next,history){
    if(file){
      mkdirSync(path.dirname(file),{recursive:true});
      const tmp=file+'.'+process.pid+'.tmp';
      writeFileSync(tmp,JSON.stringify({pet:next,receipts:[...history]}));renameSync(tmp,file);
    }
    state=next;receipts=history;
  }
  if(!state)save(newPet(Date.now()),receipts);
  function read(){
    const now=Date.now(),settled=settlePet(state,now);
    if(settled!==state)save(settled,receipts);
    return petView(state,now);
  }
  return {
    read,
    previous:id=>receipts.get(id),
    begin:id=>id,
    complete(id,action){
      const prior=receipts.get(id);
      if(prior){
        if(prior.action!==action)throw Error('pet_request_conflict');
        return {pet:read(),receipt:prior};
      }
      const next=careForPet(state,id,action,Date.now());
      save(next,new Map(receipts).set(id,next.lastCare));return {pet:petView(next,Date.now()),receipt:next.lastCare};
    }
  };
}
