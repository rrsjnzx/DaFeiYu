import type {QqMessage} from './qq-desktop.ts';

// At a real tail, two disjoint viewports describe a hole. The left edge is
// already accounted for. Rows on the right have never been handed to chat.
export type ScreenGap={at:number;left:string[];leftScope?:string;rightScope?:string;afterLeft:QqMessage[];right:QqMessage[]};

export function previousTail(previous:string[],current:string[],minimum=1){
  if(!previous.length||!current.length)return -1;
  const tail=previous.at(-1)!,end=current.lastIndexOf(tail),length=Math.min(end+1,previous.length);
  if(length<minimum||current.indexOf(tail)!==end||previous.indexOf(tail)!==previous.length-1)return -1;
  const shared=previous.slice(-length);
  return new Set(shared).size>=minimum&&shared.every((v,i)=>v===current[end+1-length+i])?end:-1;
}

// Observe the visible page without scrolling or changing focus. Only exact
// per-row identities within the same QQ process/document can bridge a gap.
// Two adjacent identities tie the page to an edge even if text is repeated.
export function extendScreenGap(gap:ScreenGap,page:QqMessage[],scope:string|undefined,signature:(r:QqMessage)=>string){
  if(!scope||scope!==gap.leftScope||scope!==gap.rightScope||page.length<2)return {changed:false};
  const order=page.map(signature);
  if(new Set(order).size!==order.length)return {changed:false};
  const left=gap.left.concat(gap.afterLeft.slice(-30).map(signature)).slice(-30);
  const rightStart=gap.right.slice(0,page.length).map(signature).reverse();
  const reversed=[...order].reverse();
  // A narrow viewport may have only one anchor at each edge. Accept this
  // only when the very same page shows both distinct known messages in order.
  const leftEnd=previousTail(left,order),rightEnd=previousTail(rightStart,reversed);
  if(leftEnd>=0&&rightEnd>=0){
    const rightIndex=page.length-1-rightEnd,head=page[leftEnd]!,tail=page[rightIndex]!;
    if(leftEnd<rightIndex&&(head.text!==tail.text||head.direction!==tail.direction))
      return {changed:true,missing:gap.afterLeft.concat(page.slice(leftEnd+1,rightIndex),gap.right)};
  }
  const intersection=previousTail(rightStart,reversed,2);
  let changed=false;
  if(intersection>=0){
    const prefix=page.slice(0,page.length-1-intersection);
    if(prefix.length){gap.right=prefix.concat(gap.right);changed=true;}
    const join=previousTail(left,gap.right.map(signature),2);
    if(join>=0)return {changed:true,missing:gap.afterLeft.concat(gap.right.slice(join+1))};
  }
  const start=previousTail(left,order,2);
  // A one-row contact with the right edge is insufficient proof. Do not
  // absorb known right-hand rows into the unconfirmed left extension.
  if(start>=0&&start+1<page.length&&!gap.right.some(r=>order.includes(signature(r)))){
    gap.afterLeft.push(...page.slice(start+1));changed=true;
  }
  return {changed};
}
