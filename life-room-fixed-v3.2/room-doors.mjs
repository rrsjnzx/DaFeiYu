import {SCENE} from './scene-data.mjs';
import {WHITEBOX} from './whitebox.mjs';

// Door faces traced on the approved 1568 × 1003 hall painting. The walking
// destination is the existing registered landmark on that door's storey.
const faces=[
  ['dsh_office','left-door',[[393,499],[460,484],[460,631],[393,648]]],
  ['entertainment','middle-door',[[936,455],[1008,469],[1008,616],[936,602]]],
  ['stock_research','right-door',[[1352,551],[1421,563],[1421,720],[1352,707]]],
  ['study','upper-middle-door',[[943,217],[1005,226],[1005,349],[943,338]]],
  ['bedroom','upper-right-door',[[1352,246],[1415,254],[1415,407],[1352,393]]]
];
export const ROOM_DOORS=faces.map(([roomId,landmarkId,face])=>({
  roomId,name:WHITEBOX.doors.find(d=>d.id===roomId).name,
  landmark:SCENE.landmarks.find(p=>p.id===landmarkId),face
}));
export const findDoor=target=>ROOM_DOORS.find(d=>target===d.roomId||target===d.landmark.id||target==='door.'+d.roomId);
export function doorAt([x,y]){
  return ROOM_DOORS.find(({face})=>face.every(([a,b],i)=>{
    const [c,d]=face[(i+1)%face.length];
    return (c-a)*(y-b)-(d-b)*(x-a)>=0;
  }));
}
