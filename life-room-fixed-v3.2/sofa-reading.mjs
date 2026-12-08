import {sofa,sofaBallTiming} from './sofa-motion.mjs';

const transfer=new Set(['stand','sit']);
const onFloor=new Set(['wait-ball','pick-ball','roll-ball']);
export const readingAtSeat=phase=>!transfer.has(phase)&&!onFloor.has(phase);
export const bookOnSeat=phase=>transfer.has(phase)||onFloor.has(phase);

// A book stays bookmarked while the seal and ball move in the room. The
// physical return, not a timer, releases the next throw and the return to reading.
export function createSofaReading(){
  let story=null;
  const set=phase=>{story.fromPin=phase==='reopen-book'&&story.phase==='pin-page';story.phase=phase;story.elapsed=0;};
  function start(visit,book){
    if(story?.visit===visit)return;
    story={visit,title:book?.title??'潮窗手记',page:book?.page??1,total:book?.total??3,
      managed:!!book,progress:0,available:!book,phase:'reopen-book',elapsed:0,bookmark:null,throws:0};
  }
  function updateBook(visit,book){
    if(!story||visit!==story.visit||!book)return;
    story.available=book.available;
    if(story.phase==='read'&&story.page!==book.page){story.page=book.page;set('turn-page');}
    story.title=book.title;story.total=book.total;
  }
  function step(dt,pet){
    if(!story)return;
    const s=story,p=pet.snapshot().play;
    s.elapsed+=dt;
    switch(s.phase){
      case 'read':
        if(p?.phase==='invite'){s.bookmark=s.page;set('look');}
        else if(!s.managed&&s.page<s.total&&(s.progress+=dt)>=18){s.progress-=18;s.page++;set('turn-page');}
        break;
      case 'turn-page': if(s.elapsed>=.82)set('read');break;
      case 'look': if(s.elapsed>=.8)set('pin-page');break;
      case 'pin-page':
        if(s.elapsed>=.75){
          if(p?.phase==='invite'&&pet.answerPlay(p.id,s.available)&&s.available)set('close-book');
          else set('reopen-book');
        }
        break;
      case 'close-book': if(s.elapsed>=.85)set('stow-book');break;
      case 'stow-book': if(s.elapsed>=.85)set('stand');break;
      case 'stand': if(s.elapsed>=sofa.duration.stand)set('wait-ball');break;
      case 'wait-ball':
        if(!p||['complete','skipped'].includes(p.phase))set('sit');
        else if(p.canRoll)set('pick-ball');
        break;
      case 'pick-ball': if(s.elapsed>=sofaBallTiming.pick){s.released=false;set('roll-ball');}break;
      case 'roll-ball':
        if(s.elapsed>=sofaBallTiming.release&&!s.released&&p?.canRoll){s.released=pet.rollBall(p.id);if(s.released)s.throws++;}
        if(s.elapsed>=sofaBallTiming.rollEnd)set('wait-ball');break;
      case 'sit': if(s.elapsed>=sofa.duration.sit)set('reopen-book');break;
      case 'reopen-book': if(s.elapsed>=1.05){if(s.bookmark!=null){s.page=s.bookmark;s.bookmark=null;}set('read');}break;
    }
  }
  return {start,step,updateBook,get current(){return story;},clear(){story=null;},
    restore(saved){if(saved?.visit&&Number.isFinite(saved.elapsed)&&Number.isInteger(saved.page))story={...saved};}};
}
