import {emotionKey,EMOTION_FACES,quietEmotions} from '../../build/chat/emotion-language.js';
export {EMOTION_FACES};
export function faceFor(state){
 if(!state||typeof state.emotion!=='string')return null;
 const row=EMOTION_FACES[emotionKey(state.emotion)];
 // Archived conversations may only carry a name. Current faces come from the same axes as the dialogue.
 const preset=state.face??(row?(quietEmotions.has(emotionKey(state.emotion))?'joy.L1':row[1]+'.L2'):null);
 return {emotion:state.emotion,label:row?.[0]??state.emotion,family:preset?.split('.')[0]??null,preset};
}
