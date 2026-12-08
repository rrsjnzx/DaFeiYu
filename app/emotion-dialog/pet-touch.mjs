// A head tap or short stroke pets. A sustained press or larger drag lifts.
// Touch owns the body until release; movement does not resize the character.
export function headContains(point,bounds,mode){
 const x=(point.clientX-bounds.left)/bounds.width,y=(point.clientY-bounds.top)/bounds.height;
 if(mode==='seated')return x>=.22&&x<=.73&&y>=.29&&y<=.63;
 return mode==='outside'?x>=.22&&x<=.73&&y>=.10&&y<=.51:x>=.12&&x<=.88&&y>=.06&&y<=.73;
}
export function petTouch(region,{drag,contact,interrupt,isHead=()=>true,preview=()=>{}}){
 let pointer=null,start,last,direction=0,reversals=0,kind='none',timer,head=true;
 const rub=()=>{clearTimeout(timer);if(kind==='rubbed')return;kind='rubbed';interrupt();contact(kind);};
 const lift=()=>{if(pointer===null||kind==='held')return;clearTimeout(timer);preview(false);kind='held';interrupt();contact(kind);drag('lift-start',start);if(last)drag('lift-move',last);};
 const finish=e=>{
  if(pointer===null||(e?.pointerId!==undefined&&e.pointerId!==pointer))return;
  clearTimeout(timer);if(e?.type==='pointerup'&&head&&kind==='none')rub();
  if(kind==='held')drag('lift-end');preview(false);contact('none');
  const released=pointer;pointer=null;kind='none';
  if(region.hasPointerCapture?.(released))region.releasePointerCapture(released);
 };
 region.addEventListener('pointerdown',e=>{
  if(e.button!==0||pointer!==null)return;e.preventDefault();pointer=e.pointerId;region.setPointerCapture(pointer);
  start=last={x:e.screenX,y:e.screenY};head=isHead(e);direction=0;reversals=0;kind='none';
  if(head)preview(true,e);timer=setTimeout(lift,350);
 });
 region.addEventListener('pointermove',e=>{
  if(e.pointerId!==pointer)return;const point={x:e.screenX,y:e.screenY},dx=point.x-last.x;
  if(kind==='held'){drag('lift-move',point);last=point;return;}
  if(Math.abs(dx)>2){const next=Math.sign(dx);if(direction&&next!==direction)reversals++;direction=next;}
  last=point;
  const x=Math.abs(point.x-start.x),y=Math.abs(point.y-start.y);
  if(y>22||x>56||(!head&&Math.hypot(x,y)>28)){lift();return;}
  if(head&&(reversals>=1||x>=6))rub();
 });
 for(const name of ['pointerup','pointercancel','lostpointercapture'])region.addEventListener(name,finish);
 window.addEventListener('blur',finish);return finish;
}
