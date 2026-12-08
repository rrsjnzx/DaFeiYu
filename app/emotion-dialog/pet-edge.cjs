// Keep the native surface on its monitor. The shared renderer moves the body
// through its transparent edge, avoiding Win32 offscreen-window move stalls.
function edgePlan(bounds,area,side){
 if(!['left','right'].includes(side))throw Error('pet_edge_invalid');
 const visible=side==='left'?area.x:area.x+area.width-bounds.width;
 const hidden=side==='left'?area.x-Math.round(bounds.width*.43):area.x+area.width-Math.round(bounds.width*.55);
 return {side,visible,offset:hidden-visible,y:bounds.y,steps:Math.ceil(Math.abs(bounds.x-visible)/56),direction:bounds.x>visible?'left':'right'};
}
module.exports={edgePlan};
