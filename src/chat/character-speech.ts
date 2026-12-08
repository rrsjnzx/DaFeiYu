import {join} from 'node:path';
import {saveJson} from './state.ts';

// Ephemeral desktop speech, not another memory or delivery queue. Only text
// already delivered to the owner may reach this channel.
export function characterSpeech(root:string,id:string,text:string,channel:'local'|'qq',opening=false){
  saveJson(join(root,'private/character/speech.json'),{id,text,channel,at:new Date().toISOString(),...(opening?{opening:true}:{})});
}
