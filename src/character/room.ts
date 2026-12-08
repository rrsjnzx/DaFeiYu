import {elapsedSince,sleepMinutes} from '../chat/character-life.ts';
import type {SketchSheet} from './sketch.ts';
import {homeSites,homeSiteMenu,workSiteLabel,type WorkSite} from './home-sites.ts';
export type Floor='lower'|'upper'|'library'|'office'|'market';
export type Point={x:number;y:number;floor:Floor};
export const destinations=['sofa','fridge','computer','bed','studio','library','office','market','home'] as const;
export type Destination=keyof typeof homeSites;
export type RoomMilestone='arrival'|'progress'|'finish';
export type RoomCallback={visit:string;conversation:string;when:RoomMilestone;request?:{eventIds:string[];promise:string};fact?:string;at?:string;image?:{id:string;label:string}};

const readingMilestones={progress:'翻到下一页，已拿到这一页的实际内容',finish:'读完整本书的最后一页'};
const siteMilestones:Partial<Record<Destination,Partial<Record<RoomMilestone,string>>>>={
  library:readingMilestones,sofaRead:readingMilestones,studio:{progress:'一稿的笔迹已保存',finish:'整幅画已经完成'},
  dining:{finish:'吃完这顿饭'},petCheck:{finish:'完成对食盆和宠物的检查'},petBowl:{finish:'完成本次照料'},
  petBed:{finish:'完成本次照料'},bed:{finish:'实际睡醒'}
};
export function roomMilestones(site:Destination){return {arrival:'抵达目的地',...siteMilestones[site]};}
export function supportsRoomMilestone(site:Destination,when:RoomMilestone){return Object.hasOwn(roomMilestones(site),when);}
export const ROOM_REPORT_PROMPT='\n答应回来接话时，随 room 填 roomReport。arrival 是实际到地方，progress 是拿到阶段成果，finish 是整件活动结束。以书房为例：'+JSON.stringify(roomMilestones('library'))+'。按这趟约定需要的实物或材料来选，拿到足以回答的证据就回来。主人想听的选择或感想由你到时亲自说。没约回话的日常行程省略。';
export type HousePresence={roomId:string;zone:string;label:string;supportId:string|null;atDesktop:boolean;moving:boolean;activity:string};
export function roomTarget(value:unknown):Destination|null{
  if(value==null)return null;
  if(value==='fridgeSide')return 'fridge';
  if(typeof value!=='string'||!Object.hasOwn(homeSites,value))throw Error('room_target_invalid');
  return value as Destination;
}
export const ROOM_PROMPT='room可为null（沿用）或sofa客厅沙发、fridge冰箱、computer自己的B站电脑、bed卧室、studio开放画室、library书房、office工作室、market模拟股票室、home客厅空地。room是单个英文地点字符串。决定换地方就把最终地点填在room，body仅管桌面动作，没有就null。想读书可以自主选library，想坐沙发选sofa，出发后再根据实际进度说读到了哪里。room是你自己真实住处的移动目标，可以自己想去，不必等待指令。走到后才能使用家具。与桌面身体的动作分开选择。查资料、工作、发布、交易仍需相应操作及回执。';
export const HOBBY_EVIDENCE='小屋书架有本地短篇和过去查到的文字摘记。只依据眼前的页文、摘记或查到的原文谈内容；看到摘记不等于通读原著。画稿要看 drawing 中的实际图片和笔迹，早期只有百分比的记录是按模板练习，不能据此认领独立作品。';
export const HOME_PROMPT=HOBBY_EVIDENCE+'小屋和桌面是同一个你。room填你现在决定动身去的家具或位置，填完当场就会走。以后要去的地方由约定的appointment.destination保存，到该留出路程时自己出发；现在想继续原来的事就让room为null。若此刻另有真实目的，也可提早动身。房间里可有几处用途不同的家具。'+homeSiteMenu+'。petCare 是你原本就懂的饲养常识，小鲸宠由你养，怎么照料自己拿主意。谈以后的照看就自己安排日常，问做法可直接说；现在要添粮就去 petBowl。pet 留下你亲眼见到的事和时间，要知道当前余粮或身体读数可去 petCheck 看。谈刚做过的事看 lastCare，添了存粮和看着它吃完是两种结果。发起工作时一起选你要亲自使用的工位，和工作共用这次行程。走过去、坐下开始工作、交回结果各有实际回执。';
export const bookTitle='潮窗手记';
export const bookPages=[
  `《${bookTitle}》第一页。傍晚，窗框把落日切成两片。楼下的小船先失去了影子，桅杆尖还亮着。`,
  '第二页。雨打在木窗台上，靠屋檐的那一排最轻。她把杯子挪近，听两种声音一前一后。',
  '第三页。潮水退去，礁石旁留下浅浅一汪水。一片蓝天装在里面，直到小蟹拨出第一道波纹。'
];
type RoomBook={id:string;title:string;pages:string[]};
const shelf:RoomBook[]=[
 {id:'tide',title:bookTitle,pages:bookPages},
 {id:'workshop',title:'修伞铺的抽屉',pages:[
  '第一格放长针。师傅拿断伞骨比了比，只剪掉末端一小截，旧弧度刚好能贴住伞面。',
  '第二格装着褪色的线轴。最显眼的红线藏在伞底，每次撑开才露出两针。',
  '最后一页夹了张取伞条。角上有个水印，字迹却在干透以后才慢慢变深。']},
 {id:'garden',title:'屋顶园丁的笔记',pages:[
  '薄荷插条斜靠着玻璃杯。根先绕开杯沿的气泡，再向下分成两叉。',
  '旧陶盆边蹲着一只瓢虫。风把叶背翻上来，它等风停了才重新爬上叶尖。',
  '傍晚的雨只下了半边屋顶。园丁把干的那排盆往前推了一掌。']}
];
export const readingBook=(r:Room)=>r.book??shelf[0]!;
export const paintingTitle=(r:Room)=>r.sketch?.title??'空白画纸';
export function nextPastime(r:Room,site:Destination,clippings:RoomBook[]){
 if(site==='studio'&&(r.sketch?.finished||!r.sketch&&r.paint))return {...r,sketch:undefined,canvas:(r.canvas??0)+1,paint:0,engaged:0};
 if((site!=='library'&&site!=='sofaRead')||r.pages<readingBook(r).pages.length)return r;
 const seen=r.readClippings??[],fresh=clippings.find(b=>!seen.includes(b.id)&&b.id!==r.book?.id);
 const turn=(r.bookTurn??0)+1,book=fresh??shelf[turn%shelf.length]!;
 return {...r,bookTurn:turn,book,readClippings:fresh?[...seen,fresh.id].slice(-32):seen,pages:0,engaged:0};
}
const point=(x:number,y:number,floor:Floor='lower'):Point=>({x,y,floor});
const rooms:Floor[]=['library','office','market'];
export const isInterior=(f:Floor)=>rooms.includes(f);
export const furnishings={
  sofa:{at:point(383,418),w:110,h:96,dx:6,dy:8},
  fridge:{at:point(265,367),w:35,h:63,dx:15,dy:8},
  computer:{at:point(544,438),w:66,h:80,dx:8,dy:7},
  bed:{at:point(249,217,'upper'),w:90,h:85,dx:40,dy:-7},
  studio:{at:point(621,192,'upper'),w:55,h:59,dx:12,dy:7},
  artdesk:{at:point(712,225,'upper'),w:49,h:56,dx:-18,dy:6},
  shelf:{at:point(128,222,'upper'),w:46,h:59,dx:17,dy:6},
  lamp:{at:point(312,392),w:23,h:51,dx:13,dy:5},
  rug:{at:point(394,459),w:150,h:77,dx:0,dy:0},
  tea:{at:point(411,450),w:49,h:35,dx:12,dy:6},
  dining:{at:point(153,425),w:69,h:63,dx:25,dy:8},
  plant:{at:point(518,151,'upper'),w:28,h:38,dx:13,dy:5}
};
export type Furniture=keyof typeof furnishings;
export type Layout=Partial<Record<Furniture,Point>>;
const doors={library:point(391,317),office:point(482,310),market:point(559,337)};
// The approach is on the floor beside the seat; the renderer takes the last
// half-step onto its cushion. Chair bases also stop free walks through the seat.
const desks={library:point(242,366,'library'),office:point(353,391,'office'),market:point(353,400,'market')};
const interiorFloor={
 library:{back:319,fronts:[[0,105,359],[102,242,369],[591,829,368]]},
 office:{back:380,fronts:[[0,172,402],[190,324,399],[358,484,418],[543,829,399]]},
 market:{back:380,fronts:[[0,285,384],[358,484,427],[541,829,384]]},
};
const stair=[point(620,432),point(745,247,'upper')];
const home=point(437,448);
const polys:Record<'lower'|'upper',number[][]>={
 lower:[[56,405],[169,369],[224,384],[244,365],[455,298],[594,352],[591,422],[646,458],[779,403],[780,414],[520,508],[312,510]],
 upper:[[65,223],[451,116],[774,222],[777,249],[732,265],[661,241],[650,235],[459,162],[200,248],[195,263]]
};
function inside(x:number,y:number,poly:number[][]){
 let result=false;
 for(let i=0,j=poly.length-1;i<poly.length;j=i++){
   const [a,b]=poly[i], [c,d]=poly[j];
   if((b>y)!==(d>y)&&x<(c-a)*(y-b)/(d-b)+a)result=!result;
 }return result;
}
export function presentFurniture(layout:Layout,id:Furniture){return layout[id]??furnishings[id].at;}
// The kitchen pillar is part of the shell; its base occupies real floor space.
const kitchenPost=[[215,465],[230,459],[244,465],[228,473]];
function clear(p:Point,layout:Layout){
 if(p.floor==='library'||p.floor==='office'||p.floor==='market'){
   const {back,fronts}=interiorFloor[p.floor];
   return p.x>=48&&p.x<=785&&p.y>=back&&p.y<=519&&
     !fronts.some(([left,right,front])=>p.x>=left&&p.x<right&&p.y<front);
 }
 if(!inside(p.x,p.y,polys[p.floor as 'lower'|'upper']))return false;
 if(p.floor==='lower'&&inside(p.x,p.y,kitchenPost))return false;
 return !(Object.keys(furnishings) as Furniture[]).some(id=>{
   const q=presentFurniture(layout,id),f=furnishings[id];
   return id!=='rug'&&q.floor===p.floor&&Math.abs(p.x-q.x)<f.w*.31&&p.y<q.y-2&&p.y>q.y-f.w*.17;
 });
}
export function approach(t:Destination,l:Layout):Point{
 if(t==='sofaRead')t='sofa';
 if(t in furnishings){const k=t as Furniture,f=furnishings[k],p=presentFurniture(l,k);return point(p.x+f.dx,p.y+f.dy,p.floor);}
 if(t in doors)return doors[t as keyof typeof doors];
 return home;
}
function distance(a:Point,b:Point){return Math.hypot(a.x-b.x,(a.y-b.y)*(isInterior(a.floor)?1.25:1.9));}
type Node={p:Point;i:number;j:number;cost:number;estimate:number;parent?:Node};
function gridPoint(i:number,j:number,f:Floor){return isInterior(f)?point(i*12,j*9,f):point(426+(i-j)*10,309+(i+j)*4,f);}
function nearest(p:Point,l:Layout):Node{
 const flat=isInterior(p.floor),u=flat?p.x/12:((p.x-426)/10+(p.y-309)/4)/2,v=flat?p.y/9:((p.y-309)/4-(p.x-426)/10)/2;
 let nearest:Node|undefined,best=Infinity;
 for(let r=0;r<=10;r++){
   for(let i=Math.round(u)-r;i<=Math.round(u)+r;i++)for(let j=Math.round(v)-r;j<=Math.round(v)+r;j++){
     if(r&&Math.abs(i-Math.round(u))<r&&Math.abs(j-Math.round(v))<r)continue;
     const q=gridPoint(i,j,p.floor),d=distance(q,p);if(d<best&&clear(q,l)){best=d;nearest={p:q,i,j,cost:0,estimate:0};}
   }
   if(nearest&&r>=2)return nearest;
 }
 throw Error('room_unreachable');
}
function path(a:Point,b:Point,l:Layout):Point[]{
 const start=nearest(a,l),end=nearest(b,l),open:Node[]=[start],costs=new Map<string,number>([[start.i+','+start.j,0]]);
 while(open.length){
  open.sort((x,y)=>y.estimate-x.estimate);const n=open.pop()!;
  if(n.i===end.i&&n.j===end.j){
    const rev:Point[]=[];for(let q:Node|undefined=n;q;q=q.parent)rev.push(q.p);
    return rev.reverse().concat(clear(b,l)?[b]:[]);
  }
  for(const [di,dj] of [[0,1],[1,0],[0,-1],[-1,0]]){
    const i=n.i+di,j=n.j+dj,k=i+','+j,c=n.cost+1;
    if(c>=(costs.get(k)??Infinity))continue;
    const p=gridPoint(i,j,a.floor);if(!clear(p,l))continue;
    costs.set(k,c);open.push({p,i,j,cost:c,estimate:c+Math.abs(i-end.i)+Math.abs(j-end.j),parent:n});
  }
 }
 throw Error('room_unreachable');
}
export type Mark=Point & {ms:number};
export type CabinetSearch={query:string;origin:string;beforeSeq?:number;result?:{entries:{id:string;revision:number}[];history:string[]}};
export type SiteVisit={id:string;site:WorkSite;phase:'going'|'arrived'|'working'};
type PreviousStay={site:Destination;first:number;continuousSince:number;lastSeen:number};
export type Room={layout:Layout;route:Mark[];started:number;target:Destination;id:string;lastTick:number;engaged:number;book?:RoomBook;bookTurn?:number;readClippings?:string[];canvas?:number;sketch?:SketchSheet;pages:number;paint:number;sleepUntil:number;awoke:number;free?:boolean;guidedUntil?:number;scene?:{presence:HousePresence;observedAt:number;observedTarget?:Destination|null;atSiteSince?:number;firstAtSite?:number;recentStays?:PreviousStay[];doing?:{activity:string;since:number};pending:boolean;error?:string;cabinet?:CabinetSearch;worksite?:SiteVisit;stroll?:boolean;sleepMinutes?:number;petReturn?:Destination;petContact?:string;petReturnVisit?:string;fridgeScan?:{openedAt?:number}}};
export function atDrawingDesk(r:Room|undefined,now:number){
 const scene=r?.scene;
 return r?.target==='studio'&&!!scene&&scene.observedTarget==='studio'&&!scene.pending&&!scene.error&&!scene.worksite&&now-scene.observedAt<12000&&
  !scene.presence.moving&&scene.presence.supportId===homeSites.studio.object&&scene.presence.activity===homeSites.studio.activity;
}
export function houseActivity(r:Room,observed:string,now=Date.now()){
 if(r.scene?.worksite?.phase==='working'&&!r.scene.pending&&!r.scene.error&&!r.scene.presence.moving&&r.scene.observedTarget===r.scene.worksite.site)return 'working';
 if(observed==='reading'&&r.pages>=readingBook(r).pages.length)return 'finished-reading';
 if(observed==='painting'&&r.sketch?.finished)return 'finished-painting';
 if(observed==='resting'&&r.sleepUntil>now)return 'sleeping';
 return observed;
}

// In older saves an arrival receipt replaced the departure timestamp. Wake
// or observed progress for that visit can corroborate it across a closed window.
export function firstSiteObservation(r:Room){
 const s=r.scene;
 if(s?.firstAtSite)return s.firstAtSite;
 const progressed=r.engaged>0||r.target==='bed'&&r.awoke>=r.started;
 if(s?.observedTarget===r.target&&!s.pending&&!s.error&&r.started>0&&progressed)
   return Math.min(r.started,s.atSiteSince??s.observedAt);
 return s?.atSiteSince;
}

// A saved visit can span a closed renderer. Its latest uninterrupted observation
// is a separate clock and never earns pages, strokes or hours worked in the gap.
export function roomElapsed(r:Room,now:number){
 const s=r.scene;
 if(!s)return null;
 const live=now>=s.observedAt&&now-s.observedAt<12000;
 const staying=live&&!s.presence.moving?s.observedTarget:null;
 const activity=houseActivity(r,s.presence.activity,now);
 const observed=s.doing?.activity===activity?s.doing.since:s.observedAt;
 return {observedAgoSeconds:Math.max(0,Math.floor((now-s.observedAt)/1000)),
   site:staying?{name:homeSites[staying].label,firstSeen:elapsedSince(firstSiteObservation(r)??s.observedAt,now),
     continuous:elapsedSince(s.atSiteSince??s.observedAt,now)}:null,
   activity:live?{name:activity,continuous:elapsedSince(Math.max(observed,activity==='resting'?r.awoke:0),now)}:null,
   recentSites:s.recentStays?.map(prior=>({name:homeSites[prior.site].label,lastSeen:elapsedSince(prior.lastSeen,now),
     span:elapsedSince(prior.first,prior.lastSeen),continuous:elapsedSince(prior.continuousSince,prior.lastSeen)}))??[]};
}

export function roomSleepClock(r:Room|undefined,now:number){
 if(!r)return;
 // Recovered messages are evaluated at their own timestamp. The current
 // bed observation says nothing about a message from before this nap began.
 const atBed=r.target==='bed'&&(r.scene?r.scene.observedTarget==='bed'&&!r.scene.pending&&!r.scene.error&&!r.scene.presence.moving&&now>=r.started:
   now>=r.started+r.route.at(-1)!.ms);
 return {awoke:r.awoke,sleepUntil:atBed?r.sleepUntil:0};
}

type ActiveTask={id:string;state:string;title:string;awaitingTool?:boolean;station?:{site:WorkSite;state:string;startedAt?:string;finishedAt?:string}};
export function visibleHouseActivity(r:Room,physical:HousePresence,site:Destination|null,jobs:ActiveTask[],now=Date.now()){
 const scene=r.scene,visit=scene?.worksite;
 const presence={...physical,target:r.target,deskDrawing:r.sketch??null};
 if(['preparing-rice','carrying-rice','setting-table'].includes(physical.activity))
   return {...presence,activityDetail:activityDetail(r,physical.activity,physical.activity)};
 if(physical.activity==='searching-archive'||physical.activity==='returning-archive')
   return {...presence,activityDetail:physical.activity==='searching-archive'?'正在翻查旧档':'正在收好档案'};
 if(physical.moving||scene?.pending&&!scene.error&&site!==r.target)
   return {...presence,activityDetail:scene?.pending&&!scene.error?'正往'+homeSites[r.target].label+'去':'在屋里走动'};
 const job=visit?.phase==='working'&&site===visit.site&&!scene?.pending&&!scene?.error
   ?jobs.find(j=>j.id===visit.id&&j.state==='running'&&j.station?.site===site&&j.station.state==='arrived'&&j.station.startedAt&&!j.station.finishedAt):undefined;
 if(visit&&job){
   const awaitingTool=job.awaitingTool&&['office','computer','market'].includes(visit.site);
   const label=awaitingTool?'正在等工具返回':workSiteLabel(visit.site)!;
   return {...presence,activity:'working',worksite:{...visit,label,title:job.title,awaitingTool:awaitingTool||undefined},activityDetail:job.title?label+' · '+job.title:label};
 }
 if(visit&&site===visit.site)return {...presence,activity:'at-desk',activityDetail:'已到工位'};
 const activity=houseActivity(r,physical.activity,now);
 if(activity==='reading'||activity==='finished-reading')return {...presence,activity,page:r.pages,activityDetail:activityDetail(r,physical.activity,activity)};
 if(activity==='painting'||activity==='finished-painting')return {...presence,activity,paint:r.paint,canvas:r.canvas??0,activityDetail:activityDetail(r,physical.activity,activity)};
 return {...presence,activity:activity==='working'?physical.activity:activity,activityDetail:activityDetail(r,physical.activity,activity)};
}

function activityDetail(r:Room,source:string,activity:string){
 switch(source){
   case 'finished-reading': case 'reading':
     return activity==='finished-reading'?`《${readingBook(r).title}》翻到末页 · 共 ${r.pages} 页`:r.pages>0?`《${readingBook(r).title}》翻到第 ${r.pages} 页`:`刚翻开《${readingBook(r).title}》`;
   case 'finished-painting': case 'painting':
     return r.sketch?(r.sketch.finished?'收笔了 · ':'画纸上 · ')+r.sketch.title+' · '+r.sketch.strokes.length+'笔':'坐在绘图凳前 · 纸上还没有新笔迹';
   case 'sleeping': case 'resting': return activity==='sleeping'?'睡着了':'在床边休息';
   case 'at-desk': return '坐在桌前';
   case 'eating': return '正在餐桌吃白米饭';
   case 'preparing-rice': return '在电饭煲旁盛白饭';
   case 'carrying-rice': return '端着白饭去餐桌';
   case 'setting-table': return '正在把饭碗放上餐桌';
   case 'at-table': return '在餐桌边';
   case 'playing-with-pet': return '在沙发边回应小家伙';
   case 'opening-book': return '正在翻开书';
   case 'inspecting-fridge': return '正在查看冰箱';
   case 'leisure': case 'sitting': return '在沙发上坐着';
   case 'idle': return '在这里歇脚';
 }
 return '';
}
// Let a user-guided visit reach the object and leave time to use its panel.
export const guidedVisit=(r:Room,now:number):Room=>({...r,guidedUntil:Math.max(now,r.started+r.route.at(-1)!.ms)+30000});
export const newRoom=(now:number):Room=>({layout:{},route:[{...home,ms:0}],started:now,target:'home',id:'home',lastTick:now,engaged:0,pages:0,paint:0,sleepUntil:0,awoke:0});
export function roomPose(r:Room,now=Date.now()){
 const route=r.route,last=route.at(-1)!;
 const clock=now-r.lastTick>30000&&r.lastTick<r.started+last.ms?r.lastTick:now;
 const elapsed=Math.max(0,clock-r.started);
 for(let i=1;i<route.length;i++){
   const b=route[i],a=route[i-1];if(elapsed>=b.ms)continue;
   const t=(elapsed-a.ms)/Math.max(1,b.ms-a.ms),teleport=a.floor!==b.floor&&(isInterior(a.floor)||isInterior(b.floor));
   return {x:teleport?a.x:a.x+(b.x-a.x)*t,y:teleport?a.y:a.y+(b.y-a.y)*t,floor:t<1?a.floor:b.floor,
      moving:true,dx:b.x-a.x,dy:b.y-a.y,elapsed,activity:'walking'};
 }
 const action={sofa:'sitting',sofaRead:r.pages>=readingBook(r).pages.length?'finished-reading':'reading',fridge:'checking',computer:'computer',bed:r.sleepUntil>now?'sleeping':'resting',studio:r.sketch?.finished?'finished-painting':'painting',library:r.pages>=readingBook(r).pages.length?'finished-reading':'reading',office:'at-desk',market:'market',home:'idle',desktop:'chat',entertainment:'leisure',attic:'idle',upper:'idle',kitchen:'idle',dining:'idle',petBed:'visiting-pet',petBowl:'tending-pet',petCheck:'checking-pet'}[r.target];
 return {...last,moving:false,dx:0,dy:0,elapsed,activity:action};
}
export function travel(r:Room,t:Destination,id:string,now:number,energy=.65,minutes?:number):Room{
 if(r.id===id)return r;
 if(r.target===t&&!r.free&&(t!=='bed'||r.sleepUntil>now))return {...r,id};
 let pos:Point=roomPose(r,now);const route:Mark[]=[{x:pos.x,y:pos.y,floor:pos.floor,ms:0}];
 function add(p:Point,portal=false){
   const d=distance(pos,p);if(d<.1&&pos.floor===p.floor)return;
   route.push({...p,ms:route.at(-1)!.ms+(portal?220:Math.max(20,d/76*1000))});pos=p;
 }
 function walk(p:Point){for(const q of path(pos,p,r.layout))add(q);}
 const inTransit=r.route.findIndex((m,i)=>i>0&&m.ms>now-r.started);
 const segment=inTransit>0?r.route[inTransit]:undefined,from=inTransit>0?r.route[inTransit-1]:undefined;
 if(segment&&from&&from.floor!==segment.floor&&!isInterior(from.floor)&&!isInterior(segment.floor)){
   // On the stairs, finish at one landing before resuming a floor path.
   add(approach(t,r.layout).floor===from.floor?from:segment);
 }
 if(pos.floor!==t){
   if(isInterior(pos.floor)){const f=pos.floor as keyof typeof doors;walk(point(420,502,f));add(doors[f],true);}
   const end=approach(t,r.layout);
   if(pos.floor!==end.floor){const up=end.floor==='upper';walk(stair[up?0:1]);add(stair[up?1:0]);}
   walk(end);
   if(t in doors)add(point(420,503,t as keyof typeof doors),true);
 }
 if(t in desks)walk(desks[t as keyof typeof desks]);
 const arrival=now+route.at(-1)!.ms;
 return {...r,route,free:false,started:now,target:t,id,lastTick:now,engaged:0,sleepUntil:t==='bed'?bedtimeUntil(arrival,energy,minutes):0};
}
export function bedtimeUntil(arrival:number,energy:number,minutes?:number){
 return minutes===0?0:arrival+(minutes??sleepMinutes(arrival,energy))*60000;
}
export function walkTo(r:Room,p:Point,id:string,now:number):Room{
 const pos=roomPose(r,now);
 if(!Number.isFinite(p.x)||!Number.isFinite(p.y)||p.floor!==pos.floor||!clear(p,r.layout))throw Error('room_floor_blocked');
 const route:Mark[]=[{x:pos.x,y:pos.y,floor:pos.floor,ms:0}];
 for(const q of path(pos,p,r.layout)){const last=route.at(-1)!,d=distance(last,q);if(d>.1)route.push({...q,ms:last.ms+d/76*1000});}
 return {...r,route,started:now,id,target:'home',free:true,lastTick:now,engaged:0,sleepUntil:0};
}
export function settleRoom(r:Room,now:number):Room{
 const arrival=r.started+r.route.at(-1)!.ms,gap=now-r.lastTick;
 if(gap>30000&&r.lastTick<arrival)return {...r,started:r.started+gap,lastTick:now,sleepUntil:r.sleepUntil?r.sleepUntil+gap:0,guidedUntil:r.guidedUntil?r.guidedUntil+gap:undefined};
 const elapsed=gap>30000?0:Math.max(0,now-Math.max(arrival,r.lastTick));
 const engaged=r.engaged+elapsed;
 let pages=r.pages;
 if(r.target==='library'||r.target==='sofaRead')pages=Math.min(readingBook(r).pages.length,pages+Math.floor(engaged/18000)-Math.floor(r.engaged/18000));
 const woke=r.sleepUntil>0&&now>=r.sleepUntil;
 return {...r,lastTick:Math.max(now,r.lastTick),engaged,pages,sleepUntil:woke?0:r.sleepUntil,awoke:woke?r.sleepUntil:r.awoke};
}
export function relocate(r:Room,id:Furniture,p:Point,now:number):Room{
 if(!Object.hasOwn(furnishings,id)||!Number.isFinite(p.x)||!Number.isFinite(p.y)||p.floor!==furnishings[id].at.floor)throw Error('room_placement_invalid');
 const layout={...r.layout,[id]:p},f=furnishings[id],poly=polys[p.floor as 'lower'|'upper'];
 if(![[-.31,-.13],[.31,-.13],[-.25,0],[.25,0]].every(([x,y])=>inside(p.x+x*f.w,p.y+y*f.w,poly)))throw Error('room_placement_blocked');
 if(p.floor==='lower'&&Math.abs(p.x-229)<f.w*.31+13&&p.y>459&&p.y-f.w*.17<473)throw Error('room_placement_blocked');
 if(id!=='rug'&&(Object.keys(furnishings) as Furniture[]).some(k=>k!==id&&k!=='rug'&&presentFurniture(layout,k).floor===p.floor&&Math.abs(p.x-presentFurniture(layout,k).x)<(f.w+furnishings[k].w)*.32&&Math.abs(p.y-presentFurniture(layout,k).y)<(f.w+furnishings[k].w)*.10))throw Error('room_placement_blocked');
 for(const door of [...Object.values(doors),...stair])if(id!=='rug'&&door.floor===p.floor&&distance(p,door)<f.w*.42)throw Error('room_placement_blocked');
 for(const target of destinations){const q=approach(target,layout);path(q.floor==='upper'?stair[1]:home,q,layout);}
 const pose=roomPose(r,now),changed={...r,layout};
 if(!clear(pose,layout))throw Error('room_placement_blocked');
 if(r.free&&pose.moving)return walkTo(changed,r.route.at(-1)!,r.id+'-moved',now);
 if(pose.moving||r.target===id){
   const replanned=travel({...changed,target:'home'},r.target,r.id+'-moved',now);
   if(r.target==='home'&&pose.moving)return travel({...changed,target:'sofa'},'home',r.id+'-home',now);
   return replanned;
 }return changed;
}
export function observedTravel(r:Room,now:number){
 const scene=r.scene,pose=scene?.presence;
 if(scene&&(scene.error||now-scene.observedAt>=12000))return null;
 const walking=pose?pose.moving:roomPose(r,now).moving;
 if(!walking&&!scene?.pending)return null;
 const target=(scene?scene.pending:!r.free)?r.target:null;
 if(!target)return {visit:r.id,target,phase:'moving',speech:['本鱼正在屋里走着呢。','我还在屋里走动呀。']};
 const place=homeSites[target].label;
 return {visit:r.id,target,phase:walking?'moving':'requested',
   speech:walking?['本鱼在往'+place+'走呢。','我还在去'+place+'的路上呀。']:['本鱼正准备去'+place+'。','我想去'+place+'待会儿。']};
}
export function roomContext(r:Room,now:number){
 const pos=roomPose(r,now),scene=r.scene;
 const physical=scene?.presence.activity??pos.activity;
 const detail=scene&&(scene.error||scene.pending||now-scene.observedAt>=12000)?'':activityDetail(r,physical,scene?houseActivity(r,physical,now):physical);
 return {target:r.target,location:pos.floor,activity:pos.activity,activityDetail:detail,observedAt:now,time:roomElapsed(r,now),
  bookTitle:readingBook(r).title,readingSource:readingBook(r).id.startsWith('activity-explore-')?'过往工作的一段摘记':'小屋本地短篇',bookLength:readingBook(r).pages.length,travel:observedTravel(r,now),currentPage:r.pages?readingBook(r).pages[r.pages-1]:null,pagesRead:r.pages,
  drawing:r.sketch?{title:r.sketch.title,strokes:r.sketch.strokes.length,revision:r.sketch.revision,finished:r.sketch.finished,imageId:r.sketch.imageId}:null,sleepUntil:r.sleepUntil||null};
}

