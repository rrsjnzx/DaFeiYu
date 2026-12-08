export const EMOTION_FACES:Record<string,[string,string]>={
 relaxed:['轻松','joy'],cheerful:['愉快','joy'],playful:['俏皮','playful'],peaceful:['平和','contentment'],calm:['平静','contentment'],happy:['开心','joy'],excited:['兴奋','joy'],content:['满足','contentment'],affectionate:['亲近','affection'],tender:['温柔','affection'],curious:['好奇','curiosity'],hopeful:['期待','anticipation'],surprised:['惊讶','surprise'],relieved:['释然','relief'],proud:['得意','pride'],moved:['感动','moved'],shy:['害羞','bashful'],embarrassed:['尴尬','awkward'],irritated:['烦躁','anger'],angry:['生气','anger'],disgusted:['反感','wry'],jealous:['嫉妒','aggrieved'],hurt:['委屈','aggrieved'],disappointed:['失落','sadness'],sad:['悲伤','sadness'],lonely:['孤独','sadness'],afraid:['害怕','fear'],worried:['担心','nervous'],anxious:['焦虑','nervous'],ashamed:['羞愧','awkward'],guilty:['内疚','awkward'],regretful:['后悔','sadness'],helpless:['无力','sadness'],bored:['厌倦','bored'],numb:['麻木','bored']
};
Object.assign(EMOTION_FACES,{focused:['专注','focus'],confused:['困惑','confusion'],dizzy:['晕眩','dizzy'],determined:['坚定','determined'],frustrated:['挫败','sadness']});
const chinese={坦然:'relaxed',坦率:'relaxed',跃跃欲试:'hopeful',抱歉:'guilty',歉意:'guilty',愧疚:'guilty',不好意思:'embarrassed',喜悦:'happy',喜悦兴奋:'excited',喜悦得意:'proud',轻快:'cheerful',关切:'tender',愤怒:'angry',伤心:'sad',难过:'sad',失望:'disappointed',遗憾:'regretful',紧张:'anxious',羞耻:'ashamed',害羞:'shy',厌恶:'disgusted',安心:'relieved',委屈生气:'hurt',认真:'focused',思考:'focused',沉思:'focused',疑惑:'confused',迷惑:'confused',眩晕:'dizzy'};
export const quietEmotions=new Set(['relaxed','peaceful','calm']);
const labels:Record<string,string>={...Object.fromEntries(Object.entries(EMOTION_FACES).map(([key,[label]])=>[label,key])),...chinese};
const parts=Object.keys(labels).sort((a,b)=>b.length-a.length);
const warmFamilies=new Set(['joy','playful','contentment','affection','relief','pride','moved','bashful']);
const troubledFamilies=new Set(['anger','aggrieved','sadness','fear','nervous','awkward','wry']);
/** Calm, concentration and unfamiliar labels may accompany either kind of moment. */
export function feltValence(label:string){
 const key=emotionKey(label),family=key&&EMOTION_FACES[key]?.[1];
 if(!key||!family||quietEmotions.has(key)||family==='contentment')return 0;
 return troubledFamilies.has(family)?-1:warmFamilies.has(family)?1:0;
}
export function emotionKey(emotion:string):string|null{
 if(Object.hasOwn(EMOTION_FACES,emotion))return emotion;
 if(Object.hasOwn(labels,emotion))return labels[emotion];
 // Resolve fully understood compounds, never a substring of a negation or an
 // unknown emotion. A quiet baseline yields to its specific expression; mixed
 // incompatible families remain unknown rather than inventing a cheerful face.
 // Models may append a conversational activity to a mood (温柔地提醒).
 // Remove only a complete trailing activity; unknown/negated mood text must
 // still fail the full parse instead of accidentally selecting a happy face.
 let rest=emotion.replace(/(?:地)?(?:提醒|回应|回想|思考|解释|修改|倾听|安慰|核对|回忆)$/u,'');const keys:string[]=[];
 while(rest){const part=parts.find(p=>rest.startsWith(p));if(!part)return null;keys.push(labels[part]);rest=rest.slice(part.length);}
 const expressive=keys.filter(k=>!quietEmotions.has(k)&&k!=='focused'),candidates=expressive.length?expressive:keys;
 const families=candidates.map(k=>EMOTION_FACES[k][1]);
 return candidates.length>0&&(new Set(families).size===1||families.every(f=>warmFamilies.has(f)))?candidates[0]:null;
}
