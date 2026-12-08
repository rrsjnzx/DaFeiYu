const hour=3600000;
// These are features of the house she lives in. Knowing how to care for her
// pet is independent of having seen the bowl or the animal today.
export const petCare={
  animal:'家里养的蓝白小鲸宠，窝在一楼客厅沙发旁。',
  feed:'食盆在厨房外沿，到那里就能取用家里备好的宠物粮，一次添一餐。它饱着就存起来，饿了会吃。空碗只表示里面没有存粮。',
  bowlCapacity:3,mealEveryHours:15,weakAfterHours:21,faintsAfterHours:25,
  rhythm:'从上一餐算。到饭点有存粮，它自己吃一餐；没有便找食，再久会虚弱、饿晕。发现它晕倒就到它跟前扶起来喂。'
} as const;
const mealInterval=petCare.mealEveryHours*hour;
export const petBowlCapacity=petCare.bowlCapacity;
export type PetAction='feed'|'pet'|'revive'|'play';
export type PetStage='full'|'hungry'|'weak'|'fainted';
const outcomes={
  ate:'我在厨房把食物放进碗里，看见小家伙低头吃完了。',
  stocked:'我在厨房的食盆添了一餐粮。',
  revived:'我蹲下来托起饿晕的小家伙喂食，看着它睁开眼，自己吃完了。',
  nuzzled:'我蹲下来摸了摸它，它抬头用脸蹭了蹭我的手。',
  played:'小家伙来沙发边邀我玩。我们把软球来回传了两轮。',
  'full-bowl':`我看了看，食盆里已经装满了 ${petBowlCapacity} 餐粮。`,
  unresponsive:'小家伙饿晕了，没有抬头，需要我蹲下来扶着喂。',
  awake:'小家伙是清醒的。'
};
export type PetReceipt={id:string;action:PetAction;at:number;result:keyof typeof outcomes;summary:string;mayAppraise:boolean;place?:string};
export type PetState={lastFedAt:number;bowl:number;lastCare:PetReceipt|null;lastPleasantAt:number|null};
export const newPet=(now:number):PetState=>({lastFedAt:now,bowl:0,lastCare:null,lastPleasantAt:null});

// Consume each available serving at its due time, including across a shutdown.
export function settlePet(pet:PetState,now:number):PetState {
  const mealsDue=Math.floor((now-pet.lastFedAt)/mealInterval);
  const eaten=Math.min(mealsDue,pet.bowl);
  if(eaten<=0)return pet;
  return {...pet,lastFedAt:pet.lastFedAt+eaten*mealInterval,bowl:pet.bowl-eaten};
}
export function petView(saved:PetState,now:number){
  const pet=settlePet(saved,now),age=Math.max(0,now-pet.lastFedAt);
  const stage:PetStage=age>=petCare.faintsAfterHours*hour?'fainted':age>=petCare.weakAfterHours*hour?'weak':age>=mealInterval?'hungry':'full';
  const fullness=Math.round(100*Math.max(0,1-age/(petCare.faintsAfterHours*hour)));
  return {...pet,stage,capacity:petBowlCapacity,fullness,hunger:100-fullness};
}
export const petSite=(action:PetAction)=>action==='play'?'sofaRead':action==='pet'?'petBed':'petBowl';

export function careForPet(saved:PetState,id:string,action:PetAction,now:number):PetState{
  if(saved.lastCare?.id===id){
    if(saved.lastCare.action!==action)throw Error('pet_receipt_conflict');
    return settlePet(saved,now);
  }
  const pet=settlePet(saved,now),{stage}=petView(pet,now);
  let result:PetReceipt['result'],bowl=pet.bowl,lastFedAt=pet.lastFedAt;
  if(stage==='fainted'){
    result=action==='revive'?'revived':'unresponsive';
    if(action==='revive')lastFedAt=now;
  }else if(action==='play')result='played';
  else if(action==='pet')result='nuzzled';
  else if(action==='revive')result='awake';
  else if(stage!=='full'){result='ate';lastFedAt=now;}
  else if(bowl>=petBowlCapacity)result='full-bowl';
  else {result='stocked';bowl++;}
  const pleasant=result==='ate'||result==='revived'||result==='nuzzled'||result==='played';
  const mayAppraise=pleasant&&(pet.lastPleasantAt===null||now-pet.lastPleasantAt>=2*hour);
  return {lastFedAt,bowl,lastCare:{id,action,at:now,result,summary:outcomes[result],mayAppraise},
    lastPleasantAt:mayAppraise?now:pet.lastPleasantAt};
}
