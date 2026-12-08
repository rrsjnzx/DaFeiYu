// Coordinates are pixels on the 1568 × 1003 room plate. A contact is on
// the tread or gallery floor underneath the member at that image column.
export const RAILS = [];

function member(id, surface, polygon, base) {
  const rail={id,surface,polygon,base};
  if(surface==='upper'){
    const x=(base[0][0]+base.at(-1)[0])/2;
    rail.wing=id.startsWith('gallery-left-')?'left':id.startsWith('gallery-right-')?'right':x<779?'left':x>794?'right':'corner';
  }
  RAILS.push(rail);
}

// Left and right galleries have different slopes. At each real post these
// stations give x, top/underside of the blue rail, top/underside of the white
// crossbar, and floor contact. The posts and caps have their own outlines.
const leftGallery = [
  [175,396,409,428,437,471], [239,384,397,415,424,456],
  [301,372,384,401,411,442], [361,360,373,389,398,429],
  [421,349,361,377,386,416], [483,337,349,365,374,403],
  [543,325,338,353,362,391], [604,314,326,341,350,378],
  [664,302,315,329,338,366], [725,291,303,317,325,353],
  [786,279,292,306,314,343],
];
const rightGallery = [
  [786,279,292,306,314,343], [842,294,307,320,328,355],
  [899,306,319,332,340,368], [955,318,331,344,353,380],
  [1012,329,342,356,365,393], [1068,340,353,367,376,404],
  [1125,350,363,378,387,417], [1181,360,373,389,398,427],
  [1233,369,382,399,408,439], [1286,378,391,410,419,456],
];

// The whitebox has two gallery edges, x=3.2 on the left and z=3.2
// on the right. A foot staying inside its wing stays behind that guard
// even when the wide 2-D shoulder extends beyond the projected foot.
const wingExtent={left:[3.2,14],right:[3.2,12.3]};
export function galleryContact(wing,column){
  const side=wing==='corner'?'left':wing;
  const posts=side==='left'?leftGallery:rightGallery;
  if(wing==='corner')return 6.4;
  const index=posts.findIndex(p=>p[0]>=column);
  const last=posts.length-1;
  let t=0;
  if(index<0)t=1;
  else if(index>0){const a=posts[index-1][0],b=posts[index][0];t=(index-1+(column-a)/(b-a))/last;}
  const [first,end]=wingExtent[side];
  return 3.2+(side==='left'?end+(first-end)*t:first+(end-first)*t);
}
export function galleryMargin(wing,actor,contactDepth){
  const [x,,z]=actor.worldPoint,projected=contactDepth-x-z;
  if(actor.mode!=='stairs'&&actor.floor!=='upper')return projected;
  const sideMargin=side=>{
    const across=side==='left'?x:z,along=side==='left'?z:x;
    const [start,end]=wingExtent[side];
    const beyond=Math.max(0,start-along,along-end);
    // At the open landing and the other side of the elbow the guard ends.
    // Blend to ordinary view depth over the width of the 0.60m foot disc.
    const sideWeight=1-Math.min(1,beyond/.60);
    return projected+(3.2-across-projected)*sideWeight;
  };
  if(wing==='corner')return Math.max(sideMargin('left'),sideMargin('right'));
  return sideMargin(wing);
}
function gallerySpans(name, stations) {
  for (let i = 1; i < stations.length; i++) {
    const [a, b] = [stations[i-1], stations[i]];
    const base = [[a[0],a[5]], [b[0],b[5]]];
    member(`gallery-${name}-handrail-${i}`, 'upper',
      [[a[0],a[1]],[b[0],b[1]],[b[0],b[2]],[a[0],a[2]]], base);
    // At the landing the blue stair handrail passes in front of the crossbar.
    if (name === 'right' && i === stations.length-1) {
      member('gallery-right-crossbar-before-stairs', 'upper',
        [[1233,399],[1257,404],[1250,411],[1233,408]], base);
      member('gallery-right-crossbar-after-stairs', 'upper',
        [[1268,415],[1274,407],[1281,409],[1281,417],[1273,416]], base);
    } else {
      member(`gallery-${name}-crossbar-${i}`, 'upper',
        [[a[0],a[3]],[b[0],b[3]],[b[0],b[4]],[a[0],a[4]]], base);
    }
  }
}
gallerySpans('left', leftGallery);
gallerySpans('right', rightGallery);

// x edges measured on the two upright faces; contact follows the bottom
// corner of each post. Balusters darken on different sides on the two wings.
const galleryPosts = [
  [167,182,403,470,472,470], [233,246,392,455,456,455],
  [295,308,381,441,443,441], [355,368,369,428,430,428],
  [414,428,357,415,417,415], [477,489,345,402,404,402],
  [537,550,334,390,392,390], [598,611,322,377,379,377],
  [658,671,311,365,367,365], [719,731,299,352,354,352],
  [779,794,288,342,344,342], [836,848,303,353,356,355],
  [892,906,315,366,369,368], [949,962,327,378,381,380],
  [1005,1019,338,391,394,392], [1061,1074,350,402,405,404],
  [1119,1133,360,415,418,416], [1174,1187,370,426,429,427],
];
for (const [l,r,top,bl,bc,br] of galleryPosts) {
  const x = Math.round((l+r)/2);
  member(`gallery-post-${x}`, 'upper',
    [[l,top],[r,top],[r,br],[x,bc],[l,bl]], [[l,bl],[r,br]]);
}
// The last intermediate gallery post disappears behind the staircase.
member('gallery-post-1233','upper',
  [[1227.5,379],[1239,379],[1239,424],[1227.5,436]], [[1228,437],[1239,440]]);

// Small gold finials have a rounded head, a neck and a flared brass seat.
for (const [x,y,base] of [
  [301.5,367,442],[420.5,345,416],[542.5,322,391],[663.5,300,366],
  [786.5,276.5,343],[899,304,368],[1011.5,326,393],[1125.5,347,417],
]) {
  const profile = [[-7.6,6],[-6,4],[-3.7,3.3],[-5.2,1.2],[-5.6,-1.5],
    [-4.8,-3.8],[-2.9,-5.6],[-.5,-6.2],[2.5,-5.7],[4.6,-4.1],[5.8,-1.4],
    [5.6,1.3],[4.1,3.4],[3.4,4.5],[6.8,5.8],[7.4,7.6],[2.5,9],[-2.5,8.7],[-7,7.6]];
  member(`gallery-finial-${Math.round(x)}`, 'upper',
    profile.map(([dx,dy]) => [x+dx,y+dy]), [[x-7,base],[x+7,base]]);
}
member('gallery-left-newel-crown','upper',[
  [164.6,399],[166,397],[171.5,395.5],[169.7,394],[168.3,391.7],[168.3,389],
  [169.5,386.2],[172,384.6],[175,384],[178.4,385.1],[180.3,387.2],[181,390.7],
  [180,393],[177.6,395.2],[181.8,396.4],[184,398.5],[184,405.9],
  [181,408],[174.5,409.4],[166.5,407.6],[164.6,406],
], [[165,470],[184,470]]);

// Measured blue stair end-to-end silhouette. Intermediate stations account
// for the slight change of direction near the top turn into the square post.
const stairRail = [
  [903,764,783],[908,757.5,780.5],[920,745.5,765.7],[940,725,745.7],
  [960,705,725.5],[980,685,705.5],[1000,665,685.5],[1020,645.5,665.5],
  [1040,626,645.5],[1060,605.5,626],[1080,585.5,606],[1100,565.5,586],
  [1120,545.5,566.5],[1140,525.5,546],[1160,505.5,526],[1180,485,505.7],
  [1200,464.5,485.5],[1220,443.5,464.5],[1240,422.5,443.5],
  [1260,401.5,421.5],[1275,386.5,405.5],[1280,383.6,400.5],
  [1284,385,396.5],[1286.4,387.5,393],
];

// A few tread noses run in front of the bottom of a post. This table stops
// the individual white shafts at their first painted tread contact.
// [left edge, right edge, bottom left, bottom centre, bottom right]
const stairPosts = [
  [906.5,913.5,832,832,831],[921.5,930.5,829,830,829],
  [936.5,947.2,809,811,810],[955.2,964.5,790,792,791],
  [971.5,981.3,771,774,772],[988.3,997.3,752,754,753],
  [1004.5,1013.3,735,738,736],[1020.4,1029.4,715,718,718],
  [1036.5,1045.3,713,716,714],[1052.5,1062.3,694,697,695],
  [1069.5,1078.5,675,678,676],[1085.4,1094.5,656,659,657],
  [1101.4,1110.4,641,645,644],[1117.5,1126.4,622,624,624],
  [1133.6,1142.4,618,620,619],[1150.4,1160.2,598,601,599],
  [1166.5,1175.5,579,582,580],[1183.4,1191.6,560,563,561],
  [1199.5,1207.5,541,544,542],[1215.5,1223.5,522,524,524],
  [1231.5,1240.4,505,507,507],[1247.5,1256.5,501,503,501],
  [1264.5,1272.5,481,483,482],
];
const contacts = [[899,851], ...stairPosts.map(([l,r,,bc]) => [(l+r)/2,bc]), [1286.4,456]];
function interpolate(stations, x, column) {
  const i = stations.findIndex(s => s[0] >= x);
  if (i === 0) return stations[0][column];
  if (i < 0) return stations.at(-1)[column];
  const a = stations[i-1], b = stations[i];
  return a[column] + (b[column]-a[column])*(x-a[0])/(b[0]-a[0]);
}
for (let i=1;i<stairRail.length;i++) {
  const [a,b] = [stairRail[i-1],stairRail[i]];
  member(`stairs-handrail-${i}`, 'stairs',
    [[a[0],a[1]],[b[0],b[1]],[b[0],b[2]],[a[0],a[2]]],
    [[a[0],interpolate(contacts,a[0],1)],[b[0],interpolate(contacts,b[0],1)]]);
}
for (const [l,r,bl,bc,br] of stairPosts) {
  member(`stairs-baluster-${Math.round((l+r)/2)}`, 'stairs', [
    [l,interpolate(stairRail,l,2)-1],[r,interpolate(stairRail,r,2)-1],
    [r,br],[(l+r)/2,bc],[l,bl],
  ], [[l,bl],[r,br]]);
}
member('stairs-lower-newel','stairs',[
  [888.5,770],[890.3,767.5],[896,765.4],[893.6,764],[891.6,761.3],[891.2,758],
  [892.2,755],[894.7,752.5],[898,751.4],[901,751.8],[904,753.8],
  [905.6,756.5],[906.2,759.5],[905,762.5],[902.3,765.2],[906.5,766.2],
  [909,768.4],[909.7,777.6],[906.5,781.4],[906.4,847.8],[899,851.4],
  [891,849.5],[890.5,781.8],[888.5,779.6],
], [[889,849],[909.5,849]]);
// The landing newel is shared by both rails at full upper-storey height.
member('landing-newel','upper',[
  [1277.5,380],[1278.5,377.5],[1282.5,375.6],[1280.7,373.4],[1279.5,370.2],
  [1279.6,367.5],[1281,364.4],[1283.6,362.4],[1286.1,361.8],
  [1289,362.7],[1291.4,364.8],[1292.9,367.8],[1292.8,370.8],[1291.5,373],
  [1289.3,375],[1293.4,375.7],[1295.2,378.5],[1294.7,390.3],
  [1294.7,454.7],[1286.8,456.9],[1278.8,454.9],[1279,397.8],[1277.5,391.8],
], [[1278.5,454.8],[1295,455]]);
