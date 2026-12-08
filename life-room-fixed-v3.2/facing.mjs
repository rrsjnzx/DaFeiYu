// Walk rows are diagonals. Turn columns lie between the rows in clockwise order.
const ring=[0,1,3,2];
export function turnDuration(from,to){
  if(from===to)return 0;
  const opposite=Math.abs(ring.indexOf(from)-ring.indexOf(to))===2;
  return opposite ? 0.28 : 0.14;
}

export function turnFrame(from,to,progress){
  const start=ring.indexOf(from),clockwise=(ring.indexOf(to)-start+4)%4;
  const count=Math.min(clockwise,4-clockwise),step=clockwise<=2?1:-1;
  const slot=Math.min(count*2,Math.floor(Math.max(0,progress)*(count*2+1)));
  const index=(start+Math.floor(slot/2)*step+4)%4;
  if(slot%2===0)return {sheet:'walk',row:ring[index],column:0};
  return {sheet:'turn',row:0,column:(index+(step<0?-1:0)+4)%4};
}
