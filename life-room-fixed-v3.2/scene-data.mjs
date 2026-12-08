import {registeredObstacles,worldToPlate,plateToWorld,floorElevation,splitAtRegistrationEdges} from './whitebox.mjs';
import {stairFootContacts} from './stair-depth.mjs';

// Dimensions in metres, from the V8 shell and the native furniture assembly.
const height=128/(80.81220356417685*0.9702957262759965),radius=.30;
const stairs={x0:12.3,x1:13.85,upperZ:3.2,lowerZ:10.48,rise:4,thickness:.20};
// V8's underside is a continuous inclined soffit. Each upper tread has
// its own horizontal contact; its underside shares this slope with the next.
const headroomEnd=stairs.lowerZ-(height+stairs.thickness)*(stairs.lowerZ-stairs.upperZ)/stairs.rise;
const roofInset=7*height/4;
const roofLimit=14-roofInset;
const atticFront=28-8*14/12.16;
const atticCut=atticFront-roofLimit;
export const floors=[
 {id:'ground',worldBoundary:[[0,0],[14,0],[14,14],[0,14]]},
 {id:'upper',worldBoundary:[[0,0],[14,0],[14,3.2],[3.2,3.2],[3.2,14],[0,14]]},
 {id:'attic',worldBoundary:[[roofInset,roofInset],[roofLimit,roofInset],[roofLimit,atticCut],[atticCut,roofLimit],[roofInset,roofLimit]]}
];
function surfacePoint(floor,[x,z]){return worldToPlate([x,floorElevation(floor),z],floor);}
for(const floor of floors){
 const boundary=floor.worldBoundary;
 floor.boundary=boundary.flatMap((a,i)=>splitAtRegistrationEdges(floor.id,a,boundary[(i+1)%boundary.length]).slice(0,-1)).map(p=>surfacePoint(floor.id,p));
}
const allFurniture=registeredObstacles();
const lowFlight=[[stairs.x0,headroomEnd],[stairs.x1,headroomEnd],[stairs.x1,stairs.lowerZ],[stairs.x0,stairs.lowerZ]];
const obstacles=[...allFurniture,{id:'stairs-low-solid',label:'梯板低净空',floor:'ground',worldPolygon:lowFlight,polygon:lowFlight.map(p=>surfacePoint('ground',p))}];
const onSurface=(floor,world)=>({floor,world,point:worldToPlate(world,floor)});
function portal(id,kind,floor,toFloor,worldPath,path){
 return {id,kind,from:onSurface(floor,worldPath[0]),to:onSurface(toFloor,worldPath.at(-1)),worldPath,path};
}
const centre=(stairs.x0+stairs.x1)/2;
const stairApproach=[centre,0,stairs.lowerZ+radius+.09],upper=[centre,4,stairs.upperZ];
const stairExit=[centre,4,stairs.upperZ-radius-.06];
const contacts=stairFootContacts(stairs);
const stairWorld=[stairApproach,...contacts.world,upper,stairExit];
const stairPath=[worldToPlate(stairApproach,'ground'),...contacts.plate,worldToPlate(upper,'upper'),worldToPlate(stairExit,'upper')];
// The approved hatch edit moved the opening on screen. This portal uses the
// two registered floors; the old hidden V8 mouth remains in the source model.
const ladderBase=plateToWorld([438,370],'upper'),mouth=plateToWorld([438,184],'attic');
const ladderExit=[6.35,8,10.75];
// At this height the crown of a 128px body reaches the far lip of the hatch.
const crownAtRim=[ladderBase[0],8-height,ladderBase[2]];
const portals=[
 portal('main-stairs','stairs','ground','upper',stairWorld,stairPath),
 {...portal('attic-ladder','ladder','upper','attic',[ladderBase,crownAtRim,[ladderBase[0],8,ladderBase[2]],mouth,ladderExit],
   [worldToPlate(ladderBase,'upper'),[438,296],[438,184],[438,184],worldToPlate(ladderExit,'attic')]),
   // The two surveyed floor charts disagree at the painted opening. The shaft
   // is vertical. Change charts only at its mouth, without inventing a walk.
   transfer:{from:[ladderBase[0],8,ladderBase[2]],to:mouth,plate:[438,184],kind:'cutaway-chart-seam'}}
];
const places=[
 ['start','客厅前方','ground',[11.4,0,13.45]],
 ['sofa-front','沙发前','ground',[9.3,0,9.7]],['sofa-back','沙发后','ground',[6.5,0,9.5]],
 ['living-right','客厅右侧','ground',[10.4,0,7.3]],['dining','餐厅','ground',[6.65,0,11.9]],
 ['pouf-back','圆垫后沿','ground',[7.077,0,11.812]],['pouf-front','圆垫前方','ground',[9.064,0,13.349]],
 ['kitchen','灶台旁','ground',[3.35,0,9.8]],['fridge-approach','冰箱前','ground',[2.12,0,12.9]],
 ['left-door','一楼左门','ground',[.72,0,6.5]],['middle-door','一楼中门','ground',[3.6,0,.72]],['right-door','一楼右门','ground',[10.9,0,.72]],
 ['under-stairs','楼梯高段下方','ground',[13.04,0,4.86]],
 ['lower-stair-back','第一阶后侧','ground',[11.9,0,9.4]],['lower-stair-front','第一阶前方','ground',[13.075,0,10.9]],
 ['gap-cabinet-low','梯底内侧','ground',[11.88,0,4.86]],['gap-cabinet-high','梯底外侧','ground',[13.68,0,4.86]],
 ['upper-start','二楼楼梯平台','upper',stairWorld.at(-1)],['upper-right-door','二楼右门','upper',[10.9,4,.9]],
 ['upper-middle-door','二楼中门','upper',[3.6,4,.9]],['upper-corner','二楼转角','upper',[2.72,4,2.65]],
 ['upper-left','二楼左廊','upper',[2.0,4,12]],['ladder-base','阁楼梯脚','upper',ladderBase],
 ['gallery-left-edge','左廊栏边','upper',[2.87,4,7.5]],['gallery-right-edge','右廊栏边','upper',[8.4,4,2.85]],
 ['attic-start','阁楼入口旁','attic',ladderExit],
 ['attic-letters','阁楼书信前','attic',[6.35,8,10.6]],['attic-archive','阁楼档案前','attic',[7.82,8,9.58]],
 ['attic-memory','阁楼柜前','attic',[9.0,8,8.04]],['attic-right','纪念物篮前','attic',[10.5,8,6.75]],
 ['gap-sofa-west','沙发与茶几之间','ground',[9.3,0,11.25]],['gap-sofa-east','沙发与茶几之间另一端','ground',[9.3,0,9.28]],
 ['gap-kitchen-east','厨房与餐桌之间','ground',[3.25,0,10.71]],['gap-kitchen-west','厨房与餐桌另一端','ground',[1.87,0,11.30]],
 ['gap-chair-back','餐区盆栽旁','ground',[6.63,0,10.75]],['gap-chair-front','餐椅侧方','ground',[6.68,0,12.4]],
 ['gap-dining-sofa-back','餐区至客厅入口','ground',[6.53,0,9.38]],['gap-dining-sofa-front','餐区至客厅出口','ground',[6.74,0,12.68]]
];
const landmarks=places.map(([id,label,floor,world])=>({id,label,...onSurface(floor,world)}));
export const SCENE={
 version:'fixed-view-v3.2',width:1568,height:1003,
 calibration:{units:'metres',collisionRadius:radius,visibleCharacterHeight:128,characterHeight:height,stairs},
 floors,obstacles,portals,landmarks,
 tour:['pouf-back','pouf-front','dining','fridge-approach','kitchen','sofa-back','sofa-front','gap-cabinet-low','under-stairs','right-door','lower-stair-back','lower-stair-front','gallery-right-edge','gallery-left-edge','upper-left','attic-archive','attic-memory','start']
};
