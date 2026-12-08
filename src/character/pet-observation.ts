import {petCare,type PetStage} from './room-pet.ts';

const signs={
  begging:'它贴近我，仰起头讨食。',
  weak:'它趴得很低，移动时显得费力。',
  fainted:'它倒在地上，没能抬起头。'
} as const;
export type PetSign=keyof typeof signs;
export type PetPerceptionInput={
  kind:PetSign|'inspect-bowl'|'inspect-pet';place:string;visitId?:string;evidenceId?:string;
  actorWorld:number[];petWorld?:number[];bowlWorld?:number[];
};
type Seen={sourceId:string;at:string;place:string};
export type SeenSign=Seen&{kind:PetSign;detail:string};
export type CheckedBowl=Seen&{kind:'inspect-bowl';bowl:number;capacity:number};
export type CheckedPet=Seen&{kind:'inspect-pet';stage:PetStage;fullness:number;hunger:number};
export type PetObservation=SeenSign|CheckedBowl|CheckedPet;
export type PetKnowledge={lastSign?:SeenSign;lastBowlCheck?:CheckedBowl;lastBodyCheck?:CheckedPet;lastSeenEatingAt?:string;lastStockedAt?:string};
export const describeSign=(kind:PetSign)=>signs[kind];

// Use only what she saw or put out herself. A meal interval passing is a
// reason to go look, never a receipt that a serving has been eaten.
export function petSupplyReview(pet:PetKnowledge,now:number,lastReview?:number){
  const period=petCare.mealEveryHours*3600000;
  if(lastReview!==undefined&&now-lastReview<period/3)return;
  const check=pet.lastBowlCheck,stock=pet.lastStockedAt;
  if(!check&&!stock)return {basis:'还没有亲自查看食盆的记录。趁方便时可以去认识一下它，先看看情况。'};
  if(stock&&(!check||stock>=check.at)){
    if(now-Date.parse(stock)>=period)return {at:stock,basis:'上次亲手备过粮，之后已过一个饭点，可以去看看还剩多少。'};
  }else if(check){
    if(check.bowl===0)return {at:check.at,basis:'上次亲眼看到碗空，之后还没备粮。可以顺路添一餐。'};
    if(now-Date.parse(check.at)>=Math.max(1,check.bowl-1)*period)
      return {at:check.at,basis:'距上次查看已过饭点，按当时存粮可以再去看看。',thenServings:check.bowl};
  }
}

// In-room events carry world metres from the same frame as the depicted pose.
// Both contacts are on the hall floor, even if another storey overlaps on screen.
export function nearPetObservation(input:PetPerceptionInput){
  const ground=(p?:number[]):p is number[]=>!!p&&p.length===3&&p.every(Number.isFinite)&&Math.abs(p[1]!)<.05;
  const a=input.actorWorld,b=input.kind==='inspect-bowl'?input.bowlWorld:input.petWorld;
  if(!ground(a)||!ground(b))return false;
  const distance=Math.hypot(a[0]!-b[0]!,a[2]!-b[2]!);
  return distance<=(input.kind==='weak'||input.kind==='fainted'?2.8:1.65);
}

export function lastObservedPetNeed(pet:PetKnowledge){
  const body=pet.lastBodyCheck,sign=pet.lastSign;
  const latest=body&&(!sign||body.at>=sign.at)?body:sign;
  if(!latest||pet.lastSeenEatingAt&&latest.at<=pet.lastSeenEatingAt)return;
  const condition=latest.kind==='inspect-pet'?latest.stage:latest.kind==='begging'?'hungry':latest.kind;
  if(condition==='full')return;
  return {condition,observation:latest};
}

export const petRecheckMinutes={hungry:15,weak:5,fainted:2} as const;
export type NoticedPetNeed={condition:Exclude<PetStage,'full'>;sourceId:string;at:string};
export function newPetNeed(pet:PetKnowledge,now:number,last?:NoticedPetNeed|string){
  const need=lastObservedPetNeed(pet);
  if(!need)return;
  const {sourceId,at}=need.observation,time=Date.parse(at);
  if(time>now||now-time>=15*60000||sourceId===(typeof last==='string'?last:last?.sourceId))return;
  if(last&&typeof last!=='string'&&last.condition===need.condition){
    // Looking again a few seconds later can confirm what she already knows.
    // A witnessed meal between two signs starts a separate episode.
    const interval=petRecheckMinutes[need.condition]*60000;
    if(time-Date.parse(last.at)<interval&&!(pet.lastSeenEatingAt&&pet.lastSeenEatingAt>last.at))return;
  }
  return need;
}
