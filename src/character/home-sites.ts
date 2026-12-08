// Logical destinations are individual affordances, not room names. Both the
// movement scheduler and the model's tool contract use these registered sites.
export const homeSites={
  desktop:{label:'卧室窗口',room:'bedroom',verb:'sit',object:'desktop-chair',activity:'chat',purpose:'卧室交流窗口椅。主人摇铃是在找你；你主动来找主人作伴，坐到窗边也会摇这只铃'},
  bed:{label:'床边',room:'bedroom',verb:'walk',object:'bed',activity:'resting',purpose:'卧室床边，休息或睡觉'},
  library:{label:'书房阅读凳',room:'study',verb:'sit',object:'reading-bench',activity:'reading',purpose:'书房阅读长凳，看书'},
  computer:{label:'书房电脑桌',room:'study',verb:'sit',object:'desk-chair',activity:'at-desk',purpose:'自己书房的电脑椅，处理B站、上网查资料'},
  office:{label:'办公室书桌',room:'dsh_office',verb:'sit',object:'desk-stool',activity:'at-desk',purpose:'办公室电脑凳，做DSH工作'},
  studio:{label:'绘图桌',room:'dsh_office',verb:'sit',object:'drawing-stool',activity:'painting',purpose:'办公室绘图凳，画画'},
  market:{label:'股票研究所',room:'stock_research',verb:'sit',object:'desk-chair',activity:'at-desk',purpose:'股票研究所研究椅，查看行情和模拟账户'},
  entertainment:{label:'娱乐厅沙发',room:'entertainment',verb:'sit',object:'sofa',activity:'leisure',purpose:'娱乐厅电视沙发，看小鲸短片，或在《杀戮尖塔2》的牌桌看主人打牌给建议，或在自己的独立档爬塔；牌局和操作权以实际游戏回执为准'},
  attic:{label:'阁楼档案柜',room:'hall',verb:'walk',object:'attic-archive',activity:'idle',purpose:'阁楼档案柜，取阅旧档'},
  upper:{label:'二楼回廊',room:'hall',verb:'walk',object:'upper-corner',activity:'idle',purpose:'二楼回廊，散步'},
  sofa:{label:'客厅沙发',room:'hall',verb:'sit',object:'living.sofa',activity:'sitting',purpose:'一楼客厅沙发，坐坐'},
  sofaRead:{label:'客厅沙发阅读位',room:'hall',verb:'sit',object:'living.sofa',activity:'reading',purpose:'带上正在看的书去客厅沙发阅读，小家伙可能趴在地毯上邀你玩球，回来继续同一页'},
  fridge:{label:'厨房冰箱',room:'hall',verb:'walk',object:'fridge-approach',activity:'idle',readTool:'usage.status',purpose:'大肥鱼自己的口粮是维持她说话和思考的模型额度。聊天里选 fridge 会走过去、开柜、读取账目后回答。只到冰箱旁站着或等人填 fridgeSide。食盆属于小鲸宠'},
  kitchen:{label:'厨房',room:'hall',verb:'walk',object:'kitchen',activity:'idle',purpose:'厨房灶台边'},
  dining:{label:'一楼餐桌',room:'hall',verb:'dine',object:'dining-approach',activity:'idle',purpose:'到餐桌坐下来吃一碗白米饭，吃完起身'},
  petCheck:{label:'查看食碗和小鲸宠',room:'hall',verb:'walk',object:'pet-bowl',activity:'checking-pet',purpose:'先到厨房看碗里余粮，再走近宠物检查饥饿程度，仅读取，两次观察分别记下'},
  petBowl:{label:'宠物喂食处',room:'hall',verb:'walk',object:'pet-bowl',activity:'tending-pet',purpose:'亲自去厨房食盆添一餐粮，或扶喂已发现饿晕的小鲸宠'},
  petBed:{label:'宠物窝边',room:'hall',verb:'walk',object:'pet-bed',activity:'visiting-pet',purpose:'去客厅窝边蹲下来摸摸小家伙'},
  home:{label:'客厅',room:'hall',verb:'walk',object:'start',activity:'idle',purpose:'一楼客厅空地'}
} as const;
export const homeSiteMenu=Object.entries(homeSites).map(([id,s])=>id+'='+s.purpose).join('；');
export const workSites=['office','market','computer','library','studio','entertainment'] as const;
export type WorkSite=typeof workSites[number];
export const isWorkSite=(site:unknown):site is WorkSite=>workSites.some(value=>value===site);
export function startingWorkSite(tool:{name:string;domain?:unknown;site?:unknown}|null|undefined):WorkSite|undefined{
  if(tool?.name!=='dsh.start'&&tool?.name!=='apps.start')return undefined;
  return tool.domain==='spire'?'entertainment':isWorkSite(tool.site)?tool.site:'office';
}

const workLabels:Record<WorkSite,string>={library:'正在研读资料',computer:'正在使用电脑',office:'正在办公',studio:'正在绘制',market:'正在研究行情',entertainment:'在娱乐厅的牌桌前'};
export const workSiteLabel=(site:unknown)=>isWorkSite(site)?workLabels[site]:undefined;
