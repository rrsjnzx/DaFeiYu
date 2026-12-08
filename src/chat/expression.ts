import {KAOMOJI_ENTRIES} from './expression-names.ts';
import {feltValence} from './emotion-language.ts';
import type {Axes} from './affect.ts';

const bounds={p:[-100,-65,-35,-10,10,35,65,100],a:[0,15,35,55,75,100],d:[-100,-60,-20,20,60,100]};
const tolerance={p:3,a:2,d:4};
const axes=['p','a','d'] as const;
export const neutralFace='B-P4A2D3';
export function validAxes(s:Axes|undefined):s is Axes {
  return !!s && axes.every(k=>Number.isFinite(s[k]) && s[k]>=bounds[k][0]! && s[k]<=bounds[k].at(-1)!);
}
function bin(value:number,edges:number[]){
  const upper=edges.slice(1).findIndex(edge=>value<edge);
  return upper===-1?edges.length-1:upper+1;
}
export function baseFace(s:Axes){return `B-P${bin(s.p,bounds.p)}A${bin(s.a,bounds.a)}D${bin(s.d,bounds.d)}`;}
function bins(id:string){return [Number(id[3]),Number(id[5]),Number(id[7])];}
function withinBuffer(s:Axes,id:string){
  const values=bins(id);
  return axes.every((k,i)=>s[k]>=bounds[k][values[i]!-1]!-tolerance[k] && s[k]<=bounds[k][values[i]!]!+tolerance[k]);
}
type Delta=(now:Axes,previous:Axes)=>boolean;
type Rule={id:string;name:string;range:[number,number,number,number,number,number];any:string[];all?:string[];forbid?:string;trend?:Delta};
const r=(id:string,name:string,range:Rule['range'],tags:string[],trend?:Delta):Rule=>({id,name,range,any:tags,trend});
export const variants:Rule[]=[
  r('T01','笑意刚收住',[-20,35,0,75,-100,100],[],(s,b)=>s.p-b.p<=-12&&b.p>=10),
  r('T02','受伤一怔',[-80,-10,35,100,-100,60],['hurt','boundary_breach'],(s,b)=>s.p-b.p<=-20),
  r('T03','委屈中站稳',[-80,-10,15,80,-20,100],['hurt'],(s,b)=>s.d-b.d>=20),
  r('T04','火气收一点',[-100,-10,10,70,-20,100],['anger','protest'],(s,b)=>s.a-b.a<=-15),
  r('T05','哭后抽鼻子',[-80,10,0,55,-100,60],['crying'],(s,b)=>s.a-b.a<=-10),
  {...r('T06','带泪的小笑',[0,65,10,75,-100,80],[],(s,b)=>s.p-b.p>=20),all:['crying','comfort_received']},
  r('T07','松了一口气',[-5,65,0,50,-20,100],['threat_resolved','uncertainty_resolved'],(s,b)=>s.a-b.a<=-12),
  r('T08','愿意缓和一点',[-10,35,10,65,-100,100],['repair','apology_received'],(s,b)=>s.p-b.p>=15),
  r('T09','兴奋落成满足',[10,100,0,40,-100,100],[],(s,b)=>s.a-b.a<=-20&&b.a>=55),
  r('T10','紧张慢慢松开',[-5,45,10,55,-20,100],['worry','uncertainty_resolved'],(s,b)=>s.a-b.a<=-10&&s.d-b.d>=10),
  r('C01','想要一个抱抱',[-80,5,0,60,-100,10],['seeking_comfort']),
  r('C02','想陪着待一会儿',[-70,10,0,55,-100,30],['seeking_company']),
  r('C03','担心但能应对',[-80,0,35,100,0,100],['worry']),
  r('C04','担心又没把握',[-85,0,35,100,-100,0],['worry','fear']),
  r('C05','认真生气',[-100,-20,35,100,0,100],['anger','protest']),
  r('C06','又气又委屈',[-90,-15,30,100,-50,40],['hurt_and_anger']),
  r('C07','开心又害羞',[10,100,10,85,-100,20],['shy']),
  r('C08','成果得到认可',[20,100,20,100,10,100],['achievement_confirmed']),
  r('C09','温和但有边界',[-45,15,0,65,0,100],['boundary_assertion']),
  r('C10','发现有趣东西',[0,80,25,85,-60,100],['novelty_observed']),
  r('C11','突然一愣',[-20,50,45,100,-80,80],['surprise']),
  r('C12','认真道歉',[-75,5,10,70,-100,40],['own_error_acknowledged']),
  r('C13','被照顾后的感谢',[5,90,0,80,-100,100],['care_received']),
  r('C14','重新鼓起劲',[-5,65,20,80,0,100],['resume_chosen']),
  {...r('C15','熟悉的小调皮',[10,85,20,80,0,100],['mutual_playful_context']),forbid:'unresolved_serious_conflict'},
];
const byId=new Map(variants.map(rule=>[rule.id,rule]));
export const appraisalTags=[...new Set(variants.flatMap(rule=>[...rule.any,...rule.all??[]]).filter(tag=>!tag.startsWith('seeking_'))),'unresolved_serious_conflict','serious_conflict_resolved'];
/** Only the 200 bundled faces may be used as outgoing stickers. */
export function isStickerId(id:unknown):id is string{return typeof id==='string'&&/^(?:B-P[1-7]A[1-5]D[1-5]|T(?:0[1-9]|10)|C(?:0[1-9]|1[0-5]))$/.test(id);}
export function replyStickerUrl(id:unknown):URL|undefined {
  if(isStickerId(id))return new URL('../../app/emotion-dialog/stickers-square/'+id+'.png',import.meta.url);
}
export function replySticker(output:{stickerId?:string;sticker?:boolean;presentation?:ExpressionView}):string|undefined{
  if(isStickerId(output.stickerId))return output.stickerId;
  // Prepared replies saved before the change still own their original attachment.
  const id=output.presentation?.shownId;return output.sticker===true&&isStickerId(id)?id:undefined;
}
export function requestedSticker(value:unknown,input:string):boolean|undefined{
  if(!value||typeof value!=='object')return;
  const {send,quote}=value as {send?:unknown;quote?:unknown};
  if(typeof send==='boolean'&&typeof quote==='string'&&quote.trim()&&input.includes(quote))return send;
}
export function stickerForChange(before:ExpressionView,after:ExpressionView,pad:Axes,eventId:string,changed:boolean,request?:boolean){
  if(!after.ready||!isStickerId(after.shownId))return;
  if(request!==undefined)return request?after.shownId:undefined;
  if(!changed)return;
  // A new event/trend face has its own evidence. Expiry of a transient face
  // and a small wobble at the edge of a PAD cell are ordinary portrait motion.
  if(after.reason==='event'||after.reason==='trend'){
    if(before.shownId!==after.shownId&&(after.evidenceId===eventId||after.reason==='trend'))return after.shownId;
    return;
  }
  // The portrait can briefly hold its old base before displaying the new cell.
  // Capture the accepted cell here; later heartbeats must not emit a second copy.
  if(after.baseId!==before.baseId&&!withinBuffer(pad,before.baseId))return after.baseId;
}
const faces=new Map(KAOMOJI_ENTRIES.map(entry=>[entry.code,entry]));
const glyphs=new Set(KAOMOJI_ENTRIES.map(entry=>entry.glyph));
const letterFaces=['T_T','Q_Q','QAQ'];
const catalogPattern=[...glyphs].sort((a,b)=>b.length-a.length).map(g=>g.replace(/[.*+?^\${}()|[\]\\]/g,'\\$&')).join('|');
const spokenParts=new RegExp('“[^”\\n]*”|「[^」\\n]*」|『[^』\\n]*』|‘[^’\\n]*’|"[^"\\n]*"|\\x60[^\\x60\\n]*\\x60|(?<face>'+
  catalogPattern+'|(?<![a-zA-Z0-9_])(?:'+letterFaces.join('|')+')(?![a-zA-Z0-9_])|(?:[٩૮ヾヽ])?[(（][^()（）\\n]{1,26}[)）](?:[づっﾉノو੭✧♡])?)','gu');
export function faceName(id:string){return faces.get(id)?.label??'待同步';}
export function textForFace(id:string){return faces.get(id)?.glyph??'';}

// The character chooses whether and where to type a face. On the last such
// beat, use the actual portrait. A mixed transition can be clearer in words.
export function alignSpokenFace(reply:string,id:string,emotion:string,owner:string){
  const glyph=textForFace(id);
  if(!glyph)return reply;
  const valence=feltValence(emotion),p=id.startsWith('B-P')?Number(id[3]):undefined;
  const mixed=valence<0&&(id==='T01'||p!==undefined&&p>=4)||valence>0&&p!==undefined&&p<=3;
  // Quoted material, code, the owner's own face, maths and ordinary
  // parentheticals belong to the conversation and are never translated.
  const own=[...reply.matchAll(spokenParts)].findLast(match=>{
    const f=match.groups?.face;
    return f&&!owner.includes(f)&&(glyphs.has(f)||letterFaces.includes(f.replace(/^[(（]|[)）]$/gu,''))||!/[0-9\p{Script=Han}]/u.test(f.replaceAll('皿',''))&&
      /[•ᵔᵕ︿﹏▽皿ωᴗ≧≦´˵˶˘╥￣ಠಥ¬〃◡ᵒ]/u.test(f)&&!/[A-Za-z]{2,}/.test(f));
  });
  if(!own)return reply;
  const replacement=mixed||reply.length-own[0].length+glyph.length>400?'':glyph;
  return (reply.slice(0,own.index)+replacement+reply.slice(own.index+own[0].length)).trim();
}
function allowed(rule:Rule,s:Axes){return axes.every((axis,i)=>s[axis]>=rule.range[2*i]!&&s[axis]<=rule.range[2*i+1]!);}
export type Cue={id:string;at:number;confidence:number;tags:string[];major?:boolean;chosenContact?:boolean};
type Sample=Axes&{at:number};
type Active={face:string;evidence:string;expires:number};
export type ExpressionState={
  version:number;base:string;since:number;candidate:string;candidateSince:number;
  samples:Sample[];cue?:Cue;active?:Active;episodes:Record<string,string>;conflict:boolean;
  used:{face:string;evidence:string;at:number}[];sleeping:boolean;
};
export type ExpressionView={
  stateVersion:number;presentationVersion:string;baseId:string;shownId:string;ready:boolean;
  reason:'base'|'hold'|'event'|'trend'|'invalid_pad'|'waiting';evidenceId?:string;expiresAt?:number;
};
const trendWindow=60_000;
const contextAge=300_000;
function effectiveBase(state:ExpressionState,s:Axes,now:number){
  const id=baseFace(s);
  if(state.candidate!==id || state.base===id)return state.base;
  const wait=withinBuffer(s,state.base)?8_000:800;
  return now-state.candidateSince>=wait && now-state.since>=2_000 ? id : state.base;
}
function activeAt(state:ExpressionState,s:Axes,now:number){
  const active=state.active;
  return active && active.expires>now && !state.sleeping && allowed(byId.get(active.face)!,s)?active:undefined;
}
// Only the existing clock/accepted-event transaction can advance this checkpoint.
// Reads derive expiry and the end of a pending hold without consuming evidence.
export function advanceExpression(prior:ExpressionState|undefined,s:Axes,now:number,cue?:Cue,sleeping=false):ExpressionState|undefined {
  if(!validAxes(s))return prior;
  const sample={p:s.p,a:s.a,d:s.d,at:now},id=baseFace(s),last=prior?.samples.at(-1);
  if(last && now<last.at)return prior;
  const continuous=!!last&&now-last.at<=trendWindow;
  const jump=!!last&&(Math.max(Math.abs(s.p-last.p)/200,Math.abs(s.a-last.a)/100,Math.abs(s.d-last.d)/200)>=.20 ||
    (s.p>=20&&last.p<=-20)||(s.p<=-20&&last.p>=20));
  const state:ExpressionState={
    version:(prior?.version??0)+1,base:prior&&last?effectiveBase(prior,last,now):id,since:prior?.since??now,candidate:id,candidateSince:prior?.candidate===id?prior.candidateSince:now,
    samples:continuous?prior!.samples.filter(x=>now-x.at<=trendWindow):[],cue:cue??prior?.cue,
    episodes:{},used:(prior?.used??[]).filter(x=>now-x.at<=contextAge),conflict:prior?.conflict??false,sleeping,
  };
  if(prior && state.base!==prior.base)state.since=Math.max(prior.since+2_000,prior.candidateSince+(withinBuffer(last!,prior.base)?8_000:800));
  if(state.cue && (state.cue.at>now || now-state.cue.at>contextAge))delete state.cue;
  if(cue && cue.confidence>=.65){
    if(cue.tags.includes('unresolved_serious_conflict'))state.conflict=true;
    else if(cue.tags.includes('serious_conflict_resolved'))state.conflict=false;
  }
  const nextBase=!continuous||jump||cue?.major?id:effectiveBase(state,s,now);
  if(nextBase!==state.base){state.base=nextBase;state.since=now;}
  const priorActive=prior && activeAt(prior,s,now);
  if(continuous && !sleeping && !cue?.major && priorActive && (!cue || cue.id===priorActive.evidence) &&
    !(state.conflict&&priorActive.face==='C15'))state.active=priorActive;
  if(prior?.active && !state.active && state.base!==id){state.base=id;state.since=now;}
  const candidates:{rule:Rule;source:string;at:number;priority:number}[]=[];
  for(const rule of variants){
    if(!allowed(rule,s) || (rule.forbid && state.conflict))continue;
    if(rule.trend && !state.samples.some(b=>rule.trend!(s,b)))continue;
    const episode=rule.id==='T01'||rule.id==='T09';
    let source:string,at:number,priority:number;
    if(episode){
      source=prior?.episodes[rule.id]&&continuous?prior.episodes[rule.id]!:`trend:${rule.id}:${state.version}`;
      state.episodes[rule.id]=source;
      if(source===prior?.episodes[rule.id])continue;
      at=now;priority=1;
    }else{
      const e=state.cue;
      if(!e || !Number.isFinite(e.confidence) || e.confidence<.65 || e.confidence>1)continue;
      if(rule.any.length&&!rule.any.some(t=>e.tags.includes(t)) || rule.all&&!rule.all.every(t=>e.tags.includes(t)))continue;
      if((rule.id==='C01'||rule.id==='C02')&&!e.chosenContact)continue;
      // Do not cycle through second choices on subsequent ticks.
      if(!cue && (!rule.trend || prior?.used.some(u=>u.evidence===e.id)))continue;
      source=e.id;at=e.at;priority=rule.id.startsWith('T')?(cue?.id===source&&cue.major?0:1):2;
    }
    if(state.used.some(u=>u.face===rule.id&&(u.evidence===source||now-u.at<30_000)))continue;
    candidates.push({rule,source,at,priority});
  }
  const winner=candidates.sort((a,b)=>a.priority-b.priority || b.at-a.at || a.rule.id.localeCompare(b.rule.id))[0];
  if(!sleeping && winner && (!state.active || cue?.major)){
    const duration=winner.rule.id.startsWith('T')?1_800:3_000;
    state.active={face:winner.rule.id,evidence:winner.source,expires:now+duration};
    state.used.push({face:winner.rule.id,evidence:winner.source,at:now});
  }
  if(!last || now!==last.at || axes.some(k=>last[k]!==s[k]))state.samples.push(sample);
  return state;
}
export function expressionView(state:ExpressionState|undefined,s:Axes|undefined,now:number):ExpressionView {
  const valid=validAxes(s),previous=state?.samples.at(-1),coords=valid?s:previous;
  const version=state?.version??0,base=coords?baseFace(coords):neutralFace;
  const active=state&&coords?activeAt(state,coords,now):undefined;
  const shown=active?.face??(state&&coords&&!state.active?effectiveBase(state,coords,now):base);
  const reason=!coords?'waiting':!valid?'invalid_pad':active?(active.evidence.startsWith('trend:')?'trend':'event'):shown===base?'base':'hold';
  return {stateVersion:version,presentationVersion:`${version}/${shown}`,baseId:base,shownId:shown,ready:valid,
    reason,...(active?{evidenceId:active.evidence,expiresAt:active.expires}:{})};
}
