import {readingBook,paintingTitle,type Room} from '../character/room.ts';
import {homeSites} from '../character/home-sites.ts';
import type {DshWork} from './dsh-work.ts';

// A visit remembers what she chose to do, and how far along it already was.
// Only the room's observed progress may turn it into a personal discovery.
type InterestRef={id:string;revision:number};
type ReadingSite='library'|'sofaRead';
export type RoomHobby={visit:string;site:ReadingSite|'studio';start:number;chosen?:string;interests:InterestRef[];breakInterest?:InterestRef;breakSpent?:boolean;readyAtDesk?:boolean};
export type PersonalResult=ReturnType<DshWork['personalResults']>[number]&{visit?:string;possibleInterests?:InterestRef[];breakInterest?:InterestRef};
export const isReadingSite=(site:unknown):site is ReadingSite=>site==='library'||site==='sofaRead';
export const isRoomHobbySite=(site:unknown):site is RoomHobby['site']=>isReadingSite(site)||site==='studio';
export const roomHobbyProgress=(room:Room,site:RoomHobby['site'])=>isReadingSite(site)?room.pages:(room.sketch?.revision??0);
export function roomBreakReceipt(result:PersonalResult|undefined,pleasure:number|undefined,alreadyEnjoyed:boolean){
  const interest=result?.breakInterest,material=result?.material[0];
  if(!interest||!material||alreadyEnjoyed||pleasure!==undefined&&pleasure<0)return;
  return {interestId:interest.id,revision:interest.revision,receiptId:material.id,quote:material.excerpt};
}
export function roomHobbyResult(hobby:RoomHobby,room:Room,now:number):PersonalResult|undefined{
  const scene=room.scene,site=homeSites[hobby.site];
  if(room.id!==hobby.visit||room.target!==hobby.site||!scene||scene.pending||scene.error||scene.worksite||
    now-scene.observedAt>=12000||scene.observedTarget!==hobby.site||scene.presence.moving||
    scene.presence.supportId!==site.object||scene.presence.activity!==site.activity)return;
  const reading=isReadingSite(hobby.site),reached=roomHobbyProgress(room,hobby.site);
  if(reached<=hobby.start)return;
  // If the model was busy for two page turns, let it receive their actual text
  // in order instead of jumping straight to the latest page.
  const progress=reading?hobby.start+1:reached;
  const book=readingBook(room),title=reading?book.title:paintingTitle(room),sheet=room.sketch;
  if(!reading&&!sheet)return;
  const excerpt=reading?book.pages[progress-1]:`《${title}》${sheet!.finished?'已收笔':'的草稿'}，纸上共 ${sheet!.strokes.length} 笔，用色 ${[...new Set(sheet!.strokes.map(s=>s.color))].slice(-6).join('、')}。个人工作区已保存图片 ${sheet!.imageId}。`;
  if(!excerpt)return;
  const edition=reading?(book.id==='tide'?'':book.id+'-'):'sketch-'+sheet!.imageId+'-';
  // One book follows her between seats. Keep the legacy reading keys for
  // passages and rereads; the material's target records the actual seat.
  const collection=reading?'library':'studio';
  const pass=reading&&room.bookTurn?'visit'+room.bookTurn+'-':'';
  const sourceId='activity-house-'+collection+'-'+edition+pass+progress;
  return {id:sourceId,sourceId,visit:hobby.visit,title,at:new Date(now).toISOString(),state:'completed',summary:excerpt,reply:'',interest:hobby.interests.length===1?hobby.interests[0]:undefined,possibleInterests:hobby.interests,breakInterest:hobby.breakInterest,
    material:[{id:'house:'+collection+':'+edition+progress,kind:'reference',tool:'house.activity',target:site.label,excerpt}]};
}
